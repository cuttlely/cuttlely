import type { Request, RequestHandler } from 'express'
import { randomUUID } from 'node:crypto'
import type { DataSource } from 'typeorm'
import { isIP } from 'node:net'
import { performance } from 'node:perf_hooks'
import { getGeolocation } from '../utils/telemetry'
import { accessContext } from '../services/accessKeys/authorization'
import { createTrafficStore } from './serverTrafficStore'

const HOUR = 3_600_000
const MINUTE = 60_000
export const TRAFFIC_RETENTION_DAYS = 60
const LOCAL_HOURS = 7 * 24
const CHECKPOINT_MS = 30_000
const countFields = ['requests', 'responses', 'clientErrors', 'serverErrors', 'rateLimited', 'disconnected', 'durationMs'] as const
const dimensions = ['routes', 'domains', 'regions', 'callers', 'statuses'] as const
type KeyActivity = { requests: number; failures: number; lastSeenAt: number }
const LATENCY_BOUNDS = [25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000, 60000, 120000]
const ROUTES: ReadonlyMap<string, string> = new Map([
    ['prediction', 'Predictions'],
    ['internal-prediction', 'Internal predictions'],
    ['harnesses', 'Agent teams'],
    ['chatflows', 'Chatflows'],
    ['agentflows', 'Agentflows'],
    ['executions', 'Executions'],
    ['etl', 'ETL'],
    ['dashflows', 'Dashflows'],
    ['mcp', 'MCP'],
    ['a2a', 'A2A'],
    ['orchestrate', 'Orchestrate'],
    ['webhook', 'Webhooks'],
    ['auth', 'Authentication'],
    ['apikey', 'Access keys']
])
const EXCLUDED = new Set(['ping', 'metrics', 'server-metrics'])

function counters() {
    return {
        requests: 0,
        responses: 0,
        clientErrors: 0,
        serverErrors: 0,
        rateLimited: 0,
        disconnected: 0,
        durationMs: 0,
        maxMs: 0,
        latency: Array<number>(LATENCY_BOUNDS.length + 1).fill(0)
    }
}

function trafficHour() {
    return {
        totals: counters(),
        routes: new Map<string, number>(),
        domains: new Map<string, number>(),
        regions: new Map<string, number>(),
        callers: new Map<string, number>(),
        statuses: new Map<string, number>(),
        keys: new Map<string, KeyActivity>()
    }
}

function increment(counts: Map<string, number>, key: string, count = 1, maxLabels = 32) {
    // Host and region labels are derived from requests. Bound their cardinality per hour.
    const label = counts.has(key) || counts.size < maxLabels ? key : 'Other'
    counts.set(label, (counts.get(label) ?? 0) + count)
}

function requestDomain(host: string | undefined) {
    const value = host?.toLowerCase().match(/^([a-z0-9](?:[a-z0-9.-]{0,126}[a-z0-9])?)(?::\d{1,5})?$/)?.[1]
    return value && !isIP(value) && !value.includes('..') ? value : 'Unknown'
}

function requestRegion(ip: string | undefined) {
    if (!ip) return 'Unknown'
    const { countryCode, region } = getGeolocation(ip)
    if (!countryCode || !/^[A-Z]{2}$/.test(countryCode)) return 'Unknown'
    return region && /^[A-Z0-9]{1,3}$/.test(region) ? countryCode + '-' + region : countryCode
}

function callerOf(req: Request, keyId: string | undefined, status: number, disconnected: boolean) {
    if (keyId) return 'Access key'
    if (req.user?.id) return 'Signed-in session'
    if (status === 401 || status === 403 || disconnected) return 'Unidentified'
    return 'Anonymous'
}

function view(totals: ReturnType<typeof counters>) {
    const { latency, durationMs, maxMs, ...counts } = totals
    let observed = 0
    const index = latency.findIndex((count) => {
        observed += count
        return observed > 0 && observed >= counts.responses * 0.95
    })
    return {
        ...counts,
        averageMs: counts.responses ? Math.round(durationMs / counts.responses) : null,
        p95Ms: index < 0 ? null : LATENCY_BOUNDS[index] ?? maxMs
    }
}

function sampleProcess() {
    const memory = process.memoryUsage()
    return { at: Date.now(), rssBytes: memory.rss, heapUsedBytes: memory.heapUsed, heapTotalBytes: memory.heapTotal }
}

type Hour = ReturnType<typeof trafficHour>

function hourStart(at: number) {
    return Math.floor(at / HOUR) * HOUR
}

function hourKey(at: number) {
    return new Date(at).toISOString().slice(0, 13)
}

function mergeTotals(target: Hour['totals'], source: Hour['totals']) {
    for (const field of countFields) target[field] += source[field]
    target.maxMs = Math.max(target.maxMs, source.maxMs)
    source.latency.forEach((count, index) => (target.latency[index] += count))
}

function mergeKeys(target: Hour['keys'], source: Hour['keys']) {
    for (const [id, entry] of source) {
        const key = target.get(id) ?? { requests: 0, failures: 0, lastSeenAt: 0 }
        key.requests += entry.requests
        key.failures += entry.failures
        key.lastSeenAt = Math.max(key.lastSeenAt, entry.lastSeenAt)
        target.set(id, key)
    }
}

