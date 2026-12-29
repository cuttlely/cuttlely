import { duplicateFlowData } from '@/utils/canvasSave'
import PropTypes from 'prop-types'
import { useNavigate } from 'react-router-dom'
import { useSelector, useDispatch } from 'react-redux'
import { useEffect, useMemo, useRef, useState } from 'react'

// material-ui
import { useTheme, styled, alpha } from '@mui/material/styles'
import { Alert, Avatar, Box, ButtonBase, Chip, Typography, Stack, Switch, TextField, Button, Tooltip } from '@mui/material'
import useMediaQuery from '@mui/material/useMediaQuery'

// icons
import {
    IconSettings,
    IconChevronLeft,
    IconDeviceFloppy,
    IconPencil,
    IconCheck,
    IconX,
    IconCode,
    IconAlertTriangleFilled,
    IconHistory,
    IconJson
} from '@tabler/icons-react'

// project imports
import Settings from '@/views/settings'
import { duplicateCanvasPath } from '@/utils/canvasKind'
import FlowiseMigrationWizard from '@/ui-component/flow/FlowiseMigrationWizard'
import ImportVerifyDialog from '@/views/canvas/ImportVerifyDialog'
import { importFlowType } from '@/utils/importVerify'
import SaveChatflowDialog from '@/ui-component/dialog/SaveChatflowDialog'
import APICodeDialog from '@/views/chatflows/APICodeDialog'
import ViewMessagesDialog from '@/ui-component/dialog/ViewMessagesDialog'
import ChatflowConfigurationDialog from '@/ui-component/dialog/ChatflowConfigurationDialog'
import UpsertHistoryDialog from '@/views/vectorstore/UpsertHistoryDialog'
import ViewLeadsDialog from '@/ui-component/dialog/ViewLeadsDialog'
import ExportAsTemplateDialog from '@/ui-component/dialog/ExportAsTemplateDialog'
import { Available } from '@/ui-component/rbac/available'
import { canvasNamePermission, canvasSaveButtonPermission, canvasUpdatePermission } from './canvasSavePermission'
import VersionHistoryDrawer from '@/views/canvas/VersionHistoryDrawer'
import CanvasWorkspaceMenu from '@/views/workspace-ui/CanvasWorkspaceMenu'
import PublishDialog from '@/views/canvas/PublishDialog'
import QueryLabModeSwitch from './queryLab/QueryLabModeSwitch'
import EditCanvasJsonDialog from './EditCanvasJsonDialog'
import HarnessScheduleDialog from '@/views/harnesses/HarnessScheduleDialog'
import { canvasKindFromFlags, serializeEditableCanvas } from './editCanvasJson'

// API
import chatflowsApi from '@/api/chatflows'
import flowDraftsApi from '@/api/flowDrafts'
import flowVersionsApi from '@/api/flowVersions'
import { exactTime, lastEditedText, lastEditedVersion } from '@/utils/versionHistory'
import {
    STALE_DRAFT_WARNING,
    apiErrorMessage,
    badgeText,
    canvasAfterDiscard,
    canvasAfterPublish,
    canvasAfterRollback,
    draftBadge,
    showDraftChrome
} from '@/utils/flowDrafts'
import { reservedHarnessNameMessage } from '@/utils/harnessChatReady'
import { harnessNameError, harnessSaveNameNote } from '@/utils/harnessSave'

// Hooks
import useApi from '@/hooks/useApi'
import useConfirm from '@/hooks/useConfirm'

// utils
import { generateExportFlowData, showHideInputAnchors, showHideInputParams, updateOutdatedNodeData } from '@/utils/genericHelper'
import { exportErrorMessage, flowNeedsCredentialList, guardCredentialExport } from '@/utils/credentialRebind'
import { exportKnownNodeNames } from '@/utils/missingNode'
import { saveFlowPlaceholder } from '@/utils/saveFlowPlaceholder'
import { uiBaseURL } from '@/store/constant'
import { closeSnackbar as closeSnackbarAction, enqueueSnackbar as enqueueSnackbarAction } from '@/store/actions'
import { saveFailureMessage, settingFailureMessage } from '@/utils/errorSummary'

// Clock icon (unchecked) and calendar-check icon (checked), mirroring MaterialUISwitch style
const clockIcon = `url('data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" height="20" width="20" viewBox="0 0 20 20"><path fill="${encodeURIComponent(
    '#fff'
)}" d="M10 2a8 8 0 108 8 8 8 0 00-8-8zm0 14.5A6.5 6.5 0 1116.5 10 6.5 6.5 0 0110 16.5zM10.75 5.5h-1.5v5l4 2.4.75-1.23-3.25-1.92z"/></svg>')`
const clockCheckIcon = `url('data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="${encodeURIComponent(
    '#fff'
)}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.942 13.021a9 9 0 1 0 -9.407 7.967"/><path d="M12 7v5l3 3"/><path d="M15 19l2 2l4 -4"/></svg>')`

const ScheduleSwitch = styled(Switch, { shouldForwardProp: (prop) => prop !== 'isDark' })(({ theme, isDark }) => {
    const offTrack = isDark ? alpha(theme.palette.success.main, 0.1) : alpha(theme.palette.success.main, 0.12)
    const offThumb = isDark ? '#4a5662' : alpha(theme.palette.success.main, 0.25)
    return {
        width: 62,
        height: 34,
        padding: 7,
        '& .MuiSwitch-switchBase': {
            margin: 1,
            padding: 0,
            transform: 'translateX(6px)',
            '&.Mui-checked': {
                color: '#fff',
                transform: 'translateX(22px)',
                '& .MuiSwitch-thumb': {
                    backgroundColor: theme.palette.success.dark
                },
                '& .MuiSwitch-thumb:before': {
                    backgroundImage: clockCheckIcon
                },
                '& + .MuiSwitch-track': {
                    opacity: 1,
                    backgroundColor: theme.palette.success.light
                }
            }
        },
        '& .MuiSwitch-thumb': {
            backgroundColor: offThumb,
            width: 32,
            height: 32,
            '&:before': {
                content: "''",
                position: 'absolute',
                width: '100%',
                height: '100%',
                left: 0,
                top: 0,
                backgroundRepeat: 'no-repeat',
                backgroundPosition: 'center',
                backgroundImage: clockIcon,
                opacity: 0.9
            }
        },
        '& .MuiSwitch-track': {
            opacity: 1,
            backgroundColor: offTrack,
            borderRadius: 20 / 2
        },
        '&.Mui-disabled .MuiSwitch-thumb, & .Mui-disabled .MuiSwitch-thumb': {
            backgroundColor: offThumb
        },
        '&.Mui-disabled + .MuiSwitch-track, & .Mui-disabled + .MuiSwitch-track': {
            backgroundColor: offTrack,
            opacity: 1
        }
    }
})

