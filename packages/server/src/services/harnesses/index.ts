import type { AnswerPins } from './pinLineage'
import { assertPublishedFlow } from '../../utils/unpublishedFlow'
import { randomUUID } from 'crypto'
import { isDeepStrictEqual } from 'util'
import fs from 'fs'
import { isDraining, isShuttingDown } from '../../settings/runs'
import { assertSelectedHarnessAvailable, assertFlowRuntimeAvailable, preparesBundledProfiles } from '../../utils/runtimeAvailability'
import { toPredictionError } from '../../utils/predictionErrors'
import path from 'path'
import { pathToFileURL } from 'url'
import { StatusCodes } from 'http-status-codes'
import { DataSource } from 'typeorm'
import { Organization, User, Workspace } from '../../database/entities/identity'
import { Credential } from '../../database/entities/Credential'
import { AppError } from '../../errors/appError'
import { getErrorMessage } from '../../errors/utils'
import { requireWorkspaceId } from '../../identity/workspaceScope'
import { databaseEntities } from '../../utils'
import { getRunningExpressApp } from '../../utils/getRunningExpressApp'
import logger from '../../utils/logger'
import credentialsService from '../credentials'

export { logger }
import { orgIdForWorkspace } from '../etl'
import flowDraftsService from '../flow-drafts'
import { openHarnessRunTrace } from '../../metrics/tracing'
import { recordCompletedRun } from '../usage'
import { chatImages } from './chatImages'
import { safeHarnessName } from './apiAccess'
import { harnessCanvasDelete } from './canvasDelete'
import type { IHarnessCaller, INestedFlowCaller } from '../../Interface'
import { harnessNodeOptions } from '../../utils/apiKeyAccess'
import { nestedFlowCallerFromHarness, nestedFlowNodeOptions } from '../../utils/nestedFlowCall'
import type { NestedFlowExecutionRuntime } from '../../utils/nestedFlowCall'
import { resolveTryOwner } from '../../utils/tryOwner'
import { OSS_PRODUCT_ID } from '../../identity/ossPlatform'
import {
    beginBootPass,
    bootPassCapMs,
    finishBootPass,
    markBootIncomplete,
    openBootAfterCap,
    registerUnavailableHarnessCount
} from './bootGate'

// The server build targets CommonJS, and tsc rewrites import() into require().
// require() cannot load the ESM harness package, so keep a real dynamic import.
const importEsm = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<any>

// Tests hand in their own harness modules. Null is the real package.
let harnessModuleOverride: ((file: string) => Promise<any>) | null = null
export function setHarnessModuleLoader(loader: ((file: string) => Promise<any>) | null) {
    harnessModuleOverride = loader
}

