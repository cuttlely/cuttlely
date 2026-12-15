import { useEffect, useState } from 'react'
import { Alert, Autocomplete, Box, Button, Chip, CircularProgress, MenuItem, Stack, TextField, Typography } from '@mui/material'
import { IconSparkles } from '@tabler/icons-react'
import settingsApi from '@/api/serverSettings'
import { keysFor, modelsForKeys, onlyFit } from '@/utils/yourKey'

const empty = { nodeName: '', credential: '', modelName: '' }
const field = (node) => (Array.isArray(node?.inputs) ? node.inputs : node?.inputParams)?.find((i) => i.name === 'modelName')

export default function GraspDesigner() {
    const [settings, setSettings] = useState()
    const [mode, setMode] = useState('harness')
    const [choice, setChoice] = useState(empty)
    const [inventory, setInventory] = useState()
    const [options, setOptions] = useState([])
    const [busy, setBusy] = useState('')
    const [feedback, setFeedback] = useState()
    const [attempt, reload] = useState(0)
    const enabled = mode === 'workspace'
    const providers = inventory?.providers || []
    const provider = providers.find((p) => p.name === choice.nodeName)
    const keys = keysFor(provider, inventory?.keys)
    const ready =
        !!provider &&
        keys.some((k) => k.id === choice.credential) &&
        /^[\w.:/-]{1,120}$/.test(choice.modelName.trim()) &&
        !choice.modelName.includes('://')
    useEffect(() => {
        let current = true
        settingsApi
            .getDesigner()
            .then(({ data }) => {
                if (!current) return
                setSettings(data)
                setChoice(data.model || empty)
                setMode(data.model ? 'workspace' : 'harness')
            })
            .catch((e) => {
                if (current)
                    setFeedback({
                        severity: 'warning',
                        message:
                            e.response?.status === 403
                                ? 'Enable Dashflows and sign in as the workspace owner to configure Grasp.'
                                : 'Could not load the workspace designer.'
                    })
            })
        return () => {
            current = false
        }
    }, [attempt])
    useEffect(() => {
        if (!enabled || inventory) return
        let current = true
        settingsApi
            .listDesignerOptions()
            .then(([models, credentials]) => {
                if (!current) return
                const keys = credentials.data.map(({ id, name, credentialName }) => ({ id, name, credentialName }))
                setInventory({ keys, providers: modelsForKeys(models.data, keys).filter((p) => field(p)) })
            })
            .catch(() => {
                if (current) setInventory({ failed: true, providers: [], keys: [] })
            })
        return () => {
            current = false
        }
    }, [enabled, inventory])
    useEffect(() => {
        const input = field(provider)
        let current = true
        setOptions((input?.options || []).map((o) => o.name).filter(Boolean))
        if (enabled && input?.loadMethod && choice.credential) {
            settingsApi
                .loadDesignerModels(provider.name, {
                    name: provider.name,
                    loadMethod: input.loadMethod,
                    inputs: {},
                    credential: choice.credential
                })
                .then(({ data }) => {
                    if (current && Array.isArray(data)) setOptions(data.map((o) => o.name).filter(Boolean))
                })
                .catch(() => {}) // Some deployments require typing the model ID.
        }
        return () => {
            current = false
        }
    }, [provider, choice.credential, enabled])
    const change = (next) => {
        setChoice(next)
        setFeedback(null)
    }
    async function apply(test = false) {
        if (busy || (enabled && !ready)) return
        setBusy(test ? 'test' : 'save')
        setFeedback(null)
        const model = enabled ? { ...choice, modelName: choice.modelName.trim() } : null
        const body = { workspaceId: settings.workspaceId, model }
        try {
            if (test) await settingsApi.testDesigner(body)
            else {
                await settingsApi.saveDesigner(body)
                setSettings({ ...settings, model })
                setChoice(model || empty)
            }
            setFeedback({
                severity: 'success',
                message: test
                    ? 'Model returned a valid chart suggestion. Save to use it.'
                    : 'Saved for this workspace. New design requests use this setting immediately.'
            })
        } catch (e) {
            setFeedback({
                severity: 'error',
                message:
                    e.response?.status === 409
                        ? 'Workspace changed. Reload before saving.'
                        : test
                        ? 'Test failed. Check the credential and model ID.'
                        : 'Could not save. Check the model and workspace credential.'
            })
        } finally {
            setBusy('')
        }
    }
    const dirty = enabled ? Object.keys(empty).some((k) => choice[k] !== settings?.model?.[k]) : !!settings?.model
    return (
        <Stack component='section' aria-label='Grasp AI designer' gap={2} sx={{ p: 2.5 }}>
            <Stack direction='row' alignItems='center' gap={1} flexWrap='wrap'>
                <IconSparkles size={19} />
                <Typography variant='h4'>Grasp AI designer</Typography>
                {settings && (
                    <Chip
                        size='small'
                        label={settings.model ? 'Workspace model' : 'Harness default'}
                        color={settings.model ? 'success' : 'default'}
                    />
                )}
            </Stack>
            <Typography variant='body2' color='text.secondary'>
                Choose how Grasp interprets questions, plans charts and edits dashboards in this workspace. The selected harness still
                controls data access.
            </Typography>
            {feedback && <Alert severity={feedback.severity}>{feedback.message}</Alert>}
            {!settings ? (
                feedback ? (
                    <Button
                        onClick={() => {
                            setFeedback(null)
                            reload(attempt + 1)
                        }}
                    >
                        Retry
                    </Button>
                ) : (
                    <CircularProgress size={20} />
                )
            ) : (
                <>
                    <TextField
                        select
                        label='Designer model source'
                        size='small'
                        disabled={!!busy}
                        value={mode}
                        onChange={(e) => {
                            setFeedback(null)
                            setMode(e.target.value)
                        }}
                    >
                        <MenuItem value='harness'>Use the selected harness model</MenuItem>
                        <MenuItem value='workspace'>Choose a model for this workspace</MenuItem>
                    </TextField>
                    {enabled && (
                        <>
                            <Typography variant='body2'>
                                Everyone designing here will use this model. It receives requests, dashboard context and relevant schema
                                descriptions. Testing sends only a sample chart instruction.
                            </Typography>
                            {!inventory ? (
                                <CircularProgress size={20} />
                            ) : inventory.failed ? (
                                <Alert severity='warning' action={<Button onClick={() => setInventory(null)}>Retry</Button>}>
                                    Could not load model and credential choices.
                                </Alert>
                            ) : !providers.length ? (
                                <Alert severity='info'>Add a compatible chat model key in Credentials, then return here.</Alert>
                            ) : (
                                <>
                                    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2 }}>
                                        <TextField
                                            size='small'
                                            select
                                            label='Provider'
                                            disabled={!!busy}
                                            value={provider?.name || ''}
                                            onChange={(e) => {
                                                const next = providers.find((p) => p.name === e.target.value)
                                                change({
                                                    nodeName: next.name,
                                                    modelName: next.name === 'chatOpenAI' ? 'gpt-6.2-sol' : field(next)?.default || '',
                                                    credential: onlyFit(keysFor(next, inventory.keys))
                                                })
                                            }}
                                        >
                                            {providers.map((p) => (
                                                <MenuItem key={p.name} value={p.name}>
                                                    {p.label || p.name}
                                                </MenuItem>
                                            ))}
                                        </TextField>
                                        <TextField
                                            size='small'
                                            select
                                            label='Workspace credential'
                                            disabled={!provider || !!busy}
                                            value={keys.some((k) => k.id === choice.credential) ? choice.credential : ''}
                                            onChange={(e) => change({ ...choice, credential: e.target.value })}
                                        >
                                            {keys.map((k) => (
                                                <MenuItem key={k.id} value={k.id}>
                                                    {k.name}
                                                </MenuItem>
                                            ))}
                                        </TextField>
                                    </Box>
                                    <Autocomplete
                                        freeSolo
                                        disabled={!provider || !!busy}
                                        size='small'
                                        options={options}
                                        inputValue={choice.modelName}
                                        onInputChange={(_, v, reason) => {
                                            if (reason !== 'reset') change({ ...choice, modelName: v })
                                        }}
                                        onChange={(_, v) => change({ ...choice, modelName: v || '' })}
                                        renderInput={(params) => (
                                            <TextField
                                                {...params}
                                                label='Model ID'
                                                helperText='Select a model or enter the exact ID supported by your provider.'
                                            />
                                        )}
                                    />
                                    {choice.nodeName === 'chatOpenAI' && choice.modelName.trim() === 'gpt-6.2-sol' && (
                                        <Alert severity='info'>
                                            GPT-6.2 Sol · High reasoning. Complex dashboard requests can take longer and use more tokens.
                                            The harness keeps its own model settings.
                                        </Alert>
                                    )}
                                </>
                            )}
                        </>
                    )}
                    {settings.instructions && (
                        <Box
                            component='details'
                            sx={{ '& summary': { cursor: 'pointer', fontWeight: 600 }, '& p': { whiteSpace: 'pre-line', mt: 1.5 } }}
                        >
                            <summary>View designer instructions · v{settings.instructionVersion}</summary>
                            <Typography variant='body2'>{settings.instructions}</Typography>
                        </Box>
                    )}
                    <Stack direction='row' gap={1} flexWrap='wrap'>
                        {enabled && (
                            <Button disabled={!!busy || !ready} onClick={() => apply(true)}>
                                {busy === 'test' ? 'Testing…' : 'Test model'}
                            </Button>
                        )}
                        <Button variant='contained' disabled={!!busy || !dirty || (enabled && !ready)} onClick={() => apply()}>
                            {busy === 'save' ? 'Saving…' : 'Save designer settings'}
                        </Button>
                    </Stack>
                </>
            )}
        </Stack>
    )
}
