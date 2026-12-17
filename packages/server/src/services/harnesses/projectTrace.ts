import type { Request } from 'express'
import { accessData } from '../accessKeys/data'
import { recheckProject } from '../accessKeys/projects'
import { AppError } from '../accessKeys/errors'
import { portableSnapshot } from '../flow-drafts'
import harnesses from './index'

const count = (n: unknown) => (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null)
const items = (v: unknown, limit: number): any[] => (Array.isArray(v) ? v.slice(0, limit) : [])
const identifier = (v: unknown) =>
    typeof v === 'string' && /^[A-Za-z_][A-Za-z0-9_-]{0,120}$/.test(v) && !/^(?:ctu_|sk-|npm_|ghp_|rnd_)/i.test(v) ? v : null
const stage = (row: any) => ({
    status: ['queued', 'running', 'done', 'completed', 'failed', 'skipped', 'cancelled', 'pending', 'interrupted', 'timeout'].includes(
        row?.status
    )
        ? row.status
        : 'unknown',
    ms: count(row?.ms)
})
const unavailable = () => new AppError(404, 'Harness run unavailable.')

// Project only operational metadata from caller-scoped history. Never expose
// internal diagnostics, previews, route text, tool payloads or provider errors.
export async function projectTrace(req: Request) {
    const { id, runId, kind } = req.params
    const workspaceId = req.user?.activeWorkspaceId
    if (!workspaceId || kind !== 'harness' || !/^run_[a-zA-Z0-9-]{8,80}$/.test(runId)) throw unavailable()
    return (await accessData()).transaction(async (manager) => {
        const { flow } = await portableSnapshot(workspaceId, id, manager)
        if (flow.type !== 'HARNESS') throw unavailable()
        const apiKeyId = await recheckProject(req, manager, 'project:trace', flow)
        const run = await harnesses.getRun(flow.name, runId, workspaceId, { apiKeyId })
        if (
            run?.id !== runId ||
            run.harness !== flow.name ||
            run.canvas?.id !== id ||
            run.canvas.edition !== 'live' ||
            !['queued', 'running', 'succeeded', 'failed', 'completed_with_errors', 'cancelled'].includes(run.status)
        )
            throw unavailable()
        const failures: { code: string; step?: number }[] = []
        const route = { ...stage(run.trace?.route), steps: items(run.trace?.route?.steps, 256).length }
        if (route.status === 'failed') failures.push({ code: 'route_failed' })
        const specialists = items(run.trace?.specialists, 64).map((row, step) => {
            const tools = items(row?.tools, 64).map((tool) => ({ name: identifier(tool?.name), ...stage(tool) }))
            if (tools.some((t) => t.status === 'failed')) failures.push({ code: 'tool_failed', step })
            if (['failed', 'interrupted', 'timeout'].includes(row?.status)) failures.push({ code: 'specialist_failed', step })
            return { name: identifier(row?.name), ...stage(row), tools }
        })
        const code = run.error?.code
        if (run.status === 'cancelled') failures.push({ code: 'cancelled' })
        else if (['timeout', 'harness_timeout', 'deadline_exceeded'].includes(code)) failures.push({ code: 'timeout' })
        else if (['interrupted', 'server_stopped', 'aborted'].includes(code)) failures.push({ code: 'interrupted' })
        else if (['validation_failed', 'invalid_output'].includes(code)) failures.push({ code: 'validation_failed' })
        else if (run.trace?.truncated || (!failures.length && ['failed', 'completed_with_errors'].includes(run.status)))
            failures.push({ code: 'incomplete' })
        return {
            kind: 'HARNESS',
            id,
            runId,
            status: run.status,
            durationMs: count(run.latencyMs),
            tokens: { prompt: count(run.tokens?.prompt), completion: count(run.tokens?.completion) },
            route,
            specialists,
            failures
        }
    })
}
