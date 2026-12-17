import { DASHFLOW_QUERY_TIMEOUT_MS } from './requestLimits'
import isEqual from 'lodash/isEqual'

// These are presentation fields only. Never merge changes to bindings, scope or access.
function presentationMerge(base, local, remote) {
    const result = { ...remote, cards: remote.cards.map((card) => ({ ...card })) }
    function merge(before, mine, theirs, target, keys) {
        for (const key of keys) {
            if (mine[key] === before[key]) continue
            if (theirs[key] !== before[key] && theirs[key] !== mine[key]) return false
            if (mine[key] === undefined) delete target[key]
            else target[key] = mine[key]
        }
        const omit = (obj) => Object.fromEntries(Object.entries(obj).filter(([key]) => !keys.includes(key)))
        return isEqual(omit(before), omit(mine)) && isEqual(omit(before), omit(theirs))
    }
    const { cards, ...previous } = base
    const { cards: edits, ...draft } = local
    const { cards: latest, ...current } = remote
    if (cards.length !== edits.length || cards.length !== latest.length) return null
    if (!merge(previous, draft, current, result, ['title', 'theme', 'accent'])) return null
    for (const [i, card] of cards.entries()) {
        if (!merge(card, edits[i], latest[i], result.cards[i], ['title', 'x', 'y', 'width', 'height', 'size'])) return null
    }
    return result
}

// Match the server's optional defaults when reconciling a lost response.
function normalized(draft) {
    const value = JSON.parse(JSON.stringify(draft))
    value.title = value.title.trim()
    if (value.visibility === 'team') delete value.visibility
    if (value.refreshOnOpenSeconds === 0) delete value.refreshOnOpenSeconds
    for (const card of value.cards) {
        if (card.title) card.title = card.title.trim()
        if (card.scope) card.scope = card.scope.trim()
        if (card.kind) {
            card.valueField ||= ''
            card.labelField ||= ''
        }
    }
    return value
}

// A disconnected PUT may already have committed. Read back once before considering a retry.
export async function saveExisting(client, url, record, draft, signal) {
    let revision = record.revision
    let definition = normalized(draft)
    for (;;) {
        try {
            const { data } = await client.put(url, { definition, revision }, { timeout: DASHFLOW_QUERY_TIMEOUT_MS, signal })
            return { data }
        } catch (error) {
            const status = error.response?.status
            if (signal.aborted || (status && status !== 409 && status < 500)) throw error
            const { data } = await client.get(url, { timeout: 15000, signal, retry: false })
            if (data.id !== record.id || signal.aborted) throw error
            if (data.revision > revision && isEqual(data.definition, definition)) return { data }
            if (data.refreshing && data.revision === revision) return { waiting: data }
            if (data.revision <= revision) {
                if (status === 409) throw error
                throw new Error('Could not confirm the save. Your changes are still here. Try Save draft again.')
            }
            const merged = revision === record.revision && presentationMerge(record.definition, definition, data.definition)
            if (!merged || data.refreshing) return { conflict: data }
            if (isEqual(merged, data.definition)) return { data }
            definition = merged
            revision = data.revision
        }
    }
}

// POST has no revision guard. Never replay it, even if the gateway times out.
// Only reconnect to a unique, fresh draft with the exact author's submitted content.
export async function createDraft(client, draft, known, user, signal) {
    try {
        return await client.post('/dashflows', { definition: draft }, { timeout: DASHFLOW_QUERY_TIMEOUT_MS, signal })
    } catch (error) {
        const status = error.response?.status
        if (signal.aborted || (status && status < 500)) throw error
        if (user && draft.cards.length) {
            const options = { signal, timeout: 15000, retry: false }
            const { data: list } = await client.get('/dashflows', options)
            const matches = list.filter(
                (row) =>
                    row.revision === 1 &&
                    !row.published &&
                    row.definition.title === draft.title.trim() &&
                    row.definition.harness === draft.harness &&
                    !known.some((d) => d.id === row.id)
            )
            if (matches.length === 1) {
                const { data } = await client.get('/dashflows/' + encodeURIComponent(matches[0].id), options)
                if (data.lastEditor === user && data.revision === 1 && !data.published && isEqual(data.definition, normalized(draft)))
                    return { data }
            }
        }
        throw new Error('Could not confirm the save. Check Dashflows for this draft before trying again.')
    }
}
