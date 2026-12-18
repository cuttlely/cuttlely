import { isDeepStrictEqual } from 'node:util'
import { AppError } from '../accessKeys/errors'
import { queryReady, untrustQuery, type SavedQuery } from '../import-verify/stamps'

type Settings = Record<string, unknown>
type Source = { name: string; inputs: Settings; credential?: unknown }
export type VerifyPin = (pin: SavedQuery, inputs: Settings, credential: string) => boolean

export function changedSource(): never {
    const error = new AppError(
        409,
        'Use the approved source and its exact settings from project discovery. Verify changed queries in Studio first.'
    )
    error.code = 'source_changed'
    throw error
}

// Same duplicate-key and nesting rules as the former regex tokenizer, with a single
// forward scan so each index advances at most once (O(N)). No regex.
function rejectDuplicateKeys(text: string): void {
    const levels: Set<string>[] = []
    const n = text.length
    for (let i = 0; i < n; ) {
        const c = text.charCodeAt(i)
        if (c === 34) {
            const start = i
            i++
            while (i < n) {
                const ch = text.charCodeAt(i)
                if (ch === 92) {
                    i += 2
                    continue
                }
                if (ch === 34) break
                i++
            }
            const quoted = text.slice(start, i + 1)
            i++
            while (i < n) {
                const w = text.charCodeAt(i)
                if (w === 32 || w === 9 || w === 10 || w === 13) i++
                else break
            }
            if (i < n && text.charCodeAt(i) === 58) {
                const field = JSON.parse(quoted)
                const keys = levels.at(-1)!
                if (keys.has(field)) changedSource()
                keys.add(field)
            }
            continue
        }
        if (c === 123 || c === 91) {
            if (levels.length >= 40) changedSource()
            levels.push(new Set())
            i++
            continue
        }
        if (c === 125 || c === 93) {
            levels.pop()
            i++
            continue
        }
        i++
    }
}

export function pins(value: unknown): SavedQuery[] {
    if (value == null || (typeof value === 'string' && !value.trim())) return []
    if (typeof value === 'string') {
        try {
            const parsed = JSON.parse(value)
            // Encoded query arrays have their own JSON boundary. Never normalize ambiguous keys.
            rejectDuplicateKeys(value)
            value = parsed
        } catch {
            changedSource()
        }
    }
    if (!Array.isArray(value)) changedSource()
    const ids = new Set<string>()
    const names = new Set<string>()
    for (const pin of value) {
        if (
            typeof pin?.id !== 'string' ||
            !pin.id.trim() ||
            ids.has(pin.id) ||
            typeof pin.name !== 'string' ||
            !/^pq_[a-z0-9_]{1,61}$/.test(pin.name) ||
            names.has(pin.name)
        )
            changedSource()
        ids.add(pin.id)
        names.add(pin.name)
    }
    return value
}

function unsigned(pin: SavedQuery) {
    const query = untrustQuery(pin)
    delete query.verifiedHere
    return query
}

function settings(inputs: Settings) {
    const value = { ...inputs }
    delete value.FLOWISE_CREDENTIAL_ID
    delete value.pinnedQueries
    return value
}

// Ignore all client claims of approval. Reuse only the complete, still-authorized
// destination entry set on a matching Live tool, even if the editor cloned it.
export function restoreQueries(source: Source, live: Source[], verify: VerifyPin) {
    const requested = pins(source.inputs.pinnedQueries)
    if (!requested.length) return
    if (source.name !== 'postgreSQLMCP') changedSource()
    const match = requested.map(unsigned)
    const guard = settings(source.inputs)
    const candidates = live.filter(
        (data) =>
            data.name === source.name &&
            (data.credential || data.inputs.FLOWISE_CREDENTIAL_ID) === (source.credential || source.inputs.FLOWISE_CREDENTIAL_ID) &&
            isDeepStrictEqual(settings(data.inputs), guard) &&
            isDeepStrictEqual(pins(data.inputs.pinnedQueries).map(unsigned), match)
    )
    const stored = candidates[0]?.inputs.pinnedQueries
    if (!stored || candidates.some((candidate) => !isDeepStrictEqual(candidate.inputs.pinnedQueries, stored))) changedSource()
    for (const pin of pins(stored)) {
        if (!queryReady(pin) || !verify(pin, source.inputs, String(source.credential || ''))) changedSource()
    }
    source.inputs.pinnedQueries = stored
}

export async function pinVerifier(workspaceId: string): Promise<VerifyPin> {
    try {
        const { datasetSourceVerifier } = await import('../dashflows/datasets')
        return await datasetSourceVerifier(workspaceId)
    } catch {
        return changedSource()
    }
}
