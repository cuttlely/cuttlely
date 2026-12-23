import { lighten } from '@mui/material/styles'
import { canvasSaveDocument } from '@/utils/canvasSave'

// Local Edit JSON limits. The normal canvas Save parser cap still applies after Apply.
export const EDIT_CANVAS_JSON_MAX_BYTES = 25 * 1024 * 1024
export const EDIT_CANVAS_JSON_MAX_DEPTH = 100

const POLLUTION_KEYS = new Set(['__proto__', 'prototype', 'constructor'])
const KNOWN_KINDS = new Set(['chatflow', 'agent', 'agentflow', 'harness', 'etl'])
const CLASSIC_NODE_TYPES = new Set(['customNode', 'stickyNote'])
const WORKFLOW_NODE_TYPES = new Set(['agentFlow', 'stickyNote', 'iteration'])

export function canvasKindFromFlags({ isAgentflowV2, isAgentCanvas, isHarnessCanvas, isEtlCanvas } = {}) {
    if (isEtlCanvas) return 'etl'
    if (isHarnessCanvas) return 'harness'
    if (isAgentflowV2) return 'agentflow'
    if (isAgentCanvas) return 'agent'
    return 'chatflow'
}

export function serializeEditableCanvas(instance, { workflow = false } = {}) {
    if (!instance || typeof instance.toObject !== 'function') {
        return JSON.stringify({ nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } }, null, 2)
    }
    return JSON.stringify(canvasSaveDocument(instance, { workflow }), null, 2)
}

export function utf8ByteLength(text) {
    if (typeof text !== 'string') return 0
    if (typeof Buffer !== 'undefined') return Buffer.byteLength(text, 'utf8')
    return new TextEncoder().encode(text).length
}

const finiteNumber = (value) => typeof value === 'number' && Number.isFinite(value)

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const isStickyNode = (node) =>
    node?.type === 'stickyNote' || node?.data?.name === 'stickyNote' || node?.data?.name === 'stickyNoteAgentflow'

function walkValue(value, depth, errors) {
    if (depth > EDIT_CANVAS_JSON_MAX_DEPTH) {
        errors.push(`JSON is nested deeper than ${EDIT_CANVAS_JSON_MAX_DEPTH} levels.`)
        return
    }
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) {
        for (const item of value) walkValue(item, depth + 1, errors)
        return
    }
    for (const key of Object.keys(value)) {
        if (POLLUTION_KEYS.has(key)) errors.push(`The key ${key} is not allowed.`)
        walkValue(value[key], depth + 1, errors)
    }
}

function collectSourceHandleIds(node, kind) {
    const ids = new Set()
    if (node.type === 'stickyNote') return ids
    const outputs = node.data?.outputAnchors
    if (!Array.isArray(outputs)) return ids
    // The CLI Start template has one canonical connection but an empty anchor list.
    if (kind === 'agentflow' && !outputs.length && node.data.name === 'startAgentflow') {
        ids.add(node.id + '-output-startAgentflow')
    }
    for (const anchor of outputs) {
        if (kind === 'agentflow' || (anchor?.type !== 'options' && !anchor?.options)) {
            if (anchor?.id) ids.add(anchor.id)
            continue
        }
        // Match NodeOutputHandler: dedicated plugs and the current dropdown value are rendered.
        if (anchor?.type !== 'options' || !Array.isArray(anchor.options)) continue
        const selected = typeof anchor.name === 'string' ? node.data.outputs?.[anchor.name] : undefined
        const dropdown = anchor.options.some((option) => option && !option.hidden && !option.isAnchor)
        for (const option of anchor.options) {
            if (!option?.id) continue
            if (node.data.name === 'ifElseFunction') {
                if (option.name === 'returnTrue' || option.name === 'returnFalse') ids.add(option.id)
            } else if ((option.isAnchor && !option.hidden) || (dropdown && option.name === selected)) {
                ids.add(option.id)
            }
        }
    }
    return ids
}

function collectTargetHandleIds(node, kind) {
    if (node.type === 'stickyNote') return new Set()
    if (kind === 'agentflow') return new Set(node.data?.hideInput ? [] : [node.id])
    const ids = new Set()
    const { inputAnchors, inputParams } = node.data || {}
    if (Array.isArray(inputAnchors)) for (const anchor of inputAnchors) if (anchor?.id) ids.add(anchor.id)
    if (Array.isArray(inputParams))
        for (const param of inputParams) {
            if (param?.id && param.acceptVariable && !param.additionalParams && !param.hidden && param.display !== false) ids.add(param.id)
        }
    return ids
}

