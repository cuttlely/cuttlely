import { spawn } from 'child_process'
import { once } from 'events'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { exitAfterCoordinatorLoss, retryRecoveryBoot } from './coordinatorRecovery'
import { databaseEnvironment } from './postgres-probe'
import { writeSettingsFile } from './store'

const original = process.env
beforeEach(() => {
    process.env = { ...original }
    jest.spyOn(process, 'exit').mockImplementation((code) => {
        throw new Error('exit ' + code)
    })
})
afterEach(() => {
    process.env = original
    jest.restoreAllMocks()
})

test('loss kills a live helper before exiting', async () => {
    const helper = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
    const closed = once(helper, 'close')
    try {
        expect(exitAfterCoordinatorLoss).toThrow('exit 77')
        expect(helper.killed).toBe(true)
        expect(await closed).toEqual([null, 'SIGKILL'])
    } finally {
        if (!helper.killed) helper.kill('SIGKILL')
    }
})

const posixTest = process.platform === 'win32' ? test.skip : test
posixTest.each([true, false])('loss kills the grandchild of a helper with detached=%s', async (detached) => {
    // The grandchild holds the stdout pipe open until it dies, even if the helper exits first.
    const script = `
        const work = 'console.log(process.pid); setTimeout(() => {}, 30000)'
        require('child_process').spawn(process.execPath, ['-e', work], { stdio: ['ignore', 1, 'ignore'] })
    `
    const helper = spawn(process.execPath, ['-e', script], { detached, stdio: ['ignore', 'pipe', 'ignore'] })
    let grandchild: number | undefined
    try {
        const [ready] = await once(helper.stdout, 'data')
        grandchild = Number(ready)
        expect(grandchild).toBeGreaterThan(1)
        const kill = jest.spyOn(process, 'kill')
        const closed = once(helper, 'close', { signal: AbortSignal.timeout(1500) })
        expect(exitAfterCoordinatorLoss).toThrow('exit 77')
        expect(await closed).toEqual([null, 'SIGKILL'])
        grandchild = undefined
        expect(kill.mock.calls.filter(([pid]) => pid <= 0)).toEqual([[-Number(helper.pid), 'SIGKILL']])
    } finally {
        if (grandchild && grandchild > 1) {
            try {
                process.kill(grandchild, 'SIGKILL')
            } catch {
                // Already gone.
            }
        }
        helper.kill('SIGKILL')
    }
})

test('only a replacement retries database opening, settings and non-conflict storage failures', () => {
    const errors = [{ code: 'ECONNREFUSED' }, { code: '57P01' }, { retryable: true }, { code: 'STORAGE_START_FAILED' }]
    for (const error of errors) retryRecoveryBoot(error)
    retryRecoveryBoot(new Error(), true)
    process.env.CUTTLELY_COORDINATOR_RECOVERY = '1'
    for (const error of errors) expect(() => retryRecoveryBoot(error)).toThrow('exit 77')
    expect(() => retryRecoveryBoot(new Error(), true)).toThrow('exit 77')
    retryRecoveryBoot({ code: 'STORAGE_START_FAILED', status: 409 })
    retryRecoveryBoot({ code: '28P01' })
    retryRecoveryBoot({ code: '3D000' })
    retryRecoveryBoot(new Error('invalid settings'))
    expect(process.exit).toHaveBeenCalledTimes(errors.length + 1)
})

test('only the upgrade conflict marks a busy retry', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'busy-'))
    const marker = path.join(dir, 'busy')
    process.env.CUTTLELY_COORDINATOR_RECOVERY = '1'
    process.env.CUTTLELY_COORDINATOR_BUSY_FILE = marker
    retryRecoveryBoot({ status: 409 })
    expect(fs.existsSync(marker)).toBe(false)
    expect(() => retryRecoveryBoot({ status: 409, coordinatorBusy: true })).toThrow('exit 77')
    expect(fs.existsSync(marker)).toBe(true)
})

test('the probe reads saved database settings with host precedence without a boot attempt', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-'))
    const dir = path.join(root, 'settings')
    writeSettingsFile(dir, { DATABASE_TYPE: 'postgres', DATABASE_HOST: 'saved', DATABASE_PORT: '3333' }, { key: 'fixture' })
    const env = databaseEnvironment({ CUTTLELY_DATA_DIR: root, DATABASE_HOST: 'host' })
    expect(env).toMatchObject({ DATABASE_TYPE: 'postgres', DATABASE_HOST: 'host', DATABASE_PORT: '3333' })
    expect(fs.existsSync(path.join(dir, 'boot.json'))).toBe(false)
})
