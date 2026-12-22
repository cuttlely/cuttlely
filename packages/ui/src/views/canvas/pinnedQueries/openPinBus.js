const EVENT_NAME = 'cuttlely:open-pinned-query'

let pendingTarget = null

export function requestOpenPin(target) {
    if (!target || !target.nodeId || !target.pinId) return
    pendingTarget = { nodeId: target.nodeId, pinId: target.pinId }
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: pendingTarget }))
    }
}

export function consumeOpenPin(nodeId) {
    if (!pendingTarget || pendingTarget.nodeId !== nodeId) return null
    const pinId = pendingTarget.pinId
    pendingTarget = null
    return pinId
}

export function subscribeOpenPin(nodeId, callback) {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => {}
    const handler = (event) => {
        const detail = event?.detail
        if (!detail || detail.nodeId !== nodeId || !detail.pinId) return
        if (pendingTarget && pendingTarget.nodeId === nodeId && pendingTarget.pinId === detail.pinId) {
            pendingTarget = null
        }
        callback(detail.pinId)
    }
    window.addEventListener(EVENT_NAME, handler)
    return () => window.removeEventListener(EVENT_NAME, handler)
}
