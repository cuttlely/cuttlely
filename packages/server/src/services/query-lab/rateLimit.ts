import type { DataSource } from 'typeorm'
import type { RequestHandler } from 'express'
import { rateLimit } from 'express-rate-limit'
import { randomUUID } from 'node:crypto'
import { claimHarnessRequest, type SharedRateKind } from '../harnesses/sharedRateLimit'
import { harnessRateKey } from '../harnesses/apiAccess'
import { QueryLabError } from './types'

export const QUERY_LAB_RATE_KINDS = ['ql_conf', 'ql_cat', 'ql_ref', 'ql_model', 'ql_sync'] as const satisfies readonly SharedRateKind[]

export async function claimQueryLabRequest(data: DataSource, kind: (typeof QUERY_LAB_RATE_KINDS)[number], caller: string, limit: number) {
    return claimHarnessRequest(data, kind, caller, limit)
}

function actorKey(req: any): string {
    return `${String(req.user?.activeWorkspaceId || 'none')}:${harnessRateKey(req)}`
}

const sharedLocalLimiters = new Map<string, RequestHandler>()

export function queryLabRateLimit(
    kind: (typeof QUERY_LAB_RATE_KINDS)[number],
    max: number,
    keyFor: (req: any) => string = actorKey
): RequestHandler {
    const shareKey = keyFor === actorKey ? `${kind}:${max}` : null
    let local = shareKey ? sharedLocalLimiters.get(shareKey) : undefined
    if (!local) {
        local = rateLimit({
            windowMs: 60_000,
            max,
            standardHeaders: true,
            legacyHeaders: false,
            keyGenerator: keyFor,
            message: { statusCode: 429, success: false, code: 'QL_RATE_LIMIT', message: 'Query Lab request limit reached.' }
        })
        if (shareKey) sharedLocalLimiters.set(shareKey, local)
    }
    return (req, res, next) => {
        const replicas = Math.max(1, Number.parseInt(process.env.CUTTLELY_API_KEY_INSTANCES || '1', 10) || 1)
        if (replicas === 1) return local(req, res, next)
        void (async () => {
            const { getRunningExpressApp } = await import('../../utils/getRunningExpressApp')
            const data = getRunningExpressApp().AppDataSource
            if (data.options.type !== 'postgres') {
                res.status(503).json({
                    statusCode: 503,
                    success: false,
                    code: 'QL_ADMISSION_UNAVAILABLE',
                    message: 'Query Lab shared admission is unavailable.'
                })
                return
            }
            const result = await claimQueryLabRequest(data, kind, keyFor(req), max)
            res.setHeader('RateLimit-Remaining', String(result.remaining))
            if (!result.accepted) {
                res.setHeader('Retry-After', String(result.resetSeconds))
                res.status(429).json({
                    statusCode: 429,
                    success: false,
                    code: 'QL_RATE_LIMIT',
                    message: 'Query Lab request limit reached.'
                })
                return
            }
            next()
        })().catch(() =>
            res.status(503).json({
                statusCode: 503,
                success: false,
                code: 'QL_ADMISSION_UNAVAILABLE',
                message: 'Query Lab shared admission is unavailable.'
            })
        )
    }
}

const refreshBudget = queryLabRateLimit('ql_ref', 6, (req) => {
    const credential = typeof req.body?.credentialId === 'string' ? req.body.credentialId.slice(0, 128) : 'none'
    return `${actorKey(req)}:credential:${credential}`
})

export const queryLabModelRateLimit: RequestHandler = queryLabRateLimit('ql_model', 6)

export const queryLabRefreshRateLimit: RequestHandler = (req, res, next) => {
    if (req.body?.refresh !== true) return next()
    refreshBudget(req, res, next)
}

type LeaseInput = {
    workspaceId: string
    actorKey: string
    chatflowId: string
    credentialId?: string
    kind: 'catalog' | 'model'
    workspaceCap: number
    actorHarnessCap: number
    processCap?: number
    credentialCap?: number
}

const localLeases = new Map<string, LeaseInput>()
const processLeases = new Map<string, LeaseInput['kind']>()

function acquireProcessSlot(kind: LeaseInput['kind'], processCap?: number): () => void {
    if (processCap === undefined) return () => undefined
    let active = 0
    for (const k of processLeases.values()) {
        if (k === kind) active += 1
    }
    if (active >= processCap) busy()
    const id = randomUUID()
    processLeases.set(id, kind)
    let released = false
    return () => {
        if (released) return
        released = true
        processLeases.delete(id)
    }
}

function lockNamespace(input: LeaseInput): string {
    return `${input.workspaceId}:${input.kind}`
}

function busy(): never {
    throw new QueryLabError(503, 'QL_BUSY', 'Query Lab is busy. Try again shortly.', { retryable: true })
}

function localAdmission(input: LeaseInput): () => void {
    const current = [...localLeases.values()].filter((item) => item.workspaceId === input.workspaceId && item.kind === input.kind)
    if (current.length >= input.workspaceCap) busy()
    if (current.filter((item) => item.actorKey === input.actorKey && item.chatflowId === input.chatflowId).length >= input.actorHarnessCap)
        busy()
    if (
        input.credentialId &&
        input.credentialCap !== undefined &&
        current.filter((item) => item.credentialId === input.credentialId).length >= input.credentialCap
    )
        busy()
    const id = randomUUID()
    localLeases.set(id, input)
    return () => localLeases.delete(id)
}

