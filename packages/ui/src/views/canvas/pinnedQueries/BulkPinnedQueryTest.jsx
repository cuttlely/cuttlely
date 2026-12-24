import PropTypes from 'prop-types'
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { Alert, Box, Button, Chip, FormControlLabel, LinearProgress, Radio, RadioGroup, Stack, Typography } from '@mui/material'
import pinnedQueriesApi from '@/api/pinnedQueries'
import { flowContext } from '@/store/context/ReactFlowContext'
import { SET_DIRTY } from '@/store/actions'
import { applyBulkResultsToNodes, collectHarnessPins, messageFrom, previewUniqueCount } from './model'

const POLL_INTERVAL_MS = 1000
const POLL_RETRY_MAX_MS = 10000

// Persists running bulk job metadata across dialog close/reopen and page reloads so progress & snapshots recover.
const activeJobsByFlow = new Map()
const STORAGE_PREFIX = 'cuttlely:bulk-pin-job:'
const bulkJobListeners = new Set()

function notifyBulkJobListeners(flowId) {
    for (const listener of bulkJobListeners) {
        try {
            listener(flowId, activeJobsByFlow.has(flowId))
        } catch {
            // Ignore listener errors.
        }
    }
}

export function hasActiveBulkJob(flowId) {
    return Boolean(flowId && loadTrackedJob(flowId))
}

export function subscribeActiveBulkJob(flowId, listener) {
    if (!flowId || typeof listener !== 'function') return () => {}
    const wrapped = (changedFlowId, running) => {
        if (changedFlowId === flowId) listener(running)
    }
    bulkJobListeners.add(wrapped)
    listener(hasActiveBulkJob(flowId))
    return () => {
        bulkJobListeners.delete(wrapped)
    }
}

function saveTrackedJob(flowId, tracked) {
    activeJobsByFlow.set(flowId, tracked)
    notifyBulkJobListeners(flowId)
    try {
        if (typeof window !== 'undefined' && window.sessionStorage) {
            window.sessionStorage.setItem(
                STORAGE_PREFIX + flowId,
                JSON.stringify({
                    jobId: tracked.jobId,
                    mode: tracked.mode,
                    snapshotEntries: [...tracked.snapshotMap.entries()]
                })
            )
        }
    } catch {
        // Ignore storage quota or private-mode errors.
    }
}

function loadTrackedJob(flowId) {
    const inMem = activeJobsByFlow.get(flowId)
    if (inMem) return inMem
    try {
        if (typeof window !== 'undefined' && window.sessionStorage) {
            const raw = window.sessionStorage.getItem(STORAGE_PREFIX + flowId)
            if (!raw) return null
            const parsed = JSON.parse(raw)
            if (!parsed || !parsed.jobId) return null
            const hydrated = {
                jobId: parsed.jobId,
                mode: parsed.mode || 'untested',
                snapshotMap: new Map(Array.isArray(parsed.snapshotEntries) ? parsed.snapshotEntries : []),
                appliedKeys: new Set(),
                skippedRemoved: [],
                skippedEdited: []
            }
            activeJobsByFlow.set(flowId, hydrated)
            return hydrated
        }
    } catch {
        // Ignore malformed storage entries.
    }
    return null
}

function clearTrackedJob(flowId) {
    activeJobsByFlow.delete(flowId)
    notifyBulkJobListeners(flowId)
    try {
        if (typeof window !== 'undefined' && window.sessionStorage) {
            window.sessionStorage.removeItem(STORAGE_PREFIX + flowId)
        }
    } catch {
        // Ignore storage errors.
    }
}

export function _clearActiveBulkJobsForTest() {
    for (const key of [...activeJobsByFlow.keys()]) clearTrackedJob(key)
    try {
        if (typeof window !== 'undefined' && window.sessionStorage) {
            for (let i = window.sessionStorage.length - 1; i >= 0; i--) {
                const k = window.sessionStorage.key(i)
                if (k && k.startsWith(STORAGE_PREFIX)) window.sessionStorage.removeItem(k)
            }
        }
    } catch {
        // Ignore storage errors.
    }
}

