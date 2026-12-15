import { createHash } from 'node:crypto'
import { previewFileCards, isUpload, fileSnapshot } from './uploadedData'
import { Request } from 'express'
import harnessesService, { loadHarness } from '../harnesses'
import { auditDashboard } from './audit'
import { authorizeDashboard, actorFrom, ownerMayRefresh, settleIfAuthorized } from './policy'
import { isDraining, isShuttingDown, onDrainStart, trackBackgroundRun } from '../../settings/runs'
import { AppError } from '../../errors/appError'
import logger from '../../utils/logger'
import { designReader, dashboardReader, resolveBindings } from './discovery'
import { openUpload, withDatasetVersions } from './datasets'
import { nodeGuard } from '../pinned-queries'
import { dashFlowsEnabled } from './enabled'

export const runtime = () => loadHarness('./dashflows.mjs')

export async function sources(name: string, workspace: string, actor?: string) {
    if (isUpload(name)) return { harness: name, sources: [(await openUpload(workspace, actor, name)).item] }
    const record = await withDatasetVersions(await harnessesService.getHarness(name, workspace), workspace)
    const mod = await runtime()
    return { harness: name, sources: mod.catalog(record) }
}

async function uploadedSnapshot(definition: any, workspace: string, actor?: string) {
    const mod = await runtime()
    const source = await openUpload(workspace, actor, definition.harness)
    const math = await loadHarness('./dashflow-aggregate.mjs')
    try {
        return fileSnapshot(definition, source, mod, math)
    } catch (e) {
        throw new AppError(422, (e as Error).message)
    }
}

async function checkedDashboard(input: unknown, workspace: string, previous?: unknown) {
    const mod = await runtime()
    const definition = mod.validateDefinition(input)
    const record = await withDatasetVersions(await harnessesService.getHarness(definition.harness, workspace), workspace, definition.cards)
    const items = mod.catalog(record)
    const read = designReader(mod, record)
    // Recheck current pins and arguments. Only unchanged dynamic bindings may
    // reuse the previous validation instead of executing SQL to discover columns.
    const layoutOnly = previous && mod.sameDashboardData(previous, definition)
    const cards = []
    for (const card of definition.cards) {
        const bindings = [card, card.lookup].filter(Boolean).map((ref) => {
            const item = items.find((entry: { key: string }) => entry.key === ref.source)
            if (!item) throw new AppError(409, 'This tested source is no longer available. Select and test the source again.')
            if (item.hash !== ref.hash) throw new AppError(409, 'The tested source changed. Select it again.')
            return { item, params: ref.params }
        })
        if (layoutOnly && bindings.some(({ item }) => !item.columns.length)) {
            for (const { item, params } of bindings) mod.checkSourceArguments(item, params)
        } else cards.push(card)
    }
    const checked = { ...definition, cards }
    const resolved = await resolveBindings(mod, record, checked, items, read)
    const problems = mod.validateBindings(checked, resolved)
    if (problems.length) {
        const error = new AppError(422, problems.map((problem: { message: string }) => problem.message).join(' '))
        error.problems = problems
        throw error
    }
    return { mod, record, definition, read, resolved }
}

export async function saveDashboard(req: Request, workspace: string) {
    const file = isUpload(req.body.definition?.harness)
    const mod = await runtime()
    const store = mod.dashStore()
    const before = req.params.id ? await store.get(req.params.id, workspace) : undefined
    // Reject obsolete requests before discovery. The store repeats both checks atomically.
    if (before && before.revision !== req.body.revision)
        throw new AppError(409, 'The dashboard changed. Check the latest draft before saving.')
    if (before?.refreshing) throw new AppError(409, 'The dashboard is refreshing. Save again when it finishes.')
    const definition = file
        ? mod.validateDefinition(req.body.definition)
        : (await checkedDashboard(req.body.definition, workspace, before?.definition)).definition
    if (definition.visibility !== 'personal') {
        const decision = await authorizeDashboard(actorFrom(req), { workspace, owner: req.user?.id || null, visibility: 'team' }, 'edit')
        if (!decision.allowed) throw new AppError(decision.status, decision.message)
    }
    if (file) await uploadedSnapshot(definition, workspace, req.user?.apiKeyId ? undefined : req.user?.id)
    if (definition.delivery) {
        if (req.user?.apiKeyId) throw new AppError(403, 'Sign in to schedule email.')
        const { smtpReady } = await import('../../identity/actionLink')
        if (!smtpReady())
            throw new AppError(422, 'Email is not configured. Disable the email option or ask the administrator to configure SMTP.')
    }
    const saved = await store.save(req.params.id || null, workspace, req.user!.id, definition, req.body.revision)
    if (JSON.stringify(before?.definition.audience) !== JSON.stringify(definition.audience))
        await auditDashboard(req, workspace, saved.id, 'change-audience')
    return saved
}

