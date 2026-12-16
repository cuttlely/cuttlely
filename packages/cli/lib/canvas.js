import { randomUUID } from 'node:crypto'
import { constants, readFileSync } from 'node:fs'
import { link, lstat, open, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual, types } from 'node:util'
import { CliError } from './remote.js'

const MAX_BYTES = 64 * 1024
const template = JSON.parse(readFileSync(new URL('./templates/agentflow.json', import.meta.url), 'utf8'))
const secret =
    /authorization|bearer|cookie|password|passphrase|credential|secret|token|api[ _-]?key|access[ _-]?key|private[ _-]?key|redacted|masked|-----BEGIN|(?:^|[^a-z0-9])(?:ctu_|sk-|gh[pousr]_|github_pat_|npm_|xox[baprs]-|AKIA|eyJ|rnd_|cutt_|cuttlely_|xai-)/i
const dynamic =
    /[<>[\]{}\\\x60*|]|&(?:#|[a-z0-9]+;)|\$[a-z_]|:\/\/|\b(?:data|file|javascript|mailto|file-storage|blob):|\bwww\.|\bbase64\b/i

function invalid(field, reason) {
    throw new CliError('invalid_canvas', field + ' ' + reason)
}

function keys(value, field, required, optional = []) {
    if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) invalid(field, 'must be an object.')
    for (const key of required) if (!Object.hasOwn(value, key)) invalid(field + '.' + key, 'is required.')
    if (Object.keys(value).some((key) => !required.includes(key) && !optional.includes(key))) {
        invalid(field, 'contains unsupported fields. Compare with the flow init template.')
    }
}

function plainText(value, field, multiline = false) {
    const limit = multiline ? 4096 : 80
    if (typeof value !== 'string' || !value.trim() || value.length > limit) invalid(field, 'requires 1 to ' + limit + ' characters.')
    const text = value.normalize('NFKC')
    const controls = multiline ? text.replace(/[\r\n\t]/g, '') : text
    if (/[\p{Cc}\p{Cf}\p{Cs}]/u.test(controls) || dynamic.test(text) || secret.test(text) || /[a-z0-9+/_=-]{32,}/i.test(text)) {
        invalid(field, 'requires static plain text without markup, URLs, variables, credentials or placeholders.')
    }
}

function position(value, field, viewport = false) {
    keys(value, field, viewport ? ['x', 'y', 'zoom'] : ['x', 'y'])
    for (const key of ['x', 'y']) {
        if (!Number.isFinite(value[key]) || Math.abs(value[key]) > 1e6) invalid(field + '.' + key, 'must be between -1000000 and 1000000.')
    }
    if (viewport && !(Number.isFinite(value.zoom) && value.zoom > 0 && value.zoom <= 100))
        invalid(field + '.zoom', 'must be above 0 and at most 100.')
}

function size(value, field) {
    for (const key of ['width', 'height']) {
        if (Object.hasOwn(value, key) && !(Number.isFinite(value[key]) && value[key] > 0 && value[key] <= 10000)) {
            invalid(field + '.' + key, 'must be above 0 and at most 10000.')
        }
    }
}

function boolean(value, field, key) {
    if (Object.hasOwn(value, key) && typeof value[key] !== 'boolean') invalid(field + '.' + key, 'must be true or false.')
}

