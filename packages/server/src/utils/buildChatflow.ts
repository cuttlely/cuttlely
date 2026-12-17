import { assertPublishedFlow } from './unpublishedFlow'
import { publishedCanvasRevision } from './publishedCanvasRevision'
import { accessContext } from '../services/accessKeys/authorization'
import { Request } from 'express'
import { assertFlowRuntimeAvailable, selectAgentEngine } from './runtimeAvailability'
import { DataSource } from 'typeorm'
import { v4 as uuidv4 } from 'uuid'
import { omit, cloneDeep } from 'lodash'
import {
    IFileUpload,
    convertSpeechToText,
    convertTextToSpeechStream,
    ICommonObject,
    addSingleFileToStorage,
    generateFollowUpPrompts,
    IAction,
    addArrayFilesToStorage,
    chatScopedUploadName,
    registerManagedPredictionUploads,
    getFileFromUpload,
    isExtractableDocument,
    normalizeDocumentMime,
    parseDataUri,
    removeSpecificFileFromUpload,
    EvaluationRunner,
    handleEscapeCharacters,
    IServerSideEventStreamer,
    resolveShowToolEvents,
    streamChatflowSafe
} from '@cuttlely/components'
import { StatusCodes } from 'http-status-codes'
import {
    IncomingInput,
    IMessage,
    INodeData,
    IReactFlowNode,
    IReactFlowObject,
    IDepthQueue,
    ChatType,
    IChatMessage,
    IExecuteFlowParams,
    IHarnessCaller,
    INestedFlowCaller,
    IFlowConfig,
    IComponentNodes,
    IVariable,
    INodeOverrides,
    IVariableOverride,
    MODE
} from '../Interface'
import { AppError } from '../errors/appError'
import { databaseEntities } from '.'
import { ChatFlow } from '../database/entities/ChatFlow'
import { ChatMessage } from '../database/entities/ChatMessage'
import { Variable } from '../database/entities/Variable'
import { getRunningExpressApp } from '../utils/getRunningExpressApp'
import {
    isFlowValidForStream,
    buildFlow,
    getTelemetryFlowObj,
    getAppVersion,
    resolveVariables,
    getSessionChatHistory,
    findMemoryNode,
    replaceInputsWithConfig,
    getFlowNodeLabels,
    getStartingNodes,
    getMemorySessionId,
    getEndingNodes,
    constructGraphs,
    getAPIOverrideConfig
} from '../utils'
import { toPredictionError } from './predictionErrors'
import { missingNodeFailure, withoutRemovedNodes } from './nodePacks'
import {
    assertDocumentUploadSize,
    localStoredUploadPath,
    storeChatFolderUpload,
    preparePredictionUpload,
    issuePredictionUploadReceipts,
    AdmittedPredictionDocument,
    renderPredictionUploadQuestion
} from './predictionUploads'
import { coerceMultipartPredictionBody } from './multipartPredictionBody'
import { assertPredictionUploadsAllowed } from './uploadPermissions'
import { setServerUploadOverride } from './replaceInputsWithConfig'
import { validateFlowAPIKey } from './validateKey'
import { harnessToolPayloadFor } from './harnessToolPayload'
import { harnessNodeOptions } from './apiKeyAccess'
import { flowHarnessCaller } from './flowHarnessCaller'
import { bindRequestSession } from './sessionOwnership'
import logger from './logger'
import { utilAddChatMessage } from './addChatMesage'
import { ChatflowTokenUsage, recordCompletedRun, waitingForApproval } from '../services/usage'
import { checkPredictions, checkStorage, updatePredictionsUsage, updateStorageUsage } from './quotaUsage'
import { buildAgentGraph } from './buildAgentGraph'
import { fromQueueFailure, getErrorMessage } from '../errors/utils'
import { FLOWISE_METRIC_COUNTERS, FLOWISE_COUNTER_STATUS, IMetricsProvider } from '../Interface.Metrics'
import { OSS_PRODUCT_ID } from '../identity/ossPlatform'
import { getWorkspaceSearchOptions } from '../identity/workspaceScope'
import { OMIT_QUEUE_JOB_DATA } from './constants'
import { executeAgentFlow } from './buildAgentflow'
import { finishTraceContinuation, traceChatflowPrediction, traceContinuationFor, withNodeSpan } from '../metrics/tracing'
import { getClientAbortSignal, onAbort, runWithAbortSignal } from './clientAbort'
import { isStreamingValue } from './streaming'
import { Workspace } from '../database/entities/identity'
import { Organization } from '../database/entities/identity'
import flowDraftsService from '../services/flow-drafts'
import { nestedFlowCallerFromHarness, nestedFlowNodeOptions, NestedFlowNodeOptions } from './nestedFlowCall'

/**
 * The parent trace for an approval this server stored for this chat and flow.
 * traceId and spanId on the request are ignored.
 */
const parentFromStoredAction = async (
    appDataSource: DataSource,
    flowId: string,
    chatId: string,
    action: IncomingInput['action']
): Promise<{ traceId: string; spanId: string } | undefined> => {
    if (process.env.CUTTLELY_OTEL_TRACES !== 'true') return undefined
    const actionId = action && typeof action === 'object' ? action.id : undefined
    if (typeof actionId !== 'string' || !actionId || !flowId || !chatId) return undefined
    let rows: Array<{ chatId?: string; sessionId?: string; chatflowid?: string; action?: string | null }> = []
    try {
        rows = await appDataSource
            .getRepository(ChatMessage)
            .createQueryBuilder('chat_message')
            .where('chat_message.chatId = :chatId', { chatId })
            .andWhere('chat_message.chatflowid = :flowId', { flowId })
            .orderBy('chat_message.createdDate', 'DESC')
            .getMany()
    } catch {
        return undefined
    }
    const stored = rows.some((row) => {
        if (row.chatflowid && row.chatflowid !== flowId) return false
        if (row.chatId !== chatId && row.sessionId !== chatId) return false
        if (!row.action || typeof row.action !== 'string') return false
        try {
            const saved = JSON.parse(row.action) as { id?: string }
            return saved?.id === actionId
        } catch {
            return false
        }
    })
    if (!stored) return undefined
    return traceContinuationFor(flowId, chatId, actionId)
}

const shouldAutoPlayTTS = (textToSpeechConfig: string | undefined | null): boolean => {
    if (!textToSpeechConfig) return false
    try {
        const config = typeof textToSpeechConfig === 'string' ? JSON.parse(textToSpeechConfig) : textToSpeechConfig
        for (const providerKey in config) {
            const provider = config[providerKey]
            if (provider && provider.status === true && provider.autoPlay === true) {
                return true
            }
        }
        return false
    } catch (error) {
        logger.error(`Error parsing textToSpeechConfig: ${getErrorMessage(error)}`)
        return false
    }
}

