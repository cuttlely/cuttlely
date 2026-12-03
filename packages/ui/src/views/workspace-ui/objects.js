import { useEffect, useState } from 'react'
import { useSelector } from 'react-redux'
import { useAuth } from '@/hooks/useAuth'
import chatflows from '@/api/chatflows'
import evaluations from '@/api/evaluations'
import etl from '@/api/etl'
import harnesses from '@/api/harnesses'
import { teamRunPath } from './navigation'

const listParams = { page: 1, limit: 12 }
const sources = [
    {
        permission: 'chatflows:view',
        load: harnesses.listHarnesses,
        kind: 'Agent team',
        withRuns: true,
        path: (row) => row.chatflowId && `/harnesscanvas/${encodeURIComponent(row.chatflowId)}`
    },
    {
        permission: 'chatflows:view',
        load: () => chatflows.getAllChatflows(listParams),
        kind: 'Chatflow',
        path: (row) => `/canvas/${encodeURIComponent(row.id)}`
    },
    {
        permission: 'agentflows:view',
        load: () => chatflows.getAllAgentflows('MULTIAGENT', listParams),
        kind: 'Legacy agentflow',
        path: (row) => `/agentcanvas/${encodeURIComponent(row.id)}`
    },
    {
        permission: 'agentflows:view',
        load: () => chatflows.getAllAgentflows('AGENTFLOW', listParams),
        kind: 'Agentflow',
        path: (row) => `/v2/agentcanvas/${encodeURIComponent(row.id)}`
    },
    {
        permission: 'chatflows:view',
        load: etl.listPipelines,
        kind: 'ETL pipeline',
        path: (row) => `/etlcanvas/${encodeURIComponent(row.id)}`
    },
    {
        permission: 'evaluations:view',
        load: () => evaluations.getAllEvaluations(listParams),
        kind: 'Evaluation',
        path: (row) => `/evaluation_results/${encodeURIComponent(row.id)}`
    }
]

export function useWorkspaceObjects(requested, includeRuns = false) {
    const { hasPermission } = useAuth()
    const workspace = useSelector((state) => state.auth.user?.activeWorkspaceId)
    const user = useSelector((state) => state.auth.user?.id)
    const allowed = sources.map(({ permission }) => Number(hasPermission(permission))).join('')
    const scope = `${user}:${workspace}:${allowed}`
    const [snapshot, setSnapshot] = useState(null)
    const current = snapshot?.scope === scope ? snapshot : null

    useEffect(() => {
        if (!requested || !workspace || !user) return
        let active = true
        const selected = sources.filter((_, index) => allowed[index] === '1')
        Promise.allSettled(
            selected.map(async ({ load, kind, path, withRuns }) => {
                const { data } = await load()
                const rows = Array.isArray(data) ? data : data?.data || []
                const objects = rows
                    .filter((row) => row?.name)
                    .map((row) => ({
                        name: row.name,
                        kind,
                        path: path(row),
                        date: row.updatedDate || row.updatedAt || row.runDate || row.createdDate
                    }))
                    .filter((row) => row.path)
                if (!includeRuns || !withRuns) return objects
                const teams = rows
                    .filter((row) => row.name && !row.incomplete && !row.orphaned)
                    .sort((first, second) => (Date.parse(second.updatedAt) || 0) - (Date.parse(first.updatedAt) || 0))
                    .slice(0, 6)
                const runHistory = await Promise.allSettled(teams.map(({ name }) => harnesses.listRuns(name)))
                return [
                    ...objects,
                    ...runHistory.flatMap((result) =>
                        result.status === 'fulfilled'
                            ? result.value.data.slice(0, 4).map((run) => ({
                                  name: run.harness,
                                  kind: `Run · ${run.status.replaceAll('_', ' ')}`,
                                  path: teamRunPath(run.harness, run.id),
                                  date: run.finishedAt || run.startedAt
                              }))
                            : []
                    )
                ]
            })
        ).then((results) => {
            if (!active) return
            const rows = results.flatMap((result) => (result.status === 'fulfilled' ? result.value : []))
            rows.sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0))
            setSnapshot({ scope, rows, partial: results.some((result) => result.status === 'rejected') })
        })
        return () => {
            active = false
        }
    }, [requested, scope, allowed, workspace, user, includeRuns])

    return { rows: current?.rows || [], partial: current?.partial, loading: Boolean(requested && workspace && !current) }
}