// Preview uses the same pin, typed parameters and completeness checks as a refresh.
export async function previewCard(harness: string, card: unknown, workspace: string, actor?: string) {
    if (isUpload(harness)) {
        const def = (await runtime()).validateDefinition({
            title: 'Preview',
            harness,
            visibility: 'personal',
            cards: [card],
            intervalSeconds: 0
        })
        const snap = await uploadedSnapshot(def, workspace, actor)
        const { source, rows } = snap.cards[0]
        return { source: source.pin, count: rows.length, rows: rows.slice(0, 20) }
    }
    const { mod, record, definition, read } = await checkedDashboard(
        { title: 'Preview', harness, intervalSeconds: 0, cards: [card] },
        workspace
    )
    try {
        const snapshot = await mod.materialize(definition, record, read)
        const result = snapshot.cards[0]
        return {
            source: result.source.pin,
            observation: result.source.observation,
            count: result.rows.length,
            rows: result.rows.slice(0, 20)
        }
    } catch (error) {
        if (error instanceof mod.DashFlowError) throw error
        throw new AppError(422, 'Could not preview this source with the selected fields and parameters.')
    }
}

type StartedRefresh = { mod: any; store: any; claim: any; harnessRecord?: any }

function claimedSourceKeys(definition: any): string[] {
    const keys = new Set<string>()
    for (const card of definition?.cards || []) {
        if (typeof card?.source === 'string') keys.add(card.source)
        if (typeof card?.lookup?.source === 'string') keys.add(card.lookup.source)
    }
    return [...keys].sort()
}

/** Pin plus the binding credential guard for every source the claimed cards name. */
function sourceFingerprint(record: any, definition: any): string {
    const { readPinnedEntries, nodeGuardSettings } = nodeGuard()
    const parts = claimedSourceKeys(definition).map((key) => {
        const parsed = /^([^:]+):(\d+):(.+)$/.exec(key)
        if (!parsed) throw new Error('Unreadable dashboard source.')
        const specialist = (record?.specialists || []).find((item: any) => item?.name === parsed[1])
        const bindings = [...(specialist?.modules || []), ...(specialist?.mcpServers || [])]
        const binding = bindings[Number(parsed[2])]
        const pins = readPinnedEntries(binding?.inputs?.pinnedQueries)
        if (pins.invalid) throw new Error('Unreadable pinned source.')
        const pin = pins.entries.find((item: any) => `${parsed[1]}:${parsed[2]}:${item.id}` === key)
        if (!specialist || !binding || !pin) return { key, missing: true }
        const guard = nodeGuardSettings(binding.inputs, pin)
        const sql = typeof pin.sql === 'string' ? pin.sql : ''
        return {
            key,
            pin: {
                id: pin.id,
                name: pin.name ?? null,
                version: pin.version ?? null,
                hash: pin.hash ?? null,
                statementHash: pin.statementHash ?? null,
                sqlDigest: sql ? createHash('sha256').update(sql).digest('hex') : null,
                testedStamp: pin.testedStamp ?? null,
                needsRetest: pin.needsRetest === true
            },
            guard: {
                nodeId: binding.nodeId ?? null,
                credential: binding.credential ?? null,
                recordedCredential: binding.nodeData?.credential ?? null,
                guardHash: createHash('sha256')
                    .update(JSON.stringify([binding.credential ?? null, guard]))
                    .digest('hex')
            }
        }
    })
    return JSON.stringify(parts)
}

/** Reload the source after execution. Any identity or access change discards the new snapshot. */
export async function sourceChanged(workspace: string, claim: any, pinned: any, uploadHash?: string): Promise<boolean> {
    if (isUpload(claim?.definition?.harness)) {
        try {
            const again = await openUpload(workspace, claim.owner, claim.definition.harness)
            return !uploadHash || again.item.hash !== uploadHash
        } catch {
            return true
        }
    }
    let fresh: any
    try {
        fresh = await harnessesService.getHarness(claim.definition.harness, workspace)
    } catch {
        return true
    }
    if (!fresh || fresh.orphaned) return true
    if ((pinned?.chatflowId || fresh.chatflowId) && pinned?.chatflowId !== fresh.chatflowId) return true
    try {
        const versioned = await withDatasetVersions(fresh, workspace, claim.definition?.cards)
        return sourceFingerprint(versioned, claim.definition) !== sourceFingerprint(pinned, claim.definition)
    } catch {
        return true
    }
}

