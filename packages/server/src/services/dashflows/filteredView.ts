import { createHash } from 'node:crypto'
import { Request } from 'express'
import { AppError } from '../../errors/appError'
import { resolveTeamAccess } from '../../identity/rbac'
import { isDraining, isShuttingDown } from '../../settings/runs'
import { loadHarness } from '../harnesses'
import { runtime, ownerMayRunSources, saveDashboardDefinition } from './index'
import { resolveCardSources } from './sourceResolution'
import { dashboardReader } from './discovery'
import { Semaphore } from './queryPreviews'

const object = (v: any): v is Record<string, any> => v !== null && typeof v === 'object' && !Array.isArray(v)
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const genericFailure = () => new AppError(422, 'Could not update this card. Try again.')
const aborted = () => new Error('Dashboard view aborted.')
const invalid = (problems: any[], message = 'Check the filter selections.'): never => {
    const error = new AppError(422, message)
    error.problems = problems
    throw error
}
const selectionProblem = (d?: any) => ({
    code: 'filter_selection_invalid',
    filterIds: d ? [d.id] : [],
    message: d ? `Check the selection for ${d.label}.` : 'Choose permitted filters and card overrides.'
})

type EffectiveCard = {
    card: any
    item?: any
    params: Record<string, any>
    winners: Map<string, any>
    effective: any[]
    unavailable: boolean
}

