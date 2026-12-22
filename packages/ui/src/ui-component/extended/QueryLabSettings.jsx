import PropTypes from 'prop-types'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import {
    Alert,
    Box,
    Button,
    Chip,
    CircularProgress,
    Divider,
    FormControl,
    FormControlLabel,
    InputLabel,
    MenuItem,
    Select,
    Stack,
    Switch,
    TextField,
    Typography
} from '@mui/material'

import { SET_CHATFLOW } from '@/store/actions'
import { useAuth } from '@/hooks/useAuth'
import credentialsApi from '@/api/credentials'
import chatflowsApi from '@/api/chatflows'
import queryLabApi, { normalizeQueryLabError } from '@/api/queryLab'
import AddEditCredentialDialog from '@/views/credentials/AddEditCredentialDialog'
import {
    QUERY_LAB_BETA_LABEL,
    buildModelTestPayload,
    buildQueryLabConfigPayload,
    parseChatbotConfig,
    parseQueryLabSettings,
    structurallyCompleteLlm
} from '@/views/canvas/queryLab/model'

function extractSupportedProviders(componentNodes = []) {
    return (Array.isArray(componentNodes) ? componentNodes : [])
        .filter((node) => {
            if (!node || node.category !== 'Chat Models') return false
            const params = Array.isArray(node.inputParams) ? node.inputParams : []
            const hasModelName = params.some((p) => p?.name === 'modelName')
            const hasCredential = Boolean(node.credential?.credentialNames?.length)
            return hasModelName && hasCredential
        })
        .map((node) => {
            const params = Array.isArray(node.inputParams) ? node.inputParams : []
            const modelParam = params.find((p) => p?.name === 'modelName')
            const tempParam = params.find((p) => p?.name === 'temperature')
            return {
                name: node.name,
                label: node.label || node.name,
                credentialNames: node.credential?.credentialNames || [],
                defaultModel: typeof modelParam?.default === 'string' ? modelParam.default : '',
                temperatureSupported: Boolean(tempParam)
            }
        })
        .sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0))
}

