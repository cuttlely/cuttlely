import { isSecretValue, isSecretKey, redactSecrets } from '@cuttlely/versioning'
import { packForNode } from '../../utils/nodePacks'
import { isDeepStrictEqual } from 'node:util'
import type { ChatFlow } from '../accessKeys/resources'
import { AppError } from '../accessKeys/errors'
import { classicCard } from '../builder/classic'
import { assertHarnessReferencesWellFormed, HARNESS_NAME, referencedHarnessNames } from '../harnesses/apiAccess'
import { draftNodeRegistry } from './index'
import { checkHarnessRoster } from './projectHarness'

type Row = Record<string, any>
type Canvas = { nodes: Row[]; edges: Row[]; viewport?: Row }
const object = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v)
const invalid = (): never => {
    throw new AppError(400, 'Provide a complete Studio canvas with installed nodes, matching handles, inputs and an ending node.')
}
const denied = (): never => {
    throw new AppError(403, 'Choose approved models, tools, connections and permissions for this project.')
}
const forbidden = new Set(['__proto__', 'constructor', 'prototype'])
const nonempty = (v: unknown) => v !== undefined && v !== null && v !== '' && (!Array.isArray(v) || v.length > 0)
const coordinate = (v: any) => Number.isFinite(v?.x) && Number.isFinite(v?.y)
const maxBytes = 8 * 1024 * 1024

export function parseProjectCanvas(value: unknown): Canvas {
    if (!object(value) || !Array.isArray(value.nodes) || !Array.isArray(value.edges)) return invalid()
    const visit = (v: unknown, depth: number) => {
        if (depth > 40) invalid()
        if (typeof v === 'string' && (isSecretValue(v) || /(?:^|[^a-z0-9])ctu_/i.test(v) || redactSecrets(v).count > 0)) denied()
        if (Array.isArray(v)) v.forEach((item) => visit(item, depth + 1))
        else if (object(v))
            for (const [key, child] of Object.entries(v)) {
                if (forbidden.has(key)) invalid()
                if (isSecretKey(key)) denied()
                visit(child, depth + 1)
            }
    }
    visit(value, 0)
    if (Buffer.byteLength(JSON.stringify(value)) > maxBytes) invalid()
    return value as Canvas
}

function stored(source: string) {
    try {
        return parseProjectCanvas(JSON.parse(source))
    } catch {
        return invalid()
    }
}

// These fields carry authored text, not executable code, resource addresses, model choices,
// credentials, trust policy, permissions or session IDs. Preserve all other runtime settings.
const editable = new Map<string, string[]>([
    ['harnessChief', ['instructions', 'defaultSpecialist']],
    ['harnessSpecialist', ['specialistName', 'instructions', 'routingSummary', 'playbooks']],
    ['chatPromptTemplate', ['systemMessagePrompt', 'humanMessagePrompt']],
    ['promptTemplate', ['template']],
    ['conversationChain', ['systemMessagePrompt']],
    ['stickyNote', ['note']]
])
const composable = new Set([
    'promptTemplate',
    'chatPromptTemplate',
    'conversationChain',
    'llmChain',
    'bufferMemory',
    'stickyNote',
    'harnessSpecialist',
    'harnessChief'
])

function composition(data: Row, card: Row) {
    const rewritable = composable.has(data.name) || ['Agents', 'Chains'].includes(data.category)
    const plugs = new Set(rewritable ? card.inputAnchors.map((a: Row) => a.name) : [])
    const mutable = editable.get(data.name) ?? []
    const protectedInputs = (inputs: Row) =>
        Object.fromEntries(
            Object.entries(inputs).filter(([key]) => key !== 'FLOWISE_CREDENTIAL_ID' && !plugs.has(key) && !mutable.includes(key))
        )
    return { rewritable, mutable, protectedInputs }
}

