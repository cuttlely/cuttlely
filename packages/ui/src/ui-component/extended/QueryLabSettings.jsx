import PropTypes from 'prop-types'
import { useEffect, useMemo, useState } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { Alert, Autocomplete, Box, Button, CircularProgress, MenuItem, TextField, Stack, Switch, Typography } from '@mui/material'
import queryLabApi from '@/api/queryLab'
import nodesApi from '@/api/nodes'
import CredentialInputHandler from '@/views/canvas/CredentialInputHandler'
import { credentialNamesOf } from '@/utils/yourKey'

import { SET_CHATFLOW } from '@/store/actions'

import { queryLabSettings } from '@/utils/queryLab'
import { QUERY_LAB_LIST_PATH, QUERY_LAB_UNSAVED } from '@/views/canvas/queryLab/copy'

const safeConfig = (value) => {
    try {
        return value ? JSON.parse(value) : {}
    } catch {
        return {}
    }
}

export default function QueryLabSettings({ dialogProps }) {
    const selectedFlow = useSelector((state) => state.canvas.chatflow)
    const flow = selectedFlow || dialogProps?.chatflow
    const saved = useMemo(() => queryLabSettings(flow?.chatbotConfig), [flow?.chatbotConfig])
    const [enabled, setEnabled] = useState(saved?.enabled === true)
    const [message, setMessage] = useState(null)
    const [busy, setBusy] = useState('')
    const dispatch = useDispatch()

    useEffect(() => {
        setEnabled(saved?.enabled === true)
    }, [saved])

    const [available, setAvailable] = useState(false)
    const [custom, setCustom] = useState(false)
    useEffect(() => {
        if (!enabled || !flow?.id) return
        let active = true
        setAvailable(false)
        queryLabApi
            .workspaceModelStatus()
            .then(({ data }) => {
                if (active) setAvailable(data.configured === true)
            })
            .catch(() => {})
        return () => {
            active = false
        }
    }, [enabled, flow?.id])
    const token = {
        expectedConfigRevision: saved?.revision || null,
        expectedChatflowUpdatedDate: flow?.updatedDate ? new Date(flow.updatedDate).toISOString() : ''
    }

    const updateStoredFlow = (settings, chatflowUpdatedDate) => {
        const config = safeConfig(flow?.chatbotConfig)
        if (settings) config.queryLab = settings
        else delete config.queryLab
        const next = { ...flow, chatbotConfig: JSON.stringify(config), updatedDate: chatflowUpdatedDate || flow?.updatedDate }
        dispatch({ type: SET_CHATFLOW, chatflow: next })
        return next
    }

    const saveAction = async (action, { optimistic = false, llm } = {}) => {
        if (!flow?.id || busy) return
        const before = flow
        if (optimistic && saved) updateStoredFlow({ ...saved, enabled: false }, flow.updatedDate)
        setBusy(action)
        setMessage(null)
        try {
            const body =
                action === 'workspace'
                    ? { action: 'set', enabled: true, workspaceModel: true, ...token }
                    : action === 'catalog'
                    ? { action: 'set', enabled: true, catalogOnly: true, ...token }
                    : action === 'set'
                    ? { action, enabled: true, llm, ...token }
                    : { action, ...token }
            const response = await queryLabApi.saveConfig(flow.id, body)
            updateStoredFlow(response.data.settings, response.data.chatflowUpdatedDate)
            setMessage({
                severity: 'success',
                text:
                    action === 'clear'
                        ? 'Saved model settings cleared.'
                        : action === 'disable'
                        ? 'Query Lab is off.'
                        : action === 'catalog'
                        ? 'Ready. Close settings and open Query Lab beside Canvas to choose your data.'
                        : 'Query Lab settings saved.'
            })
        } catch (error) {
            if (optimistic) dispatch({ type: SET_CHATFLOW, chatflow: before })
            setMessage({
                severity: 'error',
                text: error?.response?.data?.message || error?.message || 'Query Lab settings could not be saved.'
            })
        } finally {
            setBusy('')
        }
    }

    const testModel = async (llm) => {
        if (busy) return
        setBusy('test')
        setMessage(null)
        try {
            await queryLabApi.testConfig(flow.id, { llm, ...token })
            setMessage({ severity: 'success', text: 'Model test passed.' })
        } catch (error) {
            setMessage({ severity: 'error', text: error?.response?.data?.message || error?.message || 'Model test failed.' })
        } finally {
            setBusy('')
        }
    }

    const pending = saved?.enabled === true && dialogProps?.queryLabPendingEdits
    const toggle = (event) => {
        const next = event.target.checked
        if (busy || (pending && !next)) return
        setEnabled(next)
        setMessage(null)
        if (!next && saved?.enabled === true) void saveAction('disable', { optimistic: true })
    }

    return (
        <Stack gap={2} sx={{ maxWidth: 680 }}>
            <Stack direction='row' gap={1} alignItems='center'>
                <Typography variant='h4'>Query Lab</Typography>
            </Stack>
            <Stack direction='row' gap={1.5} alignItems='center'>
                <Switch
                    disabled={Boolean(pending || busy)}
                    checked={enabled}
                    onChange={toggle}
                    inputProps={{ 'aria-label': 'Enable Query Lab' }}
                />
                <Box>
                    <Typography variant='subtitle2'>Enable Query Lab</Typography>
                    <Typography variant='body2' color='text.secondary'>
                        Choose relations for each specialist with live schema inspection and optional model-assisted suggestions.
                    </Typography>
                    <Typography variant='body2' color='text.secondary' data-testid='ql-settings-path'>
                        {flow?.id ? QUERY_LAB_LIST_PATH : QUERY_LAB_UNSAVED}
                    </Typography>
                </Box>
            </Stack>
            {message && <Alert severity={message.severity}>{message.text}</Alert>}
            {pending && (
                <Alert severity='info'>
                    Query Lab has unsaved changes. Return to Query Lab and save or discard your edits before disabling it or clearing its
                    settings.
                </Alert>
            )}
            {enabled && (
                <>
                    {available ? (
                        <Box sx={{ border: 1, borderColor: 'primary.main', borderRadius: 2, p: 2 }}>
                            <Typography variant='subtitle1'>Workspace assistant</Typography>
                            <Typography variant='body2' sx={{ mb: 1 }}>
                                Use the model selected in Server Settings. Suggestions send your question and selected catalog metadata to
                                that provider. Review changes before applying them.
                            </Typography>
                            <Button
                                variant='contained'
                                disabled={!flow?.id || Boolean(busy || pending || (saved?.enabled && saved?.workspaceModel))}
                                onClick={() => saveAction('workspace')}
                            >
                                {saved?.enabled && saved?.workspaceModel
                                    ? 'Using workspace assistant'
                                    : saved?.llm
                                    ? 'Replace harness model with workspace default'
                                    : 'Use workspace assistant'}
                            </Button>
                        </Box>
                    ) : (
                        <Typography variant='body2'>
                            Your owner can set the workspace assistant in Server Settings → Query Lab. You can start without AI.
                        </Typography>
                    )}
                    {!saved?.llm && (
                        <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 2, p: 2 }}>
                            <Typography variant='subtitle1'>Start with your database</Typography>
                            <Typography variant='body2' sx={{ mb: 1 }}>
                                Browse columns and choose tables without a model. Catalog browsing reads metadata only. Add an assistant
                                later for suggestions.
                            </Typography>
                            <Button
                                variant={available ? 'outlined' : 'contained'}
                                disabled={!flow?.id || !!busy || pending || (saved?.enabled && saved?.catalogOnly)}
                                onClick={() => saveAction('catalog')}
                            >
                                {saved?.enabled && saved?.catalogOnly ? 'Catalog enabled' : 'Enable without AI'}
                            </Button>
                        </Box>
                    )}
                    {saved?.llm ? (
                        <Typography variant='subtitle1'>Harness model override</Typography>
                    ) : (
                        <Button onClick={() => setCustom(!custom)} aria-expanded={custom}>
                            {custom ? 'Hide advanced setup' : 'Advanced · Use a different model for this harness'}
                        </Button>
                    )}
                    {(custom || saved?.llm || !flow?.id) && (
                        <QueryLabModelFields
                            key={saved?.revision || 0}
                            saved={saved}
                            ready={!!flow?.id && !pending}
                            busy={busy}
                            onTest={testModel}
                            onSave={(llm) => saveAction('set', { llm })}
                            saveLabel='Save and enable'
                        />
                    )}
                </>
            )}
            {!enabled && saved?.llm && <Alert severity='info'>Saved model settings retained. Relation scopes remain enforced.</Alert>}
            {saved && (
                <Button
                    color='error'
                    variant='text'
                    disabled={Boolean(busy || pending)}
                    onClick={() => saveAction('clear')}
                    sx={{ alignSelf: 'flex-start' }}
                >
                    {saved?.catalogOnly || saved?.workspaceModel ? 'Remove Query Lab settings' : 'Clear saved model settings'}
                </Button>
            )}
        </Stack>
    )
}

