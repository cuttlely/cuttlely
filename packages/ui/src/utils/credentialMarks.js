// Name and type only. No id, no secret. Kept separate so the export helper does not load the credentials API.

const inputsMissingLegacyCredential = new WeakSet()
// The produce callback must stay synchronous for this count to be correct.
let emptiedCredentialSlots = 0

export function flowNeedsCredentialList(value) {
    if (Array.isArray(value)) return value.some((item) => flowNeedsCredentialList(item))
    if (!value || typeof value !== 'object') return false
    for (const [key, item] of Object.entries(value)) {
        if ((key === 'FLOWISE_CREDENTIAL_ID' || key === 'credential') && typeof item === 'string' && item.trim()) return true
        if (flowNeedsCredentialList(item)) return true
    }
    return false
}

export function credentialById(credentials) {
    const map = new Map()
    for (const row of credentials || []) {
        if (row && typeof row.id === 'string' && row.id.trim()) map.set(row.id.trim(), row)
    }
    return map
}

function credentialRef(value, byId) {
    if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 1 && '$credential' in value)
        return value
    // An empty slot is not a credential. Leave it empty instead of marking it unresolved.
    if (typeof value !== 'string') return value
    if (!value.trim()) return ''
    const found = byId.get(value.trim())
    const name = typeof found?.name === 'string' ? found.name.trim() : ''
    const credentialName = typeof found?.credentialName === 'string' ? found.credentialName.trim() : ''
    // Missing from the loaded list, or present with a blank name or type: empty slot, never the raw id.
    if (!name || !credentialName) return ''
    return { $credential: { name, credentialName } }
}

function noteEmptiedCredential(exported, parentKey, legacyUnresolved, credentialUnresolved) {
    const wroteMark = Boolean(exported.credential && typeof exported.credential === 'object' && !Array.isArray(exported.credential))
    // The id stored beside a node's inputs is the same slot as the parent credential.
    if (parentKey === 'inputs' && legacyUnresolved && !credentialUnresolved && !wroteMark) {
        inputsMissingLegacyCredential.add(exported)
        return
    }
    const childMissing = Boolean(exported.inputs && inputsMissingLegacyCredential.has(exported.inputs))
    if (wroteMark) return
    if (credentialUnresolved || legacyUnresolved || childMissing) emptiedCredentialSlots += 1
}

export function credentialExportNotice(count) {
    const total = Number(count) || 0
    if (total < 1) return ''
    if (total === 1) return '1 credential was left empty. Pick it again after import.'
    return `${total} credentials were left empty. Pick them again after import.`
}

export function runCredentialExport(produce) {
    const prior = emptiedCredentialSlots
    emptiedCredentialSlots = 0
    try {
        const result = produce()
        const count = emptiedCredentialSlots
        return { result, count, notice: credentialExportNotice(count) }
    } finally {
        emptiedCredentialSlots = prior
    }
}

export function replaceCredentialIds(value, byId, parentKey) {
    if (Array.isArray(value)) return value.map((item) => replaceCredentialIds(item, byId, parentKey))
    if (!value || typeof value !== 'object') return value
    const out = {}
    let promoted = null
    let legacyUnresolved = false
    let credentialUnresolved = false
    for (const [key, item] of Object.entries(value)) {
        if (key === 'FLOWISE_CREDENTIAL_ID') {
            promoted = credentialRef(item, byId)
            if (promoted === '' && typeof item === 'string' && item.trim()) legacyUnresolved = true
            continue
        }
        if (key === 'credential') {
            const next = credentialRef(item, byId)
            if (next === '' && typeof item === 'string' && item.trim()) credentialUnresolved = true
            out[key] = next
            continue
        }
        out[key] = replaceCredentialIds(item, byId, key)
    }
    // A saved config often has credential: "" next to the id that was actually chosen.
    // An empty string is present, so it must not hide that id.
    const slotEmpty =
        out.credential === undefined || out.credential === null || (typeof out.credential === 'string' && !out.credential.trim())
    if (promoted && slotEmpty) out.credential = promoted
    else if (legacyUnresolved && slotEmpty && !Object.prototype.hasOwnProperty.call(out, 'credential')) out.credential = ''
    noteEmptiedCredential(out, parentKey, legacyUnresolved, credentialUnresolved)
    return out
}

export function stripCredentialIds(value) {
    if (!value || typeof value !== 'object') return value
    if (Array.isArray(value)) return value.map((item) => stripCredentialIds(item))
    const out = {}
    for (const [key, item] of Object.entries(value)) {
        if (key === 'FLOWISE_CREDENTIAL_ID') continue
        out[key] = stripCredentialIds(item)
    }
    return out
}
