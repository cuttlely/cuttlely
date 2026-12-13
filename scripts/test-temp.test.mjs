import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import testTemp from './test-temp.cjs'
import { runWithTestTemp } from './test-temp-run.mjs'

const helper = fileURLToPath(new URL('./test-temp.cjs', import.meta.url))
const supervisor = new URL('./test-temp-run.mjs', import.meta.url).href
const fixture = `const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'cuttlely-settings-'));
fs.writeFileSync(path.join(folder,'sample'),'fixture');`

function parent(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'test-temp-regression-'))
    t.after(() => fs.rmSync(root, { recursive: true, force: true }))
    return root
}

test('a successful or failed supervised test removes only its own temporary root', async (t) => {
    const root = parent(t)
    const other = testTemp.createTestTempScope(root)
    fs.writeFileSync(path.join(other.root, 'still-running'), 'another test run')
    for (const code of [0, 7, 126]) {
        const result = await runWithTestTemp(process.execPath, ['-e', fixture + `process.exit(${code})`], { parent: root })
        assert.equal(result, code)
        assert.deepEqual(fs.readdirSync(root), [path.basename(other.root)])
        assert.equal(fs.readFileSync(path.join(other.root, 'still-running'), 'utf8'), 'another test run')
    }
    other.cleanup()
    assert.deepEqual(fs.readdirSync(root), [])
})

test('standalone test scopes clean failed process exits and do not remove symlink targets', (t) => {
    const root = parent(t)
    const external = fs.mkdtempSync(path.join(root, 'other-run-'))
    fs.writeFileSync(path.join(external, 'keep'), 'owned by another run')
    const code = `const scope=require(${JSON.stringify(helper)}).activateTestTempScope();
${fixture}
require('node:fs').symlinkSync(${JSON.stringify(external)},require('node:path').join(scope.root,'external'),'junction');
process.exit(9)`
    const result = spawnSync(process.execPath, ['-e', code], { env: { ...process.env, TMPDIR: root, TEMP: root, TMP: root } })
    assert.equal(result.status, 9, result.stderr.toString())
    assert.deepEqual(fs.readdirSync(root), [path.basename(external)])
    assert.equal(fs.readFileSync(path.join(external, 'keep'), 'utf8'), 'owned by another run')
})

test('a scope refuses to sweep a replacement directory', (t) => {
    const root = parent(t)
    const scope = testTemp.createTestTempScope(root)
    const original = scope.root + '-original'
    fs.renameSync(scope.root, original)
    fs.mkdirSync(scope.root)
    fs.writeFileSync(path.join(scope.root, 'keep'), 'replacement')
    assert.throws(() => scope.cleanup(), /replaced; refusing cleanup/)
    assert.equal(fs.readFileSync(path.join(scope.root, 'keep'), 'utf8'), 'replacement')
})

test('a terminated supervised test cleans its root after stopping its child group', { skip: process.platform === 'win32' }, async (t) => {
    const root = parent(t)
    const outside = path.join(root, 'unrelated')
    fs.mkdirSync(outside)
    const launched = path.join(outside, 'ready')
    const program = `import {runWithTestTemp} from ${JSON.stringify(supervisor)};
process.exitCode=await runWithTestTemp(process.execPath,['-e',${JSON.stringify(
        fixture + `process.on('SIGTERM',()=>{});fs.writeFileSync(${JSON.stringify(launched)},'ready');setInterval(()=>{},1000)`
    )}],{parent:${JSON.stringify(root)}})`
    const child = spawn(process.execPath, ['--input-type=module', '-e', program], { stdio: ['ignore', 'pipe', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', (part) => {
        stderr += part
    })
    t.after(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    })
    const result = new Promise((resolve, reject) => {
        child.once('error', reject)
        child.once('exit', (code, signal) => resolve({ code, signal }))
    })
    for (let tries = 0; !fs.existsSync(launched) && tries < 200; tries++) await new Promise((resolve) => setTimeout(resolve, 10))
    assert.equal(fs.existsSync(launched), true, stderr)
    child.kill('SIGTERM')
    assert.deepEqual(await result, { code: 143, signal: null }, stderr)
    assert.deepEqual(fs.readdirSync(root), ['unrelated'])
})