export async function loadHarness(file: string) {
    if (harnessModuleOverride) return harnessModuleOverride(file)
    let dir = __dirname
    for (let i = 0; i < 8; i += 1) {
        const candidates = [path.join(dir, 'packages', 'harness', file), path.join(dir, 'harness', file)]
        const candidate = candidates.find((item) => fs.existsSync(item))
        if (candidate) return importEsm(pathToFileURL(candidate).href)
        dir = path.dirname(dir)
    }
    throw new AppError(StatusCodes.INTERNAL_SERVER_ERROR, `Harness module ${file} was not found.`)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function workspaceOf(workspaceId?: string | null): string {
    return requireWorkspaceId(workspaceId)
}

function notFound(name: string) {
    return new AppError(StatusCodes.NOT_FOUND, `Harness ${name} was not found.`)
}

function nameClash(name: string) {
    return new AppError(StatusCodes.CONFLICT, `Harness name "${name}" is already used in another team. Choose a different name.`)
}

// The install's default team for a harness saved before harnesses stored one. Same rule as a pipeline:
// CUTTLELY_ETL_DEFAULT_WORKSPACE_ID when it names a workspace, otherwise the only workspace.
async function defaultWorkspaceId(dataSource?: DataSource): Promise<string | null> {
    try {
        const repo = (dataSource ?? getRunningExpressApp().AppDataSource).getRepository(Workspace)
        const configured = (process.env.CUTTLELY_ETL_DEFAULT_WORKSPACE_ID || '').trim()
        if (configured) {
            if (await repo.findOneBy({ id: configured })) return configured
            logger.warn('[harness] CUTTLELY_ETL_DEFAULT_WORKSPACE_ID does not name a workspace; ignoring it')
        }
        const found = await repo.find({ select: { id: true }, take: 2 })
        return found.length === 1 ? found[0].id : null
    } catch (error) {
        logger.warn(`[harness] default workspace lookup failed: ${getErrorMessage(error)}`)
        return null
    }
}

function quoteIdent(dataSource: DataSource, name: string): string {
    const escape = dataSource.driver?.escape
    return typeof escape === 'function' ? escape.call(dataSource.driver, name) : `"${name}"`
}

// The canvas team column is quoted for the driver. Postgres folds an unquoted workspaceId to workspaceid,
// and the column was created quoted.
export function canvasTeamQuery(dataSource: DataSource, chatflowId: string) {
    const table = 'chat_flow'
    const column = (name: string) => `${quoteIdent(dataSource, table)}.${quoteIdent(dataSource, name)}`
    return dataSource
        .createQueryBuilder()
        .select(column('workspaceId'), 'workspaceId')
        .from(table, table)
        .where(`${column('id')} = :id`, { id: chatflowId })
}

// A stored team wins. A file with none takes its canvas's team, else the install default. A canvas lookup
// that throws leaves the file with no team: the default is not a substitute for a failed read.
async function ownerOf(
    record: { workspaceId?: string | null; chatflowId?: string | null },
    dataSource?: DataSource
): Promise<string | null> {
    if (typeof record?.workspaceId === 'string' && record.workspaceId) return record.workspaceId
    const chatflowId = typeof record?.chatflowId === 'string' ? record.chatflowId : ''
    if (UUID.test(chatflowId)) {
        const found = await canvasWorkspace(chatflowId, dataSource)
        if (found.failed) return null
        if (found.workspaceId) return found.workspaceId
    }
    return defaultWorkspaceId(dataSource)
}

async function canvasWorkspace(chatflowId: string, dataSource?: DataSource): Promise<{ failed: boolean; workspaceId: string | null }> {
    if (!UUID.test(chatflowId)) return { failed: false, workspaceId: null }
    try {
        const row = await canvasTeamQuery(dataSource ?? getRunningExpressApp().AppDataSource, chatflowId).getRawOne()
        const id = row?.workspaceId ?? row?.workspaceid
        return { failed: false, workspaceId: typeof id === 'string' && id ? id : null }
    } catch (error) {
        logger.warn(`[harness] canvas workspace lookup failed: ${getErrorMessage(error)}`)
        return { failed: true, workspaceId: null }
    }
}

// The workspace comparison. Another team's harness is a 404, the same response as a missing name.
function inWorkspace(owner: string | null, workspaceId: string) {
    return Boolean(owner) && owner === workspaceId
}

const listHarnesses = async (workspaceId?: string | null, opts: { includeIncomplete?: boolean } = {}) => {
    const ws = workspaceOf(workspaceId)
    const store = await loadHarness('store.mjs')
    const visible = []
    const canvasIds = new Set<string>()
    for (const row of store.listHarnesses()) {
        const owner = await ownerOf(row)
        if (!inWorkspace(owner, ws)) continue
        const canvas = await canvasState(row)
        if (canvas?.state === 'unknown' || canvas?.cliUnpublished) continue
        const shown = !row.workspaceId && owner ? store.claimWorkspace(row.name, owner) || { ...row, workspaceId: owner } : row
        // An orphan stays on the list, marked, so it can be deleted from its card.
        const marked = canvas?.state === 'missing' ? { ...shown, orphaned: true } : shown
        const failed = bootFailures.get(marked.name)
        visible.push(failed ? { ...marked, status: 'failed', error: failed } : marked)
        if (typeof marked.chatflowId === 'string' && marked.chatflowId) canvasIds.add(marked.chatflowId)
    }
    if (opts.includeIncomplete) {
        const { ChatFlow, EnumChatflowType } = await import('../../database/entities/ChatFlow')
        const canvases = await getRunningExpressApp()
            .AppDataSource.getRepository(ChatFlow)
            .find({
                select: { id: true, name: true, category: true, createdDate: true, updatedDate: true },
                where: { workspaceId: ws, type: EnumChatflowType.HARNESS, cliUnpublished: false }
            })
        for (const canvas of canvases) {
            if (canvasIds.has(canvas.id)) continue
            visible.push({
                name: canvas.name,
                chatflowId: canvas.id,
                workspaceId: ws,
                category: canvas.category,
                createdAt: canvas.createdDate,
                updatedAt: canvas.updatedDate,
                incomplete: true
            })
        }
    }
    return visible
}

const getHarness = async (name: string, workspaceId?: string | null, dataSource?: DataSource) => {
    return requireHarness(name, workspaceId, dataSource, true)
}

const setHarnessCategory = async (name: string, category: unknown, workspaceId?: string | null) => {
    return withNameLock(name, async () => {
        await requireHarness(name, workspaceId)
        if (typeof category !== 'string' && !Array.isArray(category)) {
            throw new AppError(StatusCodes.BAD_REQUEST, 'Category must be a string or an array.')
        }
        const store = await loadHarness('store.mjs')
        return store.setHarnessCategory(name, category)
    })
}

const saveHarness = async (body: Record<string, unknown>, workspaceId?: string | null) => {
    const ws = workspaceOf(workspaceId)
    try {
        const store = await loadHarness('store.mjs')
        const profile = await loadHarness('profile.mjs')
        const { overwrite, ...record } = body
        delete record.workspaceId
        // A public save may update the team's settings. Runtime generation and transient
        // Try identity are issued by the server. Raw backup/rollback restores keep their original records.
        delete record.createdAt
        delete record.tryId
        delete record.tryOwner
        const name = typeof record.name === 'string' ? record.name : ''
        // The name lock is held from the lookup through the compile, so a delete of the name cannot run in between
        // and leave this save writing over profiles it kept.
        const save = () => withProfileLock(() => saveUnderName(store, profile, record, overwrite, ws, name))
        if (!name) return await save()
        return await withNameLock(name, save)
    } catch (error) {
        if (error instanceof AppError) throw error
        const code = (error as { code?: string })?.code
        if (code === 'name_clash') throw nameClash(typeof body?.name === 'string' ? body.name : '')
        throw new AppError(StatusCodes.BAD_REQUEST, getErrorMessage(error))
    }
}

type HarnessModule = Awaited<ReturnType<typeof loadHarness>>

function assertNoProfileConflicts(profile: HarnessModule, record: Record<string, unknown>, name: string) {
    let taken: string[] = []
    try {
        taken = profile.profileDestinationConflicts({ ...record, name })
    } catch (error) {
        // A roster that cannot be resolved (two specialists that land in one profile) would fail its compile after the
        // record is written, so it is refused here, before anything is written.
        throw new AppError(StatusCodes.BAD_REQUEST, getErrorMessage(error))
    }
    if (taken.length) {
        throw new AppError(
            StatusCodes.CONFLICT,
            `Harness "${name}" was not saved: ${taken
                .map((entry) => `profiles/${entry}`)
                .join(', ')} belongs to another harness. Choose another harness or specialist name.`
        )
    }
}

// A record that belongs to another canvas is refused before it is claimed, as the store would refuse the save.
function assertSameCanvas(
    existing: { chatflowId?: unknown } | null,
    record: { chatflowId?: unknown } | null | undefined,
    name: string,
    requireClaim = false
) {
    const had = typeof existing?.chatflowId === 'string' ? existing.chatflowId : ''
    const given = typeof record?.chatflowId === 'string' ? record.chatflowId : ''
    if (had && ((requireClaim && !given) || (given && had !== given))) {
        throw new AppError(StatusCodes.CONFLICT, `Harness name "${name}" is already used. Choose a different name.`)
    }
}

async function saveUnderName(
    store: HarnessModule,
    profile: HarnessModule,
    record: Record<string, unknown>,
    overwrite: unknown,
    ws: string,
    name: string
) {
    let existing = null
    if (name) {
        try {
            existing = store.getHarness(name)
        } catch (error) {
            throw new AppError(StatusCodes.BAD_REQUEST, getErrorMessage(error))
        }
    }
    if (typeof record.chatflowId === 'string') await assertRosterPublished({ chatflowId: record.chatflowId }, name)
    if (existing) await assertRosterPublished(existing, name)
    // First, before anything is claimed or cleared: a refused save leaves the record and every profile as they were.
    // An update is checked like a new name.
    assertNoProfileConflicts(profile, record, name)
    if (existing) {
        const owner = await ownerOf(existing)
        // No resolved team is not this caller. The file, including its run history, stays as it is.
        if (!inWorkspace(owner, ws)) throw nameClash(name)
        assertSameCanvas(existing, record, name)
        if (!existing.workspaceId && owner) store.claimWorkspace(name, owner)
    } else if (name) {
        await clearStaleNameData(name, record as { specialists?: Array<{ name?: unknown }> })
    }
    // Stamp first, then the existing no-await window through the conflict check, save and compile.
    const { credentialStampAsync } = await loadHarness('credential-store.mjs')
    const stamp = await credentialStampAsync(profile.credentialIdsFor({ ...record, workspaceId: ws }))
    // Again with no await between it, the save and the compile: two names whose specialists join to the same profile
    // (a + b--c, a--b + c) cannot both pass.
    assertNoProfileConflicts(profile, record, name)
    const saved = store.saveHarness({ ...record, workspaceId: ws }, { overwrite: Boolean(overwrite) || Boolean(existing) })
    profile.compileProfileCached(saved, { credentialStamp: stamp })
    // A successful save clears a latched boot failure so assertHarnessAvailable stops returning 503.
    clearBootFailure(saved.name)
    warmHarnesses([saved.name])
    return saved
}

// A canvas save uses the chat flow's team. A name that already belongs to another team is refused before the file is written.
// `claiming` is a HARNESS canvas save that creates the record when the name is new.
export async function assertNameAvailable(
    name: string,
    workspaceId?: string | null,
    opts: { claiming?: boolean; readOnly?: boolean; record?: { chatflowId?: unknown; specialists?: Array<{ name?: unknown }> } | null } = {}
) {
    const ws = workspaceOf(workspaceId)
    const store = await loadHarness('store.mjs')
    // A roster that would compile into another harness's profile is refused before anything is claimed or cleared.
    // Read-only checks may carry only a canvas id, not a runnable roster. They claim or write no profiles.
    if (opts.record && !opts.readOnly)
        assertNoProfileConflicts(await loadHarness('profile.mjs'), opts.record as Record<string, unknown>, name)
    let existing
    try {
        existing = store.getHarness(name)
    } catch {
        return
    }
    if (!existing) {
        if (opts.claiming && !opts.readOnly) await clearStaleNameData(name, opts.record)
        else await assertNotStaged(name)
        return
    }
    const owner = await ownerOf(existing)
    if (!inWorkspace(owner, ws)) throw nameClash(name)
    if (opts.readOnly) {
        if (opts.claiming) assertSameCanvas(existing, opts.record as { chatflowId?: unknown } | null, name, true)
        return
    }
    assertSameCanvas(existing, opts.record as { chatflowId?: unknown } | null, name)
    if (!existing.workspaceId && owner) store.claimWorkspace(name, owner)
}

export async function backfillHarnessWorkspaces() {
    const store = await loadHarness('store.mjs')
    const rows = store.listHarnesses().filter((row: { workspaceId?: string }) => !row.workspaceId)
    if (!rows.length) return null
    let fromFlow = 0
    let fromDefault = 0
    let unassigned = 0
    for (const row of rows) {
        const found = await canvasWorkspace(typeof row.chatflowId === 'string' ? row.chatflowId : '')
        if (found.failed) {
            unassigned += 1
            continue
        }
        const fromCanvas = found.workspaceId
        const owner = fromCanvas || (await defaultWorkspaceId())
        if (!owner) {
            unassigned += 1
            continue
        }
        store.claimWorkspace(row.name, owner)
        if (fromCanvas) fromFlow += 1
        else fromDefault += 1
    }
    logger.info(
        `[harness] workspace backfill: ${rows.length} harness(es) had no team; ${fromFlow} took their canvas's team, ` +
            `${fromDefault} the default team, ${unassigned} left hidden from every team`
    )
    return { harnesses: rows.length, fromFlow, fromDefault, unassigned }
}

type HarnessNestedFlowContext = {
    tryOwner?: string
    nestedFlowCaller?: INestedFlowCaller
    nestedFlowDepth?: number
    signal?: AbortSignal
}

export function queryLabCredentialVersion(dataSource: DataSource, workspaceId?: string) {
    return async (credentialId: string, expectedName?: string): Promise<string> => {
        if (!workspaceId || typeof credentialId !== 'string' || !credentialId) return ''
        await credentialsService.assertCredentialInWorkspace(credentialId, workspaceId).catch(() => {
            throw new AppError(StatusCodes.CONFLICT, 'The managed PostgreSQL credential changed. Review and apply its scope again.')
        })
        const credential = await dataSource.getRepository(Credential).findOneBy({ id: credentialId })
        if (expectedName && credential?.credentialName !== expectedName) return ''
        return credential?.updatedDate instanceof Date ? credential.updatedDate.toISOString() : ''
    }
}

// A nested canvas in an external worker uses its existing runtime, with the target
// canvas as the parent of any later nested calls. It does not configure the server runtime.
function contextFromRuntime(
    record: { chatflowId?: unknown; workspaceId?: unknown },
    runtime: NestedFlowExecutionRuntime,
    nested: HarnessNestedFlowContext
) {
    const chatflowId = typeof record.chatflowId === 'string' ? record.chatflowId : undefined
    const workspaceId = typeof record.workspaceId === 'string' ? record.workspaceId : undefined
    const flowOptions: Record<string, unknown> = {
        appDataSource: runtime.appDataSource,
        databaseEntities,
        logger,
        componentNodes: runtime.componentNodes,
        chatflowid: chatflowId,
        workspaceId,
        orgId: runtime.orgId,
        baseURL: runtime.baseURL,
        cachePool: runtime.cachePool,
        telemetry: runtime.telemetry,
        usageCacheManager: runtime.usageCacheManager,
        sseStreamer: runtime.sseStreamer,
        subscriptionId: runtime.subscriptionId,
        productId: runtime.productId
    }
    flowOptions.queryLabCredentialVersion = queryLabCredentialVersion(runtime.appDataSource, workspaceId)
    if (chatflowId && workspaceId && nested.nestedFlowCaller) {
        Object.assign(
            flowOptions,
            nestedFlowNodeOptions({
                ...runtime,
                parentFlowId: chatflowId,
                parentWorkspaceId: workspaceId,
                caller: nested.nestedFlowCaller,
                tryOwner: nested.tryOwner,
                depth: nested.nestedFlowDepth ?? 0,
                signal: nested.signal ? ({ signal: nested.signal } as AbortController) : runtime.signal
            })
        )
    }
    return { componentNodes: runtime.componentNodes, flowOptions }
}

export async function contextFor(
    record: { chatflowId?: string; workspaceId?: string | null } | null,
    nested: HarnessNestedFlowContext = {}
) {
    const appServer = getRunningExpressApp()
    const componentNodes = appServer.nodesPool.componentNodes
    const orgId = await orgIdForWorkspace(record?.workspaceId)
    const flowOptions: Record<string, unknown> = {
        appDataSource: appServer.AppDataSource,
        databaseEntities,
        logger,
        componentNodes,
        chatflowid: record?.chatflowId,
        workspaceId: record?.workspaceId || undefined,
        orgId,
        baseURL: process.env.CUTTLELY_BASE_URL || `http://127.0.0.1:${process.env.PORT || 3000}`,
        cachePool: appServer.cachePool
    }
    flowOptions.queryLabCredentialVersion = queryLabCredentialVersion(appServer.AppDataSource, record?.workspaceId || undefined)
    if (record?.chatflowId && record.workspaceId && nested.nestedFlowCaller) {
        const organization = orgId ? await appServer.AppDataSource.getRepository(Organization).findOneBy({ id: orgId }) : null
        Object.assign(
            flowOptions,
            nestedFlowNodeOptions({
                parentFlowId: record.chatflowId,
                parentWorkspaceId: record.workspaceId,
                caller: nested.nestedFlowCaller,
                tryOwner: nested.tryOwner,
                depth:
                    Number.isInteger(nested.nestedFlowDepth) && (nested.nestedFlowDepth as number) >= 0
                        ? (nested.nestedFlowDepth as number)
                        : 0,
                baseURL: flowOptions.baseURL as string,
                orgId: orgId || '',
                subscriptionId: organization?.subscriptionId || '',
                productId: OSS_PRODUCT_ID,
                signal: nested.signal ? ({ signal: nested.signal } as AbortController) : undefined,
                componentNodes,
                appDataSource: appServer.AppDataSource,
                telemetry: appServer.telemetry,
                cachePool: appServer.cachePool,
                usageCacheManager: appServer.usageCacheManager,
                sseStreamer: appServer.sseStreamer
            })
        )
    }
    return {
        componentNodes,
        flowOptions
    }
}

let runtimeConfigured: Promise<void> | undefined

/** Boot compile failures, by harness name. The list API and run route read this. */
const bootFailures = new Map<string, string>()
/** The harness whose compile is in progress, so a cap can mark that one failed. */
let bootActive: string | null = null

function markBootFailed(name: string, error: string) {
    if (!name || bootFailures.has(name)) return
    bootFailures.set(name, error)
    logger.error(`[harness] ${name} harness unavailable: ${error}`)
}

function clearBootFailure(name: string) {
    bootFailures.delete(name)
}

export function unavailableHarnessNames(): string[] {
    return [...bootFailures.keys()].sort()
}
registerUnavailableHarnessCount(() => bootFailures.size)

/** A failed boot compile refuses a run with 503, not 500. */
export function assertHarnessAvailable(name: string) {
    const error = bootFailures.get(name)
    if (!error) return
    throw new AppError(StatusCodes.SERVICE_UNAVAILABLE, `harness unavailable: ${error}`)
}

/** Puts that refusal on the shared run path, so a chatflow calling engine.runHarness gets the same 503. */
export function bindHarnessAvailability(engine?: { setHarnessAvailabilityCheck?: (check: ((name: string) => void) | null) => void }) {
    if (typeof engine?.setHarnessAvailabilityCheck === 'function') engine.setHarnessAvailabilityCheck(assertHarnessAvailable)
}

export async function invokeHarnessForBoot(name: string, run: () => Promise<{ text: string }>) {
    assertHarnessAvailable(name)
    return run()
}

/** The boot compile did not finish. Callers must not treat that as a successful start. */
export class BootPassIncomplete extends Error {
    readonly code = 'boot_incomplete'
    readonly linkLeft: boolean

    constructor(message: string, linkLeft = false) {
        super(message)
        this.name = 'BootPassIncomplete'
        this.linkLeft = linkLeft
    }
}

// /health and /api/v1/ping answer 503 while outdated profiles are compiled, so the runtime never loads a profile
// mid-write or from an older compiler. The listener starts first, with health held. The start script reads that 503
// as "up and compiling" and waits up to CUTTLELY_GATEWAY_STARTING_WAIT_SECONDS (180 by default, never more than 300).
// A compile that is still running at that cap continues in the background: ping may answer 200, and chat and
// prediction answer 503 with Retry-After until the pass finishes.
export async function recompileBeforeHermes(gateway: {
    holdGatewayHealth: () => () => void
    startGateway: () => Promise<unknown>
    finishGatewayBoot?: () => void
}): Promise<void> {
    beginBootPass()
    const hold = gateway.holdGatewayHealth()
    let released = false
    const release = () => {
        if (released) return
        released = true
        hold()
        gateway.finishGatewayBoot?.()
        finishBootPass()
    }
    const unfinished = (message: string, linkLeft = false): never => {
        markBootIncomplete()
        throw new BootPassIncomplete(message, linkLeft)
    }
    // A gateway that does not start keeps the hold: profiles were not checked, so the runtime must not start on them.
    await gateway.startGateway()
    const startedAt = Date.now()
    const pass = (async () => {
        try {
            await recompileOutdatedHarnessProfiles()
        } catch (error) {
            logger.error(`[harness] profile recompile at start failed: ${getErrorMessage(error)}`)
        }
        // One folder that cannot be read, or one older config that cannot be moved, is named and skipped
        // when that path is not a link. The rest of the pass still finishes, so ping and the runtime are
        // not held for that profile. A link left on a load path, and a link above the profiles directory
        // that this sweep refuses, stay unfinished: the runtime must not start while that link is there.
        let loadable: string[] = []
        try {
            const profile = await loadHarness('profile.mjs')
            loadable = await withProfileLock(async () => profile.setAsideOutdatedConfigs())
        } catch (error) {
            const linkFailure = Boolean(error && typeof error === 'object' && (error as { code?: string }).code === 'profile_link')
            if (linkFailure) unfinished(`profile link still on the load path: ${getErrorMessage(error)}`, true)
            unfinished(`profiles could not be checked for an older compiler: ${getErrorMessage(error)}`)
        }
        const stillLinked: string[] = []
        for (const dir of loadable) {
            let linked = false
            try {
                linked = fs.lstatSync(dir).isSymbolicLink()
            } catch {
                linked = false
            }
            if (linked) {
                stillLinked.push(dir)
                continue
            }
            logger.error(
                `[harness] skipped profile ${dir}: config.yaml from an older compiler could not be set aside. The other profiles still start.`
            )
        }
        // A link left on the load path is not a skipped config. The runtime must not start while it is there.
        if (stillLinked.length) unfinished(`profile link still on the load path: ${stillLinked.join(', ')}`, true)
        release()
    })()

    const capMs = bootPassCapMs()
    let timer: ReturnType<typeof setTimeout> | undefined
    const capped = new Promise<'cap'>((resolve) => {
        timer = setTimeout(() => resolve('cap'), capMs)
        timer.unref?.()
    })
    let winner: 'cap' | 'done' | Error
    try {
        winner = await Promise.race([
            pass.then(
                () => 'done' as const,
                (error: unknown) => (error instanceof Error ? error : new Error(String(error)))
            ),
            capped
        ])
    } finally {
        if (timer) clearTimeout(timer)
    }
    if (winner === 'cap') {
        const seconds = Math.round(capMs / 1000)
        logger.warn(
            `[harness] profile recompile is still running after ${seconds}s (cap ${seconds}s). ` +
                'It continues in the background. Chat and prediction answer 503 until it finishes.'
        )
        if (bootActive) markBootFailed(bootActive, 'boot recompile stopped at the cap')
        openBootAfterCap()
        void pass.catch((error) => {
            // The cap already opened ping. A link still on the load path keeps gateway health held, so the
            // runtime does not start. Any other unfinished pass releases that hold so the runtime is not left down.
            logger.error(`[harness] profile compile at start did not finish: ${getErrorMessage(error)}`)
            markBootIncomplete()
            if (error instanceof BootPassIncomplete && error.linkLeft) return
            release()
        })
        return
    }
    if (winner instanceof Error) {
        markBootIncomplete()
        logger.error(`[harness] profile compile at start did not finish: ${winner.message}`)
        const left = Math.max(0, capMs - (Date.now() - startedAt))
        const linkLeft = winner instanceof BootPassIncomplete && winner.linkLeft
        const flip = setTimeout(() => {
            // Ping opens at the cap. A link that is still there keeps gateway health held.
            if (linkLeft) {
                openBootAfterCap()
                return
            }
            release()
        }, left)
        flip.unref?.()
        throw winner
    }
}

// Each record is read again and compiled under its name lock and the profile lock (the order saves use), so a save,
// sync or delete that ran while this waited is what gets compiled, or the deleted record is skipped. One failure
// is logged and the rest still run.
/** Tests start a fresh runtime after another test in this process already configured one. */
export function resetHarnessRuntimeForTests() {
    runtimeConfigured = undefined
    bootFailures.clear()
    bootActive = null
}

// After an upgrade from a release without durable compiled settings, a used published team and
// a never-compiled record can both have an empty profile directory. Only recover the exact Live
// roster belonging to this workspace and canvas. A saved draft or a similarly named team is insufficient.
async function recoverablePublishedRoster(record: HarnessRow) {
    if (!record.workspaceId || !record.chatflowId || !UUID.test(record.chatflowId)) return false
    const { ChatFlow, EnumChatflowType } = await import('../../database/entities/ChatFlow')
    const app = getRunningExpressApp()
    const row = await app.AppDataSource.getRepository(ChatFlow).findOne({
        select: { flowData: true },
        where: {
            id: record.chatflowId,
            workspaceId: record.workspaceId,
            name: record.name,
            type: EnumChatflowType.HARNESS,
            cliUnpublished: false
        }
    })
    if (!row) return false
    const sync = await loadHarness('sync-from-flow.mjs')
    if (sync.harnessCanvasIsPlaceholder(row.flowData)) return false
    const canvas = sync.rosterFromFlow(
        {
            name: record.name,
            workspaceId: record.workspaceId,
            chatflowId: record.chatflowId,
            flowData: row.flowData,
            componentNodes: app.nodesPool?.componentNodes
        },
        { inheritSavedFields: false }
    )
    // Published JSON omits undefined fields. Compare all role assignments and model bindings.
    const roles = (v: Record<string, unknown>) => JSON.parse(JSON.stringify([v.chief, v.specialists]))
    return isDeepStrictEqual(roles(canvas), roles(record))
}

export async function recompileOutdatedHarnessProfiles(): Promise<Array<{ name: string; status: string; error?: string }>> {
    const [profile, store] = await Promise.all([loadHarness('profile.mjs'), loadHarness('store.mjs')])
    let names: string[]
    try {
        names = store.listHarnessNames()
    } catch (error) {
        logger.warn(`[harness] profiles were not checked for an older compiler: ${getErrorMessage(error)}`)
        return []
    }
    const results: Array<{ name: string; status: string; error?: string }> = []
    for (const name of names) {
        // Compiling is synchronous file work: a turn of the event loop between records lets /health answer its 503.
        // A timer, not setImmediate: the loop then passes the poll phase, where a waiting HTTP request is read.
        await new Promise((resolve) => setTimeout(resolve, 0))
        bootActive = name
        let done: Array<{ name: string; status: string; error?: string }> = []
        try {
            done = await withNameLock(name, () =>
                withProfileLock(async () => {
                    let record
                    try {
                        record = store.getHarness(name)
                    } catch (error) {
                        // One unreadable record is reported once, by markBootFailed. The others still run.
                        return [{ name, status: 'failed', error: getErrorMessage(error) }]
                    }
                    if (!record) return []
                    if (preparesBundledProfiles() && profile.needsPublishedProfileRecovery?.(record)) {
                        const recoverMissing = await recoverablePublishedRoster(record)
                        // Another server can change the PostgreSQL record during the canvas lookup.
                        const current = store.getHarness(name)
                        if (!isDeepStrictEqual(current, record)) return []
                        return profile.recompileOutdatedProfiles([current], { log: logger, recoverMissing })
                    }
                    return profile.recompileOutdatedProfiles([record], { log: logger })
                })
            )
        } catch (error) {
            done = [{ name, status: 'failed', error: getErrorMessage(error) }]
        } finally {
            if (bootActive === name) bootActive = null
        }
        for (const row of done) {
            if (row.status === 'failed') markBootFailed(row.name, row.error || 'compile failed')
            else if (row.status === 'recompiled') clearBootFailure(row.name)
        }
        results.push(...done)
    }
    return results
}

// Registers once. contextFor itself runs only when a server-initiated harness run asks for options.
function configureRuntime(): Promise<void> {
    if (!runtimeConfigured) {
        runtimeConfigured = loadHarness('run.mjs')
            .then(async (engine) => {
                bindHarnessAvailability(engine)
                engine.configureHarnessRuntime({ contextFor })
                // Before the gateway answers: the start script launches Hermes only once /health answers, and Hermes
                // reads each profile's config.yaml from disk. A compile binds the listener, so /health is held meanwhile.
                const gateway = await loadHarness('gateway.mjs')
                await recompileBeforeHermes(gateway)
                // Removes abandoned try folders and stops try MCP bridges that outlived their profile or runtime.
                gateway.startTrySweeper?.()
                // Logs (or, with CUTTLELY_HARNESS_ORPHAN_SWEEP=delete, removes) profiles whose harness was deleted.
                const cleanup = await loadHarness('cleanup.mjs')
                await cleanup.sweepOrphanHarnessProfiles().catch((error: unknown) => {
                    logger.warn(`[harness] orphan profile sweep failed: ${getErrorMessage(error)}`)
                })
            })
            .catch((error) => {
                runtimeConfigured = undefined
                throw error
            })
    }
    return runtimeConfigured
}

// The server calls this once it listens. Importing this module starts nothing: CLI commands such as `pnpm user` load it
// too (oclif reads every command), and the running server already holds the gateway port.
const startHarnessRuntime = () => {
    // Ping stays 503 from this moment, including while the harness modules load, until the compile finishes
    // or the startup cap opens it. A module that fails to load must not leave ping at 503 past that cap.
    beginBootPass()
    const flip = setTimeout(() => openBootAfterCap(), bootPassCapMs())
    flip.unref?.()
    void configureRuntime().catch((error) => {
        logger.warn(`[harness] runtime context was not configured: ${getErrorMessage(error)}`)
        markBootIncomplete()
    })
}

// Runs in the background: a failed warm-up only means the next chat pays the cold start.
const warmHarnesses = (names?: string[]) => {
    if (!preparesBundledProfiles() || process.env.CUTTLELY_WARM_HERMES === 'false') return
    return configureRuntime()
        .then(() => loadHarness('run.mjs'))
        .then((engine) =>
            engine.warmHarnessProfiles({
                names: names ? [...new Set([...names, ...bootFailures.keys()])] : undefined,
                onCompiled: clearBootFailure,
                mode: process.env.CUTTLELY_WARM_HERMES === 'true' ? 'full' : 'probe',
                lock: (compile: () => unknown) => withProfileLock(() => Promise.resolve(compile()))
            })
        )
        .catch((error) => logger.warn(`[harness] Hermes warm-up failed: ${getErrorMessage(error)}`))
}

// Tests replace these to make a step fail, or to stand in for the chat flow delete.
export const harnessDeleteHooks = {
    removeSchedule: async (name: string): Promise<unknown> => (await loadHarness('schedule.mjs')).deleteSchedule(name),
    // The chat flow service registers its delete when it loads, so this module does not import it.
    deleteCanvas: async (chatflowId: string, workspaceId: string): Promise<unknown> => {
        if (!harnessCanvasDelete.run) {
            throw new AppError(
                StatusCodes.INTERNAL_SERVER_ERROR,
                `The canvas ${chatflowId} could not be deleted: the chat flow service is not loaded.`
            )
        }
        return harnessCanvasDelete.run(chatflowId, workspaceId)
    }
}

type HarnessRow = { name: string; chatflowId?: string | null; workspaceId?: string | null; [key: string]: unknown }
type CanvasState = { state: 'present' | 'missing' | 'unknown'; workspaceId?: string | null; type?: string | null; cliUnpublished?: boolean }

// The canvas row a harness was built from. 'unknown' is a failed lookup: callers never treat it as a missing canvas.
export function canvasRowQuery(dataSource: DataSource, chatflowId: string) {
    const table = 'chat_flow'
    const column = (name: string) => `${quoteIdent(dataSource, table)}.${quoteIdent(dataSource, name)}`
    return dataSource
        .createQueryBuilder()
        .select(column('id'), 'id')
        .addSelect(column('workspaceId'), 'workspaceId')
        .addSelect(column('type'), 'type')
        .addSelect(column('cliUnpublished'), 'cliUnpublished')
        .from(table, table)
        .where(`${column('id')} = :id`, { id: chatflowId })
}

export const harnessCanvasLookup = {
    find: async (chatflowId: string, dataSource?: DataSource): Promise<CanvasState> => {
        try {
            const row = await canvasRowQuery(dataSource ?? getRunningExpressApp().AppDataSource, chatflowId).getRawOne()
            if (!row) return { state: 'missing' }
            const ws = row.workspaceId ?? row.workspaceid
            const marker = row.cliUnpublished ?? row.cliunpublished
            return {
                state: 'present',
                workspaceId: typeof ws === 'string' && ws ? ws : null,
                type: row.type ?? null,
                cliUnpublished: marker === true || marker === 1 || marker === '1'
            }
        } catch (error) {
            logger.warn(`[harness] canvas lookup failed: ${getErrorMessage(error)}`)
            return { state: 'unknown' }
        }
    }
}

async function canvasState(record: { chatflowId?: string | null }, dataSource?: DataSource): Promise<CanvasState | null> {
    const chatflowId = typeof record?.chatflowId === 'string' ? record.chatflowId : ''
    if (!UUID.test(chatflowId)) return null
    return dataSource ? harnessCanvasLookup.find(chatflowId, dataSource) : harnessCanvasLookup.find(chatflowId)
}

// The roster store may become visible before the publishing transaction commits.
// A named request must not use that roster until its persisted shell becomes Live.
async function assertRosterPublished(record: { chatflowId?: string | null }, name: string, dataSource?: DataSource) {
    const canvas = await canvasState(record, dataSource)
    if (canvas?.state === 'unknown') throw new AppError(StatusCodes.SERVICE_UNAVAILABLE, 'The Harness canvas is unavailable. Try again.')
    if (canvas?.cliUnpublished) throw notFound(name)
    return canvas
}

// A harness built on a canvas whose canvas row is gone. A harness saved through the API has no canvas and is never an orphan.
async function isOrphan(record: { chatflowId?: string | null }, dataSource?: DataSource): Promise<boolean> {
    return (await canvasState(record, dataSource))?.state === 'missing'
}

// Key lists and the schedule go before the file, and a failure keeps the harness: a later harness with this name
// must not inherit the old key grants or the old owner's schedule. The file holds the roster, specialists and playbooks.
async function removeHarnessRecord(name: string, workspaceId: string) {
    // Gateway tokens first: when revocation fails, nothing of the harness is removed.
    if (!(await revokeRuntimeTokens(name))) {
        throw new AppError(
            StatusCodes.INTERNAL_SERVER_ERROR,
            `Harness "${name}" was not deleted, because its gateway tokens could not be revoked. Try again.`
        )
    }
    try {
        await removeRevokedHarness(name, workspaceId)
    } catch (error) {
        await reopenRuntimeTokens(name)
        throw error
    }
}

async function removeRevokedHarness(name: string, workspaceId: string) {
    try {
        const { removeHarnessFromKeyLists } = await import('./apiAccess')
        await removeHarnessFromKeyLists(workspaceId, name)
    } catch (error) {
        logger.warn(`[harness] ${name} was not deleted: removing it from API key lists failed: ${getErrorMessage(error)}`)
        throw new AppError(
            StatusCodes.INTERNAL_SERVER_ERROR,
            `Harness "${name}" was not deleted, because it could not be removed from API key lists. Try again.`
        )
    }
    try {
        await harnessDeleteHooks.removeSchedule(name)
    } catch (error) {
        logger.warn(`[harness] ${name} was not deleted: removing its schedule failed: ${getErrorMessage(error)}`)
        throw new AppError(
            StatusCodes.INTERNAL_SERVER_ERROR,
            `Harness "${name}" was not deleted, because its schedule could not be removed. Try again.`
        )
    }
    // Revokes the harness gateway tokens, removes the store file, then its runtime profile and specialist profiles.
    const cleanup = await loadHarness('cleanup.mjs')
    try {
        await cleanup.deleteHarnessAndProfiles(name, { revoked: true })
    } catch (error) {
        logger.warn(`[harness] ${name} was not deleted: ${getErrorMessage(error)}`)
        throw new AppError(
            StatusCodes.INTERNAL_SERVER_ERROR,
            `Harness "${name}" was not deleted, because its gateway tokens could not be revoked. Try again.`
        )
    }
}

async function deleteRunRows(names: string[]) {
    const lock = await loadHarness('lock.mjs')
    lock.immediate(
        (db: { dialect?: string; prepare: (sql: string) => { all: () => Array<{ name: string }>; run: (name: string) => unknown } }) => {
            const tables =
                db.dialect === 'postgres'
                    ? ['run_history', 'run_results']
                    : db
                          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('run_history', 'run_results')")
                          .all()
                          .map((row) => row.name)
            for (const table of tables) {
                const remove = db.prepare(`DELETE FROM ${table} WHERE harness_name = ?`)
                for (const name of names) remove.run(name)
            }
        }
    )
}

// Run history and stored results of a deleted harness. Best effort: a leftover run row is not readable once the
// harness is gone, because every run route needs the harness first.
export async function purgeHarnessRuns(names: string[]) {
    if (!names.length) return
    try {
        await deleteRunRows(names)
    } catch (error) {
        logger.warn(`[harness] run history cleanup for ${names.join(', ')} failed: ${getErrorMessage(error)}`)
    }
}

const STAGED = '.json.deleting'

// A name that has no harness record yet. A schedule or run rows left under it by an earlier delete whose cleanup
// failed are cleared first, so a new harness, possibly in another team, never sees the old team's history or schedule.
// A failure refuses the save.
// A staged canvas delete still holds the name until its transaction ends: it may roll back and need it again.
async function assertNotStaged(name: string) {
    const records = await loadHarness('record-files.mjs')
    if (records.recordExists(`${name}${STAGED}`)) {
        throw new AppError(StatusCodes.CONFLICT, `Harness name "${name}" is being deleted. Try again in a moment.`)
    }
}

// One writer per harness name in this process: a canvas delete holds the name from staging until its commit or
// restore, and a canvas sync holds it from the name check through the record write, so the two never interleave.
const nameLocks = new Map<string, Promise<void>>()
export async function acquireNameLock(name: string): Promise<() => void> {
    const previous = nameLocks.get(name) || Promise.resolve()
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    const tail = previous.then(() => held)
    nameLocks.set(name, tail)
    await previous
    let released = false
    return () => {
        if (released) return
        released = true
        release()
        if (nameLocks.get(name) === tail) nameLocks.delete(name)
    }
}

// A restart clears every in-process lock. Tests call this to stand in for one.
export function resetNameLocks() {
    nameLocks.clear()
}

// Profile directories are shared across names (a + b--c and a--b + c join to the same one), so every save holds this
// one lock from its conflict check through its compile. It is always taken after the name lock, never before, and
// nothing holding it waits for a name lock.
const PROFILE_LOCK = '\u0000profiles'

export function withProfileLock<T>(fn: () => Promise<T>): Promise<T> {
    return withNameLock(PROFILE_LOCK, fn)
}

export async function withNameLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
    const release = await acquireNameLock(name)
    try {
        return await fn()
    } finally {
        release()
    }
}

