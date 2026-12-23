import { advisoryChecksEffective, contractsEffective, publicFeatureState, validateFeatureUpdate } from './features'

const settings = {
    version: 1,
    enabled: true,
    revision: 1,
    llm: { provider: 'chatOpenAI', model: 'small-model', credentialId: 'cred-1', temperature: 0 }
}

describe('Query Lab feature gates', () => {
    it('treats an absent configuration as off and requires both Query Lab and the contract flag', () => {
        expect(contractsEffective('HARNESS', settings, null)).toBe(false)
        expect(contractsEffective('HARNESS', settings, { revision: 1, contractEnabled: true } as any)).toBe(true)
        expect(contractsEffective('HARNESS', { ...settings, enabled: false }, { revision: 1, contractEnabled: true } as any)).toBe(false)
        expect(
            advisoryChecksEffective('HARNESS', settings, { revision: 1, contractEnabled: true, advisoryChecksEnabled: true } as any)
        ).toBe(false)
        expect(
            advisoryChecksEffective('HARNESS', settings, {
                revision: 1,
                contractEnabled: true,
                advisoryChecksEnabled: true,
                activeContractId: 'c1'
            } as any)
        ).toBe(true)
    })

    it('requires exact boolean keys and hides credentials', () => {
        expect(() => validateFeatureUpdate({ expectedStateRevision: 0, contractEnabled: true })).toThrow(/exact boolean/)
        expect(
            validateFeatureUpdate({
                expectedStateRevision: 0,
                contractEnabled: true,
                advisoryChecksEnabled: false,
                expectedResultsEnabled: false,
                lineageEnabled: false
            }).flags.contractEnabled
        ).toBe(true)
        const published = publicFeatureState('HARNESS', settings, {
            revision: 2,
            contractEnabled: true,
            advisoryChecksEnabled: false,
            expectedResultsEnabled: false,
            lineageEnabled: false,
            activeContractId: 'c1',
            activeRevision: 1
        })
        expect(published).not.toHaveProperty('credentialId')
        expect(published.contractsEffective).toBe(true)
    })
})