function validateNode(node, index) {
    const path = 'nodes[' + index + ']'
    keys(node, path, ['id', 'type', 'position', 'data'], ['width', 'height', 'measured', 'positionAbsolute', 'selected', 'dragging'])
    const expected = template.nodes.find((item) => item.data.name === node.data?.name)
    if (!expected || node.type !== expected.type) invalid(path, 'must be an Agentflow Start or Direct Reply node.')
    const name = expected.data.name
    if (typeof node.id !== 'string' || !node.id.startsWith(name + '_') || !/^\d{1,8}$/.test(node.id.slice(name.length + 1))) {
        invalid(path + '.id', 'must be ' + name + '_ followed by 1 to 8 digits.')
    }
    const id = node.id
    position(node.position, id + '.position')
    if ('positionAbsolute' in node) position(node.positionAbsolute, id + '.positionAbsolute')
    size(node, id)
    if ('measured' in node) {
        keys(node.measured, id + '.measured', ['width', 'height'])
        size(node.measured, id + '.measured')
    }
    boolean(node, id, 'selected')
    boolean(node, id, 'dragging')
    const data = node.data
    const field = id + '.data'
    keys(data, field, Object.keys(expected.data), ['selected', 'title'])
    if (data.id !== id) invalid(field + '.id', 'must match the node ID.')
    boolean(data, field, 'selected')
    plainText(data.label, field + '.label')
    if ('title' in data) plainText(data.title, field + '.title')

    // Pin the installed input definitions and anchors, including array order.
    for (const [key, value] of Object.entries(expected.data)) {
        if (['id', 'label', 'inputs'].includes(key)) continue
        if (!isDeepStrictEqual(data[key], value)) invalid(field + '.' + key, 'must match the flow init template.')
    }
    keys(data.inputs, field + '.inputs', Object.keys(expected.data.inputs))
    if (name === 'directReplyAgentflow') plainText(data.inputs.directReplyMessage, field + '.inputs.directReplyMessage', true)
    else if (data.inputs.startInputType !== 'chatInput') invalid(field + '.inputs.startInputType', 'must be chatInput.')
}

// Bound the parsed tree before comparing metadata or serializing. Also reject non-JSON
// in-process values so a getter, proxy or toJSON cannot execute during validation.
function checkTree(raw) {
    let values = 0
    let chars = 0
    function visit(value, depth) {
        if (depth > 16 || ++values > 512) invalid('Canvas', 'is too complex. Use the two-node flow init template.')
        if (typeof value === 'string') chars += value.length
        else if (value !== null && typeof value === 'object' && !types.isProxy(value)) {
            const array = Array.isArray(value)
            if (Object.getPrototypeOf(value) !== (array ? Array.prototype : Object.prototype)) invalid('Canvas', 'requires plain JSON.')
            const keys = Reflect.ownKeys(value)
            if (keys.length > 64 || (array && keys.length !== value.length + 1))
                invalid('Canvas', 'has unsupported fields or array entries.')
            for (const [index, key] of keys.entries()) {
                if (array && key === 'length') continue
                if (typeof key !== 'string' || (array && key !== String(index))) invalid('Canvas', 'requires plain JSON.')
                const field = Object.getOwnPropertyDescriptor(value, key)
                if (!field?.enumerable || !('value' in field)) invalid('Canvas', 'requires plain JSON values.')
                chars += key.length
                visit(field.value, depth + 1)
            }
        } else if (value !== null && typeof value !== 'boolean' && !Number.isFinite(value)) invalid('Canvas', 'requires plain JSON values.')
        if (chars > MAX_BYTES) invalid('Canvas', 'must fit in 64 KiB.')
    }
    visit(raw, 0)
    if (Buffer.byteLength(JSON.stringify(raw)) > MAX_BYTES) invalid('Canvas', 'must fit in 64 KiB.')
}

export function validateCanvas(canvas) {
    checkTree(canvas)
    keys(canvas, 'Canvas', ['nodes', 'edges'], ['viewport'])
    if (!Array.isArray(canvas.nodes) || canvas.nodes.length !== 2 || !Array.isArray(canvas.edges) || canvas.edges.length !== 1) {
        invalid('Canvas', 'requires one Start node connected to one Direct Reply node by one edge.')
    }
    if ('viewport' in canvas) position(canvas.viewport, 'viewport', true)
    for (const [index, node] of canvas.nodes.entries()) validateNode(node, index)
    const start = canvas.nodes.find((node) => node.data.name === 'startAgentflow')
    const reply = canvas.nodes.find((node) => node.data.name === 'directReplyAgentflow')
    if (!start || !reply) invalid('nodes', 'must contain a unique Start and Direct Reply with distinct IDs.')
    const edge = canvas.edges[0]
    keys(edge, 'edges[0]', Object.keys(template.edges[0]), ['selected'])
    boolean(edge, 'edges[0]', 'selected')
    const id = edge.id
    if (
        typeof id !== 'string' ||
        !/^[a-z][a-z0-9_-]{0,127}$/i.test(id) ||
        ['prototype', 'constructor'].includes(id) ||
        secret.test(id) ||
        /[a-z0-9]{32,}/i.test(id)
    ) {
        invalid('edges[0].id', 'requires a short nonsecret identifier like e-start-reply.')
    }
    if (edge.type !== 'agentFlow' || edge.source !== start.id || edge.target !== reply.id)
        invalid('edges[0]', 'must connect Start to Direct Reply.')
    if (edge.sourceHandle !== start.id + '-output-startAgentflow' || edge.targetHandle !== reply.id) {
        invalid('edges[0]', 'requires the Start output handle and Direct Reply target handle from the template.')
    }
    return canvas
}

