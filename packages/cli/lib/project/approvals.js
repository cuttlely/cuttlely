import { checkJson } from '../canvas.js'
import { CliError } from '../remote.js'

// Match Studio import-verify/stamps.ts, also dropping the source job's verifiedHere hint.
// The statement, parameters, version and specialist output contracts remain editable.
const localFields = ['testedStamp', 'testedAt', 'testedBy', 'testedColumns', 'columnsChanged', 'verificationMethod', 'verifiedHere']

function clearQuery(query) {
    const copy = { ...query, needsRetest: true, importedVerification: 'untrusted' }
    for (const field of localFields) delete copy[field]
    return copy
}

// The outer project parser cannot see duplicate keys in an encoded query list.
// Reject unreadable lists rather than silently deleting part of the author's work.
function read(raw, index) {
    const invalid = () =>
        new CliError(
            'invalid_project',
            'nodes[' + index + '].data.inputs.pinnedQueries must contain a JSON array of objects with unique field names.'
        )
    if (typeof raw === 'string') {
        try {
            const parsed = JSON.parse(raw)
            checkJson(raw, 40)
            raw = parsed
        } catch {
            throw invalid()
        }
    }
    if (!Array.isArray(raw) || raw.some((query) => !query || typeof query !== 'object' || Array.isArray(query))) throw invalid()
    return raw
}

export function untrustQueries(value) {
    if (!Array.isArray(value?.nodes)) return value
    let changed = false
    const nodes = value.nodes.map((node, index) => {
        const inputs = node?.data?.inputs
        const raw = inputs?.pinnedQueries
        if (raw == null || (typeof raw === 'string' && !raw.trim())) return node
        const queries = read(raw, index)
        if (!queries.length) return node
        changed = true
        const cleared = queries.map(clearQuery)
        const pinnedQueries = typeof raw === 'string' ? JSON.stringify(cleared) : cleared
        return { ...node, data: { ...node.data, inputs: { ...inputs, pinnedQueries } } }
    })
    return changed ? { ...value, nodes, importVerification: 'unverified' } : value
}