// A canvas sync: the name check and the record write hold the name lock. The check claims the name with the roster
// about to be written, so a delete that finished while this waited leaves nothing the write would compile over.
export async function syncUnderNameLock<T>(
    name: string,
    workspaceId: string | null | undefined,
    roster: { specialists?: Array<{ name?: unknown }> } | null,
    write: () => Promise<T>
): Promise<T> {
    return withNameLock(name, () =>
        withProfileLock(async () => {
            await assertNameAvailable(name, workspaceId, { claiming: true, record: roster })
            const result = await write()
            // A successful canvas republish clears a latched boot failure so assertHarnessAvailable stops returning 503.
            clearBootFailure(name)
            return result
        })
    )
}

// record: the harness about to be saved, when known. The profile names it compiles into (fitted names of long names
// included) are checked for leftovers too.
export async function clearStaleNameData(name: string, record?: { specialists?: Array<{ name?: unknown }> } | null) {
    await assertNotStaged(name)
    // Profiles, sessions and specialist workspaces an earlier delete could not remove (a runtime that did not confirm
    // it stopped, a file that could not be removed) must not pass to the new harness. When they cannot be removed now,
    // the save is refused.
    let leftover: string[] = []
    try {
        const cleanup = await loadHarness('cleanup.mjs')
        const expected: string[] = []
        if (Array.isArray(record?.specialists)) {
            const profile = await loadHarness('profile.mjs')
            for (const specialist of record!.specialists!) {
                try {
                    expected.push(profile.specialistProfileName(name, specialist?.name))
                } catch {
                    // A name that cannot get a profile fails the save later, with its own message.
                }
            }
        }
        const outcome = await cleanup.removeHarnessProfiles(name, { reason: 'name saved again', expected })
        leftover = outcome?.error ? ['(error)'] : outcome?.kept || []
    } catch (error) {
        logger.warn(`[harness] leftover profiles of ${name} could not be removed: ${getErrorMessage(error)}`)
        leftover = ['(error)']
    }
    if (leftover.length) {
        throw new AppError(
            StatusCodes.SERVICE_UNAVAILABLE,
            `Harness "${name}" was not saved, because profiles left by an earlier harness with this name could not be removed. Try again.`
        )
    }
    try {
        await harnessDeleteHooks.removeSchedule(name)
        await deleteRunRows([name])
    } catch (error) {
        logger.warn(`[harness] stale data under ${name} could not be cleared: ${getErrorMessage(error)}`)
        throw new AppError(
            StatusCodes.SERVICE_UNAVAILABLE,
            `Harness "${name}" was not saved, because data left by an earlier harness with this name could not be cleared. Try again.`
        )
    }
}