const generateTTSForResponseStream = async (
    responseText: string,
    textToSpeechConfig: string | undefined,
    options: ICommonObject,
    chatId: string,
    chatMessageId: string,
    sseStreamer: IServerSideEventStreamer,
    abortController?: AbortController
): Promise<void> => {
    try {
        if (!textToSpeechConfig) return
        const config = typeof textToSpeechConfig === 'string' ? JSON.parse(textToSpeechConfig) : textToSpeechConfig

        let activeProviderConfig = null
        for (const providerKey in config) {
            const provider = config[providerKey]
            if (provider && provider.status === true) {
                activeProviderConfig = {
                    name: providerKey,
                    credentialId: provider.credentialId,
                    voice: provider.voice,
                    model: provider.model
                }
                break
            }
        }

        if (!activeProviderConfig) return

        await convertTextToSpeechStream(
            responseText,
            activeProviderConfig,
            options,
            abortController || new AbortController(),
            (format: string) => {
                sseStreamer.streamTTSStartEvent(chatId, chatMessageId, format)
            },
            (chunk: Buffer) => {
                const audioBase64 = chunk.toString('base64')
                sseStreamer.streamTTSDataEvent(chatId, chatMessageId, audioBase64)
            },
            () => {
                sseStreamer.streamTTSEndEvent(chatId, chatMessageId)
            }
        )
    } catch (error) {
        logger.error(`[server]: TTS streaming failed: ${getErrorMessage(error)}`)
        sseStreamer.streamTTSEndEvent(chatId, chatMessageId)
    }
}

const initEndingNode = async ({
    endingNodeIds,
    componentNodes,
    reactFlowNodes,
    incomingInput,
    flowConfig,
    uploadedFilesContent,
    availableVariables,
    apiOverrideStatus,
    nodeOverrides,
    variableOverrides
}: {
    endingNodeIds: string[]
    componentNodes: IComponentNodes
    reactFlowNodes: IReactFlowNode[]
    incomingInput: IncomingInput
    flowConfig: IFlowConfig
    uploadedFilesContent: string
    availableVariables: IVariable[]
    apiOverrideStatus: boolean
    nodeOverrides: INodeOverrides
    variableOverrides: IVariableOverride[]
}): Promise<{ endingNodeData: INodeData; endingNodeInstance: any }> => {
    const question = incomingInput.question
    const chatHistory = flowConfig.chatHistory
    const sessionId = flowConfig.sessionId

    const nodeToExecute =
        endingNodeIds.length === 1
            ? reactFlowNodes.find((node: IReactFlowNode) => endingNodeIds[0] === node.id)
            : reactFlowNodes[reactFlowNodes.length - 1]

    if (!nodeToExecute) {
        throw new AppError(StatusCodes.NOT_FOUND, `Node not found`)
    }

    if (incomingInput.overrideConfig && apiOverrideStatus) {
        nodeToExecute.data = replaceInputsWithConfig(
            nodeToExecute.data,
            incomingInput.overrideConfig,
            nodeOverrides,
            variableOverrides,
            getFlowNodeLabels(reactFlowNodes)
        )
    }

    const reactFlowNodeData: INodeData = await resolveVariables(
        nodeToExecute.data,
        reactFlowNodes,
        question,
        chatHistory,
        flowConfig,
        uploadedFilesContent,
        availableVariables
    )

    logger.debug(`[server]: Running ${reactFlowNodeData.label} (${reactFlowNodeData.id})`)

    const nodeInstanceFilePath = componentNodes[reactFlowNodeData.name].filePath as string
    const nodeModule = await import(nodeInstanceFilePath)
    const nodeInstance = new nodeModule.nodeClass({ sessionId })

    return { endingNodeData: reactFlowNodeData, endingNodeInstance: nodeInstance }
}

/*
 * Get chat history from memory node
 * This is used to fill in the {{chat_history}} variable if it is used in the Format Prompt Value
 */
const getChatHistory = async ({
    endingNodes,
    nodes,
    chatflowid,
    appDataSource,
    componentNodes,
    incomingInput,
    chatId,
    isInternal,
    isAgentFlow,
    workspaceId
}: {
    endingNodes: IReactFlowNode[]
    nodes: IReactFlowNode[]
    chatflowid: string
    appDataSource: DataSource
    componentNodes: IComponentNodes
    incomingInput: IncomingInput
    chatId: string
    isInternal: boolean
    isAgentFlow: boolean
    workspaceId?: string
}): Promise<IMessage[]> => {
    const prependMessages = incomingInput.history ?? []
    let chatHistory: IMessage[] = []

    if (isAgentFlow) {
        const startNode = nodes.find((node) => node.data.name === 'seqStart')
        if (!startNode?.data?.inputs?.agentMemory) return prependMessages

        const memoryNodeId = startNode.data.inputs.agentMemory.split('.')[0].replace('{{', '')
        const memoryNode = nodes.find((node) => node.data.id === memoryNodeId)

        if (memoryNode) {
            chatHistory = await getSessionChatHistory(
                chatflowid,
                getMemorySessionId(memoryNode, incomingInput, chatId, isInternal),
                memoryNode,
                componentNodes,
                appDataSource,
                databaseEntities,
                logger,
                prependMessages,
                workspaceId
            )
        }
        return chatHistory
    }

    /* In case there are multiple ending nodes, get the memory from the last available ending node
     * By right, in each flow, there should only be one memory node
     */
    for (const endingNode of endingNodes) {
        const endingNodeData = endingNode.data
        if (!endingNodeData.inputs?.memory) continue

        const memoryNodeId = endingNodeData.inputs?.memory.split('.')[0].replace('{{', '')
        const memoryNode = nodes.find((node) => node.data.id === memoryNodeId)

        if (!memoryNode) continue

        chatHistory = await getSessionChatHistory(
            chatflowid,
            getMemorySessionId(memoryNode, incomingInput, chatId, isInternal),
            memoryNode,
            componentNodes,
            appDataSource,
            databaseEntities,
            logger,
            prependMessages,
            workspaceId
        )
    }

    return chatHistory
}

/**
 * Show output of setVariable nodes
 * @param reactFlowNodes
 * @returns {Record<string, unknown>}
 */
const getSetVariableNodesOutput = (reactFlowNodes: IReactFlowNode[]) => {
    const flowVariables = {} as Record<string, unknown>
    for (const node of reactFlowNodes) {
        if (node.data.name === 'setVariable' && (node.data.inputs?.showOutput === true || node.data.inputs?.showOutput === 'true')) {
            const outputResult = node.data.instance
            const variableKey = node.data.inputs?.variableName
            flowVariables[variableKey] = outputResult
        }
    }
    return flowVariables
}

/*
 * Function to traverse the flow graph and execute the nodes
 */
