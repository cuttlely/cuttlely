import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { parseCanvas, readCanvas } from './canvas.js'
import { CliError } from './remote.js'

const uuid = (value) => typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value)
const revision = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const commit = (value) => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value)
const digest = (value) => createHash('sha256').update(value).digest('hex')

// Never replay a write. Distinguish refusal from an unreadable or missing receipt.
export async function postOnce(ctx, path, body, accept, unconfirmed) {
    let response, row
    try {
        response = await ctx.request(path, { body })
        row = await ctx.json(response)
    } catch (error) {
        if (ctx.signal.aborted || !(error instanceof CliError)) throw error
        const status = error.details.status
        if (!response && error.code !== 'transport_error' && status !== 408 && !(status >= 500)) throw error
        return unconfirmed(status)
    }
    return accept(row, response.status) ?? unconfirmed(response.status)
}

export function creationIdentity(flags) {
    const name = flags.name
    if (!uuid(flags['request-id'])) throw new CliError('usage', 'Use a stable UUID for --request-id.')
    if (!/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}$/.test(name) || name !== name.trim())
        throw new CliError(
            'usage',
            'Use up to 80 letters, digits, spaces, periods, underscores or hyphens. Start with a letter or digit and omit trailing spaces.'
        )
    return { name, requestId: flags['request-id'].toLowerCase() }
}

export function creationUnconfirmed(status, data) {
    throw new CliError(
        'creation_unconfirmed',
        'Creation could not be confirmed. Recover with identical inputs and the same --request-id. Do not choose a new ID.',
        2,
        { status, retryable: false, data }
    )
}

async function create(ctx) {
    const { args, flags } = ctx
    const operation = ctx.command === 'flow import' ? 'import' : 'create'
    const { kind } = flags
    if (kind !== 'AGENTFLOW') throw new CliError('usage', 'Use --kind AGENTFLOW and a stable UUID for --request-id.')
    const { name, requestId } = creationIdentity(flags)
    const body = { operation, kind, name, requestId }
    if (operation === 'import') body.flowData = JSON.stringify(await readCanvas(args[0]))
    const draftHash = operation === 'import' ? digest(body.flowData) : null
    return postOnce(
        ctx,
        '/flow-drafts/cli-create',
        body,
        (row, status) => {
            if (
                ![200, 201].includes(status) ||
                !uuid(row?.flowId) ||
                row.kind !== kind ||
                row.name !== name ||
                row.operation !== operation ||
                row.requestId !== requestId ||
                row.liveChanged !== false ||
                !revision(row.liveRevision) ||
                row.draftHash !== draftHash
            )
                return
            return { flowId: row.flowId, kind, name, requestId, operation, liveRevision: row.liveRevision, draftHash, liveChanged: false }
        },
        (status) => creationUnconfirmed(status, { operation, requestId })
    )
}

// A matching Live canvas and version still cannot attest which check or writer put it there.
async function reconcile(ctx, flowId, body, status) {
    const data = { flowId, checkId: body.checkId }
    const read = async (path) => ctx.json(await ctx.request(path))
    try {
        const live = await read('/chatflows/' + flowId)
        if (live?.id === flowId && live.type === 'AGENTFLOW' && typeof live.flowData === 'string') {
            data.liveMatches = digest(live.flowData) === body.expectedDraftHash
            const path = '/flow-versions/' + flowId
            const history = await read(path)
            const sha = history?.liveSha
            if (
                data.liveMatches &&
                commit(sha) &&
                history.enabled === true &&
                !history.lastError &&
                history.lastPublished?.sha === sha &&
                Array.isArray(history.versions) &&
                history.versions.some((v) => v?.sha === sha && v.kind === 'publish' && v.published === true)
            ) {
                const version = await read(path + '/' + sha)
                if (
                    version?.sha === sha &&
                    version.type === 'AGENTFLOW' &&
                    isDeepStrictEqual(parseCanvas(version.flowData), parseCanvas(live.flowData))
                )
                    data.observedVersion = sha
            }
        }
    } catch {
        // Read access is independent of release authority. Never seek broader access.
    }
    const evidence = data.observedVersion
        ? ' Live and version ' + data.observedVersion + ' match the candidate.'
        : data.liveMatches === false
        ? ' Live differs from the candidate.'
        : ' Could not verify a matching Live version.'
    throw new CliError(
        'publication_unconfirmed',
        'Publication could not be confirmed.' + evidence + ' Review Live and version history before another publication.',
        2,
        { status, retryable: false, data }
    )
}

export async function releaseCommand(ctx) {
    if (ctx.command === 'flow create' || ctx.command === 'flow import') return create(ctx)
    const { flags } = ctx
    const flowId = ctx.command === 'deploy' ? flags.flow : ctx.args[0]
    const checkId = flags['check-id'].toLowerCase()
    const expectedDraftHash = flags['expect-draft']
    const expectedLiveRevision = flags['expect-live']
    if (!uuid(checkId) || !revision(expectedDraftHash) || !revision(expectedLiveRevision))
        throw new CliError('usage', 'Use the passed --check-id UUID and both exact SHA-256 revisions from the tested draft.')
    const body = { checkId, expectedDraftHash, expectedLiveRevision }
    return postOnce(
        ctx,
        '/flow-drafts/' + flowId + '/cli-publish',
        body,
        (row, status) => {
            if (
                status !== 200 ||
                row?.flowId !== flowId ||
                row.kind !== 'AGENTFLOW' ||
                row.liveChanged !== true ||
                row.checkId !== checkId ||
                !commit(row.version) ||
                row.publishedHash !== expectedDraftHash ||
                !revision(row.liveRevision) ||
                row.liveRevision === expectedLiveRevision
            )
                return
            const { kind, liveRevision, version, publishedHash, liveChanged } = row
            const receipt = { flowId, kind, checkId, liveRevision, version, publishedHash, liveChanged }
            if (row.historyRefreshPending === true) receipt.historyRefreshPending = true
            return receipt
        },
        (status) => reconcile(ctx, flowId, body, status)
    )
}
