import PropTypes from 'prop-types'
import { useEffect, useMemo, useState } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { Alert, Autocomplete, Box, Button, Chip, CircularProgress, MenuItem, Stack, Switch, TextField, Typography } from '@mui/material'
import queryLabApi from '@/api/queryLab'
import nodesApi from '@/api/nodes'
import CredentialInputHandler from '@/views/canvas/CredentialInputHandler'
import { SET_CHATFLOW } from '@/store/actions'
import { credentialNamesOf } from '@/utils/yourKey'
import { queryLabSettings } from '@/utils/queryLab'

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
    const [providerName, setProviderName] = useState(saved?.llm?.provider || '')
    const [model, setModel] = useState(saved?.llm?.model || '')
    const [credentialId, setCredentialId] = useState(saved?.llm?.credentialId || '')
    const [temperature, setTemperature] = useState(saved?.llm?.temperature ?? 0)
    const [providers, setProviders] = useState()
    const [modelOptions, setModelOptions] = useState([])
    const [message, setMessage] = useState(null)
    const [busy, setBusy] = useState('')
    const dispatch = useDispatch()

    useEffect(() => {
        setEnabled(saved?.enabled === true)
        setProviderName(saved?.llm?.provider || '')
        setModel(saved?.llm?.model || '')
        setCredentialId(saved?.llm?.credentialId || '')
        setTemperature(saved?.llm?.temperature ?? 0)
    }, [saved])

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
        flow?.id &&
            provider &&
            llm.model &&
            llm.credentialId &&
            Number.isFinite(llm.temperature) &&
            llm.temperature >= 0 &&
            llm.temperature <= 2 &&
            temperatureValid
    )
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

    const saveAction = async (action, { optimistic = false } = {}) => {
        if (!flow?.id || busy) return
        const before = flow
        if (optimistic && saved) updateStoredFlow({ ...saved, enabled: false }, flow.updatedDate)
        setBusy(action)
        setMessage(null)
        try {
            const body = action === 'set' ? { action, enabled: true, llm, ...token } : { action, ...token }
            const response = await queryLabApi.saveConfig(flow.id, body)
            updateStoredFlow(response.data.settings, response.data.chatflowUpdatedDate)
            setMessage({
                severity: 'success',
                text:
                    action === 'clear'
                        ? 'Saved model settings cleared.'
                        : action === 'disable'
                        ? 'Query Lab is off.'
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

    const testModel = async () => {
        if (!valid || busy) return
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
                <Chip label='Beta' size='small' color='primary' variant='outlined' />
            </Stack>
            <Stack direction='row' gap={1.5} alignItems='center'>
                <Switch
                    disabled={Boolean(pending || busy)}
                    checked={enabled}
                    onChange={toggle}
                    inputProps={{ 'aria-label': 'Enable Query Lab Beta' }}
                />
                <Box>
                    <Typography variant='subtitle2'>Enable Query Lab (Beta)</Typography>
                    <Typography variant='body2' color='text.secondary'>
                        Choose relations for each specialist with live schema inspection and optional model-assisted suggestions.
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
                    {!providers ? (
                        <CircularProgress size={20} />
                    ) : providers.length === 0 ? (
                        <Alert severity='info'>Add a compatible chat model credential, then return here.</Alert>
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
                        <Button variant='outlined' disabled={!valid || Boolean(busy)} onClick={testModel}>
                            {busy === 'test' ? 'Testing…' : 'Test model'}
                        </Button>
                        <Button variant='contained' disabled={!valid || Boolean(busy)} onClick={() => saveAction('set')}>
                            {busy === 'set' ? 'Saving…' : 'Save and enable'}
                        </Button>
                    </Box>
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
                    Clear saved model settings
                </Button>
            )}
        </Stack>
    )
}

QueryLabSettings.propTypes = { dialogProps: PropTypes.object }