// This is the one implementation of selection checks, per-parameter precedence,
// source-bound conversion and the all-card validation gate. It never executes.
export async function resolveEffectiveParams(
    mod: any,
    definition: any,
    descriptors: any[],
    items: any[],
    body: any,
    {
        strictSources = false,
        relations,
        record,
        available
    }: { strictSources?: boolean; relations?: any; record?: any; available?: (item: any) => boolean } = {}
): Promise<Map<string, EffectiveCard>> {
    const query = await loadHarness('./runtime/pinned-query.mjs')
    const selections = body.selections === undefined ? {} : body.selections,
        overrides = body.cardOverrides === undefined ? {} : body.cardOverrides
    if (!object(selections) || !object(overrides)) invalid([selectionProblem()])
    const filters: any[] = (definition.filters || []).filter((f: any) => descriptors.some((d) => d.id === f.id))
    const values = new Map<string, any>(),
        active = new Set<string>()
    const validate = (d: any, value: any) => {
        let problems: any[] = []
        if (value == null) problems.push(selectionProblem(d))
        else if (d.kind === 'date-range') {
            if (!object(value) || Object.keys(value).some((k) => !['start', 'end'].includes(k)) || value.start == null || value.end == null)
                problems.push(selectionProblem(d))
            else {
                problems = query.collectParamProblems(
                    ['start', 'end'].map((b) => mod.rangeBoundaryParamSpec(d, b)),
                    value
                ).problems
                if (value.start > value.end) problems.push(selectionProblem(d))
            }
        } else problems = query.collectParamProblems([mod.descriptorParamSpec(d)], { [d.id]: value }).problems
        if (problems.length) invalid([selectionProblem(d)])
        if (d.kind === 'value')
            value = mod.descriptorValue(
                d.type,
                query.collectParamProblems([mod.descriptorParamSpec(d)], { [d.id]: value }).values.get(d.id)
            )
        values.set(d.id, value)
        active.add(d.id)
    }
    for (const [id, value] of Object.entries(selections)) {
        const d = descriptors.find((d) => d.id === id && d.scope === 'dashboard')
        if (!d) invalid([selectionProblem()])
        validate(d, value)
    }
    for (const [cardId, entries] of Object.entries(overrides)) {
        if (!object(entries) || !Object.keys(entries).length) invalid([selectionProblem()])
        for (const [name, value] of Object.entries(entries as Record<string, any>)) {
            const d = descriptors.find((d) => d.scope === 'card' && d.affectedCardIds[0] === cardId && d.paramName === name)
            if (!d) invalid([selectionProblem()])
            validate(d, value)
        }
    }
    const result = new Map<string, EffectiveCard>(),
        problems: any[] = []
    for (const card of definition.cards) {
        const targeting = filters.filter((f) => f.targets.some((t: any) => t.cardId === card.id))
        if (!targeting.length) continue
        const item = items.find((i) => i.key === card.source)
        let unavailable =
            !item || item.hash !== card.hash || (card.lookup && items.find((i) => i.key === card.lookup.source)?.hash !== card.lookup.hash)
        if (!unavailable && available)
            unavailable = [card, card.lookup].filter(Boolean).some((ref) => !available(items.find((i) => i.key === ref.source)))
        if (!unavailable && record) {
            try {
                unavailable = [card, card.lookup].filter(Boolean).some((ref) => mod.sourceFor(record, ref.source).item.hash !== ref.hash)
            } catch {
                unavailable = true
            }
        }
        const row: EffectiveCard = { card, item, params: { ...card.params }, winners: new Map(), effective: [], unavailable: !!unavailable }
        result.set(card.id, row)
        if (unavailable) {
            if (strictSources && targeting.some((f) => active.has(f.id)))
                throw new AppError(
                    409,
                    item
                        ? 'The tested source changed. Select it again.'
                        : 'This tested source is no longer available. Select and test the source again.'
                )
            continue
        }
        const pairs = mod
            .filterCardPairs(
                definition,
                card.id,
                filters.map((f) => f.id)
            )
            .map((pair: any) => ({
                ...pair,
                filterIds: targeting
                    .filter((f) =>
                        f.targets.some(
                            (t: any) => t.cardId === card.id && [t.param, t.endParam].some((p) => [pair.param, pair.endParam].includes(p))
                        )
                    )
                    .map((f) => f.id)
            }))
        // Check range eligibility even when a range follows its published default.
        if (
            pairs.some((p: any) =>
                mod.rangeSemanticsProblem(
                    item.params.find((s: any) => s.name === p.param),
                    item.params.find((s: any) => s.name === p.endParam)
                )
            )
        ) {
            row.unavailable = true
            if (strictSources) throw new AppError(409, 'The tested source changed. Select it again.')
            continue
        }
        const candidates = new Map<string, any>()
        for (const f of targeting.filter((f) => active.has(f.id))) {
            const val = values.get(f.id)
            const candidate = {}
            for (const t of f.targets.filter((t: any) => t.cardId === card.id)) {
                Object.assign(
                    candidate,
                    f.control === 'value'
                        ? { [t.param]: val }
                        : mod.rangeParamValues(
                              item.params.find((s: any) => s.name === t.param),
                              item.params.find((s: any) => s.name === t.endParam),
                              val,
                              f.timeZone
                          )
                )
            }
            candidates.set(f.id, candidate)
        }
        for (const p of item.params) {
            const covering = targeting.filter(
                (f) => active.has(f.id) && f.targets.some((t: any) => t.cardId === card.id && [t.param, t.endParam].includes(p.name))
            )
            const winner = covering.find((f) => f.scope === 'card') || covering.find((f) => f.scope === 'dashboard')
            if (winner) {
                row.winners.set(p.name, winner)
                row.params[p.name] = candidates.get(winner.id)[p.name]
            }
        }
        const issues = mod.effectiveCardProblems({
            card,
            item,
            params: row.params,
            pairs,
            relations: mod.filterCardRelations(definition, card.id, items, relations)
        })
        problems.push(
            ...issues.map((p: any) => {
                const permitted = (p.filterIds || []).filter((id: string) => descriptors.some((d) => d.id === id))
                return { ...p, filterIds: permitted.length ? permitted : targeting.map((f) => f.id) }
            })
        )
        if (issues.length) continue
        const canonical = query.collectParamProblems(item.params, row.params).values
        for (const f of targeting) {
            const d = descriptors.find((d) => d.id === f.id)
            for (const t of f.targets.filter((t: any) => t.cardId === card.id)) {
                const winning = [t.param, t.endParam].filter(Boolean).map((p) => row.winners.get(p))
                const origin = winning.some((w) => w?.scope === 'card') ? 'card' : winning.some(Boolean) ? 'dashboard' : 'default'
                let value: any
                if (d.kind === 'date-range') {
                    const startSpec = item.params.find((s: any) => s.name === t.param)
                    const endSpec = item.params.find((s: any) => s.name === t.endParam)
                    const params = Object.fromEntries(canonical)
                    try {
                        value = mod.rangeDisplayDays(startSpec, endSpec, params, f.timeZone)
                    } catch {
                        // An overlapping card value filter may set a valid timestamp that is not midnight.
                        // Keep each boundary that is still a whole day as its inclusive displayed day.
                        value = displayedRangeLabel(startSpec, endSpec, params, f.timeZone)
                    }
                } else value = mod.descriptorValue(d.type, canonical.get(t.param))
                const display =
                    d.kind === 'date-range'
                        ? `${value.start || 'Not set'} through ${value.end || 'Not set'}`
                        : value == null
                        ? 'Not set'
                        : typeof value === 'boolean'
                        ? value
                            ? 'Yes'
                            : 'No'
                        : String(value)
                if (!row.effective.some((e) => e.filterId === f.id && e.display === display && e.origin === origin))
                    row.effective.push({ filterId: f.id, label: f.label, display, origin })
            }
        }
    }
    if (problems.length) invalid(problems)
    return result
}

