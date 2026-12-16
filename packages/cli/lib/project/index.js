import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { checkJson, readLocalText, writeExclusive } from '../canvas.js'
import { CliError } from '../remote.js'
import { components } from './components.js'
import { untrustQueries } from './approvals.js'
import { diff, patch } from './edits.js'
import { validateSecrets, mapCredentials } from './safety.js'
import * as CHATFLOW from './chatflow.js'
import * as HARNESS from './harness.js'
import * as DASHFLOW from './dashflow.js'

const formats = { CHATFLOW, HARNESS, DASHFLOW }
const limit = 8 * 1024 * 1024
const invalid = (message) => {
    throw new CliError('invalid_project', message)
}
const encode = (value) => JSON.stringify(value, null, 2) + '\n'
const schemaFile = (kind) => 'schemas/' + kind.toLowerCase() + '.schema.json'

const packagedSchema = (kind) => readFile(new URL('../../' + schemaFile(kind), import.meta.url), 'utf8')

function parse(source) {
    if (typeof source !== 'string' || Buffer.byteLength(source) > limit) invalid('Expected Studio JSON up to 8 MiB.')
    let value
    try {
        value = JSON.parse(source)
    } catch {
        invalid('Expected valid JSON. Check quoting and trailing commas.')
    }
    checkJson(source, 40)
    return value
}
const load = async (file) => parse(await readLocalText(file, limit))

function check(issues) {
    if (!issues.length) return
    const first = issues[0]
    throw new CliError('invalid_project', first.path + ' — ' + first.message, 2, {
        data: { issues: issues.slice(0, 30), count: issues.length }
    })
}

function kindOf(value, expected) {
    const name = Array.isArray(value?.nodes)
        ? value.nodes.some((n) => ['harnessSpecialist', 'harnessChief'].includes(n?.data?.name))
            ? 'HARNESS'
            : 'CHATFLOW'
        : value?.template || Array.isArray(value?.cards)
        ? 'DASHFLOW'
        : undefined
    if (!name || (expected && name !== expected))
        invalid('Check the project kind. Use raw Studio Chatflow, Harness or Dashflow JSON. For Agentflow use flow validate.')
    return name
}

function review(value, kind) {
    check(validateSecrets(value))
    kindOf(value, kind)
    check(formats[kind].validate(value))
    if (kind === 'DASHFLOW' && Buffer.byteLength(encode(value)) > 512 * 1024)
        invalid('Reduce the dashboard design to 512 KiB for Studio import.')
    return kind === 'DASHFLOW'
        ? { kind, cards: (value.template ?? value).cards.length, format: value.template ? 'bound' : value.format ? 'layout' : 'definition' }
        : { kind, nodes: value.nodes.length, edges: value.edges.length }
}

async function setup(dir) {
    try {
        await mkdir(dir, { mode: 0o700 })
        for (const name of ['examples', 'schemas']) await mkdir(join(dir, name), { mode: 0o700 })
    } catch (e) {
        if (e.code === 'EEXIST') throw new CliError('file_exists', 'Choose a new project directory.', 5)
        invalid('Choose a new directory inside a writable parent.')
    }
    for (const [kind, mod] of Object.entries(formats)) {
        review(mod.template, kind)
        await writeExclusive(join(dir, 'examples', kind.toLowerCase() + '.json'), encode(mod.template))
        await writeExclusive(join(dir, schemaFile(kind)), await packagedSchema(kind))
    }
    await writeExclusive(join(dir, 'AGENTS.md'), await readFile(new URL('../../AGENTS.md', import.meta.url), 'utf8'))
    return { path: dir, kinds: Object.keys(formats) }
}

function catalog(kind) {
    const cards = new Map(components(kind).map((item) => [item.name, item]))
    for (const item of formats[kind].catalog) if (kind !== 'CHATFLOW' || !cards.has(item.name)) cards.set(item.name, item)
    return [...cards.values()]
}
function find(kind, name) {
    const item = catalog(kind).find((choice) => choice.name === name)
    if (!item) invalid('Use the exact case-sensitive name from project nodes for this kind.')
    return item
}
async function nodes(kind, flags) {
    if (flags.name) {
        if (flags.search) invalid('Choose --name or --search.')
        const { credential, ...card } = find(kind, flags.name)
        if (flags.out) {
            check(validateSecrets(card.example))
            await writeExclusive(flags.out, encode(card.example))
            return { kind, name: card.name, path: flags.out }
        }
        return { kind, ...card, credentialTypes: credential?.credentialNames }
    }
    if (flags.out) invalid('Use --name with --out to extract a component example.')
    const term = (flags.search ?? '').toLowerCase()
    const entries = catalog(kind).filter((c) => [c.name, c.category, c.label, c.description].join(' ').toLowerCase().includes(term))
    return { kind, count: entries.length, nodes: entries.map(({ name, label, category }) => ({ name, label, category })) }
}

function wire(mod, value, from, to, port) {
    if (!mod.connection) invalid('Dashboard cards use source bindings. Edit their fields with project patch.')
    try {
        mod.connection(value, from, to, port)
    } catch (error) {
        invalid(error.message)
    }
}

