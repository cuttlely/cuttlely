import { declaredSavedDrawing } from './native-presentation.mjs'
import { deferredCapabilities } from './native-role-grants.mjs'
import { replayableBrowserPage } from './native-static-page.mjs'
import { publishedSearchCredential } from './native-search-credential.mjs'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { stableStringify } from '../flow-graph.mjs'
import { getHarness } from '../store.mjs'
import { openNativeNumericCode } from './native-numeric-code.mjs'
import { bundledExecutorSelected } from './native-bundled-executor.mjs'
import { artifactFormatsInRequest } from './native-pin-presentation.mjs'
import { ownedDraftSource, publishedCanvasSource, publishedCallerTryId } from '../canvas-ownership.mjs'
import { exportedPlaybookCompanions, prepareNativePlaybooks } from './native-playbooks.mjs'
import { existingFileDependency, managedFilesReady } from './native-files.mjs'
import availability from '../availability.cjs'
import { HarnessError } from '../errors.mjs'
import { NativeAuthoringInputError } from './native-authoring-input.mjs'
import { CHARS_PER_TOKEN, estimateTokens } from '../context.mjs'
import { modelReplayCharacters, modelReplyMessage } from '../model.mjs'
import { needsNativeCanvasCredential, supportsNativeCanvasBinding, unboundNativeSerp } from '../../../scripts/native-canvas-bindings.mjs'
import { nativeMcpBindingSupported } from './native-mcp.mjs'
import {
    emptyNativeAnalystCard,
    nativeAnalystBinding,
    nativeAnalystSpecialistSupported,
    verifiedSourceEvidence
} from './native-analyst.mjs'
import {
    chiefPrompt,
    chiefRoleDescription,
    hasAnalystTool,
    specialistFileServiceRequirements,
    specialistProfileName,
    tryProfileName
} from '../profile.mjs'

// Only the queue can supply a recorded selection. API and canvas JSON cannot set a symbol.
export const admittedAgentEngine = Symbol('admittedAgentEngine')

export const admittedNativeRolePin = Symbol('admittedNativeRolePin')
export const { selectAgentEngine } = availability

const bundledRosterTool = 'mcp__roster__run_specialist'

// A published canvas can select its exact graph without using the registry's copy of that graph.
// Its server-issued witness binds the selected graph to the same saved owner and revision.
export function nativeRolePin(roster) {
    if (!roster?.workspaceId || !roster.chatflowId) return null
    const draft = ownedDraftSource(roster)
    if (draft)
        return createHash('sha256')
            .update(stableStringify([draft.revision, draft.owner, roster]))
            .digest('hex')
    const published = publishedCanvasSource(roster)
    if (!published && roster.tryId) return null
    const saved = published || getHarness(roster.name)
    if (!saved?.createdAt || !saved.updatedAt || (!published && !isDeepStrictEqual(saved, roster))) return null
    return createHash('sha256').update(stableStringify(saved)).digest('hex')
}

export function onDemandNativeRoles(engine) {
    return engine === 'native' && process.env.CUTTLELY_NATIVE_ROLE_POLICY === 'on-demand'
}

export function isNativeFileRequest(question) {
    return typeof question === 'string' && question.length <= 6000 && artifactFormatsInRequest(question).length > 0
}

// A requested bundled file needs the saved code/file permission, not a general
// Python worker. Keep strict preflight for every other missing capability.
export function nativeRolePinForRequest(roster, engine, question) {
    if (onDemandNativeRoles(engine)) return nativeRolePin(roster)
    if (engine === 'native' && bundledExecutorSelected() && roster.specialists.some((role) => role.codeExecution || role.shell)) {
        const gaps = compatibilityGaps(roster, { admitUnavailableTools: true, exportOnly: false, deferRoleGrants: false })
        if (gaps.every(({ capabilities }) => capabilities.every((capability) => ['code execution', 'shell'].includes(capability))))
            return nativeRolePin(roster)
    }
    if (engine !== 'native' || !isNativeFileRequest(question)) return null
    const gaps = compatibilityGaps(roster, { admitUnavailableTools: true, exportOnly: false, deferRoleGrants: false })
    if (
        !gaps.length ||
        !gaps.every(({ specialist, capabilities }) => {
            const role = roster.specialists.find((item) => item.name === specialist)
            return (
                role?.codeExecution === true &&
                role.fileAccess === true &&
                !role.shell &&
                !role.browser &&
                !role.trustedOutputs?.length &&
                capabilities.every((capability) => capability === 'code execution')
            )
        })
    )
        return null
    return nativeRolePin(roster)
}

