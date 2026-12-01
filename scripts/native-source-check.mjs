import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { runtimeRecoveryHelper } from '../packages/etl/runtime-sessions.mjs'

assert.equal(fs.existsSync(new URL('../hermes', import.meta.url)), false, 'the source checkout must not contain a bundled runtime')
const workerImage = spawnSync(process.execPath, [fileURLToPath(new URL('./sync-worker-dockerfile.mjs', import.meta.url)), '--check'], {
    stdio: 'inherit'
})
if (workerImage.error) throw workerImage.error
assert.equal(workerImage.status, 0, 'API and queue-worker images must use the same native assets')
const { script, python } = runtimeRecoveryHelper()
assert.equal(fs.statSync(script).isFile(), true)
if (process.argv.includes('--recovery')) {
    assert.ok(process.env.CUTTLELY_LEGACY_RUNTIME_DIR, 'set up the pinned 1.x writer with scripts/setup-recovery-fixture.sh')
    const check = spawnSync(
        python,
        [
            '-IB',
            '-c',
            'import pg8000.native, sqlite3; from cryptography.hazmat.primitives.ciphers.aead import AESGCM; assert hasattr(sqlite3.Connection, "serialize")'
        ],
        { stdio: 'inherit' }
    )
    if (check.error) throw check.error
    assert.equal(check.status, 0, 'native PostgreSQL recovery needs pg8000, cryptography and SQLite serialization')
} else {
    const env = { ...process.env, CUTTLELY_BUNDLED_TEAMS: 'fixture', CUTTLELY_AGENT_ENGINE_DEFAULT: 'hermes' }
    delete env.CUTTLELY_TEST_LEGACY_RUNTIME
    const entry = new URL('../packages/harness/availability.cjs', import.meta.url)
    const check = spawnSync(
        process.execPath,
        [
            '--input-type=module',
            '-e',
            `import assert from 'node:assert/strict'; import availability from ${JSON.stringify(entry.href)};
            assert.equal(availability.selectAgentEngine('fixture'), 'native');
            assert.equal(availability.runtimeState(), 'native');
            assert.equal(availability.preparesBundledProfiles(), false);`
        ],
        { env, stdio: 'inherit' }
    )
    if (check.error) throw check.error
    assert.equal(check.status, 0)
}