type KeyListManager = Parameters<typeof import('./apiAccess').removeHarnessFromKeyLists>[2]

/**
 * The cascade from a HARNESS canvas delete. The chat flow delete calls this inside its database transaction, after the
 * canvas row delete, with that transaction's manager:
 * - API key grants are removed through the same manager, so they commit or roll back with the canvas.
 * - Each record file is moved aside to `<name>.json.deleting`, not removed. `restore` moves it back when the transaction
 *   fails; `commit` removes it after the transaction commits. A process that stops in between leaves the staged file,
 *   and the startup cleanup puts it back when the canvas is still there or removes it when the canvas is gone.
 * - The schedule and run history are in the harness database, outside the transaction. `commit` removes them, and a
 *   later harness with the same name clears anything left (clearStaleNameData).
 */
export async function removeHarnessesForCanvas(chatflowId: string, workspaceId: string, manager?: KeyListManager) {
    const store = await loadHarness('store.mjs')
    const fromCanvas = (row: HarnessRow | null | undefined) =>
        Boolean(row) && row!.chatflowId === chatflowId && (!row!.workspaceId || row!.workspaceId === workspaceId)
    let rows: HarnessRow[] = store.listHarnesses().filter(fromCanvas)
    const records = await loadHarness('record-files.mjs')
    const staged: string[] = []
    const releases: Array<() => void> = []
    for (const row of rows) releases.push(await acquireNameLock(row.name))
    // Read again under the locks: while this waited, a record may have been deleted, or replaced by a harness of another
    // canvas or team, which this cascade must not touch.
    rows = rows.filter((row) => fromCanvas(store.getHarness(row.name)))
    const releaseAll = () => releases.forEach((release) => release())
    const putAllBack = () => {
        for (const name of staged) {
            if (records.recordExists(`${name}${STAGED}`)) records.restoreRecord(name)
        }
    }
    const revokedNames: string[] = []
    const reopenAll = async () => {
        for (const name of revokedNames) await reopenRuntimeTokens(name)
    }
    const restore = async () => {
        try {
            putAllBack()
        } finally {
            releaseAll()
            await reopenAll()
        }
    }
    // Gateway tokens before anything in the canvas transaction: a failure throws, so the canvas delete rolls back
    // with every grant, record, schedule and run still in place.
    for (const row of rows) {
        if (!(await revokeRuntimeTokens(row.name))) {
            releaseAll()
            await reopenAll()
            throw new AppError(
                StatusCodes.INTERNAL_SERVER_ERROR,
                `Harness "${row.name}" was not deleted, because its gateway tokens could not be revoked. Try again.`
            )
        }
        revokedNames.push(row.name)
    }
    try {
        const { removeHarnessFromKeyLists } = await import('./apiAccess')
        for (const row of rows) {
            await removeHarnessFromKeyLists(row.workspaceId || workspaceId, row.name, manager)
            records.stageRecord(row.name, row)
            staged.push(row.name)
        }
    } catch (error) {
        await restore()
        throw error
    }
    // The name locks stay held until every profile, schedule and run of the deleted names is gone, so a canvas sync
    // cannot save the name again halfway through the cleanup.
    const commit = async () => {
        try {
            const finished: string[] = []
            for (const name of staged) {
                // Tokens first: when revocation fails the staged record, schedule and runs stay; the startup settle retries.
                if (!(await revokeRuntimeTokens(name))) continue
                records.removeRecord(`${name}${STAGED}`)
                await removeRuntimeProfiles(name)
                // Stopping the runtime awaits: a record saved under the name meanwhile (outside the lock) owns the
                // schedule and runs now, so they stay.
                if (records.recordExists(`${name}.json`)) {
                    logger.warn(`[harness] ${name} was saved again during its delete; its schedule and runs are kept`)
                    continue
                }
                finished.push(name)
                await harnessDeleteHooks
                    .removeSchedule(name)
                    .catch((error: unknown) =>
                        logger.warn(`[harness] schedule cleanup for deleted ${name} failed: ${getErrorMessage(error)}`)
                    )
            }
            await purgeHarnessRuns(finished)
            try {
                const profile = await loadHarness('profile.mjs')
                await profile.removeTryProfileForFlow(chatflowId)
            } catch (error) {
                logger.warn(`[harness] try profile cleanup for deleted canvas ${chatflowId} failed: ${getErrorMessage(error)}`)
            }
            try {
                const session = await loadHarness('session.mjs')
                session.removeDraftSessions({ workspaceId, chatflowId })
            } catch (error) {
                logger.warn(`[harness] draft session cleanup for deleted canvas ${chatflowId} failed: ${getErrorMessage(error)}`)
            }
        } finally {
            releaseAll()
        }
    }
    return { names: [...staged], restore, commit }
}

