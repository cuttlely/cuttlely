import {
    harnessCardDescription,
    harnessDeleteBody,
    harnessDeleteConfirmed,
    harnessDeleteTitle,
    harnessListPath,
    harnessOpenProblem
} from './harnessCard'

describe('agent team card text', () => {
    it('names the harness in the delete confirmation', () => {
        expect(harnessDeleteTitle('navi-harness')).toBe('Delete agent team "navi-harness"?')
        expect(harnessDeleteBody({ name: 'NAVI-B', chatflowId: 'c1' })).toContain('"NAVI-B"')
        expect(harnessDeleteBody({ name: 'NAVI-B', chatflowId: 'c1' })).toContain('canvas')
        expect(harnessDeleteBody({ name: 'navi', orphaned: true, chatflowId: 'c1' })).not.toContain('canvas and chat')
        expect(harnessDeleteBody({ name: 'waiting', incomplete: true, chatflowId: 'c2' })).toContain('incomplete canvas')
    })

    it('marks an orphan card', () => {
        expect(harnessCardDescription({ name: 'navi', orphaned: true, specialists: [{}] })).toMatch(/Canvas deleted/)
        expect(harnessCardDescription({ name: 'navi', specialists: [{}, {}] })).toBe('2 specialists')
        expect(harnessCardDescription({ name: 'waiting', incomplete: true })).toContain('Open the canvas')
        expect(harnessListPath({ name: 'waiting', chatflowId: 'canvas 1', incomplete: true })).toBe('/harnesscanvas/canvas%201')
        expect(harnessListPath({ name: 'ready team', chatflowId: 'c1' })).toBe('/harnesses/ready%20team')
    })
})

describe('typed name before delete', () => {
    it('matches the harness name exactly, aside from spaces around the typed text', () => {
        expect(harnessDeleteConfirmed('navi', 'navi')).toBe(true)
        expect(harnessDeleteConfirmed('Navi', 'navi')).toBe(false)
        expect(harnessDeleteConfirmed('  name  ', 'name')).toBe(true)
        expect(harnessDeleteConfirmed('na me', 'name')).toBe(false)
        expect(harnessDeleteConfirmed('', 'name')).toBe(false)
        expect(harnessDeleteConfirmed('nam', 'name')).toBe(false)
        expect(harnessDeleteConfirmed('name', undefined)).toBe(false)
    })
})

describe('opening an agent team', () => {
    it('explains an orphan instead of showing a broken page', () => {
        const problem = harnessOpenProblem({ name: 'navi', orphaned: true }, null)
        expect(problem.severity).toBe('warning')
        expect(problem.message).toMatch(/canvas this agent team was built from has been deleted/)
    })

    it('explains a missing team and a failed load', () => {
        expect(harnessOpenProblem(null, { response: { status: 404 } }).message).toMatch(/no longer exists/)
        expect(harnessOpenProblem(null, { response: { status: 500 } }).severity).toBe('error')
    })

    it('opens a healthy team normally', () => {
        expect(harnessOpenProblem({ name: 'navi', chatflowId: 'c1' }, null)).toBeNull()
    })
})
