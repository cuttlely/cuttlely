export const RAIL_DEFAULT = 260
export const RAIL_MIN = 240
export const RAIL_MAX = 640
export const RAIL_WIDE = 560
export const RAIL_WIDE_AT = 420
export const CANVAS_MIN = 420

export const railWidthKey = (workspaceId, userId) =>
    'cuttlely.dashflow.vs.railWidth:' + (workspaceId || 'default') + ':' + (userId || 'anon')

export function railMaxFor(bodyWidth, rightPanelWidth = 0) {
    if (!Number.isFinite(bodyWidth)) return RAIL_MAX
    const right = Number.isFinite(rightPanelWidth) && rightPanelWidth > 0 ? rightPanelWidth : 0
    return Math.max(RAIL_MIN, Math.min(RAIL_MAX, Math.floor(bodyWidth - right - CANVAS_MIN)))
}

export function clampRailWidth(width, bodyWidth, rightPanelWidth = 0) {
    const n = Number(width)
    const base = Number.isFinite(n) && n > 0 ? Math.round(n) : RAIL_DEFAULT
    return Math.min(railMaxFor(bodyWidth, rightPanelWidth), Math.max(RAIL_MIN, base))
}

export function readStoredRailWidth(key) {
    try {
        const raw = window.localStorage.getItem(key)
        if (raw == null || raw === '') return RAIL_DEFAULT
        const n = Number(raw)
        if (!Number.isFinite(n) || n <= 0) return RAIL_DEFAULT
        return Math.min(RAIL_MAX, Math.max(RAIL_MIN, Math.round(n)))
    } catch {
        return RAIL_DEFAULT
    }
}

export function writeStoredRailWidth(key, width) {
    try {
        const n = Number(width)
        if (!Number.isFinite(n) || n <= 0) return
        window.localStorage.setItem(key, String(Math.min(RAIL_MAX, Math.max(RAIL_MIN, Math.round(n)))))
    } catch {
        /* Ignore storage errors in private windows or restricted contexts. */
    }
}

export function clearStoredRailWidth(key) {
    try {
        window.localStorage.removeItem(key)
    } catch {
        /* Ignore storage errors. */
    }
}

// Width taken by the right-hand panel: the inspector (.vs-panel aside) or the Publish panel
// (StudioShare renders a section.vs-panel). Returns 0 when neither is mounted.
export function measureRightPanelWidth(bodyEl, inspectorEl) {
    const el = inspectorEl || (bodyEl && typeof bodyEl.querySelector === 'function' ? bodyEl.querySelector('.vs-panel') : null)
    if (!el) return 0
    const w = el.offsetWidth || el.getBoundingClientRect?.().width || 0
    return Number.isFinite(w) && w > 0 ? w : 0
}