// A delete that stopped after revokeRuntimeTokens: the harness stays and may register tokens again.
async function reopenRuntimeTokens(name: string) {
    try {
        const cleanup = await loadHarness('cleanup.mjs')
        cleanup.reopenHarness(name)
    } catch (error) {
        logger.warn(`[harness] could not reopen gateway tokens of ${name}: ${getErrorMessage(error)}`)
    }
}

// Revokes the gateway tokens of a harness being deleted. false (logged) when that failed: nothing is removed then.
async function revokeRuntimeTokens(name: string): Promise<boolean> {
    try {
        const cleanup = await loadHarness('cleanup.mjs')
        cleanup.revokeHarness(name)
        return true
    } catch (error) {
        logger.warn(`[harness] kept ${name}: revoking its gateway tokens failed: ${getErrorMessage(error)}`)
        return false
    }
}

// After the record file is gone: its runtime profile and specialist profiles. A failure is logged; the startup sweep
// reports what is left.
async function removeRuntimeProfiles(name: string) {
    try {
        const cleanup = await loadHarness('cleanup.mjs')
        await cleanup.removeHarnessProfiles(name, { revoked: true })
    } catch (error) {
        logger.warn(`[harness] runtime profiles of deleted ${name} were not removed: ${getErrorMessage(error)}`)
    } finally {
        await reopenRuntimeTokens(name)
    }
}

// Startup: finish or undo a canvas delete that stopped between staging a record and the end of its transaction.
async function settleStagedDeletes() {
    const records = await loadHarness('record-files.mjs')

    const restored: string[] = []
    const finished: string[] = []
    let entries: string[]
    try {
        entries = records.recordEntries()
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { restored, finished }
        throw error
    }
    for (const entry of entries.filter((item) => item.endsWith(STAGED))) {
        const name = entry.slice(0, -STAGED.length)
        let row: HarnessRow
        try {
            row = JSON.parse(records.readRecord(entry))
        } catch (error) {
            logger.warn(`[harness] staged delete ${entry} could not be read: ${getErrorMessage(error)}`)
            continue
        }
        const canvas = await canvasState(row)
        if (canvas?.state === 'present') {
            records.restoreRecord(name)
            restored.push(name)
        } else if (canvas?.state === 'missing') {
            // Under the name lock, like a delete: a save of the name waits until the cleanup is over, and a record
            // saved under the name before it took the lock keeps its schedule and runs.
            const done = await withNameLock(name, async () => {
                if (!(await revokeRuntimeTokens(name))) return false
                records.removeRecord(entry)
                await removeRuntimeProfiles(name)
                if (records.recordExists(`${name}.json`)) {
                    logger.warn(`[harness] ${name} was saved again during its delete; its schedule and runs are kept`)
                    return false
                }
                await harnessDeleteHooks.removeSchedule(name).catch(() => undefined)
                await purgeHarnessRuns([name])
                return true
            })
            if (done) finished.push(name)
        }
    }
    return { restored, finished }
}

/**
 * The card delete. A harness with its canvas goes through the chat flow delete, which removes the canvas, its messages
 * and the harness record in one transaction. A harness without a canvas (saved through the API, or an orphan whose
 * canvas is already gone) is removed directly.
 */
const deleteHarness = async (name: string, workspaceId?: string | null) => {
    const harness = await requireHarness(name, workspaceId)
    const ws = harness.workspaceId || workspaceOf(workspaceId)
    const canvas = await canvasState(harness)
    if (canvas?.state === 'unknown') {
        throw new AppError(
            StatusCodes.SERVICE_UNAVAILABLE,
            `Harness "${name}" was not deleted, because its canvas could not be read. Try again.`
        )
    }
    const store = await loadHarness('store.mjs')
    // A record under the name that is not the one this delete started with was saved since, and is left alone.
    const replaced = () => {
        const current = store.getHarness(name)
        return (
            Boolean(current) &&
            (current.chatflowId !== harness.chatflowId ||
                (current.workspaceId || ws) !== ws ||
                // Deleted and saved again under the same name and team: a new record, with its own creation time.
                (current.createdAt || '') !== (harness.createdAt || ''))
        )
    }
    if (canvas?.state === 'present' && canvas.type === 'HARNESS' && canvas.workspaceId === ws) {
        // The cascade removes the record, its profiles and its runs under the name lock.
        await harnessDeleteHooks.deleteCanvas(harness.chatflowId, ws)
        if (replaced()) return { name, deleted: true }
    }
    // The name lock is held through the record, profile and run cleanup, so a canvas sync cannot save the name midway.
    return withNameLock(name, async () => {
        if (replaced()) return { name, deleted: true }
        if (store.getHarness(name)) await removeHarnessRecord(name, ws)
        // Stopping the runtime awaits: a record saved meanwhile owns the run history under the name now.
        if (!store.getHarness(name)) await purgeHarnessRuns([name])
        return { name, deleted: true }
    })
}

/**
 * Startup cleanup for harness records left behind by canvas deletes made before the cascade existed. Only a canvas
 * lookup that answered "no such row" counts; a failed lookup leaves the record alone. Running it again finds nothing.
 */
export async function removeOrphanHarnesses() {
    const settled = await settleStagedDeletes()
    if (settled.restored.length) logger.info(`[harness] restored ${settled.restored.join(', ')}: the canvas delete did not finish`)
    const store = await loadHarness('store.mjs')
    const removed: string[] = []
    for (const row of store.listHarnesses() as HarnessRow[]) {
        if (!(await isOrphan(row))) continue
        try {
            const owner = await ownerOf(row)
            // Checked again under the lock: while this waited, another delete may have finished and a canvas sync saved
            // a new harness under the name, which this sweep must not touch.
            const done = await withNameLock(row.name, async () => {
                const current = store.getHarness(row.name) as HarnessRow | undefined
                if (!current || current.chatflowId !== row.chatflowId || (current.workspaceId || '') !== (row.workspaceId || ''))
                    return false
                if (!(await isOrphan(current))) return false
                await removeHarnessRecord(row.name, owner || '')
                return true
            })
            if (!done) continue
            removed.push(row.name)
        } catch (error) {
            logger.warn(`[harness] orphan ${row.name} was kept: ${getErrorMessage(error)}`)
        }
    }
    // A name saved again while its runtime was shutting down keeps its run history.
    await purgeHarnessRuns(removed.filter((name) => !store.getHarness(name)))
    if (removed.length) logger.info(`[harness] removed ${removed.length} harness(es) whose canvas was deleted: ${removed.join(', ')}`)
    return { removed: [...settled.finished, ...removed] }
}

const QUESTION_LIMIT = 100000
const CHAT_ID = /^[A-Za-z0-9_.:-]{1,128}$/

function questionOf(body: Record<string, unknown>) {
    if (typeof body?.question === 'string') return body.question
    if (typeof body?.input === 'string') return body.input
    return ''
}

function httpHarnessError(error: unknown) {
    const code = (error as { code?: string })?.code
    if (code === 'RUNTIME_UNAVAILABLE') return toPredictionError(error)
    const message = getErrorMessage(error)
    if (code === 'not_found') return new AppError(StatusCodes.NOT_FOUND, message)
    if (code === 'name_clash' || code === 'name_taken') return new AppError(StatusCodes.CONFLICT, message)
    if (code === 'bad_name' || code === 'bad_session' || code === 'bad_schedule') return new AppError(StatusCodes.BAD_REQUEST, message)
    if (code === 'wait_access_denied') return new AppError(StatusCodes.FORBIDDEN, message)
    if (code === 'wait_access_unavailable') return new AppError(StatusCodes.SERVICE_UNAVAILABLE, message)
    if (code === 'busy') return Object.assign(new AppError(StatusCodes.CONFLICT, message), { code: 'busy' })
    if (code === 'harness_changed') return new AppError(StatusCodes.CONFLICT, 'Harness changed after authorization. Retry the report.')
    if ((error as { harnessError?: boolean })?.harnessError) return new AppError(StatusCodes.UNPROCESSABLE_ENTITY, message)
    return new AppError(StatusCodes.INTERNAL_SERVER_ERROR, message)
}

const requireHarness = async (name: string, workspaceId?: string | null, dataSource?: DataSource, markOrphan = false) => {
    const ws = workspaceOf(workspaceId)
    const store = await loadHarness('store.mjs')
    let harness
    try {
        harness = store.getHarness(name)
    } catch (error) {
        throw httpHarnessError(error)
    }
    if (!harness) throw notFound(name)
    const owner = await ownerOf(harness, dataSource)
    if (!inWorkspace(owner, ws)) throw notFound(name)
    const canvas = await assertRosterPublished(harness, name, dataSource)
    if (!harness.workspaceId && owner) {
        const claimed = store.claimWorkspace(name, owner)
        if (claimed) harness = claimed
    }
    return markOrphan && canvas?.state === 'missing' ? { ...harness, orphaned: true } : harness
}

// apiKeyId null is a signed-in person, who sees every run. A key sees only the runs it started.
type CallerScope = { apiKeyId?: string | null; sessionUserId?: string }

export async function managedFileOwnerTag(scope: CallerScope, workspaceId: string, chatId: string): Promise<string | null> {
    const caller = scope.apiKeyId
        ? { via: 'api_key', apiKeyId: scope.apiKeyId }
        : { via: 'session', tryOwner: scope.sessionUserId ? 'user:' + scope.sessionUserId : '' }
    const uploads = await loadHarness('prediction-files.mjs')
    return uploads.managedFileOwnerTag(caller, workspaceId, chatId)
}

async function visibleManagedRun(run: any, workspaceId: string | null | undefined, scope: CallerScope) {
    if (!run?.trace?.managedFileOwner) return true
    if (!workspaceId) return false
    return run.trace.managedFileOwner === (await managedFileOwnerTag(scope, workspaceId, run.chatId))
}