function encode(hour: Hour) {
    return JSON.stringify({
        version: 1,
        totals: hour.totals,
        dimensions: dimensions.map((name) => [...hour[name]]),
        keys: [...hour.keys]
    })
}

function mergeSaved(target: Hour, payload: string) {
    const entry = JSON.parse(payload) as {
        version: number
        totals: Hour['totals']
        dimensions: Array<Array<[string, number]>>
        keys: Array<[string, KeyActivity]>
    }
    if (entry.version !== 1 || entry.totals.latency.length !== LATENCY_BOUNDS.length + 1) throw new Error('Unsupported traffic snapshot.')
    const counts = dimensions.map((_, index) => new Map(entry.dimensions[index]))
    const keys = new Map(entry.keys)
    mergeTotals(target.totals, entry.totals)
    dimensions.forEach((name, index) => {
        for (const [label, count] of counts[index]) increment(target[name], label, count, 512)
    })
    mergeKeys(target.keys, keys)
}

function period(hours: Map<number, Hour>, start: number, end: number) {
    const totals = counters()
    let observedHours = 0
    for (const [at, hour] of hours) {
        if (at < start || at >= end) continue
        mergeTotals(totals, hour.totals)
        observedHours++
    }
    return {
        start: new Date(start).toISOString(),
        end: new Date(end).toISOString(),
        observedHours,
        expectedHours: (end - start) / HOUR,
        totals: view(totals)
    }
}

