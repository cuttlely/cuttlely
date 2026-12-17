import { readFileSync } from 'node:fs'
import { connection as wire, schema as classicSchema, validateClassic } from './chatflow.js'
import { components } from './components.js'

// Captured with Studio's harnessCanvas builder, including the saved handles and UI controls.
export const template = JSON.parse(readFileSync(new URL('../templates/harness.json', import.meta.url), 'utf8'))
const prime = 'harnessChief'
const specialist = 'harnessSpecialist'
const roleCount = (name) => ({
    type: 'array',
    contains: {
        type: 'object',
        required: ['data'],
        properties: { data: { type: 'object', required: ['name'], properties: { name: { const: name } } } }
    },
    minContains: 1,
    ...(name === prime ? { maxContains: 1 } : {})
})
export const schema = {
    ...classicSchema,
    title: 'Studio Harness canvas',
    description:
        'Wire one chat model and at least one specialist to Harness Prime. Specialists inherit the primary model unless overridden.',
    properties: {
        ...classicSchema.properties,
        nodes: { ...classicSchema.properties.nodes, allOf: [roleCount(prime), roleCount(specialist)] }
    }
}

// Examples stand on their own before there is a team to connect them to.
export const catalog = components('HARNESS').filter(({ name }) =>
    [prime, specialist, 'calculator', 'currentDateTime', 'chatOllama'].includes(name)
)
for (const { name, example } of catalog) {
    const inputs = example.data.inputs
    if (name === prime) inputs.instructions = 'Choose specialists by their routing summaries. Combine their findings and explain any gaps.'
    if (name === specialist)
        Object.assign(inputs, {
            specialistName: 'reviewer',
            instructions: 'Check the supplied work for inconsistencies and flag unsupported claims.',
            routingSummary: 'Review a draft or calculation for accuracy.'
        })
    if (name === 'chatOllama') Object.assign(inputs, { modelName: 'llama3.1', temperature: 0 })
}

const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = (value) => typeof value === 'string' && value.trim().length > 0
const optional = (value) => value == null || value === ''
const limited = (value, limit) => optional(value) || (typeof value === 'string' && value.trim().length <= limit)
const number = (value) => (typeof value === 'number' || text(value) ? Number(value) : NaN)
const boolean = (value) => [true, false, 'true', 'false'].includes(value)
const role = (data) => data?.name === prime || data?.name === specialist
const model = (data) => data?.category === 'Chat Models'

function compatible(source, target, input) {
    if (source?.name === prime) return false
    if (source?.name === specialist) return target?.name === prime && input === 'specialists'
    if (!role(target)) return true
    if (model(source)) return input === 'chatModel' || input === 'fallbackModel'
    return target.name === specialist && input === 'attached'
}

// Native bindingFromNode follows incoming edges. Sharing a tool is valid, a loop is not.
function cyclic(edges) {
    const degree = new Map()
    const next = new Map()
    for (const edge of edges) {
        if (!edge?.source || !edge.target) continue
        if (!next.has(edge.source)) next.set(edge.source, [])
        next.get(edge.source).push(edge.target)
        if (!degree.has(edge.source)) degree.set(edge.source, 0)
        degree.set(edge.target, (degree.get(edge.target) || 0) + 1)
    }
    const ready = [...degree.keys()].filter((id) => !degree.get(id))
    for (const id of ready) {
        for (const child of next.get(id) || []) {
            degree.set(child, degree.get(child) - 1)
            if (!degree.get(child)) ready.push(child)
        }
    }
    return ready.length !== degree.size
}

export function connection(value, fromId, toId, inputName) {
    if (!Array.isArray(value?.nodes) || !Array.isArray(value?.edges)) throw Error('Choose a Studio canvas.')
    const source = value.nodes.find((n) => n?.id === fromId)?.data
    const target = value.nodes.find((n) => n?.id === toId)?.data
    const input = inputName ?? (source?.name === specialist ? 'specialists' : !model(source) ? 'attached' : undefined)
    if (!compatible(source, target, input))
        throw Error('Choose a compatible Harness role and input. Specify chatModel or fallbackModel for a model.')
    if (cyclic([...value.edges, { source: fromId, target: toId }])) throw Error('Harness connections cannot form a loop.')
    return wire(value, fromId, toId, inputName)
}

function arrayField(value, max, test, key) {
    if (optional(value)) return true
    if (typeof value === 'string') {
        try {
            value = JSON.parse(value)
        } catch {
            return false
        }
    }
    return (
        Array.isArray(value) &&
        value.length <= max &&
        value.every(test) &&
        (!key || new Set(value.map((item) => item[key])).size === value.length)
    )
}

