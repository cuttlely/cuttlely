import PropTypes from 'prop-types'
import { useEffect, useState } from 'react'
import { useDispatch } from 'react-redux'
import { useLocation, useNavigate } from 'react-router-dom'
import { Alert, Box, Button, Checkbox, Chip, CircularProgress, FormControlLabel, Paper, Stack, TextField, Typography } from '@mui/material'
import { IconCircleCheck, IconTerminal2 } from '@tabler/icons-react'
import { cliChallenge, rememberCliReturn } from './cliReturn'

const api = { baseURL: window.location.origin + '/api/v1', retry: false }
const kinds = { CHATFLOW: 'Chatflow', HARNESS: 'Harness', DASHFLOW: 'Dashflow' }
const keyOf = (project) => project.kind + '/' + project.id
const limit = 500

function unavailable(error) {
    const status = error.response?.status
    if (status === 409)
        return 'This pairing was already used or your workspace changed. Run cuttlely login again and review the new request.'
    if (status === 400) return 'Check the pairing code and select fewer projects. Their linked Harnesses also count toward the limit.'
    if (status === 403 && error.response?.data?.code === 'CLI_ORIGIN_REQUIRED')
        return 'Open the terminal link on the same address as Studio. If that address matches, ask the operator to check the proxy host.'
    if (status === 403) return 'Check that you are signed in to Studio on this server and have access to this workspace.'
    if (status === 503 && error.response?.data?.code === 'CLI_ENFORCEMENT_REQUIRED')
        return 'Ask your operator to check access-key enforcement on this server.'
    if (status === 503) return 'CLI sign-in is temporarily unavailable. Try again shortly.'
    if (status === 401) return 'Sign in again, then reopen the link from your terminal.'
    if (status === 404) return 'This server may need an update. Ask your operator to check that it supports CLI sign-in.'
    return 'Could not load your projects. Check your connection and try again.'
}

export default function CliLogin(props) {
    // Never carry a code, project selection or completed approval to a different pairing link.
    return <Approval key={useLocation().search} {...props} />
}