export async function refreshDashboard(id: string, workspace: string, started?: StartedRefresh, preferCache = false) {
    const mod = started?.mod ?? (await runtime())
    const store = started?.store ?? mod.dashStore()
    const claim = started?.claim ?? (await store.claim(id, workspace))
    // Every claim is authorized here, including one taken after an earlier allow.
    if (claim && !(await ownerMayRefresh(workspace, claim.owner, claim.definition))) {
        await store.settle(id, workspace, claim, null, 'Scheduled refresh requires the owner’s current team access.')
        throw new AppError(403, 'Scheduled refresh requires the owner’s current team access.')
    }
    // Store calls return promises on both backends; a sync mock is accepted too.
    const attempt = (work: () => unknown): Promise<unknown> => {
        try {
            return Promise.resolve(work())
        } catch (error) {
            return Promise.reject(error)
        }
    }
    const interruptForRestart = () =>
        attempt(() => store.cancel(id, workspace, claim.token, 'interrupted')).catch(() => {
            /* Already finished or superseded. */
        })
    // The bridge awaits beforeCall once the tool is prepared and before the source starts, so a cancel that lands while
    // the node is being prepared stops the call there. It awaits beforeRetry before each retry of the tool with another
    // argument shape, so a cancel that lands during an attempt stops the retry. assertCall then runs synchronously
    // before each attempt; it can only see a failed awaited store check, which sets this flag.
    let fenced: unknown
    const assertNotRestarting = () => {
        if (isDraining() || isShuttingDown()) {
            void interruptForRestart()
            throw new AppError(503, 'Refresh interrupted by server restart.')
        }
        if (fenced) throw fenced
    }
    const assertActive = async () => {
        assertNotRestarting()
        try {
            await store.assertActive(id, workspace, claim)
        } catch (error) {
            fenced = error
            throw error
        }
    }
    const heartbeat = setInterval(() => {
        if (isDraining() || isShuttingDown()) {
            void interruptForRestart()
            clearInterval(heartbeat)
            return
        }
        attempt(() => store.heartbeat(id, workspace, claim)).then(
            (renewed) => {
                if (!renewed) clearInterval(heartbeat)
            },
            () => {
                // A transient lock or connection error must not disable every subsequent renewal.
                logger.warn('[dashflows] Refresh heartbeat write failed; retrying on the next tick.')
            }
        )
    }, 15000)
    heartbeat.unref()
    const removeDrainListener = onDrainStart(() => {
        void interruptForRestart()
        clearInterval(heartbeat)
    })
    // Progress writes for this claim stay in order.
    let progressChain: Promise<unknown> = Promise.resolve()
    try {
        await assertActive()
        if (isUpload(claim.definition?.harness)) {
            const opened = await openUpload(workspace, claim.owner, claim.definition.harness)
            const snapshot = await uploadedSnapshot(claim.definition, workspace, claim.owner)
            await assertActive()
            return await settleIfAuthorized(
                store,
                id,
                workspace,
                claim,
                snapshot,
                await sourceChanged(workspace, claim, null, opened.item.hash)
            )
        }
        // Access-key admission may pin the authorized canvas. Prefer that record so a same-name
        // recreation between the pin check and materialization cannot substitute an ungranted id.
        const record = await withDatasetVersions(
            started?.harnessRecord ?? (await harnessesService.getHarness(claim.definition.harness, workspace)),
            workspace,
            claim.definition.cards
        )
        const read = dashboardReader(mod, record)
        const snapshot = await mod.materializeCached(
            claim.definition,
            record,
            async (item: any, args: unknown) => {
                await assertActive()
                const result = await read(item, args, {
                    beforeCall: assertActive,
                    beforeRetry: assertActive,
                    assertCall: assertNotRestarting
                })
                await assertActive()
                return result
            },
            await store.queryCache(id, workspace, claim),
            preferCache,
            (progress: unknown) =>
                (progressChain = progressChain.then(async () => {
                    await assertActive()
                    await store.progress(id, workspace, claim, progress)
                })),
            claim.resumeSince
        )
        const result = await settleIfAuthorized(store, id, workspace, claim, snapshot, await sourceChanged(workspace, claim, record))
        if (
            !started &&
            claim.definition.delivery &&
            claim.owner &&
            claim.revision === result?.revision &&
            snapshot?.id &&
            result.snapshot?.id === snapshot.id &&
            !result.error
        ) {
            try {
                const { notifyOwner } = await import('./delivery')
                await notifyOwner(id, workspace, claim.owner, claim.definition, snapshot)
            } catch {
                logger.warn('[dashflows] Could not deliver the scheduled dashboard link.')
            }
        }
        return result
    } catch (error) {
        // Raw database errors can contain source data or infrastructure details. Keep them off shared reads.
        await store.settle(
            id,
            workspace,
            claim,
            null,
            'Refresh failed. Last good snapshot retained. Check the tested source and parameters.'
        )
        if (error instanceof mod.DashFlowError) throw new AppError((error as any).status, (error as Error).message)
        throw new AppError(422, 'Refresh failed. Check source availability, query validation and parameter types.')
    } finally {
        clearInterval(heartbeat)
        removeDrainListener?.()
    }
}