export const executeFlow = async ({
    componentNodes,
    incomingInput,
    chatflow,
    chatId,
    isEvaluation,
    evaluationRunId,
    appDataSource,
    telemetry,
    cachePool,
    usageCacheManager,
    sseStreamer,
    baseURL,
    isInternal,
    files,
    signal,
    isTool,
    chatType,
    orgId,
    workspaceId,
    subscriptionId,
    productId,
    sessionToken,
    replay,
    harnessCaller,
    tryOwner,
    nestedFlowCaller,
    nestedFlowDepth
}: IExecuteFlowParams) => {
    // The HTTP, nested-flow and queue entry points authorize the flow before dispatching it here.
    await assertFlowRuntimeAvailable(chatflow, incomingInput?.overrideConfig, undefined, incomingInput?.question)
    const showToolEvents = resolveShowToolEvents(chatflow.chatbotConfig, chatflow.type)
    sseStreamer = streamChatflowSafe(sseStreamer, { showToolEvents })
    // Ensure incomingInput has all required properties with default values
    incomingInput = {
        history: [],
        streaming: false,
        ...incomingInput
    }

    const missingNode = missingNodeFailure(chatflow?.flowData, componentNodes)
    if (missingNode) throw new AppError(missingNode.statusCode, missingNode.message)

    let question = incomingInput.question || '' // Ensure question is never undefined
    let overrideConfig = incomingInput.overrideConfig ?? {}
    const uploads = incomingInput.uploads
    const prependMessages = incomingInput.history ?? []
    const streaming = incomingInput.streaming ?? false
    const userMessageDateTime = new Date()
    const chatflowid = chatflow.id
    const serializedNestedCaller: INestedFlowCaller | undefined = nestedFlowCaller ?? nestedFlowCallerFromHarness(harnessCaller)
    const depth = Number.isInteger(nestedFlowDepth) && (nestedFlowDepth as number) >= 0 ? (nestedFlowDepth as number) : 0
    const nestedOptions: NestedFlowNodeOptions | undefined = serializedNestedCaller
        ? nestedFlowNodeOptions({
              parentFlowId: chatflow.id,
              parentWorkspaceId: workspaceId,
              caller: serializedNestedCaller,
              tryOwner,
              depth,
              baseURL,
              orgId,
              subscriptionId,
              productId,
              signal,
              componentNodes,
              appDataSource,
              telemetry,
              cachePool,
              usageCacheManager,
              sseStreamer
          })
        : undefined

    if (nestedOptions) nestedOptions.harnessAbortRevision = publishedCanvasRevision(chatflow)

    // Uploads the flow does not accept (uploads off, or a type it does not take) are refused before anything is stored.
    await assertPredictionUploadsAllowed(chatflow, uploads, files)

    /* Process file uploads from the chat
     * - Images
     * - Files
     * - Audio
     */
    let fileUploads: IFileUpload[] = []
    let uploadedFilesContent = ''
    const admittedDocuments: AdmittedPredictionDocument[] = []
    const uploadScope = { workspace: workspaceId, flow: chatflowid, chat: chatId, caller: nestedOptions?.nestedFlowCaller }
    const renderStoredDocument = (name: string, prepared: Awaited<ReturnType<typeof preparePredictionUpload>>, parts: string[]) =>
        renderPredictionUploadQuestion(name, prepared, localStoredUploadPath(...parts), {
            ...uploadScope,
            parts,
            recordManagedSource(path) {
                if (prepared.digest && nestedOptions)
                    admittedDocuments.push({ name, mime: prepared.mime, rows: prepared.rows, digest: prepared.digest, parts, path })
            }
        })
    const usedDataUriNames = new Set<string>()
    const usedChatFolderNames = new Set<string>()
    if (uploads) {
        fileUploads = uploads
        for (let i = 0; i < fileUploads.length; i += 1) {
            await checkStorage(orgId, subscriptionId, usageCacheManager)

            const upload = fileUploads[i]
            const dataUri = upload.data ? parseDataUri(upload.data) : undefined
            // A document sent as a data URI is read into the question. Plain file:full text is left for the branch below.
            if (
                dataUri &&
                (upload.type === 'file' || upload.type === 'file:full') &&
                isExtractableDocument(upload.name, normalizeDocumentMime(upload.name, dataUri.mime))
            ) {
                const prepared = await preparePredictionUpload(upload.name, dataUri.mime, dataUri.buffer, chatflow.chatbotConfig)
                const storedName = chatScopedUploadName(chatId, upload.name, { used: usedDataUriNames })
                const { totalSize } = await addSingleFileToStorage(prepared.mime, dataUri.buffer, storedName, orgId, chatflowid, chatId)
                await updateStorageUsage(orgId, workspaceId, totalSize, usageCacheManager)
                if (prepared.document) {
                    uploadedFilesContent += await renderStoredDocument(upload.name, prepared, [orgId, chatflowid, chatId, storedName])
                }
                fileUploads[i] = { name: storedName, type: 'stored-file:full', mime: prepared.mime }
                continue
            }

            // if upload in an image, a rag file, or audio
            if ((upload.type === 'file' || upload.type === 'file:rag' || upload.type === 'audio') && upload.data) {
                const { totalSize } = await storeChatFolderUpload(upload, orgId, chatflowid, chatId, usedChatFolderNames)
                await updateStorageUsage(orgId, workspaceId, totalSize, usageCacheManager)
                // Omit upload.data since we don't store the content in database
                fileUploads[i] = omit(upload, ['data'])
            }

            if (upload.type === 'url' && upload.data) {
                const filename = upload.name
                const urlData = upload.data
                fileUploads[i] = { data: urlData, name: filename, type: 'url', mime: upload.mime ?? 'image/png' }
            }

            // Run Speech to Text conversion
            if (upload.mime === 'audio/webm' || upload.mime === 'audio/mp4' || upload.mime === 'audio/ogg') {
                logger.debug(`[server]: [${orgId}]: Attempting a speech to text conversion...`)
                let speechToTextConfig: ICommonObject = {}
                if (chatflow.speechToText) {
                    const speechToTextProviders = JSON.parse(chatflow.speechToText)
                    for (const provider in speechToTextProviders) {
                        const providerObj = speechToTextProviders[provider]
                        if (providerObj.status) {
                            speechToTextConfig = providerObj
                            speechToTextConfig['name'] = provider
                            break
                        }
                    }
                }
                if (speechToTextConfig) {
                    const options: ICommonObject = {
                        orgId,
                        chatId,
                        chatflowid,
                        appDataSource,
                        databaseEntities: databaseEntities
                    }
                    const speechToTextResult = await convertSpeechToText(upload, speechToTextConfig, options)
                    logger.debug(`[server]: [${orgId}]: Speech to text result: ${speechToTextResult}`)
                    if (speechToTextResult) {
                        incomingInput.question = speechToTextResult
                        question = speechToTextResult
                    }
                }
            }

            if (upload.type === 'file:full' && upload.data) {
                upload.type = 'stored-file:full'
                // Omit upload.data since we don't store the content in database
                uploadedFilesContent += `<doc name='${upload.name}'>${upload.data}</doc>\n\n`
                fileUploads[i] = omit(upload, ['data'])
            }
        }
    }

    // Process form data body with files. Text is read from the buffer before the bytes are stored, so the
    // question still has every document even when two files share a name. The stored name is scoped to this
    // chat so another chat's upload of the same filename does not replace it. A document loader on the canvas
    // still receives the file; the same text is also prepended to the question.
    if (files?.length) {
        const usedMultipartNames = new Set<string>()
        overrideConfig = { ...incomingInput }
        for (const file of files) {
            const tempPath = file.path ?? file.key
            try {
                await checkStorage(orgId, subscriptionId, usageCacheManager)

                // Address file name with special characters: https://github.com/expressjs/multer/issues/1104
                file.originalname = Buffer.from(file.originalname, 'latin1').toString('utf8')
                assertDocumentUploadSize(file.originalname, file.size ?? 0)
                const fileBuffer = await getFileFromUpload(tempPath)

                const prepared = await preparePredictionUpload(file.originalname, file.mimetype, fileBuffer, chatflow.chatbotConfig)
                file.mimetype = prepared.mime
                const storedName = chatScopedUploadName(chatId, file.originalname, { used: usedMultipartNames })
                const fileNames: string[] = []
                const { path: storagePath, totalSize } = await addArrayFilesToStorage(
                    prepared.mime,
                    fileBuffer,
                    storedName,
                    fileNames,
                    orgId,
                    chatflowid
                )
                await updateStorageUsage(orgId, workspaceId, totalSize, usageCacheManager)

                // Recorded as server-made, so the hard deny lets it through (allowlist still applies); a client value in this
                // field is replaced, not merged. One file per call, so a second file on the same input is appended once.
                setServerUploadOverride(overrideConfig, prepared.field, storagePath)

                if (prepared.document) {
                    const storedOnDisk = fileNames[0] || storedName
                    uploadedFilesContent += await renderStoredDocument(file.originalname, prepared, [orgId, chatflowid, storedOnDisk])
                    fileUploads.push({
                        type: 'stored-file:full',
                        name: storedOnDisk,
                        mime: prepared.mime
                    })
                }
            } finally {
                if (tempPath) {
                    try {
                        await removeSpecificFileFromUpload(tempPath)
                    } catch {
                        // The temp file is already gone when an earlier step removed it.
                    }
                }
            }
        }
        if (overrideConfig.vars && typeof overrideConfig.vars === 'string') {
            overrideConfig.vars = JSON.parse(overrideConfig.vars)
        }
        incomingInput = {
            ...incomingInput,
            overrideConfig,
            chatId
        }
    }

    if (admittedDocuments.length && nestedOptions) {
        // This request-local function never enters the prompt, stored chat or serialized prediction.
        // Only a Harness card asks for proofs after it has checked the caller's workspace and canvas.
        registerManagedPredictionUploads(nestedOptions.runNestedFlow, async (name) => {
            if (selectAgentEngine(name) !== 'native') return []
            return issuePredictionUploadReceipts(uploadScope, admittedDocuments, depth === 0 ? incomingInput.question : undefined)
        })
    }

    const isAgentFlowV2 = chatflow.type === 'AGENTFLOW'
    // The publish check replays chatflows and agentflows. Legacy multi-agent canvases save their runs as they go.
    if (replay && chatflow.type === 'MULTIAGENT') {
        throw new AppError(StatusCodes.CONFLICT, 'The check works on chatflows and agentflows.')
    }
    if (isAgentFlowV2) {
        return executeAgentFlow({
            componentNodes,
            incomingInput,
            chatflow,
            chatId,
            evaluationRunId,
            appDataSource,
            telemetry,
            cachePool,
            usageCacheManager,
            sseStreamer,
            baseURL,
            isInternal,
            chatType,
            sessionToken,
            uploadedFilesContent,
            fileUploads,
            signal,
            isTool,
            orgId,
            workspaceId,
            subscriptionId,
            productId,
            replay,
            harnessCaller,
            nestedFlowOptions: nestedOptions
        })
    }

    const continuedFrom =
        replay === true ? undefined : await parentFromStoredAction(appDataSource, chatflow.id, chatId, incomingInput.action)
    const actionId = incomingInput.action?.id
    const result = await traceChatflowPrediction(
        replay === true,
        chatflow.id,
        () => incomingInput.question,
        async () => {
            /*** Get chatflows and prepare data  ***/
            const flowData = chatflow.flowData
            const parsedFlowData: IReactFlowObject = withoutRemovedNodes(JSON.parse(flowData))
            const nodes = parsedFlowData.nodes
            const edges = parsedFlowData.edges

            const apiMessageId = uuidv4()

            /*** Get session ID ***/
            const memoryNode = findMemoryNode(nodes, edges)
            const memoryType = memoryNode?.data.label || ''
            let sessionId = getMemorySessionId(memoryNode, incomingInput, chatId, isInternal)

            /*** Get Ending Node with Directed Graph  ***/
            const { graph, nodeDependencies } = constructGraphs(nodes, edges)
            const directedGraph = graph
            const endingNodes = getEndingNodes(nodeDependencies, directedGraph, nodes)

            /*** Get Starting Nodes with Reversed Graph ***/
            const constructedObj = constructGraphs(nodes, edges, { isReversed: true })
            const nonDirectedGraph = constructedObj.graph
            let startingNodeIds: string[] = []
            let depthQueue: IDepthQueue = {}
            const endingNodeIds = endingNodes.map((n) => n.id)
            for (const endingNodeId of endingNodeIds) {
                const resx = getStartingNodes(nonDirectedGraph, endingNodeId)
                startingNodeIds.push(...resx.startingNodeIds)
                depthQueue = Object.assign(depthQueue, resx.depthQueue)
            }
            startingNodeIds = [...new Set(startingNodeIds)]

            const isAgentFlow =
                endingNodes.filter((node) => node.data.category === 'Multi Agents' || node.data.category === 'Sequential Agents').length > 0
            if (replay && isAgentFlow) throw new AppError(StatusCodes.CONFLICT, 'The check works on chatflows and agentflows.')

            /*** Get Chat History ***/
            const chatHistory = await getChatHistory({
                endingNodes,
                nodes,
                chatflowid,
                appDataSource,
                componentNodes,
                incomingInput,
                chatId,
                isInternal,
                isAgentFlow,
                workspaceId
            })

            /*** Get API Config ***/
            const availableVariables = await appDataSource.getRepository(Variable).findBy(getWorkspaceSearchOptions(workspaceId))
            const { nodeOverrides, variableOverrides, apiOverrideStatus } = getAPIOverrideConfig(chatflow)

            const flowConfig: IFlowConfig = {
                chatflowid,
                chatflowId: chatflow.id,
                chatId,
                sessionId,
                chatHistory,
                apiMessageId
            }

            logger.debug(`[server]: [${orgId}]: Start building flow ${chatflowid}`)

            /*** BFS to traverse from Starting Nodes to Ending Node ***/
            const harnessToolPayloads: Record<string, any>[] = []
            const reactFlowNodes = await buildFlow({
                startingNodeIds,
                reactFlowNodes: nodes,
                reactFlowEdges: edges,
                apiMessageId,
                graph,
                depthQueue,
                componentNodes,
                question,
                uploadedFilesContent,
                chatHistory,
                chatId,
                sessionId,
                chatflowid,
                appDataSource,
                overrideConfig,
                apiOverrideStatus,
                nodeOverrides,
                availableVariables,
                variableOverrides,
                cachePool,
                usageCacheManager,
                isUpsert: false,
                uploads,
                baseURL,
                orgId,
                workspaceId,
                subscriptionId,
                updateStorageUsage,
                checkStorage,
                cuttlelyReplay: replay === true,
                harnessCaller,
                nestedFlowOptions: nestedOptions,
                harnessToolPayloads
            })

            const setVariableNodesOutput = getSetVariableNodesOutput(reactFlowNodes)

            if (isAgentFlow) {
                const agentflow = chatflow
                const streamResults = await buildAgentGraph({
                    agentflow,
                    flowConfig,
                    incomingInput,
                    nodes,
                    edges,
                    initializedNodes: reactFlowNodes,
                    endingNodeIds,
                    startingNodeIds,
                    depthQueue,
                    chatHistory,
                    uploadedFilesContent,
                    appDataSource,
                    componentNodes,
                    sseStreamer,
                    shouldStreamResponse: true, // agentflow is always streamed
                    cachePool,
                    baseURL,
                    signal,
                    orgId,
                    workspaceId
                })

                if (streamResults) {
                    const { finalResult, finalAction, sourceDocuments, artifacts, usedTools, agentReasoning } = streamResults
                    const userMessage: Omit<IChatMessage, 'id'> = {
                        role: 'userMessage',
                        content: incomingInput.question,
                        chatflowid: agentflow.id,
                        chatType: chatType || (isEvaluation ? ChatType.EVALUATION : isInternal ? ChatType.INTERNAL : ChatType.EXTERNAL),
                        chatId,
                        memoryType,
                        sessionId,
                        createdDate: userMessageDateTime,
                        fileUploads: fileUploads.length ? JSON.stringify(fileUploads) : undefined,
                        leadEmail: incomingInput.leadEmail
                    }
                    await utilAddChatMessage(userMessage, appDataSource)

                    const apiMessage: Omit<IChatMessage, 'createdDate'> = {
                        id: apiMessageId,
                        role: 'apiMessage',
                        content: finalResult,
                        chatflowid: agentflow.id,
                        chatType: chatType || (isEvaluation ? ChatType.EVALUATION : isInternal ? ChatType.INTERNAL : ChatType.EXTERNAL),
                        chatId,
                        memoryType,
                        sessionId
                    }

                    if (sourceDocuments?.length) apiMessage.sourceDocuments = JSON.stringify(sourceDocuments)
                    if (artifacts?.length) apiMessage.artifacts = JSON.stringify(artifacts)
                    if (usedTools?.length) apiMessage.usedTools = JSON.stringify(usedTools)
                    if (agentReasoning?.length) apiMessage.agentReasoning = JSON.stringify(agentReasoning)
                    if (finalAction && Object.keys(finalAction).length) apiMessage.action = JSON.stringify(finalAction)
                    const agentflowHarness = harnessToolPayloadFor(harnessToolPayloads, finalResult)
                    if (agentflowHarness) apiMessage.harnessPayload = JSON.stringify(agentflowHarness)

                    if (agentflow.followUpPrompts) {
                        const followUpPromptsConfig = JSON.parse(agentflow.followUpPrompts)
                        const generatedFollowUpPrompts = await generateFollowUpPrompts(followUpPromptsConfig, apiMessage.content, {
                            chatId,
                            chatflowid: agentflow.id,
                            appDataSource,
                            databaseEntities
                        })
                        if (generatedFollowUpPrompts?.questions) {
                            apiMessage.followUpPrompts = JSON.stringify(generatedFollowUpPrompts.questions)
                        }
                    }
                    const messageRepo = appDataSource.getRepository(ChatMessage)
                    const existingMessage =
                        typeof messageRepo.findOneBy === 'function' ? await messageRepo.findOneBy({ id: apiMessageId }) : null
                    const chatMessage = existingMessage
                        ? await messageRepo.save(Object.assign(existingMessage, apiMessage))
                        : await utilAddChatMessage(apiMessage, appDataSource)

                    await telemetry.sendTelemetry(
                        'agentflow_prediction_sent',
                        {
                            version: await getAppVersion(),
                            agentflowId: agentflow.id,
                            chatId,
                            type: isEvaluation ? ChatType.EVALUATION : isInternal ? ChatType.INTERNAL : ChatType.EXTERNAL,
                            flowGraph: getTelemetryFlowObj(nodes, edges)
                        },
                        orgId
                    )

                    // Find the previous chat message with the same action id and remove the action
                    if (incomingInput.action && Object.keys(incomingInput.action).length) {
                        let query = await appDataSource
                            .getRepository(ChatMessage)
                            .createQueryBuilder('chat_message')
                            .where('chat_message.chatId = :chatId', { chatId })
                            .orWhere('chat_message.sessionId = :sessionId', { sessionId })
                            .orderBy('chat_message.createdDate', 'DESC')
                            .getMany()

                        for (const result of query) {
                            if (result.action) {
                                try {
                                    const action: IAction = JSON.parse(result.action)
                                    if (action.id === incomingInput.action.id) {
                                        const newChatMessage = new ChatMessage()
                                        Object.assign(newChatMessage, result)
                                        newChatMessage.action = null
                                        const cm = await appDataSource.getRepository(ChatMessage).create(newChatMessage)
                                        await appDataSource.getRepository(ChatMessage).save(cm)
                                        break
                                    }
                                } catch (e) {
                                    // error converting action to JSON
                                }
                            }
                        }
                    }

                    // Prepare response
                    let result: ICommonObject = {}
                    result.text = finalResult

                    result.question = incomingInput.question
                    result.chatId = chatId
                    result.chatMessageId = chatMessage?.id
                    if (sessionId) result.sessionId = sessionId
                    if (memoryType) result.memoryType = memoryType
                    if (agentReasoning?.length) result.agentReasoning = agentReasoning
                    if (finalAction && Object.keys(finalAction).length) result.action = finalAction
                    if (Object.keys(setVariableNodesOutput).length) result.flowVariables = setVariableNodesOutput
                    result.followUpPrompts = JSON.stringify(apiMessage.followUpPrompts)
                    if (sessionToken) result.sessionToken = sessionToken
                    // Multi Agents and Sequential Agents return here. The graph already collected model usage on tokenUsage.
                    // A tool interrupt still has finalAction. Those tokens ride on the action until the resume finishes.
                    if (streamResults.tokenUsage && !waitingForApproval(finalAction)) {
                        void recordCompletedRun(appDataSource, {
                            workspaceId,
                            flowId: agentflow.id,
                            result: chatflowUsageResult({ text: finalResult }, streamResults.tokenUsage)
                        })
                    }
                    return result
                }
                return undefined
            } else {
                let chatflowConfig: ICommonObject = {}
                if (chatflow.chatbotConfig) {
                    chatflowConfig = JSON.parse(chatflow.chatbotConfig)
                }

                let isStreamValid = false

                /* Check for post-processing settings, if available isStreamValid is always false */
                if (chatflowConfig?.postProcessing?.enabled === true) {
                    isStreamValid = false
                } else {
                    isStreamValid = await checkIfStreamValid(endingNodes, nodes, streaming)
                }

                /*** Find the last node to execute ***/
                const { endingNodeData, endingNodeInstance } = await initEndingNode({
                    endingNodeIds,
                    componentNodes,
                    reactFlowNodes,
                    incomingInput,
                    flowConfig,
                    uploadedFilesContent,
                    availableVariables,
                    apiOverrideStatus,
                    nodeOverrides,
                    variableOverrides
                })

                /*** If user uploaded files from chat, prepend the content of the files ***/
                const finalQuestion = uploadedFilesContent ? `${uploadedFilesContent}\n\n${incomingInput.question}` : incomingInput.question

                /*** Prepare run params ***/
                const chatflowTokenUsage = new ChatflowTokenUsage()
                const runParams = {
                    showToolEvents,
                    chatflowType: chatflow.type,
                    orgId,
                    workspaceId,
                    subscriptionId,
                    chatId,
                    chatflowid,
                    apiMessageId,
                    logger,
                    appDataSource,
                    databaseEntities,
                    usageCacheManager,
                    analytic: chatflow.analytic,
                    componentNodes,
                    uploads,
                    prependMessages,
                    // The Harness card hands its signal to the queue directly, outside a LangChain runnable.
                    ...(endingNodeData.name === 'harness' && signal && { signal: signal.signal }),
                    ...(isStreamValid && { sseStreamer, shouldStreamResponse: isStreamValid }),
                    evaluationRunId,
                    updateStorageUsage,
                    checkStorage,
                    cachePool,
                    baseURL,
                    // Read by additionalCallbacks: a replay is not sent to tracing providers set in the environment.
                    ...(replay && { cuttlelyReplay: true }),
                    ...harnessNodeOptions(harnessCaller),
                    ...(nestedOptions || {}),
                    tokenUsageCallback: chatflowTokenUsage
                }

                /*** Run the ending node ***/
                // The run's signal becomes the implicit LangChain config, so an abort (client disconnect or the abort route)
                // reaches the chat model and retriever calls inside the node, not only the agentflow nodes that pass it themselves.
                let result = await withNodeSpan(endingNodeData.id, endingNodeData.name, () =>
                    runWithAbortSignal<any>(signal?.signal, () => endingNodeInstance.run(endingNodeData, finalQuestion, runParams))
                )

                result = typeof result === 'string' ? { text: result } : result

                /*** Retrieve threadId from OpenAI Assistant if exists ***/
                if (typeof result === 'object' && result.assistant) {
                    sessionId = result.assistant.threadId
                }

                const userMessage: Omit<IChatMessage, 'id'> = {
                    role: 'userMessage',
                    content: question,
                    chatflowid,
                    chatType: chatType || (isEvaluation ? ChatType.EVALUATION : isInternal ? ChatType.INTERNAL : ChatType.EXTERNAL),
                    chatId,
                    memoryType,
                    sessionId,
                    createdDate: userMessageDateTime,
                    fileUploads: fileUploads.length ? JSON.stringify(fileUploads) : undefined,
                    leadEmail: incomingInput.leadEmail
                }
                // A publish check replay writes no chat history, so it never shows up as a chat or feeds a memory.
                if (!replay) await utilAddChatMessage(userMessage, appDataSource)

                let resultText = ''
                if (result.text) {
                    resultText = result.text
                    /* Check for post-processing settings */
                    if (chatflowConfig?.postProcessing?.enabled === true) {
                        try {
                            const postProcessingFunction = JSON.parse(chatflowConfig?.postProcessing?.customFunction)
                            const nodeInstanceFilePath = componentNodes['customFunction'].filePath as string
                            const nodeModule = await import(nodeInstanceFilePath)
                            //set the outputs.output to EndingNode to prevent json escaping of content...
                            const nodeData = {
                                inputs: { javascriptFunction: postProcessingFunction },
                                outputs: { output: 'output' }
                            }
                            const options: ICommonObject = {
                                chatflowid: chatflow.id,
                                sessionId,
                                chatId,
                                input: question,
                                postProcessing: {
                                    rawOutput: resultText,
                                    chatHistory: cloneDeep(chatHistory),
                                    sourceDocuments: result?.sourceDocuments ? cloneDeep(result.sourceDocuments) : undefined,
                                    usedTools: result?.usedTools ? cloneDeep(result.usedTools) : undefined,
                                    artifacts: result?.artifacts ? cloneDeep(result.artifacts) : undefined,
                                    fileAnnotations: result?.fileAnnotations ? cloneDeep(result.fileAnnotations) : undefined
                                },
                                appDataSource,
                                databaseEntities,
                                workspaceId,
                                orgId,
                                logger
                            }
                            const customFuncNodeInstance = new nodeModule.nodeClass()
                            let moderatedResponse = await customFuncNodeInstance.init(nodeData, question, options)
                            if (typeof moderatedResponse === 'string') {
                                result.text = handleEscapeCharacters(moderatedResponse, true)
                            } else if (typeof moderatedResponse === 'object') {
                                result.text = '```json\n' + JSON.stringify(moderatedResponse, null, 2) + '\n```'
                            } else {
                                result.text = moderatedResponse
                            }
                            resultText = result.text
                        } catch (e) {
                            logger.log('[server]: Post Processing Error:', e)
                        }
                    }
                } else if (result.json) resultText = '```json\n' + JSON.stringify(result.json, null, 2)
                else resultText = JSON.stringify(result, null, 2)

                const apiMessage: Omit<IChatMessage, 'createdDate'> = {
                    id: apiMessageId,
                    role: 'apiMessage',
                    content: resultText,
                    chatflowid,
                    chatType: chatType || (isEvaluation ? ChatType.EVALUATION : isInternal ? ChatType.INTERNAL : ChatType.EXTERNAL),
                    chatId,
                    memoryType,
                    sessionId
                }
                const toolHarness = !result?.harness ? harnessToolPayloadFor(harnessToolPayloads, resultText) : undefined
                if (toolHarness) {
                    // The harness ran as an agent tool: keep its trace so a reload shows the run header and token totals.
                    apiMessage.harnessPayload = JSON.stringify(toolHarness)
                }
                if (result?.harness) {
                    const harnessPayload = {
                        text: result.text,
                        harness: result.harness,
                        agents: result.agents || [],
                        sources: result.sources || result.sourceDocuments || [],
                        artifacts: result.artifacts || [],
                        ...(result.timings ? { timings: result.timings } : {}),
                        ...(result.report ? { report: result.report } : {}),
                        ...(result.trace || result.harnessPayload?.trace ? { trace: result.trace || result.harnessPayload?.trace } : {})
                    }
                    apiMessage.content = result.text || resultText
                    apiMessage.harnessPayload = JSON.stringify(harnessPayload)
                    apiMessage.agentReasoning = JSON.stringify(harnessPayload.agents)
                    if (harnessPayload.sources) apiMessage.sourceDocuments = JSON.stringify(harnessPayload.sources)
                    if (harnessPayload.artifacts) apiMessage.artifacts = JSON.stringify(harnessPayload.artifacts)
                    result.sources = harnessPayload.sources
                    result.artifacts = harnessPayload.artifacts
                    result.agents = harnessPayload.agents
                }
                if (result?.sourceDocuments && !apiMessage.sourceDocuments)
                    apiMessage.sourceDocuments = JSON.stringify(result.sourceDocuments)
                if (result?.usedTools) apiMessage.usedTools = JSON.stringify(result.usedTools)
                if (result?.fileAnnotations) apiMessage.fileAnnotations = JSON.stringify(result.fileAnnotations)
                if (result?.artifacts) apiMessage.artifacts = JSON.stringify(result.artifacts)
                if (result?.action) apiMessage.action = typeof result.action === 'string' ? result.action : JSON.stringify(result.action)
                if (replay) {
                    // Only the answer: no saved message, follow-up prompts, telemetry or speech.
                    // The check still spent tokens, so the daily total includes them.
                    // `usage` is that same write, so the check prices the callback sink and not the tracer.
                    const usage = chatflowUsageResult(result, chatflowTokenUsage)
                    void recordCompletedRun(appDataSource, {
                        workspaceId,
                        flowId: chatflowid,
                        result: usage
                    })
                    return { text: resultText, sourceDocuments: result?.sourceDocuments, usedTools: result?.usedTools, usage }
                }
                if (chatflow.followUpPrompts) {
                    const followUpPromptsConfig = JSON.parse(chatflow.followUpPrompts)
                    const followUpPrompts = await generateFollowUpPrompts(followUpPromptsConfig, apiMessage.content, {
                        chatId,
                        chatflowid,
                        appDataSource,
                        databaseEntities
                    })
                    if (followUpPrompts?.questions) {
                        apiMessage.followUpPrompts = JSON.stringify(followUpPrompts.questions)
                    }
                }

                const chatMessage = await utilAddChatMessage(apiMessage, appDataSource)

                logger.debug(`[server]: [${orgId}]: Finished running ${endingNodeData.label} (${endingNodeData.id})`)
                if (evaluationRunId) {
                    const metrics = await EvaluationRunner.getAndDeleteMetrics(evaluationRunId)
                    result.metrics = metrics
                }
                void recordCompletedRun(appDataSource, {
                    workspaceId,
                    flowId: chatflowid,
                    result: chatflowUsageResult(result, chatflowTokenUsage)
                })
                await telemetry.sendTelemetry(
                    'prediction_sent',
                    {
                        version: await getAppVersion(),
                        chatflowId: chatflowid,
                        chatId,
                        type: isEvaluation ? ChatType.EVALUATION : isInternal ? ChatType.INTERNAL : ChatType.EXTERNAL,
                        flowGraph: getTelemetryFlowObj(nodes, edges),
                        productId,
                        subscriptionId
                    },
                    orgId
                )

                /*** Prepare response ***/
                result.question = incomingInput.question // return the question in the response, this is used when input text is empty but question is in audio format
                result.chatId = chatId
                result.chatMessageId = chatMessage?.id
                result.followUpPrompts = JSON.stringify(apiMessage.followUpPrompts)
                result.isStreamValid = isStreamValid

                if (sessionId) result.sessionId = sessionId
                if (memoryType) result.memoryType = memoryType
                if (sessionToken) result.sessionToken = sessionToken
                if (Object.keys(setVariableNodesOutput).length) result.flowVariables = setVariableNodesOutput

                if (shouldAutoPlayTTS(chatflow.textToSpeech) && result.text) {
                    const options = {
                        orgId,
                        chatflowid,
                        chatId,
                        appDataSource,
                        databaseEntities
                    }
                    await generateTTSForResponseStream(
                        result.text,
                        chatflow.textToSpeech,
                        options,
                        chatId,
                        chatMessage?.id,
                        sseStreamer,
                        signal
                    )
                }

                return result
            }
        },
        continuedFrom
    )
    if (continuedFrom && typeof actionId === 'string') finishTraceContinuation(chatflow.id, chatId, actionId)
    return result
}

