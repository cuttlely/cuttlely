export const EMPTY_CONTRACT = (ownerId = '') => ({
    schemaVersion: 1,
    ownerId,
    terms: [],
    metrics: [],
    joins: []
})

export function cloneContract(value) {
    return JSON.parse(JSON.stringify(value || EMPTY_CONTRACT()))
}

export function contractsEqual(a, b) {
    return JSON.stringify(a || null) === JSON.stringify(b || null)
}

export function emptyTerm() {
    return { id: '', label: '', definition: '', specialistIds: [] }
}

export function emptyMetric(connectionAlias = '', specialistId = '') {
    return {
        id: '',
        label: '',
        definition: '',
        specialistIds: specialistId ? [specialistId] : [],
        dialect: 'postgres',
        connectionAlias,
        relations: [{ catalog: null, schema: 'public', name: '' }],
        expression: '',
        filters: [],
        grain: { entityKeys: [], dimensions: [], timeZone: 'UTC' },
        unit: '',
        nullPolicy: '',
        allowedJoinIds: []
    }
}

export function emptyJoin(connectionAlias = '', specialistId = '') {
    return {
        id: '',
        connectionAlias,
        left: { catalog: null, schema: 'public', name: '' },
        right: { catalog: null, schema: 'public', name: '' },
        keys: [{ left: '', right: '' }],
        joinTypes: ['inner'],
        cardinality: 'many-to-one',
        specialistIds: specialistId ? [specialistId] : []
    }
}

export function splitIds(value) {
    return String(value || '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
}

export function formatIds(ids) {
    return (ids || []).join(', ')
}

export function splitLines(value) {
    return String(value || '')
        .split('\n')
        .map((item) => item.trim())
        .filter(Boolean)
}

export function formatLines(lines) {
    return (lines || []).join('\n')
}

export function splitPairs(value) {
    return splitIds(value).map((item) => {
        const [left, right] = item.split(':')
        return { left: (left || '').trim(), right: (right || '').trim() }
    })
}

export function formatPairs(keys) {
    return (keys || []).map((pair) => `${pair.left || ''}:${pair.right || ''}`).join(', ')
}

export function formatDiffValue(value) {
    if (value === null || value === undefined || value === '') return '—'
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value)
    return JSON.stringify(value)
}

export function diffChangeKind(change) {
    if (change?.before == null && change?.after != null) return 'Added'
    if (change?.before != null && change?.after == null) return 'Removed'
    return 'Changed'
}