function Approval({ client, workspaceSwitchSuccess, Logo }) {
    const location = useLocation()
    const navigate = useNavigate()
    const dispatch = useDispatch()
    const challenge = cliChallenge(location.search)
    const [options, setOptions] = useState(null)
    const [error, setError] = useState('')
    const [refusal, setRefusal] = useState('')
    const [attempt, setAttempt] = useState(0)
    const [done, setDone] = useState(null)
    const [selected, setSelected] = useState(new Set())
    const [edit, setEdit] = useState(false)
    const [code, setCode] = useState('')
    const [filter, setFilter] = useState('')
    const [busy, setBusy] = useState(false)
    const valid = challenge && window === window.top

    useEffect(() => {
        rememberCliReturn(null)
        if (!valid) return
        const controller = new AbortController()
        client
            .get('/apikey/cli-options', { ...api, signal: controller.signal })
            .then(({ data }) => {
                if (controller.signal.aborted) return
                if (!data?.userId || !data.workspaceId || !Array.isArray(data.projects)) throw new Error()
                setOptions(data)
            })
            .catch((err) => {
                if (controller.signal.aborted) return
                if (err.response?.status === 401 && !location.state?.resumed && rememberCliReturn(challenge)) {
                    navigate('/login', { replace: true })
                } else setError(unavailable(err))
            })
        return () => controller.abort()
    }, [challenge, valid, navigate, attempt, location.state, client])

    const projects = options?.projects || []
    const visible = projects.filter((p) => (p.name + ' ' + kinds[p.kind]).toLowerCase().includes(filter.trim().toLowerCase()))
    const chosen = projects.filter((p) => selected.has(keyOf(p)))
    const canEdit = chosen.length > 0 && chosen.every((p) => p.canEdit === true)
    const all = visible.length > 0 && visible.every((p) => selected.has(keyOf(p)))
    const validCode = /^[0-9a-f]{4}-?[0-9a-f]{4}$/i.test(code.trim())
    const ready = !busy && validCode && chosen.length > 0 && chosen.length <= limit && (!edit || canEdit)

    function select(items, checked) {
        setRefusal('')
        const next = new Set(selected)
        for (const item of items) {
            if (checked) next.add(keyOf(item))
            else next.delete(keyOf(item))
        }
        setSelected(next)
        setEdit(false)
    }

    async function switchWorkspace(id) {
        if (busy || id === options.workspaceId) return
        setBusy(true)
        setError('')
        select(projects, false)
        setCode('')
        setFilter('')
        setOptions(null)
        try {
            const { data } = await client.post('/workspace/switch?id=' + encodeURIComponent(id), {}, api)
            if (data?.activeWorkspaceId !== id || data.id !== options.userId) throw new Error()
            dispatch(workspaceSwitchSuccess(data))
            setAttempt((n) => n + 1)
        } catch {
            setError('Could not confirm the workspace switch. Reload your current workspace before choosing projects.')
        } finally {
            setBusy(false)
        }
    }

    async function approve(event) {
        event.preventDefault()
        if (!ready || !valid || !options || done) return
        setBusy(true)
        setError('')
        setRefusal('')
        setCode('')
        try {
            const { data } = await client.post(
                '/apikey/cli-approve',
                {
                    userId: options.userId,
                    workspaceId: options.workspaceId,
                    challenge: code.trim().replace('-', '').toLowerCase() + challenge,
                    projects: chosen.map(({ kind, id }) => ({ kind, id })),
                    edit
                },
                api
            )
            if (data?.workspaceId !== options.workspaceId || !Number.isFinite(Date.parse(data.expiresAt))) throw new Error()
            setDone(data)
        } catch (err) {
            const status = err.response?.status
            if (status === 400 || (status === 403 && !err.response?.data?.code)) {
                setRefusal(
                    status === 400
                        ? unavailable(err)
                        : 'Could not approve this selection. Check your permissions or choose fewer projects, then enter the code again.'
                )
                return
            }
            setOptions(null)
            setError(
                [401, 403, 409].includes(status) || err.response?.data?.code === 'CLI_ENFORCEMENT_REQUIRED'
                    ? unavailable(err)
                    : 'Could not confirm approval. Check your terminal before starting a new sign-in with cuttlely login.'
            )
        } finally {
            setBusy(false)
        }
    }

    return (
        <Paper
            component='main'
            variant='outlined'
            sx={{ width: 'min(560px, 96vw)', maxHeight: '100%', overflowY: 'auto', borderRadius: 3, p: { xs: 2, sm: 3 } }}
        >
            <Stack spacing={2}>
                <Stack direction='row' justifyContent='space-between' alignItems='center'>
                    <Logo height={30} />
                    <Chip icon={<IconTerminal2 size={18} />} label='CLI' variant='outlined' />
                </Stack>
                <Typography variant='h2' component='h1'>
                    {done ? 'Access approved' : 'Connect your terminal'}
                </Typography>
                {!valid ? (
                    <Alert severity='warning'>Run cuttlely login in your terminal and open the new link in its own tab.</Alert>
                ) : done ? (
                    <Stack spacing={2}>
                        <Alert severity='success' icon={<IconCircleCheck />}>
                            Check your terminal for confirmation. You can close this tab.
                        </Alert>
                        <Typography>
                            {options.workspaceName} · {chosen.length} {chosen.length === 1 ? 'project' : 'projects'} ·{' '}
                            {edit ? 'Read and edit drafts' : 'Read only'}
                        </Typography>
                        <Typography>
                            Access expires {new Date(done.expiresAt).toLocaleString()}. Run <code>cuttlely logout</code> to end it sooner.
                        </Typography>
                    </Stack>
                ) : error ? (
                    <Stack spacing={2}>
                        <Alert severity='error'>{error}</Alert>
                        <Button onClick={() => window.location.reload()}>Reload</Button>
                    </Stack>
                ) : !options ? (
                    <CircularProgress size={24} aria-label='Loading workspace' />
                ) : (
                    <Stack component='form' spacing={2} onSubmit={approve}>
                        <Box>
                            <Typography color='text.secondary' sx={{ overflowWrap: 'anywhere' }}>
                                {options.userEmail}
                            </Typography>
                            {options.workspaces?.length > 1 ? (
                                <TextField
                                    select
                                    fullWidth
                                    size='small'
                                    sx={{ mt: 1.5 }}
                                    label='Workspace'
                                    SelectProps={{ native: true }}
                                    value={options.workspaceId}
                                    disabled={busy}
                                    onChange={(e) => switchWorkspace(e.target.value)}
                                    helperText='Switching also changes your active workspace in Studio.'
                                >
                                    {options.workspaces.map((w) => (
                                        <option key={w.id} value={w.id}>
                                            {w.name}
                                        </option>
                                    ))}
                                </TextField>
                            ) : (
                                <Typography variant='h4'>{options.workspaceName}</Typography>
                            )}
                        </Box>
                        {options.unavailable?.length > 0 && (
                            <Alert severity='info'>
                                <details>
                                    <summary style={{ cursor: 'pointer' }}>
                                        Unavailable for CLI access ({options.unavailable.length})
                                    </summary>
                                    <Typography variant='body2' sx={{ my: 1 }}>
                                        These projects are excluded from Select all. Ask the owner to check project privacy and linked
                                        Harnesses.
                                    </Typography>
                                    <Box component='ul' sx={{ m: 0, pl: 2, maxHeight: 130, overflowY: 'auto', overflowWrap: 'anywhere' }}>
                                        {options.unavailable.map((p, i) => (
                                            <li key={i}>
                                                {p.name} · {kinds[p.kind]}
                                            </li>
                                        ))}
                                    </Box>
                                </details>
                            </Alert>
                        )}
                        {!projects.length ? (
                            <Alert severity='info'>
                                No eligible projects in this workspace. Choose another workspace or ask the owner for access to a private
                                project.
                            </Alert>
                        ) : (
                            <>
                                <Box>
                                    <Stack direction='row' justifyContent='space-between' alignItems='center' mb={1}>
                                        <Typography variant='h4' component='h2'>
                                            Choose projects
                                        </Typography>
                                        <Typography color='text.secondary'>{chosen.length} selected</Typography>
                                    </Stack>
                                    {projects.length > 6 && (
                                        <TextField
                                            fullWidth
                                            size='small'
                                            label='Find a project'
                                            value={filter}
                                            onChange={(e) => setFilter(e.target.value)}
                                            disabled={busy}
                                            onKeyDown={(event) => {
                                                if (event.key === 'Enter') event.preventDefault()
                                            }}
                                        />
                                    )}
                                    <FormControlLabel
                                        control={
                                            <Checkbox
                                                checked={all}
                                                disabled={
                                                    busy ||
                                                    !visible.length ||
                                                    (!all && new Set([...selected, ...visible.map(keyOf)]).size > limit)
                                                }
                                                onChange={(e) => select(visible, e.target.checked)}
                                            />
                                        }
                                        label={filter ? 'Select all matches' : 'Select all eligible projects'}
                                    />
                                    <Stack
                                        role='group'
                                        aria-label='Projects'
                                        sx={{
                                            border: '1px solid',
                                            borderColor: 'divider',
                                            borderRadius: 2,
                                            maxHeight: 190,
                                            overflowY: 'auto',
                                            px: 1.5
                                        }}
                                    >
                                        {!visible.length && <Typography py={2}>No matching projects.</Typography>}
                                        {visible.map((p) => (
                                            <FormControlLabel
                                                key={keyOf(p)}
                                                sx={{ mr: 0, '& .MuiFormControlLabel-label': { flex: 1, minWidth: 0 } }}
                                                control={
                                                    <Checkbox
                                                        checked={selected.has(keyOf(p))}
                                                        disabled={busy || (chosen.length >= limit && !selected.has(keyOf(p)))}
                                                        onChange={(e) => select([p], e.target.checked)}
                                                    />
                                                }
                                                label={
                                                    <Stack
                                                        component='span'
                                                        direction='row'
                                                        alignItems='center'
                                                        justifyContent='space-between'
                                                        gap={1}
                                                    >
                                                        <Typography component='span' sx={{ overflowWrap: 'anywhere' }}>
                                                            {p.name}
                                                        </Typography>
                                                        <Typography component='span' variant='caption' color='text.secondary'>
                                                            {kinds[p.kind]}
                                                        </Typography>
                                                    </Stack>
                                                }
                                            />
                                        ))}
                                    </Stack>
                                    {projects.length > limit && <Typography variant='caption'>Select up to {limit} projects.</Typography>}
                                    <FormControlLabel
                                        control={
                                            <Checkbox
                                                checked={edit}
                                                disabled={busy || !canEdit}
                                                onChange={(e) => setEdit(e.target.checked)}
                                            />
                                        }
                                        label='Allow draft edits'
                                    />
                                    <Typography variant='body2' color='text.secondary'>
                                        {chosen.length && !canEdit ? 'A selected project is read-only. ' : ''}
                                        {edit ? 'Read and edit drafts' : 'Read only'} for 8 hours. The CLI cannot publish.
                                    </Typography>
                                </Box>
                                <Alert severity='warning'>
                                    Only enter a code from a sign-in you started in your own terminal. Never use a code someone sent you.
                                </Alert>
                                {refusal && <Alert severity='error'>{refusal}</Alert>}
                                <TextField
                                    label='Pairing code'
                                    error={code.length >= 8 && !validCode}
                                    helperText={code.length >= 8 && !validCode ? 'Use the eight characters shown in the terminal.' : ''}
                                    placeholder='XXXX-XXXX'
                                    autoComplete='off'
                                    value={code}
                                    disabled={busy}
                                    inputProps={{
                                        maxLength: 9,
                                        spellCheck: false,
                                        style: { fontFamily: 'monospace', letterSpacing: '0.14em' }
                                    }}
                                    onChange={(e) => setCode(e.target.value)}
                                />
                            </>
                        )}
                        <Stack direction='row' alignItems='center' justifyContent='flex-end' gap={1}>
                            <Button disabled={busy} onClick={() => navigate('/', { replace: true })}>
                                Cancel
                            </Button>
                            <Button variant='contained' type='submit' disabled={!ready}>
                                {busy ? 'Connecting…' : 'Connect CLI'}
                            </Button>
                        </Stack>
                    </Stack>
                )}
            </Stack>
        </Paper>
    )
}

Approval.propTypes = {
    client: PropTypes.oneOfType([PropTypes.func, PropTypes.shape({ get: PropTypes.func.isRequired, post: PropTypes.func.isRequired })])
        .isRequired,
    workspaceSwitchSuccess: PropTypes.func.isRequired,
    Logo: PropTypes.elementType.isRequired
}