export function createServerTraffic(getSource: () => DataSource, warn: (message: string) => void, now = Date.now) {
    const writerId = randomUUID()
    const store = createTrafficStore(getSource)
    const hours = new Map<number, Hour>()
    const dirty = new Set<number>()
    const samples = new Map<number, ReturnType<typeof sampleProcess> & { cpuPercent: number | null }>()
    let timer: NodeJS.Timeout | undefined
    let activeWrite: Promise<void> | undefined
    let lastPruned = -Infinity
    let delayed = false
    let previousCpu = process.cpuUsage()
    let previousTime = performance.now()
    let lastMinute = -1

    function localHour(at: number) {
        const existing = hours.get(at)
        if (existing) return existing
        for (const hour of hours.keys()) {
            if (hour >= at - (LOCAL_HOURS - 1) * HOUR) continue
            hours.delete(hour)
            dirty.delete(hour)
        }
        const fresh = trafficHour()
        hours.set(at, fresh)
        dirty.add(at)
        return fresh
    }

    function flush() {
        if (activeWrite) return activeWrite
        const at = hourStart(now())
        localHour(at)
        const pending = [...dirty].map((hour) => ({ hour, bucket: hourKey(hour), writerId, payload: encode(hours.get(hour)!) }))
        dirty.clear()
        activeWrite = (async () => {
            try {
                await store.write(pending.map(({ bucket, writerId, payload }) => ({ bucket, writerId, payload })))
                if (at - lastPruned >= 24 * HOUR) {
                    // Keep the current partial hour plus the previous 60 complete UTC days.
                    await store.prune(hourKey(at - TRAFFIC_RETENTION_DAYS * 24 * HOUR))
                    lastPruned = at
                }
                delayed = false
            } catch {
                for (const { hour } of pending) if (hours.has(hour)) dirty.add(hour)
                if (!delayed) warn('Server Metrics could not checkpoint API traffic. The process will retry.')
                delayed = true
            } finally {
                activeWrite = undefined
            }
        })()
        return activeWrite
    }

    async function collect(since: number) {
        const combined = new Map<number, Hour>()
        let history = delayed ? 'delayed' : 'shared'
        let saved: Awaited<ReturnType<typeof store.read>> = []
        try {
            saved = await store.read(hourKey(since), hourKey(hourStart(now())))
        } catch {
            history = 'local'
        }
        for (const row of saved) {
            const at = Date.parse(row.bucket + ':00:00.000Z')
            if (!Number.isFinite(at) || (row.writerId === writerId && hours.has(at))) continue
            const aggregate = combined.get(at) ?? trafficHour()
            try {
                mergeSaved(aggregate, row.payload)
                combined.set(at, aggregate)
            } catch {
                history = 'delayed'
            }
        }
        for (const [at, local] of hours) {
            if (at < since) continue
            const aggregate = combined.get(at) ?? trafficHour()
            mergeTotals(aggregate.totals, local.totals)
            for (const name of dimensions) {
                for (const [label, count] of local[name]) increment(aggregate[name], label, count, 512)
            }
            mergeKeys(aggregate.keys, local.keys)
            combined.set(at, aggregate)
        }
        return { combined, history }
    }

    function sample() {
        const minute = Math.floor(now() / MINUTE) * MINUTE
        if (minute === lastMinute) return
        const monotonic = performance.now()
        const nextCpu = process.cpuUsage()
        const elapsed = monotonic - previousTime
        const used = nextCpu.user + nextCpu.system - previousCpu.user - previousCpu.system
        samples.set(minute, { ...sampleProcess(), cpuPercent: elapsed > 0 && lastMinute !== -1 ? Math.round(used / elapsed / 10) : null })
        lastMinute = minute
        previousCpu = nextCpu
        previousTime = monotonic
        for (const time of samples.keys()) if (time <= minute - 24 * HOUR) samples.delete(time)
    }

    const middleware: RequestHandler = (req, res, next) => {
        const match = /^\/api\/v1(?:\/([^/]+))?(?:\/|$)/i.exec(req.path.replace(/\/{2,}/g, '/'))
        if (!match) return next()
        let segment = (match[1] || '').toLowerCase()
        try {
            segment = decodeURIComponent(segment)
        } catch {
            // Malformed paths are still included in the Other API request group.
        }
        if (EXCLUDED.has(segment)) return next()
        const route = ROUTES.get(segment) ?? 'Other API'
        const started = performance.now()
        const domain = requestDomain(req.get('host'))
        res.once('close', () => {
            const completedAt = now()
            const hour = hourStart(completedAt)
            const bucket = localHour(hour)
            dirty.add(hour)
            const { totals } = bucket
            const disconnected = !res.writableFinished
            const status = res.statusCode
            totals.requests++
            if (disconnected) {
                totals.disconnected++
            } else {
                const duration = Math.max(0, Math.ceil(performance.now() - started))
                const bound = LATENCY_BOUNDS.findIndex((ms) => duration <= ms)
                totals.responses++
                totals.clientErrors += Number(status >= 400 && status < 500)
                totals.serverErrors += Number(status >= 500)
                totals.rateLimited += Number(status === 429)
                totals.durationMs += duration
                totals.maxMs = Math.max(totals.maxMs, duration)
                totals.latency[bound < 0 ? LATENCY_BOUNDS.length : bound]++
            }
            increment(bucket.routes, route)
            increment(bucket.domains, domain)
            increment(bucket.regions, requestRegion(req.ip))
            const keyId = accessContext(req)?.key.id ?? req.user?.apiKeyId
            if (keyId && (bucket.keys.has(keyId) || bucket.keys.size < 256)) {
                const key = bucket.keys.get(keyId) ?? { requests: 0, failures: 0, lastSeenAt: 0 }
                key.requests++
                key.failures += Number(disconnected || status >= 400)
                key.lastSeenAt = completedAt
                bucket.keys.set(keyId, key)
            }
            increment(bucket.callers, callerOf(req, keyId, status, disconnected))
            increment(bucket.statuses, disconnected ? 'Disconnected' : String(status), 1, 64)
            sample()
        })
        next()
    }

    async function snapshot(windowHours: number) {
        sample()
        const currentHour = hourStart(now())
        const width = windowHours * HOUR
        const start = currentHour + HOUR - width
        const { combined, history } = await collect(currentHour - 2 * width)
        const current = period(combined, start, currentHour + HOUR)
        const breakdowns = trafficHour()
        const trend = []
        for (let at = start; at <= currentHour; at += HOUR) {
            const observed = combined.get(at)
            if (observed) {
                for (const name of dimensions) {
                    for (const [label, count] of observed[name]) increment(breakdowns[name], label, count, 512)
                }
            }
            trend.push({ at: new Date(at).toISOString(), observed: Boolean(observed), ...view(observed?.totals ?? counters()) })
        }
        const rows = (counts: Map<string, number>) =>
            [...counts].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
        return {
            since: current.start,
            totals: current.totals,
            observedHours: current.observedHours,
            expectedHours: current.expectedHours,
            history,
            trend,
            routes: rows(breakdowns.routes),
            domains: rows(breakdowns.domains),
            regions: rows(breakdowns.regions),
            callers: rows(breakdowns.callers),
            statuses: rows(breakdowns.statuses),
            comparison: {
                current: period(combined, currentHour - width, currentHour),
                previous: period(combined, currentHour - 2 * width, currentHour - width)
            },
            process: { current: sampleProcess(), samples: [...samples.values()] }
        }
    }

    async function keyActivity() {
        const { combined, history } = await collect(hourStart(now()) - 23 * HOUR)
        const keys = new Map<string, KeyActivity>()
        for (const hour of combined.values()) mergeKeys(keys, hour.keys)
        return { keys, history }
    }

    function start() {
        if (timer) return
        void flush()
        timer = setInterval(() => void flush(), CHECKPOINT_MS)
        timer.unref()
    }

    async function stop() {
        clearInterval(timer)
        timer = undefined
        const closing = (async () => {
            await activeWrite
            await flush()
            await store.close()
        })().catch(() => warn('Server Metrics could not close its traffic store cleanly.'))
        let deadline: NodeJS.Timeout | undefined
        await Promise.race([
            closing,
            new Promise<void>((resolve) => {
                deadline = setTimeout(resolve, 1000).unref()
            })
        ])
        clearTimeout(deadline)
    }

    return { middleware: middleware as RequestHandler, snapshot, keyActivity, start, stop, flush }
}
