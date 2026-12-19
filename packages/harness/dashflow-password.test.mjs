import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { compilePinned } from './runtime/pinned-query.mjs'
import { DashFlowError, hashDashflowPassword, openSqliteDashStore, verifyDashflowPassword } from './dashflows.mjs'
import { openPostgresDashStore } from './dashflows-postgres.mjs'
import { freshDatabase, pgSkip, poolSource } from './test/dashflows-pg.mjs'

const pin = {
    id: 'sample-pin',
    name: 'pq_accounts',
    version: 1,
    sql: 'SELECT account_id, region, amount FROM demo_totals LIMIT 100',
    params: [],
    testedStamp: 'synthetic-stamp',
    testedColumns: [
        { name: 'account_id', type: 'text' },
        { name: 'region', type: 'text' },
        { name: 'amount', type: 'numeric' }
    ]
}
const tableCard = {
    id: 'card-1',
    title: 'Regional summary',
    kind: 'table',
    source: 'analyst:0:sample-pin',
    hash: compilePinned(pin).statementHash,
    params: {},
    scope: 'All regions',
    columns: ['region', 'amount'],
    x: 0,
    y: 0
}
const definition = { title: 'Quarterly metrics', harness: 'synthetic-harness', intervalSeconds: 0, cards: [tableCard] }
const rows = Array.from({ length: 25 }, (_, i) => ({
    account_id: `00100000000000${String(i).padStart(4, '0')}`,
    region: `Region ${i + 1}`,
    amount: (i + 1) * 100
}))
const snapshot = { id: 'snap-1', refreshedAt: '2026-12-19T12:00:00.000Z', cards: [{ cardId: 'card-1', rows }] }

function assertNoSecretLeak(obj, label) {
    assert.equal('passwordHash' in obj, false, `${label} must not expose passwordHash`)
    assert.equal('passwordVersion' in obj, false, `${label} must not expose passwordVersion`)
}

test('hashDashflowPassword and verifyDashflowPassword follow scrypt format and reject invalid inputs', () => {
    const hash = hashDashflowPassword('correct-horse-battery')
    assert.match(hash, /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{64}$/)
    assert.equal(verifyDashflowPassword('correct-horse-battery', hash), true)
    assert.equal(verifyDashflowPassword('wrong-password', hash), false)
    assert.equal(verifyDashflowPassword('', hash), false)
    assert.equal(verifyDashflowPassword(null, hash), false)
    assert.equal(verifyDashflowPassword(undefined, hash), false)
    assert.equal(verifyDashflowPassword(123456, hash), false)
    assert.equal(verifyDashflowPassword('correct-horse-battery', 'not-a-hash'), false)
    assert.equal(verifyDashflowPassword('correct-horse-battery', null), false)
})

async function runStorePasswordParity(store) {
    const saved = await store.save(null, 'team-a', 'owner-1', definition)
    await store.settle(saved.id, 'team-a', await store.claim(saved.id, 'team-a'), snapshot, null)

    // Validation errors (400)
    for (const bad of ['short', '     ', '      ', 'a'.repeat(129), 123456, true, ['abc123']]) {
        await assert.rejects(
            () => store.publish(saved.id, 'team-a', saved.revision, true, { password: bad }),
            (err) => err instanceof DashFlowError && err.status === 400
        )
    }

    // Publish public with password
    const pub1 = await store.publish(saved.id, 'team-a', saved.revision, true, { password: 'secret-pass-1' })
    assert.equal(pub1.passwordProtected, true)
    assert.ok(pub1.publicToken)
    assert.equal(pub1.publicMode, undefined)
    assertNoSecretLeak(pub1, 'publish()')

    const got1 = await store.get(saved.id, 'team-a')
    assert.equal(got1.passwordProtected, true)
    assertNoSecretLeak(got1, 'get()')

    const listed1 = await store.list('team-a', 'owner-1')
    for (const item of listed1) assertNoSecretLeak(item, 'list()')

    const published1 = await store.published(saved.id, 'team-a')
    assert.equal(published1.passwordProtected, true)
    assertNoSecretLeak(published1, 'published()')

    const view1 = await store.publicView(pub1.publicToken)
    assert.equal(view1.passwordProtected, true)
    assert.match(view1.passwordHash, /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{64}$/)
    assert.ok(view1.passwordVersion)
    assert.equal(verifyDashflowPassword('secret-pass-1', view1.passwordHash), true)
    assert.equal(view1.publication.passwordProtected, true)
    assert.equal(view1.publication.snapshot.cards[0].rows.length, 25)
    assertNoSecretLeak(view1.publication, 'publicView().publication')

    // Republish with password undefined preserves existing hash and version
    const pub2 = await store.publish(saved.id, 'team-a', saved.revision, true, {})
    assert.equal(pub2.passwordProtected, true)
    assert.equal(pub2.publicToken, pub1.publicToken)
    const view2 = await store.publicView(pub2.publicToken)
    assert.equal(view2.passwordHash, view1.passwordHash)
    assert.equal(view2.passwordVersion, view1.passwordVersion)

    // Republish with new password rotates passwordVersion
    const pub3 = await store.publish(saved.id, 'team-a', saved.revision, true, 'secret-pass-2')
    assert.equal(pub3.passwordProtected, true)
    const view3 = await store.publicView(pub3.publicToken)
    assert.notEqual(view3.passwordHash, view1.passwordHash)
    assert.notEqual(view3.passwordVersion, view1.passwordVersion)
    assert.equal(verifyDashflowPassword('secret-pass-2', view3.passwordHash), true)
    assert.equal(verifyDashflowPassword('secret-pass-1', view3.passwordHash), false)

    // Republish with null removes password and restores display mode
    const pub4 = await store.publish(saved.id, 'team-a', saved.revision, true, { password: null })
    assert.equal(pub4.passwordProtected, false)
    assert.equal(pub4.publicMode, 'display')
    const view4 = await store.publicView(pub4.publicToken)
    assert.equal(view4.passwordProtected, false)
    assert.equal(view4.passwordHash, null)
    assert.equal(view4.passwordVersion, null)

    // Re-set password, then switch to team-only (makePublic = false) clears token & password
    await store.publish(saved.id, 'team-a', saved.revision, true, { password: 'secret-pass-3' })
    const pub5 = await store.publish(saved.id, 'team-a', saved.revision, false)
    assert.equal(pub5.publicToken, null)
    assert.equal(pub5.passwordProtected, false)
    const got5 = await store.get(saved.id, 'team-a')
    assert.equal(got5.publicToken, null)
    assert.equal(got5.passwordProtected, false)

    // Re-publish with password, then unpublish revokes access
    const pub6 = await store.publish(saved.id, 'team-a', saved.revision, true, { password: 'secret-pass-4' })
    await store.unpublish(saved.id, 'team-a')
    await assert.rejects(
        () => store.publicView(pub6.publicToken),
        (err) => err instanceof DashFlowError && err.status === 404
    )
}

test('SQLite store password protection parity', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dashflow-pw-'))
    const store = openSqliteDashStore(path.join(dir, 'dashflows.sqlite'))
    try {
        await runStorePasswordParity(store)
    } finally {
        store.close()
        fs.rmSync(dir, { recursive: true, force: true })
    }
})

let pgCleanup
after(async () => {
    if (pgCleanup) await pgCleanup()
})

test('Postgres store password protection parity', { skip: pgSkip }, async () => {
    const db = await freshDatabase('dashflow_pw')
    const src = poolSource(db.config)
    pgCleanup = async () => {
        await src.close()
        await db.drop()
    }
    const store = await openPostgresDashStore(src)
    await runStorePasswordParity(store)
})
