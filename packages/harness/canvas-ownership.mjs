import { deferredCapabilities } from './runtime/native-role-grants.mjs'
import { HarnessError } from './errors.mjs'
import { getHarness } from './store.mjs'

// Only the trusted server-side canvas selector can attach this witness. JSON exports,
// stored roster fields and run bodies cannot impersonate it.
const publishedCanvas = Symbol('published canvas owner')
const draftCanvas = Symbol('authenticated saved draft')
const selectedCanvas = Symbol('selected run canvas')

export function runCanvasIdentity(roster) {
    if (!roster?.chatflowId || typeof roster.chatflowId !== 'string') return undefined
    return { id: roster.chatflowId, edition: roster[selectedCanvas] || 'live' }
}

export function ownedDraftSource(roster) {
    return roster?.[draftCanvas]
}

function sameCanvas(saved, roster) {
    return Boolean(
        roster.workspaceId &&
            roster.chatflowId &&
            saved?.name === roster.name &&
            saved.workspaceId === roster.workspaceId &&
            saved.chatflowId === roster.chatflowId
    )
}

export function bindCanvasOwner(roster, published, livePrediction = false, draftAuthority) {
    const saved = getHarness(roster.name)
    roster[selectedCanvas] = published ? 'live' : 'draft'
    if (saved && !sameCanvas(saved, roster)) throw new HarnessError('wrong_workspace', 'The selected canvas does not own this agent team.')
    if (
        !published &&
        !livePrediction &&
        roster.tryId &&
        typeof draftAuthority?.recheck === 'function' &&
        roster.specialists.some((role) => deferredCapabilities(role).length > 0) &&
        draftAuthority.owner === roster.tryOwner &&
        roster.tryOwner?.startsWith('user:') &&
        draftAuthority.workspaceId === roster.workspaceId &&
        draftAuthority.chatflowId === roster.chatflowId &&
        typeof draftAuthority.revision === 'string' &&
        draftAuthority.revision
    ) {
        roster[draftCanvas] = Object.freeze({ ...draftAuthority })
        return roster
    }
    if (saved) {
        // These registry fields have no graph representation. Compile all roles and assignments from the selected graph.
        roster.credentials = saved.credentials
        roster.description = saved.description || ''
    }
    if (published && saved?.createdAt && !saved.tryId) {
        roster[publishedCanvas] = Object.freeze({
            generation: saved.createdAt,
            revision: saved.updatedAt,
            livePrediction,
            // Only the trusted canvas selector supplies this Try id, derived from the flow and authenticated caller.
            callerTryId: /^(?:api|user):[^\s]{1,160}$/.test(roster.tryOwner || '') ? roster.tryId : undefined
        })
    } else if (!roster.tryId) {
        throw new HarnessError('harness_changed', 'The published canvas owner could not be verified.')
    }
    return roster
}

// Use only with the verified published source. Exported Try fields cannot name a caller workspace.
export function publishedCallerTryId(roster) {
    return roster[publishedCanvas]?.callerTryId
}

export function publishedCanvasSource(roster, { livePrediction = false } = {}) {
    const owner = roster[publishedCanvas]
    if (!owner || (livePrediction && !owner.livePrediction)) return
    const current = getHarness(roster.name)
    if (!sameCanvas(current, roster) || current.createdAt !== owner.generation || current.updatedAt !== owner.revision || current.tryId)
        throw new HarnessError('harness_changed', 'The published canvas changed during this turn.')
    // Return the trusted published host identity. The caller keeps the exact selected graph and its private Try session.
    return current
}