export default function BulkPinnedQueryTest({ dialogProps, onClose }) {
    const dispatch = useDispatch()
    const { reactFlowInstance } = useContext(flowContext) || {}
    const reduxChatflow = useSelector((state) => state.canvas.chatflow)
    const chatflow = dialogProps?.chatflow || reduxChatflow
    const chatflowId = chatflow?.id || ''
    const onOpenPin = dialogProps?.onOpenPin

    const [revision, setRevision] = useState(0)
    const nodes = useMemo(() => {
        if (typeof reactFlowInstance?.getNodes === 'function') return reactFlowInstance.getNodes() || []
        try {
            const parsed = JSON.parse(chatflow?.flowData || '{}')
            return Array.isArray(parsed.nodes) ? parsed.nodes : []
        } catch {
            return []
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [reactFlowInstance, chatflow?.flowData, revision])

    const edges = useMemo(() => {
        if (typeof reactFlowInstance?.getEdges === 'function') return reactFlowInstance.getEdges() || []
        try {
            const parsed = JSON.parse(chatflow?.flowData || '{}')
            return Array.isArray(parsed.edges) ? parsed.edges : []
        } catch {
            return []
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [reactFlowInstance, chatflow?.flowData, revision])

    const inventory = useMemo(() => collectHarnessPins(nodes, edges), [nodes, edges])
    const itemByKey = useMemo(() => {
        const map = new Map()
        for (const item of inventory.items) map.set(`${item.nodeId}:${item.pinId}`, item)
        return map
    }, [inventory.items])

    const [mode, setMode] = useState(() => (inventory.untestedPins > 0 ? 'untested' : 'all'))
    const [plan, setPlan] = useState(null)
    const [job, setJob] = useState(null)
    const [starting, setStarting] = useState(false)
    const [cancelling, setCancelling] = useState(false)
    const [error, setError] = useState('')
    const [skippedRemoved, setSkippedRemoved] = useState([])
    const [skippedEdited, setSkippedEdited] = useState([])

    const pollTimerRef = useRef(null)
    const mountedRef = useRef(true)
    useEffect(() => {
        mountedRef.current = true
        return () => {
            mountedRef.current = false
            if (pollTimerRef.current) clearTimeout(pollTimerRef.current)
        }
    }, [])

    // Keep default mode aligned when inventory becomes 0 untested in idle state.
    useEffect(() => {
        if (job) return
        if (inventory.untestedPins === 0 && mode === 'untested') setMode('all')
    }, [inventory.untestedPins, mode, job])

    // Fetch dry-run plan for accurate unique query + needs-sample counts in idle state.
    useEffect(() => {
        if (!chatflowId || job || inventory.totalPins === 0) {
            setPlan(null)
            return
        }
        let cancelled = false
        ;(async () => {
            try {
                const res = await pinnedQueriesApi.planBulkPinnedTest(chatflowId, {
                    mode,
                    nodes: inventory.nodesPayload
                })
                if (!cancelled && mountedRef.current) setPlan(res?.data || null)
            } catch {
                if (!cancelled && mountedRef.current) setPlan(null)
            }
        })()
        return () => {
            cancelled = true
        }
    }, [chatflowId, mode, inventory.totalPins, inventory.nodesPayload, job])

    const applyNewPasses = useCallback(
        (snapshot, tracked) => {
            if (!snapshot || !Array.isArray(snapshot.results) || !reactFlowInstance?.setNodes) return
            const freshPassed = []
            for (const r of snapshot.results) {
                const key = `${r.nodeId}:${r.pinId}`
                if (r.outcome === 'passed' && r.entry && !tracked.appliedKeys.has(key)) {
                    tracked.appliedKeys.add(key)
                    freshPassed.push(r)
                }
            }
            if (!freshPassed.length) return

            const currentNodes = reactFlowInstance.getNodes() || []
            const applied = applyBulkResultsToNodes(currentNodes, freshPassed, tracked.snapshotMap)
            if (applied.appliedCount > 0) {
                reactFlowInstance.setNodes(applied.nextNodes)
                dispatch({ type: SET_DIRTY })
                setRevision((n) => n + 1)
            }
            if (applied.skippedRemoved.length) {
                tracked.skippedRemoved.push(...applied.skippedRemoved)
                setSkippedRemoved([...tracked.skippedRemoved])
            }
            if (applied.skippedEdited.length) {
                tracked.skippedEdited.push(...applied.skippedEdited)
                setSkippedEdited([...tracked.skippedEdited])
            }
            if (chatflowId && activeJobsByFlow.has(chatflowId)) saveTrackedJob(chatflowId, tracked)
        },
        [reactFlowInstance, dispatch]
    )

    const pollJob = useCallback(
        async (targetFlowId, tracked) => {
            if (!mountedRef.current) return
            try {
                const res = await pinnedQueriesApi.getBulkPinnedTestStatus(targetFlowId, tracked.jobId)
                const snap = res?.data
                if (!mountedRef.current || !snap) return
                applyNewPasses(snap, tracked)
                setJob(snap)
                tracked.pollFailures = 0
                setError('')
                if (snap.status === 'running') {
                    pollTimerRef.current = setTimeout(() => pollJob(targetFlowId, tracked), POLL_INTERVAL_MS)
                } else {
                    clearTrackedJob(targetFlowId)
                }
            } catch (err) {
                if (!mountedRef.current) return
                setError(messageFrom(err))
                const status = err?.response?.status
                // Only a definite refusal ends tracking. A dropped connection or a server hiccup keeps the job, so
                // polling resumes with backoff and reopening the dialog reattaches while the server job continues.
                if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
                    clearTrackedJob(targetFlowId)
                    return
                }
                tracked.pollFailures = (tracked.pollFailures || 0) + 1
                const delay = Math.min(POLL_INTERVAL_MS * 2 ** Math.min(tracked.pollFailures, 4), POLL_RETRY_MAX_MS)
                pollTimerRef.current = setTimeout(() => pollJob(targetFlowId, tracked), delay)
            }
        },
        [applyNewPasses]
    )

    // Reattach to an already-running job when reopening the Configuration dialog.
    useEffect(() => {
        if (!chatflowId) return
        const tracked = loadTrackedJob(chatflowId)
        if (!tracked) return
        setSkippedRemoved([...tracked.skippedRemoved])
        setSkippedEdited([...tracked.skippedEdited])
        pollJob(chatflowId, tracked)
        return () => {
            if (pollTimerRef.current) clearTimeout(pollTimerRef.current)
        }
    }, [chatflowId, pollJob])

    const handleStart = async () => {
        if (!chatflowId || starting) return
        setError('')
        setStarting(true)
        setSkippedRemoved([])
        setSkippedEdited([])
        try {
            const snapshotMap = new Map()
            for (const item of inventory.items) {
                snapshotMap.set(`${item.nodeId}:${item.pinId}`, item.snapshot)
            }
            const res = await pinnedQueriesApi.startBulkPinnedTest(chatflowId, {
                mode,
                nodes: inventory.nodesPayload
            })
            const snap = res?.data
            if (!snap) throw new Error('Could not start bulk pinned-query test.')
            const tracked = {
                jobId: snap.jobId,
                mode,
                snapshotMap,
                appliedKeys: new Set(),
                skippedRemoved: [],
                skippedEdited: []
            }
            applyNewPasses(snap, tracked)
            setJob(snap)
            if (snap.status === 'running') {
                saveTrackedJob(chatflowId, tracked)
                pollTimerRef.current = setTimeout(() => pollJob(chatflowId, tracked), POLL_INTERVAL_MS)
            }
        } catch (err) {
            setError(messageFrom(err))
        } finally {
            setStarting(false)
        }
    }

    const handleCancel = async () => {
        if (!chatflowId || !job?.jobId || cancelling) return
        setCancelling(true)
        try {
            const res = await pinnedQueriesApi.cancelBulkPinnedTest(chatflowId, job.jobId)
            const snap = res?.data
            const tracked = loadTrackedJob(chatflowId)
            if (snap && tracked) applyNewPasses(snap, tracked)
            if (snap) setJob(snap)
            if (pollTimerRef.current) clearTimeout(pollTimerRef.current)
            if (snap && snap.status === 'running' && tracked) {
                pollTimerRef.current = setTimeout(() => pollJob(chatflowId, tracked), POLL_INTERVAL_MS)
            } else {
                clearTrackedJob(chatflowId)
            }
        } catch (err) {
            setError(messageFrom(err))
        } finally {
            setCancelling(false)
        }
    }

    const handleOpenPin = (nodeId, pinId) => {
        if (typeof onClose === 'function') onClose()
        if (typeof onOpenPin === 'function') onOpenPin({ nodeId, pinId })
    }

    const selectedItems = mode === 'all' ? inventory.items : inventory.items.filter((i) => i.untested)
    const localUnique = useMemo(() => previewUniqueCount(selectedItems), [selectedItems])
    const displaySelectedCount = plan ? plan.runnablePins : selectedItems.length
    const displayUniqueCount = plan ? plan.uniqueQueries : localUnique
    const displayNeedsSample = plan ? plan.needsSampleCount : 0

    const summaryLine =
        inventory.totalPins === 0
            ? 'No pinned queries in this harness yet.'
            : inventory.untestedPins === 0
            ? `All ${inventory.totalPins} pinned ${inventory.totalPins === 1 ? 'query is' : 'queries are'} tested.`
            : `${inventory.totalPins} pinned ${inventory.totalPins === 1 ? 'query' : 'queries'} across ${inventory.specialistCount} ${
                  inventory.specialistCount === 1 ? 'specialist' : 'specialists'
              } · ${inventory.untestedPins} untested`

    const isRunning = job?.status === 'running'
    const isFinished = job && job.status !== 'running'

    const needsSampleRows = useMemo(() => (job?.results || []).filter((r) => r.outcome === 'needs-sample-inputs'), [job?.results])
    const failedRows = useMemo(() => (job?.results || []).filter((r) => r.outcome === 'failed'), [job?.results])

    const progressPct =
        job && job.totalGroups > 0 ? Math.min(100, Math.round((job.completedGroups / job.totalGroups) * 100)) : isRunning ? 0 : 100

    return (
        <Box data-testid='bulk-pinned-query-test' sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {error && (
                <Alert severity='error' onClose={() => setError('')}>
                    {error}
                </Alert>
            )}

            {!job && (
                <>
                    <Typography variant='body2' color='text.secondary'>
                        {summaryLine}
                    </Typography>

                    {inventory.totalPins > 0 && (
                        <>
                            <RadioGroup value={mode} onChange={(e) => setMode(e.target.value)}>
                                <FormControlLabel
                                    value='untested'
                                    disabled={inventory.untestedPins === 0}
                                    control={<Radio size='small' />}
                                    label={`Test untested only (${inventory.untestedPins})`}
                                />
                                <FormControlLabel
                                    value='all'
                                    control={<Radio size='small' />}
                                    label={`Re-test all (${inventory.totalPins})`}
                                />
                            </RadioGroup>

                            <Typography variant='caption' color='text.secondary'>
                                {`${displaySelectedCount} ${mode === 'untested' ? 'untested ' : ''}${
                                    displaySelectedCount === 1 ? 'pin' : 'pins'
                                } (${displayUniqueCount} unique ${displayUniqueCount === 1 ? 'query' : 'queries'})${
                                    displayNeedsSample > 0 ? ` · ${displayNeedsSample} need sample inputs` : ''
                                }`}
                            </Typography>
                            {displayNeedsSample > 0 && (
                                <Typography variant='caption' color='text.secondary'>
                                    Harness Prime can suggest sample dates, numbers, and booleans when the test starts.
                                </Typography>
                            )}
                        </>
                    )}

                    {!chatflowId && <Alert severity='info'>Save the harness first so the test can use this canvas.</Alert>}

                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, pt: 0.5 }}>
                        <Button
                            variant='contained'
                            disabled={
                                !chatflowId ||
                                starting ||
                                inventory.totalPins === 0 ||
                                (mode === 'untested' && inventory.untestedPins === 0)
                            }
                            onClick={handleStart}
                        >
                            {inventory.untestedPins > 0 ? 'Test pinned queries' : 'Re-test all pinned queries'}
                            {inventory.untestedPins > 0 && (
                                <Chip
                                    size='small'
                                    label={`${inventory.untestedPins} untested`}
                                    sx={{ ml: 1, height: 20, fontSize: '0.7rem', bgcolor: 'rgba(255,255,255,0.2)', color: 'inherit' }}
                                />
                            )}
                        </Button>
                    </Box>
                </>
            )}

            {isRunning && (
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                    <Typography variant='body2' fontWeight={500}>
                        {`Testing ${job.completedGroups} of ${job.totalGroups} unique ${job.totalGroups === 1 ? 'query' : 'queries'} · ${
                            job.completedPins
                        } of ${job.totalPins} ${job.totalPins === 1 ? 'pin' : 'pins'}`}
                    </Typography>
                    <LinearProgress variant='determinate' value={progressPct} />
                    <Stack direction='row' spacing={1} flexWrap='wrap'>
                        <Chip size='small' color='success' variant='outlined' label={`Passed (${job.counts.passed})`} />
                        <Chip
                            size='small'
                            color='warning'
                            variant='outlined'
                            label={`Needs sample inputs (${job.counts.needsSampleInputs})`}
                        />
                        <Chip size='small' color='error' variant='outlined' label={`Failed (${job.counts.failed})`} />
                    </Stack>
                    <Box>
                        <Button variant='outlined' color='error' size='small' disabled={cancelling} onClick={handleCancel}>
                            {cancelling ? 'Cancelling…' : 'Cancel'}
                        </Button>
                    </Box>
                </Box>
            )}

            {isFinished && (
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <Alert severity={job.counts.failed > 0 || job.status === 'incomplete' ? 'warning' : 'success'}>
                        <Typography variant='body2' fontWeight={600}>
                            {`${job.counts.passed} passed · ${job.counts.needsSampleInputs} need sample inputs · ${
                                job.counts.failed
                            } failed${job.counts.cancelled > 0 ? ` · ${job.counts.cancelled} cancelled` : ''}`}
                        </Typography>
                        {job.message && (
                            <Typography variant='caption' display='block' sx={{ mt: 0.5 }}>
                                {job.message}
                            </Typography>
                        )}
                        <Typography variant='caption' display='block' sx={{ mt: 0.5 }}>
                            Save harness: results are on the canvas and are kept when the harness is saved.
                        </Typography>
                    </Alert>

                    {skippedEdited.length > 0 && (
                        <Alert severity='info'>
                            {skippedEdited.map((s) => `${s.purpose || s.pinName}: Edited while testing — not overwritten`).join(' · ')}
                        </Alert>
                    )}

                    {skippedRemoved.length > 0 && (
                        <Alert severity='info'>
                            {skippedRemoved.map((s) => `${s.purpose || s.pinName}: Removed while testing`).join(' · ')}
                        </Alert>
                    )}

                    {needsSampleRows.length > 0 && (
                        <Box>
                            <Typography variant='subtitle2' sx={{ mb: 1 }}>
                                Needs sample inputs ({needsSampleRows.length})
                            </Typography>
                            <Stack spacing={1}>
                                {needsSampleRows.map((row) => {
                                    const meta = itemByKey.get(`${row.nodeId}:${row.pinId}`)
                                    return (
                                        <Box
                                            key={`${row.nodeId}:${row.pinId}`}
                                            sx={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'space-between',
                                                gap: 1.5,
                                                p: 1,
                                                borderRadius: 1,
                                                border: '1px solid',
                                                borderColor: 'divider'
                                            }}
                                        >
                                            <Box sx={{ minWidth: 0 }}>
                                                <Typography variant='body2' fontWeight={500} noWrap>
                                                    {`${meta?.specialistLabel || 'Not connected to a specialist'} · ${
                                                        row.purpose || row.pinName
                                                    }`}
                                                </Typography>
                                                <Typography variant='caption' color='text.secondary'>
                                                    Missing parameters: {(row.missingParams || []).join(', ')}
                                                </Typography>
                                            </Box>
                                            <Button size='small' variant='outlined' onClick={() => handleOpenPin(row.nodeId, row.pinId)}>
                                                Open pin
                                            </Button>
                                        </Box>
                                    )
                                })}
                            </Stack>
                        </Box>
                    )}

                    {failedRows.length > 0 && (
                        <Box>
                            <Typography variant='subtitle2' sx={{ mb: 1 }}>
                                Failed ({failedRows.length})
                            </Typography>
                            <Stack spacing={1}>
                                {failedRows.map((row) => {
                                    const meta = itemByKey.get(`${row.nodeId}:${row.pinId}`)
                                    return (
                                        <Box
                                            key={`${row.nodeId}:${row.pinId}`}
                                            sx={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'space-between',
                                                gap: 1.5,
                                                p: 1,
                                                borderRadius: 1,
                                                border: '1px solid',
                                                borderColor: 'divider'
                                            }}
                                        >
                                            <Box sx={{ minWidth: 0 }}>
                                                <Typography variant='body2' fontWeight={500} noWrap>
                                                    {`${meta?.specialistLabel || 'Not connected to a specialist'} · ${
                                                        row.purpose || row.pinName
                                                    }`}
                                                </Typography>
                                                <Typography variant='caption' color='error.main'>
                                                    {messageFrom({ message: row.error || 'The test failed.' })}
                                                </Typography>
                                            </Box>
                                            <Button size='small' variant='outlined' onClick={() => handleOpenPin(row.nodeId, row.pinId)}>
                                                Open pin
                                            </Button>
                                        </Box>
                                    )
                                })}
                            </Stack>
                        </Box>
                    )}

                    <Box>
                        <Button
                            variant='outlined'
                            size='small'
                            onClick={() => {
                                setJob(null)
                                setSkippedRemoved([])
                                setSkippedEdited([])
                            }}
                        >
                            Back to options
                        </Button>
                    </Box>
                </Box>
            )}
        </Box>
    )
}

BulkPinnedQueryTest.propTypes = {
    dialogProps: PropTypes.object,
    onClose: PropTypes.func
}
