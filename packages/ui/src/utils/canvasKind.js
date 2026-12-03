// The canvas kind follows the route: /harnesscanvas, /etlcanvas, /agentcanvas, /v2/agentcanvas or /canvas.

const CANVAS_ADDRESS = /^(\/(?:v2\/agentcanvas|agentcanvas|harnesscanvas|etlcanvas|canvas))(?:\/([^/]+))?\/?$/

// First save and import adopt a saved ID with replaceState while the router still matches the new-canvas address.
// A different route's final segment is never a canvas ID while a transition is pending.
export function canvasAddress(pathname, browserPathname) {
    const route = CANVAS_ADDRESS.exec(pathname)
    if (!route) return { kind: '', id: '' }
    const browser = CANVAS_ADDRESS.exec(browserPathname)
    const adopted = browser?.[1] === route[1] ? browser[2] : undefined
    return { kind: route[1].split('/').at(-1), id: route[2] || adopted || '' }
}

// The type a canvas saves as the first time, from the kind of canvas it is open in.
export function newCanvasType({ isEtlCanvas, isHarnessCanvas, isAgentCanvas } = {}) {
    if (isEtlCanvas) return 'ETL'
    if (isHarnessCanvas) return 'HARNESS'
    if (isAgentCanvas) return 'MULTIAGENT'
    return 'CHATFLOW'
}

// The route that opens a copy in the same kind of canvas, so the copy saves with the source type.
export function duplicateCanvasPath({ isEtlCanvas, isHarnessCanvas, isAgentflowV2, isAgentCanvas } = {}) {
    if (isHarnessCanvas) return '/harnesscanvas'
    if (isEtlCanvas) return '/etlcanvas'
    if (isAgentflowV2) return '/v2/agentcanvas'
    if (isAgentCanvas) return '/agentcanvas'
    return '/canvas'
}
