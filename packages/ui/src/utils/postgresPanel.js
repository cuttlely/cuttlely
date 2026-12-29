// How the side panel lays out the Postgres (MCP) card: plain-language groups and labels. Display only.
// Each field is a shallow copy with a friendlier label, hint or placeholder. Field names, values and the saved
// inputParams on the node are never touched, so a flow saves exactly what it saved before.

import { POSTGRES_NODE } from './nodeDisplayNames'
import { credentialOf } from './analystStatus'

export const POSTGRES_GROUPS = [
    { key: 'source', title: 'Data source', fields: ['credential'] },
    { key: 'see', title: 'What it can see', fields: ['analystRelations', 'allowDashflowDatasets', 'mcpActions', 'analystRules'] },
    { key: 'model', title: 'Model', fields: [] },
    {
        key: 'advanced',
        title: 'Advanced',
        fields: ['analystRowCap', 'analystTimeoutSeconds', 'analystAllowedFunctions', 'allowPinDefinitions'],
        collapsed: true
    }
]

export function actionText(mode) {
    return (option) => {
        if (option.name === 'error') return { label: option.label, description: option.description }
        if (option.name === 'pin_definition') {
            return {
                label: 'Read saved query SQL (PIN_DEFINITION)',
                description: 'Lets the agent look at the SQL of saved, tested queries.'
            }
        }
        if (option.name !== 'query') return { label: option.label, description: 'Extra query tool.' }
        if (mode === 'sandbox') {
            return {
                label: 'Run SQL in the practice store (QUERY)',
                description:
                    "Lets the agent run SQL in this server's practice store. It can create and change tables there. It cannot reach your own database."
            }
        }
        return {
            label: 'Run SQL queries (QUERY)',
            description:
                mode === 'readonly'
                    ? 'Lets the agent run read-only SQL. With tables ticked under Tables and views it can read only those; with none ticked it can read every table this database login can read.'
                    : 'Lets the agent run SQL where this tool is connected. The Data source note shows where queries go.'
        }
    }
}

export function withActionText(param, mode) {
    return param?.name === 'mcpActions' ? { ...param, optionText: actionText(mode) } : param
}

export function selectedRelationCount(raw) {
    if (Array.isArray(raw)) return raw.filter((item) => String(item || '').trim()).length
    if (typeof raw === 'string' && raw.trim()) {
        try {
            const parsed = JSON.parse(raw)
            if (Array.isArray(parsed)) return parsed.filter((item) => String(item || '').trim()).length
        } catch {
            return raw.split(',').filter((part) => part.trim()).length
        }
    }
    return 0
}

export function datasetGate(data) {
    const missing = []
    if (!credentialOf(data)) missing.push('connection')
    if (data?.inputs?.analystDenyAll === true) missing.push('blocked')
    else if (selectedRelationCount(data?.inputs?.analystRelations) === 0) missing.push('tables')
    return { ready: missing.length === 0, missing }
}

export function datasetSwitchLocked(inputParam, data) {
    return inputParam?.name === 'allowDashflowDatasets' && !datasetGate(data).ready && data?.inputs?.allowDashflowDatasets !== true
}

export const MODEL_NOTE =
    'This tool has no model of its own. The agent or specialist it is connected to reads your question and writes the SQL.'

const FIELD_TEXT = {
    credential: { label: 'Database connection' },
    mcpActions: { label: 'Tools it can use' },
    analystRelations: { label: 'Tables and views' },
    analystDenyAll: { label: 'Block all tables' },
    allowDashflowDatasets: {
        hint: 'After publication, team SQL authors can query the selected tables and views. This requires a saved connection and at least one selected table or view.'
    },
    analystRules: { label: 'Notes for the analyst' },
    analystRowCap: { label: 'Most rows per query', placeholder: 'Server limit (100 by default)' },
    analystTimeoutSeconds: { label: 'Query time limit (seconds)', placeholder: 'Server limit (15 by default)' },
    analystAllowedFunctions: {
        label: 'Allowed functions',
        hint: 'Extra database functions queries may call, one per line. Most setups leave this empty.'
    },
    allowPinDefinitions: { label: 'Let the analyst read saved query SQL' }
}

const shown = (param) => !param.hidden && param.display !== false

export function isPostgresPanel(data) {
    return data?.name === POSTGRES_NODE
}

// Display fields are copies; the stored parameters keep their original wording.
export function displayParam(param) {
    const text = FIELD_TEXT[param?.name]
    if (!text) return param
    const copy = { ...param }
    if (text.label && text.label !== param.label) {
        copy.label = text.label
        if (param.name !== 'analystDenyAll') copy.description = [param.description, `Saved as "${param.label}".`].filter(Boolean).join(' ')
    }
    if (text.placeholder && !param.placeholder) copy.placeholder = text.placeholder
    return copy
}

export function fieldHint(name) {
    return FIELD_TEXT[name]?.hint || ''
}

// Some saved Postgres cards have the current node version but predate the dataset field.
// Render the server's missing control without rewriting saved parameters or granting access on load.
export function canvasInputParams(data, catalog) {
    const params = Array.isArray(data?.inputParams) ? data.inputParams : []
    const grant = 'allowDashflowDatasets'
    if (!isPostgresPanel(data) || !Array.isArray(catalog) || params.some((p) => p.name === grant)) return params
    const field = catalog.find((node) => node.name === POSTGRES_NODE)?.inputs?.find((p) => p.name === grant)
    if (field?.type !== 'boolean' || !shown(field)) return params
    const afterTables = params.findIndex((p) => p.name === 'analystRelations') + 1
    const result = params.slice()
    result.splice(afterTables || params.length, 0, { ...field, default: false, id: data.id + '-input-' + grant + '-boolean' })
    return result
}

// The groups with their fields, in order. A field this list does not know goes under Advanced.
export function postgresGroups(data, { hide = [], catalog } = {}) {
    const params = canvasInputParams(data, catalog).filter(shown)
    const placed = new Set(POSTGRES_GROUPS.flatMap((group) => group.fields))
    const extra = params.filter((param) => !placed.has(param.name) && param.name !== 'pinnedQueries')
    return POSTGRES_GROUPS.map((group) => {
        const names = group.key === 'advanced' ? [...group.fields, ...extra.map((param) => param.name)] : group.fields
        const fields = names
            .filter((name) => !hide.includes(name))
            .map((name) => params.find((param) => param.name === name))
            .filter(Boolean)
            .map(displayParam)
        return { ...group, fields }
    })
}

// How many fields in a folded group have a value set, for its header.
export function setCount(group, inputs = {}) {
    return group.fields.filter((param) => {
        const value = inputs?.[param.name]
        return value !== undefined && value !== null && value !== '' && value !== false
    }).length
}