export function assertNativeRoleSupported(specialist, approvedBrowserTask = false, verifiedUploadShell = false) {
    if (verifiedUploadShell && specialist.shell === true && !specialist.browser && !specialist.codeExecution && !specialist.fileAccess)
        return
    if (approvedBrowserTask && specialist.browser === true && !specialist.shell && !specialist.codeExecution) return
    if (openNativeNumericCode(specialist, 'on-demand')) return
    const capabilities = deferredCapabilities(specialist)
    if (capabilities.length)
        throw new HarnessError(
            'native_unsupported',
            `Native runtime cannot run selected specialist "${specialist.name}": ${capabilities.join(', ')}.`
        )
}

export function useNativePrime(roster, mode, engine = selectAgentEngine(roster.name)) {
    return mode === 'agent' && useNativeSpecialists(roster, engine)
}

export function useNativeSpecialists(
    roster,
    engine = selectAgentEngine(roster.name),
    rolePin = onDemandNativeRoles(engine) ? nativeRolePin(roster) : null,
    { hasUploadActor = true } = {}
) {
    if (engine === 'hermes') return false
    if (engine !== 'native') throw new HarnessError('bad_engine', 'The admitted agent engine is unavailable.')
    if (rolePin !== null && (!rolePin || nativeRolePin(roster) !== rolePin))
        throw new HarnessError('harness_changed', 'The saved team changed after native admission.')
    const gaps = compatibilityGaps(roster, { admitUnavailableTools: true, deferRoleGrants: Boolean(rolePin), hasUploadActor })
    assertNoGaps(gaps)
    return true
}

function assertNoGaps(gaps) {
    if (gaps.length) {
        const details = gaps.map(({ specialist, capabilities }) => `${specialist}: ${capabilities.join(', ')}`)
        throw new HarnessError('native_unsupported', `Native runtime cannot run these saved capabilities: ${details.join('; ')}.`)
    }
}

// Offline preflight inspects only the saved grants. Values, credentials, endpoints and
// playbook bodies never appear in the report. Live provider checks still occur at dispatch.
export function nativeCompatibilityGaps(roster, { admitUnavailableTools = false, exportOnly = false, rolePolicy = 'strict' } = {}) {
    return compatibilityGaps(roster, { admitUnavailableTools, exportOnly, deferRoleGrants: rolePolicy === 'on-demand' })
}

export function nativeUpgradeReadiness(strictGaps, admissionGaps) {
    const rehearsals = strictGaps
        .map(({ specialist, capabilities }) => ({
            specialist,
            capabilities: capabilities.filter(
                (capability) => !admissionGaps.some((gap) => gap.specialist === specialist && gap.capabilities.includes(capability))
            )
        }))
        .filter(({ capabilities }) => capabilities.length)
    return {
        upgrade: {
            status: admissionGaps.length ? 'resolve-admission-gaps' : 'ready-for-rehearsal',
            policy: rehearsals.length ? 'on-demand' : 'strict',
            admissionGaps,
            rehearsals
        }
    }
}

const localFilesGap = 'existing workspace files need owner-scoped upload'

function hasLocalWorkspaceFiles(roster, host, specialist) {
    if (existingFileDependency(host, specialist)) return true
    const callerTryId = publishedCallerTryId(roster)
    return Boolean(callerTryId && existingFileDependency({ name: host.name, tryId: callerTryId }, specialist))
}