// Ordinary chatflows do not put token counts on the result. The copy is only for the usage write,
// so the prediction response stays the same shape.
function chatflowUsageResult(result: any, usage: ChatflowTokenUsage) {
    if (!result || typeof result !== 'object') return result
    if (result.harness || result.harnessPayload) return result
    if (Array.isArray(result.agentFlowExecutedData) && result.agentFlowExecutedData.length) return result
    if (Array.isArray(result.metrics) && result.metrics.length) return result
    if (!usage.sink.length) return result
    return {
        ...result,
        metrics: usage.sink.map((row) => ({
            model: row.model,
            promptTokens: row.promptTokens,
            completionTokens: row.completionTokens
        }))
    }
}

/**
 * Function to check if the flow is valid for streaming
 * @param {IReactFlowNode[]} endingNodes
 * @param {IReactFlowNode[]} nodes
 * @param {boolean | string} streaming
 * @returns {boolean}
 */
const checkIfStreamValid = async (
    endingNodes: IReactFlowNode[],
    nodes: IReactFlowNode[],
    streaming: boolean | string | undefined
): Promise<boolean> => {
    // If streaming is undefined, set to false by default
    if (streaming === undefined) {
        streaming = false
    }

    // Once custom function ending node exists, flow is always unavailable to stream
    const isCustomFunctionEndingNode = endingNodes.some((node) => node.data?.outputs?.output === 'EndingNode')
    if (isCustomFunctionEndingNode) return false

    let isStreamValid = false
    for (const endingNode of endingNodes) {
        const endingNodeData = endingNode.data || {} // Ensure endingNodeData is never undefined

        const isEndingNode = endingNodeData?.outputs?.output === 'EndingNode'

        // Once custom function ending node exists, no need to do follow-up checks.
        if (isEndingNode) continue

        if (
            endingNodeData.outputs &&
            Object.keys(endingNodeData.outputs).length &&
            !Object.values(endingNodeData.outputs ?? {}).includes(endingNodeData.name)
        ) {
            throw new AppError(
                StatusCodes.INTERNAL_SERVER_ERROR,
                `Output of ${endingNodeData.label} (${endingNodeData.id}) must be ${endingNodeData.label}, can't be an Output Prediction`
            )
        }

        isStreamValid = isFlowValidForStream(nodes, endingNodeData)
    }

    isStreamValid = isStreamingValue(streaming) && isStreamValid

    return isStreamValid
}