// Text rendered by card, settings and edge components cannot be an arbitrary JSON subtree.
function validateDisplayFields(value, path, errors) {
    for (const field of ['id', 'name', 'label', 'type', 'description', 'placeholder', 'color', 'icon', 'edgeLabel']) {
        if ((field === 'name' || field === 'label') && path.startsWith('outputAnchors[') && finiteNumber(value[field])) continue
        if (value[field] != null && typeof value[field] !== 'string') errors.push(`${path}.${field} must be a string.`)
    }
}

const toolFields = {
    agentTools: ['agentSelectedTool'],
    llmTools: ['llmSelectedTool'],
    agentKnowledgeVSEmbeddings: ['vectorStore', 'embeddingModel']
}
function validateInputs(inputs, params, path, errors, agent = false) {
    const declared = new Map()
    if (Array.isArray(params)) for (const param of params) if (typeof param?.name === 'string') declared.set(param.name, param)
    // Cards read these by name even if the pasted document omits their parameter definitions.
    for (const [name, value] of Object.entries(inputs)) {
        if (value == null || value === '') continue
        const field = path + '.' + name
        const param = declared.get(name)
        const tools = agent && Object.hasOwn(toolFields, name) && toolFields[name]
        if (tools || param?.type === 'array') {
            if (!Array.isArray(value)) {
                errors.push(`${field} must be an array of objects.`)
                continue
            }
            value.forEach((row, index) => {
                const at = field + '[' + index + ']'
                if (!isPlainObject(row)) {
                    errors.push(`${at} must be an object.`)
                    return
                }
                if (tools)
                    for (const key of tools)
                        if (row[key] != null && typeof row[key] !== 'string') errors.push(`${at}.${key} must be a string.`)
                validateInputs(row, param?.array, at, errors)
            })
        } else if (agent && ['agentModelConfig', 'llmModelConfig', 'conditionAgentModelConfig'].includes(name)) {
            if (!isPlainObject(value)) errors.push(`${field} must be an object.`)
            else
                for (const key of ['customModel', 'modelName', 'model'])
                    if (value[key] != null && typeof value[key] !== 'string') errors.push(`${field}.${key} must be a string.`)
        } else if (
            agent &&
            ['agentModel', 'llmModel', 'conditionAgentModel', 'selectedTool', 'toolAgentflowSelectedTool', 'startInputType'].includes(name)
        ) {
            if (typeof value !== 'string') errors.push(`${field} must be a string.`)
        } else if (
            ['string', 'code', 'number', 'boolean', 'password', 'options', 'asyncOptions'].includes(param?.type) &&
            typeof value === 'object' &&
            !param.list
        ) {
            errors.push(`${field} must be a scalar value.`)
        }
    }
}

function validateObjectList(node, path, value, errors, recurse, required, requireInputShape) {
    if (value == null) {
        if (required) errors.push(`Node ${node.id || path} ${path} must be an array.`)
        return
    }
    if (!Array.isArray(value)) {
        errors.push(`Node ${node.id || path} ${path} must be an array.`)
        return
    }
    value.forEach((item, index) => {
        const itemPath = `${path}[${index}]`
        if (!isPlainObject(item)) {
            errors.push(`Node ${node.id || path} ${itemPath} must be an object.`)
            return
        }
        validateDisplayFields(item, itemPath, errors)
        if (requireInputShape) validateInputShape(node, itemPath, item, errors)
        if (recurse) validateParamNestedLists(node, itemPath, item, errors, requireInputShape)
    })
}

function validateInputShape(node, path, item, errors) {
    // NodeInputHandler calls inputParam.type.includes and indexes data.inputs by inputParam.name.
    if (typeof item.type !== 'string' || !item.type.trim()) {
        errors.push(`Node ${node.id || path} ${path} needs a string type.`)
    }
    if (typeof item.name !== 'string' || !item.name.trim()) {
        errors.push(`Node ${node.id || path} ${path} needs a string name.`)
    }
}

function validateParamNestedLists(node, path, item, errors, requireInputShape) {
    // NodeOutputHandler reads option.hidden. Dropdown and pickers read option.name or option.label.
    const type = item?.type
    validateObjectList(node, `${path}.options`, item.options, errors, false, type === 'options' || type === 'multiOptions', false)
    validateObjectList(node, `${path}.tabs`, item.tabs, errors, true, type === 'tabs', requireInputShape)
    validateObjectList(node, `${path}.array`, item.array, errors, true, type === 'array', requireInputShape)
    // Datagrid columns are table fields. Bundled cards omit type and name on some of those columns.
    validateObjectList(node, `${path}.datagrid`, item.datagrid, errors, false, type === 'datagrid', false)
}