// Same match as the former data-URI base64 branch (data: then non-commas then ;base64,),
// with a single forward scan so each index advances at most once (O(N)). Case-insensitive
// ASCII compare; a comma ends the current candidate without matching.
function hasDataUriBase64(text: string): boolean {
    const n = text.length
    for (let i = 0; i < n; ) {
        if (
            i + 5 <= n &&
            (text.charCodeAt(i) | 32) === 100 &&
            (text.charCodeAt(i + 1) | 32) === 97 &&
            (text.charCodeAt(i + 2) | 32) === 116 &&
            (text.charCodeAt(i + 3) | 32) === 97 &&
            text.charCodeAt(i + 4) === 58
        ) {
            i += 5
            while (i < n) {
                if (text.charCodeAt(i) === 44) break
                if (
                    i + 8 <= n &&
                    text.charCodeAt(i) === 59 &&
                    (text.charCodeAt(i + 1) | 32) === 98 &&
                    (text.charCodeAt(i + 2) | 32) === 97 &&
                    (text.charCodeAt(i + 3) | 32) === 115 &&
                    (text.charCodeAt(i + 4) | 32) === 101 &&
                    (text.charCodeAt(i + 5) | 32) === 54 &&
                    (text.charCodeAt(i + 6) | 32) === 52 &&
                    text.charCodeAt(i + 7) === 44
                )
                    return true
                i++
            }
            continue
        }
        i++
    }
    return false
}

