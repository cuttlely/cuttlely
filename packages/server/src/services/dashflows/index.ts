import { previewFileCards, isUpload, fileSnapshot, fileDefinitionProblem } from './uploadedData'
import { Request } from 'express'
import harnessesService, { loadHarness } from '../harnesses'
import { auditDashboard } from './audit'
import { resolveTeamAccess } from '../../identity/rbac'
import { isDraining, isShuttingDown, onDrainStart, trackBackgroundRun } from '../../settings/runs'
import { AppError } from '../../errors/appError'
import logger from '../../utils/logger'
import { designReader, dashboardReader, resolveBindings } from './discovery'
import { resolveCardSources } from './sourceResolution'
import { sourceMetadata } from './sourceMetadata'
import { dashFlowsEnabled } from './enabled'

export const runtime = () => loadHarness('./dashflows.mjs')

export async function sources(name: string, workspace: string, actor?: string) {
    const { items } = await resolveCardSources(name, workspace, { mode: 'metadata', actor })
    return { harness: name, sources: await sourceMetadata(items) }
}

async function uploadedSnapshot(definition: any, workspace: string, actor?: string) {
    const mod = await runtime()
    const resolved = await resolveCardSources(definition.harness, workspace, { mode: 'execute', actor })
    if (resolved.kind !== 'upload' || resolved.mode !== 'execute') throw new AppError(404, 'Private dataset not found.')
    const source = resolved.upload
    const math = await loadHarness('./dashflow-aggregate.mjs')
    try {
        return fileSnapshot(definition, source, mod, math)
    } catch (e) {
        throw new AppError(422, (e as Error).message)
    }
}

export async function checkedDashboard(
    input: unknown,
    workspace: string,
    previous?: unknown,
    catalogOnly = false,
    { paramsOnly = false } = {}
) {
    const mod = await runtime()
    const definition = mod.validateDefinition(input)
    if (paramsOnly && (!previous || !mod.sameDashboardBindings(previous, definition)))
        throw new AppError(422, 'A parameter-only save must keep the dashboard bindings unchanged.')
    const resolution = await resolveCardSources(definition.harness, workspace, {
        mode: 'execute',
        cards: definition.cards,
        strictWorkspace: catalogOnly
    })
    if (resolution.kind !== 'harness') throw new AppError(404, 'Team harness not found.')
    const { record, items } = resolution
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
        if (catalogOnly && bindings.some(({ item }) => !item.columns?.length)) {
            throw new AppError(422, 'This source needs column discovery. Test it in the dashboard editor before importing JSON.')
        }
        if ((layoutOnly || paramsOnly) && bindings.some(({ item }) => !item.columns.length)) {
            for (const { item, params } of bindings) mod.checkSourceArguments(item, params)
        } else cards.push(card)
    }
    const read = paramsOnly
        ? async () => {
              throw new AppError(422, 'Parameter-only saves cannot execute a source.')
          }
        : designReader(mod, record)
    const checked = { ...definition, cards }
    const resolved = catalogOnly ? items : await resolveBindings(mod, record, checked, items, read, { skipColumnDiscovery: paramsOnly })
    const problems = [...mod.validateBindings(checked, resolved, { filters: false }), ...mod.validateFilters(definition, items)]
    if (problems.length) {
        const error = new AppError(422, problems.map((problem: { message: string }) => problem.message).join(' '))
        error.problems = problems
        throw error
    }
    return { mod, record, definition, read, resolved }
}

