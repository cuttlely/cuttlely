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

    it('uses only the non-secret workspace namespace for the shared advisory lock', async () => {
        process.env.CUTTLELY_API_KEY_INSTANCES = '2'
        const queries: Array<{ sql: string; values?: unknown[] }> = []
        let transactionActive = false
        const runner = {
            isTransactionActive: false,
            connect: jest.fn(async () => undefined),
            startTransaction: jest.fn(async () => {
                transactionActive = true
                runner.isTransactionActive = true
            }),
            commitTransaction: jest.fn(async () => {
                transactionActive = false
                runner.isTransactionActive = false
            }),
            rollbackTransaction: jest.fn(async () => {
                transactionActive = false
                runner.isTransactionActive = false
            }),
            release: jest.fn(async () => undefined),
            query: jest.fn(async (sql: string, values?: unknown[]) => {
                queries.push({ sql, values })
                if (sql.includes('workspace_count')) return [{ workspace_count: 0, actor_count: 0, credential_count: 0 }]
                return []
            })
        }
        const data = {
            options: { type: 'postgres' },
            createQueryRunner: () => runner,
            query: jest.fn(async () => [{ id: 'lease' }])
        } as any

        await expect(withQueryLabLease(data, { ...input, actorKey: 'key:opaque-id' }, async () => 'ok')).resolves.toBe('ok')
        expect(transactionActive).toBe(false)

        expect(queries[0]).toEqual({
            sql: 'SELECT pg_advisory_xact_lock(pg_catalog.hashtextextended($1, 0))',
            values: ['workspace-1:catalog']
        })
        expect(JSON.stringify(queries[0])).not.toContain('opaque-id')
        expect(JSON.stringify(queries[0])).not.toContain(input.credentialId)
    })
})
