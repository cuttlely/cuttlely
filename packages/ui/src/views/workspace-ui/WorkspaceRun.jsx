import { useEffect, useState } from 'react'
import { Alert, Box, Button, Chip, List, ListItemButton, ListItemText, Paper, Stack, Typography } from '@mui/material'
import { Link, useSearchParams } from 'react-router-dom'
import PropTypes from 'prop-types'
import { useAuth } from '@/hooks/useAuth'
import harnesses from '@/api/harnesses'
import chatflows from '@/api/chatflows'
import client from '@/api/client'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { formatListDateTime } from '@/utils/formatDate'
import HarnessRunTrace, { QueryRows, questionFromInputPreview } from '@/views/chatmessage/HarnessRunTrace'
import { analystStepView } from '../../../../../packages/harness/trace.mjs'
import PublishCheck from '@/views/canvas/PublishCheck'
import { teamRunPath } from './navigation'
import { WorkspacePanel } from './WorkspaceHome'

function useResource(loader, first, second) {
    const [state, setState] = useState(null)
    useEffect(() => {
        if (!first || second === null) return
        let active = true
        loader(first, second).then(
            ({ data }) => {
                if (active) setState({ first, second, data })
            },
            () => {
                if (active) setState({ first, second, failed: true })
            }
        )
        return () => {
            active = false
        }
    }, [loader, first, second])
    return state?.first === first && state?.second === second ? state : null
}

const runTools = (run) => (run?.trace?.specialists || []).flatMap((specialist) => specialist.tools || [])
const runSources = (run) => (run?.trace?.specialists || []).flatMap((specialist) => specialist.sources || [])
const statusLabel = (status) => status?.replaceAll('_', ' ') || 'Unavailable'
const canvasPath = (id) => `/harnesscanvas/${encodeURIComponent(id)}`
const checkPath = (id) => `/workspace/anchor/check/${encodeURIComponent(id)}`

function RunEvidence({ run }) {
    const queries = runTools(run).filter((tool) => tool.pinned || tool.sqlHash)
    const sources = runSources(run)
    const trusted = run.trace?.handoff?.reason === 'trustedOutput'
    return (
        <WorkspacePanel title='Anchor evidence'>
            <Stack spacing={1.25}>
                <Typography variant='body2'>
                    Trusted output contract evidence · {trusted ? 'Trusted output recorded' : 'Unavailable'}
                </Typography>
                {sources.map((source, index) => (
                    <Typography variant='body2' key={`${source.name}:${index}`}>
                        Source · {source.name || source.title || 'Recorded source'}
                    </Typography>
                ))}
                {queries.map((tool, index) => (
                    <Box key={`${tool.name}:${index}`}>
                        <Typography variant='subtitle2'>
                            {tool.pinned ? 'Saved query' : 'Analyst query'} · {tool.pinned?.name || tool.name}
                        </Typography>
                        <Typography variant='body2' color='text.secondary'>
                            {[
                                tool.status ? statusLabel(tool.status) : '',
                                tool.pinned?.version != null ? `version ${tool.pinned.version}` : '',
                                tool.pinned?.rowCount != null ? `${tool.pinned.rowCount} rows` : '',
                                tool.pinned?.columnsChanged ? 'columns changed' : ''
                            ]
                                .filter(Boolean)
                                .join(' · ') || 'Execution details unavailable'}
                        </Typography>
                    </Box>
                ))}
                {!queries.length && !sources.length && (
                    <Typography color='text.secondary'>No source evidence was recorded for this run.</Typography>
                )}
            </Stack>
        </WorkspacePanel>
    )
}
RunEvidence.propTypes = { run: PropTypes.object.isRequired }