// Preflight for the signed-in editor. Resolve approved pins from this workspace
// without querying records, persisting a draft or accepting a sharing policy.
export async function validateDashboardJson(body: unknown, workspace: string) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AppError(422, 'Choose a dashboard JSON object.')
    const input = body as Record<string, unknown>
    const { template, harness, bindings } = input
    if (typeof harness !== 'string' || !harness.trim() || harness.length > 300 || isUpload(harness))
        throw new AppError(422, 'Choose a workspace harness for this dashboard.')
    const allowed = template
        ? ['template', 'harness', 'bindings']
        : [
              'title',
              'harness',
              'cards',
              'filters',
              'layout',
              'theme',
              'accent',
              'blocks',
              'links',
              'briefStyle',
              'visibility',
              'intervalSeconds',
              'refreshOnOpenSeconds'
          ]
    if (
        Object.keys(input).some((key) => !allowed.includes(key)) ||
        (Array.isArray(input.blocks) && input.blocks.some((block) => block?.kind === 'image' || block?.src !== undefined)) ||
        (Array.isArray(input.cards) && input.cards.some((card) => card?.review !== undefined)) ||
        (input.visibility !== undefined && input.visibility !== 'personal') ||
        (input.intervalSeconds !== undefined && input.intervalSeconds !== 0) ||
        (input.refreshOnOpenSeconds !== undefined && input.refreshOnOpenSeconds !== 0)
    )
        throw new AppError(422, 'Import only the design. Keep data, sharing, delivery and refresh schedules out of this file.')
    let candidate: unknown = { ...input, visibility: 'personal', intervalSeconds: 0 }
    if (template) {
        const mod = await runtime()
        const { items: catalog } = await resolveCardSources(harness, workspace, { mode: 'metadata', strictWorkspace: true })
        try {
            candidate = mod.bindLayoutTemplate(template, harness, bindings, catalog)
        } catch {
            throw new AppError(422, 'Check the dashboard layout and bind every card to a tested source in this workspace.')
        }
    }
    return (await checkedDashboard(candidate, workspace, undefined, true)).definition
}

export async function saveDashboard(req: Request, workspace: string) {
    return saveDashboardDefinition(req, workspace, req.body.definition, req.body.revision)
}

export async function saveDashboardDefinition(req: Request, workspace: string, input: any, revision: number, { paramsOnly = false } = {}) {
    const file = isUpload(input?.harness)
    const mod = await runtime()
    const store = mod.dashStore()
    const before = req.params.id ? await store.get(req.params.id, workspace) : undefined
    // Reject obsolete requests before discovery. The store repeats both checks atomically.
    if (before && before.revision !== revision) throw new AppError(409, 'The dashboard changed. Check the latest draft before saving.')
    if (before?.refreshing) throw new AppError(409, 'The dashboard is refreshing. Save again when it finishes.')
    const definition = file
        ? mod.validateDefinition(input)
        : (await checkedDashboard(input, workspace, before?.definition, false, { paramsOnly })).definition
    if (file) await uploadedSnapshot(definition, workspace, req.user?.apiKeyId ? undefined : req.user?.id)
    if (definition.delivery) {
        if (req.user?.apiKeyId) throw new AppError(403, 'Sign in to schedule email.')
        const { smtpReady } = await import('../../identity/actionLink')
        if (!smtpReady())
            throw new AppError(422, 'Email is not configured. Disable the email option or ask the administrator to configure SMTP.')
    }
    const saved = await store.save(req.params.id || null, workspace, req.user!.id, definition, revision)
    if (JSON.stringify(before?.definition.audience) !== JSON.stringify(definition.audience))
        await auditDashboard(req, workspace, saved.id, 'change-audience')
    return saved
}

// Isolated configuration checks use tested metadata and leave cross-card navigation to Save.
export async function validateCard(harness: string, card: unknown, workspace: string, actor?: string) {
    const mod = await runtime()
    const input =
        card && typeof card === 'object' && !Array.isArray(card)
            ? Object.fromEntries(Object.entries(card).filter(([key]) => key !== 'drilldown'))
            : card
    const definition = mod.validateDefinition({
        title: 'Check card',
        harness,
        intervalSeconds: 0,
        ...(isUpload(harness) ? { visibility: 'personal' } : {}),
        cards: [input]
    })
    const checked = definition.cards[0]
    const { items, kind } = await resolveCardSources(harness, workspace, {
        mode: 'metadata',
        actor,
        cards: [checked],
        strictWorkspace: true
    })
    const problems: any[] = []
    for (const [ref, field] of [
        [checked, 'source'],
        [checked.lookup, 'lookup.source']
    ] as const) {
        if (!ref) continue
        const item = items.find((entry) => entry.key === ref.source)
        if (!item)
            problems.push({
                cardId: checked.id,
                field,
                code: 'source_missing',
                message: 'This tested source is no longer available. Select and test the source again.'
            })
        else if (item.hash !== ref.hash)
            problems.push({ cardId: checked.id, field, code: 'source_changed', message: 'The tested source changed. Select it again.' })
    }
    if (kind === 'upload') {
        const message = fileDefinitionProblem(definition, items[0])
        if (message) problems.push({ cardId: checked.id, field: 'source', code: 'upload_unsupported', message })
    }
    const bindingProblems = mod.validateBindings(definition, items)
    const warnings = bindingProblems.filter((problem: any) => problem.code === 'source_needs_retest')
    for (const problem of bindingProblems) {
        if (problem.code !== 'source_needs_retest' && !problems.some((p) => p.field === problem.field && p.code === problem.code))
            problems.push(problem)
    }
    let columns: any[] = []
    try {
        columns = mod.cardOutputColumns(checked, items)
    } catch {
        /* Binding problems describe invalid derived fields. */
    }
    const contract = await loadHarness('./dashflow-card-contract.mjs')
    return {
        ok: !problems.length,
        problems,
        warnings,
        outputColumns: columns.map((column) => ({ name: column.name, type: column.type, role: contract.columnRole(column.type) })),
        nested: !!checked.rowsPath,
        compatibility: contract.fieldCompatibility(checked.kind, columns)
    }
}

