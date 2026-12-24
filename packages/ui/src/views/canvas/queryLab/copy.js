// Plain-language Query Lab copy for people who have not used the workbench before.

export const QUERY_LAB_ORDERED_PATH = 'Choose a specialist, pick the tables it may read, preview, apply, save, then publish.'

export const QUERY_LAB_ORDERED_PATH_LIVE_SAVE =
    'Choose a specialist, pick the tables it may read, preview, apply, then save. Save updates Live.'

export const QUERY_LAB_MAPPING_EXPLAIN =
    'Mapping is the list of tables this specialist may read. Checking a table only stages that choice. Apply mapping changes writes the selection onto the harness.'

export const QUERY_LAB_SCOPE_EXPLAIN =
    'A scope is the set of tables one specialist is allowed to read. After you apply a managed scope, an empty selection means that specialist may read nothing. An older unrestricted connection with no checked tables can still read every readable table until you apply a managed selection.'

export const QUERY_LAB_CONTRACT_EXPLAIN =
    'A semantic contract is optional. It records business terms, approved metrics, and allowed joins. It does not grant table access. Table access stays in the specialist scope.'

export const QUERY_LAB_INHERITED_EXPLAIN =
    'Inherited means this specialist already uses the saved table list on its connected database node. Checking tables here does not change that list until you preview and apply.'

export const QUERY_LAB_CHECKED_TABLES_EXPLAIN =
    'The checked tables are what this specialist may read. Apply mapping changes writes that selection.'

export const QUERY_LAB_UPDATE_PERMISSION = 'Changing Query Lab needs update permission.'

export const QUERY_LAB_APPLIED_SAVE_PUBLISH = 'Save the harness. Then publish from the header so Live uses the saved tables.'

export const QUERY_LAB_APPLIED_SAVE_LIVE = 'Save the harness. Save updates Live.'

export const QUERY_LAB_APPLIED_DASHFLOWS =
    'Dashflows can use those published tables only for an eligible PostgreSQL source after team-dataset approval.'

export const QUERY_LAB_PUBLISH_HINT = '4. Publish from the header so Live uses the saved tables.'

export const QUERY_LAB_SAVED_LIVE_HINT = '4. Save updated Live.'

export function queryLabSaveUpdatesLive(draftStatus) {
    if (!draftStatus) return false
    if (draftStatus.reason === 'off') return true
    const instantly = Boolean(draftStatus.publishInstantly) || draftStatus.reason === 'publish-instantly'
    // A leftover draft still keeps Publish in the header, so Save does not finish Live by itself.
    return instantly && !draftStatus.draft
}

export function queryLabOrderedPath({ saveUpdatesLive = false } = {}) {
    return saveUpdatesLive ? QUERY_LAB_ORDERED_PATH_LIVE_SAVE : QUERY_LAB_ORDERED_PATH
}

export function queryLabAppliedSavePublish({ postgresSource = false, saveUpdatesLive = false } = {}) {
    const lead = saveUpdatesLive ? QUERY_LAB_APPLIED_SAVE_LIVE : QUERY_LAB_APPLIED_SAVE_PUBLISH
    return postgresSource ? `${lead} ${QUERY_LAB_APPLIED_DASHFLOWS}` : lead
}

export function queryLabPublishHint({ postgresSource = false, saveUpdatesLive = false } = {}) {
    const lead = saveUpdatesLive ? QUERY_LAB_SAVED_LIVE_HINT : QUERY_LAB_PUBLISH_HINT
    const dashflows = postgresSource ? ` ${QUERY_LAB_APPLIED_DASHFLOWS}` : ''
    const testChat = saveUpdatesLive ? '' : ' Test chat runs the saved draft.'
    return `${lead}${dashflows}${testChat}`
}

export const QUERY_LAB_NO_SPECIALIST =
    'Query Lab needs a specialist. Add one here, then connect a database node on Canvas. Query Lab does not create a specialist unless you ask.'

export const QUERY_LAB_LIST_PATH =
    'Query Lab is optional and stays off until you enable it. Open a saved harness, then use Canvas | Query Lab. A new harness must be saved, and it needs a specialist, before Query Lab can open.'

export const QUERY_LAB_UNSAVED =
    'Query Lab cannot open yet. Save this harness first. Then add a specialist on Canvas if this harness has none.'

export const QUERY_LAB_DISABLED = 'Query Lab cannot open yet. Choose Set up Query Lab and turn it on. It stays off until you enable it.'

export const QUERY_LAB_DISABLED_NO_SPECIALIST =
    'Query Lab cannot open yet. Enable Query Lab, and add a specialist. Query Lab works only on specialists that already exist.'

export function queryLabCanvasPath(chatflowId, { openLab = false } = {}) {
    if (!chatflowId) return '/harnesscanvas'
    const base = `/harnesscanvas/${encodeURIComponent(chatflowId)}`
    return openLab ? `${base}?studio=queryLab` : base
}

export function queryLabMissingReason({ saved = false, enabled = false, specialistCount = 0 } = {}) {
    if (!saved) return QUERY_LAB_UNSAVED
    if (!enabled) return specialistCount === 0 ? QUERY_LAB_DISABLED_NO_SPECIALIST : QUERY_LAB_DISABLED
    if (specialistCount === 0) return QUERY_LAB_NO_SPECIALIST
    return ''
}

export function queryLabRequestedFromSearch(search) {
    const params = new URLSearchParams(typeof search === 'string' ? search : '')
    return params.get('studio') === 'queryLab'
}
