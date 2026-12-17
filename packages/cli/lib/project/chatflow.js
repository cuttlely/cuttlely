import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

// Generated with the native classicCanvas builder and component definitions.
// The packaged examples work offline and do not constrain installed node packs.
export const template = JSON.parse(readFileSync(new URL('../templates/chatflow.json', import.meta.url), 'utf8'))
export const catalog = template.nodes.map((example) => {
    const { name, label, description, inputAnchors, inputParams, outputAnchors } = example.data
    return { name, label, description, inputs: [...inputAnchors, ...inputParams], outputs: outputAnchors, example }
})

const text = { type: 'string', minLength: 1 }
const number = { type: 'number' }
const point = { type: 'object', required: ['x', 'y'], properties: { x: number, y: number } }
const arrayOf = (items) => ({ type: 'array', items })
const handle = {
    type: 'object',
    required: ['id', 'name', 'type'],
    properties: { id: text, name: text, type: text, list: { type: 'boolean' } }
}

export const schema = {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'Studio Chatflow canvas',
    type: 'object',
    required: ['nodes', 'edges'],
    additionalProperties: false,
    properties: {
        importVerification: { const: 'unverified' },
        description: { type: 'string' },
        framework: arrayOf({ type: 'string' }),
        usecases: arrayOf({ type: 'string' }),
        nodes: { ...arrayOf({ $ref: '#/$defs/Node' }), minItems: 1 },
        edges: arrayOf({ $ref: '#/$defs/Edge' }),
        viewport: {
            ...point,
            required: ['x', 'y', 'zoom'],
            properties: { ...point.properties, zoom: { type: 'number', exclusiveMinimum: 0 } }
        }
    },
    $defs: {
        Node: {
            type: 'object',
            required: ['id', 'type', 'position', 'data'],
            properties: {
                id: text,
                type: { enum: ['customNode', 'stickyNote'] },
                position: point,
                positionAbsolute: point,
                data: {
                    type: 'object',
                    required: ['id', 'name', 'category', 'inputs', 'inputAnchors', 'inputParams', 'outputAnchors'],
                    properties: {
                        id: text,
                        name: text,
                        category: text,
                        inputs: { type: 'object' },
                        outputs: { type: 'object' },
                        inputAnchors: arrayOf(handle),
                        inputParams: arrayOf(handle),
                        outputAnchors: arrayOf({
                            anyOf: [
                                handle,
                                {
                                    type: 'object',
                                    required: ['name', 'type', 'options'],
                                    properties: { name: text, type: { const: 'options' }, options: { ...arrayOf(handle), minItems: 1 } }
                                }
                            ]
                        })
                    }
                }
            }
        },
        Edge: {
            type: 'object',
            required: ['id', 'source', 'sourceHandle', 'target', 'targetHandle'],
            properties: { id: text, source: text, sourceHandle: text, target: text, targetHandle: text }
        }
    }
}

const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const named = (value) => typeof value === 'string' && value.trim().length > 0
const empty = (value) => value == null || (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && !value.length)
const validPin = (pin) =>
    object(pin) &&
    named(pin.id) &&
    named(pin.name) &&
    named(pin.type) &&
    !['__proto__', 'prototype', 'constructor'].includes(pin.name) &&
    (pin.list === undefined || typeof pin.list === 'boolean')
const types = (pin) =>
    pin.type
        .split('|')
        .map((t) => t.trim())
        .filter(Boolean)
const reference = (id) => '{{' + id + '.data.instance}}'
const pins = (list) => (Array.isArray(list) ? list.filter(validPin) : [])

function ports(data) {
    const anchors = pins(data?.inputAnchors)
    const variables = pins(data?.inputParams).filter((a) => a.acceptVariable)
    const outputs = []
    for (const group of Array.isArray(data?.outputAnchors) ? data.outputAnchors : []) {
        if (group?.type === 'options') {
            if (!named(group.name)) continue
            const selected = data.outputs?.[group.name] || group.default
            for (const pin of pins(group.options)) outputs.push({ pin, group, active: selected === pin.name })
        } else if (validPin(group)) outputs.push({ pin: group, active: true })
    }
    return { anchors, variables, inputs: [...anchors, ...variables], outputs }
}

