import { createHash } from 'node:crypto'
import { setImmediate as yieldToServer } from 'node:timers/promises'
import harnessesService, { loadHarness, queryLabCredentialVersion } from '../harnesses'
import { datasetCredentialReadable, pinnedSourceVerifier } from '../pinned-queries'
import { AppError } from '../../errors/appError'
import { openUpload, openUploadMetadata, withDatasetVersions } from './datasets'
import { isUpload } from './uploadedData'
import { bindingFingerprintMap } from './queryCatalog'
import { runtime } from './index'

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
function canonicalJson(value: any): string {
    if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']'
    if (value && typeof value === 'object')
        return (
            '{' +
            Object.keys(value)
                .sort()
                .filter((key) => value[key] !== undefined)
                .map((key) => JSON.stringify(key) + ':' + canonicalJson(value[key]))
                .join(',') +
            '}'
        )
    return JSON.stringify(value ?? null)
}
function connectionInputs(binding: any) {
    return Object.entries(binding.inputs || {})
        .filter(([key]) => key !== 'pinnedQueries')
        .sort(([a], [b]) => a.localeCompare(b))
}
export function effectiveConnectionFingerprint(
    binding: any,
    credential: { id: string; updatedDate: string | Date } | null,
    env: NodeJS.ProcessEnv = process.env
): string {
    const bindingInputs = connectionInputs(binding)
    if (binding.credential) {
        if (!credential?.id || !credential.updatedDate) throw new Error('Connection identity unavailable.')
        return hash(
            canonicalJson({
                mode: 'credential',
                credentialId: credential.id,
                credentialUpdatedDate:
                    credential.updatedDate instanceof Date ? credential.updatedDate.toISOString() : credential.updatedDate,
                bindingInputs
            })
        )
    }
    return hash(canonicalJson({ mode: 'server-default', postgresUrlHash: hash(env.CUTTLELY_POSTGRES_URL || ''), bindingInputs }))
}

type Fingerprints = Map<string, string>
// Eligibility and connection identity use the same request-local credential revisions.
async function admitRecord(record: any, workspace: string, keys?: string[]) {
    if (
        !(record?.specialists || []).some((s: any) =>
            [...(s.modules || []), ...(s.mcpServers || [])].some((b: any) => b?.nodeName === 'postgreSQLMCP' && b.inputs?.pinnedQueries)
        )
    )
        return { record: { ...record }, connectionFingerprints: new Map<string, string>() }
    const { parsePinnedQueries, validPinnedQueryName } = await loadHarness('pinned-names.mjs')
    let verify: Awaited<ReturnType<typeof pinnedSourceVerifier>> | undefined
    try {
        verify = await pinnedSourceVerifier(workspace)
    } catch {
        /* Disabled or unavailable: no pins admitted. */
    }
    const access = new Map<string, Promise<boolean>>()
    const revisions = new Map<string, Promise<string>>()
    const revision = (id: string) => {
        if (!revisions.has(id))
            revisions.set(
                id,
                Promise.resolve()
                    .then(async () => {
                        const { getRunningExpressApp } = await import('../../utils/getRunningExpressApp')
                        return queryLabCredentialVersion(getRunningExpressApp().AppDataSource, workspace)(id)
                    })
                    .catch(() => '')
            )
        return revisions.get(id)!
    }
    const connectionFingerprints: Fingerprints = new Map()
    let batch = 0
    let lastYield = performance.now()
    const specialists = []
    for (const specialist of record?.specialists || []) {
        let bindingIndex = 0
        const transform = async (bindings: any[]) => {
            const result = []
            for (const binding of bindings || []) {
                const prefix = `${specialist.name}:${bindingIndex++}`
                if (binding?.nodeName !== 'postgreSQLMCP') {
                    result.push(binding)
                    continue
                }
                const pins = []
                for (const pin of parsePinnedQueries(binding.inputs?.pinnedQueries)) {
                    if (keys && !keys.includes(`${prefix}:${pin.id}`)) continue
                    if (pin.params != null && !Array.isArray(pin.params)) continue
                    if (!validPinnedQueryName(pin.name) || !pin.testedStamp || pin.needsRetest || pin.params?.some((p: any) => p.secure))
                        continue
                    if (++batch >= 32 || performance.now() - lastYield >= 12) {
                        batch = 0
                        await yieldToServer()
                        lastYield = performance.now()
                    }
                    try {
                        if (!verify) continue
                        const cred = typeof binding.credential === 'string' ? binding.credential : ''
                        if (cred) {
                            if (!access.has(cred))
                                access.set(
                                    cred,
                                    Promise.resolve()
                                        .then(() => datasetCredentialReadable(cred, workspace))
                                        .catch(() => false)
                                )
                            if (!(await access.get(cred))) continue
                        }
                        if (!(await verify(pin, binding.inputs || {}, cred))) continue
                        const updatedDate = cred ? await revision(cred) : ''
                        if (cred && !updatedDate) continue
                        if (
                            binding.queryLabScope?.version === 1 &&
                            (!cred ||
                                !binding.queryLabScope.credentialUpdatedDate ||
                                binding.queryLabScope.credentialUpdatedDate !== updatedDate)
                        )
                            continue
                        if (!connectionFingerprints.has(prefix))
                            connectionFingerprints.set(
                                prefix,
                                effectiveConnectionFingerprint(binding, cred ? { id: cred, updatedDate } : null)
                            )
                        pins.push(pin)
                    } catch {
                        /* An unavailable check cannot authorize a source. */
                    }
                }
                result.push({ ...binding, inputs: { ...binding.inputs, pinnedQueries: pins } })
            }
            return result
        }
        const modules = await transform(specialist.modules)
        const mcpServers = await transform(specialist.mcpServers)
        specialists.push({ ...specialist, ...(specialist.modules ? { modules } : {}), ...(specialist.mcpServers ? { mcpServers } : {}) })
    }
    return { record: { ...record, specialists }, connectionFingerprints }
}