function authority(data: Row, card: Row, live: Row[], initial: boolean) {
    const { rewritable, mutable, protectedInputs } = composition(data, card)

    for (const key of mutable) {
        const value = data.inputs[key]
        if (!nonempty(value)) continue
        if (key !== 'playbooks' && typeof value !== 'string') invalid()
        const text = JSON.stringify(value)
        if (/\{\{|\$vars\b|file-storage::/i.test(text) || hasDataUriBase64(text)) denied()
    }
    // Permit rewiring at composition points. A resource node's own upstream connections
    // are part of its grant, so credentials cannot be paired with a different upstream.
    const approved = live
        .filter(
            (n) =>
                n?.data?.name === data.name &&
                (data.approvedProfile === undefined || (initial ? n.id : n.data.approvedProfile) === data.approvedProfile)
        )
        .map((n) => n.data)
    if (data.approvedProfile === undefined && composable.has(data.name)) approved.push(card)
    const proposed = protectedInputs(data.inputs)
    const donor = approved.some((previous) => {
        if (
            !object(previous.inputs) ||
            !isDeepStrictEqual(
                previous.credential || previous.inputs.FLOWISE_CREDENTIAL_ID || '',
                data.credential || data.inputs.FLOWISE_CREDENTIAL_ID || ''
            ) ||
            (!rewritable && !isDeepStrictEqual(previous.outputs ?? {}, data.outputs ?? {})) ||
            !isDeepStrictEqual(protectedInputs(previous.inputs), proposed)
        )
            return false
        if (
            !initial &&
            data.name === 'harnessSpecialist' &&
            previous.inputs.specialistName !== data.inputs.specialistName &&
            !isDeepStrictEqual(protectedInputs(card.inputs), proposed)
        )
            return false
        return true
    })
    if (!donor) denied()
}

function pinIdentity(pin: Row) {
    if (!object(pin)) return invalid()
    return [pin.id, pin.name, pin.type, Boolean(pin.list), Boolean(pin.acceptVariable)]
}
function declared(node: Row, live: Row[], kind: string, initial: boolean) {
    const d = node?.data
    const registry = draftNodeRegistry()
    if (
        !object(d) ||
        typeof node.id !== 'string' ||
        !/^[A-Za-z][A-Za-z0-9_-]{0,127}$/.test(node.id) ||
        forbidden.has(node.id) ||
        d.id !== node.id ||
        !coordinate(node.position) ||
        typeof d.name !== 'string' ||
        !Object.prototype.hasOwnProperty.call(registry, d.name) ||
        !object(d.inputs) ||
        !Array.isArray(d.inputParams) ||
        !Array.isArray(d.inputAnchors) ||
        !Array.isArray(d.outputAnchors) ||
        (d.outputs !== undefined && !object(d.outputs)) ||
        !['customNode', 'stickyNote'].includes(node.type)
    )
        invalid()
    const definition = registry[d.name]
    if (
        !definition ||
        definition.category !== d.category ||
        d.type !== definition.type ||
        d.version !== definition.version ||
        d.category === 'Agent Flows' ||
        (kind !== 'HARNESS' && d.category === 'Harness' && d.name !== 'harness')
    )
        invalid()
    if (
        d.name === 'harness' &&
        (kind !== 'CHATFLOW' || typeof d.inputs.harnessName !== 'string' || !HARNESS_NAME.test(d.inputs.harnessName))
    )
        denied()
    if (['instance', 'filePath', 'loadMethods', 'methods', 'credentialData'].some((key) => key in d)) denied()
    const card = classicCard(definition, node.id)
    if (d.nodePack && d.nodePack !== packForNode(d.name, definition.label)) denied()
    const flatten = (pins: Row[]) => pins.flatMap((pin) => (pin?.type === 'options' ? pin.options : [pin])).map(pinIdentity)
    if (
        !isDeepStrictEqual(d.inputAnchors.map(pinIdentity), card.inputAnchors.map(pinIdentity)) ||
        !isDeepStrictEqual(d.inputParams.map(pinIdentity), card.inputParams.map(pinIdentity)) ||
        !isDeepStrictEqual(flatten(d.outputAnchors), flatten(card.outputAnchors))
    )
        invalid()
    if (
        initial &&
        Object.keys(d).some((key) => !Object.prototype.hasOwnProperty.call(card, key) && key !== 'nodePack' && key !== 'approvedProfile')
    )
        denied()
    authority(d, card, live, initial)
    // Use installed metadata for all executable pins. Forged display metadata cannot declare a new plug or type.
    const inputs: Row[] = [...card.inputAnchors, ...card.inputParams.filter((p) => p.acceptVariable)]
    const outputs: Row[] = []
    for (const pin of card.outputAnchors) {
        if (pin.type !== 'options') outputs.push(pin)
        else {
            const selected = pin.options.find((option: Row) => option.name === d.outputs?.[pin.name])
            if (!selected) invalid()
            outputs.push(selected)
        }
    }
    if (Object.keys(d.outputs ?? {}).some((name) => !card.outputAnchors.some((pin) => pin.type === 'options' && pin.name === name)))
        invalid()
    return { data: d, inputs, outputs, incoming: new Map<string, Set<string>>(), outgoing: [] as string[] }
}

function checkWires(canvas: Canvas, live: Canvas, kind: string, initial: boolean) {
    const graph = new Map<string, ReturnType<typeof declared>>()
    const ids = new Set<string>()
    for (const node of canvas.nodes) {
        const card = declared(node, live.nodes, kind, initial)
        if (graph.has(node.id)) invalid()
        graph.set(node.id, card)
    }
    for (const e of canvas.edges) {
        const src = graph.get(e?.source)
        const dst = graph.get(e?.target)
        if (!src || !dst || src === dst || typeof e.id !== 'string' || !e.id || ids.has(e.id)) return invalid()
        ids.add(e.id)
        const output = src.outputs.find((a) => a.id === e.sourceHandle)
        const input = dst.inputs.find((a) => a.id === e.targetHandle)
        if (!output || !input) return invalid()
        const accept = input.type.split('|').map((t: string) => t.trim())
        const text =
            src.data.name === 'customRetriever' &&
            output.name === 'text' &&
            dst.data.name === 'harnessSpecialist' &&
            input.name === 'attached'
        if (!text && !output.type.split('|').some((t: string) => accept.includes(t.trim()))) invalid()
        const prior = dst.incoming.get(input.name) ?? new Set<string>()
        if (prior.has(e.source) || (prior.size && !input.list)) invalid()
        prior.add(e.source)
        dst.incoming.set(input.name, prior)
        src.outgoing.push(e.target)
    }
    let answer = false
    const degrees = new Map<string, number>()
    for (const [id, { data, inputs, incoming, outgoing }] of graph) {
        degrees.set(
            id,
            [...incoming.values()].reduce((n, s) => n + s.size, 0)
        )
        if (
            !outgoing.length &&
            (graph.size === 1 || incoming.size) &&
            (kind === 'HARNESS'
                ? data.name === 'harnessChief'
                : (data.name === 'harness' && graph.size === 1) ||
                  data.outputs?.output === 'EndingNode' ||
                  ['Chains', 'Agents', 'Engine', 'Multi Agents', 'Sequential Agents'].includes(data.category))
        )
            answer = true
        for (const pin of inputs) {
            const current = data.inputs[pin.name]
            const sources = incoming.get(pin.name) ?? new Set<string>()
            if (!sources.size && !nonempty(current)) {
                if (!pin.optional && !pin.acceptVariable) invalid()
                continue
            }
            const refs = new Set([...sources].map((source) => '{{' + source + '.data.instance}}'))
            const values = pin.acceptVariable
                ? [...new Set(JSON.stringify(current ?? '').match(/\{\{[^{}]+\.data\.instance\}\}/g) ?? [])]
                : pin.list
                ? current
                : [current]
            if (!Array.isArray(values) || values.length !== refs.size || !isDeepStrictEqual(new Set(values), refs)) invalid()
        }
    }
    // Recursive roster expansion must never follow a cyclic binding.
    const ready = [...degrees.keys()].filter((id) => !degrees.get(id))
    for (const id of ready)
        for (const target of graph.get(id)!.outgoing) {
            degrees.set(target, degrees.get(target)! - 1)
            if (!degrees.get(target)) ready.push(target)
        }
    if (!answer || ready.length !== graph.size) invalid()
}

// The policy contains disconnected Studio examples, not a runnable graph. A model or
// tool is an immutable leaf. Never let a caller spoof a protected upstream by ID.
export function operatorCards(kind: string, nodes: Row[]) {
    const approved = parseProjectCanvas({ nodes, edges: [] })
    const cards = new Map<string, Row>()
    if (!approved.nodes.length) denied()
    for (const node of approved.nodes) {
        if (cards.has(node?.id) || node?.data?.approvedProfile !== undefined) denied()
        const { data } = declared(node, [node], kind, true)
        const card = classicCard(draftNodeRegistry()[data.name], node.id)
        const { protectedInputs } = composition(data, card)
        if (
            Object.keys(data.inputs).some(
                (key) => key !== 'FLOWISE_CREDENTIAL_ID' && !Object.prototype.hasOwnProperty.call(card.inputs, key)
            )
        )
            denied()
        if (/\{\{|\$vars\b/i.test(JSON.stringify(protectedInputs(data.inputs)))) denied()
        cards.set(node.id, card)
    }
    return cards
}

// Only installed defaults and the approved public model name are offered to the
// author. Never project operator prompts, endpoints, query settings or SQL.
export function publicProfile(node: Row, card: Row) {
    const data = { ...card, approvedProfile: node.id, inputs: { ...card.inputs }, outputs: node.data.outputs ?? card.outputs }
    if (card.category === 'Chat Models' && node.data.inputs.modelName) data.inputs.modelName = node.data.inputs.modelName
    return data
}

// Persist only the profile handle alongside the bound native settings. A repeat
// plan after first publication can then use the same portable file. At that point
// only Live donors count, and divergent bindings for the same handle fail closed.
export function applyProfile(data: Row, baseline: Row[], initial: boolean, bound: boolean) {
    const id = data.approvedProfile
    const registry = draftNodeRegistry()
    if (typeof id !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,127}$/.test(id) || !Object.prototype.hasOwnProperty.call(registry, data.name))
        denied()
    const candidates = baseline.filter((item) => (initial ? item.id : item.approvedProfile) === id)
    if (!candidates.length) denied()
    const card = classicCard(registry[data.name], id)
    const { protectedInputs } = composition(card, card)
    const donor = candidates[0]
    const settings = protectedInputs(donor.inputs)
    const credential = (item: Row) => item.credential || item.inputs.FLOWISE_CREDENTIAL_ID || ''
    if (
        candidates.some(
            (item) =>
                item.name !== card.name ||
                credential(item) !== credential(data) ||
                !isDeepStrictEqual(item.outputs ?? {}, data.outputs ?? {}) ||
                !isDeepStrictEqual(protectedInputs(item.inputs), settings)
        )
    )
        denied()
    const expected = bound ? donor : publicProfile({ id, data: donor }, card)
    const proposed = protectedInputs(data.inputs)
    if (!isDeepStrictEqual(proposed, protectedInputs(expected.inputs))) denied()
    if (!bound) {
        for (const key of Object.keys(proposed)) delete data.inputs[key]
        Object.assign(data.inputs, settings)
    }
}

export async function validateProjectCanvas(flow: ChatFlow, source: string, approvedNodes?: Row[]) {
    const canvas = stored(source)
    const initial = flow.cliUnpublished === true
    if (initial !== (approvedNodes !== undefined)) denied()
    if (approvedNodes) operatorCards(flow.type!, approvedNodes)
    const live = approvedNodes ? { nodes: approvedNodes, edges: [] } : stored(flow.flowData)
    if (
        Object.keys(canvas).some((k) => !['nodes', 'edges', 'viewport'].includes(k)) ||
        (canvas.viewport !== undefined &&
            (!coordinate(canvas.viewport) || !Number.isFinite(canvas.viewport.zoom) || canvas.viewport.zoom <= 0))
    )
        invalid()
    assertHarnessReferencesWellFormed(source)
    const allowed = new Set(referencedHarnessNames(approvedNodes ? JSON.stringify(live) : flow.flowData))
    if (referencedHarnessNames(source).some((name) => !allowed.has(name))) denied()
    checkWires(canvas, live, flow.type!, initial)
    if (flow.type === 'HARNESS') await checkHarnessRoster({ ...flow, flowData: source })
}