// The physical Try cleanup may remove an unmarked workspace left after an interrupted restore.
// Inspect under the Try lock, before starting a run that takes responsibility for that cleanup.
export function assertNativeCanvasWorkspaces(roster) {
    const host = publishedCanvasSource(roster)
    if (!host) return
    const blocked = roster.specialists.filter((specialist) => specialist.fileAccess && hasLocalWorkspaceFiles(roster, host, specialist))
    assertNoGaps(blocked.map((s) => ({ specialist: s.name, capabilities: [localFilesGap] })))
}

function compatibilityGaps(roster, { admitUnavailableTools, exportOnly, deferRoleGrants, hasUploadActor = true }) {
    const host = publishedCanvasSource(roster) || roster
    const gaps = []
    for (const specialist of roster.specialists) {
        const capabilities = new Set(deferRoleGrants ? [] : deferredCapabilities(specialist))
        for (const [enabled, label] of [
            // openManagedFiles always checks both caller identity and sandbox readiness at dispatch.
            [specialist.fileAccess && hasUploadActor !== false && !managedFilesReady(), 'workspace files'],
            [specialist.fileAccess && !exportOnly && hasLocalWorkspaceFiles(roster, host, specialist), localFilesGap]
        ])
            if (enabled) capabilities.add(label)
        if (!exportOnly && specialist.fileAccess && host.name && specialist.name) {
            const savedProfile = host.tryId ? tryProfileName(host.tryId) : host.name
            for (const requirement of specialistFileServiceRequirements(
                specialistProfileName(savedProfile, specialist.name),
                specialist.credentials
            ))
                capabilities.add(requirement)
        }
        if (exportOnly) {
            const check = exportedPlaybookCompanions(specialist.playbooks)
            if (check === 'execution') capabilities.add('playbook requires execution of an unsupported operator dependency')
            if (check === 'unsupported') capabilities.add('unsupported playbook companion file')
        } else {
            for (const gap of prepareNativePlaybooks(roster, specialist).gaps) capabilities.add(gap)
        }
        for (const binding of specialist.modules || []) {
            // Offline inventory continues to list the missing credential. In a live canary its absence need
            // not deny a sibling role. A host key requires an explicit saved or operator binding.
            const unboundSearch = unboundNativeSerp(binding)
            if (
                admitUnavailableTools &&
                unboundSearch &&
                (!process.env.SERPAPI_API_KEY || publishedSearchCredential(roster, specialist, binding))
            )
                continue
            if (!supportsNativeCanvasBinding(binding) && !nativeAnalystBinding(binding)) {
                let hint = needsNativeCanvasCredential(binding) ? ' (select a saved credential)' : ''
                if (unboundSearch)
                    hint = ' (select a saved credential or configure CUTTLELY_NATIVE_SEARCH_CREDENTIALS for the published card)'
                if (binding?.nodeName === 'customRetriever' && !binding.upstream?.vectorStore) hint = ' (connect a supported vector store)'
                capabilities.add('canvas tool ' + nativeNodeLabel(binding) + hint)
            }
        }
        for (const binding of specialist.mcpServers || []) {
            if (
                !nativeAnalystBinding(binding) &&
                !emptyNativeAnalystCard(binding) &&
                !nativeMcpBindingSupported(binding, roster.workspaceId)
            )
                capabilities.add('MCP configuration for ' + nativeNodeLabel(binding))
        }
        if (specialist.trustedOutputs?.length && !nativeAnalystSpecialistSupported(specialist))
            capabilities.add('trusted output without an eligible saved query')
        if (capabilities.size) gaps.push({ specialist: specialist.name, capabilities: [...capabilities] })
    }
    return gaps
}

function nativeNodeLabel(binding) {
    const label = binding?.nodeName
    return typeof label === 'string' && /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(label) ? label : 'unrecognized node'
}

