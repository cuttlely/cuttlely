import { canvasAddress, duplicateCanvasPath, newCanvasType } from './canvasKind'

// Mirrors how views/canvas/index.jsx reads the canvas kind from the route.
const kindFromPath = (path) => {
    const parts = path.split('/')
    return {
        isAgentCanvas: parts.includes('agentcanvas'),
        isHarnessCanvas: parts.includes('harnesscanvas'),
        isEtlCanvas: parts.includes('etlcanvas')
    }
}

describe('duplicating a harness', () => {
    it('opens the copy in the harness canvas, so it saves as a harness and is listed under Harnesses', () => {
        const source = { name: 'Sample Harness', type: 'HARNESS' }
        const path = duplicateCanvasPath({ isHarnessCanvas: true, isAgentCanvas: false, isEtlCanvas: false, isAgentflowV2: false })
        expect(path).toBe('/harnesscanvas')
        expect(newCanvasType(kindFromPath(path))).toBe(source.type)
    })
})

test('the matched canvas holds its identity while a workspace navigation completes', () => {
    expect(canvasAddress('/harnesscanvas/saved-team', '/workspace/anchor/customer-care')).toEqual({
        kind: 'harnesscanvas',
        id: 'saved-team'
    })
    expect(canvasAddress('/v2/agentcanvas/current', '/v2/agentcanvas/next').id).toBe('current')
})

test('first save adopts the browser address only for the matched new canvas', () => {
    expect(canvasAddress('/harnesscanvas', '/harnesscanvas/new-team').id).toBe('new-team')
    expect(canvasAddress('/v2/agentcanvas', '/v2/agentcanvas/new-flow').id).toBe('new-flow')
    expect(canvasAddress('/harnesscanvas', '/workspace/chromata/customer-care').id).toBe('')
})
