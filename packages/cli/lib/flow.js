import { initCanvas, parseCanvas, readCanvas, writeCanvas } from './canvas.js'
import { CliError } from './remote.js'

const revision = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

export async function localCanvas(command, flags, args) {
    if (command === 'flow init') {
        await initCanvas(flags.kind, flags.out)
        return { kind: flags.kind, path: flags.out }
    }
    const canvas = await readCanvas(args[0])
    return { kind: 'AGENTFLOW', valid: true, validation: 'local structure only', nodes: canvas.nodes.length, edges: canvas.edges.length }
}

async function pull({ request, json, flags }, id) {
    const flow = await json(await request('/chatflows/' + id))
    if (flow?.id !== id || flow.type !== 'AGENTFLOW')
        throw new CliError('unsupported_kind', 'Only the supported Agentflow can be exported.')
    let source = flow.flowData
    if (flags.draft) {
        const status = await json(await request('/flow-drafts/' + id))
        if (status?.draft === null) throw new CliError('draft_missing', 'No saved draft. Omit --draft to export Live.', 4)
        source = status?.draft?.flowData
    }
    await writeCanvas(flags.out, parseCanvas(source))
    return { flowId: id, kind: flow.type, path: flags.out, source: flags.draft ? 'draft' : 'live' }
}

async function plan({ request, json }, id, flowData) {
    const body = { flowData }
    let result
    try {
        result = await json(await request('/flow-drafts/' + id + '/plan', { body }))
    } catch (error) {
        if (error instanceof CliError && [3, 4].includes(error.exit))
            error.message += ' Check server support for canvas plans and the exact flow grant.'
        throw error
    }
    if (
        result?.flowId !== id ||
        result.kind !== 'AGENTFLOW' ||
        result.readOnly !== true ||
        typeof result.changed !== 'boolean' ||
        !revision(result.liveRevision) ||
        !(
            (['live', 'empty'].includes(result.source) && result.draftHash === null) ||
            (result.source === 'draft' && revision(result.draftHash))
        ) ||
        !result.changes?.nodes ||
        !result.changes?.edges ||
        !Array.isArray(result.unresolvedReferences) ||
        result.unresolvedReferences.length
    )
        throw new CliError('invalid_plan', 'The server did not return a complete read-only plan.')
    return result
}

// A matching draft proves only its current contents. Another writer may have
// written it. Preserve the failure and never issue a second PUT.
async function unconfirmed(ctx, id, flowData, status) {
    const data = { flowId: id }
    let message = 'The draft write could not be confirmed.'
    if (!ctx.signal.aborted) {
        try {
            const current = await plan(ctx, id, flowData)
            data.liveRevision = current.liveRevision
            data.draftHash = current.draftHash
            data.draftMatches = current.source === 'draft' && !current.changed
            message += data.draftMatches ? ' The current draft matches the file.' : ' No matching draft was found.'
        } catch {
            message += ' The current draft could not be checked.'
        }
    }
    throw new CliError('apply_unconfirmed', message + ' Review flow plan before another write.', 2, { status, retryable: false, data })
}

async function apply(ctx, id, flowData) {
    const expectedLiveRevision = ctx.flags['expect-live']
    const expectedDraftHash = ctx.flags['expect-draft'] === 'none' ? null : ctx.flags['expect-draft']
    if (!revision(expectedLiveRevision) || (expectedDraftHash !== null && !revision(expectedDraftHash))) {
        throw new CliError('usage', 'Use SHA-256 revisions from flow plan. Use --expect-draft none only when no draft exists.')
    }
    const body = { flowData, expectedLiveRevision, expectedDraftHash }
    let response, row
    try {
        response = await ctx.request('/flow-drafts/' + id + '/cli-draft', { method: 'PUT', body })
        row = await ctx.json(response)
    } catch (error) {
        if (!(error instanceof CliError)) throw error
        const { status } = error.details
        if (error.exit === 5)
            error.message = 'The draft or its Live base may have changed. Review flow plan and resolve conflicts before applying.'
        const ambiguous = response || error.code === 'transport_error' || status === 408 || status >= 500
        if (ctx.signal.aborted || !ambiguous) throw error
        return unconfirmed(ctx, id, flowData, status)
    }
    if (
        response.status !== 200 ||
        row?.flowId !== id ||
        row.kind !== 'AGENTFLOW' ||
        row.source !== 'draft' ||
        row.liveChanged !== false ||
        // The base token rotates with each draft generation, even when Live stays unchanged.
        !revision(row.liveRevision) ||
        row.liveRevision === expectedLiveRevision ||
        !revision(row.draftHash)
    ) {
        return unconfirmed(ctx, id, flowData, response.status)
    }
    const { flowId, kind, source, liveRevision, draftHash, liveChanged } = row
    return { flowId, kind, source, liveRevision, draftHash, liveChanged }
}

export async function remoteCanvas(ctx) {
    const { command, flags, args } = ctx
    if (command === 'flow pull') return pull(ctx, args[0])
    const validate = command === 'flow validate'
    const id = validate ? flags.flow : args[0]
    const flowData = JSON.stringify(await readCanvas(validate ? args[0] : flags.file))
    if (command === 'flow apply') return apply(ctx, id, flowData)
    const result = await plan(ctx, id, flowData)
    return validate ? { flowId: id, kind: result.kind, valid: true, validation: 'server', readOnly: true } : result
}
