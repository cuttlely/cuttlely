// Plain-words decisions for Draft and Publish. The canvas and the dialogs call these
// so a flow with drafts off (mode "live") keeps today's save path.

import { canvasStartType } from './publishCheck'
import { NO_ANSWER_MESSAGE } from './errorSummary'
import { describeDiff, relativeTime } from './versionHistory'

export const STALE_DRAFT_WARNING =
    'Live changed after you started these edits (for example through the API). Publishing replaces those changes.'

export const DRAFT_CONFLICT_TITLE = 'Someone else saved this draft'
export const DRAFT_CONFLICT_RELOAD = 'Reload'
export const DRAFT_CONFLICT_SAVE_ANYWAY = 'Save anyway'

// The draft version the canvas loaded. Null when the status has no draft.
export const draftVersion = (status) => status?.draft?.hash ?? null

// The 409 body when a save would replace a draft saved since this canvas opened. Null for every other error.
export const draftConflictFrom = (error) => {
    const data = error?.response?.data
    if (error?.response?.status !== 409 || !data || data.code !== 'DRAFT_CHANGED') return null
    return { savedBy: data.savedBy ?? null, savedAt: data.savedAt ?? null }
}

// "Avery saved this draft 3 minutes ago. Reload to see their changes, or save anyway to replace them."
export const draftConflictMessage = (conflict, now = Date.now()) => {
    const raw = conflict?.savedBy?.name
    const name = typeof raw === 'string' && raw.trim() ? raw.trim() : 'Someone'
    const when = conflict?.savedAt ? relativeTime(conflict.savedAt, now) : ''
    const timing = when || 'after you opened it'
    return `${name} saved this draft ${timing}. Reload to see their changes, or save anyway to replace them.`
}

export const PUBLISH_INSTANTLY_HELP = 'Every save goes live immediately, like before drafts.'
export const PUBLISH_INSTANTLY_LOCKED = 'Publish or discard the draft before changing this.'

const SKIP_DATA_KEYS = new Set(['selected', 'status', 'nodePack'])

// Draft chrome (the label and Publish) shows while this flow saves to a draft.
// A stored draft only keeps that chrome when Publish instantly is the reason the mode is live.
// Drafts turned off for the server stay without a Publish button.
export const showDraftChrome = (status) => status?.mode === 'draft' || (status?.reason === 'publish-instantly' && Boolean(status?.draft))

export const showPublishInstantly = (status) => Boolean(status?.enabled) && status.reason !== 'off' && status.reason !== 'type'

const TRIGGER_STARTS = {
    formInput: 'a form',
    webhookTrigger: 'a webhook',
    scheduleInput: 'a schedule'
}

// A form, webhook, or schedule start cannot run a dataset check. Null when the gate can still be met.
export const datasetGateBlock = (type, canvases = []) => {
    if ((type || 'CHATFLOW') !== 'AGENTFLOW') return null
    const starts = (Array.isArray(canvases) ? canvases : [])
        .filter(Boolean)
        .map(canvasStartType)
        .filter((start) => start != null && start !== '')
    if (!starts.length || starts.every((start) => start === 'chatInput')) return null
    const which = starts.map((start) => TRIGGER_STARTS[start]).find(Boolean) || 'something other than a chat message'
    return `A dataset check asks each row as a chat message. This flow starts with ${which}, so it cannot use a dataset. Turn off the passing test set before you publish.`
}

// The passing-test gate is only for chatflows and agentflows. A form, webhook, or schedule
// start hides it while it is off, so it cannot be turned on. When it is already on, the
// section stays so it can be turned off.
export const showPublishGate = (status, type, canvases) => {
    if (!showPublishInstantly(status)) return false
    const kind = type || 'CHATFLOW'
    if (kind !== 'CHATFLOW' && kind !== 'AGENTFLOW') return false
    if (status?.publishGate?.enabled) return true
    return !datasetGateBlock(kind, canvases)
}

export const publishInstantlyLocked = (status) => Boolean(status?.draft)