/**
 * Build/Data Preparation for execute function
 * @param {Request} req
 * @param {boolean} isInternal
 */
export const utilBuildChatflow = async (
    req: Request,
    isInternal: boolean = false,
    chatType?: ChatType,
    options: { testDraft?: boolean; harnessCaller?: IHarnessCaller } = {}
): Promise<any> => {
    const appServer = getRunningExpressApp()

    const chatflowid = req.params.id

    // Check if chatflow exists
    const chatflow = await appServer.AppDataSource.getRepository(ChatFlow).findOneBy({
        id: chatflowid
    })
    if (!chatflow) {
        throw new AppError(StatusCodes.NOT_FOUND, `Chatflow ${chatflowid} not found`)
    }
    assertPublishedFlow(chatflow)
    // Only the canvas test chat runs the draft. The copy is in memory; the chatflow row is never saved here.
    if (options.testDraft) chatflow.flowData = await flowDraftsService.flowDataForTestChat(chatflow)

    const isAgentFlow = chatflow.type === 'MULTIAGENT'
    const httpProtocol = req.get('x-forwarded-proto') || req.protocol
    const baseURL = `${httpProtocol}://${req.get('host')}`
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) req.body = {}
    coerceMultipartPredictionBody(req.body)
    // Webhook resume fails closed when the caller does not own the execution id. A new webhook still gets its own id.
    const incomingInput: IncomingInput = req.body
    const webhookResume = chatType === ChatType.WEBHOOK && (req.body as { humanInput?: unknown }).humanInput != null
    const owned = bindRequestSession(req, {
        chatflow,
        isInternal,
        failClosed: webhookResume
    })
    const chatId = owned.chatId
    const sessionToken = owned?.sessionToken
    const files = (req.files as Express.Multer.File[]) || []
    const abortControllerId = `${chatflow.id}_${chatId}`
    const isTool = req.get('flowise-tool') === 'true'
    const isEvaluation: boolean = req.headers['X-Flowise-Evaluation'] || req.body.evaluation
    let evaluationRunId = ''
    evaluationRunId = req.body.evaluationRunId
    if (isEvaluation && chatflow.type !== 'AGENTFLOW' && req.body.evaluationRunId) {
        // this is needed for the collection of token metrics for non-agent flows,
        // for agentflows the execution trace has the info needed
        const newEval = {
            evaluation: {
                status: true,
                evaluationRunId
            }
        }
        chatflow.analytic = JSON.stringify(newEval)
    }

    let organizationId = ''
    // Set by the prediction and internal-prediction controllers for streaming requests: aborts when the client disconnects mid-run.
    const clientAbortSignal = getClientAbortSignal(req)
    let stopWatchingClient = () => {}

    try {
        // Check external access without charging before checking the runtime. Prediction, Orchestrate and A2A
        // execution routes also check runtime availability before admission and before starting a stream;
        // webhook callers reach this check before charging. Runtime refusals carry Retry-After.
        if (!isInternal) {
            if (!(await validateFlowAPIKey(req, chatflow, false))) {
                throw new AppError(StatusCodes.UNAUTHORIZED, `Unauthorized`)
            }
        }

        await assertFlowRuntimeAvailable(chatflow, req.body?.overrideConfig, undefined, req.body?.question)

        if (!isInternal) {
            const isKeyValidated = await validateFlowAPIKey(req, chatflow)
            if (!isKeyValidated) {
                throw new AppError(StatusCodes.UNAUTHORIZED, `Unauthorized`)
            }
        }

        // This can be public API, so we can only get orgId from the chatflow
        const chatflowWorkspaceId = chatflow.workspaceId
        const workspace = await appServer.AppDataSource.getRepository(Workspace).findOneBy({
            id: chatflowWorkspaceId
        })
        if (!workspace) {
            throw new AppError(StatusCodes.NOT_FOUND, `Workspace ${chatflowWorkspaceId} not found`)
        }
        const workspaceId = workspace.id

        const org = await appServer.AppDataSource.getRepository(Organization).findOneBy({
            id: workspace.organizationId
        })
        if (!org) {
            throw new AppError(StatusCodes.NOT_FOUND, `Organization ${workspace.organizationId} not found`)
        }

        const orgId = org.id
        organizationId = orgId
        const subscriptionId = org.subscriptionId as string
        const productId = OSS_PRODUCT_ID

        await checkPredictions(orgId, subscriptionId, appServer.usageCacheManager)

        // The in-app chat passes the signed-in person. Every other call, internal or not (MCP, webhook, prediction),
        // runs for the flow's own API key and that key's list, or as a keyless flow.
        const harnessCaller =
            options.harnessCaller ??
            (await flowHarnessCaller(accessContext(req)?.key.id || chatflow.apikeyid, workspaceId, accessContext(req)?.harnessIds))

        const executeData: IExecuteFlowParams = {
            harnessCaller,
            ...(harnessCaller.via === 'session' && typeof req.user?.id === 'string' && req.user.id.trim()
                ? { tryOwner: `user:${req.user.id}` }
                : {}),
            nestedFlowCaller:
                harnessCaller.via === 'api_key' ? { via: 'api_key', apiKeyId: harnessCaller.apiKeyId } : { via: harnessCaller.via },
            nestedFlowDepth: 0,
            incomingInput, // Use the defensively created incomingInput variable
            chatflow,
            chatId,
            baseURL,
            isInternal,
            files,
            isEvaluation,
            evaluationRunId,
            appDataSource: appServer.AppDataSource,
            sseStreamer: appServer.sseStreamer,
            telemetry: appServer.telemetry,
            cachePool: appServer.cachePool,
            componentNodes: appServer.nodesPool.componentNodes,
            isTool, // used to disable streaming if incoming request its from ChatflowTool
            chatType,
            sessionToken,
            usageCacheManager: appServer.usageCacheManager,
            orgId,
            workspaceId,
            subscriptionId,
            productId
        }

        if (process.env.MODE === MODE.QUEUE) {
            const predictionQueue = appServer.queueManager.getQueue('prediction')
            const job = await predictionQueue.addJob(omit(executeData, OMIT_QUEUE_JOB_DATA))
            // Same event as the abort route: the worker aborts the job's controller.
            stopWatchingClient = onAbort(clientAbortSignal, () => {
                appServer.queueManager
                    .getPredictionQueueEventsProducer()
                    .publishEvent({ eventName: 'abort', id: abortControllerId })
                    .catch((error: unknown) => logger.error(`[server]: abort on client disconnect failed: ${getErrorMessage(error)}`))
            })
            logger.debug(`[server]: [${orgId}/${chatflow.id}/${chatId}]: Job added to queue: ${job.id}`)

            const queueEvents = predictionQueue.getQueueEvents()
            const result = await job.waitUntilFinished(queueEvents).catch(fromQueueFailure)
            appServer.abortControllerPool.remove(abortControllerId)
            if (!result) {
                throw new Error('Job execution failed')
            }
            await updatePredictionsUsage(orgId, subscriptionId, workspaceId, appServer.usageCacheManager)
            incrementSuccessMetricCounter(appServer.metricsProvider, isInternal, isAgentFlow)
            // After the first successful run on this install, print a one-time friendly prompt in the server log.
            // Fire-and-forget: never stall the request. No telemetry or network calls.
            import('./itWorked').then(({ notifyFirstSuccess }) => notifyFirstSuccess()).catch(() => undefined)
            return result
        } else {
            // Add abort controller to the pool
            const signal = new AbortController()
            appServer.abortControllerPool.add(abortControllerId, signal)
            executeData.signal = signal
            // Aborts this run's own controller (not a pool lookup, so another request on the same chatId is never hit).
            stopWatchingClient = onAbort(clientAbortSignal, () => signal.abort())

            const result = await executeFlow(executeData)

            appServer.abortControllerPool.remove(abortControllerId)
            await updatePredictionsUsage(orgId, subscriptionId, workspaceId, appServer.usageCacheManager)
            incrementSuccessMetricCounter(appServer.metricsProvider, isInternal, isAgentFlow)
            // After the first successful run on this install, print a one-time friendly prompt in the server log.
            // Fire-and-forget: never stall the request. No telemetry or network calls.
            // A falsy result is a failure on the worker path; do not treat it as success here.
            if (result) {
                import('./itWorked').then(({ notifyFirstSuccess }) => notifyFirstSuccess()).catch(() => undefined)
            }
            return result
        }
    } catch (e) {
        logger.error(`[server]:${organizationId}/${chatflow.id}/${chatId} Error:`, e)
        appServer.abortControllerPool.remove(`${chatflow.id}_${chatId}`)
        incrementFailedMetricCounter(appServer.metricsProvider, isInternal, isAgentFlow)
        // A client error (upload refusals, quota 402, 403, 404, 422, 429) keeps its status; a harness that cannot run is 422.
        throw toPredictionError(e)
    } finally {
        stopWatchingClient()
    }
}