function validateAnchorList(node, field, errors, required, requireInputShape) {
    const list = node?.data?.[field]
    if (list == null) {
        if (required) errors.push(`Node ${node.id || field} ${field} must be an array.`)
        return
    }
    if (!Array.isArray(list)) {
        errors.push(`Node ${node.id || field} ${field} must be an array.`)
        return
    }
    list.forEach((item, index) => {
        const itemPath = `${field}[${index}]`
        if (!isPlainObject(item)) {
            errors.push(`Node ${node.id || field} ${itemPath} must be an object.`)
            return
        }
        validateDisplayFields(item, itemPath, errors)
        if (requireInputShape) validateInputShape(node, itemPath, item, errors)
        validateParamNestedLists(node, itemPath, item, errors, requireInputShape)
    })
}

function validateNodeRenderFields(node, index, kind, errors) {
    const label = node.id || index
    if (typeof node.type !== 'string' || !allowedNodeTypes(kind).has(node.type)) {
        errors.push(`Node ${label} needs a type this canvas uses.`)
    }
    if (node.parentNode != null && (typeof node.parentNode !== 'string' || !node.parentNode.trim())) {
        errors.push(`Node ${label} parentNode must be a node id.`)
    }
    if (node.extent != null && node.extent !== 'parent') {
        errors.push(`Node ${label} extent must be parent.`)
    }
    if (node.width != null && !finiteNumber(node.width)) {
        errors.push(`Node ${label} width must be a finite number.`)
    }
    if (node.height != null && !finiteNumber(node.height)) {
        errors.push(`Node ${label} height must be a finite number.`)
    }
    if (node.style != null && !isPlainObject(node.style)) {
        errors.push(`Node ${label} style must be an object.`)
    }
    if (!isPlainObject(node.data)) return

    if (typeof node.data.id !== 'string' || !node.data.id.trim()) {
        errors.push(`Node ${label} needs data.id.`)
    } else if (typeof node.id === 'string' && node.id.trim() && node.data.id !== node.id) {
        errors.push(`Node ${label} data.id must match the node id.`)
    }
    if (node.data.label != null && typeof node.data.label !== 'string') {
        errors.push(`Node ${label} data.label must be a string.`)
    }
    // NodeInputHandler, sticky notes and agentflow settings index data.inputs[name].
    if (!isPlainObject(node.data.inputs)) {
        errors.push(`Node ${label} needs a data.inputs object.`)
    }
    validateDisplayFields(node.data, `Node ${label} data`, errors)
    if (isPlainObject(node.data.inputs))
        validateInputs(node.data.inputs, node.data.inputParams, `Node ${label} data.inputs`, errors, kind === 'agentflow')
    if (node.data.outputs !== undefined && !isPlainObject(node.data.outputs)) {
        errors.push(`Node ${label} data.outputs must be an object.`)
    }
    if (node.data.baseClasses !== undefined && !Array.isArray(node.data.baseClasses)) {
        errors.push(`Node ${label} data.baseClasses must be an array.`)
    }
    if (node.data.credential != null && typeof node.data.credential !== 'string') {
        errors.push(`Node ${label} data.credential must be a string.`)
    }

    const sticky = isStickyNode(node)
    const requireLists = kind === 'agentflow' || sticky
    validateAnchorList(node, 'inputParams', errors, requireLists, true)
    validateAnchorList(node, 'inputAnchors', errors, requireLists && !sticky, !sticky)
    validateAnchorList(node, 'outputAnchors', errors, requireLists && !sticky, false)

    if (sticky) {
        if (typeof node.data.color === 'string' && node.data.color) {
            try {
                // Both sticky note renderers use MUI color arithmetic, which rejects CSS names.
                lighten(node.data.color, 0.2)
            } catch {
                errors.push(`Node ${label} needs a supported sticky note color, such as #FFE770.`)
            }
        }
        const first = Array.isArray(node.data.inputParams) ? node.data.inputParams[0] : null
        if (!isPlainObject(first) || typeof first.name !== 'string' || !first.name.trim()) {
            errors.push(`Node ${label} sticky note needs an inputParams entry.`)
        }
    }

    const needsOutputs =
        Array.isArray(node.data.outputAnchors) &&
        node.data.outputAnchors.some((anchor) => isPlainObject(anchor) && anchor.type === 'options')
    if (needsOutputs && !isPlainObject(node.data.outputs)) {
        errors.push(`Node ${label} needs a data.outputs object.`)
    }
}