function dayBefore(day: string) {
    const date = new Date(day + 'T00:00:00Z')
    date.setUTCDate(date.getUTCDate() - 1)
    return date.toISOString().slice(0, 10)
}

function boundaryDay(spec: any, value: any, timeZone: string) {
    if (value == null || !spec) return null
    const text = String(value)
    if (spec.type === 'date') return text.slice(0, 10)
    const local =
        spec.type === 'timestamptz'
            ? new Intl.DateTimeFormat('en-CA', {
                  timeZone: timeZone || 'UTC',
                  year: 'numeric',
                  month: '2-digit',
                  day: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                  hourCycle: 'h23'
              })
                  .formatToParts(new Date(text))
                  .reduce((parts: any, part) => ({ ...parts, [part.type]: part.value }), {})
            : null
    const stamp = local ? `${local.year}-${local.month}-${local.day}T${local.hour}:${local.minute}:${local.second}` : text.replace(' ', 'T')
    return stamp.endsWith('T00:00:00') ? stamp.slice(0, 10) : null
}

function displayedRangeLabel(startSpec: any, endSpec: any, params: Record<string, any>, timeZone = 'UTC') {
    const startValue = params[startSpec?.name]
    const endValue = endSpec ? params[endSpec.name] : null
    const startDay = boundaryDay(startSpec, startValue, timeZone)
    const endDay = boundaryDay(endSpec, endValue, timeZone)
    const start = startValue == null ? null : startDay || String(startValue)
    let end: string | null = null
    if (endValue != null) {
        if (endDay && endSpec?.comparison?.bound === 'upper-exclusive') end = dayBefore(endDay)
        else if (endDay) end = endDay
        else end = endSpec?.comparison?.bound === 'upper-exclusive' ? String(endValue) + ' excluded' : String(endValue)
    }
    return { start, end }
}

export type Admission = { ok: true; raw: Record<string, any> } | { ok: false; kind: 'transport' | 'rejected' }
export function admitRawResult(
    mod: any,
    settled: { value: unknown } | { reason: any },
    pin: any,
    item: any,
    effectiveParams: any
): Admission {
    if ('reason' in settled) return { ok: false, kind: settled.reason?.cuttlelyOutcome === 'transport' ? 'transport' : 'rejected' }
    let value: any = settled.value
    try {
        if (typeof value === 'string') value = JSON.parse(value)
        if (!object(value)) return { ok: false, kind: 'rejected' }
        const prototype = Object.getPrototypeOf(value)
        if (
            prototype !== null &&
            (Object.prototype.toString.call(value) !== '[object Object]' || Object.getPrototypeOf(prototype) !== null)
        )
            return { ok: false, kind: 'rejected' }
        if (value.error || ['transport', 'expected'].includes(value.cuttlelyOutcome))
            return { ok: false, kind: value.cuttlelyOutcome === 'transport' ? 'transport' : 'rejected' }
        mod.checkedResult(value, pin, { params: effectiveParams, hash: item.hash })
        return { ok: true, raw: value }
    } catch {
        return { ok: false, kind: 'rejected' }
    }
}

export function sourceExecutionKey(parts: {
    workspace: string
    dashboardId: string
    publication: string | { revision: number; snapshot: string }
    canvasId: string
    item: any
    bindingFingerprint: string
    effectiveConnectionFingerprint: string
    canonicalParams: Map<string, any>
    authorizedDataScope: string
    draft?: boolean
}) {
    const {
        workspace,
        dashboardId,
        publication,
        canvasId,
        item,
        bindingFingerprint,
        effectiveConnectionFingerprint,
        canonicalParams,
        authorizedDataScope,
        draft
    } = parts
    return digest([
        draft ? 'draft-view-src-v1' : 'view-src-v1',
        workspace,
        dashboardId,
        publication,
        canvasId,
        item.key,
        item.name,
        item.version,
        item.hash,
        bindingFingerprint,
        effectiveConnectionFingerprint,
        [...canonicalParams].sort(([a], [b]) => a.localeCompare(b)),
        authorizedDataScope
    ])
}