function addCard(value, example, id, settings) {
    const cards = (value.template ?? value).cards
    if (!Array.isArray(cards) || (value.template && !Array.isArray(value.bindings)))
        invalid('Start with a dashboard template and its bindings.')
    const position = ['id', 'kind', 'title', 'x', 'y', 'width', 'height', 'size', 'page', 'view']
    const binding = ['id', 'source', 'params', 'scope', 'valueField', 'labelField', 'seriesField', 'columns']
    const fields = (keys) => Object.fromEntries(Object.entries(card).filter(([key]) => keys.includes(key)))
    const y = cards.reduce((end, c) => Math.max(end, c.y + (c.height ?? 320) + 24), 0)
    const card = { ...example, x: 0, y, ...settings, id }
    if (value.format || value.template) {
        const allowed = value.format ? position : [...position, ...binding]
        if (Object.keys(settings).some((key) => !allowed.includes(key))) invalid('Use settings supported by this layout or its bindings.')
        cards.push(fields(position))
        if (value.template) value.bindings.push(fields(binding))
    } else cards.push(card)
}

async function add(value, kind, flags) {
    if (!/^[A-Za-z][\w-]{0,127}$/.test(flags.id))
        invalid('Choose an ID starting with a letter and using letters, digits, underscores or hyphens.')
    if (Boolean(flags.to) !== Boolean(flags.port)) invalid('Supply both --to and --port to wire a node.')
    const settings = flags.with ? await load(flags.with) : {}
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) invalid('Expected a JSON object of input settings.')
    check(validateSecrets(settings))
    const node = structuredClone(find(kind, flags.node).example)
    if (kind === 'DASHFLOW') {
        if (flags.to || 'kind' in settings || 'id' in settings)
            invalid('Use --node and --id for the card type and ID. Cards do not have ports.')
        return addCard(value, node, flags.id, settings)
    }
    if (value.nodes.some((n) => n?.id === flags.id)) invalid('Use a new node ID.')
    const old = node.id
    node.id = node.data.id = flags.id
    for (const pins of [node.data.inputParams, node.data.inputAnchors, node.data.outputAnchors]) {
        for (const pin of pins ?? [])
            for (const item of [pin, ...(pin.options ?? [])]) {
                if (item.id?.startsWith(old + '-')) item.id = flags.id + item.id.slice(old.length)
            }
    }
    node.position = { x: 0, y: value.nodes.reduce((y, n) => Math.max(y, (n?.position?.y ?? 0) + 400), 0) }
    const known = new Set([
        ...Object.keys(node.data.inputs ?? {}),
        ...[...node.data.inputParams, ...node.data.inputAnchors].map((field) => field.name)
    ])
    if (node.data.inputParams.some((field) => field.type === 'credential')) known.add('FLOWISE_CREDENTIAL_ID')
    if (Object.keys(settings).some((field) => !known.has(field)))
        invalid('Unknown input setting. Inspect the named component with project nodes --name before adding it.')
    node.data.inputs = { ...node.data.inputs, ...settings }
    value.nodes.push(node)
    if (flags.to) wire(formats[kind], value, node.id, flags.to, flags.port)
}

async function pull({ request, json, args, flags }) {
    const [id] = args
    const flow = await json(await request('/chatflows/' + id))
    if (flow?.id !== id || !['CHATFLOW', 'HARNESS'].includes(flow.type))
        invalid('Select a granted Chatflow or Harness. For Agentflow use flow pull.')
    let source = flow.flowData
    if (flags.draft) {
        const status = await json(await request('/flow-drafts/' + id))
        if (!status?.draft) throw new CliError('draft_missing', 'No saved draft. Omit --draft to export Live.', 4)
        source = status.draft.flowData
    }
    return { value: parse(source), kind: flow.type }
}

async function save(input, kind, path) {
    const value = untrustQueries(input)
    const result = review(value, kind)
    const text = encode(value)
    if (Buffer.byteLength(text) > limit) invalid('Reduce this project to 8 MiB or less.')
    checkJson(text, 40)
    await writeExclusive(path, text)
    return { ...result, path, ...(value !== input ? { requiresQueryVerification: true } : {}) }
}

export async function project(ctx) {
    const { command, args, flags } = ctx
    const requested = flags.kind?.toUpperCase()
    if (requested && !Object.hasOwn(formats, requested)) invalid('Choose CHATFLOW, HARNESS or DASHFLOW.')
    if (command === 'project setup') return setup(flags.out)
    if (command === 'project init') return save(formats[requested].template, requested, flags.out)
    if (command === 'project schema') {
        await writeExclusive(flags.out, await packagedSchema(requested))
        return { kind: requested, path: flags.out }
    }
    if (command === 'project nodes') return nodes(requested, flags)

    const remote = command === 'project pull'
    const input = remote ? await pull(ctx) : { value: await load(args[0]), kind: requested }
    const kind = kindOf(input.value, input.kind)
    const mod = formats[kind]
    if (kind === 'DASHFLOW' && flags.credentials) invalid('Dashflows use workspace source bindings. Use project layout to remove bindings.')
    const value = flags.credentials ? mapCredentials(input.value, await load(flags.credentials)) : input.value
    check(validateSecrets(value))
    if (command === 'project validate') return review(value, kind)
    if (command === 'project inspect') {
        const summary = review(value, kind)
        const elements =
            kind === 'DASHFLOW'
                ? (value.template ?? value).cards.map(({ id, kind }) => ({ id, kind }))
                : value.nodes.map(({ id, data }) => ({ id, name: data.name }))
        return { ...summary, elements }
    }
    if (command === 'project diff') {
        const other = await load(args[1])
        review(value, kind)
        review(other, kind)
        return { kind, ...diff(value, other) }
    }
    if (command === 'project layout') {
        if (kind !== 'DASHFLOW') invalid('Choose a Dashflow to export its layout.')
        review(value, kind)
        return save(mod.layoutTemplate(value), kind, flags.out)
    }
    if (command === 'project patch') patch(value, await load(flags.patch))
    if (command === 'project add') await add(value, kind, flags)
    if (command === 'project connect') wire(mod, value, flags.from, flags.to, flags.port)
    return save(value, kind, flags.out)
}
