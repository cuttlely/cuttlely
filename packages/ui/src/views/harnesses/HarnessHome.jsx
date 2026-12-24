import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { fetchEventSource } from '@microsoft/fetch-event-source'

import { Alert, Box, Button, Chip, Paper, Stack, TextField, Typography } from '@mui/material'

import QueryEvidence from './QueryEvidence'
import harnessesApi from '@/api/harnesses'
import useApi from '@/hooks/useApi'
import { useAuth } from '@/hooks/useAuth'
import ViewHeader from '@/layout/MainLayout/ViewHeader'
import MainCard from '@/ui-component/cards/MainCard'
import { StyledPermissionButton } from '@/ui-component/button/RBACButtons'
import { baseURL } from '@/store/constant'
import { harnessStreamAnswer } from '@/utils/harnessStream'
import { formatListDateTime } from '@/utils/formatDate'
import HarnessRunTrace, { questionFromInputPreview, tryItTraceQuestion } from '@/views/chatmessage/HarnessRunTrace'
import { harnessCanvasRunPath, harnessRunPath, harnessResponseError, harnessBusyNotice } from '@/utils/harnessCanvasChat'
import { emptyTrace, failTrace, reduceHarnessEvent } from '../../../../../packages/harness/trace.mjs'
import { teamRunPath } from '@/views/workspace-ui/navigation'
import { useWorkspaceUi } from '@/views/workspace-ui/preference'
import HarnessSchedule from './HarnessSchedule'
import { harnessOpenProblem } from '@/utils/harnessCard'
import { QUERY_LAB_LIST_PATH, QUERY_LAB_UPDATE_PERMISSION, queryLabCanvasPath } from '@/views/canvas/queryLab/copy'

const STATUS_COLOR = {
    succeeded: 'success',
    completed_with_errors: 'warning',
    failed: 'error',
    cancelled: 'warning',
    running: 'info',
    queued: 'default'
}

const STATUS_LABEL = {
    succeeded: 'succeeded',
    completed_with_errors: 'completed with errors',
    failed: 'failed',
    cancelled: 'cancelled',
    running: 'running',
    queued: 'queued'
}

function tokenLabel(tokens) {
    if (!tokens) return 'tokens n/a'
    const prompt = tokens.prompt == null ? 'n/a' : tokens.prompt
    const completion = tokens.completion == null ? 'n/a' : tokens.completion
    return `in ${prompt} · out ${completion}`
}

function latencyLabel(run) {
    if (run?.status === 'queued') return 'waiting to start'
    if (run?.status === 'running' || run?.latencyMs == null) return 'in progress'
    if (run.latencyMs < 1000) return `${run.latencyMs} ms`
    return `${(run.latencyMs / 1000).toFixed(1)} s`
}