async function sharedAdmission(data: DataSource, input: LeaseInput) {
    const id = randomUUID()
    const runner = data.createQueryRunner()
    try {
        await runner.connect()
        await runner.startTransaction()
        // PostgreSQL derives the advisory-lock integer from non-secret workspace and
        // operation identifiers. Actor and credential keys never become lock material.
        await runner.query('SELECT pg_advisory_xact_lock(pg_catalog.hashtextextended($1, 0))', [lockNamespace(input)])
        await runner.query('DELETE FROM query_lab_lease WHERE "expiresAt" <= clock_timestamp()')
        const [counts] = await runner.query(
            `SELECT count(*)::integer AS workspace_count,
                count(*) FILTER (WHERE "actorKey" = $3 AND "chatflowId" = $4)::integer AS actor_count,
                count(*) FILTER (WHERE "credentialId" = $5)::integer AS credential_count
             FROM query_lab_lease
             WHERE "workspaceId" = $1 AND kind = $2 AND "expiresAt" > clock_timestamp()`,
            [input.workspaceId, input.kind, input.actorKey, input.chatflowId, input.credentialId || null]
        )
        if (
            Number(counts.workspace_count) >= input.workspaceCap ||
            Number(counts.actor_count) >= input.actorHarnessCap ||
            (input.credentialId && input.credentialCap !== undefined && Number(counts.credential_count) >= input.credentialCap)
        ) {
            await runner.rollbackTransaction()
            busy()
        }
        await runner.query(
            `INSERT INTO query_lab_lease (id, "workspaceId", "actorKey", "chatflowId", "credentialId", kind, "expiresAt")
             VALUES ($1, $2, $3, $4, $5, $6, clock_timestamp() + interval '45 seconds')`,
            [id, input.workspaceId, input.actorKey, input.chatflowId, input.credentialId || null, input.kind]
        )
        await runner.commitTransaction()
    } catch (error) {
        if (runner.isTransactionActive) await runner.rollbackTransaction().catch(() => undefined)
        if (error instanceof QueryLabError) throw error
        throw new QueryLabError(503, 'QL_ADMISSION_UNAVAILABLE', 'Query Lab shared admission is unavailable.', { retryable: true })
    } finally {
        await runner.release().catch(() => undefined)
    }
    return {
        renew: async () => {
            const result = await data.query(
                `UPDATE query_lab_lease SET "expiresAt" = clock_timestamp() + interval '45 seconds'
                 WHERE id = $1 AND "expiresAt" > clock_timestamp() RETURNING id`,
                [id]
            )
            return result.length === 1
        },
        release: async () => {
            await data.query('DELETE FROM query_lab_lease WHERE id = $1', [id])
        }
    }
}

export async function acquireQueryLabLease(
    data: DataSource,
    input: LeaseInput
): Promise<{ release: () => Promise<void>; isRenewalHealthy: () => boolean }> {
    const releaseProcess = acquireProcessSlot(input.kind, input.processCap)
    const replicas = Math.max(1, Number.parseInt(process.env.CUTTLELY_API_KEY_INSTANCES || '1', 10) || 1)
    if (replicas === 1) {
        try {
            const releaseLocal = localAdmission(input)
            return {
                release: async () => {
                    releaseLocal()
                    releaseProcess()
                },
                isRenewalHealthy: () => true
            }
        } catch (error) {
            releaseProcess()
            throw error
        }
    }
    if (data.options.type !== 'postgres') {
        releaseProcess()
        throw new QueryLabError(503, 'QL_ADMISSION_UNAVAILABLE', 'Query Lab shared admission is unavailable.', { retryable: true })
    }
    let lease: Awaited<ReturnType<typeof sharedAdmission>>
    try {
        lease = await sharedAdmission(data, input)
    } catch (error) {
        releaseProcess()
        throw error
    }
    let renewalFailed = false
    const timer = setInterval(() => {
        void lease
            .renew()
            .then((ok) => {
                if (!ok) renewalFailed = true
            })
            .catch(() => {
                renewalFailed = true
            })
    }, 10_000)
    timer.unref()
    return {
        isRenewalHealthy: () => !renewalFailed,
        release: async () => {
            clearInterval(timer)
            releaseProcess()
            await lease.release().catch(() => undefined)
        }
    }
}

export async function withQueryLabLease<T>(data: DataSource, input: LeaseInput, work: () => Promise<T>): Promise<T> {
    const replicas = Math.max(1, Number.parseInt(process.env.CUTTLELY_API_KEY_INSTANCES || '1', 10) || 1)
    if (replicas === 1) {
        const release = localAdmission(input)
        try {
            return await work()
        } finally {
            release()
        }
    }
    if (data.options.type !== 'postgres') {
        throw new QueryLabError(503, 'QL_ADMISSION_UNAVAILABLE', 'Query Lab shared admission is unavailable.', { retryable: true })
    }
    const lease = await sharedAdmission(data, input)
    let renewalFailed = false
    const timer = setInterval(() => {
        void lease
            .renew()
            .then((ok) => {
                if (!ok) renewalFailed = true
            })
            .catch(() => {
                renewalFailed = true
            })
    }, 10_000)
    timer.unref()
    try {
        const result = await work()
        if (renewalFailed) {
            throw new QueryLabError(503, 'QL_ADMISSION_UNAVAILABLE', 'Query Lab shared admission is unavailable.', { retryable: true })
        }
        return result
    } finally {
        clearInterval(timer)
        await lease.release().catch(() => undefined)
    }
}