type Subscriber = { reqSignal: AbortSignal; onAbort: () => void; resolve: (value: any) => void; reject: (error: Error) => void }
type SharedExecution = { execController: AbortController; subscribers: Set<Subscriber>; deadline: NodeJS.Timeout }
const inFlight = new Map<string, SharedExecution>()
const processViewSemaphore = new Semaphore(4)

// The process permit lives until the reader settles, even after every subscriber
// has left. Only the execution's controller travels to the SQL runner.
export function subscribeSource(
    key: string,
    signal: AbortSignal,
    run: (signal: AbortSignal) => Promise<any>,
    semaphore = processViewSemaphore,
    deadlineMs = 15000
): Promise<any> {
    if (signal.aborted) return Promise.reject(aborted())
    let execution = inFlight.get(key),
        start = false
    if (!execution) {
        const execController = new AbortController()
        execution = { execController, subscribers: new Set(), deadline: undefined as any }
        const owned = execution
        owned.deadline = setTimeout(() => {
            if (inFlight.get(key) === owned) inFlight.delete(key)
            owned.execController.abort()
            for (const subscriber of [...owned.subscribers]) subscriber.reject(genericFailure())
        }, deadlineMs)
        inFlight.set(key, execution)
        start = true
    }
    const owned = execution
    const promise = new Promise<any>((resolve, reject) => {
        const cleanup = () => {
            owned.subscribers.delete(subscriber)
            signal.removeEventListener('abort', subscriber.onAbort)
        }
        const subscriber: Subscriber = {
            reqSignal: signal,
            onAbort: () => {
                cleanup()
                reject(aborted())
                if (!owned.subscribers.size && !owned.execController.signal.aborted) {
                    if (inFlight.get(key) === owned) inFlight.delete(key)
                    clearTimeout(owned.deadline)
                    owned.execController.abort()
                }
            },
            resolve: (value) => {
                cleanup()
                resolve(value)
            },
            reject: (error) => {
                cleanup()
                reject(error)
            }
        }
        owned.subscribers.add(subscriber)
        signal.addEventListener('abort', subscriber.onAbort, { once: true })
    })
    if (start)
        void (async () => {
            let acquired = false
            try {
                await semaphore.acquire(owned.execController.signal)
                acquired = true
                if (owned.execController.signal.aborted) throw aborted()
                const result = await run(owned.execController.signal)
                if (!owned.execController.signal.aborted) for (const subscriber of [...owned.subscribers]) subscriber.resolve(result)
            } catch (error) {
                for (const subscriber of [...owned.subscribers]) subscriber.reject(error as Error)
            } finally {
                if (acquired) semaphore.release()
                clearTimeout(owned.deadline)
                if (inFlight.get(key) === owned) inFlight.delete(key)
            }
        })()
    return promise
}

