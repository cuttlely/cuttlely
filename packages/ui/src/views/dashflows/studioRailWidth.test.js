/** @jest-environment jsdom */
import {
    CANVAS_MIN,
    clampRailWidth,
    measureRightPanelWidth,
    clearStoredRailWidth,
    RAIL_DEFAULT,
    RAIL_MAX,
    RAIL_MIN,
    railMaxFor,
    railWidthKey,
    readStoredRailWidth,
    writeStoredRailWidth
} from './studioRailWidth'

describe('studioRailWidth', () => {
    beforeEach(() => {
        window.localStorage.clear()
    })

    it('clamps to [240, 640] and respects the 420px canvas minimum', () => {
        expect(clampRailWidth(100, 1440, 0)).toBe(RAIL_MIN)
        expect(clampRailWidth(900, 1440, 0)).toBe(RAIL_MAX)
        expect(clampRailWidth(320, 1440, 0)).toBe(320)

        // Viewport 900px, right panel 218px -> max = 900 - 218 - 420 = 262
        expect(railMaxFor(900, 218)).toBe(900 - 218 - CANVAS_MIN)
        expect(clampRailWidth(560, 900, 218)).toBe(262)

        // Very narrow viewport still keeps RAIL_MIN
        expect(railMaxFor(600, 218)).toBe(RAIL_MIN)
        expect(clampRailWidth(560, 600, 218)).toBe(RAIL_MIN)
    })

    it('returns RAIL_DEFAULT for missing or invalid stored values and persists valid widths', () => {
        const key = railWidthKey('ws-1', 'user-42')
        expect(key).toBe('cuttlely.dashflow.vs.railWidth:ws-1:user-42')
        expect(railWidthKey('', '')).toBe('cuttlely.dashflow.vs.railWidth:default:anon')

        expect(readStoredRailWidth(key)).toBe(RAIL_DEFAULT)

        window.localStorage.setItem(key, 'not-a-number')
        expect(readStoredRailWidth(key)).toBe(RAIL_DEFAULT)

        window.localStorage.setItem(key, '-50')
        expect(readStoredRailWidth(key)).toBe(RAIL_DEFAULT)

        writeStoredRailWidth(key, 480)
        expect(readStoredRailWidth(key)).toBe(480)

        clearStoredRailWidth(key)
        expect(readStoredRailWidth(key)).toBe(RAIL_DEFAULT)
    })

    it('ignores storage failures safely', () => {
        const getSpy = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('blocked')
        })
        const setSpy = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('blocked')
        })
        const remSpy = jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
            throw new Error('blocked')
        })

        expect(readStoredRailWidth('k')).toBe(RAIL_DEFAULT)
        expect(() => writeStoredRailWidth('k', 400)).not.toThrow()
        expect(() => clearStoredRailWidth('k')).not.toThrow()

        getSpy.mockRestore()
        setSpy.mockRestore()
        remSpy.mockRestore()
    })
    it('measures the Publish panel when the inspector is not mounted so the canvas keeps 420px', () => {
        const body = document.createElement('div')
        const share = document.createElement('section')
        share.className = 'vs-panel'
        share.setAttribute('aria-label', 'Publish dashboard')
        Object.defineProperty(share, 'offsetWidth', { value: 310 })
        body.appendChild(share)

        // Inspector closed (no inspector element): fall back to the mounted Publish panel.
        expect(measureRightPanelWidth(body, null)).toBe(310)
        const inspector = document.createElement('aside')
        Object.defineProperty(inspector, 'offsetWidth', { value: 218 })
        expect(measureRightPanelWidth(body, inspector)).toBe(218)
        expect(measureRightPanelWidth(document.createElement('div'), null)).toBe(0)

        // 1100px window, rail expanded to 560px, Publish panel 310px: canvas would be 230px without this.
        expect(clampRailWidth(560, 1100, measureRightPanelWidth(body, null))).toBe(1100 - 310 - CANVAS_MIN)
        expect(
            1100 - measureRightPanelWidth(body, null) - clampRailWidth(560, 1100, measureRightPanelWidth(body, null))
        ).toBeGreaterThanOrEqual(CANVAS_MIN)
    })
})