QueryLabSettings.propTypes = { dialogProps: PropTypes.object }

const SUPPORTED_QUERY_LAB_PROVIDERS = new Set([
    'chatOpenAI',
    'azureChatOpenAI',
    'chatOpenAICustom',
    'chatXAI',
    'chatDeepseek',
    'groqChat',
    'chatAnthropic',
    'chatGoogleGenerativeAI'
])

const FIXED_TEMPERATURE_PATTERNS = [
    /^(o1|o3|o4|gpt-5|gpt-6)/i,
    /opus-4-[7-9](?:\b|-)/i,
    /(?:opus|sonnet|haiku)-(?:[5-9]|[1-9]\d)(?!\d)/i,
    /(?:fable|mythos)-\d/i
]
const isFixedTemperatureModel = (value) => FIXED_TEMPERATURE_PATTERNS.some((pattern) => pattern.test(String(value || '').trim()))

const modelField = (provider) =>
    (Array.isArray(provider?.inputs) ? provider.inputs : provider?.inputParams || []).find((input) => input?.name === 'modelName')

export function QueryLabModelFields({ saved, ready, busy, onTest, onSave, saveLabel }) {
    const [providerName, setProviderName] = useState(saved?.llm?.provider || '')
    const [model, setModel] = useState(saved?.llm?.model || '')
    const [credentialId, setCredentialId] = useState(saved?.llm?.credentialId || '')
    const [temperature, setTemperature] = useState(saved?.llm?.temperature ?? 0)
    const [providers, setProviders] = useState()
    const [modelOptions, setModelOptions] = useState([])
    useEffect(() => {
        let current = true
        nodesApi
            .getNodesByCategory('Chat Models')
            .then(({ data }) => {
                if (!current) return
                setProviders(
                    (Array.isArray(data) ? data : []).filter(
                        (item) =>
                            SUPPORTED_QUERY_LAB_PROVIDERS.has(item?.name) &&
                            modelField(item) &&
                            credentialNamesOf(item).length &&
                            !/deprecat/i.test(String(item?.badge || ''))
                    )
                )
            })
            .catch(() => current && setProviders([]))
        return () => {
            current = false
        }
    }, [])

    const provider = providers?.find((item) => item.name === providerName)
    const input = modelField(provider)
    useEffect(() => {
        let current = true
        setModelOptions((input?.options || []).map((item) => item?.name).filter(Boolean))
        if (provider?.name && input?.loadMethod && credentialId) {
            nodesApi
                .executeNodeLoadMethod(provider.name, {
                    name: provider.name,
                    loadMethod: input.loadMethod,
                    inputs: {},
                    credential: credentialId
                })
                .then(({ data }) => {
                    if (current && Array.isArray(data)) setModelOptions(data.map((item) => item?.name).filter(Boolean))
                })
                .catch(() => undefined)
        }
        return () => {
            current = false
        }
    }, [provider, input, credentialId])

    const llm = { provider: providerName, model: model.trim(), credentialId, temperature: Number(temperature) }
    const fixedTemperatureModel = isFixedTemperatureModel(llm.model)
    const temperatureValid = !fixedTemperatureModel || llm.temperature === 0
    const valid = Boolean(
        ready &&
            provider &&
            llm.model &&
            llm.credentialId &&
            Number.isFinite(llm.temperature) &&
            llm.temperature >= 0 &&
            llm.temperature <= 2 &&
            temperatureValid
    )
    return (
        <Stack spacing={2}>
            {!providers ? (
                <CircularProgress size={20} />
            ) : providers.length === 0 ? (
                <Alert severity='info'>Add a compatible chat model credential if you want suggestions.</Alert>
            ) : (
                <>
                    <TextField
                        select
                        size='small'
                        label='Chat model provider'
                        value={providerName}
                        disabled={Boolean(busy)}
                        onChange={(event) => {
                            const next = providers.find((item) => item.name === event.target.value)
                            setProviderName(next?.name || '')
                            setModel(modelField(next)?.default || '')
                            setCredentialId('')
                        }}
                    >
                        {providers.map((item) => (
                            <MenuItem key={item.name} value={item.name}>
                                {item.label || item.name}
                            </MenuItem>
                        ))}
                    </TextField>
                    {provider && (
                        <CredentialInputHandler
                            inputParam={{ type: 'credential', name: 'credential', credentialNames: credentialNamesOf(provider) }}
                            data={{ name: provider.name, credential: credentialId, inputs: {} }}
                            onSelect={setCredentialId}
                            disabled={Boolean(busy)}
                        />
                    )}
                    <Autocomplete
                        freeSolo
                        size='small'
                        options={modelOptions}
                        inputValue={model}
                        disabled={!provider || Boolean(busy)}
                        onInputChange={(_, value, reason) => reason !== 'reset' && setModel(value)}
                        onChange={(_, value) => setModel(value || '')}
                        renderInput={(params) => (
                            <TextField
                                {...params}
                                label='Model'
                                helperText='Choose a registered model or enter its exact provider model ID.'
                            />
                        )}
                    />
                    <TextField
                        label='Temperature'
                        type='number'
                        value={temperature}
                        onChange={(event) => setTemperature(event.target.value)}
                        size='small'
                        error={!temperatureValid}
                        helperText={
                            fixedTemperatureModel
                                ? 'This model uses a fixed temperature; set temperature to 0.'
                                : '0 to 2 (default 0 for deterministic suggestions).'
                        }
                        inputProps={{ min: 0, max: 2, step: 0.1 }}
                    />
                </>
            )}
            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                <Button variant='outlined' disabled={!valid || Boolean(busy)} onClick={() => onTest(llm)}>
                    {busy === 'test' ? 'Testing…' : 'Test model'}
                </Button>
                <Button variant='contained' disabled={!valid || Boolean(busy)} onClick={() => onSave(llm)}>
                    {busy === 'set' ? 'Saving…' : saveLabel}
                </Button>
            </Box>
        </Stack>
    )
}
QueryLabModelFields.propTypes = {
    saved: PropTypes.object,
    ready: PropTypes.bool.isRequired,
    busy: PropTypes.string,
    onTest: PropTypes.func.isRequired,
    onSave: PropTypes.func.isRequired,
    saveLabel: PropTypes.string.isRequired
}