const QueryLabSettings = ({ dialogProps }) => {
    const dispatch = useDispatch()
    const { hasPermission } = useAuth()
    const chatflowFromStore = useSelector((state) => state.canvas.chatflow)
    const componentNodes = useSelector((state) => state.canvas.componentNodes)
    const chatflow = chatflowFromStore?.id ? chatflowFromStore : dialogProps?.chatflow

    const canConfigure = hasPermission('chatflows:config')
    const canCreateCredential = hasPermission('credentials:create')

    const persistedSettings = useMemo(() => parseQueryLabSettings(chatflow?.chatbotConfig), [chatflow?.chatbotConfig])
    const providers = useMemo(() => extractSupportedProviders(componentNodes), [componentNodes])

    const [enabled, setEnabled] = useState(() => Boolean(persistedSettings?.enabled))
    const [provider, setProvider] = useState(() => persistedSettings?.llm?.provider || '')
    const [model, setModel] = useState(() => persistedSettings?.llm?.model || '')
    const [credentialId, setCredentialId] = useState(() => persistedSettings?.llm?.credentialId || '')
    const [temperature, setTemperature] = useState(() =>
        typeof persistedSettings?.llm?.temperature === 'number' ? String(persistedSettings.llm.temperature) : '0'
    )

    const [credentials, setCredentials] = useState([])
    const [credsLoading, setCredsLoading] = useState(false)
    const [saving, setSaving] = useState(false)
    const [testing, setTesting] = useState(false)
    const [testSuccess, setTestSuccess] = useState(false)
    const [saveSuccess, setSaveSuccess] = useState('')
    const [error, setError] = useState(null)
    const [conflictDetected, setConflictDetected] = useState(false)

    // Add credential dialog
    const [showCredDialog, setShowCredDialog] = useState(false)
    const [credDialogProps, setCredDialogProps] = useState({})

    useEffect(() => {
        setEnabled(Boolean(persistedSettings?.enabled))
        setProvider(persistedSettings?.llm?.provider || '')
        setModel(persistedSettings?.llm?.model || '')
        setCredentialId(persistedSettings?.llm?.credentialId || '')
        setTemperature(typeof persistedSettings?.llm?.temperature === 'number' ? String(persistedSettings.llm.temperature) : '0')
    }, [persistedSettings])

    const selectedProviderMeta = useMemo(() => providers.find((p) => p.name === provider) || null, [providers, provider])

    const loadCompatibleCredentials = useCallback(async () => {
        if (!canConfigure || !selectedProviderMeta?.credentialNames?.length) {
            setCredentials([])
            return
        }
        setCredsLoading(true)
        try {
            const query = selectedProviderMeta.credentialNames.join('&credentialName=')
            const res = await credentialsApi.getCredentialsByName(query)
            const list = Array.isArray(res?.data) ? res.data : []
            // Safe projection only: id, name, credentialName (never encryptedData or key characters)
            setCredentials(
                list.map((c) => ({
                    id: c.id,
                    name: c.name,
                    credentialName: c.credentialName
                }))
            )
        } catch {
            setCredentials([])
        } finally {
            setCredsLoading(false)
        }
    }, [canConfigure, selectedProviderMeta])

    useEffect(() => {
        loadCompatibleCredentials()
    }, [loadCompatibleCredentials])

    const parsedTemp = Number(temperature)
    const draftLlm = useMemo(
        () => ({
            provider: provider.trim(),
            model: model.trim(),
            credentialId: credentialId.trim(),
            temperature: Number.isFinite(parsedTemp) ? parsedTemp : NaN
        }),
        [provider, model, credentialId, parsedTemp]
    )
    const llmComplete = structurallyCompleteLlm(draftLlm)

    const applyUpdatedSettingsToStore = (resultData) => {
        if (!chatflow) return
        const currentCfg = parseChatbotConfig(chatflow.chatbotConfig)
        const nextCfg = { ...currentCfg }
        if (resultData?.settings) {
            nextCfg.queryLab = resultData.settings
        } else {
            delete nextCfg.queryLab
        }
        const nextChatflow = {
            ...chatflow,
            chatbotConfig: JSON.stringify(nextCfg),
            ...(resultData?.chatflowUpdatedDate ? { updatedDate: resultData.chatflowUpdatedDate } : {})
        }
        dispatch({ type: SET_CHATFLOW, chatflow: nextChatflow })
    }

    const handleToggleEnabled = async (event) => {
        const nextEnabled = event.target.checked
        setError(null)
        setSaveSuccess('')
        setTestSuccess(false)
        setConflictDetected(false)

        if (!nextEnabled && persistedSettings?.enabled && chatflow?.id) {
            // §3.3 Turning Off is an immediate settings write when a saved block exists.
            setEnabled(false)
            setSaving(true)
            try {
                const payload = buildQueryLabConfigPayload({
                    action: 'disable',
                    expectedConfigRevision: persistedSettings?.revision ?? null,
                    expectedChatflowUpdatedDate: chatflow.updatedDate || ''
                })
                const res = await queryLabApi.saveConfig(chatflow.id, payload)
                applyUpdatedSettingsToStore(res?.data)
                setSaveSuccess('Query Lab (Beta) disabled. Saved model settings and relation scopes are retained.')
            } catch (err) {
                // Restore persisted visibility on write failure
                setEnabled(true)
                const normalized = normalizeQueryLabError(err)
                setError(normalized)
                if (normalized.code === 'QL_CONFIG_CHANGED' || normalized.status === 409) setConflictDetected(true)
            } finally {
                setSaving(false)
            }
            return
        }

        setEnabled(nextEnabled)
    }

    const handleSave = async () => {
        if (!chatflow?.id) return
        setError(null)
        setSaveSuccess('')
        setConflictDetected(false)

        if (enabled && !llmComplete) {
            setError({
                code: 'QL_CONFIG_INCOMPLETE',
                message: 'Complete and save the model settings to enable Query Lab.'
            })
            return
        }

        setSaving(true)
        try {
            const payload = buildQueryLabConfigPayload({
                action: 'set',
                enabled,
                llm: llmComplete ? draftLlm : undefined,
                expectedConfigRevision: persistedSettings?.revision ?? null,
                expectedChatflowUpdatedDate: chatflow.updatedDate || ''
            })
            const res = await queryLabApi.saveConfig(chatflow.id, payload)
            applyUpdatedSettingsToStore(res?.data)
            setSaveSuccess(
                enabled
                    ? 'Query Lab (Beta) settings saved. The Query Lab tab is now available in Harness Studio.'
                    : 'Query Lab (Beta) settings saved.'
            )
        } catch (err) {
            const normalized = normalizeQueryLabError(err)
            setError(normalized)
            if (normalized.code === 'QL_CONFIG_CHANGED' || normalized.status === 409) setConflictDetected(true)
        } finally {
            setSaving(false)
        }
    }

    const handleTestModel = async () => {
        if (!chatflow?.id || !llmComplete) return
        setError(null)
        setTestSuccess(false)
        setTesting(true)
        try {
            const payload = buildModelTestPayload({
                llm: draftLlm,
                expectedConfigRevision: persistedSettings?.revision ?? null,
                expectedChatflowUpdatedDate: chatflow.updatedDate || ''
            })
            const res = await queryLabApi.testConfig(chatflow.id, payload)
            if (res?.data?.ok) setTestSuccess(true)
        } catch (err) {
            setError(normalizeQueryLabError(err))
        } finally {
            setTesting(false)
        }
    }

    const handleClearSettings = async () => {
        if (!chatflow?.id || !persistedSettings) return
        setError(null)
        setSaveSuccess('')
        setTestSuccess(false)
        setConflictDetected(false)
        setSaving(true)
        try {
            const payload = buildQueryLabConfigPayload({
                action: 'clear',
                expectedConfigRevision: persistedSettings?.revision ?? null,
                expectedChatflowUpdatedDate: chatflow.updatedDate || ''
            })
            const res = await queryLabApi.saveConfig(chatflow.id, payload)
            applyUpdatedSettingsToStore(res?.data)
            setEnabled(false)
            setProvider('')
            setModel('')
            setCredentialId('')
            setTemperature('0')
            setSaveSuccess('Saved model settings cleared. Existing specialist relation scopes and shared credentials were not modified.')
        } catch (err) {
            const normalized = normalizeQueryLabError(err)
            setError(normalized)
            if (normalized.code === 'QL_CONFIG_CHANGED' || normalized.status === 409) setConflictDetected(true)
        } finally {
            setSaving(false)
        }
    }

    const handleReloadSettings = async () => {
        if (!chatflow?.id) return
        setError(null)
        setConflictDetected(false)
        try {
            const res = await chatflowsApi.getSpecificChatflow(chatflow.id)
            if (res?.data) {
                // Reconcile chatbotConfig + updatedDate only; preserve local graph edits and dirty state (§6.2).
                dispatch({
                    type: SET_CHATFLOW,
                    chatflow: {
                        ...chatflow,
                        chatbotConfig: res.data.chatbotConfig,
                        updatedDate: res.data.updatedDate
                    }
                })
                setSaveSuccess('Reloaded the latest Query Lab settings. Your local Canvas edits were preserved.')
            }
        } catch (err) {
            setError(normalizeQueryLabError(err))
        }
    }

    const handleOpenCreateCredential = async () => {
        const credName = selectedProviderMeta?.credentialNames?.[0]
        if (!credName) return
        try {
            const res = await credentialsApi.getSpecificComponentCredential(credName)
            setCredDialogProps({
                type: 'ADD',
                cancelButtonName: 'Cancel',
                confirmButtonName: 'Add',
                credentialComponent: res?.data
            })
            setShowCredDialog(true)
        } catch (err) {
            setError(normalizeQueryLabError(err))
        }
    }

    const handleCredentialCreated = (newCredentialId) => {
        setShowCredDialog(false)
        setCredDialogProps({})
        if (newCredentialId) {
            setCredentialId(newCredentialId)
            loadCompatibleCredentials()
        }
    }

    if (!canConfigure) {
        return (
            <Box data-testid='query-lab-settings-no-permission'>
                <Stack direction='row' spacing={1} alignItems='center' sx={{ mb: 1 }}>
                    <Typography variant='subtitle1' sx={{ fontWeight: 700 }}>
                        Query Lab
                    </Typography>
                    <Chip label={QUERY_LAB_BETA_LABEL} size='small' variant='outlined' color='primary' />
                </Stack>
                <Alert severity='info' variant='outlined'>
                    You do not have permission to edit harness configuration or Query Lab model settings.
                </Alert>
            </Box>
        )
    }

    if (!chatflow?.id) {
        return (
            <Box data-testid='query-lab-settings-unsaved'>
                <Stack direction='row' spacing={1} alignItems='center' sx={{ mb: 1 }}>
                    <Typography variant='subtitle1' sx={{ fontWeight: 700 }}>
                        Query Lab
                    </Typography>
                    <Chip label={QUERY_LAB_BETA_LABEL} size='small' variant='outlined' color='primary' />
                </Stack>
                <Alert severity='info' variant='outlined'>
                    Save the harness first to configure Query Lab.
                </Alert>
            </Box>
        )
    }

    const hasRetainedConfigWhileOff = Boolean(!enabled && persistedSettings?.llm && structurallyCompleteLlm(persistedSettings.llm))

    return (
        <Box data-testid='query-lab-settings'>
            <Stack direction='row' spacing={1} alignItems='center' sx={{ mb: 0.75 }}>
                <Typography variant='subtitle1' sx={{ fontWeight: 700 }}>
                    Query Lab
                </Typography>
                <Chip label={QUERY_LAB_BETA_LABEL} size='small' variant='outlined' color='primary' data-testid='ql-settings-beta-chip' />
            </Stack>

            <Typography variant='body2' color='text.secondary' sx={{ mb: 2 }}>
                Choose relations for each specialist with live schema inspection and assisted suggestions. A saved model configuration is
                required.
            </Typography>

            <FormControlLabel
                control={
                    <Switch
                        checked={enabled}
                        disabled={saving}
                        onChange={handleToggleEnabled}
                        inputProps={{ 'aria-label': 'Enable Query Lab (Beta)', 'data-testid': 'ql-enable-toggle' }}
                    />
                }
                label='Enable Query Lab (Beta)'
            />

            {enabled && !llmComplete && (
                <Alert severity='info' variant='outlined' sx={{ mt: 1.5 }} data-testid='ql-incomplete-notice'>
                    Complete and save the model settings to enable Query Lab.
                </Alert>
            )}

            {hasRetainedConfigWhileOff && (
                <Alert
                    severity='info'
                    variant='outlined'
                    sx={{ mt: 1.5 }}
                    data-testid='ql-retained-settings-notice'
                    action={
                        <Button
                            size='small'
                            color='inherit'
                            disabled={saving}
                            onClick={() => setEnabled(true)}
                            data-testid='ql-reenable-btn'
                            sx={{ textTransform: 'none' }}
                        >
                            Re-enable
                        </Button>
                    }
                >
                    Saved model settings retained ({persistedSettings.llm.provider} / {persistedSettings.llm.model}).
                </Alert>
            )}

            {enabled && (
                <Stack spacing={2} sx={{ mt: 2 }}>
                    <FormControl size='small' fullWidth>
                        <InputLabel id='ql-provider-label'>Provider</InputLabel>
                        <Select
                            labelId='ql-provider-label'
                            label='Provider'
                            value={provider}
                            onChange={(e) => {
                                const nextProv = e.target.value
                                setProvider(nextProv)
                                setCredentialId('')
                                const meta = providers.find((p) => p.name === nextProv)
                                if (meta?.defaultModel && !model) setModel(meta.defaultModel)
                            }}
                            data-testid='ql-provider-select'
                        >
                            {providers.map((p) => (
                                <MenuItem key={p.name} value={p.name}>
                                    {p.label}
                                </MenuItem>
                            ))}
                            {provider && !providers.some((p) => p.name === provider) && <MenuItem value={provider}>{provider}</MenuItem>}
                        </Select>
                    </FormControl>

                    <TextField
                        size='small'
                        fullWidth
                        label='Model'
                        placeholder='e.g. gpt-4o-mini or claude-3-5-sonnet'
                        value={model}
                        onChange={(e) => setModel(e.target.value)}
                        inputProps={{ 'data-testid': 'ql-model-input' }}
                    />

                    <Stack direction='row' spacing={1} alignItems='center'>
                        <FormControl size='small' fullWidth>
                            <InputLabel id='ql-credential-label'>API key / credential</InputLabel>
                            <Select
                                labelId='ql-credential-label'
                                label='API key / credential'
                                value={credentialId}
                                disabled={!provider || credsLoading}
                                onChange={(e) => setCredentialId(e.target.value)}
                                data-testid='ql-credential-select'
                            >
                                {credentials.map((cred) => (
                                    <MenuItem key={cred.id} value={cred.id}>
                                        {cred.name} ({cred.credentialName})
                                    </MenuItem>
                                ))}
                                {credentialId && !credentials.some((c) => c.id === credentialId) && (
                                    <MenuItem value={credentialId}>Saved credential ({credentialId})</MenuItem>
                                )}
                            </Select>
                        </FormControl>
                        {canCreateCredential && selectedProviderMeta && (
                            <Button
                                size='small'
                                variant='outlined'
                                onClick={handleOpenCreateCredential}
                                data-testid='ql-create-credential-btn'
                                sx={{ textTransform: 'none', whiteSpace: 'nowrap', flexShrink: 0 }}
                            >
                                Create credential
                            </Button>
                        )}
                    </Stack>

                    <TextField
                        size='small'
                        type='number'
                        label='Temperature'
                        value={temperature}
                        onChange={(e) => setTemperature(e.target.value)}
                        inputProps={{ min: 0, max: 2, step: 0.1, 'data-testid': 'ql-temperature-input' }}
                        helperText='Finite value between 0 and 2 (default 0).'
                    />

                    <Stack direction='row' spacing={1} flexWrap='wrap' useFlexGap>
                        <Button
                            size='small'
                            variant='outlined'
                            disabled={!llmComplete || testing || saving}
                            onClick={handleTestModel}
                            data-testid='ql-test-model-btn'
                            sx={{ textTransform: 'none' }}
                        >
                            {testing ? (
                                <>
                                    <CircularProgress size={14} sx={{ mr: 0.75 }} /> Testing…
                                </>
                            ) : (
                                'Test model'
                            )}
                        </Button>
                        <Button
                            size='small'
                            variant='contained'
                            disabled={!llmComplete || saving}
                            onClick={handleSave}
                            data-testid='ql-save-settings-btn'
                            sx={{ textTransform: 'none' }}
                        >
                            {saving ? 'Saving…' : 'Save settings'}
                        </Button>
                    </Stack>
                </Stack>
            )}

            {testSuccess && (
                <Alert severity='success' variant='outlined' sx={{ mt: 1.5 }} data-testid='ql-test-success'>
                    Model connection test succeeded.
                </Alert>
            )}

            {saveSuccess && (
                <Alert severity='success' variant='outlined' sx={{ mt: 1.5 }} data-testid='ql-save-success'>
                    {saveSuccess}
                </Alert>
            )}

            {error && (
                <Alert
                    severity='error'
                    variant='outlined'
                    sx={{ mt: 1.5 }}
                    data-testid='ql-settings-error'
                    action={
                        conflictDetected ? (
                            <Button
                                size='small'
                                color='inherit'
                                onClick={handleReloadSettings}
                                data-testid='ql-reload-settings-btn'
                                sx={{ textTransform: 'none' }}
                            >
                                Reload settings
                            </Button>
                        ) : undefined
                    }
                >
                    <strong>{error.code}:</strong> {error.message}
                </Alert>
            )}

            {persistedSettings && (
                <>
                    <Divider sx={{ my: 2 }} />
                    <Box>
                        <Button
                            size='small'
                            variant='text'
                            color='warning'
                            disabled={saving}
                            onClick={handleClearSettings}
                            data-testid='ql-clear-settings-btn'
                            sx={{ textTransform: 'none' }}
                        >
                            Clear saved model settings
                        </Button>
                        <Typography variant='caption' color='text.secondary' sx={{ display: 'block', mt: 0.25 }}>
                            Removes the Query Lab model configuration from this harness. Saved relation scopes and shared credentials remain
                            intact.
                        </Typography>
                    </Box>
                </>
            )}

            {showCredDialog && (
                <AddEditCredentialDialog
                    show={showCredDialog}
                    dialogProps={credDialogProps}
                    onCancel={() => setShowCredDialog(false)}
                    onConfirm={handleCredentialCreated}
                />
            )}
        </Box>
    )
}

QueryLabSettings.propTypes = {
    dialogProps: PropTypes.object
}

export default QueryLabSettings