/**
 * Increment success metric counter
 * @param {IMetricsProvider} metricsProvider
 * @param {boolean} isInternal
 * @param {boolean} isAgentFlow
 */
const incrementSuccessMetricCounter = (metricsProvider: IMetricsProvider, isInternal: boolean, isAgentFlow: boolean) => {
    if (isAgentFlow) {
        metricsProvider?.incrementCounter(
            isInternal ? FLOWISE_METRIC_COUNTERS.AGENTFLOW_PREDICTION_INTERNAL : FLOWISE_METRIC_COUNTERS.AGENTFLOW_PREDICTION_EXTERNAL,
            { status: FLOWISE_COUNTER_STATUS.SUCCESS }
        )
    } else {
        metricsProvider?.incrementCounter(
            isInternal ? FLOWISE_METRIC_COUNTERS.CHATFLOW_PREDICTION_INTERNAL : FLOWISE_METRIC_COUNTERS.CHATFLOW_PREDICTION_EXTERNAL,
            { status: FLOWISE_COUNTER_STATUS.SUCCESS }
        )
    }
}

/**
 * Increment failed metric counter
 * @param {IMetricsProvider} metricsProvider
 * @param {boolean} isInternal
 * @param {boolean} isAgentFlow
 */
const incrementFailedMetricCounter = (metricsProvider: IMetricsProvider, isInternal: boolean, isAgentFlow: boolean) => {
    if (isAgentFlow) {
        metricsProvider?.incrementCounter(
            isInternal ? FLOWISE_METRIC_COUNTERS.AGENTFLOW_PREDICTION_INTERNAL : FLOWISE_METRIC_COUNTERS.AGENTFLOW_PREDICTION_EXTERNAL,
            { status: FLOWISE_COUNTER_STATUS.FAILURE }
        )
    } else {
        metricsProvider?.incrementCounter(
            isInternal ? FLOWISE_METRIC_COUNTERS.CHATFLOW_PREDICTION_INTERNAL : FLOWISE_METRIC_COUNTERS.CHATFLOW_PREDICTION_EXTERNAL,
            { status: FLOWISE_COUNTER_STATUS.FAILURE }
        )
    }
}

export { shouldAutoPlayTTS, generateTTSForResponseStream }

export { harnessToolPayloadFor }
