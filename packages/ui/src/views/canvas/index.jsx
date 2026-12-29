import { useEffect, useMemo, useRef, useState, useCallback, useContext, lazy, Suspense } from 'react'
import ReactFlow, { addEdge, Controls, Background, ReactFlowProvider, useNodesState, useEdgesState } from 'reactflow'
import 'reactflow/dist/style.css'

import { useDispatch, useSelector, useStore } from 'react-redux'
import { Link as RouterLink, useNavigate, useLocation } from 'react-router-dom'
import {
    REMOVE_DIRTY,
    SET_DIRTY,
    SET_CHATFLOW,
    SET_NODE_PACK_INDEX,
    enqueueSnackbar as enqueueSnackbarAction,
    closeSnackbar as closeSnackbarAction
} from '@/store/actions'
import { cloneDeep } from 'lodash'

// material-ui
import { Toolbar, Box, AppBar, Button, Fab, Typography } from '@mui/material'
import { useTheme } from '@mui/material/styles'

// project imports
import CanvasNode from './CanvasNode'
import ButtonEdge from './ButtonEdge'
import StickyNote from './StickyNote'
import TidyLayoutButton from './TidyLayoutButton'
import CanvasHeader from './CanvasHeader'
import CanvasStarterChecklist from './CanvasStarterChecklist'
import { placeMeasuredDrops, placeNewNode } from '@/utils/canvasStarter'
import { detachManagedPostgresNode, isHarnessSpecialistNode, parseQueryLabSettings, queryLabVisible } from './queryLab/model'
import { queryLabMissingReason, queryLabRequestedFromSearch } from './queryLab/copy'
import UnsavedSelectionDialog from './queryLab/UnsavedSelectionDialog'
import QueryLabEditJsonDialog from './QueryLabEditJsonDialog'
import { pasteEventTargetsEditJsonDialog, serializeEditableCanvas } from './editCanvasJson'
import { requestOpenPin } from './pinnedQueries/openPinBus'
import { subscribeActiveBulkJob } from './pinnedQueries/BulkPinnedQueryTest'

const QueryLabWorkbench = lazy(() => import('./queryLab/QueryLabWorkbench'))
import CanvasLoadGuard, { canvasLoadBlocked, canvasLoadRetryRequest, createdFlowRouteAction, flowLoadAction } from './CanvasLoadGuard'
import AddNodes from './AddNodes'
import NodeSidePanel from './NodeSidePanel'
import ConfirmDialog from '@/ui-component/dialog/ConfirmDialog'
import DraftConflictDialog from '@/ui-component/dialog/DraftConflictDialog'
import ChatPopUp from '@/views/chatmessage/ChatPopUp'
import VectorStorePopUp from '@/views/vectorstore/VectorStorePopUp'
import EtlPanel from '@/views/etl/EtlPanel'
import { flowContext } from '@/store/context/ReactFlowContext'
import { CanvasPanelContext } from '@/store/context/CanvasPanelContext'

// API
import nodesApi from '@/api/nodes'
import chatflowsApi from '@/api/chatflows'
import harnessesApi from '@/api/harnesses'
import credentialsApi from '@/api/credentials'
import { rebindImportedFlow } from '@/utils/credentialRebind'
import BuildLandingDialog from '@/ui-component/dialog/BuildLandingDialog'
import etlApi from '@/api/etl'
import flowDraftsApi from '@/api/flowDrafts'
import { reconcileLiveUpdatedDate } from '@/utils/queryLab'

// Hooks
import useApi from '@/hooks/useApi'
import useCanvasOpenRequest from '@/hooks/useCanvasOpenRequest'
import useConfirm from '@/hooks/useConfirm'
import useCanvasLook from '@/hooks/useCanvasLook'
import useSaveQueue from '@/hooks/useSaveQueue'
import { useAuth } from '@/hooks/useAuth'

// icons
import {
    IconX,
    IconRefreshAlert,
    IconMagnetFilled,
    IconMagnetOff,
    IconArtboard,
    IconArtboardOff,
    IconLayoutSidebarRight,
    IconLayoutSidebarRightFilled
} from '@tabler/icons-react'

// utils
import { getUniqueNodeId, getUpsertDetails, showHideInputAnchors, showHideInputParams, updateOutdatedNodeData } from '@/utils/genericHelper'
import { anyNeedsSync, applyEdgeRefs, healImportedFlow, stageCanvasPayload } from '@/utils/edgeRefs'
import { readyToFit, FIT_ON_OPEN } from '@/utils/canvasFit'
import { canvasAddress, newCanvasType } from '@/utils/canvasKind'
import { templateKeyNote, templateWithYourKey } from '@/utils/yourKey'
import { templateSettingsMessage } from '@/utils/templateSettingsNote'
import useNotifier from '@/utils/useNotifier'
import { usePrompt } from '@/utils/usePrompt'
import { CHATFLOW_NEEDS_ENDING_NODE, chatflowCanChat } from '@/utils/chatflowReady'
import { harnessChatBlock, reservedHarnessNameMessage } from '@/utils/harnessChatReady'
import { nodeMoved } from '@/utils/canvasDirty'
import { panelNode, panToKeepInView } from '@/utils/canvasLook'
import { createCanvasDeleteQueue, panelStateWhenNodesChange } from '@/views/canvas/cardActions'
import { flowiseCanvasJson } from '@/utils/flowiseImport'
import { untrustFlow } from '@/utils/importVerify'
import { hydrateLangflowFlow, isLangflowExport, langflowToFlowise } from '@/utils/langflowImport'
import { hydrateRawCanvasNodes, normalizeCanvasFlow, repairFlowEdges, specsByName, stripRawCanvasMarker } from '@/utils/normalizeCanvasFlow'
import { canvasFlowText, canvasTextToApply, draftStatusOpenDecision, planCanvasSave } from '@/utils/flowDrafts'
import { applyCredentialInput, canvasSaveDocument, liveSavePreflightForRoute } from '@/utils/canvasSave'
import { draftSaveWasTurnedOff, planHarnessDraftFallback, planNewHarnessSave } from '@/utils/harnessSave'
import {
    asSavedCards,
    canvasIsEmpty,
    compactForNewLook,
    harnessNameFrom,
    pipelineNameFrom,
    starterQuestionsAfterCreate,
    starterQuestionsOf,
    stashNewCanvas,
    takeLanding,
    missingCredentialsText,
    noteSavedBuild,
    starterQuestionsSaveEntry,
    takeSavedBuild,
    withStarterQuestions
} from '@/utils/buildWithAI'

// const
import { adoptImportedIdentity, draftStatusWhenImportUnknown, preserveImportHold } from '@/utils/importVerify'
import { uiBaseURL } from '@/store/constant'
import { requestFailureMessage, saveFailureMessage } from '@/utils/errorSummary'

const nodeTypes = { customNode: CanvasNode, stickyNote: StickyNote }
const edgeTypes = { buttonedge: ButtonEdge }

// ==============================|| CANVAS ||============================== //