// React Flow walks parents recursively to compute positions. Check each chain once without recursion.
function validateParents(nodesById, errors) {
    const depths = new Map()
    for (const id of nodesById.keys()) {
        if (depths.has(id)) continue
        const path = new Set()
        let current = id
        while (nodesById.has(current) && !depths.has(current)) {
            if (path.has(current)) {
                errors.push(`Node ${current} is in a parentNode cycle.`)
                return
            }
            path.add(current)
            const parent = nodesById.get(current).parentNode
            if (typeof parent === 'string' && parent.trim() && !nodesById.has(parent)) {
                errors.push(`Node ${current} parentNode ${parent} is not a node on this canvas.`)
            }
            current = parent
        }
        let depth = path.size + (depths.get(current) || 0)
        if (depth > EDIT_CANVAS_JSON_MAX_DEPTH) {
            errors.push(`Node ${id} exceeds ${EDIT_CANVAS_JSON_MAX_DEPTH} levels of parentNode nesting.`)
            return
        }
        for (const child of path) depths.set(child, depth--)
    }
}

export function pasteEventTargetsEditJsonDialog(event) {
    const target = event?.target
    if (!target || typeof target.closest !== 'function') return false
    return Boolean(target.closest('[data-testid="edit-canvas-json-dialog"], [data-testid="edit-canvas-json-leave"]'))
}

function allowedNodeTypes(kind) {
    return kind === 'agentflow' ? WORKFLOW_NODE_TYPES : CLASSIC_NODE_TYPES
}