export const draftBadge = (status, now = Date.now()) => {
    if (!showDraftChrome(status)) return null
    if (status.draft) {
        const when = status.draft.updatedDate ? relativeTime(status.draft.updatedDate, now) : ''
        return {
            tone: 'draft',
            text: 'Draft, not live yet',
            short: 'Draft',
            detail: when ? `Saved ${when}` : ''
        }
    }
    return { tone: 'live', text: 'Live', short: 'Live', detail: '' }
}

export const badgeText = (badge, compact) => {
    if (!badge) return ''
    const label = compact ? badge.short : badge.text
    return badge.detail ? `${label} · ${badge.detail}` : label
}

// The canvas string to open. A draft replaces Live on the canvas; Live stays in chatflow.flowData.
export const canvasFlowText = (chatflow, status) => {
    if (status?.mode === 'draft' && typeof status.draft?.flowData === 'string' && status.draft.flowData) return status.draft.flowData
    return typeof chatflow?.flowData === 'string' ? chatflow.flowData : ''
}

export const draftStatusOpenDecision = (response, error) => (error ? { paint: false, error } : { paint: true, status: response?.data })

// The flow the canvas test chat runs: the draft when there is one (the server runs it there too), otherwise Live.
// A flow saved only as a draft has an empty Live, and the test chat must not call it unready.
export const testChatFlow = (chatflow, status) => (chatflow ? { ...chatflow, flowData: canvasFlowText(chatflow, status) } : chatflow)

// Where a save goes. A new flow is created as today. In draft mode the canvas goes to the draft,
// and a renamed flow still updates the name on Live without sending the canvas (that route writes Live).
export const planCanvasSave = ({ mode, name, savedName, flowData, hasId }) => {
    if (!hasId) return { create: true, live: { name, flowData }, draft: null }
    if (mode !== 'draft' && mode !== 'live') return { create: false, live: null, draft: null, modeUnknown: true }
    if (mode === 'live') return { create: false, live: { name, flowData }, draft: null }
    return {
        create: false,
        live: name !== savedName ? { name } : null,
        draft: { flowData }
    }
}

export const parseCanvas = (text) => {
    if (typeof text !== 'string' || !text) return null
    try {
        const parsed = JSON.parse(text)
        if (!parsed || !Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) return null
        return parsed
    } catch {
        return null
    }
}

const nodeLabel = (node) => node?.data?.label || node?.data?.name || node?.id || 'Node'

const contentFields = (node) => {
    const data = node?.data || {}
    const fields = {}
    for (const [key, value] of Object.entries(data)) {
        if (key === 'inputs' || SKIP_DATA_KEYS.has(key)) continue
        fields[key] = JSON.stringify(value)
    }
    for (const [name, value] of Object.entries(data.inputs || {})) {
        fields[`inputs.${name}`] = JSON.stringify(value)
    }
    return fields
}

const edgeKey = (edge) => JSON.stringify([edge?.source, edge?.sourceHandle, edge?.target, edge?.targetHandle])

// Same shape the history panel describes, from the two canvases: Live, then the draft.
export const diffCanvases = (liveText, draftText) => {
    const empty = { added: [], removed: [], changed: [], moved: [], edgesChanged: false, renamed: null }
    const live = parseCanvas(liveText)
    const draft = parseCanvas(draftText)
    if (!live || !draft) return empty
    const before = new Map(live.nodes.map((node) => [node?.id, node]))
    const after = new Map(draft.nodes.map((node) => [node?.id, node]))
    const added = []
    const removed = []
    const changed = []
    const moved = []
    for (const [id, node] of after) {
        if (!id) continue
        const old = before.get(id)
        if (!old) {
            added.push({ id, label: nodeLabel(node) })
            continue
        }
        const oldFields = contentFields(old)
        const newFields = contentFields(node)
        const keys = new Set([...Object.keys(oldFields), ...Object.keys(newFields)])
        const fields = [...keys].filter((key) => oldFields[key] !== newFields[key]).sort()
        if (fields.length) changed.push({ id, label: nodeLabel(node), fields })
        if (JSON.stringify(old.position ?? null) !== JSON.stringify(node.position ?? null)) moved.push(id)
    }
    for (const [id, node] of before) {
        if (id && !after.has(id)) removed.push({ id, label: nodeLabel(node) })
    }
    const liveEdges = live.edges.map(edgeKey).sort().join('\n')
    const draftEdges = draft.edges.map(edgeKey).sort().join('\n')
    return {
        added,
        removed,
        changed,
        moved,
        edgesChanged: liveEdges !== draftEdges,
        renamed: null
    }
}