const HarnessHome = () => {
    const { name } = useParams()
    const navigate = useNavigate()
    const { hasPermission } = useAuth()
    const canChangeQueryLab = hasPermission('chatflows:update')
    const { enabled } = useWorkspaceUi()
    const [query, setQuery] = useSearchParams()
    const selectedId = query.get('run')
    const bookmarkedRun = useApi(harnessesApi.getRun, { currentOnly: true })
    const harnessApi = useApi(harnessesApi.getHarness)
    const runsApi = useApi(harnessesApi.listRuns)
    const [question, setQuestion] = useState('')
    const [submittedQuestion, setSubmittedQuestion] = useState('')
    const [evidence, setEvidence] = useState(null)
    const [output, setOutput] = useState('')
    const [liveTrace, setLiveTrace] = useState(null)
    const [runError, setRunError] = useState('')
    const [runNotice, setRunNotice] = useState('')
    const [running, setRunning] = useState(false)
    const chatIdRef = useRef('')
    const abortRef = useRef(null)

    useEffect(() => {
        if (!name) return
        harnessApi.request(name)
        runsApi.request(name)
        return () => abortRef.current?.abort()
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [name])

    const harness = harnessApi.data
    const runs = Array.isArray(runsApi.data) ? runsApi.data : []
    const listedRun = runs.find((run) => run.id === selectedId)
    const selected =
        listedRun || (bookmarkedRun.data?.id === selectedId && bookmarkedRun.data?.harness === name ? bookmarkedRun.data : null)
    useEffect(() => {
        if (name && selectedId && !listedRun) bookmarkedRun.request(name, selectedId)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [name, selectedId, listedRun])
    const updated = formatListDateTime(harness?.updatedAt)
    const specialists = harness?.specialists?.length || 0

    const reloadRuns = () => {
        if (name) runsApi.request(name)
    }

    const stop = () => {
        abortRef.current?.abort()
        abortRef.current = null
    }

    const send = async () => {
        const prompt = question.trim()
        if (!prompt || !name || running) return
        setEvidence(null)
        setSubmittedQuestion(prompt)
        setRunning(true)
        setOutput('')
        setRunError('')
        setRunNotice('')
        setLiveTrace(emptyTrace(name))
        const controller = new AbortController()
        abortRef.current = controller
        let answer = { text: '', fallback: false }
        try {
            const runPath = harness?.chatflowId ? harnessCanvasRunPath(harness.chatflowId) : harnessRunPath(name)
            await fetchEventSource(`${baseURL}${runPath}`, {
                openWhenHidden: true,
                method: 'POST',
                signal: controller.signal,
                headers: {
                    'Content-Type': 'application/json',
                    'x-request-from': 'internal'
                },
                body: JSON.stringify({
                    question: prompt,
                    streaming: true,
                    ...(chatIdRef.current ? { chatId: chatIdRef.current } : {})
                }),
                async onopen(response) {
                    if (response.ok && (response.headers.get('content-type') || '').includes('text/event-stream')) return
                    const text = await response.text()
                    throw harnessResponseError(response.status, text)
                },
                onmessage(ev) {
                    const payload = JSON.parse(ev.data)
                    const event = payload.event
                    const data = payload.data || {}
                    if (typeof event === 'string' && event.startsWith('harness.') && event !== 'harness.recorded') {
                        const type = event.slice('harness.'.length)
                        setLiveTrace((current) => reduceHarnessEvent(current || emptyTrace(data.harness || name), { ...data, type }))
                        const next = harnessStreamAnswer(answer, { ...data, type })
                        if (next !== answer) {
                            answer = next
                            setOutput(next.text)
                        }
                    } else if (event === 'harness.recorded') {
                        if (controller === abortRef.current)
                            setEvidence({ name, answerLineage: data.answerLineage, queryReview: data.queryReview })
                        if (data.chatId) chatIdRef.current = data.chatId
                        if (data.run?.id) setSelectedId(data.run.id)
                    } else if (event === 'error') {
                        const notice = harnessBusyNotice({
                            status: payload.status,
                            code: payload.code || data.code,
                            message: data.message || data
                        })
                        if (notice) {
                            setRunNotice(notice)
                            setLiveTrace(null)
                        } else {
                            setRunError(data.message || 'The harness run failed.')
                            setLiveTrace((current) => failTrace(current, data.message || 'The harness run failed.'))
                        }
                        if (data.run?.id) setSelectedId(data.run.id)
                    }
                },
                onerror(err) {
                    throw err
                }
            })
        } catch (error) {
            if (!controller.signal.aborted) {
                const notice = harnessBusyNotice(error)
                if (notice) {
                    setRunNotice(notice)
                    setLiveTrace(null)
                } else {
                    const message = error?.message || 'The harness run failed.'
                    setRunError(message)
                    setLiveTrace((current) => failTrace(current, message))
                }
            }
        } finally {
            if (abortRef.current === controller) abortRef.current = null
            setRunning(false)
            reloadRuns()
        }
    }

    // An orphan (its canvas was deleted), a deleted team, or a failed load gets a clear message, not the run page.
    const problem = harnessApi.loading ? null : harnessOpenProblem(harness, harnessApi.error)
    if (problem) {
        return (
            <MainCard>
                <Stack flexDirection='column' sx={{ gap: 3 }}>
                    <ViewHeader isBackButton onBack={() => navigate('/harnesses')} title={harness?.name || name} />
                    <Alert severity={problem.severity}>{problem.message}</Alert>
                    <Box>
                        <Button variant='outlined' onClick={() => navigate('/harnesses')} sx={{ borderRadius: 2 }}>
                            Back to agent teams
                        </Button>
                    </Box>
                </Stack>
            </MainCard>
        )
    }

    return (
        <MainCard>
            <Stack flexDirection='column' sx={{ gap: 3 }}>
                <ViewHeader
                    isBackButton
                    onBack={() => navigate('/harnesses')}
                    title={harness?.name || name}
                    description={
                        harness
                            ? `${specialists} specialist${specialists === 1 ? '' : 's'}${
                                  updated ? ` · Updated ${updated}` : ''
                              }. ${QUERY_LAB_LIST_PATH}`
                            : 'Loading harness.'
                    }
                >
                    {enabled && harness && (
                        <Button component={Link} to={teamRunPath(name, selectedId)}>
                            Chromata runs
                        </Button>
                    )}
                    <Button
                        variant='outlined'
                        onClick={() => navigate(harness?.chatflowId ? `/harnesscanvas/${harness.chatflowId}` : '/harnesscanvas')}
                        sx={{ borderRadius: 2, height: 40 }}
                    >
                        Open canvas
                    </Button>
                    {harness?.chatflowId && canChangeQueryLab && (
                        <Button
                            variant='outlined'
                            onClick={() => navigate(queryLabCanvasPath(harness.chatflowId, { openLab: true }))}
                            sx={{ borderRadius: 2, height: 40 }}
                            data-testid='harness-home-query-lab'
                        >
                            Query Lab
                        </Button>
                    )}
                    {harness?.chatflowId && !canChangeQueryLab && (
                        <Button
                            variant='outlined'
                            disabled
                            title={QUERY_LAB_UPDATE_PERMISSION}
                            sx={{ borderRadius: 2, height: 40 }}
                            data-testid='harness-home-query-lab'
                        >
                            Query Lab
                        </Button>
                    )}
                    {harness?.chatflowId && !canChangeQueryLab && (
                        <Typography variant='body2' color='text.secondary' data-testid='harness-home-query-lab-permission'>
                            {QUERY_LAB_UPDATE_PERMISSION}
                        </Typography>
                    )}
                </ViewHeader>
                {harnessApi.error && <Alert severity='error'>Could not load this harness.</Alert>}
                <Paper variant='outlined' sx={{ p: 2, borderRadius: 2 }}>
                    <Stack sx={{ gap: 1.5 }}>
                        <Typography variant='h4'>Try it</Typography>
                        <Typography color='text.secondary'>
                            Runs the draft when the canvas has one, and Live otherwise. External callers use{' '}
                            <code>POST /api/v1/harnesses/{name}/runs</code>, or <code>POST /api/v1/harnesses/{name}/runs/async</code> to get
                            a run id back at once. Both stay on Live until you publish. An API key needs {name} on its harness list. A
                            chatflow uses the Harness tool and selects {name}.
                        </Typography>
                        <TextField
                            value={question}
                            onChange={(event) => setQuestion(event.target.value)}
                            placeholder='Ask this harness'
                            multiline
                            minRows={3}
                            fullWidth
                            disabled={running}
                        />
                        <Stack direction='row' sx={{ gap: 1, flexWrap: 'wrap' }}>
                            <StyledPermissionButton
                                permissionId={'chatflows:create,chatflows:update,agentflows:create'}
                                variant='contained'
                                onClick={send}
                                disabled={running || !question.trim()}
                                sx={{ borderRadius: 2, height: 40 }}
                            >
                                {running ? 'Running' : 'Run'}
                            </StyledPermissionButton>
                            {running && (
                                <Button variant='outlined' onClick={stop} sx={{ borderRadius: 2, height: 40 }}>
                                    Stop
                                </Button>
                            )}
                        </Stack>
                        {liveTrace && <HarnessRunTrace trace={liveTrace} question={tryItTraceQuestion(submittedQuestion)} />}
                        {runNotice && (
                            <Alert severity='info' role='status'>
                                {runNotice}
                            </Alert>
                        )}
                        {evidence?.name === name && <QueryEvidence evidence={evidence} />}
                        {runError && <Alert severity='error'>{runError}</Alert>}
                        {(output || running) && (
                            <Box
                                component='pre'
                                sx={{
                                    m: 0,
                                    p: 1.5,
                                    borderRadius: 1.5,
                                    bgcolor: 'action.hover',
                                    whiteSpace: 'pre-wrap',
                                    overflowWrap: 'anywhere',
                                    fontFamily: 'inherit'
                                }}
                            >
                                {output || 'Waiting for the first token.'}
                            </Box>
                        )}
                    </Stack>
                </Paper>
                <HarnessSchedule name={name} />
                <Stack sx={{ gap: 1.5 }}>
                    <Stack direction='row' justifyContent='space-between' alignItems='center'>
                        <Typography variant='h4'>Runs</Typography>
                        <Button variant='text' onClick={reloadRuns} disabled={runsApi.loading}>
                            Refresh
                        </Button>
                    </Stack>
                    {runsApi.error ? (
                        <Typography color='error'>Could not load runs.</Typography>
                    ) : runs.length === 0 ? (
                        <Typography color='text.secondary'>
                            No runs yet. Send a prompt above, or call this harness from a chatflow.
                        </Typography>
                    ) : (
                        runs.map((run) => (
                            <Paper
                                key={run.id}
                                variant='outlined'
                                component='button'
                                type='button'
                                aria-pressed={selected?.id === run.id}
                                onClick={() => setQuery({ run: run.id })}
                                sx={{
                                    p: 1.5,
                                    borderRadius: 1.5,
                                    cursor: 'pointer',
                                    color: 'text.primary',
                                    textAlign: 'left',
                                    font: 'inherit',
                                    borderColor: selected?.id === run.id ? 'primary.main' : undefined
                                }}
                            >
                                <Stack direction='row' justifyContent='space-between' alignItems='flex-start' sx={{ gap: 1 }}>
                                    <Box sx={{ minWidth: 0, flex: 1 }}>
                                        <Typography variant='subtitle2'>
                                            {formatListDateTime(run.startedAt)} · {run.source} · {latencyLabel(run)}
                                        </Typography>
                                        <Typography variant='caption' color='text.secondary'>
                                            {tokenLabel(run.tokens)}
                                            {run.inputPreview ? ` · ${run.inputPreview}` : ''}
                                        </Typography>
                                    </Box>
                                    <Chip
                                        size='small'
                                        label={STATUS_LABEL[run.status] || run.status}
                                        color={STATUS_COLOR[run.status] || 'default'}
                                        sx={{ flexShrink: 0 }}
                                    />
                                </Stack>
                            </Paper>
                        ))
                    )}
                    {selected && (
                        <Paper variant='outlined' sx={{ p: 2, borderRadius: 2 }}>
                            <Stack sx={{ gap: 1 }}>
                                <Typography variant='h5'>Run</Typography>
                                {selected.trace ? (
                                    <HarnessRunTrace trace={selected.trace} question={questionFromInputPreview(selected.inputPreview)} />
                                ) : (
                                    <Typography variant='body2'>
                                        {selected.status} · {latencyLabel(selected)} · {tokenLabel(selected.tokens)}
                                    </Typography>
                                )}
                                {selected.error && (
                                    <Alert severity='error'>
                                        {selected.error.code}: {selected.error.message}
                                    </Alert>
                                )}
                                {selected.textPreview && !selected.trace && (
                                    <Typography sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                                        {selected.textPreview}
                                    </Typography>
                                )}
                            </Stack>
                        </Paper>
                    )}
                </Stack>
            </Stack>
        </MainCard>
    )
}

export default HarnessHome