export async function startDashboardRefresh(
    id: string,
    workspace: string,
    preferCache = false,
    expectedRevision?: number,
    expectedHarnessId?: string,
    ifStale = false
) {
    if (isDraining() || isShuttingDown()) throw new AppError(503, 'Cuttlely is restarting. Try again in a minute.')
    const mod = await runtime()
    const store = mod.dashStore()
    const claim = ifStale ? await store.claim(id, workspace, true) : await store.claim(id, workspace)
    if (!claim) return { id, ...(await store.status(id, workspace)) }
    if (expectedRevision !== undefined && claim.revision !== expectedRevision) {
        await store.cancel(id, workspace, claim.token)
        throw new AppError(409, 'Dashboard changed after authorization. Retry the refresh.')
    }
    let harnessRecord: any
    if (expectedHarnessId !== undefined) {
        harnessRecord = await harnessesService.getHarness(claim.definition.harness, workspace)
        if (!harnessRecord || harnessRecord.orphaned || harnessRecord.chatflowId !== expectedHarnessId) {
            await store.cancel(id, workspace, claim.token)
            throw new AppError(409, 'Harness changed after authorization. Retry the refresh.')
        }
    }
    if (isDraining() || isShuttingDown()) {
        await store.cancel(id, workspace, claim.token)
        throw new AppError(503, 'Cuttlely is restarting. Try again in a minute.')
    }
    if (!(await ownerMayRefresh(workspace, claim.owner, claim.definition))) {
        await store.settle(id, workspace, claim, null, 'Scheduled refresh requires the owner’s current team access.')
        throw new AppError(403, 'Scheduled refresh requires the owner’s current team access.')
    }
    void trackBackgroundRun(refreshDashboard(id, workspace, { mod, store, claim, harnessRecord }, preferCache)).catch(() => {
        /* The durable error is returned by later reads. */
    })
    return { id, refreshing: true, refreshProgress: (await store.status(id, workspace)).refreshProgress }
}

let timer: NodeJS.Timeout | undefined
let ticking = false
export async function tickDashflows() {
    if (!dashFlowsEnabled() || ticking || isDraining() || isShuttingDown()) return
    ticking = true
    try {
        const mod = await runtime()
        for (const row of await mod.dashStore().due()) {
            if (isDraining() || isShuttingDown()) break
            // row.owner is the creator. A later edit records last_editor and does not change who this refresh runs as.
            const allowed = await ownerMayRefresh(row.workspace, row.owner, { visibility: row.visibility })
            if (isDraining() || isShuttingDown()) break
            if (!allowed) {
                const claim = await mod.dashStore().claim(row.id, row.workspace)
                await mod
                    .dashStore()
                    .settle(row.id, row.workspace, claim, null, 'Scheduled refresh requires the owner’s current team access.')
                continue
            }
            try {
                await trackBackgroundRun(refreshDashboard(row.id, row.workspace))
            } catch {
                /* The durable error is shown beside the last good snapshot. */
            }
        }
    } finally {
        ticking = false
    }
}
export function startDashflowScheduler(initError: unknown) {
    if (!dashFlowsEnabled() || initError || timer) return
    const tick = () => void tickDashflows().catch(() => logger.warn('[dashflows] refresh tick failed'))
    timer = setInterval(tick, 60000)
    timer.unref()
    onDrainStart(() => {
        clearInterval(timer)
        timer = undefined
    })
    tick()
}

export async function previewUpload(input: any) {
    const mod = await runtime()
    const math = await loadHarness('./dashflow-aggregate.mjs')
    try {
        return previewFileCards(input, mod, math)
    } catch (e) {
        throw new AppError(422, e instanceof TypeError ? 'Choose valid cards and columns.' : (e as Error).message)
    }
}