export async function filteredView(
    req: Request,
    workspace: string,
    { signal = new AbortController().signal, draft = false }: { signal?: AbortSignal; draft?: boolean } = {}
) {
    if (req.user?.apiKeyId || !req.user?.id) throw new AppError(403, 'Sign in to filter this dashboard.')
    if (isDraining() || isShuttingDown()) throw new AppError(503, 'Cuttlely is restarting. Try again in a minute.')
    const mod = await runtime(),
        store = mod.dashStore(),
        id = req.params.id,
        body = req.body || {}
    const query = await loadHarness('./runtime/pinned-query.mjs')
    let owner: string, publication: any, fence: any, descriptors: any[], freshnessSeconds: number
    if (draft) {
        const row = await store.get(id, workspace)
        if (!row.definition.filters?.length) throw new AppError(409, 'This draft has no filters.')
        if (body.revision !== row.revision || !row.snapshot || body.snapshot !== row.snapshot.id)
            throw new AppError(409, 'This draft changed. Reload it.')
        owner = req.user.id
        fence = { revision: row.revision, snapshot: row.snapshot.id }
        publication = { definition: row.definition, snapshot: row.snapshot }
        freshnessSeconds = 300
    } else {
        const row = await store.interactiveView(id, workspace)
        owner = row.owner
        publication = row.publication
        fence = publication.publicationId
        freshnessSeconds = publication.definition.interactive?.freshnessSeconds
    }
    const definition = publication.definition
    const resolution = await resolveCardSources(definition.harness, workspace, {
        mode: 'execute',
        actor: req.user.id,
        cards: definition.cards,
        strictWorkspace: true
    })
    if (!draft) {
        if (!definition.interactive) throw new AppError(409, 'This publication is frozen.')
        if (!body.publication || body.publication !== fence || body.snapshot !== publication.snapshot.id)
            throw new AppError(409, 'This dashboard was republished. Reload it.')
        if (definition.audience && !mod.readerPublication(publication, req.user.id))
            throw new AppError(403, 'This account has no access to this publication.')
        if (!ownerMayRunSources(await resolveTeamAccess(owner, workspace)))
            throw new AppError(403, 'Interactive filtering is unavailable for this dashboard.')
    }
    if (resolution.kind !== 'harness') throw new AppError(409, 'This draft has no filters.')
    const { record, items } = resolution
    const bindingFingerprints = new Map(resolution.bindingFingerprints),
        connectionFingerprints = new Map(resolution.connectionFingerprints)
    descriptors = draft
        ? mod.resolveFilterDescriptors(
              definition,
              definition.filters.map((f: any) => f.id),
              items
          )
        : publication.filterDescriptors
    const allowedKeys = draft
        ? ['revision', 'snapshot', 'generation', 'selections', 'cardOverrides', 'cards', 'refresh', 'describe']
        : ['publication', 'snapshot', 'generation', 'selections', 'cardOverrides', 'cards', 'refresh']
    if (
        !object(body) ||
        Object.keys(body).some((k) => !allowedKeys.includes(k)) ||
        (!body.describe && (!Number.isSafeInteger(body.generation) || body.generation < 1)) ||
        (body.refresh !== undefined && typeof body.refresh !== 'boolean') ||
        (body.describe !== undefined && typeof body.describe !== 'boolean')
    )
        invalid([selectionProblem()])
    if (draft && body.describe === true)
        return { id, revision: body.revision, snapshot: publication.snapshot.id, filterDescriptors: descriptors }
    const effective = await resolveEffectiveParams(mod, definition, descriptors, items, body, {
        record,
        available: (item) => {
            const key = `${item.specialist}:${item.bindingIndex}`
            return typeof bindingFingerprints.get(key) === 'string' && typeof connectionFingerprints.get(key) === 'string'
        }
    })
    if (
        body.cards !== undefined &&
        (!Array.isArray(body.cards) || new Set(body.cards).size !== body.cards.length || body.cards.some((c: any) => !effective.has(c)))
    )
        invalid([selectionProblem()])
    const selected = [...effective.values()].filter((r) => !body.cards || body.cards.includes(r.card.id))
    const audience = !draft ? definition.audience : undefined
    const reader = audience?.readers.find((r: any) => r.userId === req.user!.id)
    const authorizedDataScope = draft
        ? 'editor'
        : !audience
        ? 'team'
        : !audience.field
        ? 'readers'
        : digest([audience.field, [...reader.values].sort()])
    const tasks = new Map<string, any>(),
        cardKeys = new Map<string, string[]>()
    for (const row of selected) {
        if (row.unavailable) continue
        const refs = [{ source: row.card.source, hash: row.card.hash, params: row.params }, ...(row.card.lookup ? [row.card.lookup] : [])]
        const keys: string[] = []
        for (const ref of refs) {
            const { item, pin } = mod.sourceFor(record, ref.source)
            const binding = `${item.specialist}:${item.bindingIndex}`
            const bindingFingerprint = bindingFingerprints.get(binding),
                fp = connectionFingerprints.get(binding)
            if (!bindingFingerprint || !fp) {
                row.unavailable = true
                break
            }
            const params = query.collectParamProblems(item.params, ref.params).values
            const key = sourceExecutionKey({
                workspace,
                dashboardId: id,
                publication: fence,
                canvasId: record.chatflowId,
                item,
                bindingFingerprint,
                effectiveConnectionFingerprint: fp,
                canonicalParams: params,
                authorizedDataScope,
                draft
            })
            tasks.set(key, { item, pin, params: ref.params, fp })
            keys.push(key)
        }
        cardKeys.set(row.card.id, keys)
    }
    // Discard primary tasks belonging only to an unavailable lookup card.
    const usedKeys = new Set(selected.filter((r) => !r.unavailable).flatMap((r) => cardKeys.get(r.card.id) || []))
    for (const key of tasks.keys()) if (!usedKeys.has(key)) tasks.delete(key)
    if (tasks.size > mod.DASHFLOW_LIMITS.maxLargeRequests)
        invalid([{ code: 'filter_request_limit', filterIds: [], message: 'Use up to 24 distinct source requests.' }])
    if (isDraining() || isShuttingDown()) throw new AppError(503, 'Cuttlely is restarting. Try again in a minute.')
    const cache = await store.viewCache(id, workspace),
        read = dashboardReader(mod, record),
        requestSemaphore = new Semaphore(2)
    let stale = false
    const results = new Map<string, Promise<any>>()
    for (const [key, task] of tasks)
        results.set(
            key,
            (async () => {
                await requestSemaphore.acquire(signal)
                try {
                    if (signal.aborted) throw aborted()
                    if (!body.refresh && freshnessSeconds > 0) {
                        const candidate = await cache.get(key)
                        if (
                            candidate &&
                            candidate.effectiveConnectionFingerprint === task.fp &&
                            Date.now() - Date.parse(candidate.executedAt) <= freshnessSeconds * 1000 &&
                            admitRawResult(mod, { value: candidate.raw }, task.pin, task.item, task.params).ok
                        )
                            return { ...candidate, cached: true }
                    }
                    return await subscribeSource(key, signal, async (execSignal) => {
                        let admission: Admission = { ok: false, kind: 'rejected' }
                        for (let attempt = 0; attempt < 2; attempt++) {
                            if (execSignal.aborted) throw aborted()
                            try {
                                admission = admitRawResult(
                                    mod,
                                    { value: await read(task.item, task.params, { signal: execSignal }) },
                                    task.pin,
                                    task.item,
                                    task.params
                                )
                            } catch (reason) {
                                admission = admitRawResult(mod, { reason }, task.pin, task.item, task.params)
                            }
                            if (execSignal.aborted) throw aborted()
                            if (admission.ok || admission.kind !== 'transport') break
                        }
                        if (!admission.ok) throw genericFailure()
                        const value = { raw: admission.raw, executedAt: new Date().toISOString(), effectiveConnectionFingerprint: task.fp }
                        if (execSignal.aborted) throw aborted()
                        if (freshnessSeconds > 0 && (await cache.put(key, value, fence, { signal: execSignal })) === 'stale')
                            return { ...value, stale: true, cached: false }
                        return { ...value, cached: false }
                    })
                } finally {
                    requestSemaphore.release()
                }
            })().then((value) => {
                if (value.stale) stale = true
                return value
            })
        )
    // Observe every task immediately, including a lookup whose primary fails.
    const outcomes = await Promise.allSettled([...results.values()])
    const completed = new Map([...results.keys()].map((key, i) => [key, outcomes[i]]))
    const cards = await Promise.all(
        selected.map(async (row) => {
            const base = { cardId: row.card.id, cached: false, effective: row.effective }
            if (row.unavailable)
                return {
                    ...base,
                    status: 'unavailable',
                    error: { code: 'source_unavailable', message: 'This card cannot be filtered right now.' }
                }
            const keys = cardKeys.get(row.card.id)!,
                entries = keys.map((key) => completed.get(key)!)
            if (entries.some((r) => r.status === 'rejected'))
                return { ...base, status: 'failed', error: { code: 'source_failed', message: 'Could not update this card. Try again.' } }
            const values = entries.map((r) => (r as PromiseFulfilledResult<any>).value)
            try {
                const scope = mod.effectiveCardScope(row.card, row.effective)
                const card = { ...row.card, params: row.params, scope }
                const byKey = new Map(keys.map((key, i) => [key, values[i]]))
                const valueFor = (item: any, params: any) => {
                    const binding = `${item.specialist}:${item.bindingIndex}`
                    const key = sourceExecutionKey({
                        workspace,
                        dashboardId: id,
                        publication: fence,
                        canvasId: record.chatflowId,
                        item,
                        bindingFingerprint: bindingFingerprints.get(binding)!,
                        effectiveConnectionFingerprint: connectionFingerprints.get(binding)!,
                        canonicalParams: query.collectParamProblems(item.params, params).values,
                        authorizedDataScope,
                        draft
                    })
                    return byKey.get(key)
                }
                let result = (
                    await mod.materialize(
                        { ...definition, cards: [card] },
                        record,
                        (item: any, params: any) => valueFor(item, params).raw,
                        (item: any, params: any) => valueFor(item, params).executedAt
                    )
                ).cards[0]
                if (audience?.field) {
                    result = mod.readerCardRows(card, result, audience.field, reader.values)
                    if (!result)
                        return {
                            ...base,
                            status: 'unavailable',
                            error: { code: 'source_unavailable', message: 'This card cannot be filtered right now.' }
                        }
                }
                if (audience) result = mod.readerSafeSnapshotCard(result, scope)
                return {
                    ...base,
                    status: result.rows.length ? 'ok' : 'empty',
                    cached: values.every((v) => v.cached),
                    queriedAt: values[0].executedAt,
                    sourceDataAt: result.source.observation?.last ?? null,
                    result
                }
            } catch {
                return { ...base, status: 'failed', error: { code: 'source_failed', message: 'Could not update this card. Try again.' } }
            }
        })
    )
    if (signal.aborted) throw aborted()
    if (draft) {
        const current = await store.get(id, workspace)
        if (stale || current.revision !== fence.revision || current.snapshot?.id !== fence.snapshot)
            throw new AppError(409, 'This draft changed. Reload it.')
    } else {
        const current = await store.interactiveView(id, workspace)
        if (stale || current.publication.publicationId !== fence) throw new AppError(409, 'This dashboard was republished. Reload it.')
    }
    return {
        id,
        ...(draft ? { revision: fence.revision, filterDescriptors: descriptors } : { publication: fence }),
        snapshot: publication.snapshot.id,
        generation: body.generation,
        cards
    }
}

