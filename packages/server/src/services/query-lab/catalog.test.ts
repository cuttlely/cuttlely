import { seedQueryLabCatalogSnapshotForTest, lastCatalogFingerprint, resetQueryLabCatalogForTests } from './catalog'
import { decodeCatalogId, encodeCatalogId, shouldInvalidatePinsForCredential, validateQueryLabCatalogSelections } from './catalog'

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

describe('Query Lab reconstructable catalogId descriptor', () => {
    const valid = {
        v: 1 as const,
        id: 'snap-1',
        w: 'ws-1',
        c: 'cred-1',
        u: '2026-12-22T00:00:00.000Z',
        s: ['public'],
        f: 'a'.repeat(64),
        e: Date.now() + 30_000
    }

    it('round-trips valid descriptors and rejects malformed or oversized handles', () => {
        const encoded = encodeCatalogId(valid)
        expect(encoded.startsWith('qlc1_')).toBe(true)
        expect(decodeCatalogId(encoded)).toEqual(valid)
        expect(decodeCatalogId('plain-uuid')).toBeNull()
        expect(decodeCatalogId('qlc1_' + 'x'.repeat(5000))).toBeNull()
        expect(decodeCatalogId(encodeCatalogId({ ...valid, f: 'not-hex' }))).toBeNull()
    })

    it('rejects cross-workspace or expired descriptors on cache miss without trusting client fields', async () => {
        const canvas = {
            nodes: [{ id: 'pg-1', data: { name: 'postgreSQLMCP', credential: 'cred-1', inputs: { mcpActions: ['query'] } } }],
            edges: []
        }
        const changes = [
            { nodeId: 'pg-1', sourceNodeId: 'pg-1', after: { relations: ['public.metrics'], denyAll: false }, invalidatePinIds: [] }
        ]

        const otherWorkspaceHandle = encodeCatalogId({ ...valid, w: 'ws-other' })
        await expect(
            validateQueryLabCatalogSelections('ws-1', [{ nodeId: 'pg-1', catalogId: otherWorkspaceHandle }], canvas, changes)
        ).rejects.toMatchObject({ statusCode: 404, code: 'QL_NOT_FOUND' })

        const expiredHandle = encodeCatalogId({ ...valid, e: Date.now() - 1_000 })
        await expect(
            validateQueryLabCatalogSelections('ws-1', [{ nodeId: 'pg-1', catalogId: expiredHandle }], canvas, changes)
        ).rejects.toMatchObject({ statusCode: 409, code: 'QL_CATALOG_STALE' })
    })
})

it('retains only scoped drift evidence after the short-lived catalog details expire', () => {
    const snapshot = { workspaceId: 'w', credentialId: 'c', credentialUpdatedDate: 'v', relations: [], ttlMs: -100 }
    seedQueryLabCatalogSnapshotForTest({ ...snapshot, fingerprint: 'first' })
    seedQueryLabCatalogSnapshotForTest({ ...snapshot, fingerprint: 'changed' })
    expect(lastCatalogFingerprint('w', 'c', 'v')).toBe('changed')
    expect(lastCatalogFingerprint('other', 'c', 'v')).toBeNull()
    expect(lastCatalogFingerprint('w', 'c', 'other')).toBeNull()
    resetQueryLabCatalogForTests()
    expect(lastCatalogFingerprint('w', 'c', 'v')).toBeNull()
})
