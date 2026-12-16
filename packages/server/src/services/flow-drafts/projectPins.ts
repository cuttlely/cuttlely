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

export function pins(value: unknown): SavedQuery[] {
    if (value == null || (typeof value === 'string' && !value.trim())) return []
    if (typeof value === 'string') {
        try {
            const parsed = JSON.parse(value)
            // Encoded query arrays have their own JSON boundary. Never normalize ambiguous keys.
            const levels: Set<string>[] = []
            for (const [part, key] of value.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|[{}[\]]/g)) {
                if (key) {
                    if (part.endsWith(':')) {
                        const field = JSON.parse(key)
                        const keys = levels.at(-1)!
                        if (keys.has(field)) changedSource()
                        keys.add(field)
                    }
                } else if (part === '{' || part === '[') {
                    if (levels.length >= 40) changedSource()
                    levels.push(new Set())
                } else levels.pop()
            }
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