test('Jest cleans file-scoped folders after successful tests, failed assertions and load errors', (t) => {
    const root = parent(t)
    const require = createRequire(import.meta.url)
    const jest = require.resolve('jest/bin/jest')
    const environment = fileURLToPath(new URL('./test-temp-environment.cjs', import.meta.url))
    const evidence = path.join(root, 'evidence.json')
    const fixtureDir = path.join(root, 'suite')
    const workerTmp = path.join(root, 'worker-tmp')
    fs.mkdirSync(fixtureDir)
    fs.mkdirSync(workerTmp)
    const config = { rootDir: fixtureDir, testEnvironment: environment, testMatch: ['**/*.test.cjs'], cache: false }
    for (const mode of ['success', 'assertion', 'load-error']) {
        fs.writeFileSync(
            path.join(fixtureDir, 'cleanup.test.cjs'),
            `
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const owned=fs.mkdtempSync(path.join(os.tmpdir(),'cuttlely-settings-'));
fs.writeFileSync(${JSON.stringify(evidence)},JSON.stringify({root:os.tmpdir(),owned}));
afterAll(()=>{expect(fs.existsSync(owned)).toBe(true)});
${
    mode === 'load-error'
        ? 'throw new Error("intentional fixture load failure")'
        : `test('fixture',()=>{expect(true).toBe(${mode === 'success'})})`
}
`
        )
        const result = spawnSync(process.execPath, [jest, '--config', JSON.stringify(config), '--runInBand', '--watchAll=false'], {
            env: { ...process.env, TMPDIR: workerTmp, TMP: workerTmp, TEMP: workerTmp },
            encoding: 'utf8'
        })
        assert.equal(result.status, mode === 'success' ? 0 : 1, result.stderr)
        const recorded = JSON.parse(fs.readFileSync(evidence, 'utf8'))
        assert.equal(path.dirname(recorded.root), workerTmp)
        assert.equal(fs.existsSync(recorded.root), false, result.stderr)
        assert.equal(fs.existsSync(recorded.owned), false)
    }
})

test(
    'a normally exited test cannot leave a detached grandchild that recreates removed folders',
    { skip: process.platform !== 'linux' },
    async (t) => {
        const root = parent(t)
        const unrelated = path.join(root, 'unrelated')
        fs.mkdirSync(unrelated)
        const lateMarker = path.join(unrelated, 'late-child')
        const grandchild = `setTimeout(()=>{
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
fs.mkdirSync(path.join(os.tmpdir(),'cuttlely-late'),{recursive:true});
fs.writeFileSync(${JSON.stringify(lateMarker)},'late');
},1500)`
        for (const code of [0, 8]) {
            const child = `const {spawn}=require('node:child_process');
spawn(process.execPath,['-e',${JSON.stringify(grandchild)}],{stdio:'ignore',detached:true}).unref();
process.exit(${code})`
            assert.equal(await runWithTestTemp(process.execPath, ['-e', child], { parent: root }), code)
            await new Promise((resolve) => setTimeout(resolve, 1600))
            assert.equal(fs.existsSync(lateMarker), false)
            assert.deepEqual(fs.readdirSync(root), ['unrelated'])
        }
    }
)

test('Linux supervisor without the optional children file sees only waitable descendants', { skip: process.platform !== 'linux' }, () => {
    const script = fileURLToPath(new URL('./test-temp-process.py', import.meta.url))
    const code = `
import os, runpy, subprocess, sys
from unittest.mock import patch
supervisor = runpy.run_path(sys.argv[1])
with subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(15)']) as child:
    try:
        with patch('pathlib.Path.read_text', side_effect=FileNotFoundError):
            assert supervisor['children']() == [child.pid]
            assert not supervisor['is_child'](os.getppid())
    finally:
        child.terminate()
child.wait()
assert not supervisor['is_child'](child.pid)
`
    const result = spawnSync('/usr/bin/python3', ['-IB', '-c', code, script], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
})