async function reconciledPublicRun(run: any, workspaceId: string | null | undefined, scope: CallerScope) {
    if (!run || !(await visibleManagedRun(run, workspaceId, scope))) return null
    if (!run.chatId || (!['queued', 'running'].includes(run.status) && run.error?.code !== 'interrupted')) return run
    const queue = await loadHarness('queue.mjs')
    try {
        if (!queue.reconcilePublicQueueRun(run, workspaceId)) return run
    } catch {
        throw new AppError(StatusCodes.SERVICE_UNAVAILABLE, 'The saved run is being recovered. Retry shortly.')
    }
    const history = await loadHarness('history.mjs')
    // A worker can finish between the lease check and this read, adding an upload owner's tag.
    const current = history.getRun(run.harness, run.id, { apiKeyId: scope.apiKeyId ?? null })
    return current && (await visibleManagedRun(current, workspaceId, scope)) ? current : null
}

const listRuns = async (name: string, workspaceId?: string | null, scope: CallerScope = {}) => {
    await requireHarness(name, workspaceId)
    const history = await loadHarness('history.mjs')
    const runs = history.listRuns(name, { limit: 50, apiKeyId: scope.apiKeyId ?? null })
    const visible = await Promise.all(runs.map((run: unknown) => reconciledPublicRun(run, workspaceId, scope)))
    return visible.filter(Boolean)
}

const getRun = async (name: string, runId: string, workspaceId?: string | null, scope: CallerScope = {}) => {
    await requireHarness(name, workspaceId)
    const history = await loadHarness('history.mjs')
    const run = history.getRun(name, runId, { apiKeyId: scope.apiKeyId ?? null })
    const visible = await reconciledPublicRun(run, workspaceId, scope)
    if (!visible) {
        throw new AppError(StatusCodes.NOT_FOUND, `Run ${runId} was not found.`)
    }
    return visible
}

const getRunDiagnostics = async (name: string, runId: string, workspaceId?: string | null, scope: CallerScope = {}) => {
    await getRun(name, runId, workspaceId, scope)
    const history = await loadHarness('history.mjs')
    return history.getRunDiagnostics(name, runId)
}

// A harness route acts for a person or an API key. Anything else, including no caller, is refused before the harness is read.
function assertRouteCaller(name: string, caller: IHarnessCaller | undefined): asserts caller is IHarnessCaller {
    if (caller?.via === 'session') return
    if (caller?.via === 'api_key' && typeof caller.apiKeyId === 'string' && caller.apiKeyId && Array.isArray(caller.harnesses)) {
        if (caller.harnesses.includes(name)) return
        throw new AppError(StatusCodes.FORBIDDEN, `This API key may not run harness "${safeHarnessName(name)}".`)
    }
    throw new AppError(StatusCodes.FORBIDDEN, 'A harness run needs a signed-in person or an API key.')
}

function callerKeyId(caller: IHarnessCaller): string | null {
    return caller.via === 'api_key' ? caller.apiKeyId : null
}

function validateRunMode(name: string, mode: unknown, images: unknown): 'router' | 'agent' {
    if (mode !== 'router' && mode !== 'agent') {
        throw new AppError(StatusCodes.BAD_REQUEST, 'mode must be "router" or "agent".')
    }
    if (mode === 'agent' && images != null && (!Array.isArray(images) || images.length > 0)) {
        throw new AppError(StatusCodes.BAD_REQUEST, 'mode "agent" does not accept images yet; use router mode')
    }
    if (mode === 'agent' && name.toLowerCase() === 'default') {
        throw new AppError(
            StatusCodes.BAD_REQUEST,
            `Harness "${name}" cannot run in agent mode: the runtime reserves the profile name "default". Rename the harness to use agent mode.`
        )
    }
    return mode
}

// A first check has no published roster to resolve. Only replayCheck can set
// this in-process field. JSON, route options and the compiled candidate cannot.
const firstReplay = Symbol('first private Anchor draft')
type InitialReplay = { [firstReplay]?: () => Promise<void> }

const assertRunRequest = async (
    name: string,
    body: Record<string, unknown>,
    workspaceId: string | null | undefined,
    caller: IHarnessCaller | undefined,
    access: InitialReplay & {
        allowFlow?: boolean
        expectedChatflowId?: string
        dataSource?: DataSource
        canvasRecord?: Record<string, any>
    } = {}
) => {
    // A canvas run may act for a flow that has no list of its own. Named harness routes still refuse that caller.
    if (!(access.allowFlow && caller?.via === 'flow')) assertRouteCaller(name, caller)
    const requestedMode = body?.mode === undefined ? undefined : validateRunMode(name, body.mode, body.images)
    if (
        caller?.via === 'api_key' &&
        caller.harnessIds !== undefined &&
        (!access.expectedChatflowId ||
            !Object.prototype.hasOwnProperty.call(caller.harnessIds, name) ||
            caller.harnessIds[name] !== access.expectedChatflowId)
    )
        throw new AppError(StatusCodes.FORBIDDEN, 'An authorized Harness canvas id is required for this access-key run.')
    const scope: CallerScope = { apiKeyId: callerKeyId(caller as IHarnessCaller) }
    const candidate = access.canvasRecord
    let harness
    if (access[firstReplay]) {
        if (
            !candidate ||
            caller?.via !== 'api_key' ||
            !access.expectedChatflowId ||
            candidate.chatflowId !== access.expectedChatflowId ||
            candidate.name !== name ||
            !workspaceId ||
            candidate.workspaceId !== workspaceId ||
            !candidate.tryId ||
            candidate.tryOwner !== 'api:' + caller.apiKeyId
        )
            throw notFound(name)
        await access[firstReplay]()
        harness = candidate
    } else {
        try {
            harness = await requireHarness(name, workspaceId, access.dataSource)
        } catch (error) {
            if (!candidate || caller?.via !== 'session' || !(error instanceof AppError) || error.statusCode !== StatusCodes.NOT_FOUND)
                throw error
            const canvas = await canvasState(candidate, access.dataSource)
            if (
                candidate.name !== name ||
                !canvas ||
                canvas.state !== 'present' ||
                canvas.cliUnpublished ||
                canvas.type !== 'HARNESS' ||
                !inWorkspace(canvas.workspaceId ?? null, workspaceOf(workspaceId)) ||
                candidate.workspaceId !== canvas.workspaceId
            )
                throw notFound(name)
            await assertNameAvailable(name, workspaceId, { claiming: true, readOnly: true, record: candidate })
            harness = candidate
        }
    }
    if (candidate && caller?.via === 'session') {
        if (candidate.name !== name || candidate.workspaceId !== workspaceOf(workspaceId)) throw notFound(name)
        assertSameCanvas(harness, candidate, name, true)
    }
    if (
        access.expectedChatflowId !== undefined &&
        (typeof harness.chatflowId !== 'string' || harness.chatflowId !== access.expectedChatflowId)
    ) {
        throw new AppError(StatusCodes.CONFLICT, 'Harness changed after authorization. Retry the report.')
    }
    const selected = candidate ?? harness
    const mode = requestedMode ?? validateRunMode(name, selected.chief?.mode ?? 'router', body?.images)
    const question = questionOf(body || {})
    if (!question.trim()) {
        throw new AppError(StatusCodes.BAD_REQUEST, 'A harness run needs a question.')
    }
    if (question.length > QUESTION_LIMIT) {
        throw new AppError(StatusCodes.BAD_REQUEST, `That question is longer than ${QUESTION_LIMIT} characters.`)
    }
    const rawChatId = body?.chatId
    if (rawChatId != null && rawChatId !== '') {
        if (typeof rawChatId !== 'string' || !CHAT_ID.test(rawChatId)) {
            throw new AppError(StatusCodes.BAD_REQUEST, 'chatId must be 1–128 characters of letters, numbers, "_", ".", ":", or "-".')
        }
        // A chat's turns are the context of the next one, so another caller's chat is not continued.
        const history = await loadHarness('history.mjs')
        if (history.chatBelongsToOtherCaller(harness.name, rawChatId, scope.apiKeyId ?? null)) {
            throw new AppError(StatusCodes.FORBIDDEN, 'That chatId belongs to another caller. Use a new chatId.')
        }
    }
    return { harness, question, mode, chatId: typeof rawChatId === 'string' && rawChatId ? rawChatId : `playground-${randomUUID()}` }
}

function recordedId(row: Record<string, unknown> | null): string | undefined {
    return row && typeof row.id === 'string' ? row.id : undefined
}

// The queue worker copies the saved history id onto the job result. It is not part of the public payload.
function takeJobRunId(payload: unknown): string | undefined {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !('runId' in payload)) return undefined
    const record = payload as { runId?: unknown }
    const runId = typeof record.runId === 'string' ? record.runId : undefined
    delete record.runId
    return runId
}

// Test seam: pause after admission and context loading, before runtime name resolution.
export const runAdmissionHooks: { beforeDispatch: null | (() => Promise<void>) } = { beforeDispatch: null }