function fits(source, output, target, input) {
    // The Harness runner accepts the formatted output of a specialist's Custom Retriever.
    if (source.name === 'customRetriever' && output.name === 'text' && target.name === 'harnessSpecialist' && input.name === 'attached')
        return true
    const accepted = types(input)
    return types(output).some((t) => accepted.includes(t))
}

// Prompt settings can contain several instance references inside an authored JSON mapping.
function embeddedRefs(value) {
    const source = typeof value === 'string' ? value : JSON.stringify(value) || ''
    return new Set([...source.matchAll(/\{\{([^{}]+)\.data\.instance\}\}/g)].map((match) => match[1]))
}

// Match builder/classic.connectCards. Resolve everything before mutating either node.
export function connection(value, fromId, toId, inputName) {
    const find = (id) => (Array.isArray(value?.nodes) ? value.nodes.filter((n) => n?.id === id) : [])
    const sources = find(fromId)
    const targets = find(toId)
    if (!named(fromId) || !named(toId) || fromId === toId || sources.length !== 1 || targets.length !== 1 || !Array.isArray(value.edges))
        throw new Error('Choose two distinct nodes on this canvas.')
    const source = sources[0].data
    const target = targets[0].data
    const { inputs, variables } = ports(target)
    const { outputs } = ports(source)
    const pairs = inputs
        .filter((a) => inputName === undefined || a.name === inputName)
        .flatMap((input) => outputs.filter(({ pin }) => fits(source, pin, target, input)).map((output) => ({ input, ...output })))
    const active = pairs.filter((pair) => pair.active)
    const candidates = active.length || value.edges.some((e) => e?.source === fromId) ? active : pairs
    if (candidates.length !== 1 || !object(target?.inputs)) throw new Error('Choose a unique compatible Studio input and output.')
    const { input, pin, group } = candidates[0]
    const variable = variables.includes(input)
    const current = target.inputs[input.name]
    const ref = reference(fromId)
    const existing = value.edges.filter((e) => e?.target === toId && e.targetHandle === input.id)
    const edge = {
        source: fromId,
        sourceHandle: pin.id,
        target: toId,
        targetHandle: input.id,
        type: 'buttonedge',
        id: [fromId, pin.id, toId, input.id].join('-')
    }
    if (existing.some((e) => e.source === fromId || !input.list) || value.edges.some((e) => e?.id === edge.id))
        throw new Error('This input is already connected.')
    let next = ref
    if (variable) {
        if (embeddedRefs(current).has(fromId)) next = current
        else if (!empty(current) || input.type === 'json')
            throw new Error('Add the instance reference to the prompt setting before connecting it.')
    } else if (input.list) {
        if (!empty(current) && !Array.isArray(current)) throw new Error('This input requires a list of instance references.')
        const refs = Array.isArray(current) ? current : []
        next = refs.includes(ref) ? refs : [...refs, ref]
    } else if (!empty(current) && current !== ref) throw new Error('Clear the existing input before connecting it.')
    if (group) source.outputs = { ...source.outputs, [group.name]: pin.name }
    target.inputs[input.name] = next
    value.edges.push(edge)
    return edge
}

const settingTypes = new Set(['string', 'password', 'json', 'code', 'number'])

function checkCredentials(data, path, issue) {
    const id = data.inputs.FLOWISE_CREDENTIAL_ID
    const declared = data.inputParams.find((a) => a?.type === 'credential')?.credentialNames
    if (!empty(data.credential) && !empty(id) && !isDeepStrictEqual(data.credential, id))
        issue(path + '.inputs.FLOWISE_CREDENTIAL_ID', 'Use the same credential in both Studio slots.')
    for (const [field, value] of [
        ['credential', data.credential],
        ['inputs.FLOWISE_CREDENTIAL_ID', id]
    ]) {
        if (value?.$credential && Array.isArray(declared) && declared.length && !declared.includes(value.$credential.credentialName))
            issue(path + '.' + field, 'Choose a credential type declared by this node.')
    }
}

