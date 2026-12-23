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

function collectListedHandleIds(node, lists) {
    const ids = new Set()
    const data = node?.data
    if (!isPlainObject(data)) return ids
    for (const list of lists) {
        if (!Array.isArray(list)) continue
        for (const item of list) {
            if (item?.id) ids.add(item.id)
            if (Array.isArray(item?.options)) {
                for (const option of item.options) {
                    if (option?.id) ids.add(option.id)
                }
            }
        }
    }
    return ids
}

function collectHandleIds(node) {
    const data = node?.data
    if (!isPlainObject(data)) return new Set()
    return collectListedHandleIds(node, [data.inputParams, data.inputAnchors, data.outputAnchors])
}

function collectSourceHandleIds(node, kind) {
    if (kind !== 'agentflow') return collectHandleIds(node)
    const data = node?.data
    if (!isPlainObject(data)) return new Set()
    return collectListedHandleIds(node, [data.outputAnchors])
}

function collectTargetHandleIds(node, kind) {
    if (kind !== 'agentflow') return collectHandleIds(node)
    const ids = new Set()
    if (typeof node?.id === 'string' && node.id.trim()) ids.add(node.id)
    if (typeof node?.data?.id === 'string' && node.data.id.trim()) ids.add(node.data.id)
    return ids
}

function validateObjectList(node, path, value, errors, recurse, required) {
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
        if (recurse) validateParamNestedLists(node, itemPath, item, errors)
    })
}

function validateParamNestedLists(node, path, item, errors) {
    // NodeOutputHandler reads option.hidden. Dropdown and pickers read option.name or option.label.
    const type = item?.type
    validateObjectList(node, `${path}.options`, item.options, errors, false, type === 'options' || type === 'multiOptions')
    validateObjectList(node, `${path}.tabs`, item.tabs, errors, true, type === 'tabs')
    validateObjectList(node, `${path}.array`, item.array, errors, true, type === 'array')
    validateObjectList(node, `${path}.datagrid`, item.datagrid, errors, false, type === 'datagrid')
}

function validateAnchorList(node, field, errors) {
    const list = node?.data?.[field]
    if (list == null) return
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
        validateParamNestedLists(node, itemPath, item, errors)
    })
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

    const nodeIds = new Set()
    const nodesById = new Map()
    const nodeTypes = allowedNodeTypes(kind)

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
        } else {
            validateAnchorList(node, 'inputParams', errors)
            validateAnchorList(node, 'inputAnchors', errors)
            validateAnchorList(node, 'outputAnchors', errors)
        }
        if (!isPlainObject(node.position) || !finiteNumber(node.position.x) || !finiteNumber(node.position.y)) {
            errors.push(`Node ${node.id || index} needs a finite position.`)
        }
        if (node.positionAbsolute != null) {
            if (!isPlainObject(node.positionAbsolute) || !finiteNumber(node.positionAbsolute.x) || !finiteNumber(node.positionAbsolute.y)) {
                errors.push(`Node ${node.id || index} needs a finite positionAbsolute.`)
            }
        }
        if (node.type != null && (typeof node.type !== 'string' || !nodeTypes.has(node.type))) {
            errors.push(`Node ${node.id || index} has type ${node.type}, which this canvas does not use.`)
        }
    })

    const edgeIds = new Set()
    parsed.edges.forEach((edge, index) => {
        if (!isPlainObject(edge)) {
            errors.push(`edges[${index}] must be an object.`)
            return
        }
        if (typeof edge.id === 'string' && edge.id.trim()) {
            if (edgeIds.has(edge.id)) errors.push(`Duplicate edge id ${edge.id}.`)
            else edgeIds.add(edge.id)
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
        const sourceNode = nodesById.get(edge.source)
        const targetNode = nodesById.get(edge.target)
        if (edge.sourceHandle && sourceNode) {
            const handles = collectSourceHandleIds(sourceNode, kind)
            if (handles.size && !handles.has(edge.sourceHandle)) {
                errors.push(`Edge ${edge.id || index} source handle ${edge.sourceHandle} is not on node ${edge.source}.`)
            }
        }
        if (edge.targetHandle && targetNode) {
            const handles = collectTargetHandleIds(targetNode, kind)
            if (kind === 'agentflow') {
                if (!handles.has(edge.targetHandle)) {
                    errors.push(`Edge ${edge.id || index} target handle ${edge.targetHandle} is not on node ${edge.target}.`)
                }
            } else if (handles.size && !handles.has(edge.targetHandle)) {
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