export const publishChangeLines = (liveText, draftText) => {
    const draft = parseCanvas(draftText)
    return describeDiff(diffCanvases(liveText, draftText), 'previous', draft?.nodes || [])
}

const canvasString = (value) => (typeof value === 'string' && value.trim() ? value : '')

// A canvas string the cards can be replaced with. Blank, missing, or not a canvas is ignored,
// so a summary that omitted flowData cannot wipe the cards.
export const canvasTextToApply = (text) => {
    const value = canvasString(text)
    if (!value || !parseCanvas(value)) return null
    return value
}

// The publish and rollback responses name the flow without its canvas. Keep the record we had
// and set flowData to the canvas that just became Live.
export const chatflowAfterLive = (previous, incoming, liveCanvas) => {
    const flowData = canvasString(incoming?.flowData) || canvasString(liveCanvas) || canvasString(previous?.flowData)
    const next = { ...(previous || {}), ...(incoming || {}) }
    if (flowData) next.flowData = flowData
    return next
}

// After Publish: flowData is the draft that went Live (or the canvas the server saved).
// A newer draft saved during publish is what the canvas shows; otherwise the cards show Live.
export const canvasAfterPublish = (previous, response, draftFlowData) => {
    const chatflow = chatflowAfterLive(previous, response?.chatflow, draftFlowData)
    return { chatflow, apply: canvasTextToApply(response?.status?.draft?.flowData || chatflow?.flowData) }
}

// Discard puts Live back on the canvas. No Live canvas means leave the cards alone.
export const canvasAfterDiscard = (chatflow) => canvasTextToApply(chatflow?.flowData)

// After Roll back with no draft, the canvas becomes the version that is Live.
// fetchedFlowData is GET /api/v1/chatflows/:id when the response left the canvas out.
export const canvasAfterRollback = (previous, response, fetchedFlowData) => {
    const kept = Boolean(response?.status?.draft)
    const live = kept ? undefined : response?.chatflow?.flowData || fetchedFlowData
    const chatflow = chatflowAfterLive(previous, response?.chatflow, live)
    return { chatflow, apply: kept ? null : canvasTextToApply(chatflow?.flowData) }
}

// A pipeline publish lists the structural diff and does not replay questions.
export const showsPublishCheck = (type) => type !== 'ETL'

export const PIPELINE_PREVIEW_NOTE = 'Preview uses this canvas and does not write to the store.'

export const PIPELINE_RUN_DIRTY =
    'Save your changes first. A save stores a draft. Preview uses this canvas and does not write to the store.'

export const PIPELINE_RUN_DRAFT =
    'This run uses the published pipeline and writes to the store. The draft is not included until you Publish. Preview uses the draft and does not write.'

// The Publish request. draft carries the hash this canvas loaded ({ expectedDraftHash }) and, after the person
// chose to publish a draft someone else saved, overwriteDraftChanges: true. Only a string or null hash is sent.
export const publishBody = (stale, replaceLiveChanges, draft = {}) => {
    const body = stale && replaceLiveChanges ? { overwriteLiveChanges: true } : {}
    if (draft && Object.prototype.hasOwnProperty.call(draft, 'expectedDraftHash')) {
        const hash = draft.expectedDraftHash
        if (typeof hash === 'string' || hash === null) body.expectedDraftHash = hash
    }
    if (typeof draft?.expectedLiveUpdatedDate === 'string' && draft.expectedLiveUpdatedDate) {
        body.expectedLiveUpdatedDate = draft.expectedLiveUpdatedDate
    }
    if (draft && draft.overwriteDraftChanges === true) body.overwriteDraftChanges = true
    return body
}