export function nativePrimeInstructions(roster, recall, compactRoster = false) {
    const offeredTools = ['run_specialist', bundledRosterTool, ...(recall?.tools || []).map((tool) => tool.function.name)]
    if (compactRoster) offeredTools.push('describe_specialist')
    return chiefPrompt(roster, { offeredTools, compactRoster })
}

export async function runNativePrime({
    messages,
    roster,
    complete,
    delegate,
    signal,
    budget,
    recall,
    checkRole,
    assertDescriptionAuthority,
    compactRoster = Boolean(assertDescriptionAuthority)
}) {
    function savedRole(args) {
        const specialist = typeof args.name === 'string' && roster.specialists.find((s) => s.name === args.name.trim())
        if (!specialist) throw new HarnessError('forbidden', 'The requested specialist is not on this team.')
        return specialist
    }
    function selectedSpecialist(args) {
        const specialist = savedRole(args)
        if (typeof args.task !== 'string' || !args.task.trim()) throw new HarnessError('bad_task', 'A specialist task is required.')
        return specialist
    }
    function descriptionPage(args) {
        const specialist = savedRole(args)
        const page = args.page ?? 1
        const description = Array.from(chiefRoleDescription(specialist, roster.specialists.filter(hasAnalystTool).length))
        const pageSize = 256
        const pages = Math.ceil(description.length / pageSize)
        if (Object.keys(args).some((key) => key !== 'name' && key !== 'page') || !Number.isSafeInteger(page) || page < 1 || page > pages)
            throw new HarnessError('bad_task', 'Choose an available page from the selected specialist description.')
        const content = JSON.stringify({ page, pages, description: description.slice((page - 1) * pageSize, page * pageSize).join('') })
        return { content, compactContent: 'Previously read specialist description.' }
    }
    const tools = [
        {
            type: 'function',
            function: {
                name: 'run_specialist',
                description: 'Ask one specialist on this team to perform a task and return its result.',
                parameters: {
                    type: 'object',
                    properties: { name: { type: 'string', enum: roster.specialists.map((s) => s.name) }, task: { type: 'string' } },
                    required: ['name', 'task'],
                    additionalProperties: false
                }
            }
        },
        {
            type: 'function',
            function: {
                name: bundledRosterTool,
                description: 'Run one specialist on this harness. Pass the specialist name and the task.',
                parameters: {
                    type: 'object',
                    properties: { name: { type: 'string' }, task: { type: 'string' } },
                    required: ['name', 'task']
                }
            }
        }
    ]
    const describeTool = {
        type: 'function',
        function: {
            name: 'describe_specialist',
            description: 'Read a page of one saved specialist’s existing routing description and source scope.',
            parameters: {
                type: 'object',
                properties: {
                    name: { type: 'string', enum: roster.specialists.map((s) => s.name) },
                    page: { type: 'integer', minimum: 1 }
                },
                required: ['name'],
                additionalProperties: false
            }
        }
    }
    if (compactRoster && assertDescriptionAuthority) tools.push(describeTool)
    function compactRoutingDescription(first) {
        if (first?.role !== 'system' || typeof first.content !== 'string') return
        const publishedInstructions = nativePrimeInstructions(roster, recall)
        if (first.content !== publishedInstructions && !first.content.startsWith(publishedInstructions + '\n\nSession memory:\n')) return
        const compact = nativePrimeInstructions(roster, recall, true) + first.content.slice(publishedInstructions.length)
        if (compact.length < first.content.length) return { content: compact, tool: describeTool }
    }
    return runNativeToolLoop({
        messages,
        compactSystem: !compactRoster && assertDescriptionAuthority ? compactRoutingDescription : undefined,
        tools: [...tools, ...(recall?.tools || [])],
        complete,
        signal,
        budget,
        // A saved team can have more than eight specialists. Keep individual model batches bounded.
        maxCalls: 40,
        maxBatchCalls: 8,
        limitCode: 'delegation_limit',
        validateCall: (name, args) => {
            if (name === 'run_specialist' || name === bundledRosterTool) {
                const specialist = selectedSpecialist(args)
                checkRole?.(specialist)
            }
            if (name === 'describe_specialist') {
                assertDescriptionAuthority()
                descriptionPage(args)
            }
        },
        execute: (name, args) => {
            if (name === 'describe_specialist') {
                assertDescriptionAuthority()
                return descriptionPage(args)
            }
            if (name === 'session_search') return recall.execute(name, args)
            return delegate(selectedSpecialist(args), args.task.trim())
        }
    })
}