function fieldPath(value, wildcard = false) {
    if (!text(value) || value.length > (wildcard ? 300 : 512)) return false
    const keys = value.split('.')
    return (
        (wildcard || keys.length <= 16) &&
        keys.every(
            (part) =>
                (wildcard && part === '*') ||
                (/^(?:[A-Za-z_][A-Za-z0-9_]*|[0-9]+)$/.test(part) && !['__proto__', 'prototype', 'constructor'].includes(part))
        )
    )
}

function trustedContract(entry) {
    if (
        !object(entry) ||
        !text(entry.pin) ||
        !/^pq_[a-z0-9_]{1,77}$/.test(entry.pin) ||
        !text(entry.hash) ||
        !/^[a-f0-9]{64}$/.test(entry.hash)
    )
        return false
    if (entry.mode === 'markdown')
        return (
            Array.isArray(entry.fields) &&
            entry.fields.length > 0 &&
            entry.fields.length <= 32 &&
            entry.fields.every((field) => fieldPath(field?.path, true))
        )
    if (entry.mode === 'table-payload-csv')
        return entry.maxRows == null || (Number.isInteger(entry.maxRows) && entry.maxRows > 0 && entry.maxRows <= 10000)
    return entry.mode === 'monthly-utilization-png'
}

function pinRule(rule) {
    return (
        object(rule) &&
        text(rule.id) &&
        /^[a-z0-9-]{1,40}$/.test(rule.id) &&
        text(rule.pin) &&
        /^pq_[a-z0-9_]{1,61}$/.test(rule.pin) &&
        Array.isArray(rule.when) &&
        rule.when.length > 0 &&
        rule.when.length <= 8 &&
        rule.when.every((pattern) => text(pattern) && pattern.length <= 200) &&
        object(rule.answer) &&
        (rule.params === undefined || object(rule.params))
    )
}

// Check for truncation and invalid settings before the native runtime loads a roster.
// Tool permissions, actual query hashes and model availability need the connected server.
function specialistSettings(inputs, issue) {
    if (!limited(inputs.routingSummary, 300)) issue('routingSummary', 'Limit the routing summary to 300 characters.')
    if (
        !arrayField(
            inputs.playbooks,
            40,
            (item) => text(item?.content) && limited(item.content, 60000) && limited(item.name, 64) && limited(item.description, 300)
        )
    )
        issue(
            'playbooks',
            'Supply a JSON array of up to 40 playbooks with nonempty content (60,000 characters), name (64) and description (300).'
        )
    if (!arrayField(inputs.trustedOutputs, 32, trustedContract, 'pin'))
        issue('trustedOutputs', 'Use up to 32 unique tested pins with their SHA-256 hash, output mode and Markdown fields when applicable.')
    if (
        !optional(inputs.trustedOutputPolicy) &&
        !['strict', 'verified-passthrough', 'verified-query-passthrough'].includes(inputs.trustedOutputPolicy)
    )
        issue('trustedOutputPolicy', 'Choose a supported trusted output policy.')
    if (!arrayField(inputs.trustedInterpretationPaths, 32, (path) => fieldPath(path)))
        issue('trustedInterpretationPaths', 'Use up to 32 dotted evidence paths with at most 16 field names or array indices each.')
    if (!arrayField(inputs.pinFirstRules, 8, pinRule, 'id'))
        issue('pinFirstRules', 'Use up to eight rules with unique IDs, pins, match patterns and answer definitions.')
    for (const [key, min, max] of [
        ['evidenceBytes', 4096, 262144],
        ['capacityWaitSeconds', 0, 60]
    ]) {
        const n =
            key === 'evidenceBytes' && typeof inputs[key] === 'string' && !/^\d+$/.test(inputs[key].trim()) ? NaN : number(inputs[key])
        if (!optional(inputs[key]) && (!Number.isInteger(n) || n < min || n > max))
            issue(key, 'Use an integer between ' + min + ' and ' + max + '.')
    }
    for (const key of [
        'enableShell',
        'enableBrowser',
        'enableCodeExecution',
        'enableFileAccess',
        'trustedInterpretation',
        'answerDirect',
        'pinFirst'
    ]) {
        if (!optional(inputs[key]) && !boolean(inputs[key])) issue(key, 'Choose true or false.')
    }
}

