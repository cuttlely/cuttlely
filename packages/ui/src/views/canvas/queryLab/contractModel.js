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
