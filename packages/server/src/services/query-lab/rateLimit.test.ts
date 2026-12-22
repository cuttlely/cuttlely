import { withQueryLabLease } from './rateLimit'

const input = {
    workspaceId: 'workspace-1',
    actorKey: 'user-1',
    chatflowId: '11111111-1111-4111-8111-111111111111',
    credentialId: '22222222-2222-4222-8222-222222222222',
    kind: 'catalog' as const,
    workspaceCap: 4,
    actorHarnessCap: 1,
    credentialCap: 1
}

describe('Query Lab admission', () => {
    const original = process.env.CUTTLELY_API_KEY_INSTANCES

    afterEach(() => {
        if (original === undefined) delete process.env.CUTTLELY_API_KEY_INSTANCES
        else process.env.CUTTLELY_API_KEY_INSTANCES = original
    })

    it('enforces local concurrent caps and releases the slot', async () => {
        process.env.CUTTLELY_API_KEY_INSTANCES = '1'
        let finish!: () => void
        const held = withQueryLabLease(
            { options: { type: 'sqlite' } } as any,
            input,
            () => new Promise<void>((resolve) => (finish = resolve))
        )
        await Promise.resolve()
        await expect(withQueryLabLease({ options: { type: 'sqlite' } } as any, input, async () => undefined)).rejects.toMatchObject({
            statusCode: 503,
            code: 'QL_BUSY'
        })
        finish()
        await held
        await expect(withQueryLabLease({ options: { type: 'sqlite' } } as any, input, async () => 'ok')).resolves.toBe('ok')
    })

    it('fails closed for multiple instances without the shared store', async () => {
        process.env.CUTTLELY_API_KEY_INSTANCES = '2'
        await expect(withQueryLabLease({ options: { type: 'sqlite' } } as any, input, async () => undefined)).rejects.toMatchObject({
            statusCode: 503,
            code: 'QL_ADMISSION_UNAVAILABLE'
        })
    })
})
