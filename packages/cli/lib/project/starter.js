import { CliError } from '../remote.js'
import { validateSecrets } from './safety.js'

const invalid = (message) => {
    throw new CliError('invalid_project', message)
}
const object = (value) => value && typeof value === 'object' && !Array.isArray(value)

// Profiles are explicit selections, even when the catalog has only one model.
// Keep the operator's profile ID, native handles and named credential intact.
function canvas(kind, mod, nodes, profile) {
    const matches = nodes?.filter((node) => node?.example?.id === profile)
    const model = matches?.[0]?.example
    if (
        !profile ||
        matches?.length !== 1 ||
        model?.data?.id !== profile ||
        model.data.approvedProfile !== profile ||
        model.data.name !== matches[0].name ||
        model.data.category !== 'Chat Models' ||
        validateSecrets(model).length
    )
        invalid('Select one approved chat model with --profile using its exact example.id from project catalog.')

    const value = structuredClone(mod.template)
    const harness = kind === 'HARNESS'
    const target = value.nodes.find((node) => node.data.name === (harness ? 'harnessChief' : 'conversationChain'))
    const port = harness ? 'chatModel' : 'model'
    const sample = value.nodes.find((node) => node.data.category === 'Chat Models')
    model.position = sample.position
    target.data.inputs[port] = ''
    if (harness) {
        // Start with one specialist. Never assume the sample calculator is granted.
        const writer = value.nodes.find((node) => node.data.inputs.specialistName === 'brief')
        target.data.inputs.instructions = 'Route writing requests to brief. Ask for any missing source material.'
        target.data.inputs.specialists = []
        value.nodes = [model, target, writer]
        value.edges = []
        mod.connection(value, writer.id, target.id, 'specialists')
    } else {
        value.nodes[value.nodes.indexOf(sample)] = model
        value.edges = value.edges.filter((edge) => edge.source !== sample.id)
    }
    try {
        mod.connection(value, model.id, target.id, port)
    } catch {
        invalid('The selected model does not fit the starter. Choose a compatible chat model profile.')
    }
    return value
}

function dashboard(sources, { harness, source }, settings) {
    const matches = sources?.filter((row) => row?.harness === harness && row?.key === source)
    const entry = matches?.[0]
    if (!source || !harness || matches?.length !== 1 || !Array.isArray(entry?.columns) || !Array.isArray(entry?.params))
        invalid('Select one catalog source with its exact --harness and --source key.')
    if (!object(settings) || Object.keys(settings).some((key) => !['params', 'scope', 'columns'].includes(key)))
        invalid('Use a settings object containing only params, scope and columns.')
    const { params = {}, scope = entry.name } = settings
    const fields = entry.columns.map((field) => field?.name)
    const { columns = fields } = settings
    if (
        !Array.isArray(columns) ||
        !columns.length ||
        columns.length > 12 ||
        new Set(columns).size !== columns.length ||
        columns.some((name) => !fields.includes(name))
    )
        invalid('Choose 1 to 12 distinct catalog columns with --with settings.json.')
    if (
        !object(params) ||
        Object.keys(params).some((name) => !entry.params.some((p) => p?.name === name)) ||
        entry.params.some((p) => !p || (p.required && (!Object.hasOwn(params, p.name) || params[p.name] == null || params[p.name] === '')))
    )
        invalid('Use --with settings.json to provide the source params by name, including all required values.')
    if (Object.keys(params).length && !settings.scope?.trim?.())
        invalid('Include a scope describing the selected parameters in --with settings.json.')
    const title = entry.name
    return {
        title,
        harness,
        intervalSeconds: 0,
        cards: [
            { id: 'evidence', kind: 'table', title, x: 0, y: 0, width: 960, height: 420, source, hash: entry.hash, scope, params, columns }
        ]
    }
}

export async function starter(kind, mod, flags, load) {
    if (!flags.catalog) {
        if (flags.profile || flags.harness || flags.source || flags.with) invalid('Provide a project catalog receipt with --catalog.')
        return mod.template
    }
    const receipt = await load(flags.catalog)
    const data = receipt?.data
    if (
        receipt?.ok !== true ||
        receipt.command !== 'project catalog' ||
        data?.kind !== kind ||
        !Array.isArray(data.nodes) ||
        !Array.isArray(data.sources)
    )
        invalid('Use the successful JSON project catalog receipt for this kind.')
    if (kind === 'DASHFLOW') {
        if (flags.profile) invalid('Select a dashboard source with --harness and --source.')
        return dashboard(data.sources, flags, flags.with ? await load(flags.with) : {})
    }
    if (flags.harness || flags.source || flags.with) invalid('Choose a model with --profile. Source settings apply only to Dashflows.')
    return canvas(kind, mod, data.nodes, flags.profile)
}