function checkNode(node, index, issue) {
    const path = 'nodes[' + index + ']'
    const data = node?.data
    if (
        !named(node?.id) ||
        !['customNode', 'stickyNote'].includes(node.type) ||
        !object(data) ||
        !named(data.name) ||
        !named(data.category) ||
        data.category === 'Agent Flows' ||
        !object(data.inputs) ||
        (data.outputs !== undefined && !object(data.outputs))
    ) {
        issue(path, 'Expected a Studio node with ID, type, name, category and inputs.')
        return
    }
    if (data.id !== node.id) issue(path + '.data.id', 'Match the enclosing node ID.')
    for (const field of ['position', 'positionAbsolute']) {
        if (field === 'positionAbsolute' && node[field] === undefined) continue
        if (!Number.isFinite(node[field]?.x) || !Number.isFinite(node[field]?.y))
            issue(path + '.' + field, 'Provide numeric x and y coordinates.')
    }
    for (const field of ['inputAnchors', 'inputParams', 'outputAnchors']) {
        if (!Array.isArray(data[field])) {
            issue(path + '.data.' + field, 'Expected Studio pin metadata.')
            return
        }
    }
    const info = ports(data)
    const seen = new Set()
    const checkPin = (pin, key, side) => {
        if (!validPin(pin)) return issue(path + '.data.' + key, 'Supply the Studio pin ID, name and type.')
        const prefix = node.id + '-' + side + '-' + pin.name + '-'
        const suffix = pin.id.slice(prefix.length)
        if (seen.has(pin.id) || !pin.id.startsWith(prefix) || (suffix !== pin.type && suffix !== types(pin).join('|')))
            issue(path + '.data.' + key, 'Use a unique Studio pin ID matching its node, name and type.')
        seen.add(pin.id)
    }
    data.inputAnchors.forEach((pin, i) => checkPin(pin, 'inputAnchors[' + i + ']', 'input'))
    // Conditional settings on real Studio cards can repeat. Only connectable handles must be unique.
    data.inputParams.forEach((pin, i) => {
        if (pin?.acceptVariable) checkPin(pin, 'inputParams[' + i + ']', 'input')
        else if (!validPin(pin)) issue(path + '.data.inputParams[' + i + ']', 'Supply the Studio setting ID, name and type.')
    })
    data.outputAnchors.forEach((group, i) => {
        const key = 'outputAnchors[' + i + ']'
        if (group?.type !== 'options') return checkPin(group, key, 'output')
        if (!named(group.name) || !Array.isArray(group.options) || info.outputs.filter((o) => o.group === group && o.active).length !== 1)
            issue(path + '.data.outputs', 'Select one output from the Studio options.')
        if (Array.isArray(group.options)) group.options.forEach((pin, j) => checkPin(pin, key + '.options[' + j + ']', 'output'))
    })
    for (const pin of pins(data.inputParams)) {
        // A native specialist can take its name from a preset. Harness validates the resolved role.
        if (data.name === 'harnessSpecialist' && pin.name === 'specialistName') continue
        if (
            pin.display !== false &&
            !pin.optional &&
            pin.default === undefined &&
            settingTypes.has(pin.type) &&
            empty(data.inputs[pin.name])
        )
            issue(path + '.data.inputs.' + pin.name, 'Fill the required Studio setting.')
    }
    checkCredentials(data, path + '.data', issue)
    return { ...info, data, path: path + '.data.inputs.', incoming: new Map() }
}

