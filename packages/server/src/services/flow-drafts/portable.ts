import { isDeepStrictEqual, types } from 'node:util'
import { StatusCodes } from 'http-status-codes'
import { AppError } from '../../errors/appError'
import type { PartDefinition } from '../builder/recipe'

type Fields = Record<string, unknown>
type Parts = Record<string, PartDefinition>
const MAX_BYTES = 64 * 1024
const START = 'startAgentflow'
const REPLY = 'directReplyAgentflow'
const DATA_FIELDS = [
    'id',
    'label',
    'name',
    'type',
    'category',
    'inputs',
    'outputs',
    'inputParams',
    'version',
    'inputAnchors',
    'outputAnchors',
    'baseClasses'
]
const secret =
    /authorization|bearer|cookie|password|passphrase|credential|secret|token|api[ _-]?key|access[ _-]?key|private[ _-]?key|redacted|masked|-----BEGIN|(?:^|[^a-z0-9])(?:ctu_|sk-|gh[pousr]_|github_pat_|npm_|xox[baprs]-|AKIA|eyJ|rnd_|cutt_|cuttlely_|xai-)/i
const dynamic =
    /[<>[\]{}\\\x60*|]|&(?:#|[a-z0-9]+;)|\$[a-z_]|:\/\/|\b(?:data|file|javascript|mailto|file-storage|blob):|\bwww\.|\bbase64\b/i

// Paths come from the fixed contract, never from a submitted name, value or parser exception.
function refuse(field: string, problem: string): never {
    throw new AppError(StatusCodes.BAD_REQUEST, field + ' ' + problem)
}

// Bound the parsed tree before comparing metadata or serializing. Also reject non-JSON
// in-process values so a getter, proxy or toJSON cannot execute during validation.
function checkBudget(raw: unknown) {
    let values = 0
    let chars = 0
    function visit(value: unknown, depth: number) {
        if (depth > 16 || ++values > 512) refuse('Canvas', 'is too complex. Use the two-node flow init template.')
        if (typeof value === 'string') chars += value.length
        else if (value !== null && typeof value === 'object' && !types.isProxy(value)) {
            const array = Array.isArray(value)
            if (Object.getPrototypeOf(value) !== (array ? Array.prototype : Object.prototype)) refuse('Canvas', 'requires plain JSON.')
            const keys = Reflect.ownKeys(value)
            if (keys.length > 64 || (array && keys.length !== value.length + 1))
                refuse('Canvas', 'has unsupported fields or array entries.')
            for (const [index, key] of keys.entries()) {
                if (array && key === 'length') continue
                if (typeof key !== 'string' || (array && key !== String(index))) refuse('Canvas', 'requires plain JSON.')
                const field = Object.getOwnPropertyDescriptor(value, key)
                if (!field?.enumerable || !('value' in field)) refuse('Canvas', 'requires plain JSON values.')
                chars += key.length
                visit(field.value, depth + 1)
            }
        } else if (value !== null && typeof value !== 'boolean' && !Number.isFinite(value)) refuse('Canvas', 'requires plain JSON values.')
        if (chars > MAX_BYTES) refuse('Canvas', 'must fit in 64 KiB.')
    }
    visit(raw, 0)
    if (Buffer.byteLength(JSON.stringify(raw)) > MAX_BYTES) refuse('Canvas', 'must fit in 64 KiB.')
}

function fields(value: unknown, path: string, required: string[], optional: string[] = []): Fields {
    if (!value || typeof value !== 'object' || Array.isArray(value)) refuse(path, 'must be an object.')
    for (const key of required) if (!Object.prototype.hasOwnProperty.call(value, key)) refuse(path + '.' + key, 'is required.')
    if (Object.keys(value).some((key) => !required.includes(key) && !optional.includes(key)))
        refuse(path, 'has unsupported fields. Compare with the flow init template.')
    return value as Fields
}

function staticText(value: unknown, path: string, limit = 80) {
    if (typeof value !== 'string' || !value.trim() || value.length > limit) refuse(path, 'requires 1 to ' + limit + ' characters.')
    const text = value.normalize('NFKC')
    const controls = limit === 80 ? text : text.replace(/[\r\n\t]/g, '')
    if (/[\p{Cc}\p{Cf}\p{Cs}]/u.test(controls) || dynamic.test(text) || secret.test(text) || /[a-z0-9+/_=-]{32,}/i.test(text))
        refuse(path, 'requires static plain text without markup, URLs, variables, credentials or placeholders.')
}

function position(value: unknown, path: string, viewport = false) {
    const point = fields(value, path, viewport ? ['x', 'y', 'zoom'] : ['x', 'y'])
    for (const n of [point.x, point.y])
        if (typeof n !== 'number' || Math.abs(n) > 1e6) refuse(path, 'requires coordinates between -1000000 and 1000000.')
    if (viewport && !(typeof point.zoom === 'number' && point.zoom > 0 && point.zoom <= 100))
        refuse(path + '.zoom', 'must be above 0 and at most 100.')
}

function dimensions(value: Fields, path: string) {
    for (const key of ['width', 'height']) {
        const n = value[key]
        if (key in value && !(typeof n === 'number' && n > 0 && n <= 10000)) refuse(path + '.' + key, 'must be above 0 and at most 10000.')
    }
}

function flags(value: Fields, path: string, names = ['selected']) {
    for (const name of names) if (name in value && typeof value[name] !== 'boolean') refuse(path + '.' + name, 'must be true or false.')
}

function validateNode(value: unknown, path: string, parts: Parts) {
    const node = fields(
        value,
        path,
        ['id', 'type', 'position', 'data'],
        ['width', 'height', 'measured', 'positionAbsolute', 'selected', 'dragging']
    )
    position(node.position, path + '.position')
    if ('positionAbsolute' in node) position(node.positionAbsolute, path + '.positionAbsolute')
    dimensions(node, path)
    if ('measured' in node) dimensions(fields(node.measured, path + '.measured', ['width', 'height']), path + '.measured')
    flags(node, path, ['selected', 'dragging'])

    const data = fields(node.data, path + '.data', DATA_FIELDS, ['title', 'selected'])
    const name = data.name
    if (node.type !== 'agentFlow' || (name !== START && name !== REPLY)) refuse(path, 'must be an Agentflow Start or Direct Reply node.')
    const id = node.id
    if (typeof id !== 'string' || !id.startsWith(name + '_') || !/^\d{1,8}$/.test(id.slice(name.length + 1)) || data.id !== id)
        refuse(path + '.id', 'must match data.id and use ' + name + '_ followed by 1 to 8 digits.')
    const type = name === START ? 'Start' : 'DirectReply'
    const input = name === START ? 'startInputType' : 'directReplyMessage'
    const version = name === START ? 1.4 : 1
    // Read only static descriptors. Never resolve an arbitrary node name or load a node pack.
    const part = parts?.[name]
    if (
        !part ||
        part.nodePack ||
        part.credential ||
        part.name !== name ||
        part.category !== 'Agent Flows' ||
        part.type !== type ||
        part.version !== version ||
        !isDeepStrictEqual(part.baseClasses, [type]) ||
        !Array.isArray(part.inputs)
    )
        refuse(path, 'requires the supported built-in ' + type + ' node. Check installed node versions.')
    const definitions = part.inputs.filter((item) => item?.name === input)
    const definition = definitions[0]
    if (
        definitions.length !== 1 ||
        definition.type !== (name === START ? 'options' : 'string') ||
        (name === START &&
            (definition.default !== 'chatInput' ||
                !Array.isArray(definition.options) ||
                !definition.options.some((option: Fields) => option?.name === 'chatInput')))
    )
        refuse(path, 'requires the installed ' + input + ' definition.')
    if (
        data.type !== type ||
        data.version !== version ||
        data.category !== part.category ||
        !isDeepStrictEqual(data.baseClasses, part.baseClasses)
    )
        refuse(path + '.data', 'must match the installed ' + type + ' node metadata.')
    if (!isDeepStrictEqual(data.inputParams, [definition]))
        refuse(path + '.data.inputParams', 'must match the installed ' + input + ' definition.')
    if (!isDeepStrictEqual(data.inputAnchors, []) || !isDeepStrictEqual(data.outputAnchors, []) || !isDeepStrictEqual(data.outputs, {}))
        refuse(path + '.data', 'must keep the empty anchors and outputs from flow init.')

    staticText(data.label, path + '.data.label')
    if ('title' in data) staticText(data.title, path + '.data.title')
    flags(data, path + '.data')
    const inputs = fields(data.inputs, path + '.data.inputs', [input])
    if (name === REPLY) staticText(inputs.directReplyMessage, path + '.data.inputs.directReplyMessage', 4096)
    else if (inputs.startInputType !== 'chatInput') refuse(path + '.data.inputs.startInputType', 'must be chatInput.')
    return { name, id }
}

// The caller supplies a parsed Studio canvas and the server's installed component registry.
// Authorization, raw wire limits and draft concurrency belong to the enclosing operation.
export function validatePortableCanvas<T>(raw: T, componentNodes: Parts): T {
    checkBudget(raw)
    const graph = fields(raw, 'Canvas', ['nodes', 'edges'], ['viewport'])
    if (!Array.isArray(graph.nodes) || graph.nodes.length !== 2 || !Array.isArray(graph.edges) || graph.edges.length !== 1)
        refuse('Canvas', 'requires one Start and one Direct Reply connected by one edge.')
    if ('viewport' in graph) position(graph.viewport, 'viewport', true)
    const nodes = graph.nodes.map((node, i) => validateNode(node, 'nodes[' + i + ']', componentNodes))
    const start = nodes.find((node) => node.name === START)
    const reply = nodes.find((node) => node.name === REPLY)
    if (!start || !reply) refuse('Canvas', 'requires distinct Start and Direct Reply nodes.')
    const edge = fields(graph.edges[0], 'edges[0]', ['id', 'source', 'target', 'sourceHandle', 'targetHandle', 'type'], ['selected'])
    flags(edge, 'edges[0]')
    const id = edge.id
    if (
        typeof id !== 'string' ||
        !/^[a-z][a-z0-9_-]{0,127}$/i.test(id) ||
        ['prototype', 'constructor'].includes(id) ||
        secret.test(id) ||
        /[a-z0-9]{32,}/i.test(id)
    )
        refuse('edges[0].id', 'requires a short identifier like e-start-reply.')
    if (
        edge.type !== 'agentFlow' ||
        edge.source !== start.id ||
        edge.target !== reply.id ||
        edge.sourceHandle !== start.id + '-output-startAgentflow' ||
        edge.targetHandle !== reply.id
    )
        refuse('edges[0]', 'must connect the Start output to the Direct Reply input using the template handles.')
    return raw
}