const startRun = async (
    name: string,
    body: Record<string, unknown>,
    opts: InitialReplay & {
        recheckCanvasAccess?: () => Promise<void>
        source?: string
        signal?: AbortSignal
        onEvent?: (event: { type: string }) => void
        onAnswerPins?: (receipt: AnswerPins) => void
        // Set only for the canvas and Try it. The external runs route leaves this unset and reads the saved harness.
        record?: Record<string, unknown>
        workspaceId?: string | null
        // Publish check. The try profile is still used. History, the session and captured analyst rows are not.
        replay?: boolean
        // An id already returned to the caller. The run history row uses it.
        runId?: string
        // Who the run acts for. An API key's id is stored on the history row.
        caller: IHarnessCaller
        sessionUserId?: string
        // Set by the canvas run. A flow with no list of its own may start that canvas.
        allowFlow?: boolean
        // Required for enforced key callers; retained through runtime and queue name re-resolution.
        expectedChatflowId?: string
        // Serialized parent identity and depth for specialist calls to another same-server flow.
        nestedFlowCaller?: INestedFlowCaller
        nestedFlowDepth?: number
        runtime?: NestedFlowExecutionRuntime
    }
) => {
    assertHarnessAvailable(name)
    const prepared = await assertRunRequest(name, body, opts.workspaceId, opts.caller, {
        allowFlow: opts.allowFlow === true,
        expectedChatflowId: opts.expectedChatflowId,
        dataSource: opts.runtime?.appDataSource,
        canvasRecord: opts.record,
        ...(opts.replay === true && opts[firstReplay] ? { [firstReplay]: opts[firstReplay] } : {})
    })
    await assertSelectedHarnessAvailable(name, { record: opts.record || prepared.harness, question: prepared.question })
    const apiKeyId = callerKeyId(opts.caller)
    if (!opts.runtime) await configureRuntime()
    const nestedFlowCaller = opts.nestedFlowCaller ?? nestedFlowCallerFromHarness(opts.caller, opts.sessionUserId)
    const nestedFlowDepth =
        Number.isInteger(opts.nestedFlowDepth) && (opts.nestedFlowDepth as number) >= 0 ? (opts.nestedFlowDepth as number) : 0
    let runtime: { componentNodes?: unknown; flowOptions?: Record<string, unknown> } | null = null
    try {
        const nested = {
            nestedFlowCaller,
            nestedFlowDepth,
            signal: opts.signal,
            tryOwner: typeof opts.record?.tryOwner === 'string' ? opts.record.tryOwner : opts.runtime?.tryOwner
        }
        runtime = opts.runtime
            ? contextFromRuntime(opts.record || prepared.harness, opts.runtime, nested)
            : await contextFor(prepared.harness, nested)
    } catch (error) {
        logger.warn(`[harness] ${name} playground context unavailable: ${getErrorMessage(error)}`)
        throw new AppError(StatusCodes.INTERNAL_SERVER_ERROR, 'Harness runtime context is not available.')
    }
    const engine = await loadHarness('run.mjs')
    const queued = engine.runQueuedHarness
    // A draft roster exists only in this process. The queue worker would load the saved harness instead.
    const run = !opts.record && process.env.CUTTLELY_HARNESS_QUEUE !== 'off' && typeof queued === 'function' ? queued : engine.runHarness
    const traceWorkspaceId = typeof prepared.harness.workspaceId === 'string' ? prepared.harness.workspaceId : undefined
    let harnessTrace: ReturnType<typeof openHarnessRunTrace> | undefined
    let recorded: Record<string, unknown> | null = null
    const flowOptions: Record<string, unknown> = { ...(runtime?.flowOptions || {}), ...harnessNodeOptions(opts.caller) }
    if (opts.expectedChatflowId !== undefined) flowOptions.expectedHarnessChatflowId = opts.expectedChatflowId
    // The server context copies the harness file. The run compares the caller's team.
    if (typeof opts.workspaceId === 'string' && opts.workspaceId) flowOptions.workspaceId = opts.workspaceId
    try {
        // A cross-team refusal happens before a span is opened.
        if (typeof engine.assertHarnessWorkspace === 'function') engine.assertHarnessWorkspace(name, flowOptions, opts.record)
        harnessTrace = openHarnessRunTrace({
            name,
            workspaceId: traceWorkspaceId,
            question: prepared.question,
            replay: opts.replay === true,
            draft: Boolean(opts.record)
        })
        if (runAdmissionHooks.beforeDispatch) await runAdmissionHooks.beforeDispatch()
        if (opts[firstReplay]) await opts[firstReplay]()
        const payload = await run({
            name,
            mode: prepared.mode,
            chatId: prepared.chatId,
            input: prepared.question,
            source: opts.source === 'playground' || opts.source === 'api' || opts.source === 'schedule' ? opts.source : 'api',
            componentNodes: runtime?.componentNodes,
            flowOptions,
            onEvent: (event: { type: string }) => {
                harnessTrace?.event(event as Record<string, unknown>)
                opts.onEvent?.(event)
            },
            signal: opts.signal,
            record: opts.record,
            replay: opts.replay === true,
            recheckCanvasAccess: opts.recheckCanvasAccess,
            runId: opts.runId,
            apiKeyId: apiKeyId || undefined,
            onAnswerPins: opts.caller.via === 'session' && !opts.replay ? opts.onAnswerPins : undefined,
            onRecorded: (row: Record<string, unknown>) => {
                recorded = row
            }
        })
        // The Live prediction controller may have deferred its verified final and artifacts.
        // Check the saved generation once more before returning the payload for delivery.
        if (opts.record && payload?.trace?.engine === 'native') {
            const ownership = await loadHarness('canvas-ownership.mjs')
            ownership.publishedCanvasSource(opts.record)
            const draft = ownership.ownedDraftSource(opts.record)
            if (draft) await draft.recheck()
        }
        // An external worker writes history in its own process, so onRecorded does not run here.
        // The worker puts that saved id on the job result. Drop it before the response is returned.
        const jobRunId = takeJobRunId(payload)
        if (!recorded && jobRunId) recorded = { id: jobRunId }
        const runId = recordedId(recorded)
        harnessTrace?.finish({
            text: typeof (payload as { text?: unknown } | undefined)?.text === 'string' ? (payload as { text: string }).text : undefined,
            runId
        })
        // Admitted PostgreSQL background runs credit the authoritative completion transaction. An older
        // worker may have returned only a result, in which case this caller can claim the same credit.
        const workspaceId = prepared.harness.workspaceId
        if (workspaceId) {
            try {
                const accounted =
                    opts.runId &&
                    (await loadHarness('history.mjs')).accountReturnedBackgroundRun(prepared.harness.name, opts.runId, workspaceId, payload)
                if (!accounted)
                    void recordCompletedRun(opts.runtime?.appDataSource ?? getRunningExpressApp().AppDataSource, {
                        workspaceId,
                        flowId: prepared.harness.name,
                        result: payload
                    })
            } catch (error) {
                logger.warn(`[usage] harness token totals were not saved: ${getErrorMessage(error)}`)
            }
        }
        return { payload, run: recorded, chatId: prepared.chatId }
    } catch (error) {
        if (!recorded) {
            const carried = error && typeof error === 'object' ? (error as { runId?: unknown }).runId : undefined
            if (typeof carried === 'string') recorded = { id: carried }
        }
        if ((error as { code?: string }).code !== 'wrong_workspace') harnessTrace?.fail(error, { runId: recordedId(recorded) })
        const wrapped = httpHarnessError(error) as AppError & { harnessRun?: unknown }
        // A delivery refusal may arrive after the run was recorded. SSE errors can identify
        // that run, but must not include its completed answer or attachments.
        const id = recordedId(recorded)
        wrapped.harnessRun = (error as { code?: string }).code === 'harness_changed' ? (id ? { id } : null) : recorded
        throw wrapped
    }
}

// Starts a run in the background and returns its id at once. The caller polls the run and then its result.
// The run goes through startRun, so tracing, token totals, and run history match a run that waits.
const startBackgroundRun = async (
    name: string,
    body: Record<string, unknown>,
    opts: {
        workspaceId: string
        source?: 'api' | 'schedule'
        caller: IHarnessCaller
        sessionUserId?: string
        // Counts the run as in progress until it settles, so a restart or shutdown waits for it.
        track?: <T>(run: Promise<T>) => Promise<T>
        // API admission follows run/chat authorization and precedes the first queued history write.
        admit?: () => Promise<IHarnessCaller>
        onSettled?: (outcome: { runId: string; status: string; error?: unknown }) => void
        // Required for enforced key callers; retained through runtime and queue name re-resolution.
        expectedChatflowId?: string
    }
) => {
    if (isDraining() || isShuttingDown()) throw new AppError(503, 'Cuttlely is restarting to apply new settings. Try again in a minute.')
    // Counted before the first await: a caller that checked for a drain just before this call is then waited for by a
    // drain that begins during the awaits below, instead of the drain seeing nothing in progress.
    let release = () => {}
    if (opts.track) void opts.track(new Promise<void>((resolve) => (release = resolve)))
    let running: ReturnType<typeof startRun>
    let prepared: Awaited<ReturnType<typeof assertRunRequest>>
    let runId: string
    let chatId: string
    let history: Awaited<ReturnType<typeof loadHarness>>
    try {
        prepared = await assertRunRequest(name, body, opts.workspaceId, opts.caller, {
            expectedChatflowId: opts.expectedChatflowId
        })
        // Refuse before admission so a key is not charged for a run that cannot start (clients retry on Retry-After).
        await assertSelectedHarnessAvailable(name, { record: prepared.harness, question: prepared.question })
        if (opts.admit) opts.caller = await opts.admit()
        await assertSelectedHarnessAvailable(name, { record: prepared.harness, question: prepared.question })
        const apiKeyId = callerKeyId(opts.caller)
        const source = opts.source || 'api'
        chatId = typeof body?.chatId === 'string' && body.chatId ? prepared.chatId : `${source}-${randomUUID()}`
        history = await loadHarness('history.mjs')
        const queued = history.queueHarnessRun({
            name: prepared.harness.name,
            workspaceId: prepared.harness.workspaceId,
            mode: prepared.mode,
            chatId,
            source,
            input: prepared.question,
            apiKeyId
        })
        if (!queued?.id) throw new AppError(StatusCodes.INTERNAL_SERVER_ERROR, 'The run could not be recorded.')
        runId = queued.id
        running = startRun(
            name,
            { ...body, mode: prepared.mode, question: prepared.question, chatId },
            {
                source,
                workspaceId: opts.workspaceId,
                runId,
                caller: opts.caller,
                sessionUserId: opts.sessionUserId,
                expectedChatflowId: opts.expectedChatflowId
            }
        )
    } catch (error) {
        release()
        throw error
    }
    void running
        .then((outcome) => {
            try {
                history.saveRunResult(prepared.harness.name, runId, outcome.payload)
            } catch (error) {
                logger.warn(`[harness] ${name} result for ${runId} was not saved: ${getErrorMessage(error)}`)
            }
            opts.onSettled?.({ runId, status: 'finished' })
        })
        .catch((error) => {
            try {
                history.failQueuedRun(prepared.harness.name, runId, error)
            } catch (historyError) {
                logger.warn(`[harness] ${name} run ${runId} was not marked failed: ${getErrorMessage(historyError)}`)
            }
            logger.warn(`[harness] ${name} background run ${runId} failed: ${getErrorMessage(error)}`)
            opts.onSettled?.({ runId, status: 'failed', error })
        })
        .finally(release)
    return { runId, harness: prepared.harness.name as string, chatId, status: 'queued' as const }
}

const FINISHED = new Set(['succeeded', 'completed_with_errors', 'failed', 'cancelled'])

const getRunResult = async (name: string, runId: string, workspaceId?: string | null, scope: CallerScope = {}) => {
    const run = await getRun(name, runId, workspaceId, scope)
    const history = await loadHarness('history.mjs')
    const finished = FINISHED.has(run.status)
    const result = finished ? history.getRunResult(name, runId) : null
    if (result?.artifacts?.some((item: { downloadUrl?: string }) => item?.downloadUrl)) {
        const files = await loadHarness('run-artifacts.mjs')
        const team = await requireHarness(name, workspaceId)
        const owner = workspaceId && (await managedFileOwnerTag(scope, workspaceId, run.chatId))
        if (!files.ownedRunArtifactBatch({ runId, workspace: workspaceId, publication: files.runArtifactPublication(team), owner })) {
            throw new AppError(StatusCodes.NOT_FOUND, 'Run result was not found.')
        }
    }
    for (const item of result?.artifacts || []) {
        if (item && typeof item === 'object') delete item.runFileReceipt
    }
    return {
        runId: run.id,
        harness: run.harness,
        status: run.status,
        finished,
        source: run.source,
        chatId: run.chatId,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        latencyMs: run.latencyMs,
        tokens: run.tokens,
        error: run.error,
        result
    }
}

const getRunArtifact = async (name: string, runId: string, slot: string, workspaceId: string, scope: CallerScope) => {
    const missing = () => new AppError(StatusCodes.NOT_FOUND, 'Run file was not found.')
    if (!/^[0-7]$/.test(slot)) throw missing()
    const artifacts = await loadHarness('run-artifacts.mjs')
    const check = async () => {
        const team = await requireHarness(name, workspaceId)
        const outcome = await getRunResult(name, runId, workspaceId, scope)
        const item = outcome.result?.artifacts?.[Number(slot)]
        if (!outcome.finished || !['succeeded', 'completed_with_errors'].includes(outcome.status) || !item?.downloadUrl) throw missing()
        const owner = await managedFileOwnerTag(scope, workspaceId, outcome.chatId)
        if (!owner) throw missing()
        return { item, owner, publication: artifacts.runArtifactPublication(team) }
    }
    const scopeBefore = await check()
    const file = await artifacts.readRunArtifact({ name, runId, index: slot, workspace: workspaceId, ...scopeBefore })
    if (!file) throw missing()
    const current = await check()
    if (
        current.publication !== scopeBefore.publication ||
        current.owner !== scopeBefore.owner ||
        current.item.downloadUrl !== scopeBefore.item.downloadUrl
    )
        throw missing()
    return file
}

// A run left queued or running when its process stopped can never finish. Another process, an external worker, or a
// second server on the same data, may still own a newer row, so in every queue mode only rows that started before the
// turn lock time (plus 15 seconds) are closed. A lock time of 0 never expires, and then nothing is closed.
// A row that began shortly before this start is left at first, and nothing else would ever close it in inline mode,
// so a second pass runs once the lock time (plus 15 seconds) has passed and closes rows that began before this start.
const closeInterruptedRuns = async (opts: { schedule?: (run: () => void, delayMs: number) => void } = {}): Promise<number> => {
    const processStart = Date.now()
    try {
        const history = await loadHarness('history.mjs')
        const lock = await loadHarness('lock.mjs')
        history.startRunArtifactCleanup?.()
        const ttl = Number(lock.lockTtlMs())
        if (!Number.isFinite(ttl) || ttl <= 0) return 0
        const closed = history.interruptOpenRuns({ before: processStart - (ttl + 15000) })
        if (closed) logger.info(`[harness] closed ${closed} run(s) left open by an earlier process`)
        const schedule = opts.schedule ?? ((run: () => void, delayMs: number) => setTimeout(run, delayMs).unref())
        schedule(() => {
            try {
                const late = history.interruptOpenRuns({ before: processStart })
                if (late) logger.info(`[harness] closed ${late} run(s) an earlier process left open just before this start`)
            } catch (error) {
                logger.warn(`[harness] open runs were not closed: ${getErrorMessage(error)}`)
            }
        }, ttl + 15000)
        return closed
    } catch (error) {
        logger.warn(`[harness] open runs were not closed: ${getErrorMessage(error)}`)
        return 0
    }
}