export async function eligibleRecord(record: any, workspace: string, keys?: string[]) {
    return (await admitRecord(record, workspace, keys)).record
}

type Options = {
    mode: 'metadata' | 'execute'
    actor?: string
    cards?: { source: string; lookup?: { source: string } }[]
    strictWorkspace?: boolean
    record?: any
}
type HarnessResolution = {
    kind: 'harness'
    harness: string
    record: any
    items: any[]
    bindingFingerprints: Fingerprints
    connectionFingerprints: Fingerprints
}
type UploadMetadata = {
    kind: 'upload'
    harness: string
    mode: 'metadata'
    upload: Awaited<ReturnType<typeof openUploadMetadata>>
    items: any[]
    bindingFingerprints: Fingerprints
    connectionFingerprints: Fingerprints
}
type UploadExecution = {
    kind: 'upload'
    harness: string
    mode: 'execute'
    upload: Awaited<ReturnType<typeof openUpload>>
    items: any[]
    bindingFingerprints: Fingerprints
    connectionFingerprints: Fingerprints
}
export async function resolveCardSources(
    harness: string,
    workspace: string,
    opts: Options
): Promise<HarnessResolution | UploadMetadata | UploadExecution> {
    if (!opts || !['metadata', 'execute'].includes(opts.mode)) throw new AppError(400, 'Choose a source resolution mode.')
    if (isUpload(harness)) {
        const maps = { bindingFingerprints: new Map<string, string>(), connectionFingerprints: new Map<string, string>() }
        if (opts.mode === 'metadata') {
            const upload = await openUploadMetadata(workspace, opts.actor, harness)
            return { kind: 'upload', harness, mode: 'metadata', upload, items: [upload.item], ...maps }
        }
        const upload = await openUpload(workspace, opts.actor, harness)
        return { kind: 'upload', harness, mode: 'execute', upload, items: [upload.item], ...maps }
    }
    let team
    try {
        team = opts.record ?? (await harnessesService.getHarness(harness, workspace))
    } catch (error) {
        if (opts.strictWorkspace) throw new AppError(404, 'Team harness not found.')
        throw error
    }
    if (opts.strictWorkspace && (!team || team.workspaceId !== workspace || team.orphaned))
        throw new AppError(404, 'Team harness not found.')
    const augmented = await withDatasetVersions(team, workspace, opts.cards)
    const keys = opts.cards?.flatMap((card) => (card.lookup ? [card.source, card.lookup.source] : [card.source]))
    const { record, connectionFingerprints } = await admitRecord(augmented, workspace, keys)
    const mod = await runtime()
    return {
        kind: 'harness',
        harness,
        record,
        items: await mod.catalogAsync(record, keys ? { keys } : undefined),
        bindingFingerprints: bindingFingerprintMap(record),
        connectionFingerprints
    }
}