function modelSettings(data, issue) {
    const inputs = data.inputs
    if (data.name === 'chatOllama' && !text(inputs.modelName)) issue('modelName', 'Set the installed Ollama model name.')
    for (const pin of Array.isArray(data.inputParams) ? data.inputParams : []) {
        if (!text(pin?.name) || pin.acceptVariable || optional(inputs[pin.name])) continue
        const value = inputs[pin.name]
        if (pin.type === 'number' && !Number.isFinite(number(value))) issue(pin.name, 'Use a numeric model setting.')
        if (pin.type === 'boolean' && !boolean(value)) issue(pin.name, 'Choose true or false.')
        if (pin.type === 'options' && Array.isArray(pin.options) && pin.options.length && !pin.options.some((item) => item?.name === value))
            issue(pin.name, 'Select an option supported by this model card.')
    }
}

function analystText(value) {
    return typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : ''
}

export function validate(value) {
    const issues = validateClassic(value)
    if (!Array.isArray(value?.nodes) || !Array.isArray(value?.edges)) return issues
    const report = (path, message, hint) => issues.push({ path, message, ...hint })
    const chiefs = value.nodes.filter((node) => node?.data?.name === prime)
    if (chiefs.length !== 1) report('nodes', 'Add exactly one Harness Prime.')
    if (!value.nodes.some((node) => node?.data?.name === specialist)) report('nodes', 'Add at least one specialist.')
    const cards = new Map(value.nodes.map((node) => [node?.id, node?.data]))
    const outgoing = new Set()
    const primaries = new Set()
    const rules = new Map()
    value.edges.forEach((edge, i) => {
        const source = cards.get(edge?.source)
        const target = cards.get(edge?.target)
        if (!source || !target || !edge || !Array.isArray(target.inputAnchors)) return
        const port = target.inputAnchors.find((pin) => pin?.id === edge.targetHandle)?.name
        if (!compatible(source, target, port))
            report('edges[' + i + '].targetHandle', 'Connect specialists to Prime, tools to specialists, and chat models to model inputs.')
        outgoing.add(edge.source)
        if (model(source) && port === 'chatModel') primaries.add(edge.target)
        if (source.name === 'postgreSQLMCP' && target.name === specialist) {
            const rule = analystText(source.inputs?.analystRules)
                .replace(/<\/?analyst_rules>/gi, '')
                .trim()
            if (!rules.has(edge.target)) rules.set(edge.target, new Set())
            if (rule) rules.get(edge.target).add(rule)
        }
    })
    if (cyclic(value.edges)) report('edges', 'Remove the loop in the Harness input graph.')
    const names = new Set()
    value.nodes.forEach((node, i) => {
        const data = node?.data
        if (!object(data?.inputs) || node.type === 'stickyNote') return
        const inputs = data.inputs
        const path = 'nodes[' + i + '].data.inputs.'
        const issue = (field, message) => report(path + field, message)
        if (data.name !== prime && !outgoing.has(node.id)) report('nodes[' + i + ']', 'Connect this node to the team or remove it.')
        if (role(data) && !optional(inputs.instructions) && typeof inputs.instructions !== 'string')
            issue('instructions', 'Use plain text for the role instructions.')
        if (data.name === prime) {
            if (!primaries.has(node.id)) issue('chatModel', 'Connect a primary chat model to Harness Prime.')
            if (inputs.executionMode !== undefined && !['router', 'agent'].includes(inputs.executionMode))
                issue('executionMode', 'Choose router or agent.')
        } else if (data.name === specialist) {
            const preset = text(inputs.preset) ? inputs.preset.trim().toLowerCase() : inputs.preset
            if (!optional(preset) && !['assets', 'none'].includes(preset)) issue('preset', 'Choose none or assets.')
            const name = inputs.specialistName || inputs.name || (preset === 'assets' ? 'assets' : '')
            if (!text(name) || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(name) || names.has(name))
                issue(
                    'specialistName',
                    'Choose a unique name beginning with a letter and using up to 64 letters, digits, underscores or hyphens.'
                )
            names.add(name)
            specialistSettings(inputs, issue)
            if ([...(rules.get(node.id) || [])].join('\n\n').length > 2000)
                issue('attached', 'Shorten the combined PostgreSQL analyst rules to 2,000 characters.')
        } else if (model(data)) {
            modelSettings(data, issue)
        } else if (data.name === 'postgreSQLMCP' && analystText(inputs.analystRules).length > 2000)
            issue('analystRules', 'Shorten these rules to 2,000 characters.')
    })
    const fallback = chiefs[0]?.data.inputs?.defaultSpecialist
    if (!optional(fallback) && (!text(fallback) || !names.has(fallback.trim())))
        report('nodes[' + value.nodes.indexOf(chiefs[0]) + '].data.inputs.defaultSpecialist', 'Choose a specialist name from this team.', {
            choices: [...names].filter((name) => text(name) && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(name)).slice(0, 32)
        })
    return issues
}
