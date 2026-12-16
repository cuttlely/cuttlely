import { types } from 'node:util'
import { CliError } from '../remote.js'

const slots = new Set(['credential', 'FLOWISE_CREDENTIAL_ID'])
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const known = new Set(
    'nodes edges data inputs outputs inputParams inputAnchors cards parameters fields options value default name title credential credentialName FLOWISE_CREDENTIAL_ID $credential'.split(
        ' '
    )
)
const reserved = new Set(['__proto__', 'prototype', 'constructor'])
const secretField =
    /(?:password|passwd|passphrase|apikey|apisecret|accesskey(?:id)?|secret(?:key|accesskey)?|privatekey|encryptionkey|authorization|authheader|token|cookie|bearer|credentialid|credentials|connectionstring|encrypteddata)$|^(?:pwd|auth|credential)$/
const signature =
    /(?:^|[^a-z0-9])(?:ctu_|sk-|xai-|gh[pousr]_|github_pat_|glpat-|rnd_|npm_|xox[baprs]-|hf_|(?:sk|rk)_(?:test|live)_)[a-z0-9_-]{8,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|AIza[a-z0-9_-]{30,}|eyJ[a-z0-9_-]{6,}\.[a-z0-9_-]+\.[a-z0-9_-]+|-----BEGIN [A-Z ]*PRIVATE KEY-----/i
const embedded =
    /\bbearer\s+[a-z0-9+/_.=-]{6,}|\bbasic\s+(?:[a-z0-9+/]{6,}=|[a-z0-9+/]{16,})|\b[a-z][\w+.-]{0,20}:\/\/[^\s/?#@]+@|[?&](?:key|token|sig|signature|access_token|x-amz-signature|api[_-]?key)=[^&\s]+|(?:api[_-]?key|authorization|password|passwd|passphrase|secret|private[_-]?key|token|cookie)["']?\s*[:=]\s*["']?[^\s"',}]+|file-storage::|data:[^,\s]{0,160};base64,/i
const masked = /^(?:\[(?:redacted|masked)\]|<(?:redacted|masked)>|\*{6,}|•{6,})$/i
const secretMessage = 'Remove embedded credentials and private data. Use a named Studio credential reference.'
const referenceMessage = 'Use an empty credential slot or a Studio $credential reference with only name and credentialName.'

function textRisk(value) {
    const normalized = value.normalize('NFKC').replace(/\p{Cf}/gu, '')
    if (signature.test(normalized) || embedded.test(normalized)) return true
    if (normalized.includes('%')) {
        const decoded = normalized.replace(/%([\da-f]{2})/gi, (_, byte) => String.fromCharCode(parseInt(byte, 16)))
        return signature.test(decoded) || embedded.test(decoded)
    }
    return false
}

function reference(value) {
    return (
        typeof value?.name === 'string' &&
        typeof value.credentialName === 'string' &&
        value.name.length <= 255 &&
        value.name.trim() &&
        value.name === value.name.trim() &&
        !/[\p{Cc}\p{Cf}]/u.test(value.name) &&
        /^[a-zA-Z][a-zA-Z0-9_.-]{0,127}$/.test(value.credentialName) &&
        !textRisk(value.name) &&
        !textRisk(value.credentialName) &&
        !uuid.test(value.name)
    )
}

const normalizedKey = (key) =>
    key
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
const identity = (row) => row.credentialName + '\0' + row.name
const empty = (value) => value === '' || value === null

/** Inspect untrusted JSON without calling getters, rendering supplied names in issues, or evaluating expressions. */
export function validateSecrets(value, { allowCredentialIds = false } = {}) {
    const issues = []
    const ancestors = new Set()
    const issue = (path, message) => {
        if (issues.length < 20) issues.push({ path, message })
    }
    let remaining = 200000
    let bytes = 16 * 1024 * 1024
    function visit(item, path, depth, encoded = false) {
        if (issues.length === 20 || remaining < 0 || bytes < 0) return
        if (--remaining < 0 || depth > 64) return issue(path, 'Use a smaller, less nested project file.')
        if (item === null || typeof item === 'boolean' || Number.isFinite(item)) return
        if (typeof item === 'string') {
            bytes -= Buffer.byteLength(item)
            if (bytes < 0) return issue(path, 'The file exceeds the inspection budget.')
            // Studio request nodes include literal examples in placeholders and parameter hints.
            const text = path.includes('.inputParams[')
                ? item
                      .replace(/"Authorization": "Bearer (?:token|<token>|\{\{\$vars\.[a-z0-9_]+\}\})"/gi, '"example": ""')
                      .replace(/"API_TOKEN": "\{\{\$vars\.[a-z0-9_]+\}\}"/gi, '"example": ""')
                : item
            if (textRisk(text) || masked.test(text.trim())) return issue(path, secretMessage)
            // HTTP headers, tool settings and query lists may be JSON stored in a string.
            const source = text.trim()
            if (source.startsWith('{') || source.startsWith('[')) {
                let parsed
                try {
                    parsed = JSON.parse(source)
                } catch {
                    return
                }
                visit(parsed, path, depth + 1, true)
            }
            return
        }
        const array = Array.isArray(item)
        if (
            typeof item !== 'object' ||
            types.isProxy(item) ||
            ancestors.has(item) ||
            (array && Object.getPrototypeOf(item) !== Array.prototype) ||
            (!array && Object.getPrototypeOf(item) !== Object.prototype && Object.getPrototypeOf(item) !== null)
        )
            return issue(path, 'Expected plain JSON data.')
        ancestors.add(item)
        const keys = Reflect.ownKeys(item)
        if (keys.length > 200000 || (array && keys.length !== item.length + 1)) return issue(path, 'Expected bounded JSON data.')
        for (const key of keys) {
            if (array && key === 'length') continue
            if (issues.length === 20 || remaining < 0 || bytes < 0) break
            const desc = Object.getOwnPropertyDescriptor(item, key)
            if (
                typeof key !== 'string' ||
                !desc.enumerable ||
                !('value' in desc) ||
                (array && (!/^(?:0|[1-9]\d{0,5})$/.test(key) || Number(key) >= item.length))
            )
                return issue(path, 'Expected ordinary JSON properties.')
            bytes -= Buffer.byteLength(key)
            if (bytes < 0 || key.length > 1024) return issue(path, 'The file exceeds the inspection budget.')
            const child = array ? path + '[' + key + ']' : path + (known.has(key) ? '.' + key : '[*]')
            const normalized = key.normalize('NFKC').toLowerCase()
            if (reserved.has(normalized) || /[\p{Cc}\p{Cf}]/u.test(key) || textRisk(key)) {
                issue(path, 'Remove the unsafe property name.')
                continue
            }
            if (!slots.has(key) && key !== '$credential' && secretField.test(normalizedKey(key)) && !empty(desc.value)) {
                issue(child, secretMessage)
                continue
            }
            visit(desc.value, child, depth + 1, encoded)
            if (issues.length || remaining < 0 || bytes < 0) continue
            if (slots.has(key) && !empty(desc.value)) {
                const ref = desc.value?.$credential
                const named = ref && Object.keys(desc.value).length === 1 && Object.keys(ref).length === 2 && reference(ref)
                const opaque = allowCredentialIds === true && typeof desc.value === 'string' && uuid.test(desc.value)
                if (encoded || (!named && !opaque)) issue(child, referenceMessage)
            }
            if (key === '$credential' && ![...slots].some((slot) => path.endsWith('.' + slot))) issue(child, referenceMessage)
        }
        ancestors.delete(item)
        if (issues.length || array || remaining < 0 || bytes < 0) return
        // Input definitions describe slots. A declared password may have an arbitrary field name.
        if (
            ['password', 'file', 'folder'].includes(item.type) ||
            [item.key, item.name].some((name) => typeof name === 'string' && secretField.test(normalizedKey(name)))
        ) {
            for (const field of ['value', 'default', 'defaultValue']) {
                if (Object.hasOwn(item, field) && !empty(item[field])) issue(path, secretMessage)
            }
        }
        for (const spec of Array.isArray(item.inputParams) ? item.inputParams : []) {
            if (
                ['password', 'file', 'folder'].includes(spec?.type) &&
                typeof spec.name === 'string' &&
                item.inputs &&
                Object.hasOwn(item.inputs, spec.name) &&
                !empty(item.inputs[spec.name])
            )
                issue(path + '.inputs', secretMessage)
        }
        // Studio copies a node's credential into its inputs on import. Never permit competing bindings.
        const bound = [item.credential, item.FLOWISE_CREDENTIAL_ID, item.inputs?.FLOWISE_CREDENTIAL_ID].filter(Boolean)
        if (bound.length > 1 && new Set(bound.map((entry) => (typeof entry === 'string' ? entry : identity(entry.$credential)))).size > 1)
            issue(path, 'Use the same credential for a node and its inputs.')
    }
    try {
        visit(value, '$', 0)
    } catch {
        issue('$', 'Expected bounded, plain JSON data.')
    }
    return issues
}

function invalidMapping() {
    throw new CliError(
        'invalid_credentials',
        'Supply one unique ID, name and credentialName for every credential. No changes were written.'
    )
}

/** Bind by the same exact display name + credential type pair as Studio. Never guess or drop a missing reference. */
export function mapCredentials(value, mappings, { direction = 'export' } = {}) {
    if (
        !['export', 'import'].includes(direction) ||
        types.isProxy(mappings) ||
        !Array.isArray(mappings) ||
        mappings.length > 5000 ||
        validateSecrets(mappings).length ||
        validateSecrets(value, { allowCredentialIds: direction === 'export' }).length
    )
        invalidMapping()
    const byId = new Map()
    const byName = new Map()
    for (const row of mappings) {
        if (
            !reference(row) ||
            Object.keys(row).length !== 3 ||
            typeof row.id !== 'string' ||
            !uuid.test(row.id) ||
            byId.has(row.id.toLowerCase()) ||
            byName.has(identity(row))
        )
            invalidMapping()
        byId.set(row.id.toLowerCase(), row)
        byName.set(identity(row), row)
    }
    function convert(item) {
        if (!item || typeof item !== 'object') return item
        if (Array.isArray(item)) return item.map(convert)
        const copy = {}
        for (const [key, field] of Object.entries(item)) {
            if (!slots.has(key) || empty(field)) copy[key] = convert(field)
            else if (direction === 'export' && typeof field === 'string') {
                const row = byId.get(field.toLowerCase())
                if (!row || row.id !== field) invalidMapping()
                copy[key] = { $credential: { name: row.name, credentialName: row.credentialName } }
            } else if (direction === 'import') {
                const row = byName.get(identity(field.$credential))
                if (!row) invalidMapping()
                copy[key] = row.id
            } else copy[key] = convert(field)
        }
        return copy
    }
    const output = convert(value)
    if (validateSecrets(output, { allowCredentialIds: direction === 'import' }).length) invalidMapping()
    return output
}
