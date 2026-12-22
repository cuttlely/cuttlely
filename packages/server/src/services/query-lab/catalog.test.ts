import { shouldInvalidatePinsForCredential } from './catalog'

describe('Query Lab catalog adoption', () => {
    it('keeps tested saved queries during first adoption of an identical manual scope', () => {
        expect(shouldInvalidatePinsForCredential(undefined, '2026-12-22T00:00:00.000Z')).toBe(false)
        expect(shouldInvalidatePinsForCredential('', '2026-12-22T00:00:00.000Z')).toBe(false)
    })

    it('invalidates saved queries only when an adopted credential version actually changes', () => {
        expect(shouldInvalidatePinsForCredential('2026-12-21T00:00:00.000Z', '2026-12-22T00:00:00.000Z')).toBe(true)
        expect(shouldInvalidatePinsForCredential('2026-12-22T00:00:00.000Z', '2026-12-22T00:00:00.000Z')).toBe(false)
    })
})