const LockedScheduleSwitch = styled(ScheduleSwitch, { shouldForwardProp: (prop) => prop !== 'isDark' })(({ theme, isDark }) => ({
    '& .MuiSwitch-track, &.Mui-disabled + .MuiSwitch-track, & .Mui-disabled + .MuiSwitch-track': {
        backgroundColor: isDark ? alpha(theme.palette.warning.main, 0.2) : alpha(theme.palette.warning.main, 0.15),
        border: `1px solid ${alpha(theme.palette.warning.main, isDark ? 0.6 : 0.5)}`,
        opacity: 1
    },
    '&.Mui-disabled .MuiSwitch-thumb, & .Mui-disabled .MuiSwitch-thumb': {
        backgroundColor: isDark ? '#4a3e1f' : '#f5e6b8'
    }
}))

// ==============================|| CANVAS HEADER ||============================== //

const CanvasHeader = ({
    chatflow,
    isAgentCanvas,
    isHarnessCanvas,
    studioMode = 'canvas',
    onStudioModeChange,
    queryLabVisible = false,
    queryLabPendingEdits = false,
    queryLabSpecialistCount = 0,
    isAgentflowV2,
    isEtlCanvas,
    handleSaveFlow,
    handleSaveFlowName,
    handleDeleteFlow,
    handleLoadFlow,
    onApplyMigration,
    draftStatus = null,
    onDraftStatus = () => undefined,
    onDraftUnavailable = () => undefined,
    onChatflowUpdated = () => undefined,
    onApplyCanvas = () => undefined,
    getEditableCanvasJson,
    onApplyEditedCanvas,
    onBeforeEditJson,
    canvasRevision = 0,
    onEditJsonDirtyChange,
    onFlowCreated = () => undefined,
    onDirty = () => undefined,
    draftExpected = () => ({}),
    onDraftConflict = () => undefined,
    saveQueueBusy = false,
    catalogLoading = false,
    catalogError = null,
    onRetryCatalog,
    onOpenPin
}) => {
    const theme = useTheme()
    // Below md the actions sit on a second row. Below sm the draft label uses the short word.
    const compact = useMediaQuery(theme.breakpoints.down('sm'))
    const stacked = useMediaQuery(theme.breakpoints.down('md'))
    const dispatch = useDispatch()
    const navigate = useNavigate()
    const { confirm } = useConfirm()
    const flowNameRef = useRef()
    const settingsRef = useRef()

    const [isEditingFlowName, setEditingFlowName] = useState(null)
    const [flowName, setFlowName] = useState('')
    const storedFlowName = chatflow?.name
    const [isSettingsOpen, setSettingsOpen] = useState(false)
    const [flowDialogOpen, setFlowDialogOpen] = useState(false)
    const [apiDialogOpen, setAPIDialogOpen] = useState(false)
    const [historyOpen, setHistoryOpen] = useState(false)
    const [publishOpen, setPublishOpen] = useState(false)
    const [versioningEnabled, setVersioningEnabled] = useState(false)
    const [apiDialogProps, setAPIDialogProps] = useState({})
    const [viewMessagesDialogOpen, setViewMessagesDialogOpen] = useState(false)
    const [viewMessagesDialogProps, setViewMessagesDialogProps] = useState({})
    const [viewLeadsDialogOpen, setViewLeadsDialogOpen] = useState(false)
    const [viewLeadsDialogProps, setViewLeadsDialogProps] = useState({})
    const [upsertHistoryDialogOpen, setUpsertHistoryDialogOpen] = useState(false)
    const [upsertHistoryDialogProps, setUpsertHistoryDialogProps] = useState({})
    const [chatflowConfigurationDialogOpen, setChatflowConfigurationDialogOpen] = useState(false)
    const [chatflowConfigurationDialogProps, setChatflowConfigurationDialogProps] = useState({})

    const [exportAsTemplateDialogOpen, setExportAsTemplateDialogOpen] = useState(false)
    const [exportAsTemplateDialogProps, setExportAsTemplateDialogProps] = useState({})
    const [migrationOpen, setMigrationOpen] = useState(false)
    const [importVerifyOpen, setImportVerifyOpen] = useState(false)
    const [editJsonOpen, setEditJsonOpen] = useState(false)
    const reviewingEditJson = useRef(false)
    const [editJsonText, setEditJsonText] = useState('')
    const [editJsonRevision, setEditJsonRevision] = useState(0)
    const canvasRevisionRef = useRef(canvasRevision)
    canvasRevisionRef.current = canvasRevision
    const editJsonButtonRef = useRef()
    const enqueueSnackbar = (...args) => dispatch(enqueueSnackbarAction(...args))
    const closeSnackbar = (...args) => dispatch(closeSnackbarAction(...args))

    const draftPermission = canvasUpdatePermission(isAgentCanvas)
    const namePermission = canvasNamePermission(isAgentCanvas)
    const saveButtonPermission = canvasSaveButtonPermission(isAgentCanvas, {
        hasId: Boolean(chatflow?.id),
        draftMode: showDraftChrome(draftStatus)
    })

    const title = isEtlCanvas ? 'Pipeline' : isHarnessCanvas ? 'Harness' : isAgentCanvas ? 'Agents' : 'Chatflow'
    const canvasKind = canvasKindFromFlags({ isAgentflowV2, isAgentCanvas, isHarnessCanvas, isEtlCanvas })
    const canEditJson = typeof getEditableCanvasJson === 'function' && typeof onApplyEditedCanvas === 'function'

    const readEditableCanvasJson = () => {
        if (typeof getEditableCanvasJson === 'function') return getEditableCanvasJson()
        return serializeEditableCanvas(null)
    }

    const openEditJson = async () => {
        if (!canEditJson || reviewingEditJson.current) return
        if (typeof onBeforeEditJson === 'function') {
            reviewingEditJson.current = true
            try {
                if (!(await onBeforeEditJson())) return
            } finally {
                reviewingEditJson.current = false
            }
        }
        const next = readEditableCanvasJson()
        setEditJsonText(next)
        setEditJsonRevision(canvasRevisionRef.current)
        setEditJsonOpen(true)
    }

    const closeEditJson = () => {
        setEditJsonOpen(false)
        editJsonButtonRef.current?.focus?.()
    }

    const getScheduleStatusApi = useApi(chatflowsApi.getScheduleStatus)
    const toggleScheduleEnabledApi = useApi(chatflowsApi.toggleScheduleEnabled, { currentOnly: true, localUnavailable: true })
    const canvas = useSelector((state) => state.canvas)
    const isDark = useSelector((state) => state.customization.isDarkMode)
    const nodeSpecsReady = Array.isArray(canvas.componentNodes) && canvas.componentNodes.length > 0

    const [scheduleEnabled, setScheduleEnabled] = useState(false)
    const [scheduleCanEnable, setScheduleCanEnable] = useState(false)
    const [scheduleCanEnableReason, setScheduleCanEnableReason] = useState('')
    const [scheduleStatusLoaded, setScheduleStatusLoaded] = useState(false)
    const [harnessScheduleOpen, setHarnessScheduleOpen] = useState(false)

    const isScheduleFlow = useMemo(() => {
        if (!chatflow?.flowData || !isAgentflowV2) return false
        try {
            const parsed = JSON.parse(chatflow.flowData)
            const startNode = (parsed.nodes || []).find((n) => n.data?.name === 'startAgentflow')
            return startNode?.data?.inputs?.startInputType === 'scheduleInput'
        } catch {
            return false
        }
    }, [chatflow?.flowData, isAgentflowV2])

    const onSettingsItemClick = (setting) => {
        setSettingsOpen(false)
        if (setting === 'importAndVerify') {
            setImportVerifyOpen(true)
            return
        }
        if (setting === 'harnessSchedule') {
            if (isHarnessCanvas && chatflow?.id && chatflow?.name) setHarnessScheduleOpen(true)
            return
        }

        if (setting === 'deleteChatflow') {
            handleDeleteFlow()
        } else if (setting === 'viewMessages') {
            setViewMessagesDialogProps({
                title: 'View Messages',
                chatflow: chatflow,
                isChatflow: isAgentflowV2 ? false : true
            })
            setViewMessagesDialogOpen(true)
        } else if (setting === 'viewLeads') {
            setViewLeadsDialogProps({
                title: 'View Leads',
                chatflow: chatflow
            })
            setViewLeadsDialogOpen(true)
        } else if (setting === 'saveAsTemplate') {
            if (canvas.isDirty) {
                enqueueSnackbar({
                    message: 'Please save the flow before exporting as template',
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
                return
            }
            setExportAsTemplateDialogProps({
                title: 'Export As Template',
                chatflow: chatflow
            })
            setExportAsTemplateDialogOpen(true)
        } else if (setting === 'viewUpsertHistory') {
            setUpsertHistoryDialogProps({
                title: 'View Upsert History',
                chatflow: chatflow
            })
            setUpsertHistoryDialogOpen(true)
        } else if (setting === 'chatflowConfiguration' || setting === 'queryLabSetup') {
            setChatflowConfigurationDialogProps({
                title: `${title} Configuration`,
                ...(setting === 'queryLabSetup' ? { initialSection: 'queryLab' } : {}),
                chatflow,
                draftStatus,
                onDraftStatus,
                isHarnessCanvas,
                onOpenPin
            })
            setChatflowConfigurationDialogOpen(true)
        } else if (setting === 'testPinnedQueries') {
            setChatflowConfigurationDialogProps({
                title: `${title} Configuration`,
                chatflow,
                draftStatus,
                onDraftStatus,
                isHarnessCanvas,
                initialSection: 'pinnedQueries',
                onOpenPin
            })
            setChatflowConfigurationDialogOpen(true)
        } else if (setting === 'duplicateChatflow') {
            try {
                const flowData = duplicateFlowData(chatflow)
                localStorage.setItem('duplicatedFlowData', flowData)
                window.open(`${uiBaseURL}${duplicateCanvasPath({ isHarnessCanvas, isEtlCanvas, isAgentflowV2, isAgentCanvas })}`, '_blank')
            } catch (e) {
                console.error(e)
            }
        } else if (setting === 'exportChatflow') {
            ;(async () => {
                try {
                    const flowData = JSON.parse(chatflow.flowData)
                    const { result, notice } = await guardCredentialExport(flowNeedsCredentialList(flowData), (credentials) =>
                        generateExportFlowData(flowData, exportKnownNodeNames(canvas.componentNodes), credentials)
                    )
                    const dataStr = JSON.stringify(result, null, 2)
                    const blob = new Blob([dataStr], { type: 'application/json' })
                    const dataUri = URL.createObjectURL(blob)
                    const exportFileDefaultName = `${chatflow.name} ${title}.json`
                    const linkElement = document.createElement('a')
                    linkElement.setAttribute('href', dataUri)
                    linkElement.setAttribute('download', exportFileDefaultName)
                    linkElement.click()
                    if (notice) {
                        enqueueSnackbar({
                            message: notice,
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
                } catch (e) {
                    console.error(e)
                    enqueueSnackbar({
                        message: exportErrorMessage(e),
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
            })()
        }
    }

    const onUploadFile = (file, expect) => {
        setSettingsOpen(false)
        handleLoadFlow(file, expect)
    }

    const submitFlowName = () => {
        if (saveQueueBusy) return
        if (chatflow.id) {
            const next = flowNameRef.current.value
            if (isHarnessCanvas) {
                const message = harnessNameError(next)
                if (message) {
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
                    return
                }
            }
            setFlowName(next)
            handleSaveFlowName?.(next, {
                onAck: (saved) => {
                    setFlowName(saved.name)
                    onChatflowUpdated(saved)
                    setEditingFlowName(false)
                },
                onError: (error) => {
                    setFlowName(next)
                    onDirty()
                    enqueueSnackbar({
                        message: saveFailureMessage(error),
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
                    setEditingFlowName(false)
                }
            })
        }
    }

    const onAPIDialogClick = () => {
        // If file type is file, isFormDataRequired = true
        let isFormDataRequired = false
        try {
            const flowData = JSON.parse(chatflow.flowData)
            const nodes = flowData.nodes
            for (const node of nodes) {
                if (node.data.inputParams.find((param) => param.type === 'file')) {
                    isFormDataRequired = true
                    break
                }
            }
        } catch (e) {
            console.error(e)
        }

        // If sessionId memory, isSessionMemory = true
        let isSessionMemory = false
        try {
            const flowData = JSON.parse(chatflow.flowData)
            const nodes = flowData.nodes
            for (const node of nodes) {
                if (node.data.inputParams.find((param) => param.name === 'sessionId')) {
                    isSessionMemory = true
                    break
                }
            }
        } catch (e) {
            console.error(e)
        }

        setAPIDialogProps({
            title: 'Embed in website or use as API',
            chatflowid: chatflow.id,
            chatflowApiKeyId: chatflow.apikeyid,
            apiAccessMode: chatflow.apiAccessMode,
            isFormDataRequired,
            isSessionMemory,
            isAgentCanvas,
            isAgentflowV2
        })
        setAPIDialogOpen(true)
    }

    useEffect(() => {
        const openShare = () => {
            if (!chatflow?.id) return
            onAPIDialogClick()
        }
        window.addEventListener('cuttlely-open-share', openShare)
        return () => window.removeEventListener('cuttlely-open-share', openShare)
        // The first-success toast asks this canvas to open the API dialog.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [chatflow])

    const onSaveChatflowClick = () => {
        if (chatflow.id) handleSaveFlow(flowName)
        else setFlowDialogOpen(true)
    }

    useEffect(() => {
        const onKeyDown = (event) => {
            if (event.repeat) return
            if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') return
            event.preventDefault()
            // Focus can move to a button in the editor, its leave prompt or Query Lab review.
            if (editJsonOpen || reviewingEditJson.current) return
            const target = event.target
            if (target && typeof target.closest === 'function') {
                const field = target.closest('input, textarea, [contenteditable="true"]')
                const dialog = target.closest('[role="dialog"]')
                if (field && dialog) return
            }
            if (!chatflow) return
            onSaveChatflowClick()
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [chatflow?.id, flowName, handleSaveFlow, editJsonOpen])

    const onConfirmSaveName = (flowName) => {
        setFlowDialogOpen(false)
        handleSaveFlow(flowName)
    }

    useEffect(() => {
        if (storedFlowName !== undefined) setFlowName(storedFlowName)
    }, [storedFlowName])

    useEffect(() => {
        if (!chatflow || !chatflowConfigurationDialogOpen) return
        setChatflowConfigurationDialogProps((prev) => ({
            ...prev,
            title: `${title} Configuration`,
            chatflow,
            draftStatus,
            onDraftStatus,
            isHarnessCanvas,
            onOpenPin
        }))
    }, [chatflow, title, chatflowConfigurationDialogOpen, draftStatus, onDraftStatus])

    // Version history shows when the server keeps it: on by default, off with CUTTLELY_VERSIONS=off.
    useEffect(() => {
        let cancelled = false
        flowVersionsApi
            .getStatus()
            .then((res) => !cancelled && setVersioningEnabled(Boolean(res.data?.enabled)))
            .catch(() => !cancelled && setVersioningEnabled(false))
        return () => {
            cancelled = true
        }
    }, [])

    // "Last edited by" under the flow name, from the newest version.
    const [lastVersion, setLastVersion] = useState(null)
    useEffect(() => {
        if (!versioningEnabled || !chatflow?.id) {
            setLastVersion(null)
            return
        }
        let cancelled = false
        flowVersionsApi
            .listVersions(chatflow.id)
            .then((res) => !cancelled && setLastVersion(lastEditedVersion(res.data)))
            .catch(() => !cancelled && setLastVersion(null))
        return () => {
            cancelled = true
        }
    }, [versioningEnabled, chatflow?.id, chatflow?.updatedDate])

    useEffect(() => {
        if (chatflow?.id && isScheduleFlow) {
            setScheduleStatusLoaded(false)
            getScheduleStatusApi.request(chatflow.id)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [chatflow?.id, chatflow?.updatedDate, isScheduleFlow])

    useEffect(() => {
        if (getScheduleStatusApi.data) {
            setScheduleEnabled(getScheduleStatusApi.data.enabled ?? false)
            setScheduleCanEnable(getScheduleStatusApi.data.canEnable ?? false)
            setScheduleCanEnableReason(getScheduleStatusApi.data.reason || '')
            setScheduleStatusLoaded(true)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [getScheduleStatusApi.data])

    useEffect(() => {
        if (toggleScheduleEnabledApi.data) {
            setScheduleEnabled(toggleScheduleEnabledApi.data.enabled ?? false)
            enqueueSnackbar({
                message: `Schedule ${toggleScheduleEnabledApi.data.enabled ? 'enabled' : 'disabled'} successfully`,
                options: { variant: 'success' }
            })
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [toggleScheduleEnabledApi.data])

    useEffect(() => {
        if (toggleScheduleEnabledApi.error) {
            enqueueSnackbar({
                message: settingFailureMessage(toggleScheduleEnabledApi.error, 'The schedule could not be changed.'),
                options: { variant: 'error' }
            })
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [toggleScheduleEnabledApi.error])

    const handleToggleSchedule = (newEnabled) => {
        toggleScheduleEnabledApi.request(chatflow.id, newEnabled)
    }

    const badge = draftBadge(draftStatus)

    const discardDraft = async () => {
        if (!chatflow?.id) return
        const ok = await confirm({
            title: 'Discard draft?',
            description: canvas.isDirty
                ? 'The canvas goes back to Live. Live itself does not change. Edits you have not saved are discarded too.'
                : 'The canvas goes back to Live. Live itself does not change.',
            confirmButtonName: 'Discard draft',
            cancelButtonName: 'Keep editing'
        })
        if (!ok) return
        try {
            const res = await flowDraftsApi.discardDraft(chatflow.id)
            onDraftStatus(res.data)
            const live = canvasAfterDiscard(chatflow)
            if (live) onApplyCanvas(live)
            setPublishOpen(false)
            enqueueSnackbar({
                message: 'Draft discarded. Live is unchanged.',
                options: { key: new Date().getTime() + Math.random(), variant: 'success' }
            })
        } catch (error) {
            enqueueSnackbar({
                message: apiErrorMessage(error, 'The draft could not be discarded.'),
                options: { key: new Date().getTime() + Math.random(), variant: 'error', persist: true }
            })
        }
    }

    const onRolledBack = async (data) => {
        if (data?.status) onDraftStatus(data.status)
        let fetched = ''
        if (!data?.status?.draft && !data?.chatflow?.flowData && chatflow?.id) {
            try {
                const res = await chatflowsApi.getSpecificChatflow(chatflow.id)
                fetched = res.data?.flowData || ''
            } catch {
                fetched = ''
            }
        }
        const next = canvasAfterRollback(chatflow, data, fetched)
        if (data?.chatflow || next.chatflow?.flowData) onChatflowUpdated(next.chatflow)
        if (next.apply) onApplyCanvas(next.apply)
        enqueueSnackbar({
            message: data?.status?.draft ? 'Rolled back Live. Your draft is still here.' : 'Rolled back Live.',
            options: { key: new Date().getTime() + Math.random(), variant: 'success' }
        })
    }

    return (
        <>
            <Stack
                flexDirection='row'
                justifyContent='space-between'
                alignItems='center'
                sx={{ width: '100%', flexWrap: { xs: 'wrap', md: 'nowrap' }, rowGap: 1 }}
            >
                <Stack
                    flexDirection='row'
                    sx={{ width: '100%', maxWidth: { xs: '100%', md: isHarnessCanvas && !queryLabVisible ? '34%' : '50%' }, minWidth: 0 }}
                >
                    <Box>
                        <ButtonBase title='Back' sx={{ borderRadius: '50%' }}>
                            <Avatar
                                variant='rounded'
                                sx={{
                                    ...theme.typography.commonAvatar,
                                    ...theme.typography.mediumAvatar,
                                    transition: 'all .2s ease-in-out',
                                    background: theme.palette.secondary.light,
                                    color: theme.palette.secondary.dark,
                                    '&:hover': {
                                        background: theme.palette.secondary.dark,
                                        color: theme.palette.secondary.light
                                    }
                                }}
                                color='inherit'
                                onClick={() => {
                                    if (isEtlCanvas) {
                                        navigate('/etl')
                                    } else if (window.history.state && window.history.state.idx > 0) {
                                        navigate(-1)
                                    } else {
                                        navigate('/', { replace: true })
                                    }
                                }}
                            >
                                <IconChevronLeft stroke={1.5} size='1.3rem' />
                            </Avatar>
                        </ButtonBase>
                    </Box>
                    <Box sx={{ width: '100%' }}>
                        {!isEditingFlowName ? (
                            <>
                                <Stack flexDirection='row' alignItems='center' sx={{ minWidth: 0 }}>
                                    <Typography
                                        sx={{
                                            fontSize: '1.5rem',
                                            fontWeight: 600,
                                            ml: 2,
                                            textOverflow: 'ellipsis',
                                            overflow: 'hidden',
                                            whiteSpace: 'nowrap',
                                            minWidth: 0
                                        }}
                                    >
                                        {canvas.isDirty && <strong style={{ color: theme.palette.orange.main }}>*</strong>} {flowName}
                                    </Typography>
                                    {badge && (
                                        <Chip
                                            data-testid='draft-label'
                                            size='small'
                                            label={badgeText(badge, compact)}
                                            color={badge.tone === 'draft' ? 'warning' : 'success'}
                                            sx={{ ml: 1, flexShrink: 0, fontWeight: 600 }}
                                        />
                                    )}
                                    {chatflow?.id && (
                                        <Available permission={namePermission}>
                                            <ButtonBase title='Edit Name' sx={{ borderRadius: '50%' }}>
                                                <Avatar
                                                    variant='rounded'
                                                    sx={{
                                                        ...theme.typography.commonAvatar,
                                                        ...theme.typography.mediumAvatar,
                                                        transition: 'all .2s ease-in-out',
                                                        ml: 1,
                                                        background: theme.palette.secondary.light,
                                                        color: theme.palette.secondary.dark,
                                                        '&:hover': {
                                                            background: theme.palette.secondary.dark,
                                                            color: theme.palette.secondary.light
                                                        }
                                                    }}
                                                    color='inherit'
                                                    onClick={() => setEditingFlowName(true)}
                                                >
                                                    <IconPencil stroke={1.5} size='1.3rem' />
                                                </Avatar>
                                            </ButtonBase>
                                        </Available>
                                    )}
                                </Stack>
                                {lastVersion && (
                                    <Typography
                                        variant='caption'
                                        color='text.secondary'
                                        title={exactTime(lastVersion.date)}
                                        data-testid='last-edited'
                                        sx={{
                                            display: 'block',
                                            ml: 2,
                                            mt: -0.25,
                                            whiteSpace: 'nowrap',
                                            overflow: 'hidden',
                                            textOverflow: 'ellipsis'
                                        }}
                                    >
                                        {lastEditedText(lastVersion)}
                                    </Typography>
                                )}
                            </>
                        ) : (
                            <Stack flexDirection='row' sx={{ width: '100%' }}>
                                <TextField
                                    //eslint-disable-next-line jsx-a11y/no-autofocus
                                    autoFocus
                                    size='small'
                                    inputRef={flowNameRef}
                                    sx={{
                                        width: '100%',
                                        ml: 2
                                    }}
                                    defaultValue={flowName}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            submitFlowName()
                                        } else if (e.key === 'Escape') {
                                            setEditingFlowName(false)
                                        }
                                    }}
                                />
                                <ButtonBase
                                    title={saveQueueBusy ? 'Saving…' : 'Save Name'}
                                    disabled={saveQueueBusy}
                                    onClick={submitFlowName}
                                    sx={{ borderRadius: '50%' }}
                                >
                                    <Avatar
                                        variant='rounded'
                                        sx={{
                                            ...theme.typography.commonAvatar,
                                            ...theme.typography.mediumAvatar,
                                            transition: 'all .2s ease-in-out',
                                            background: theme.palette.success.light,
                                            color: theme.palette.success.dark,
                                            ml: 1,
                                            '&:hover': {
                                                background: theme.palette.success.dark,
                                                color: theme.palette.success.light
                                            }
                                        }}
                                        color='inherit'
                                    >
                                        <IconCheck stroke={1.5} size='1.3rem' />
                                    </Avatar>
                                </ButtonBase>
                                <ButtonBase title='Cancel' sx={{ borderRadius: '50%' }}>
                                    <Avatar
                                        variant='rounded'
                                        sx={{
                                            ...theme.typography.commonAvatar,
                                            ...theme.typography.mediumAvatar,
                                            transition: 'all .2s ease-in-out',
                                            background: theme.palette.error.light,
                                            color: theme.palette.error.dark,
                                            ml: 1,
                                            '&:hover': {
                                                background: theme.palette.error.dark,
                                                color: theme.palette.error.light
                                            }
                                        }}
                                        color='inherit'
                                        onClick={() => setEditingFlowName(false)}
                                    >
                                        <IconX stroke={1.5} size='1.3rem' />
                                    </Avatar>
                                </ButtonBase>
                            </Stack>
                        )}
                    </Box>
                </Stack>
                {isHarnessCanvas && !queryLabVisible && (
                    <Stack
                        direction='row'
                        alignItems='center'
                        spacing={1}
                        sx={{ ml: 1.5, flex: '1 1 300px', minWidth: 260, maxWidth: 560 }}
                    >
                        <Button
                            disabled={saveQueueBusy}
                            onClick={() => (chatflow?.id ? onSettingsItemClick('queryLabSetup') : onSaveChatflowClick())}
                            data-testid='ql-setup-button'
                        >
                            {chatflow?.id ? 'Set up Query Lab' : 'Save harness'}
                        </Button>
                        <Typography
                            variant='caption'
                            sx={{ lineHeight: 1.3, whiteSpace: 'normal', color: 'text.primary' }}
                            data-testid='ql-missing-reason'
                        >
                            {!chatflow?.id
                                ? 'Query Lab is off. Save this harness first, then turn it on here.'
                                : queryLabSpecialistCount === 0
                                ? 'Query Lab is off. Turn it on, then add a specialist.'
                                : 'Query Lab is off. Turn it on to pick the tables this team can query.'}
                        </Typography>
                    </Stack>
                )}
                {isHarnessCanvas && queryLabVisible && (
                    <QueryLabModeSwitch
                        visible={Boolean(isHarnessCanvas && queryLabVisible)}
                        mode={studioMode}
                        onChange={onStudioModeChange}
                        disabled={saveQueueBusy}
                    />
                )}
                <Box
                    sx={{
                        display: 'flex',
                        alignItems: 'center',
                        flexBasis: { xs: '100%', md: 'auto' },
                        justifyContent: 'flex-end'
                    }}
                >
                    {chatflow?.id && isAgentflowV2 && isScheduleFlow && scheduleStatusLoaded && (
                        <Tooltip
                            title={
                                scheduleEnabled
                                    ? 'Schedule active — click to disable'
                                    : scheduleCanEnable
                                    ? 'Schedule inactive — click to enable'
                                    : scheduleCanEnableReason || 'Fix the schedule configuration to enable'
                            }
                        >
                            <Box
                                sx={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    verticalAlign: 'middle',
                                    mr: 2,
                                    gap: 0.5
                                }}
                            >
                                {!scheduleCanEnable && !scheduleEnabled ? (
                                    <>
                                        <IconAlertTriangleFilled size={16} color={theme.palette.warning.main} style={{ marginRight: 4 }} />
                                        <LockedScheduleSwitch checked={false} disabled isDark={isDark} />
                                    </>
                                ) : (
                                    <ScheduleSwitch
                                        checked={scheduleEnabled}
                                        onChange={(e) => handleToggleSchedule(e.target.checked)}
                                        isDark={isDark}
                                    />
                                )}
                            </Box>
                        </Tooltip>
                    )}
                    {chatflow?.id && versioningEnabled && (
                        <ButtonBase title='Version history' sx={{ borderRadius: '50%', mr: 2 }}>
                            <Avatar
                                variant='rounded'
                                sx={{
                                    ...theme.typography.commonAvatar,
                                    ...theme.typography.mediumAvatar,
                                    transition: 'all .2s ease-in-out',
                                    background: theme.palette.canvasHeader.deployLight,
                                    color: theme.palette.canvasHeader.deployDark,
                                    '&:hover': {
                                        background: theme.palette.canvasHeader.deployDark,
                                        color: theme.palette.canvasHeader.deployLight
                                    }
                                }}
                                color='inherit'
                                aria-label='Version history'
                                onClick={() => setHistoryOpen(true)}
                            >
                                <IconHistory stroke={1.5} size='1.3rem' />
                            </Avatar>
                        </ButtonBase>
                    )}
                    {chatflow?.id && !isEtlCanvas && (
                        <ButtonBase title='API Endpoint' sx={{ borderRadius: '50%', mr: 2 }}>
                            <Avatar
                                variant='rounded'
                                sx={{
                                    ...theme.typography.commonAvatar,
                                    ...theme.typography.mediumAvatar,
                                    transition: 'all .2s ease-in-out',
                                    background: theme.palette.canvasHeader.deployLight,
                                    color: theme.palette.canvasHeader.deployDark,
                                    '&:hover': {
                                        background: theme.palette.canvasHeader.deployDark,
                                        color: theme.palette.canvasHeader.deployLight
                                    }
                                }}
                                color='inherit'
                                onClick={onAPIDialogClick}
                            >
                                <IconCode stroke={1.5} size='1.3rem' />
                            </Avatar>
                        </ButtonBase>
                    )}
                    {showDraftChrome(draftStatus) && (
                        <Available permission={draftPermission}>
                            <Button
                                variant='contained'
                                size='small'
                                data-testid='publish-button'
                                title={saveQueueBusy ? 'Save your changes first' : 'Publish'}
                                disabled={!draftStatus?.draft || saveQueueBusy}
                                onClick={() => setPublishOpen(true)}
                                sx={{ mr: 2, borderRadius: 2, textTransform: 'none', whiteSpace: 'nowrap' }}
                            >
                                Publish
                            </Button>
                        </Available>
                    )}
                    {showDraftChrome(draftStatus) && draftStatus?.mode !== 'draft' && draftStatus?.draft && (
                        <Available permission={draftPermission}>
                            <Button
                                color='inherit'
                                size='small'
                                onClick={discardDraft}
                                sx={{ mr: 2, textTransform: 'none', whiteSpace: 'nowrap' }}
                            >
                                Discard draft
                            </Button>
                        </Available>
                    )}
                    {canEditJson && (
                        <Available permission={saveButtonPermission}>
                            <ButtonBase
                                ref={editJsonButtonRef}
                                title='Edit JSON'
                                aria-label='Edit JSON'
                                data-testid='edit-canvas-json-button'
                                sx={{ borderRadius: '50%', mr: 2 }}
                                onClick={openEditJson}
                            >
                                <Avatar
                                    variant='rounded'
                                    sx={{
                                        ...theme.typography.commonAvatar,
                                        ...theme.typography.mediumAvatar,
                                        transition: 'all .2s ease-in-out',
                                        background: theme.palette.canvasHeader.saveLight,
                                        color: theme.palette.canvasHeader.saveDark,
                                        '&:hover': {
                                            background: theme.palette.canvasHeader.saveDark,
                                            color: theme.palette.canvasHeader.saveLight
                                        }
                                    }}
                                    color='inherit'
                                >
                                    <IconJson stroke={1.5} size='1.3rem' />
                                </Avatar>
                            </ButtonBase>
                        </Available>
                    )}
                    <Available permission={saveButtonPermission}>
                        <ButtonBase title={`Save ${title}`} sx={{ borderRadius: '50%', mr: 2 }}>
                            <Avatar
                                variant='rounded'
                                sx={{
                                    ...theme.typography.commonAvatar,
                                    ...theme.typography.mediumAvatar,
                                    transition: 'all .2s ease-in-out',
                                    background: theme.palette.canvasHeader.saveLight,
                                    color: theme.palette.canvasHeader.saveDark,
                                    '&:hover': {
                                        background: theme.palette.canvasHeader.saveDark,
                                        color: theme.palette.canvasHeader.saveLight
                                    }
                                }}
                                color='inherit'
                                onClick={onSaveChatflowClick}
                            >
                                <IconDeviceFloppy stroke={1.5} size='1.3rem' />
                            </Avatar>
                        </ButtonBase>
                    </Available>
                    <CanvasWorkspaceMenu team={isHarnessCanvas ? chatflow : undefined} />
                    <ButtonBase ref={settingsRef} title='Settings' sx={{ borderRadius: '50%' }}>
                        <Avatar
                            variant='rounded'
                            sx={{
                                ...theme.typography.commonAvatar,
                                ...theme.typography.mediumAvatar,
                                transition: 'all .2s ease-in-out',
                                background: theme.palette.canvasHeader.settingsLight,
                                color: theme.palette.canvasHeader.settingsDark,
                                '&:hover': {
                                    background: theme.palette.canvasHeader.settingsDark,
                                    color: theme.palette.canvasHeader.settingsLight
                                }
                            }}
                            onClick={() => setSettingsOpen(!isSettingsOpen)}
                        >
                            <IconSettings stroke={1.5} size='1.3rem' />
                        </Avatar>
                    </ButtonBase>
                </Box>
            </Stack>
            {draftStatus?.draft?.stale && (
                <Alert
                    severity='warning'
                    data-testid='stale-draft-banner'
                    sx={{
                        position: 'fixed',
                        top: `calc(${stacked ? 120 : 72}px + var(--studio-header-height, 0px))`,
                        left: 'var(--studio-left-inset, 0px)',
                        right: 0,
                        zIndex: theme.zIndex.appBar,
                        borderRadius: 0
                    }}
                    action={
                        <Available permission={draftPermission}>
                            <Stack direction='row' spacing={1}>
                                <Button
                                    color='inherit'
                                    size='small'
                                    title={saveQueueBusy ? 'Save your changes first' : 'Review'}
                                    disabled={saveQueueBusy}
                                    onClick={() => setPublishOpen(true)}
                                >
                                    Review
                                </Button>
                                <Button color='inherit' size='small' onClick={discardDraft}>
                                    Discard draft
                                </Button>
                            </Stack>
                        </Available>
                    }
                >
                    {STALE_DRAFT_WARNING}
                </Alert>
            )}
            <Settings
                chatflow={chatflow}
                isSettingsOpen={isSettingsOpen}
                anchorEl={settingsRef.current}
                onClose={() => setSettingsOpen(false)}
                onSettingsItemClick={onSettingsItemClick}
                onUploadFile={onUploadFile}
                isAgentCanvas={isAgentCanvas}
                isHarnessCanvas={isHarnessCanvas}
                allowLangflowImport={!isAgentCanvas && !isHarnessCanvas && !isEtlCanvas}
                onOpenFlowiseMigration={() => {
                    setSettingsOpen(false)
                    setMigrationOpen(true)
                }}
            />
            <ImportVerifyDialog
                open={importVerifyOpen}
                chatflow={chatflow}
                flowType={importFlowType({ isEtlCanvas, isHarnessCanvas, isAgentflowV2, isAgentCanvas })}
                expectedDraftHash={() => {
                    const recorded = typeof draftExpected === 'function' ? draftExpected() : {}
                    if (recorded && Object.prototype.hasOwnProperty.call(recorded, 'expectedDraftHash')) return recorded
                    if (draftStatus?.draft?.hash) return { expectedDraftHash: draftStatus.draft.hash }
                    if (draftStatus?.mode && !draftStatus.draft) return { expectedDraftHash: null }
                    return {}
                }}
                onClose={() => setImportVerifyOpen(false)}
                onImported={(flowText) => onApplyCanvas(flowText)}
                onDraftStatus={onDraftStatus}
                onDraftUnavailable={onDraftUnavailable}
                draftStatus={draftStatus}
                onFlowCreated={onFlowCreated}
                canvasDirty={Boolean(canvas.isDirty)}
                onPublished={(data) => {
                    setImportVerifyOpen(false)
                    if (data?.status) onDraftStatus(data.status)
                    const next = canvasAfterPublish(chatflow, data, data?.status?.draft?.flowData || draftStatus?.draft?.flowData)
                    if (data?.chatflow || next.chatflow?.flowData) onChatflowUpdated(next.chatflow)
                    if (next.apply) onApplyCanvas(next.apply)
                }}
            />
            <FlowiseMigrationWizard
                open={migrationOpen}
                specs={canvas.componentNodes}
                updateNodeData={updateOutdatedNodeData}
                showHide={{ params: showHideInputParams, anchors: showHideInputAnchors }}
                catalogPending={!nodeSpecsReady && (catalogLoading || !catalogError)}
                catalogFailed={!nodeSpecsReady && !catalogLoading && Boolean(catalogError)}
                onRetryCatalog={onRetryCatalog}
                onClose={() => setMigrationOpen(false)}
                onOpen={({ canvas, name, route }) => {
                    setMigrationOpen(false)
                    const here = isEtlCanvas
                        ? '/etlcanvas'
                        : isHarnessCanvas
                        ? '/harnesscanvas'
                        : isAgentflowV2
                        ? '/v2/agentcanvas'
                        : isAgentCanvas
                        ? '/agentcanvas'
                        : '/canvas'
                    if (route === here && onApplyMigration) {
                        onApplyMigration({ canvas, name })
                        return
                    }
                    localStorage.setItem('duplicatedFlowData', JSON.stringify({ cuttlelyMigration: true, name, flow: canvas }))
                    navigate(route || '/canvas')
                }}
            />
            <SaveChatflowDialog
                show={flowDialogOpen}
                dialogProps={{
                    title: `Save New ${title}`,
                    placeholder: saveFlowPlaceholder({ isHarnessCanvas }),
                    defaultName: chatflow?.id ? '' : chatflow?.name || '',
                    confirmButtonName: 'Save',
                    cancelButtonName: 'Cancel',
                    nameError: isHarnessCanvas ? reservedHarnessNameMessage : undefined,
                    nameNote: isHarnessCanvas ? harnessSaveNameNote : undefined
                }}
                onCancel={() => setFlowDialogOpen(false)}
                onConfirm={onConfirmSaveName}
            />
            {versioningEnabled && (
                <VersionHistoryDrawer
                    open={historyOpen}
                    chatflow={chatflow}
                    isDirty={Boolean(canvas.isDirty)}
                    draftMode={showDraftChrome(draftStatus)}
                    onClose={() => setHistoryOpen(false)}
                    onRolledBack={onRolledBack}
                />
            )}
            {apiDialogOpen && <APICodeDialog show={apiDialogOpen} dialogProps={apiDialogProps} onCancel={() => setAPIDialogOpen(false)} />}
            <ViewMessagesDialog
                show={viewMessagesDialogOpen}
                dialogProps={viewMessagesDialogProps}
                onCancel={() => setViewMessagesDialogOpen(false)}
            />
            <ViewLeadsDialog show={viewLeadsDialogOpen} dialogProps={viewLeadsDialogProps} onCancel={() => setViewLeadsDialogOpen(false)} />
            {exportAsTemplateDialogOpen && (
                <ExportAsTemplateDialog
                    show={exportAsTemplateDialogOpen}
                    dialogProps={exportAsTemplateDialogProps}
                    onCancel={() => setExportAsTemplateDialogOpen(false)}
                />
            )}
            <UpsertHistoryDialog
                show={upsertHistoryDialogOpen}
                dialogProps={upsertHistoryDialogProps}
                onCancel={() => setUpsertHistoryDialogOpen(false)}
            />
            <PublishDialog
                open={publishOpen}
                chatflow={chatflow}
                draftStatus={draftStatus}
                isDirty={Boolean(canvas.isDirty)}
                saveQueueBusy={saveQueueBusy}
                onClose={() => setPublishOpen(false)}
                onDraftStatus={onDraftStatus}
                onChatflowUpdated={onChatflowUpdated}
                onApplyCanvas={onApplyCanvas}
                draftExpected={draftExpected}
                onDraftConflict={onDraftConflict}
            />
            <ChatflowConfigurationDialog
                key='chatflowConfiguration'
                show={chatflowConfigurationDialogOpen}
                dialogProps={{ ...chatflowConfigurationDialogProps, queryLabPendingEdits }}
                onCancel={() => setChatflowConfigurationDialogOpen(false)}
                isAgentCanvas={isAgentCanvas}
            />
            {isHarnessCanvas && chatflow?.id ? (
                <HarnessScheduleDialog open={harnessScheduleOpen} name={chatflow.name} onClose={() => setHarnessScheduleOpen(false)} />
            ) : null}
            {canEditJson && (
                <EditCanvasJsonDialog
                    open={editJsonOpen}
                    kind={canvasKind}
                    initialText={editJsonText}
                    canvasRevision={editJsonRevision}
                    currentRevision={canvasRevision}
                    currentCanvasText={editJsonOpen ? readEditableCanvasJson() : editJsonText}
                    isDarkMode={isDark}
                    onApply={(flow, meta) => onApplyEditedCanvas(flow, meta)}
                    onClose={closeEditJson}
                    onReopen={() => {
                        const next = readEditableCanvasJson()
                        setEditJsonText(next)
                        setEditJsonRevision(canvasRevisionRef.current)
                    }}
                    onDirtyChange={onEditJsonDirtyChange}
                />
            )}
        </>
    )
}

CanvasHeader.propTypes = {
    chatflow: PropTypes.object,
    handleSaveFlow: PropTypes.func,
    handleSaveFlowName: PropTypes.func,
    handleDeleteFlow: PropTypes.func,
    handleLoadFlow: PropTypes.func,
    onApplyMigration: PropTypes.func,
    isAgentCanvas: PropTypes.bool,
    isHarnessCanvas: PropTypes.bool,
    studioMode: PropTypes.oneOf(['canvas', 'queryLab']),
    onStudioModeChange: PropTypes.func,
    queryLabVisible: PropTypes.bool,
    queryLabPendingEdits: PropTypes.bool,
    queryLabSpecialistCount: PropTypes.number,
    isEtlCanvas: PropTypes.bool,
    isAgentflowV2: PropTypes.bool,
    draftStatus: PropTypes.object,
    onDraftStatus: PropTypes.func,
    onDraftUnavailable: PropTypes.func,
    onChatflowUpdated: PropTypes.func,
    onApplyCanvas: PropTypes.func,
    getEditableCanvasJson: PropTypes.func,
    onApplyEditedCanvas: PropTypes.func,
    onBeforeEditJson: PropTypes.func,
    canvasRevision: PropTypes.number,
    onEditJsonDirtyChange: PropTypes.func,
    onFlowCreated: PropTypes.func,
    onDirty: PropTypes.func,
    draftExpected: PropTypes.func,
    onDraftConflict: PropTypes.func,
    saveQueueBusy: PropTypes.bool,
    catalogLoading: PropTypes.bool,
    catalogError: PropTypes.any,
    onRetryCatalog: PropTypes.func,
    onOpenPin: PropTypes.func
}

export default CanvasHeader