// Preview uses the same pin, typed parameters and completeness checks as a refresh.
export async function previewCard(harness: string, card: unknown, workspace: string, actor?: string) {
    const previewCardInput =
        card && typeof card === 'object' && !Array.isArray(card)
            ? Object.fromEntries(Object.entries(card as Record<string, unknown>).filter(([key]) => key !== 'drilldown'))
            : card
    if (isUpload(harness)) {
        const def = (await runtime()).validateDefinition({
            title: 'Preview',
            harness,
            visibility: 'personal',
            cards: [previewCardInput],
            intervalSeconds: 0
        })
        const snap = await uploadedSnapshot(def, workspace, actor)
        const { source, rows } = snap.cards[0]
        return { source: source.pin, count: rows.length, rows: rows.slice(0, 20) }
    }
    const { mod, record, definition, read } = await checkedDashboard(
        { title: 'Preview', harness, intervalSeconds: 0, cards: [previewCardInput] },
        workspace
    )
    try {
        const snapshot = await mod.materialize(definition, record, read)
        const result = snapshot.cards[0]
        return {
            source: result.source.pin,
            observation: result.source.observation,
            ...(result.source.units ? { units: result.source.units } : {}),
            count: result.rows.length,
            rows: result.rows.slice(0, 20)
        }
    } catch (error) {
        if (error instanceof mod.DashFlowError) throw error
        throw new AppError(422, 'Could not preview this source with the selected fields and parameters.')
    }
}

type StartedRefresh = { mod: any; store: any; claim: any; harnessRecord?: any }

export async function refreshDashboard(id: string, workspace: string, started?: StartedRefresh, preferCache = false) {
    const mod = started?.mod ?? (await runtime())
    const store = started?.store ?? mod.dashStore()
    const claim = started?.claim ?? (await store.claim(id, workspace))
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
        const resolution = await resolveCardSources(claim.definition.harness, workspace, {
            mode: 'execute',
            actor: claim.owner,
            cards: claim.definition.cards,
            record: started?.harnessRecord
        })
        if (resolution.kind === 'upload' && resolution.mode === 'execute') {
            const math = await loadHarness('./dashflow-aggregate.mjs')
            const snapshot = fileSnapshot(claim.definition, resolution.upload, mod, math)
            await assertActive()
            return await store.settle(id, workspace, claim, snapshot, null)
        }
        if (resolution.kind !== 'harness') throw new AppError(404, 'Team harness not found.')
        const { record } = resolution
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
            claim.resumeSince,
            { connectionFingerprints: resolution.connectionFingerprints }
        )
        const result = await store.settle(id, workspace, claim, snapshot, null)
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
    void trackBackgroundRun(refreshDashboard(id, workspace, { mod, store, claim, harnessRecord }, preferCache)).catch(() => {
        /* The durable error is returned by later reads. */
    })
    return { id, refreshing: true, refreshProgress: (await store.status(id, workspace)).refreshProgress }
}

let timer: NodeJS.Timeout | undefined
let ticking = false
export function ownerMayRunSources(access: { owner?: boolean; permissions?: string[] | null }) {
    return access.owner === true || !!access.permissions?.some((grant) => ['chatflows:update', 'dashflows:design'].includes(grant))
}
export async function tickDashflows() {
    if (!dashFlowsEnabled() || ticking || isDraining() || isShuttingDown()) return
    ticking = true
    try {
        const mod = await runtime()
        for (const row of await mod.dashStore().due()) {
            if (isDraining() || isShuttingDown()) break
            // row.owner is the creator. A later edit records last_editor and does not change who this refresh runs as.
            const access = await resolveTeamAccess(row.owner, row.workspace)
            if (isDraining() || isShuttingDown()) break
            if (!ownerMayRunSources(access)) {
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
