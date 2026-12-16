import { initCanvas, parseCanvas, readCanvas, writeCanvas } from './canvas.js'
import { CliError } from './remote.js'

const revision = /^[a-f0-9]{64}$/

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

export async function remoteCanvas(ctx) {
    const { command, flags, args, request, json } = ctx
    if (command === 'flow pull') return pull(ctx, args[0])
    const validate = command === 'flow validate'
    const id = validate ? flags.flow : args[0]
    const canvas = await readCanvas(validate ? args[0] : flags.file)
    const body = { flowData: JSON.stringify(canvas) }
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
        !revision.test(result.liveRevision) ||
        !(result.draftHash === null || revision.test(result.draftHash)) ||
        !['draft', 'live'].includes(result.source) ||
        !result.changes?.nodes ||
        !result.changes?.edges ||
        !Array.isArray(result.unresolvedReferences) ||
        result.unresolvedReferences.length
    )
        throw new CliError('invalid_plan', 'The server did not return a complete read-only plan.')
    return validate ? { flowId: id, kind: result.kind, valid: true, validation: 'server', readOnly: true } : result
}