export const PUBLISH_CONFLICT_REVIEW = 'Review their changes'
export const PUBLISH_CONFLICT_ANYWAY = 'Publish their draft anyway'

// "Avery saved this draft 3 minutes ago. Publish would put their changes live too. ..."
export const publishConflictMessage = (conflict, now = Date.now()) => {
    const raw = conflict?.savedBy?.name
    const name = typeof raw === 'string' && raw.trim() ? raw.trim() : 'Someone'
    const when = conflict?.savedAt ? relativeTime(conflict.savedAt, now) : ''
    const timing = when || 'after you opened it'
    return `${name} saved this draft ${timing}. Publishing now would put their changes live without you seeing them. Review their changes on your canvas, or publish their saved draft anyway.`
}

export const publishResultMessage = (data = {}) => {
    if (data.unchanged) return { message: 'Already live. Nothing new to publish.', variant: 'info' }
    if (data.recorded === false) {
        const reason = data.historyError ? ` ${data.historyError}` : ''
        return { message: `Published, but history could not record it.${reason}`, variant: 'warning' }
    }
    const title = data.version?.title
    if (title) return { message: `Published. ${title}`, variant: 'success' }
    return { message: 'Published.', variant: 'success' }
}

// What a Publish that got no answer did, read back from the draft status. `before` is the draft hash that was
// published and the last publish date before it. Live moved and that draft is no longer pending: it landed.
// An unchanged status is not proof that the original request has finished, so every other result stays unknown.
export const publishOutcomeFromStatus = (before, status) => {
    if (!status || typeof status !== 'object') return 'unknown'
    const hash = typeof before?.draftHash === 'string' && before.draftHash ? before.draftHash : null
    const beforeDate = before?.lastPublishedDate ?? null
    const afterDate = status.lastPublished?.date ?? null
    const pendingHash = status.draft?.hash ?? null
    const moved = Boolean(afterDate) && afterDate !== beforeDate
    if (moved && pendingHash !== hash) return 'published'
    return 'unknown'
}

// Re-reads the status after a Publish got no answer. `read` is a GET on the shared client, which retries quietly.
// The publish itself is never sent again here.
export const recheckPublish = async (read, before) => {
    try {
        const response = await read()
        const status = response?.data || null
        return { outcome: publishOutcomeFromStatus(before, status), status }
    } catch (error) {
        return { outcome: 'unknown', status: null, error }
    }
}

export const apiErrorMessage = (error, fallback) => {
    if (error?.saveAgain === true && typeof error.message === 'string' && error.message) return error.message
    const data = error?.response?.data
    if (data && typeof data === 'object' && typeof data.message === 'string' && data.message) return data.message
    if (typeof data === 'string' && data) return data
    // A request that got no answer has no response at all. Say so instead of the generic fallback.
    if (error && error.response === undefined && (error.isAxiosError || error.request))
        return `${String(fallback).replace(/[.!?]?$/, '.')} ${NO_ANSWER_MESSAGE}`
    return fallback
}

export const rollbackLabel = (compact) => (compact ? 'Roll back' : 'Roll back Live to this version')

export const restorePrompt = (draftMode) => {
    if (draftMode) {
        return {
            title: 'Open this version as your draft?',
            body: 'This opens on the canvas as your draft. Live is unchanged until you publish. Nothing in history is erased.',
            confirm: 'Open as draft',
            button: 'Open as draft',
            shortButton: 'As draft'
        }
    }
    return {
        title: 'Restore this version?',
        body: 'The flow goes back to this version and is live right away. Nothing in history is erased: the restore is saved as a new version, so you can undo it the same way.',
        confirm: 'Restore',
        button: 'Restore this version',
        shortButton: 'Restore'
    }
}