function AnalystChart({ view }) {
    if (view.columns.length !== 2 || view.rows.length < 2 || view.rows.length > 12) return null
    const categories = view.rows.map(([category]) => category)
    const values = view.rows.map(([, value]) => (value?.trim() ? Number(value) : NaN))
    if (new Set(categories).size !== categories.length || values.some((value) => !Number.isFinite(value))) return null
    return (
        <Box sx={{ mb: 1 }} aria-label={`${view.columns[1]} by ${view.columns[0]} for the displayed rows`}>
            <ResponsiveContainer width='100%' height={Math.max(154, 34 * categories.length + 48)}>
                <BarChart layout='vertical' data={categories.map((category, index) => ({ category, value: values[index] }))}>
                    <CartesianGrid strokeDasharray='3 3' />
                    <XAxis type='number' tick={{ fill: 'currentColor', fontSize: 11 }} />
                    <YAxis type='category' dataKey='category' width={116} tick={{ fill: 'currentColor', fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey='value' name={view.columns[1]} fill='#b45309' isAnimationActive={false} />
                </BarChart>
            </ResponsiveContainer>
        </Box>
    )
}
AnalystChart.propTypes = { view: PropTypes.object.isRequired }

function AnalystResults({ run }) {
    const question = questionFromInputPreview(run.inputPreview)
    const views = runTools(run)
        .map((tool) => ({ tool, view: analystStepView(tool) }))
        .filter(({ view }) => view)
    return (
        <WorkspacePanel title='Analyst results'>
            {run.inputPreview && (
                <Typography variant='subtitle1' sx={{ mb: 1 }}>
                    {run.inputPreview}
                </Typography>
            )}
            {views.map(({ tool, view }, index) => (
                <Box key={`${tool.name}:${index}`} sx={{ mb: 2 }}>
                    <Typography variant='subtitle2'>{tool.pinned?.name || tool.name}</Typography>
                    <Box
                        sx={{
                            display: 'grid',
                            gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'repeat(auto-fit, minmax(min(230px, 100%), 1fr))' },
                            gap: 1.5
                        }}
                    >
                        <AnalystChart view={view} />
                        <Box sx={{ minWidth: 0 }}>
                            <QueryRows view={view} question={question} sql={tool.sql} sqlTruncated={tool.sqlTruncated} />
                        </Box>
                    </Box>
                </Box>
            ))}
            {views.length === 0 && <Typography color='text.secondary'>This run has no recorded Analyst result table.</Typography>}
        </WorkspacePanel>
    )
}
AnalystResults.propTypes = { run: PropTypes.object.isRequired }

function DraftCheck({ canvasId }) {
    const flow = useResource(chatflows.getSpecificChatflow, canvasId)
    if (flow?.failed || (flow?.data && flow.data.type !== 'HARNESS'))
        return <Alert severity='error'>This team canvas is unavailable.</Alert>
    if (!flow?.data) return <Typography role='status'>Loading team…</Typography>
    return (
        <WorkspacePanel title={`${flow.data.name} · Live and Draft checks`}>
            <Button component={Link} to={canvasPath(canvasId)} sx={{ mb: 1 }}>
                Open Studio draft
            </Button>
            <PublishCheck chatflowId={canvasId} flowType='HARNESS' sourceTitle={flow.data.name} />
        </WorkspacePanel>
    )
}
DraftCheck.propTypes = { canvasId: PropTypes.string.isRequired }

function TeamRuns({ area, name, runId }) {
    const [, setQuery] = useSearchParams()
    const [downloadError, setDownloadError] = useState(null)
    const { hasPermission } = useAuth()
    const team = useResource(harnesses.getHarness, name)
    const history = useResource(harnesses.listRuns, name)
    const selected = useResource(harnesses.getRun, name, runId)
    const run = selected?.data
    const finished = run && !['queued', 'running'].includes(run.status)
    const result = useResource(harnesses.getRunResult, name, finished ? runId : null)
    const row = team?.data
    const id = run?.canvas?.id || row?.chatflowId
    const canTry = hasPermission('chatflows:create,chatflows:update,agentflows:create')
    const hasEvidence =
        run &&
        (runSources(run).length > 0 ||
            runTools(run).some((tool) => tool.pinned || tool.sqlHash) ||
            run.trace?.handoff?.reason === 'trustedOutput')
    const evidence = run && <RunEvidence run={run} />
    const sideEvidence = area === 'chromata' && hasEvidence
    const artifacts = (result?.data?.result?.artifacts || []).filter((item) => /^\/api\/v1\/harnesses\//.test(item?.downloadUrl || ''))
    const answer = result?.data?.result?.text || run?.textPreview
    const download = async (item) => {
        setDownloadError(null)
        try {
            const { data } = await client.get(item.downloadUrl.slice('/api/v1'.length), { responseType: 'blob' })
            const url = URL.createObjectURL(data)
            const link = document.createElement('a')
            link.href = url
            link.download = item.name || 'run-artifact'
            link.click()
            window.setTimeout(() => URL.revokeObjectURL(url), 1000)
        } catch {
            setDownloadError(run.id)
        }
    }
    if (team?.failed || row?.orphaned) return <Alert severity='error'>This team is unavailable in the current workspace.</Alert>

    return (
        <Stack spacing={2}>
            <Stack direction='row' sx={{ flexWrap: 'wrap', gap: 1 }}>
                {id && (
                    <Button component={Link} to={canvasPath(id)}>
                        Open Studio canvas
                    </Button>
                )}
                {id && (
                    <Button component={Link} to={checkPath(id)}>
                        Live and Draft checks
                    </Button>
                )}
                {canTry && id && (
                    <Button component={Link} to={canvasPath(id)} state={{ openChat: true }}>
                        {area === 'grasp' ? 'Open Analyst in Try' : 'Try this team'}
                    </Button>
                )}
                {run && area !== 'chromata' && (
                    <Button component={Link} to={teamRunPath(name, run.id)}>
                        Open source run
                    </Button>
                )}
                {hasEvidence && area !== 'anchor' && (
                    <Button component={Link} to={teamRunPath(name, run.id, 'anchor')}>
                        Open Anchor evidence
                    </Button>
                )}
                {run && area !== 'grasp' && runTools(run).some(analystStepView) && (
                    <Button component={Link} to={teamRunPath(name, run.id, 'grasp')}>
                        Open Analyst results
                    </Button>
                )}
            </Stack>
            <Box
                sx={{
                    display: 'grid',
                    gap: 2,
                    gridTemplateColumns: {
                        xs: 'minmax(0, 1fr)',
                        md: 'minmax(180px, 1fr) minmax(0, 2.65fr)',
                        ...(sideEvidence && { lg: 'minmax(170px, 1fr) minmax(0, 2.6fr) minmax(180px, 1.2fr)' })
                    },
                    alignItems: 'start'
                }}
            >
                <WorkspacePanel title='Recent runs'>
                    {history?.failed && <Alert severity='error'>Run history is unavailable.</Alert>}
                    {!history && <Typography role='status'>Loading runs…</Typography>}
                    {history?.data?.length === 0 && <Typography color='text.secondary'>No saved runs yet.</Typography>}
                    <List disablePadding sx={{ maxHeight: { xs: 180, md: '65vh' }, overflow: 'auto' }}>
                        {history?.data?.map((item) => (
                            <ListItemButton
                                key={item.id}
                                selected={item.id === runId}
                                aria-current={item.id === runId ? 'true' : undefined}
                                onClick={() => setQuery({ run: item.id })}
                                sx={{ borderRadius: 2 }}
                            >
                                <ListItemText
                                    primary={item.inputPreview || formatListDateTime(item.startedAt)}
                                    secondary={`${statusLabel(item.status)} · ${formatListDateTime(item.startedAt)}`}
                                    sx={{ overflowWrap: 'anywhere' }}
                                />
                            </ListItemButton>
                        ))}
                    </List>
                </WorkspacePanel>
                <Stack spacing={2} sx={{ minWidth: 0 }}>
                    {!runId && <Typography color='text.secondary'>Select a run to see its outcome.</Typography>}
                    {selected?.failed && <Alert severity='warning'>This run is unavailable.</Alert>}
                    {runId && !selected && <Typography role='status'>Loading selected run…</Typography>}
                    {run && (
                        <>
                            <WorkspacePanel title='Run outcome'>
                                <Stack direction='row' sx={{ flexWrap: 'wrap', gap: 1, mb: 1 }}>
                                    <Chip label={`Run · ${statusLabel(run.status)}`} />
                                    <Chip variant='outlined' label={run.mode === 'agent' ? 'Agent Mode' : 'Router Mode'} />
                                    <Chip variant='outlined' label={`Source · ${run.source}`} />
                                    {run.canvas?.edition && (
                                        <Chip variant='outlined' label={`Canvas · ${run.canvas.edition === 'draft' ? 'Draft' : 'Live'}`} />
                                    )}
                                </Stack>
                                {run.error && <Alert severity='error'>{run.error.message || run.error.code}</Alert>}
                                {answer && (
                                    <Paper component='section' variant='outlined' sx={{ p: 1.5, mt: 1 }}>
                                        <Typography variant='subtitle2'>Answer</Typography>
                                        <Typography sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{answer}</Typography>
                                    </Paper>
                                )}
                                {downloadError === run.id && <Alert severity='warning'>This download is unavailable.</Alert>}
                                {artifacts.length > 0 && (
                                    <Stack direction='row' sx={{ flexWrap: 'wrap', gap: 1, mt: 1 }}>
                                        {artifacts.map((item) => (
                                            <Button key={item.downloadUrl} onClick={() => download(item)}>
                                                {item.name || 'Download artifact'}
                                            </Button>
                                        ))}
                                    </Stack>
                                )}
                            </WorkspacePanel>
                            {area === 'grasp' && <AnalystResults run={run} />}
                            {!sideEvidence && (hasEvidence || area === 'anchor') && evidence}
                            {area === 'chromata' && run.trace?.route && (
                                <HarnessRunTrace trace={run.trace} question={questionFromInputPreview(run.inputPreview)} />
                            )}
                            {area === 'chromata' && !run.trace?.route && run.agents?.length > 0 && (
                                <WorkspacePanel title='Specialist activity'>
                                    {run.agents.map((agent, index) => (
                                        <Typography key={`${agent.name}:${index}`}>
                                            {agent.name} · {statusLabel(agent.status)}
                                        </Typography>
                                    ))}
                                </WorkspacePanel>
                            )}
                        </>
                    )}
                </Stack>
                {sideEvidence && <Box sx={{ gridColumn: { md: '2', lg: 'auto' } }}>{evidence}</Box>}
            </Box>
        </Stack>
    )
}

TeamRuns.propTypes = { area: PropTypes.string.isRequired, name: PropTypes.string.isRequired, runId: PropTypes.string }

export default function WorkspaceRun({ area, name, canvasId, runId }) {
    return canvasId ? <DraftCheck canvasId={canvasId} /> : <TeamRuns area={area} name={name} runId={runId} />
}
WorkspaceRun.propTypes = { area: PropTypes.string.isRequired, name: PropTypes.string, canvasId: PropTypes.string, runId: PropTypes.string }