export async function saveFilterDefaults(req: Request, workspace: string) {
    const body = req.body
    if (
        !object(body) ||
        Object.keys(body).some((k) => !['revision', 'selections', 'cardOverrides'].includes(k)) ||
        ![body.selections, body.cardOverrides].some((map) => object(map) && Object.keys(map).length)
    )
        invalid([selectionProblem()])
    const mod = await runtime(),
        store = mod.dashStore(),
        row = await store.get(req.params.id, workspace)
    if (row.revision !== body.revision) throw new AppError(409, 'The dashboard changed. Check the latest draft before saving.')
    if (row.refreshing) throw new AppError(409, 'The dashboard is refreshing. Save again when it finishes.')
    if (!row.definition.filters?.length) throw new AppError(409, 'This draft has no filters.')
    const definition = row.definition
    const resolution = await resolveCardSources(definition.harness, workspace, {
        mode: 'metadata',
        actor: req.user?.id,
        cards: definition.cards,
        strictWorkspace: true
    })
    if (resolution.kind !== 'harness') throw new AppError(409, 'This draft has no filters.')
    const selections = object(body.selections) ? body.selections : {},
        overrides = object(body.cardOverrides) ? body.cardOverrides : {}
    const named = definition.filters.filter((f: any) =>
        f.scope === 'dashboard'
            ? Object.prototype.hasOwnProperty.call(selections, f.id)
            : object(overrides[f.targets[0].cardId]) &&
              Object.prototype.hasOwnProperty.call(overrides[f.targets[0].cardId], f.targets[0].param)
    )
    for (const filter of named)
        for (const target of filter.targets) {
            const card = definition.cards.find((c: any) => c.id === target.cardId)
            for (const ref of [card, card.lookup].filter(Boolean)) {
                const item = resolution.items.find((i: any) => i.key === ref.source)
                if (!item) throw new AppError(409, 'This tested source is no longer available. Select and test the source again.')
                if (item.hash !== ref.hash || mod.sourceFor(resolution.record, ref.source).item.hash !== ref.hash)
                    throw new AppError(409, 'The tested source changed. Select it again.')
            }
        }
    const descriptors = mod.resolveFilterDescriptors(
        definition,
        definition.filters.map((f: any) => f.id),
        resolution.items
    )
    const resolved = await resolveEffectiveParams(mod, definition, descriptors, resolution.items, body, {
        strictSources: true,
        record: resolution.record
    })
    const next = {
        ...definition,
        cards: definition.cards.map((card: any) => {
            const effective = resolved.get(card.id)
            if (!effective || !effective.winners.size) return card
            const params = { ...card.params }
            for (const name of effective.winners.keys()) params[name] = effective.params[name]
            return { ...card, params }
        })
    }
    return saveDashboardDefinition(req, workspace, next, body.revision, { paramsOnly: true })
}