export function parseAndValidateEditedCanvas(text, { kind } = {}) {
    if (typeof text !== 'string') return { ok: false, errors: ['Canvas JSON must be text.'], flow: null }
    if (utf8ByteLength(text) > EDIT_CANVAS_JSON_MAX_BYTES) {
        return { ok: false, errors: ['Canvas JSON must be at most 25 MB.'], flow: null }
    }
    if (!KNOWN_KINDS.has(kind)) {
        return { ok: false, errors: ['This canvas type cannot be edited as JSON.'], flow: null }
    }

    let parsed
    try {
        parsed = JSON.parse(text)
    } catch (error) {
        return { ok: false, errors: [`JSON syntax: ${error.message}`], flow: null }
    }

    if (!isPlainObject(parsed)) {
        return { ok: false, errors: ['Canvas JSON must be an object with nodes and edges.'], flow: null }
    }

    const errors = []
    walkValue(parsed, 1, errors)
    if (!Array.isArray(parsed.nodes)) errors.push('nodes must be an array.')
    if (!Array.isArray(parsed.edges)) errors.push('edges must be an array.')
    if (errors.length) return { ok: false, errors, flow: null }

    // Reject malformed ids before including them in any diagnostic string.
    if ([...parsed.nodes, ...parsed.edges].some((item) => isPlainObject(item) && item.id != null && typeof item.id !== 'string')) {
        return { ok: false, errors: ['Each node and edge needs a string id.'], flow: null }
    }
    const nodeIds = new Set()
    const nodesById = new Map()

    parsed.nodes.forEach((node, index) => {
        if (!isPlainObject(node)) {
            errors.push(`nodes[${index}] must be an object.`)
            return
        }
        if (typeof node.id !== 'string' || !node.id.trim()) {
            errors.push(`nodes[${index}] needs a string id.`)
        } else if (nodeIds.has(node.id)) {
            errors.push(`Duplicate node id ${node.id}.`)
        } else {
            nodeIds.add(node.id)
            nodesById.set(node.id, node)
        }
        if (!isPlainObject(node.data)) {
            errors.push(`Node ${node.id || index} needs a data object.`)
        } else if (!isStickyNode(node) && (typeof node.data.name !== 'string' || !node.data.name.trim())) {
            errors.push(`Node ${node.id || index} needs data.name.`)
        }
        validateNodeRenderFields(node, index, kind, errors)
        if (!isPlainObject(node.position) || !finiteNumber(node.position.x) || !finiteNumber(node.position.y)) {
            errors.push(`Node ${node.id || index} needs a finite position.`)
        }
        if (node.positionAbsolute != null) {
            if (!isPlainObject(node.positionAbsolute) || !finiteNumber(node.positionAbsolute.x) || !finiteNumber(node.positionAbsolute.y)) {
                errors.push(`Node ${node.id || index} needs a finite positionAbsolute.`)
            }
        }
    })

    validateParents(nodesById, errors)

    const edgeIds = new Set()
    parsed.edges.forEach((edge, index) => {
        if (!isPlainObject(edge)) {
            errors.push(`edges[${index}] must be an object.`)
            return
        }
        if ([edge.source, edge.target, edge.sourceHandle, edge.targetHandle].some((value) => value != null && typeof value === 'object')) {
            errors.push(`Edge ${index} needs string endpoints and handles.`)
            return
        }
        if (typeof edge.id !== 'string' || !edge.id.trim()) {
            errors.push(`edges[${index}] needs a string id.`)
        } else if (edgeIds.has(edge.id)) {
            errors.push(`Duplicate edge id ${edge.id}.`)
        } else {
            edgeIds.add(edge.id)
        }
        if (typeof edge.source !== 'string' || !edge.source.trim()) {
            errors.push(`edges[${index}] needs a source node id.`)
        } else if (!nodeIds.has(edge.source)) {
            errors.push(`Edge ${edge.id || index} source ${edge.source} is not a node on this canvas.`)
        }
        if (typeof edge.target !== 'string' || !edge.target.trim()) {
            errors.push(`edges[${index}] needs a target node id.`)
        } else if (!nodeIds.has(edge.target)) {
            errors.push(`Edge ${edge.id || index} target ${edge.target} is not a node on this canvas.`)
        }
        if (edge.sourceHandle != null && typeof edge.sourceHandle !== 'string') {
            errors.push(`Edge ${edge.id || index} sourceHandle must be a string.`)
        }
        if (edge.targetHandle != null && typeof edge.targetHandle !== 'string') {
            errors.push(`Edge ${edge.id || index} targetHandle must be a string.`)
        }
        if (edge.type != null && typeof edge.type !== 'string') {
            errors.push(`Edge ${edge.id || index} type must be a string.`)
        }
        if (edge.data !== undefined && !isPlainObject(edge.data)) {
            errors.push(`Edge ${edge.id || index} data must be an object.`)
        }
        if (edge.style !== undefined && !isPlainObject(edge.style)) {
            errors.push(`Edge ${edge.id || index} style must be an object.`)
        }
        if (isPlainObject(edge.data)) validateDisplayFields(edge.data, `Edge ${edge.id || index} data`, errors)
        const sourceNode = nodesById.get(edge.source)
        const targetNode = nodesById.get(edge.target)
        if (typeof edge.sourceHandle === 'string' && edge.sourceHandle && sourceNode) {
            const handles = collectSourceHandleIds(sourceNode, kind)
            // Only omitted lists are hydrated. Explicit empty lists stay empty.
            const compact =
                kind !== 'agentflow' &&
                sourceNode.type === 'customNode' &&
                sourceNode.data?.outputAnchors === undefined &&
                edge.sourceHandle.startsWith(edge.source + '-output-')
            if (!compact && !handles.has(edge.sourceHandle)) {
                errors.push(`Edge ${edge.id || index} source handle ${edge.sourceHandle} is not on node ${edge.source}.`)
            }
        }
        if (typeof edge.targetHandle === 'string' && edge.targetHandle && targetNode) {
            const handles = collectTargetHandleIds(targetNode, kind)
            const compact =
                kind !== 'agentflow' &&
                targetNode.type === 'customNode' &&
                targetNode.data?.inputAnchors === undefined &&
                targetNode.data?.inputParams === undefined &&
                edge.targetHandle.startsWith(edge.target + '-input-')
            if (!compact && !handles.has(edge.targetHandle)) {
                errors.push(`Edge ${edge.id || index} target handle ${edge.targetHandle} is not on node ${edge.target}.`)
            }
        }
    })

    if (parsed.viewport != null) {
        const viewport = parsed.viewport
        if (!isPlainObject(viewport) || !finiteNumber(viewport.x) || !finiteNumber(viewport.y) || !finiteNumber(viewport.zoom)) {
            errors.push('viewport needs finite x, y and zoom.')
        }
    }

    if (errors.length) return { ok: false, errors, flow: null }
    return { ok: true, errors: [], flow: parsed }
}

export function editedCanvasTextChanged(originalText, nextText) {
    return String(originalText ?? '') !== String(nextText ?? '')
}

export function canvasDocumentsEqual(left, right) {
    try {
        const a = typeof left === 'string' ? JSON.parse(left) : left
        const b = typeof right === 'string' ? JSON.parse(right) : right
        return JSON.stringify(a) === JSON.stringify(b)
    } catch {
        return false
    }
}