// JSON.parse accepts duplicate names, silently discarding earlier fields.
// Scan only already-parsed JSON, counting nesting and decoded object keys.
export function checkJson(source, maxDepth = 16) {
    const stack = []
    for (const [part, key] of source.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|[{}[\]]/g)) {
        if (key) {
            if (part.endsWith(':')) {
                const name = JSON.parse(key)
                const set = stack.at(-1)
                if (set.has(name)) invalid('Canvas', 'contains duplicate JSON fields.')
                set.add(name)
            }
        } else if (part === '{' || part === '[') {
            if (stack.length >= maxDepth) invalid('Canvas', 'exceeds ' + maxDepth + ' levels of nesting.')
            stack.push(new Set())
        } else stack.pop()
    }
}

export function parseCanvas(source) {
    if (typeof source !== 'string') invalid('Canvas', 'must be raw Studio JSON text.')
    if (Buffer.byteLength(source) > MAX_BYTES) invalid('Canvas', 'exceeds 64 KiB.')
    let canvas
    try {
        canvas = JSON.parse(source)
    } catch {
        invalid('Canvas', 'must contain valid JSON.')
    }
    checkJson(source)
    return validateCanvas(canvas)
}

export async function readCanvas(path) {
    return parseCanvas(await readLocalText(path, MAX_BYTES))
}

export async function readLocalText(path, limit) {
    let file
    try {
        if (!(await lstat(path)).isFile()) invalid('Canvas', 'must be a regular file, not a link or directory.')
        file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
        if (!(await file.stat()).isFile()) invalid('Canvas', 'must be a regular file.')
        const bytes = Buffer.alloc(limit + 1)
        let size = 0
        while (size < bytes.length) {
            const { bytesRead } = await file.read(bytes, size, bytes.length - size)
            if (!bytesRead) break
            size += bytesRead
        }
        if (size > limit) invalid('Canvas', 'exceeds ' + limit / 1024 + ' KiB.')
        const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size))
        return source
    } catch (error) {
        if (error instanceof CliError) throw error
        throw new CliError('invalid_canvas', 'Expected a readable UTF-8 file containing raw Studio canvas JSON.')
    } finally {
        await file?.close().catch(() => {})
    }
}

// A same-directory hard link publishes the complete file in one exclusive operation.
// Unlike rename, it cannot replace an existing path even under concurrent writers.
export async function writeExclusive(path, text) {
    let temporary
    try {
        const candidate = join(dirname(path), '.cuttlely-' + randomUUID())
        const file = await open(candidate, 'wx', 0o600)
        temporary = candidate
        try {
            await file.writeFile(text, 'utf8')
            await file.sync()
        } finally {
            await file.close()
        }
        await link(temporary, path)
    } catch (error) {
        if (error.code === 'EEXIST') throw new CliError('file_exists', 'File already exists. Choose a new output path.', 5)
        throw new CliError('file_error', 'Could not create the file. Choose a writable directory supporting hard links.')
    } finally {
        if (temporary) await unlink(temporary).catch(() => {})
    }
}

export async function writeCanvas(path, canvas) {
    validateCanvas(canvas)
    const text = JSON.stringify(canvas, null, 2) + '\n'
    if (Buffer.byteLength(text) > MAX_BYTES) invalid('Canvas', 'exceeds 64 KiB.')
    await writeExclusive(path, text)
}

export async function initCanvas(kind, path) {
    if (kind !== 'AGENTFLOW') throw new CliError('unsupported_kind', 'Only AGENTFLOW with Start and Direct Reply is supported.')
    const canvas = structuredClone(template)
    await writeCanvas(path, canvas)
    return canvas
}