async function ownerSummary(ownerId: string) {
    try {
        const user = await getRunningExpressApp().AppDataSource.getRepository(User).findOneBy({ id: ownerId })
        return { id: ownerId, name: user?.name || null, email: user?.email || null }
    } catch {
        return { id: ownerId, name: null, email: null }
    }
}

// A schedule stored for the same name in another team is not this team's schedule.
async function scheduleIn(name: string, workspaceId: string) {
    const schedules = await loadHarness('schedule.mjs')
    const schedule = schedules.getSchedule(name)
    return schedule && schedule.workspaceId === workspaceId ? schedule : null
}

// The question is shown redacted, the same way run history stores it. An API key sees the owner's name only.
export const SCHEDULE_START_STALE_MS = 60 * 1000

export async function presentSchedule(
    schedule: Record<string, any> | null,
    view: { apiKeyCaller?: boolean } = {},
    now = Date.now()
): Promise<{ schedule: Record<string, unknown> | null }> {
    if (!schedule) return { schedule: null }
    const { workspaceId: _workspaceId, ownerId, ...rest } = schedule
    const trace = await loadHarness('trace.mjs')
    rest.question = trace.redactSecrets(String(rest.question || ''))
    // A claim that never reached a run (the process stopped between the claim and the start) stays `starting`.
    // The start takes a moment, so after a minute it is shown as failed. The next due time runs as usual.
    const claimedAt = Date.parse(String(rest.updatedAt || ''))
    if (rest.lastResult === 'starting' && Number.isFinite(claimedAt) && now - claimedAt > SCHEDULE_START_STALE_MS) {
        rest.lastResult = 'failed'
        rest.lastReason = 'The run did not start. The server may have stopped while it was starting this due time.'
    }
    // A run cut off by a restart never reported back to the schedule. The run history row has its outcome.
    if (rest.lastResult === 'running' && rest.lastRunId) {
        const history = await loadHarness('history.mjs')
        const status = history.getRun(rest.harness, rest.lastRunId)?.status
        if (status && status !== 'running' && status !== 'queued') rest.lastResult = status
    }
    const owner = await ownerSummary(ownerId)
    return { schedule: { ...rest, owner: view.apiKeyCaller ? { name: owner.name } : owner } }
}

const getHarnessSchedule = async (name: string, workspaceId?: string | null, view: { apiKeyCaller?: boolean } = {}) => {
    const harness = await requireHarness(name, workspaceId)
    return presentSchedule(await scheduleIn(harness.name, workspaceOf(workspaceId)), view)
}

const saveHarnessSchedule = async (name: string, body: Record<string, unknown>, opts: { workspaceId?: string | null; ownerId: string }) => {
    const harness = await requireHarness(name, opts.workspaceId)
    const schedules = await loadHarness('schedule.mjs')
    // The page shows the question redacted. Saving that text back unchanged keeps the stored question.
    const stored = await scheduleIn(harness.name, workspaceOf(opts.workspaceId))
    const input = { ...(body || {}) }
    if (stored && typeof input.question === 'string') {
        const trace = await loadHarness('trace.mjs')
        const shown = trace.redactSecrets(String(stored.question || ''))
        if (shown !== stored.question && input.question.trim() === shown.trim()) input.question = stored.question
    }
    try {
        const saved = schedules.saveSchedule(harness.name, input, {
            workspaceId: workspaceOf(opts.workspaceId),
            ownerId: opts.ownerId
        })
        return presentSchedule(saved)
    } catch (error) {
        throw httpHarnessError(error)
    }
}

// Resuming makes the person who resumes it the owner, the same as saving, so it runs with their permissions.
const setHarnessScheduleStatus = async (
    name: string,
    status: 'active' | 'paused',
    workspaceId: string | null | undefined,
    opts: { ownerId?: string } = {}
) => {
    const harness = await requireHarness(name, workspaceId)
    if (!(await scheduleIn(harness.name, workspaceOf(workspaceId)))) {
        throw new AppError(StatusCodes.NOT_FOUND, `Harness ${harness.name} has no schedule.`)
    }
    const schedules = await loadHarness('schedule.mjs')
    try {
        return presentSchedule(schedules.setScheduleStatus(harness.name, status, status === 'active' ? { ownerId: opts.ownerId } : {}))
    } catch (error) {
        throw httpHarnessError(error)
    }
}

const deleteHarnessSchedule = async (name: string, workspaceId?: string | null) => {
    const harness = await requireHarness(name, workspaceId)
    if (!(await scheduleIn(harness.name, workspaceOf(workspaceId)))) {
        throw new AppError(StatusCodes.NOT_FOUND, `Harness ${harness.name} has no schedule.`)
    }
    const schedules = await loadHarness('schedule.mjs')
    schedules.deleteSchedule(harness.name)
    return { harness: harness.name, deleted: true }
}

// Canvas chat and Try it run the draft canvas when one exists, otherwise the Live canvas. The public prediction
// route passes canvas 'live', so a saved draft does not change it before Publish. The saved harness and its profile
// are not written. The try keeps a fixed path for this canvas and owner.
const startCanvasRun = async (
    chatflow: { id: string; name: string; type?: string | null; flowData: string; workspaceId: string },
    body: Record<string, unknown>,
    opts: {
        recheckCanvasAccess?: () => Promise<void>
        canReviewDraft?: () => Promise<boolean>
        onDraftEvidence?: (evidence: AnswerPins, roster: any, flowData: string) => void
        canvas?: 'live' | 'draft'
        selection?: { flowData: string; published: boolean }
        source?: string
        signal?: AbortSignal
        onEvent?: (event: { type: string }) => void
        caller: IHarnessCaller
        tryOwner?: string
        nestedFlowCaller?: INestedFlowCaller
        nestedFlowDepth?: number
        runtime?: NestedFlowExecutionRuntime
    }
) => {
    assertPublishedFlow(chatflow)
    const { canvas, selection: admitted, onDraftEvidence, canReviewDraft, ...runOpts } = opts
    const selection =
        admitted ??
        (canvas === 'live' ? { flowData: chatflow.flowData, published: true } : await flowDraftsService.canvasForTestChat(chatflow))
    const tryOwner = resolveTryOwner(opts.caller, opts.tryOwner)
    const sync = await loadHarness('sync-from-flow.mjs')
    const roster = sync.rosterForCanvasRun(
        {
            name: chatflow.name,
            chatflowId: chatflow.id,
            flowData: selection.flowData,
            workspaceId: chatflow.workspaceId,
            componentNodes: opts.runtime ? opts.runtime.componentNodes : getRunningExpressApp().nodesPool?.componentNodes
        },
        { ...selection, tryOwner, livePrediction: canvas === 'live' }
    )
    const interactive = canvas === 'draft' && opts.caller.via === 'session' && onDraftEvidence
    const prepare = async () => {
        if (!interactive || !canReviewDraft || !(await canReviewDraft())) return null
        const { prepareNativeReview } = await import('../query-lab/contracts')
        return prepareNativeReview(chatflow.workspaceId, chatflow.id, selection.flowData)
    }
    const checks = await prepare().catch(() => null)
    let captured: AnswerPins | undefined
    const onAnswerPins = Object.assign(
        (evidence: AnswerPins) => {
            captured = evidence
        },
        checks ? { review: checks.review } : {}
    )
    const outcome = await startRun(chatflow.name, body, {
        ...runOpts,
        ...(interactive ? { onAnswerPins } : {}),
        allowFlow: true,
        workspaceId: chatflow.workspaceId,
        nestedFlowCaller: opts.nestedFlowCaller,
        nestedFlowDepth: opts.nestedFlowDepth,
        expectedChatflowId: opts.caller?.via === 'api_key' ? opts.caller.harnessIds?.[chatflow.name] : undefined,
        record: roster
    })
    if (interactive) {
        const warnings = await checks?.results().catch(() => [])
        if (captured || warnings?.length) {
            const pins = captured || { workspaceId: chatflow.workspaceId, chatflowId: chatflow.id, updatedAt: '', pins: [] }
            interactive({ ...pins, warnings }, roster, selection.flowData)
        }
    }
    return outcome
}

// Publish check. Live and the draft use the same fixed try profile as this owner's canvas.
// Nothing is written to run history, the session, or the analyst capture for this chat.
const replayCheck = async (
    chatflow: { id: string; name: string; flowData: string; workspaceId: string },
    flowData: string,
    body: Record<string, unknown>,
    opts: { signal?: AbortSignal; caller: IHarnessCaller | undefined; tryOwner?: string; recheckFirstDraft?: () => Promise<void> }
) => {
    // Another team's harness is a 404 before the canvas is read, so that file's credentials are not copied.
    // An API key that does not list this harness, or no caller at all, is refused here too.
    assertRouteCaller(chatflow.name, opts.caller)
    const expectedChatflowId = opts.caller?.via === 'api_key' ? opts.caller.harnessIds?.[chatflow.name] : undefined
    const confirm = opts.recheckFirstDraft
    const recheck =
        confirm &&
        (async () => {
            opts.signal?.throwIfAborted()
            if (!chatflow.id || !chatflow.workspaceId || expectedChatflowId !== chatflow.id || chatflow.flowData !== flowData)
                throw notFound(chatflow.name)
            await confirm()
            await assertNotStaged(chatflow.name)
            // Never borrow registry credentials, state or a previously published team.
            if ((await loadHarness('store.mjs')).getHarness(chatflow.name)) throw notFound(chatflow.name)
            opts.signal?.throwIfAborted()
        })
    if (recheck) await recheck()
    else await assertRunRequest(chatflow.name, body, chatflow.workspaceId, opts.caller, { expectedChatflowId })
    const tryOwner = resolveTryOwner(opts.caller, opts.tryOwner)
    await assertFlowRuntimeAvailable({ ...chatflow, type: 'HARNESS' }, undefined, async () => ({ flowData, published: false, tryOwner }))
    const sync = await loadHarness('sync-from-flow.mjs')
    const appServer = getRunningExpressApp()
    const roster = sync.rosterForCanvasRun(
        {
            name: chatflow.name,
            chatflowId: chatflow.id,
            flowData,
            workspaceId: chatflow.workspaceId,
            componentNodes: appServer.nodesPool?.componentNodes
        },
        { published: false, tryOwner }
    )
    return await startRun(chatflow.name, body, {
        source: 'playground',
        signal: opts.signal,
        workspaceId: chatflow.workspaceId,
        caller: opts.caller,
        replay: true,
        expectedChatflowId,
        ...(recheck ? { [firstReplay]: recheck, recheckCanvasAccess: recheck } : {}),
        record: roster
    })
}

export default {
    setHarnessCategory,
    startHarnessRuntime,
    backfillHarnessWorkspaces,
    removeOrphanHarnesses,
    removeHarnessesForCanvas,
    withNameLock,
    withProfileLock,
    recompileOutdatedHarnessProfiles,
    recompileBeforeHermes,
    syncUnderNameLock,
    assertNameAvailable,
    listHarnesses,
    getHarness,
    saveHarness,
    deleteHarness,
    warmHarnesses,
    listRuns,
    getRun,
    getRunDiagnostics,
    assertRunRequest,
    startRun,
    startBackgroundRun,
    getRunResult,
    getRunArtifact,
    closeInterruptedRuns,
    getHarnessSchedule,
    saveHarnessSchedule,
    setHarnessScheduleStatus,
    deleteHarnessSchedule,
    startCanvasRun,
    replayCheck,
    chatImages
}
