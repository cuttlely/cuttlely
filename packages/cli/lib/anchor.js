import { POLL_MS } from './check.js'
import { CliError, createRemote } from './remote.js'

const uuid = (value) => typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value)
const revision = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const options = new Set(['flow', 'expect-draft', 'expect-live', 'server', 'gate', 'output', 'timeout'])

function candidate({ flags, origin }) {
    const flowId = flags.flow
    const draftHash = flags['expect-draft']
    const liveRevision = flags['expect-live']
    if (
        !uuid(flowId) ||
        !revision(draftHash) ||
        !revision(liveRevision) ||
        flags.gate !== true ||
        !flags.server ||
        createRemote({ server: flags.server }).origin !== origin ||
        !['json', 'text'].includes(flags.output ?? 'text') ||
        Object.keys(flags).some((key) => !options.has(key))
    ) {
        throw new CliError('usage', 'Select --server, --flow, --gate and both exact revisions from flow plan.')
    }
    return { flowId, draftHash, liveRevision }
}

function stale() {
    throw new CliError('stale_check', 'The candidate or check changed. Review flow plan and the saved gate.', 5)
}

// Project only the owned check receipt. Never expose questions, answers, evaluator
// details, upstream diagnostics or another candidate's identifiers.
function receipt(row, target, previous) {
    if (!uuid(row?.checkId)) throw new CliError('invalid_check', 'The server did not identify the check.')
    if (row.flowId !== target.flowId || row.draftHash !== target.draftHash || row.liveRevision !== target.liveRevision) stale()
    const { checkId, status, verdict, passed, failed, errored, total } = row
    if (previous && (checkId !== previous.checkId || total !== previous.total)) stale()
    if (
        !['running', 'done', 'failed', 'stopped'].includes(status) ||
        ![passed, failed, errored, total].every((n) => Number.isSafeInteger(n) && n >= 0) ||
        passed + failed + errored > total ||
        (status === 'running' && verdict !== null)
    )
        throw new CliError('invalid_check', 'The server returned inconsistent check results.')
    return { ...target, checkId, status, verdict: ['passed', 'failed'].includes(verdict) ? verdict : null, passed, failed, errored, total }
}

function passedGate(check) {
    return (
        check.status === 'done' &&
        check.verdict === 'passed' &&
        check.total > 0 &&
        check.passed === check.total &&
        check.errored === 0 &&
        check.failed === 0
    )
}

// Like the legacy check, stop only a known run with an independent short deadline.
// This route is POST-only and an attempted stop does not prove cancellation.
async function stop(ctx, path) {
    try {
        const remote = ctx.cleanupRemote(AbortSignal.timeout(5000))
        if (remote.origin !== ctx.origin) return
        const response = await remote.request(path + '/stop', { body: {} })
        await response.body?.cancel()
    } catch {
        // Preserve the original interruption and check ID.
    }
}

export async function anchorCommand(ctx) {
    const target = candidate(ctx)
    const base = '/flow-drafts/' + target.flowId + '/cli-checks'
    const body = { expectedDraftHash: target.draftHash, expectedLiveRevision: target.liveRevision }
    let check
    let path
    try {
        check = receipt(await ctx.json(await ctx.request(base, { body })), target)
        path = base + '/' + check.checkId
        const read = async () => receipt(await ctx.json(await ctx.request(path)), target, check)
        // Read before sleeping, as in the legacy gate. The caller's shared
        // deadline covers every request, delay and the final confirmation.
        while (check.status === 'running') {
            check = await read()
            if (check.status === 'running') await ctx.sleep(POLL_MS)
        }
        if (!passedGate(check)) {
            throw new CliError('check_failed', 'The server did not confirm a pass for every required case.', 1, { data: check })
        }
        const confirmed = await read()
        if (!passedGate(confirmed)) stale()
        return confirmed
    } catch (error) {
        const data = check ? { ...target, checkId: check.checkId } : target
        if (ctx.signal.aborted) {
            if (check?.status === 'running') await stop(ctx, path)
            const timeout = ctx.signal.reason === 'timeout' || ctx.signal.reason?.name === 'TimeoutError'
            throw new CliError(timeout ? 'timeout' : 'interrupted', 'Stopped waiting. The check may still be running.', timeout ? 2 : 130, {
                data
            })
        }
        if (!(error instanceof CliError)) throw new CliError('check_error', 'The check could not be confirmed.', 2, { data })
        error.details.data ??= data
        throw error
    }
}