const Canvas = () => {
    const theme = useTheme()
    const navigate = useNavigate()
    const { hasAssignedWorkspace, hasPermission } = useAuth()

    const { pathname, state, search } = useLocation()
    const templateFlowData = state ? state.templateFlowData : ''

    const { kind, id: chatflowId } = canvasAddress(pathname, document.location.pathname)
    const isAgentCanvas = kind === 'agentcanvas'
    const isHarnessCanvas = kind === 'harnesscanvas'
    const isEtlCanvas = kind === 'etlcanvas'
    const isChatCanvas = !isAgentCanvas && !isHarnessCanvas && !isEtlCanvas
    const canvasTitle = isEtlCanvas ? 'Pipeline' : isHarnessCanvas ? 'Harness' : isAgentCanvas ? 'Agent' : 'Chatflow'

    const { confirm } = useConfirm()

    const dispatch = useDispatch()
    const store = useStore()
    const customization = useSelector((state) => state.customization)
    const canvas = useSelector((state) => state.canvas)
    const currentUserId = useSelector((state) => state.auth?.user?.id || '')
    const canvasRef = useRef(canvas)
    canvasRef.current = canvas
    const [canvasDataStore, setCanvasDataStore] = useState(canvas)
    const [chatflow, setChatflow] = useState(null)
    const queryLabSettings = useMemo(() => parseQueryLabSettings(chatflow?.chatbotConfig), [chatflow?.chatbotConfig])
    const isQueryLabVisible = useMemo(
        () => queryLabVisible(isHarnessCanvas ? 'HARNESS' : chatflow?.type, queryLabSettings),
        [isHarnessCanvas, chatflow?.type, queryLabSettings]
    )
    const [studioMode, setStudioMode] = useState('canvas')
    const pendingAddSpecialistRef = useRef(false)
    const queryLabRequested = queryLabRequestedFromSearch(search)
    // Query Lab selection edits live in the workbench until they are applied, so they never mark the canvas dirty.
    const queryLabRef = useRef(null)
    const [queryLabSelectionDirty, setQueryLabSelectionDirty] = useState(false)
    const queryLabSelectionDirtyRef = useRef(false)
    queryLabSelectionDirtyRef.current = queryLabSelectionDirty
    const handleQueryLabSelectionDirty = useCallback((dirty) => setQueryLabSelectionDirty(Boolean(dirty)), [])
    const [queryLabContractDirty, setQueryLabContractDirty] = useState(false)
    const queryLabContractDirtyRef = useRef(false)
    queryLabContractDirtyRef.current = queryLabContractDirty
    const handleQueryLabContractDirty = useCallback((dirty) => setQueryLabContractDirty(Boolean(dirty)), [])
    const [unsavedSelectionPrompt, setUnsavedSelectionPrompt] = useState(null)
    const [unsavedSelectionBusy, setUnsavedSelectionBusy] = useState(false)
    const [unsavedSelectionError, setUnsavedSelectionError] = useState(null)
    const [editJsonQueryLabPrompt, setEditJsonQueryLabPrompt] = useState(null)
    const [editJsonQueryLabBusy, setEditJsonQueryLabBusy] = useState(false)
    const [editJsonQueryLabError, setEditJsonQueryLabError] = useState(null)
    const [editJsonDirty, setEditJsonDirty] = useState(false)
    const interceptQueryLabExit = useCallback((blocker) => {
        if (!queryLabSelectionDirtyRef.current && !queryLabContractDirtyRef.current) return false
        setUnsavedSelectionError(null)
        setUnsavedSelectionPrompt(blocker)
        return true
    }, [])
    const [queryLabFocusNodeId, setQueryLabFocusNodeId] = useState(null)
    const [queryLabFocusRequest, setQueryLabFocusRequest] = useState(0)
    const [pendingDetachNodeIds, setPendingDetachNodeIds] = useState([])
    const wasCanvasDirtyRef = useRef(false)
    useEffect(() => {
        const dirtyNow = Boolean(canvasDataStore.isDirty)
        if (wasCanvasDirtyRef.current && !dirtyNow) setPendingDetachNodeIds((current) => (current.length ? [] : current))
        wasCanvasDirtyRef.current = dirtyNow
    }, [canvasDataStore.isDirty])
    const [pinJobRunning, setPinJobRunning] = useState(false)
    useEffect(() => {
        if (!isQueryLabVisible && studioMode !== 'canvas') {
            setStudioMode('canvas')
        }
    }, [isQueryLabVisible, studioMode])
    useEffect(() => {
        if (queryLabRequested && isQueryLabVisible) setStudioMode('queryLab')
    }, [queryLabRequested, isQueryLabVisible])
    useEffect(() => {
        const activeFlowId = chatflow?.id || chatflowId
        if (!activeFlowId) {
            setPinJobRunning(false)
            return undefined
        }
        return subscribeActiveBulkJob(activeFlowId, setPinJobRunning)
    }, [chatflow?.id, chatflowId])
    const [draftStatus, setDraftStatusState] = useState(null)
    const [draftStatusLoad, setDraftStatusLoad] = useState({ flowId: null, known: false, loading: false, error: null })
    const [draftStatusRetry, setDraftStatusRetry] = useState(0)
    const draftStatusRef = useRef(null)
    const fitOnOpenRef = useRef(false)
    const pendingSaveNameRef = useRef('')
    // A flow this canvas just created. Its new URL must not reload it from the server over newer edits.
    const createdFlowIdRef = useRef(null)
    // The flow this canvas is on. chatflowId is read from the address on every render, and create sets the new
    // address before its state updates render; createdFlowIdRef also covers a render that reads the address first.
    const routeFlowId = chatflowId || createdFlowIdRef.current
    const routeFlowIdRef = useRef(routeFlowId)
    routeFlowIdRef.current = routeFlowId
    const openRequest = useCanvasOpenRequest()
    const abortOpenRequest = openRequest.abort
    // A newly created flow is still the same queue scope. Moving between saved routes is not: disposing the old
    // queue prevents a late save from recording its draft base or callbacks on the newly opened canvas.
    const saveQueueRouteKey = createdFlowIdRef.current === chatflowId ? '' : chatflowId
    const draftSave = useSaveQueue({
        chatflowsApi,
        flowDraftsApi,
        dispatch,
        enqueueSnackbar: enqueueSnackbarAction,
        closeSnackbar: closeSnackbarAction,
        openRequestSignalFor: openRequest.signalFor,
        routeKey: saveQueueRouteKey
    })
    const canvasBlocked = canvasLoadBlocked(routeFlowId, draftStatusLoad)
    const setDraftStatus = (status) => {
        draftStatusRef.current = status
        setDraftStatusState(status)
    }
    const chatflowRef = useRef(null)
    // Build with AI on a chatflow: starter questions wait here until the first save, and a built chatflow that was
    // never saved keeps Live empty on that first save, so it lands as a draft.
    const builderStartersRef = useRef([])
    const firstSaveAsDraftRef = useRef(false)
    const [builtResult, setBuiltResult] = useState(null)
    const pendingLangflow = useRef(null)
    const pendingMigration = useRef(null)
    const dragOrigin = useRef(new Map())
    chatflowRef.current = chatflow
    const { reactFlowInstance, setReactFlowInstance, deleteNode, deleteSelection, applyingDelete, bindCanvasState, duplicateNode } =
        useContext(flowContext)

    // ==============================|| Snackbar ||============================== //

    useNotifier()
    const enqueueSnackbar = (...args) => dispatch(enqueueSnackbarAction(...args))
    const closeSnackbar = (...args) => dispatch(closeSnackbarAction(...args))

    // ==============================|| ReactFlow ||============================== //

    const [nodes, setNodes, onNodesChange] = useNodesState()
    const pendingDropPositions = useRef(new WeakSet())
    const [edges, setEdges, onEdgesChange] = useEdgesState()
    const queryLabSpecialistCount = useMemo(() => (Array.isArray(nodes) ? nodes.filter(isHarnessSpecialistNode).length : 0), [nodes])
    bindCanvasState(setNodes, setEdges)
    // Keyboard Delete and Backspace emit remove changes for every selected card and its lines. One pass deletes
    // that whole set. Drag and select still go through the React Flow handler. The pipeline canvas uses this too.
    const deleteSelectionRef = useRef(deleteSelection)
    deleteSelectionRef.current = deleteSelection
    const deleteQueue = useMemo(() => createCanvasDeleteQueue((batch) => deleteSelectionRef.current?.(batch)), [])
    const applyNodesChange = useCallback(
        (changes) => {
            onNodesChange(changes)
            if (changes.some((change) => change.type === 'dimensions')) {
                setNodes((current) => placeMeasuredDrops(current, pendingDropPositions.current))
            }
        },
        [onNodesChange, setNodes]
    )
    const handleNodesChange = useCallback(
        (changes) => {
            if (applyingDelete?.current) applyNodesChange(changes)
            else deleteQueue.nodes(changes, applyNodesChange)
        },
        [applyingDelete, deleteQueue, applyNodesChange]
    )
    const handleEdgesChange = useCallback(
        (changes) => {
            if (applyingDelete?.current) onEdgesChange(changes)
            else deleteQueue.edges(changes, onEdgesChange)
        },
        [applyingDelete, deleteQueue, onEdgesChange]
    )

    const [, setSelectedNode] = useState(null)
    const [canvasLook, setCanvasLook] = useCanvasLook()
    const sidePanelOn = canvasLook === 'panel'
    const [panelNodeId, setPanelNodeId] = useState(null)
    const [isUpsertButtonEnabled, setIsUpsertButtonEnabled] = useState(false)
    const [isSyncNodesButtonEnabled, setIsSyncNodesButtonEnabled] = useState(false)
    const [isSnappingEnabled, setIsSnappingEnabled] = useState(false)
    const [paletteOpen, setPaletteOpen] = useState(false)
    const [isBackgroundEnabled, setIsBackgroundEnabled] = useState(true)

    const reactFlowWrapper = useRef(null)

    const [lastUpdatedDateTime, setLasUpdatedDateTime] = useState('')

    useEffect(() => {
        if (!canvas.chatflow?.id || !canvas.chatflow?.updatedDate) return
        if (chatflowId && canvas.chatflow.id !== chatflowId) return
        setLasUpdatedDateTime((current) => reconcileLiveUpdatedDate(current, canvas.chatflow.updatedDate))
    }, [canvas.chatflow?.id, canvas.chatflow?.updatedDate, chatflowId])
    // ==============================|| Chatflow API ||============================== //

    const getNodesApi = useApi(nodesApi.getAllNodes)
    const getPackIndexApi = useApi(nodesApi.getNodePackIndex)
    const [duplicateSourceId, setDuplicateSourceId] = useState('')
    const getSpecificChatflowApi = useApi(chatflowsApi.getSpecificChatflow, { currentOnly: true })
    // The flow id of the latest saved-flow request; a result counts only while it matches the route (flowLoadAction).
    const requestedFlowIdRef = useRef(null)
    const requestFlow = (id) => {
        requestedFlowIdRef.current = id
        getSpecificChatflowApi.request(id, { signal: openRequest.start(id) })
    }
    // ==============================|| Events & Actions ||============================== //

    const onConnect = (params) => {
        const newEdge = {
            ...params,
            type: 'buttonedge',
            id: `${params.source}-${params.sourceHandle}-${params.target}-${params.targetHandle}`
        }

        setNodes((currentNodes) => {
            const result = applyEdgeRefs(currentNodes, [newEdge], {
                canvasType: isAgentCanvas ? 'MULTIAGENT' : 'CHATFLOW',
                overwrite: true
            })
            for (const message of result.unmatched) showImportError(message)
            return result.nodes
        })

        setEdges((eds) => addEdge(newEdge, eds))
        setTimeout(() => setDirty(), 0)
    }

    const showImportError = (message) => {
        enqueueSnackbar({
            message,
            options: {
                key: new Date().getTime() + Math.random(),
                variant: 'warning',
                persist: true,
                action: (key) => (
                    <Button style={{ color: 'white' }} onClick={() => closeSnackbar(key)}>
                        <IconX />
                    </Button>
                )
            }
        })
    }

    const commitLangflow = (payload, catalog) => {
        const hydrated = hydrateLangflowFlow(payload.flow, catalog)
        if (!hydrated.ok) {
            showImportError(hydrated.reason)
            return
        }
        setNodes(hydrated.nodes)
        setEdges(hydrated.edges)
        setTimeout(() => setDirty(), 0)
        if (!chatflowRef.current?.id && payload.name) {
            dispatch({ type: SET_CHATFLOW, chatflow: { name: payload.name } })
        }
    }

    const queueLangflow = (payload) => {
        if (Array.isArray(getNodesApi.data)) {
            pendingLangflow.current = null
            commitLangflow(payload, getNodesApi.data)
            return
        }
        pendingLangflow.current = payload
    }

    const canvasSpecs = () => specsByName(Array.isArray(getNodesApi.data) ? getNodesApi.data : canvas.componentNodes)

    const applyFlowiseCanvas = (canvasText) => {
        const specs = canvasSpecs()
        const flowData = normalizeCanvasFlow(untrustFlow(JSON.parse(canvasText)), specs)
        const healed = healImportedFlow(flowData.nodes || [], flowData.edges || [], specs, {
            canvasType: isAgentCanvas ? 'MULTIAGENT' : 'CHATFLOW',
            updateNodeData: updateOutdatedNodeData,
            showHide: { params: showHideInputParams, anchors: showHideInputAnchors }
        })
        setNodes(healed.nodes)
        setEdges(healed.edges)
        for (const message of healed.attention) showImportError(message)
        setTimeout(() => setDirty(), 0)
    }

    const queueMigration = (payload) => {
        const staged = stageCanvasPayload(payload, getNodesApi.data)
        pendingMigration.current = staged.pending
        if (staged.ready) importFlowiseCanvas(JSON.stringify(staged.ready.flow))
    }

    const importFlowiseCanvas = async (flowiseText) => {
        let parsed
        try {
            parsed = JSON.parse(flowiseText)
        } catch {
            applyFlowiseCanvas(flowiseText)
            return
        }
        const rebound = await rebindImportedFlow(parsed)
        if (!rebound.ok) {
            showImportError(rebound.message)
            return
        }
        applyFlowiseCanvas(JSON.stringify(rebound.flow))
    }

    const handleLoadFlow = (file, expect = 'either') => {
        let parsed
        try {
            parsed = JSON.parse(file)
        } catch (e) {
            console.error(e)
            showImportError(
                expect === 'langflow' ? 'That file is not a Langflow export.' : 'That file is not a supported canvas JSON export.'
            )
            return
        }
        if (parsed && parsed.cuttlelyLangflow && parsed.flow) {
            queueLangflow(parsed)
            return
        }
        if (parsed && parsed.cuttlelyMigration && parsed.flow) {
            queueMigration(parsed)
            return
        }
        const langflow = isLangflowExport(parsed)
        const flowise = langflow ? null : flowiseCanvasJson(parsed)
        if (expect === 'flowise') {
            if (!flowise) {
                showImportError(
                    langflow ? 'That file is Langflow JSON. Use Import Langflow JSON.' : 'That file is not a supported canvas JSON export.'
                )
                return
            }
            importFlowiseCanvas(flowise)
            return
        }
        if (expect === 'langflow' || (expect === 'either' && langflow)) {
            if (!langflow) {
                showImportError(flowise ? 'Use Load Cuttlely JSON for this canvas export.' : 'That file is not a Langflow export.')
                return
            }
            const result = langflowToFlowise(parsed)
            if (!result.ok) {
                showImportError(result.reason)
                return
            }
            queueLangflow({ cuttlelyLangflow: true, name: result.name, flow: result.flow })
            return
        }
        if (!flowise) {
            showImportError('That file is not a supported canvas JSON export.')
            return
        }
        importFlowiseCanvas(flowise)
    }

    const handleDeleteFlow = async () => {
        const confirmPayload = {
            title: `Delete`,
            description: `Delete ${canvasTitle} ${chatflow.name}?`,
            confirmButtonName: 'Delete',
            cancelButtonName: 'Cancel'
        }
        const isConfirmed = await confirm(confirmPayload)

        if (isConfirmed) {
            try {
                await chatflowsApi.deleteChatflow(chatflow.id)
                localStorage.removeItem(`${chatflow.id}_INTERNAL`)
                navigate(isEtlCanvas ? '/etl' : isHarnessCanvas ? '/harnesses' : isAgentCanvas ? '/agentflows' : '/')
            } catch (error) {
                enqueueSnackbar({
                    message: requestFailureMessage(error),
                    options: {
                        key: new Date().getTime() + Math.random(),
                        variant: 'error',
                        persist: true,
                        action: (key) => (
                            <Button style={{ color: 'white' }} onClick={() => closeSnackbar(key)}>
                                <IconX />
                            </Button>
                        )
                    }
                })
            }
        }
    }

    const reloadSharedDraft = () => {
        draftSave.dismiss()
        if (!chatflow?.id) return
        requestFlow(chatflow.id)
    }

    // The merged canvas from the conflict review screen. It replaces the cards and stays unsaved, so the
    // next Save sends the hash of the draft the other person saved.
    const applyMergedDraft = (text, theirs) => {
        if (!canvasTextToApply(text)) return
        try {
            const flow = readGraph(text)
            setNodes(flow.nodes || [])
            setEdges(flow.edges || [])
        } catch {
            return
        }
        // The settings panel's dropdowns keep the value they opened with, so the panel closes on a new canvas.
        setPanelNodeId(null)
        draftSave.adopt(theirs)
        if (theirs?.status) setDraftStatus(theirs.status)
        draftSave.dismiss()
        setTimeout(() => setDirty(), 0)
    }

    // Publish answered 409: the open editor is "mine" for the review screen.
    const reviewPublishConflict = (found) => {
        if (!chatflow?.id || !reactFlowInstance) return
        // Save anyway from the review screen keeps the flow's name.
        pendingSaveNameRef.current = chatflow.name || ''
        draftSave.openConflict(chatflow.id, found, JSON.stringify(canvasSaveDocument(reactFlowInstance)))
    }

    const normalizeForMerge = (flow) => normalizeCanvasFlow(flow, canvasSpecs())

    const queueStarterQuestions = (savedFlow, questions, saveRev, finish) => {
        if (!isChatCanvas || !questions.length) {
            finish(savedFlow)
            return
        }
        const continuation = starterQuestionsSaveEntry({
            savedFlow,
            questions,
            rev: saveRev,
            save: chatflowsApi.updateChatflow,
            isCurrent: () => builderStartersRef.current === questions,
            clear: () => {
                builderStartersRef.current = []
            },
            onAck: (saved) => {
                dispatch({ type: SET_CHATFLOW, chatflow: saved })
                setLasUpdatedDateTime(saved.updatedDate)
            },
            onSettled: (saved) => finish(saved),
            onError: (error) => errorFailed(saveFailureMessage(error, 'Saving the starter questions failed'))
        })
        if (!continuation) {
            if (builderStartersRef.current === questions) builderStartersRef.current = []
            finish(savedFlow)
            return
        }
        draftSave.runNonReplay(continuation, { internal: true })
    }

    const queueLiveSave = ({
        flowId = chatflow.id,
        flowName = chatflow.name,
        body,
        saveRev,
        baseUpdatedDate,
        notice,
        beforeWrite,
        starterQuestions = [],
        internal = false
    }) => {
        const isStartingRoute = () => Boolean(liveSavePreflightForRoute({ flowId }, routeFlowIdRef.current))
        draftSave.saveLive(
            {
                id: flowId,
                rev: saveRev,
                body: { ...body, expectedLiveUpdatedDate: baseUpdatedDate },
                baseUpdatedDate,
                beforeWrite,
                onAck: (saved) => {
                    if (!isStartingRoute()) return
                    dispatch({ type: SET_CHATFLOW, chatflow: saved })
                    setLasUpdatedDateTime(saved.updatedDate)
                    queueStarterQuestions(saved, starterQuestions, saveRev, () => saveChatflowSuccess(notice, saveRev))
                },
                onChanged: async (stored) => {
                    if (!isStartingRoute()) return
                    const isConfirmed = await confirm({
                        title: `Confirm Change`,
                        description: `${canvasTitle} ${flowName} has changed since you have opened, overwrite changes?`,
                        confirmButtonName: 'Confirm',
                        cancelButtonName: 'Cancel'
                    })
                    if (isConfirmed && isStartingRoute())
                        queueLiveSave({
                            flowId,
                            flowName,
                            body,
                            saveRev,
                            baseUpdatedDate: stored?.updatedDate,
                            notice,
                            starterQuestions,
                            internal: true
                        })
                },
                onError: (error) => {
                    if (isStartingRoute()) errorFailed(apiErrorText(error))
                }
            },
            { internal }
        )
    }

    const handleSaveFlowName = (name, callbacks = {}) => {
        draftSave.runNonReplay(
            {
                id: chatflow.id,
                send: () => chatflowsApi.updateChatflow(chatflow.id, { name }),
                onAck: callbacks.onAck,
                onError: callbacks.onError
            },
            { internal: true }
        )
    }

    const createdLiveEntry = (created, body, saveRev, baseUpdatedDate, notice, starterQuestions = []) => {
        const isCreatedRoute = () => Boolean(liveSavePreflightForRoute({ flowId: created.id }, routeFlowIdRef.current))
        return {
            kind: 'live',
            id: created.id,
            rev: saveRev,
            body,
            baseUpdatedDate,
            onAck: (saved) => {
                if (!isCreatedRoute()) return
                dispatch({ type: SET_CHATFLOW, chatflow: saved })
                setLasUpdatedDateTime(saved.updatedDate)
                queueStarterQuestions(saved, starterQuestions, saveRev, () => saveChatflowSuccess(notice || created.accessNotice, saveRev))
            },
            onChanged: async (stored) => {
                if (!isCreatedRoute()) return
                const isConfirmed = await confirm({
                    title: `Confirm Change`,
                    description: `${canvasTitle} ${created.name} has changed since you have opened, overwrite changes?`,
                    confirmButtonName: 'Confirm',
                    cancelButtonName: 'Cancel'
                })
                if (isConfirmed && isCreatedRoute())
                    draftSave.saveLive(createdLiveEntry(created, body, saveRev, stored?.updatedDate, notice, starterQuestions), {
                        internal: true
                    })
            },
            onError: (error) => {
                if (isCreatedRoute()) errorFailed(apiErrorText(error))
            }
        }
    }

    const createdSnapshotEntry = (created, status, { flowData, name, saveRev, notice, starterQuestions = [] }) => {
        const plan = planCanvasSave({ mode: status?.mode, name, savedName: created.name, flowData, hasId: true })
        if (plan.draft) {
            return {
                kind: 'draft',
                id: created.id,
                rev: saveRev,
                flowData: plan.draft.flowData,
                liveFlowData: created.flowData,
                name,
                onAck: (savedStatus, details) => {
                    setDraftStatus(savedStatus)
                    if (details.hasBase64 && canvasRef.current.editRev === saveRev && details.storedFlowData !== plan.draft.flowData) {
                        try {
                            const stored = readGraph(details.storedFlowData)
                            setNodes(stored.nodes || [])
                            setEdges(stored.edges || [])
                        } catch {
                            // The stored canvas is still the saved result when it cannot be painted.
                        }
                    }
                    const finish = () => saveChatflowSuccess(notice || created.accessNotice || 'Draft saved', saveRev)
                    if (!plan.live?.name) {
                        queueStarterQuestions(created, starterQuestions, saveRev, finish)
                        return
                    }
                    draftSave.runNonReplay(
                        {
                            id: created.id,
                            send: () => chatflowsApi.updateChatflow(created.id, { name: plan.live.name }),
                            onAck: (saved) => {
                                dispatch({ type: SET_CHATFLOW, chatflow: saved })
                                setLasUpdatedDateTime(saved.updatedDate)
                                queueStarterQuestions(saved, starterQuestions, saveRev, finish)
                            },
                            onError: (error) => errorFailed(saveFailureMessage(error))
                        },
                        { internal: true }
                    )
                },
                onError: (error) => {
                    if (!draftSaveWasTurnedOff(error)) {
                        errorFailed(saveFailureMessage(error))
                        return
                    }
                    const retained = isHarnessCanvas
                        ? planHarnessDraftFallback({
                              flowData: plan.draft.flowData,
                              nodeDefinitions: canvas.componentNodes,
                              draftsOff: true
                          })
                        : null
                    if (retained?.error || (isHarnessCanvas && !retained)) {
                        errorFailed(retained?.error || saveFailureMessage(error))
                        return
                    }
                    const body = { name, ...(retained?.body || { flowData: plan.draft.flowData }) }
                    draftSave.saveLive(
                        createdLiveEntry(created, body, saveRev, created.updatedDate, retained?.notice || notice, starterQuestions),
                        { internal: true }
                    )
                }
            }
        }
        return createdLiveEntry(
            created,
            { name: plan.live.name, flowData: plan.live.flowData },
            saveRev,
            created.updatedDate,
            notice,
            starterQuestions
        )
    }

    const handleSaveFlow = async (chatflowName, saveOptions) => {
        if (canvasBlocked) {
            errorFailed('Draft status is still unknown. Retry loading before you save.')
            return
        }
        // Read the revision from the store, not this render's closure: Save and leave applies the pending Query Lab
        // selection first, which increments editRev, and a save acknowledged with the older revision stays dirty.
        const saveRev = store.getState().canvas.editRev
        if (typeof chatflowName === 'string') pendingSaveNameRef.current = chatflowName
        if (reactFlowInstance) {
            const rfInstanceObject = preserveImportHold(draftStatusRef.current?.draft?.flowData, canvasSaveDocument(reactFlowInstance))
            const flowData = JSON.stringify(rfInstanceObject)
            const starterQuestions = builderStartersRef.current

            if (!isAgentCanvas && !isHarnessCanvas && !isEtlCanvas && !chatflowCanChat(rfInstanceObject)) {
                enqueueSnackbar({
                    message: CHATFLOW_NEEDS_ENDING_NODE,
                    options: {
                        key: new Date().getTime() + Math.random(),
                        variant: 'warning',
                        action: (key) => (
                            <Button style={{ color: 'white' }} onClick={() => closeSnackbar(key)}>
                                <IconX />
                            </Button>
                        )
                    }
                })
            }

            if (!chatflow.id) {
                let postCreateDraft = null
                let createNotice = ''
                const newChatflowBody = {
                    ...(duplicateSourceId ? { duplicateSourceId } : {}),
                    name: chatflowName,
                    deployed: false,
                    isPublic: false,
                    flowData,
                    type: newCanvasType({ isEtlCanvas, isHarnessCanvas, isAgentCanvas })
                }
                if (isChatCanvas) {
                    const chatbotConfig = withStarterQuestions(undefined, builderStartersRef.current)
                    if (chatbotConfig) newChatflowBody.chatbotConfig = chatbotConfig
                    if (firstSaveAsDraftRef.current) {
                        postCreateDraft = flowData
                        newChatflowBody.flowData = JSON.stringify({ nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } })
                    }
                }
                if (isHarnessCanvas) {
                    // A new harness that is not runnable yet is stored as a draft. The live row stays empty,
                    // so the credential and name checks still gate the harness file and Publish.
                    const planned = planNewHarnessSave({
                        name: chatflowName,
                        flowData,
                        nodeDefinitions: canvas.componentNodes,
                        draftsOff: draftStatusRef.current?.reason === 'off'
                    })
                    if (planned.error) {
                        errorFailed(planned.error)
                        return
                    }
                    newChatflowBody.name = planned.name
                    newChatflowBody.flowData = planned.liveFlowData
                    if (planned.draftFlowData) newChatflowBody.draftFlowData = planned.draftFlowData
                    createNotice = planned.notice || ''
                }
                draftSave.saveCreate({
                    send: () => chatflowsApi.createNewChatflow(newChatflowBody),
                    needsPostCreate: Boolean(postCreateDraft),
                    onAck: (created, details) =>
                        createdChatflowSuccess(created, {
                            saveRev,
                            notice: createNotice,
                            starterQuestions,
                            willContinue: details?.willContinue === true
                        }),
                    onStatus: (status, created) => {
                        setDraftStatus(status)
                        setDraftStatusLoad({ flowId: created.id, known: true, loading: false, error: null })
                    },
                    afterCreate: (created, status, details) => {
                        const desiredFlowData = details.fromPending ? flowData : postCreateDraft
                        if (!desiredFlowData) return null
                        return createdSnapshotEntry(created, status, {
                            flowData: desiredFlowData,
                            name: newChatflowBody.name,
                            saveRev,
                            notice: createNotice,
                            starterQuestions
                        })
                    },
                    onError: (error) => errorFailed(apiErrorText(error))
                })
            } else {
                const plan = planCanvasSave({
                    mode: draftStatusRef.current?.mode,
                    name: chatflowName,
                    savedName: chatflow.name,
                    flowData,
                    hasId: true
                })
                if (plan.modeUnknown) {
                    errorFailed('Draft status is still unknown. Retry loading before you save.')
                    return
                }
                if (plan.draft) {
                    draftSave.saveDraft({
                        id: chatflow.id,
                        rev: saveRev,
                        flowData: plan.draft.flowData,
                        liveFlowData: chatflow.flowData,
                        expectedLiveUpdatedDate: chatflow.updatedDate,
                        name: chatflowName,
                        overwriteDraftChanges: saveOptions?.overwriteDraftChanges === true,
                        onAck: (status, details) => {
                            setDraftStatus(status)
                            if (
                                details.hasBase64 &&
                                canvasRef.current.editRev === saveRev &&
                                details.storedFlowData !== plan.draft.flowData
                            ) {
                                try {
                                    const stored = readGraph(details.storedFlowData)
                                    setNodes(stored.nodes || [])
                                    setEdges(stored.edges || [])
                                } catch {
                                    // The saved response remains authoritative even when it cannot be painted.
                                }
                            }
                            const finish = () => saveChatflowSuccess('Draft saved', saveRev)
                            if (!plan.live?.name) {
                                queueStarterQuestions(chatflow, starterQuestions, saveRev, finish)
                                return
                            }
                            draftSave.runNonReplay(
                                {
                                    id: chatflow.id,
                                    send: () => chatflowsApi.updateChatflow(chatflow.id, { name: plan.live.name }),
                                    onAck: (saved) => {
                                        dispatch({ type: SET_CHATFLOW, chatflow: saved })
                                        setLasUpdatedDateTime(saved.updatedDate)
                                        queueStarterQuestions(saved, starterQuestions, saveRev, finish)
                                    },
                                    onError: (error) => errorFailed(saveFailureMessage(error))
                                },
                                { internal: true }
                            )
                        },
                        onError: (error) => errorFailed(saveFailureMessage(error))
                    })
                    return
                }
                if (plan.live?.flowData) {
                    let retained = null
                    if (isHarnessCanvas) {
                        retained = planHarnessDraftFallback({
                            flowData: plan.live.flowData,
                            nodeDefinitions: canvas.componentNodes,
                            draftsOff: draftStatusRef.current?.reason === 'off'
                        })
                        if (retained?.error) {
                            errorFailed(retained.error)
                            return
                        }
                    }
                    const body = { name: plan.live.name, flowData: plan.live.flowData }
                    const flowId = chatflow.id
                    queueLiveSave({
                        flowId,
                        flowName: plan.live.name,
                        body,
                        saveRev,
                        baseUpdatedDate: lastUpdatedDateTime,
                        notice: retained?.notice,
                        starterQuestions,
                        beforeWrite: async (baseUpdatedDate) => {
                            if (!liveSavePreflightForRoute({ flowId }, routeFlowIdRef.current)) return false
                            const response = await chatflowsApi.getHasChatflowChanged(flowId, baseUpdatedDate)
                            if (!liveSavePreflightForRoute({ flowId }, routeFlowIdRef.current)) return false
                            if (response?.data?.hasChanged !== true) return true
                            const confirmed = await confirm({
                                title: `Confirm Change`,
                                description: `${canvasTitle} ${plan.live.name} has changed since you have opened, overwrite changes?`,
                                confirmButtonName: 'Confirm',
                                cancelButtonName: 'Cancel'
                            })
                            return Boolean(confirmed && liveSavePreflightForRoute({ flowId }, routeFlowIdRef.current))
                        }
                    })
                    return
                }
                if (plan.live?.name) {
                    draftSave.runNonReplay({
                        id: chatflow.id,
                        send: () => chatflowsApi.updateChatflow(chatflow.id, { name: plan.live.name }),
                        onAck: (saved) => {
                            dispatch({ type: SET_CHATFLOW, chatflow: saved })
                            setLasUpdatedDateTime(saved.updatedDate)
                            saveChatflowSuccess(undefined, saveRev)
                        },
                        onError: (error) => errorFailed(saveFailureMessage(error))
                    })
                    return
                }
            }
        }
    }

    // eslint-disable-next-line
    const onNodeClick = useCallback((event, clickedNode) => {
        setSelectedNode(clickedNode)
        setPanelNodeId(clickedNode.type === 'stickyNote' ? null : clickedNode.id)
        setNodes((nds) =>
            nds.map((node) => {
                if (node.id === clickedNode.id) {
                    node.data = {
                        ...node.data,
                        selected: true
                    }
                } else {
                    node.data = {
                        ...node.data,
                        selected: false
                    }
                }

                return node
            })
        )
    })

    const onDragOver = useCallback((event) => {
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
    }, [])

    const placeNode = useCallback(
        (nodeData, position, { frame } = {}) => {
            if (!reactFlowInstance || !nodeData) return
            const existing = reactFlowInstance.getNodes()
            const newNodeId = getUniqueNodeId(nodeData, existing)
            const placed = placeNewNode(nodeData, newNodeId, position, existing, {
                isHarness: isHarnessCanvas,
                pendingPositions: pendingDropPositions.current
            })
            const newNode = {
                id: newNodeId,
                ...placed,
                type: nodeData.type !== 'StickyNote' ? 'customNode' : 'stickyNote'
            }

            setSelectedNode(newNode)
            setPanelNodeId(newNode.type === 'customNode' ? newNodeId : null)
            setNodes((nds) =>
                (nds || []).concat(newNode).map((node) => {
                    if (node.id === newNode.id) {
                        node.data = {
                            ...node.data,
                            selected: true
                        }
                    } else {
                        node.data = {
                            ...node.data,
                            selected: false
                        }
                    }

                    return node
                })
            )
            setTimeout(() => setDirty(), 0)
            if (frame) {
                setTimeout(() => {
                    reactFlowInstance.fitView({ nodes: [{ id: newNodeId }], padding: 0.35, duration: 200, maxZoom: 1 })
                }, 50)
            }
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [reactFlowInstance, isHarnessCanvas]
    )

    const onPlaceNode = useCallback(
        (nodeData) => {
            if (!reactFlowInstance || !reactFlowWrapper.current) return
            const bounds = reactFlowWrapper.current.getBoundingClientRect()
            const position = reactFlowInstance.project({
                x: Math.min(Math.max(bounds.width * 0.28, 80), 320),
                y: 96
            })
            placeNode(cloneDeep(nodeData), position, { frame: true })
        },
        [placeNode, reactFlowInstance]
    )

    useEffect(() => {
        if (!pendingAddSpecialistRef.current || studioMode !== 'canvas') return undefined
        const specs = Array.isArray(getNodesApi.data) ? getNodesApi.data : canvas.componentNodes
        const specialist = (specs || []).find((node) => node?.name === 'harnessSpecialist')
        if (!specialist) return undefined
        pendingAddSpecialistRef.current = false
        const timer = window.setTimeout(() => onPlaceNode(specialist), 50)
        return () => window.clearTimeout(timer)
    }, [studioMode, getNodesApi.data, canvas.componentNodes, onPlaceNode])

    const onDrop = useCallback(
        (event) => {
            event.preventDefault()
            const reactFlowBounds = reactFlowWrapper.current.getBoundingClientRect()
            let nodeData = event.dataTransfer.getData('application/reactflow')

            // check if the dropped element is valid
            if (typeof nodeData === 'undefined' || !nodeData) {
                return
            }

            nodeData = JSON.parse(nodeData)

            const position = reactFlowInstance.project({
                x: event.clientX - reactFlowBounds.left - 100,
                y: event.clientY - reactFlowBounds.top - 50
            })
            placeNode(nodeData, position)
        },

        // eslint-disable-next-line
        [reactFlowInstance, placeNode]
    )

    const syncNodes = () => {
        const healed = healImportedFlow(nodes, edges, canvas.componentNodes, {
            canvasType: isAgentCanvas ? 'MULTIAGENT' : 'CHATFLOW',
            updateNodeData: updateOutdatedNodeData,
            showHide: { params: showHideInputParams, anchors: showHideInputAnchors }
        })
        setNodes(healed.nodes)
        setEdges(healed.edges)
        for (const message of healed.attention) showImportError(message)
        setDirty()
        setIsSyncNodesButtonEnabled(false)
    }

    const saveChatflowSuccess = (message = `${canvasTitle} saved`, rev) => {
        dispatch({ type: REMOVE_DIRTY, rev })
        enqueueSnackbar({
            message,
            options: {
                key: new Date().getTime() + Math.random(),
                variant: 'success',
                action: (key) => (
                    <Button style={{ color: 'white' }} onClick={() => closeSnackbar(key)}>
                        <IconX />
                    </Button>
                )
            }
        })
    }

    const apiErrorText = (error) => saveFailureMessage(error)

    const errorFailed = (message) => {
        enqueueSnackbar({
            message,
            options: {
                key: new Date().getTime() + Math.random(),
                variant: 'error',
                persist: true,
                action: (key) => (
                    <Button style={{ color: 'white' }} onClick={() => closeSnackbar(key)}>
                        <IconX />
                    </Button>
                )
            }
        })
    }

    const getEtlFlowData = useCallback(() => {
        if (!reactFlowInstance) return chatflow?.flowData
        const flow = reactFlowInstance.toObject()
        flow.nodes = flow.nodes.map((node) => {
            const data = cloneDeep(node.data)
            stripRawCanvasMarker(data)
            applyCredentialInput(data)
            return { ...node, data }
        })
        return JSON.stringify(flow)
    }, [reactFlowInstance, chatflow])

    const restoreEtlVersion = (flowData) => {
        const flow = normalizeCanvasFlow(JSON.parse(flowData), canvasSpecs())
        setNodes(flow.nodes || [])
        setEdges(flow.edges || [])
        setDirty()
    }

    const setDirty = () => {
        dispatch({ type: SET_DIRTY })
    }

    const onNodeDragStart = (_event, node) => {
        if (!node?.id || !node.position) return
        dragOrigin.current.set(node.id, { x: node.position.x, y: node.position.y })
    }

    const onNodeDragStop = (_event, node) => {
        const start = node?.id ? dragOrigin.current.get(node.id) : null
        if (node?.id) dragOrigin.current.delete(node.id)
        if (nodeMoved(start, node?.position)) setDirty()
    }

    const checkIfUpsertAvailable = (nodes, edges) => {
        const upsertNodeDetails = getUpsertDetails(nodes, edges)
        if (upsertNodeDetails.length) setIsUpsertButtonEnabled(true)
        else setIsUpsertButtonEnabled(false)
    }

    // ==============================|| useEffect ||============================== //

    // Get specific chatflow successful
    const readGraph = (text) => {
        if (!text) return { nodes: [], edges: [] }
        return normalizeCanvasFlow(JSON.parse(text), canvasSpecs())
    }

    const applyCanvasText = (text) => {
        if (!canvasTextToApply(text)) return
        try {
            const flow = readGraph(text)
            setNodes(flow.nodes || [])
            setEdges(flow.edges || [])
        } catch {
            return
        }
        setPanelNodeId(null)
        dispatch({ type: REMOVE_DIRTY })
        // Discard, Publish and rollback replace the canvas with a saved one, and set the new draft status first.
        // The next save and the review screen build on that canvas, not on the draft that was open before.
        draftSave.record(draftStatusRef.current, text)
    }

    const getEditableCanvasJson = () => serializeEditableCanvas(reactFlowInstance)

    const onApplyEditedCanvas = (flow, meta) => {
        if (meta?.unchanged) return
        const normalized = normalizeCanvasFlow(cloneDeep(flow), canvasSpecs())
        setNodes(normalized.nodes || [])
        setEdges(normalized.edges || [])
        if (normalized.viewport && typeof reactFlowInstance?.setViewport === 'function') {
            reactFlowInstance.setViewport(normalized.viewport)
        }
        setPanelNodeId(null)
        setDirty()
    }

    const reviewQueryLabBeforeEditJson = () => {
        if (!queryLabSelectionDirtyRef.current) return Promise.resolve(true)
        setEditJsonQueryLabError(null)
        return new Promise((resolve) => {
            setEditJsonQueryLabPrompt({ resolve })
        })
    }

    const closeEditJsonQueryLabPrompt = (allowed) => {
        const pending = editJsonQueryLabPrompt
        setEditJsonQueryLabPrompt(null)
        setEditJsonQueryLabError(null)
        pending?.resolve(Boolean(allowed))
    }

    const discardQueryLabThenEditJson = () => {
        queryLabRef.current?.discardSelectionEdits()
        queryLabSelectionDirtyRef.current = false
        setQueryLabSelectionDirty(false)
        closeEditJsonQueryLabPrompt(true)
    }

    const applyQueryLabThenEditJson = async () => {
        const handle = queryLabRef.current
        if (!handle) {
            closeEditJsonQueryLabPrompt(false)
            return
        }
        setEditJsonQueryLabBusy(true)
        setEditJsonQueryLabError(null)
        try {
            const result = await handle.applyPendingSelectionEdits()
            if (!result?.ok) {
                setEditJsonQueryLabError(result?.message || 'The selection edits could not be applied. Review them in Query Lab.')
                return
            }
            queryLabSelectionDirtyRef.current = false
            setQueryLabSelectionDirty(false)
            await new Promise((resolve) => setTimeout(resolve, 0))
            closeEditJsonQueryLabPrompt(true)
        } finally {
            setEditJsonQueryLabBusy(false)
        }
    }

    // ==============================|| Build with AI ||============================== //

    // A built harness or pipeline is always a new one: it is saved under a free name with its starter questions,
    // then opens on its own canvas, here when this canvas is new and empty, otherwise in a new tab so nothing here
    // is lost.
    const buildKind = isHarnessCanvas ? 'harness' : isEtlCanvas ? 'etl' : isChatCanvas ? 'chat' : undefined

    const closeAction = (key) => (
        <Button style={{ color: 'white' }} aria-label='Close' onClick={() => closeSnackbar(key)}>
            <IconX />
        </Button>
    )

    // A built chatflow lands on the canvas unsaved: in place on an empty canvas, or in place of the old cards
    // after Replace, with Undo.
    const placeBuiltChat = (result, replaced) => {
        const previous = replaced ? { nodes: reactFlowInstance.getNodes(), edges: reactFlowInstance.getEdges() } : null
        const previousStarters = builderStartersRef.current
        const cards = sidePanelOn ? compactForNewLook(result.nodes) : result.nodes
        setNodes(cards)
        setEdges(result.edges)
        builderStartersRef.current = result.starterQuestions || []
        if (!chatflowRef.current?.id) {
            firstSaveAsDraftRef.current = true
            if (result.title) dispatch({ type: SET_CHATFLOW, chatflow: { ...(chatflowRef.current || {}), name: result.title } })
        }
        setTimeout(() => {
            setDirty()
            reactFlowInstance?.fitView({ padding: 0.2 })
        }, 0)
        const missing = missingCredentialsText(result.missingCredentials)
        const name = result.title ? `"${result.title}"` : 'The chatflow'
        enqueueSnackbar({
            message: `${name} is on the canvas${replaced ? ' in place of the old cards' : ''}. Save to keep it as a draft.${
                missing ? ` ${missing}` : ''
            }`,
            options: {
                key: new Date().getTime() + Math.random(),
                variant: result.missingCredentials?.length ? 'warning' : 'success',
                persist: Boolean(previous || result.missingCredentials?.length),
                action: (key) => (
                    <>
                        {previous && (
                            <Button
                                style={{ color: 'white' }}
                                onClick={() => {
                                    setNodes(previous.nodes)
                                    setEdges(previous.edges)
                                    builderStartersRef.current = previousStarters
                                    closeSnackbar(key)
                                }}
                            >
                                Undo
                            </Button>
                        )}
                        {closeAction(key)}
                    </>
                )
            }
        })
    }

    const startNewBuilt = () => {
        stashNewCanvas(builtResult)
        setBuiltResult(null)
        window.open(`${uiBaseURL}/canvas`, '_blank')
    }

    const replaceWithBuilt = () => {
        const result = builtResult
        setBuiltResult(null)
        placeBuiltChat(result, true)
    }
    const builtAs = isEtlCanvas
        ? { what: 'pipeline', type: 'ETL', path: 'etlcanvas', next: 'Its starter searches wait under Try retrieval after the first run.' }
        : { what: 'harness', type: 'HARNESS', path: 'harnesscanvas', next: 'Its starter questions wait in the test chat.' }

    const builtNotice = (built) => {
        const missing = missingCredentialsText(built.missingCredentials)
        enqueueSnackbar({
            message: `Built "${built.title}" as a new ${builtAs.what}. ${builtAs.next}${missing ? ` ${missing}` : ''}`,
            options: {
                key: new Date().getTime() + Math.random(),
                variant: built.missingCredentials?.length ? 'warning' : 'success',
                persist: Boolean(built.missingCredentials?.length),
                action: (key) => (
                    <Button style={{ color: 'white' }} aria-label='Close' onClick={() => closeSnackbar(key)}>
                        <IconX />
                    </Button>
                )
            }
        })
    }

    const takenNames = () =>
        (isEtlCanvas ? etlApi.listPipelines() : harnessesApi.listHarnesses())
            .then((res) => (Array.isArray(res.data) ? res.data.map((item) => item.name) : []))
            .catch(() => [])

    const onBuilt = async (result) => {
        if (isChatCanvas) {
            if (canvasIsEmpty(reactFlowInstance?.getNodes() || [], reactFlowInstance?.getEdges() || [])) placeBuiltChat(result, false)
            else setBuiltResult(result)
            return
        }
        try {
            const taken = await takenNames()
            const name = isEtlCanvas ? pipelineNameFrom(result.title, taken) : harnessNameFrom(result.title, taken)
            const cards = asSavedCards(sidePanelOn ? compactForNewLook(result.nodes) : result.nodes)
            const flowData = JSON.stringify({ nodes: cards, edges: result.edges, viewport: { x: 0, y: 0, zoom: 1 } })
            const body = { name, deployed: false, isPublic: false, type: builtAs.type, flowData }
            const chatbotConfig = withStarterQuestions(undefined, result.starterQuestions)
            if (chatbotConfig) body.chatbotConfig = chatbotConfig
            const created = (await chatflowsApi.createNewChatflow(body)).data
            noteSavedBuild(created.id, { ...result, title: name })
            const here = !chatflowRef.current?.id && !(reactFlowInstance?.getNodes() || []).length && !canvasDataStore.isDirty
            const url = `${uiBaseURL}/${builtAs.path}/${created.id}`
            if (here) window.location.assign(url)
            else window.open(url, '_blank')
        } catch (error) {
            errorFailed(saveFailureMessage(error, `Saving the built ${builtAs.what} failed`))
        }
    }

    useEffect(() => {
        const flowLoad = flowLoadAction(chatflowId, requestedFlowIdRef.current, getSpecificChatflowApi.data, getSpecificChatflowApi.error)
        if (flowLoad === 'paint') {
            const loaded = getSpecificChatflowApi.data
            const workspaceId = loaded.workspaceId
            if (!hasAssignedWorkspace(workspaceId)) {
                navigate('/unauthorized')
                return
            }
            let cancelled = false
            setDraftStatus(null)
            setDraftStatusLoad((previous) => ({
                flowId: loaded.id,
                known: false,
                loading: true,
                error: null,
                request: 'status',
                retrying: previous.flowId === loaded.id && Boolean(previous.retrying || previous.error)
            }))
            const paint = (status) => {
                if (cancelled) return
                setDraftStatusLoad({ flowId: loaded.id, known: true, loading: false, error: null })
                setDraftStatus(status)
                const text = canvasFlowText(loaded, status)
                draftSave.record(status, text)
                try {
                    const initialFlow = readGraph(text)
                    setLasUpdatedDateTime(loaded.updatedDate)
                    fitOnOpenRef.current = true
                    setNodes(initialFlow.nodes || [])
                    setEdges(initialFlow.edges || [])
                } catch {
                    try {
                        const fallback = readGraph(loaded.flowData)
                        setNodes(fallback.nodes || [])
                        setEdges(fallback.edges || [])
                    } catch {
                        setNodes([])
                        setEdges([])
                    }
                }
                dispatch({ type: SET_CHATFLOW, chatflow: loaded })
                dispatch({ type: REMOVE_DIRTY })
            }
            const built = takeSavedBuild(loaded.id)
            if (built) builtNotice(built)
            // Chatflow, agentflow, harness and pipeline canvases load draft status the same way.
            // The canvas shows the draft. Harness runs and pipeline runs keep serving Live until Publish.
            const signal = openRequest.signalFor(loaded.id)
            flowDraftsApi
                .getStatus(loaded.id, { signal })
                .then((res) => {
                    const decision = draftStatusOpenDecision(res)
                    if (decision.paint) paint(decision.status)
                })
                .catch((error) => {
                    const decision = draftStatusOpenDecision(undefined, error)
                    if (!cancelled && !decision.paint) {
                        setDraftStatusLoad({ flowId: loaded.id, known: false, loading: false, error: decision.error, request: 'status' })
                    }
                })
            return () => {
                cancelled = true
                openRequest.abort(loaded.id)
            }
        } else if (flowLoad === 'fail') {
            setDraftStatusLoad({
                flowId: chatflowId,
                known: false,
                loading: false,
                error: getSpecificChatflowApi.error,
                request: 'flow'
            })
        }

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [getSpecificChatflowApi.data, getSpecificChatflowApi.error, draftStatusRetry])

    const retryDraftStatusLoad = () => {
        setDraftStatus(null)
        setDraftStatusLoad({
            flowId: routeFlowId,
            known: false,
            loading: true,
            error: null,
            retrying: true,
            request: draftStatusLoad.request
        })
        if (canvasLoadRetryRequest(chatflowId, draftStatusLoad, getSpecificChatflowApi.data?.id) === 'flow') {
            requestFlow(chatflowId)
        } else {
            setDraftStatusRetry((attempt) => attempt + 1)
        }
    }

    // A saved flow opens zoomed to fit its cards, once React Flow has measured them.
    useEffect(() => {
        if (!fitOnOpenRef.current || !reactFlowInstance || !readyToFit(nodes)) return
        fitOnOpenRef.current = false
        reactFlowInstance.fitView(FIT_ON_OPEN)
    }, [nodes, reactFlowInstance])

    function createdChatflowSuccess(created, { saveRev, notice, starterQuestions, willContinue }) {
        dispatch({ type: SET_CHATFLOW, chatflow: created })
        builderStartersRef.current = starterQuestionsAfterCreate({
            current: builderStartersRef.current,
            captured: starterQuestions,
            willContinue
        })
        firstSaveAsDraftRef.current = false
        if (!willContinue) saveChatflowSuccess(created.accessNotice || notice || undefined, saveRev)
        createdFlowIdRef.current = created.id
        window.history.replaceState(
            state,
            null,
            `/${isEtlCanvas ? 'etlcanvas' : isHarnessCanvas ? 'harnesscanvas' : isAgentCanvas ? 'agentcanvas' : 'canvas'}/${created.id}`
        )
    }
    useEffect(() => {
        setChatflow(canvasDataStore.chatflow)
        if (canvasDataStore.chatflow) {
            const flowData = canvasDataStore.chatflow.flowData ? JSON.parse(canvasDataStore.chatflow.flowData) : []
            checkIfUpsertAvailable(flowData.nodes || [], flowData.edges || [])
        }

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [canvasDataStore.chatflow])

    useEffect(() => {
        setIsSyncNodesButtonEnabled(anyNeedsSync(nodes, canvas.componentNodes))
    }, [nodes, canvas.componentNodes])

    // Initialization
    useEffect(() => {
        setIsSyncNodesButtonEnabled(false)
        setIsUpsertButtonEnabled(false)
        if (!chatflowId) {
            let importedName = ''
            const storedFlow = localStorage.getItem('duplicatedFlowData')
            if (storedFlow) {
                try {
                    const stored = JSON.parse(storedFlow)
                    if (stored.cuttlelyDuplicateSourceId) {
                        setDuplicateSourceId(stored.cuttlelyDuplicateSourceId)
                        enqueueSnackbar({
                            message:
                                'This copy will start Private. Access-key grants are not copied. Pick or create a key for the copy in API Endpoint.',
                            options: { key: 'duplicate-access', variant: 'warning', persist: true }
                        })
                    }
                    if (stored && stored.cuttlelyMigration && typeof stored.name === 'string' && stored.name.trim()) {
                        importedName = stored.name.trim()
                    }
                } catch {
                    importedName = ''
                }
                handleLoadFlow(storedFlow)
                setTimeout(() => localStorage.removeItem('duplicatedFlowData'), 0)
                if (isHarnessCanvas && reservedHarnessNameMessage(importedName)) {
                    showImportError(reservedHarnessNameMessage(importedName))
                    importedName = ''
                }
                const landing = isChatCanvas ? takeLanding() : null
                if (landing) {
                    builderStartersRef.current = landing.starterQuestions
                    firstSaveAsDraftRef.current = true
                    const missing = missingCredentialsText(landing.missingCredentials)
                    if (missing)
                        enqueueSnackbar({
                            message: missing,
                            options: { key: new Date().getTime() + Math.random(), variant: 'warning', persist: true, action: closeAction }
                        })
                }
            } else {
                setNodes([])
                setEdges([])
            }
            dispatch({
                type: SET_CHATFLOW,
                chatflow: {
                    name:
                        importedName ||
                        (isEtlCanvas ? 'Untitled pipeline' : isHarnessCanvas ? 'untitled-harness' : `Untitled ${canvasTitle}`)
                }
            })
        }

        getNodesApi.request()
        getPackIndexApi.request()

        // Clear dirty state before leaving and remove any ongoing test triggers and webhooks
        return () => {
            setTimeout(() => dispatch({ type: REMOVE_DIRTY }), 0)
        }

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    useEffect(() => {
        // A flow created on this canvas already has its cards and draft status; reloading it would replace newer edits.
        const action = createdFlowRouteAction(createdFlowIdRef.current, chatflowId)
        if (action !== 'load') return
        // The exemption belongs only to the create-time address change. Once the route leaves that flow, returning
        // to it must issue a normal saved-flow request instead of reusing another flow's load state.
        createdFlowIdRef.current = null
        setDraftStatus(null)
        setDraftStatusLoad({ flowId: chatflowId, known: false, loading: true, error: null, request: 'flow' })
        requestFlow(chatflowId)
        // The route id is the request identity. A new id must not reuse the previous canvas or its draft mode.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [chatflowId])

    // Back, unmount, or a route change stops the saved-flow/status retry owned by the route being left.
    useEffect(() => () => abortOpenRequest(chatflowId), [abortOpenRequest, chatflowId])

    useEffect(() => {
        const rows = getPackIndexApi.data?.nodes
        if (!Array.isArray(rows)) return
        dispatch({ type: SET_NODE_PACK_INDEX, nodePackIndex: rows })
    }, [getPackIndexApi.data, dispatch])

    useEffect(() => {
        if (!pendingLangflow.current || !Array.isArray(getNodesApi.data)) return
        const payload = pendingLangflow.current
        pendingLangflow.current = null
        commitLangflow(payload, getNodesApi.data)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [getNodesApi.data])

    useEffect(() => {
        const staged = stageCanvasPayload(pendingMigration.current, getNodesApi.data)
        pendingMigration.current = staged.pending
        if (staged.ready) importFlowiseCanvas(JSON.stringify(staged.ready.flow))
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [getNodesApi.data])

    useEffect(() => {
        if (!Array.isArray(getNodesApi.data)) return
        setNodes((current) => {
            const next = hydrateRawCanvasNodes(current, getNodesApi.data)
            if (next !== current) {
                setEdges((edges) => repairFlowEdges({ nodes: next, edges }).edges)
            }
            return next
        })
    }, [getNodesApi.data, setNodes, setEdges])

    useEffect(() => {
        setCanvasDataStore(canvas)
    }, [canvas])

    useEffect(() => {
        function handlePaste(e) {
            if (canvasBlocked) return
            if (pasteEventTargetsEditJsonDialog(e)) return
            const pasteData = e.clipboardData.getData('text')
            //TODO: prevent paste event when input focused, temporary fix: catch chatflow syntax
            if (pasteData.includes('{"nodes":[') && pasteData.includes('],"edges":[')) {
                handleLoadFlow(pasteData)
            }
        }

        window.addEventListener('paste', handlePaste)

        return () => {
            window.removeEventListener('paste', handlePaste)
        }

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [canvasBlocked])

    // A harness template opens on the person's own model key (see utils/yourKey).
    const loadHarnessTemplate = async (text) => {
        let note = ''
        let flowText = text
        try {
            const credentials = await credentialsApi.getAllCredentials()
            let specs = canvasSpecs()
            if (![...specs.values()].some((spec) => spec?.category === 'Chat Models')) {
                specs = specsByName((await nodesApi.getNodesByCategory('Chat Models')).data || [])
            }
            const { flow, changed } = templateWithYourKey(JSON.parse(text), specs, credentials.data || [])
            note = templateKeyNote(changed)
            if (note) flowText = JSON.stringify(flow)
        } catch {
            note = ''
        }
        handleLoadFlow(flowText)
        if (note)
            enqueueSnackbar({
                message: note,
                options: {
                    key: new Date().getTime() + Math.random(),
                    variant: 'info',
                    action: (key) => (
                        <Button style={{ color: 'white' }} onClick={() => closeSnackbar(key)}>
                            <IconX />
                        </Button>
                    )
                }
            })
    }

    useEffect(() => {
        if (templateFlowData && templateFlowData.includes('"nodes":[') && templateFlowData.includes('],"edges":[')) {
            const settingsNote = templateSettingsMessage(templateFlowData)
            if (isHarnessCanvas) loadHarnessTemplate(templateFlowData)
            else handleLoadFlow(templateFlowData)
            if (settingsNote)
                enqueueSnackbar({
                    message: settingsNote,
                    options: {
                        key: new Date().getTime() + Math.random(),
                        variant: 'info',
                        persist: true,
                        action: (key) => (
                            <Button style={{ color: 'white' }} onClick={() => closeSnackbar(key)}>
                                <IconX />
                            </Button>
                        )
                    }
                })
        }

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [templateFlowData])

    usePrompt(
        'You have unsaved changes! Do you want to navigate away?',
        canvasDataStore.isDirty || queryLabSelectionDirty || queryLabContractDirty || editJsonDirty,
        {
            intercept: interceptQueryLabExit,
            guardUnload: queryLabSelectionDirty || queryLabContractDirty || editJsonDirty
        }
    )

    const closeUnsavedSelectionPrompt = () => {
        const blocker = unsavedSelectionPrompt
        setUnsavedSelectionPrompt(null)
        setUnsavedSelectionError(null)
        if (blocker?.state === 'blocked') blocker.reset()
    }

    const leaveAfterUnsavedSelectionPrompt = async (blocker, canvasDirtyNow) => {
        setUnsavedSelectionPrompt(null)
        setUnsavedSelectionError(null)
        if (blocker?.state !== 'blocked') return
        // Canvas edits that were already unsaved still get their usual confirmation before leaving.
        if (canvasDirtyNow && !window.confirm('You have unsaved changes! Do you want to navigate away?')) {
            blocker.reset()
            return
        }
        blocker.proceed()
    }

    const discardUnsavedSelectionAndLeave = () => {
        const blocker = unsavedSelectionPrompt
        queryLabRef.current?.discardSelectionEdits()
        queryLabRef.current?.discardContractDraft()
        queryLabSelectionDirtyRef.current = false
        queryLabContractDirtyRef.current = false
        setQueryLabSelectionDirty(false)
        setQueryLabContractDirty(false)
        leaveAfterUnsavedSelectionPrompt(blocker, Boolean(canvasRef.current?.isDirty))
    }

    const saveUnsavedSelectionAndLeave = async () => {
        const blocker = unsavedSelectionPrompt
        const handle = queryLabRef.current
        if (!handle) {
            closeUnsavedSelectionPrompt()
            return
        }
        setUnsavedSelectionBusy(true)
        setUnsavedSelectionError(null)
        try {
            if (queryLabContractDirtyRef.current) {
                const contractResult = await handle.saveContractDraft()
                if (!contractResult?.ok) {
                    setUnsavedSelectionError(contractResult?.message || 'The contract draft could not be saved.')
                    return
                }
                queryLabContractDirtyRef.current = false
                setQueryLabContractDirty(false)
            }
            if (!queryLabSelectionDirtyRef.current) {
                await leaveAfterUnsavedSelectionPrompt(blocker, Boolean(canvasRef.current?.isDirty))
                return
            }
            const result = await handle.applyPendingSelectionEdits()
            if (!result?.ok) {
                setUnsavedSelectionError(result?.message || 'The selection edits could not be saved. Review them in Query Lab.')
                return
            }
            queryLabSelectionDirtyRef.current = false
            setQueryLabSelectionDirty(false)
            // Let the applied graph reach React Flow before the save reads it.
            await new Promise((resolve) => setTimeout(resolve, 0))
            await new Promise((resolve) => requestAnimationFrame(() => resolve()))
            await handleSaveFlow(chatflow?.name || 'untitled-harness')
            // The save is queued; wait until it is acknowledged (canvas clean) or fails (canvas stays dirty).
            const started = Date.now()
            let sawDirty = Boolean(canvasRef.current?.isDirty)
            while (Date.now() - started < 20000) {
                await new Promise((resolve) => setTimeout(resolve, 150))
                const dirtyNow = Boolean(canvasRef.current?.isDirty)
                if (dirtyNow) sawDirty = true
                if (sawDirty && !dirtyNow) break
                if (!sawDirty && Date.now() - started > 1500) break
            }
            if (canvasRef.current?.isDirty) {
                setUnsavedSelectionError('The selection edits were applied but the harness was not saved. Stay here and use Save.')
                return
            }
            setUnsavedSelectionPrompt(null)
            if (blocker?.state === 'blocked') blocker.proceed()
        } finally {
            setUnsavedSelectionBusy(false)
        }
    }

    // New look: with the switch on, cards are compact and clicking a card opens its settings in a side panel on the right.
    const openPanelNode = panelNode(nodes, sidePanelOn ? panelNodeId : null)
    const openPanelNodeId = openPanelNode?.id ?? null
    const handleOpenPin = useCallback(
        ({ nodeId, pinId }) => {
            if (!nodeId) return
            if (pinId) requestOpenPin({ nodeId, pinId })
            setNodes((nds) => nds.map((n) => ({ ...n, selected: n.id === nodeId })))
            setPanelNodeId(nodeId)
            if (reactFlowInstance && !sidePanelOn) {
                reactFlowInstance.fitView({ nodes: [{ id: nodeId }], padding: 0.35, duration: 200, maxZoom: 1 })
            }
        },
        [reactFlowInstance, sidePanelOn, setNodes]
    )
    const panelOpenRef = useRef(false)
    panelOpenRef.current = Boolean(openPanelNodeId)
    // Duplicating while the panel is open selects the copy and moves the panel onto it.
    const onDuplicated = useCallback((created) => {
        const newId = created?.id
        if (newId && panelOpenRef.current) setPanelNodeId(newId)
    }, [])
    const panelContext = useMemo(
        () => ({ panelNodeId: openPanelNodeId, compact: sidePanelOn, onDuplicated, pendingDetachNodeIds }),
        [openPanelNodeId, sidePanelOn, onDuplicated, pendingDetachNodeIds]
    )
    // A deleted card must not leave its id open. The next card of that type reuses the id.
    useEffect(() => {
        const next = panelStateWhenNodesChange({ panelNodeId, nodes })
        if (next.panelNodeId !== panelNodeId) setPanelNodeId(null)
    }, [nodes, panelNodeId])

    // The panel narrows the canvas. Pan so the card you clicked does not end up behind it.
    useEffect(() => {
        if (!openPanelNodeId || !reactFlowInstance) return
        const timer = setTimeout(() => {
            const node = reactFlowInstance.getNode?.(openPanelNodeId)
            const width = reactFlowWrapper.current?.getBoundingClientRect().width
            if (!node) return
            const at = node.positionAbsolute || node.position
            const next = panToKeepInView(
                { x: at.x, y: at.y, width: node.width, height: node.height },
                reactFlowInstance.getViewport(),
                width
            )
            if (next) reactFlowInstance.setViewport(next, { duration: 200 })
        }, 60)
        return () => clearTimeout(timer)
    }, [openPanelNodeId, reactFlowInstance])

    return (
        <CanvasLoadGuard
            flowId={routeFlowId}
            loadState={draftStatusLoad}
            onRetry={retryDraftStatusLoad}
            onBack={() => navigate(isEtlCanvas ? '/etl' : isHarnessCanvas ? '/harnesses' : isAgentCanvas ? '/agentflows' : '/')}
        >
            <>
                <Box>
                    <AppBar
                        enableColorOnDark
                        position='fixed'
                        color='inherit'
                        elevation={1}
                        sx={{
                            bgcolor: theme.palette.background.default,
                            top: 'var(--studio-header-height, 0px)',
                            left: 'var(--studio-left-inset, 0px)',
                            width: 'auto'
                        }}
                    >
                        <Toolbar sx={{ height: 'auto', alignItems: 'center', py: { xs: 1, md: 0 } }}>
                            <CanvasHeader
                                chatflow={chatflow}
                                handleSaveFlow={handleSaveFlow}
                                handleSaveFlowName={handleSaveFlowName}
                                handleDeleteFlow={handleDeleteFlow}
                                handleLoadFlow={handleLoadFlow}
                                catalogLoading={getNodesApi.loading}
                                catalogError={getNodesApi.error}
                                onRetryCatalog={() => getNodesApi.request()}
                                onApplyMigration={({ canvas, name }) => {
                                    importFlowiseCanvas(JSON.stringify(canvas))
                                    if (!chatflowRef.current?.id && name) {
                                        dispatch({ type: SET_CHATFLOW, chatflow: { name } })
                                    }
                                }}
                                isAgentCanvas={isAgentCanvas}
                                onOpenPin={handleOpenPin}
                                isHarnessCanvas={isHarnessCanvas}
                                studioMode={studioMode}
                                onStudioModeChange={setStudioMode}
                                queryLabVisible={isQueryLabVisible}
                                queryLabPendingEdits={queryLabSelectionDirty || queryLabContractDirty}
                                queryLabSpecialistCount={queryLabSpecialistCount}
                                isEtlCanvas={isEtlCanvas}
                                draftStatus={draftStatus}
                                onDraftStatus={setDraftStatus}
                                onChatflowUpdated={(next) => {
                                    dispatch({ type: SET_CHATFLOW, chatflow: next })
                                    if (next?.updatedDate) setLasUpdatedDateTime(next.updatedDate)
                                }}
                                onApplyCanvas={applyCanvasText}
                                getEditableCanvasJson={getEditableCanvasJson}
                                onApplyEditedCanvas={onApplyEditedCanvas}
                                onBeforeEditJson={reviewQueryLabBeforeEditJson}
                                canvasRevision={canvas.editRev || 0}
                                onEditJsonDirtyChange={setEditJsonDirty}
                                onFlowCreated={(created) => {
                                    adoptImportedIdentity({
                                        created,
                                        flowType: newCanvasType({ isEtlCanvas, isHarnessCanvas, isAgentCanvas }),
                                        remember: (id) => {
                                            createdFlowIdRef.current = id
                                        },
                                        replaceState: (...args) => window.history.replaceState(...args),
                                        historyState: state
                                    })
                                    dispatch({ type: SET_CHATFLOW, chatflow: created })
                                    setDraftStatusLoad({ flowId: created.id, known: true, loading: false, error: null, request: 'status' })
                                }}
                                onDraftUnavailable={() => {
                                    const next = draftStatusWhenImportUnknown(routeFlowId || createdFlowIdRef.current)
                                    setDraftStatus(next.status)
                                    setDraftStatusLoad(next.load)
                                }}
                                onDirty={setDirty}
                                draftExpected={draftSave.expected}
                                onDraftConflict={reviewPublishConflict}
                                saveQueueBusy={draftSave.busy}
                            />
                        </Toolbar>
                    </AppBar>
                    <Box sx={{ pt: { xs: '120px', md: '70px' }, height: 'calc(100dvh - var(--studio-header-height, 0px))', width: '100%' }}>
                        {isHarnessCanvas && queryLabRequested && !isQueryLabVisible && (
                            <Box sx={{ px: 2, pt: 1 }} data-testid='ql-open-blocked'>
                                <Typography variant='body2' color='text.secondary'>
                                    {queryLabMissingReason({
                                        saved: Boolean(chatflow?.id),
                                        enabled: false,
                                        specialistCount: queryLabSpecialistCount
                                    })}
                                </Typography>
                            </Box>
                        )}
                        <ReactFlowProvider>
                            <CanvasPanelContext.Provider value={panelContext}>
                                {isQueryLabVisible && (
                                    <Suspense fallback={<Box sx={{ p: 3 }}>Loading Query Lab…</Box>}>
                                        <Box
                                            sx={{ display: studioMode === 'queryLab' ? 'contents' : 'none' }}
                                            aria-hidden={studioMode !== 'queryLab'}
                                        >
                                            <QueryLabWorkbench
                                                ref={queryLabRef}
                                                onExit={() =>
                                                    queryLabRequested && window.history.state?.idx > 0
                                                        ? navigate(-1)
                                                        : setStudioMode('canvas')
                                                }
                                                onOpenCanvas={(nodeId) => {
                                                    setStudioMode('canvas')
                                                    if (nodeId) setPanelNodeId(nodeId)
                                                }}
                                                onPendingSelectionEditsChange={handleQueryLabSelectionDirty}
                                                onPendingContractEditsChange={handleQueryLabContractDirty}
                                                chatflow={chatflow}
                                                canDesignDashboard={Boolean(
                                                    hasPermission?.('dashflows:author-sql') &&
                                                        hasPermission?.('dashflows:design,chatflows:update')
                                                )}
                                                queryLabSettings={queryLabSettings}
                                                nodes={nodes}
                                                edges={edges}
                                                draftStatus={draftStatus}
                                                isDirty={Boolean(canvasDataStore.isDirty)}
                                                saveBusy={draftSave.busy}
                                                pinJobRunning={pinJobRunning}
                                                editorRevision={canvas.editRev}
                                                initialFocusNodeId={queryLabFocusNodeId}
                                                focusRequestId={queryLabFocusRequest}
                                                visible={studioMode === 'queryLab'}
                                                currentUserId={currentUserId}
                                                onApplyGraphUpdate={({ nodes: nextNodes, edges: nextEdges }) => {
                                                    setNodes(nextNodes)
                                                    setEdges(nextEdges)
                                                    setDirty()
                                                }}
                                                onRestoreClean={() => dispatch({ type: REMOVE_DIRTY })}
                                                onSaveHarness={() => handleSaveFlow(chatflow?.name || 'untitled-harness')}
                                                onConnectCredential={(pgNodeId) => {
                                                    setStudioMode('canvas')
                                                    setPanelNodeId(pgNodeId)
                                                }}
                                                onAddSpecialist={() => {
                                                    pendingAddSpecialistRef.current = true
                                                    setStudioMode('canvas')
                                                }}
                                            />
                                        </Box>
                                    </Suspense>
                                )}
                                <div
                                    className='reactflow-parent-wrapper'
                                    style={isQueryLabVisible && studioMode === 'queryLab' ? { display: 'none' } : undefined}
                                >
                                    <div className='reactflow-wrapper' ref={reactFlowWrapper} style={{ position: 'relative' }}>
                                        <ReactFlow
                                            nodes={nodes}
                                            edges={edges}
                                            onNodesChange={handleNodesChange}
                                            onNodeClick={onNodeClick}
                                            onPaneClick={() => setPanelNodeId(null)}
                                            onEdgesChange={handleEdgesChange}
                                            onDrop={onDrop}
                                            onDragOver={onDragOver}
                                            onNodeDragStart={onNodeDragStart}
                                            onNodeDragStop={onNodeDragStop}
                                            nodeTypes={nodeTypes}
                                            edgeTypes={edgeTypes}
                                            onConnect={onConnect}
                                            onInit={setReactFlowInstance}
                                            fitView
                                            deleteKeyCode={canvasBlocked || canvas.canvasDialogShow ? null : ['Delete', 'Backspace']}
                                            minZoom={0.1}
                                            snapGrid={[25, 25]}
                                            snapToGrid={isSnappingEnabled}
                                            className='chatflow-canvas'
                                        >
                                            <Controls
                                                className={customization.isDarkMode ? 'dark-mode-controls' : ''}
                                                style={{
                                                    display: 'flex',
                                                    flexDirection: 'row',
                                                    left: '50%',
                                                    transform: 'translate(-50%, -50%)'
                                                }}
                                            >
                                                <button
                                                    className='react-flow__controls-button react-flow__controls-interactive'
                                                    onClick={() => {
                                                        setIsSnappingEnabled(!isSnappingEnabled)
                                                    }}
                                                    title='toggle snapping'
                                                    aria-label='toggle snapping'
                                                >
                                                    {isSnappingEnabled ? <IconMagnetFilled /> : <IconMagnetOff />}
                                                </button>
                                                <button
                                                    className='react-flow__controls-button react-flow__controls-interactive'
                                                    onClick={() => {
                                                        setIsBackgroundEnabled(!isBackgroundEnabled)
                                                    }}
                                                    title='toggle background'
                                                    aria-label='toggle background'
                                                >
                                                    {isBackgroundEnabled ? <IconArtboard /> : <IconArtboardOff />}
                                                </button>
                                                <button
                                                    className='react-flow__controls-button react-flow__controls-interactive'
                                                    onClick={() => setCanvasLook(sidePanelOn ? 'classic' : 'panel')}
                                                    title={
                                                        sidePanelOn
                                                            ? 'New card look (compact cards, settings in a side panel): on'
                                                            : 'New card look (compact cards, settings in a side panel): off'
                                                    }
                                                    aria-label='toggle side panel'
                                                    aria-pressed={sidePanelOn}
                                                >
                                                    {sidePanelOn ? <IconLayoutSidebarRightFilled /> : <IconLayoutSidebarRight />}
                                                </button>
                                                {isHarnessCanvas && (
                                                    <TidyLayoutButton
                                                        nodes={nodes || []}
                                                        edges={edges || []}
                                                        setNodes={setNodes}
                                                        isDirty={Boolean(canvasDataStore.isDirty)}
                                                        onDirty={setDirty}
                                                        enqueueSnackbar={enqueueSnackbar}
                                                        closeSnackbar={closeSnackbar}
                                                        blocked={canvasBlocked}
                                                    />
                                                )}
                                            </Controls>
                                            {isBackgroundEnabled && <Background color='#aaa' gap={16} />}
                                            <AddNodes
                                                isAgentCanvas={isAgentCanvas}
                                                isHarnessCanvas={isHarnessCanvas}
                                                isEtlCanvas={isEtlCanvas}
                                                nodesData={getNodesApi.data}
                                                onPlaceNode={onPlaceNode}
                                                onOpenChange={setPaletteOpen}
                                                buildKind={buildKind}
                                                onBuilt={onBuilt}
                                            />
                                            <BuildLandingDialog
                                                show={Boolean(builtResult)}
                                                title={builtResult?.title}
                                                onStartNew={startNewBuilt}
                                                onReplace={replaceWithBuilt}
                                                onCancel={() => setBuiltResult(null)}
                                            />
                                            {isSyncNodesButtonEnabled && (
                                                <Fab
                                                    sx={{
                                                        left: buildKind ? 60 : 40,
                                                        top: 20,
                                                        color: 'white',
                                                        background: 'orange',
                                                        '&:hover': {
                                                            background: 'orange',
                                                            backgroundImage: `linear-gradient(rgb(0 0 0/10%) 0 0)`
                                                        }
                                                    }}
                                                    size='small'
                                                    aria-label='sync'
                                                    title='Sync Nodes'
                                                    onClick={() => syncNodes()}
                                                >
                                                    <IconRefreshAlert />
                                                </Fab>
                                            )}
                                            {isEtlCanvas ? (
                                                <EtlPanel
                                                    chatflowId={chatflow?.id}
                                                    getFlowData={getEtlFlowData}
                                                    isDirty={Boolean(canvasDataStore.isDirty)}
                                                    hasDraft={Boolean(draftStatus?.draft)}
                                                    onRestore={restoreEtlVersion}
                                                    savedAt={chatflow?.updatedDate}
                                                    starters={starterQuestionsOf(chatflow?.chatbotConfig)}
                                                />
                                            ) : (
                                                <>
                                                    {isUpsertButtonEnabled && <VectorStorePopUp chatflowid={chatflowId} />}
                                                    <ChatPopUp
                                                        isAgentCanvas={isAgentCanvas}
                                                        chatflowid={chatflow?.id || chatflowId}
                                                        harnessName={isHarnessCanvas ? chatflow?.name || '' : ''}
                                                        openOnLoad={Boolean(isHarnessCanvas && state?.openChat && chatflow?.id)}
                                                        harnessBlock={
                                                            isHarnessCanvas
                                                                ? harnessChatBlock({
                                                                      saved: Boolean(chatflow?.id || chatflowId),
                                                                      flowReady:
                                                                          !chatflowId ||
                                                                          Boolean(getSpecificChatflowApi.data) ||
                                                                          (Array.isArray(nodes) && nodes.length > 0),
                                                                      nodes,
                                                                      edges,
                                                                      nodeDefinitions: getNodesApi.data
                                                                  })
                                                                : ''
                                                        }
                                                    />
                                                </>
                                            )}
                                        </ReactFlow>
                                        {(() => {
                                            const emptyHint = (!nodes || nodes.length === 0) && !paletteOpen && (
                                                <Box
                                                    sx={{
                                                        position: 'absolute',
                                                        top: 72,
                                                        left: 20,
                                                        zIndex: 4,
                                                        maxWidth: 460,
                                                        pointerEvents: 'auto',
                                                        color: 'text.secondary',
                                                        fontSize: '0.95rem',
                                                        lineHeight: 1.45
                                                    }}
                                                >
                                                    {isEtlCanvas
                                                        ? 'Add a source, then a splitter, embeddings, and a vector store.'
                                                        : isHarnessCanvas
                                                        ? 'Add a Harness Prime and a Harness Specialist. Connect a chat model to Harness Prime, and connect each specialist to Harness Prime.'
                                                        : isAgentCanvas
                                                        ? 'Add an agent, then connect a chat model.'
                                                        : 'Add a Chain, Agent, or Engine, then connect a chat model to it.'}
                                                    {hasPermission('templates:marketplace,templates:custom') && (
                                                        <Typography sx={{ mt: 1 }}>
                                                            <Box
                                                                component={RouterLink}
                                                                to={`/marketplaces?type=${
                                                                    isEtlCanvas
                                                                        ? 'ETL'
                                                                        : isHarnessCanvas
                                                                        ? 'Harness'
                                                                        : isAgentCanvas
                                                                        ? 'Agentflow'
                                                                        : 'Chatflow'
                                                                }`}
                                                                sx={{ color: 'text.primary' }}
                                                            >
                                                                Or start from a working example
                                                            </Box>
                                                        </Typography>
                                                    )}
                                                </Box>
                                            )
                                            return isHarnessCanvas ? (
                                                <CanvasStarterChecklist
                                                    kind='harness'
                                                    nodes={nodes}
                                                    edges={edges}
                                                    saved={Boolean(chatflow?.id || chatflowId)}
                                                    canUseTemplates={hasPermission('templates:marketplace,templates:custom')}
                                                    onAdd={(name) => {
                                                        const specs = Array.isArray(getNodesApi.data)
                                                            ? getNodesApi.data
                                                            : canvas.componentNodes
                                                        const spec = (specs || []).find((node) => node?.name === name)
                                                        if (spec) onPlaceNode(spec)
                                                    }}
                                                >
                                                    {emptyHint}
                                                </CanvasStarterChecklist>
                                            ) : (
                                                emptyHint
                                            )
                                        })()}
                                    </div>
                                    {openPanelNode && (
                                        <NodeSidePanel
                                            node={openPanelNode}
                                            onClose={() => setPanelNodeId(null)}
                                            onDuplicate={() => {
                                                const created = duplicateNode(openPanelNode.id)
                                                if (created?.id) onDuplicated(created)
                                            }}
                                            onDelete={() => deleteNode(openPanelNode.id)}
                                            onEditInQueryLab={(pgNodeId) => {
                                                setQueryLabFocusNodeId(pgNodeId)
                                                setQueryLabFocusRequest((current) => current + 1)
                                                setStudioMode('queryLab')
                                                setPanelNodeId(null)
                                            }}
                                            onDetachManagedScope={(pgNodeId) => {
                                                setNodes((current) => detachManagedPostgresNode(current, pgNodeId))
                                                setPendingDetachNodeIds((current) =>
                                                    current.includes(pgNodeId) ? current : [...current, pgNodeId]
                                                )
                                                setDirty()
                                            }}
                                        />
                                    )}
                                </div>
                            </CanvasPanelContext.Provider>
                        </ReactFlowProvider>
                    </Box>
                    <UnsavedSelectionDialog
                        open={Boolean(unsavedSelectionPrompt)}
                        busy={unsavedSelectionBusy}
                        error={unsavedSelectionError}
                        contractDirty={queryLabContractDirty}
                        selectionDirty={queryLabSelectionDirty}
                        onSave={saveUnsavedSelectionAndLeave}
                        onDiscard={discardUnsavedSelectionAndLeave}
                        onCancel={closeUnsavedSelectionPrompt}
                    />
                    <QueryLabEditJsonDialog
                        open={Boolean(editJsonQueryLabPrompt)}
                        busy={editJsonQueryLabBusy}
                        error={editJsonQueryLabError}
                        onApply={applyQueryLabThenEditJson}
                        onDiscard={discardQueryLabThenEditJson}
                        onCancel={() => closeEditJsonQueryLabPrompt(false)}
                    />
                    <ConfirmDialog />
                    <DraftConflictDialog
                        open={Boolean(draftSave.conflict)}
                        conflict={draftSave.conflict}
                        onReload={reloadSharedDraft}
                        onSaveAnyway={() => {
                            draftSave.dismiss()
                            handleSaveFlow(pendingSaveNameRef.current, { overwriteDraftChanges: true })
                        }}
                        onApply={applyMergedDraft}
                        onClose={draftSave.dismiss}
                        normalize={normalizeForMerge}
                    />
                </Box>
            </>
        </CanvasLoadGuard>
    )
}

export default Canvas