// Shared by Chatflow and Harness. Check both representations used by Studio:
// visible edges and the actual component instances consumed at runtime.
export function validateClassic(value) {
    const issues = []
    const issue = (path, message, hint) => issues.push({ path, message, ...hint })
    if (!Array.isArray(value?.nodes) || !value.nodes.length || !Array.isArray(value.edges))
        return [{ path: 'nodes', message: 'Supply a nonempty Studio nodes array and an edges array.' }]
    if (Object.keys(value).some((key) => !Object.hasOwn(schema.properties, key)))
        issue(
            '$',
            'Keep only the Studio canvas and supported marketplace fields. Remove server settings and the surrounding application record.'
        )
    if (value.importVerification !== undefined && value.importVerification !== 'unverified')
        issue('importVerification', 'Only a pending Studio verification can travel with a design.')
    if (value.description !== undefined && typeof value.description !== 'string') issue('description', 'Use a text description.')
    for (const key of ['framework', 'usecases'])
        if (value[key] !== undefined && (!Array.isArray(value[key]) || value[key].some((item) => typeof item !== 'string')))
            issue(key, 'Use a list of text labels.')
    const viewport = value.viewport
    if (
        viewport !== undefined &&
        (!Number.isFinite(viewport?.x) || !Number.isFinite(viewport?.y) || !Number.isFinite(viewport?.zoom) || viewport.zoom <= 0)
    )
        issue('viewport', 'Provide numeric x and y coordinates and a positive zoom.')
    const cards = new Map()
    value.nodes.forEach((node, i) => {
        const info = checkNode(node, i, issue)
        if (!info) return
        if (cards.has(node.id)) issue('nodes[' + i + '].id', 'Use a unique node ID.')
        else cards.set(node.id, info)
    })
    const edgeIds = new Set()
    value.edges.forEach((edge, i) => {
        const path = 'edges[' + i + ']'
        if (named(edge?.id)) {
            if (edgeIds.has(edge.id)) issue(path + '.id', 'Use a unique edge ID.')
            edgeIds.add(edge.id)
        }
        const source = cards.get(edge?.source)
        const target = cards.get(edge?.target)
        if (!source || !target || source === target || !named(edge.id)) {
            issue(path, 'Connect two distinct Studio nodes and supply an edge ID.')
            return
        }
        const output = source.outputs.find(({ pin, active }) => active && pin.id === edge.sourceHandle)?.pin
        const input = target.inputs.find((pin) => pin.id === edge.targetHandle)
        if (!output) issue(path + '.sourceHandle', 'Use the selected output handle on the source node.')
        if (!input) issue(path + '.targetHandle', 'Use a declared input handle or variable setting on the target node.')
        if (!input || !output) return
        if (!fits(source.data, output, target.data, input)) issue(path + '.targetHandle', 'Choose compatible input and output types.')
        const incoming = target.incoming.get(input) || new Set()
        if (incoming.has(edge.source) || (!input.list && incoming.size))
            issue(path + '.targetHandle', 'Remove the duplicate connection or use a list input.')
        incoming.add(edge.source)
        target.incoming.set(input, incoming)
    })
    for (const { inputs, variables, data, incoming, path } of cards.values()) {
        for (const pin of inputs) {
            const current = data.inputs[pin.name]
            const sources = incoming.get(pin) || new Set()
            if (variables.includes(pin)) {
                if (!isDeepStrictEqual(embeddedRefs(current), sources))
                    issue(path + pin.name, 'Match the variable references in this setting to their Studio edges.')
                continue
            }
            if (empty(current) && !sources.size) {
                if (pin.display !== false && !pin.optional) issue(path + pin.name, 'Connect this required Studio input.')
                continue
            }
            const refs = pin.list ? current : [current]
            if (
                !Array.isArray(refs) ||
                refs.length !== sources.size ||
                !isDeepStrictEqual(new Set(refs), new Set([...sources].map(reference)))
            )
                issue(
                    path + pin.name,
                    pin.list
                        ? 'Match the list of instance references to its edges.'
                        : 'Use one matching {{sourceId.data.instance}} reference and edge.',
                    {
                        expectedReferences: [...sources]
                            .filter((id) => /^[a-z0-9_-]{1,128}$/i.test(id))
                            .slice(0, 32)
                            .map(reference)
                    }
                )
        }
    }
    return issues
}

const endings = new Set(['Chains', 'Agents', 'Engine', 'Multi Agents', 'Sequential Agents', 'Harness'])

export function validate(value) {
    const issues = validateClassic(value)
    if (issues.length) return issues
    // Like getEndingNodes, ignore annotations and allow multiple sinks if at least one can answer.
    const from = new Set(value.edges.map((e) => e.source))
    const to = new Set(value.edges.map((e) => e.target))
    const canAnswer = value.nodes.some(
        ({ id, data }) =>
            (value.nodes.length === 1 || (!from.has(id) && to.has(id))) &&
            (data.outputs?.output === 'EndingNode' || endings.has(data.category))
    )
    if (!canAnswer) issues.push({ path: 'nodes', message: 'Connect a chain, agent or engine as the ending node.' })
    return issues
}