export async function runNativeToolLoop({
    messages,
    tools,
    complete,
    execute,
    aliases,
    validateCall,
    signal,
    budget,
    maxCalls,
    maxBatchCalls = maxCalls,
    queueCall,
    compactSystem,
    beforeFinish,
    limitCode
}) {
    const transcript = [...messages]
    const allowed = new Set(tools.map((tool) => tool.function.name))
    // Only evict a replayable tool result after the model has seen its complete batch.
    const readResults = []
    let seenSourceReceipts = []
    const freshSourceReceipts = []
    const freshBrowserPages = []
    const savedDeclarations = []
    let pendingReads = []
    let remaining = maxCalls
    let finishRetries = 0
    let authoringInputRetries = 0
    for (;;) {
        signal?.throwIfAborted()
        if (budget) {
            let tokens = transcript.reduce(
                (total, message) =>
                    total +
                    estimateTokens(message.content) +
                    (message.tool_calls ? estimateTokens(JSON.stringify(message.tool_calls)) : 0) +
                    Math.ceil(modelReplayCharacters(message) / CHARS_PER_TOKEN),
                0
            )
            // Prefer deferring generated roster descriptions to losing the latest tool evidence.
            if (tokens > budget && compactSystem) {
                const replacement = compactSystem(transcript[0])
                if (replacement) {
                    tokens -= estimateTokens(transcript[0].content) - estimateTokens(replacement.content)
                    transcript[0] = { ...transcript[0], content: replacement.content }
                    tools = [...tools, replacement.tool]
                    allowed.add(replacement.tool.function.name)
                }
                compactSystem = undefined
            }
            // Only the drawing worker can attest that the exact saved class was registered.
            // The original call already ran and its durable receipt keeps its identity.
            while (tokens > budget && savedDeclarations.length) {
                const { message, id, text } = savedDeclarations.shift()
                const original = message.tool_calls
                message.tool_calls = original.map((call) =>
                    call.id === id ? { ...call, function: { ...call.function, arguments: JSON.stringify({ code: text }) } } : call
                )
                tokens += estimateTokens(JSON.stringify(message.tool_calls)) - estimateTokens(JSON.stringify(original))
            }
            while (tokens > budget && readResults.length) {
                const { message, compactContent } = readResults.shift()
                tokens -= estimateTokens(message.content) - estimateTokens(compactContent)
                message.content = compactContent
            }
            for (const { message, minimum } of seenSourceReceipts) {
                if (tokens <= budget) break
                tokens -= estimateTokens(message.content) - estimateTokens(minimum)
                message.content = minimum
            }
            const fresh = [...freshSourceReceipts]
            if (tokens > budget) {
                for (const { message, prepare } of freshBrowserPages) {
                    const receipt = await prepare()
                    if (receipt && receipt.minimum.length < message.content.length) fresh.push({ message, ...receipt })
                }
            }
            if (tokens > budget && fresh.length) {
                // Reserve every complete report and its coverage before distributing room for supplemental observations.
                let extra = budget - tokens
                for (const { message, minimum } of fresh) extra += estimateTokens(message.content) - estimateTokens(minimum)
                if (extra >= 0) {
                    for (const [i, { message, minimum, fit }] of fresh.entries()) {
                        const floor = estimateTokens(minimum)
                        const available = floor + Math.floor(extra / (fresh.length - i))
                        const fitted = fit(available * CHARS_PER_TOKEN)
                        const cost = estimateTokens(fitted)
                        tokens += cost - estimateTokens(message.content)
                        extra -= cost - floor
                        message.content = fitted
                    }
                }
            }
            if (tokens > budget) throw new HarnessError('context_limit', 'The native agent exhausted its turn context.')
        }
        // For the next pass retain only the minimum already-issued presentation of this batch.
        seenSourceReceipts = freshSourceReceipts.map(({ message, minimum }) => ({ message, minimum }))
        freshSourceReceipts.length = 0
        freshBrowserPages.length = 0
        const reply = await complete(transcript, tools)
        readResults.push(...pendingReads)
        pendingReads = []
        signal?.throwIfAborted()
        if (!reply.toolCalls.length) {
            const correction = finishRetries < 2 && (await beforeFinish?.())
            if (!correction) return reply.content
            finishRetries += 1
            transcript.push(modelReplyMessage(reply, { role: 'assistant', content: reply.content }), { role: 'user', content: correction })
            continue
        }
        if (reply.toolCalls.length > remaining || reply.toolCalls.length > maxBatchCalls)
            throw new HarnessError(limitCode, 'The native agent reached its tool call limit.')
        remaining -= reply.toolCalls.length
        const calls = reply.toolCalls.map((call) => {
            let name = call.function?.name
            if (!allowed.has(name)) {
                name = aliases?.get(name)
                if (!name || !allowed.has(name)) throw new HarnessError('forbidden', 'The requested tool is unavailable to this agent.')
            }
            let args
            try {
                args = JSON.parse(call.function.arguments)
            } catch {
                throw new HarnessError('bad_task', 'Invalid tool arguments.')
            }
            if (!args || typeof args !== 'object' || Array.isArray(args))
                throw new HarnessError('bad_task', 'Expected tool arguments as an object.')
            return { name, id: call.id, args }
        })
        if (validateCall) {
            try {
                for (const call of calls) await validateCall(call.name, call.args)
            } catch (error) {
                signal?.throwIfAborted()
                if (!(error instanceof NativeAuthoringInputError) || authoringInputRetries >= 2) throw error
                authoringInputRetries += 1
                // Nothing in this batch was queued or dispatched. Preserve the provider's
                // continuation and answer every call ID without replaying completed work.
                transcript.push(modelReplyMessage(reply, { role: 'assistant', content: reply.content, tool_calls: reply.toolCalls }))
                for (const call of calls)
                    transcript.push({
                        role: 'tool',
                        tool_call_id: call.id,
                        content: JSON.stringify({
                            error: 'This entire tool batch was not executed because renderer input validation failed.',
                            correction: error.message,
                            executed: false,
                            instruction:
                                'Correct the renderer arguments using its declared schema, or use another already offered authorized tool. Preserve the requested content, completed work and existing interpreter state.'
                        })
                    })
                continue
            }
        }
        // Commit the whole validated batch before dispatch. Calls left in this state
        // when a worker dies never reached a tool.
        if (queueCall) for (const call of calls) call.receipt = queueCall(call.name)
        const issued = modelReplyMessage(reply, { role: 'assistant', content: reply.content, tool_calls: reply.toolCalls })
        transcript.push(issued)
        for (const call of calls) {
            signal?.throwIfAborted()
            const result = await execute(call.name, call.args, call.receipt)
            const content = typeof result === 'string' ? result : result.content
            const message = { role: 'tool', tool_call_id: call.id, content }
            transcript.push(message)
            if (result[declaredSavedDrawing] && call.name === 'execute_code')
                savedDeclarations.push({ message: issued, id: call.id, text: result[declaredSavedDrawing] })
            if (result[replayableBrowserPage]) freshBrowserPages.push({ message, prepare: result[replayableBrowserPage] })
            if (result[verifiedSourceEvidence]) freshSourceReceipts.push({ message, ...result[verifiedSourceEvidence] })
            if (result.compactContent && result.compactContent.length < content.length)
                pendingReads.push({ message, compactContent: result.compactContent })
        }
    }
}
