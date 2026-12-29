import { waitForRecovery, coordinatorRecovery, recoveryRefusal, retryRecoveryStart } from './coordinatorRecovery'
import { requestRestart, resetRestartRequest, setRestartHandler } from '../settings/restart'

const failure = { code: 'coordinator_connection_lost' }
const env = { CUTTLELY_SUPERVISED: '1', CUTTLELY_COORDINATOR_RECOVERY: '1' }
const setup = () => ({
    env,
    log: { warn: jest.fn(), error: jest.fn() },
    wait: jest.fn(async (_ms: number) => {}),
    probe: jest.fn(async () => {}),
    exit: jest.fn(),
    exec: jest.fn((): never => {
        throw new Error('sensitive detail')
    }),
    uptime: () => 10
})

afterEach(() => {
    resetRestartRequest()
    setRestartHandler(null)
    jest.useRealTimers()
})

it('exits synchronously on loss even with a settings restart pending', () => {
    jest.useFakeTimers()
    const options = setup()
    const recovery = coordinatorRecovery(options)
    recovery.failed({ code: 'storage_activation_failed' })
    expect(options.exit).not.toHaveBeenCalled()
    setRestartHandler(jest.fn())
    expect(requestRestart({ env })).toBe(true)
    recovery.failed(failure)
    recovery.failed(failure)
    expect(options.wait).not.toHaveBeenCalled()
    expect(options.probe).not.toHaveBeenCalled()
    expect(options.exit).toHaveBeenCalledTimes(1)
    expect(options.exit).toHaveBeenCalledWith(77)
    expect(options.exec).not.toHaveBeenCalled()
})

it('only the replacement waits and retries with a capped backoff and bounded probes', async () => {
    jest.useFakeTimers()
    const options = setup()
    options.probe.mockImplementationOnce(() => new Promise<void>(() => {}))
    for (let i = 0; i < 6; i++) options.probe.mockRejectedValueOnce(Object.assign(new Error('sensitive detail'), { code: 'ECONNREFUSED' }))
    const done = waitForRecovery(options)
    await jest.advanceTimersByTimeAsync(3000)
    await done
    expect(options.wait.mock.calls.flat()).toEqual([2000, 1000, 2000, 4000, 8000, 16000, 30000, 30000])
    expect(options.log.warn).toHaveBeenCalledWith(expect.stringContaining('timed out'))
    expect(JSON.stringify(options.log.warn.mock.calls)).not.toContain('sensitive')
})

it('retries when the PostgreSQL driver times out before receiving a connection response', async () => {
    const { Client } = require('pg')
    const { Socket } = require('net')
    const socket = new Socket()
    socket.connect = () => socket
    const client = new Client({ stream: socket, connectionTimeoutMillis: 20 })
    const options = setup()
    options.probe.mockImplementationOnce(() => client.connect())
    await waitForRecovery(options)
    expect(socket.destroyed).toBe(true)
    expect(options.probe).toHaveBeenCalledTimes(2)
    expect(options.wait.mock.calls.flat()).toEqual([2000, 1000])
})

it('stops before startup on an authentication refusal without logging connection details', async () => {
    const options = setup()
    options.probe.mockRejectedValueOnce(Object.assign(new Error('sensitive detail'), { code: '28P01' }))
    await expect(waitForRecovery(options)).rejects.toThrow(/connection settings/)
    expect(options.probe).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(options.log.warn.mock.calls)).not.toContain('sensitive')
})

it('operator shutdown preempts replacement on loss', () => {
    const options = setup()
    const recovery = coordinatorRecovery(options)
    recovery.cancel()
    recovery.failed(failure)
    expect(options.exit).toHaveBeenCalledWith(0)
    expect(options.exec).not.toHaveBeenCalled()
})

it.each([
    [10, 6],
    [600, 1]
])('direct replacement immediately carries its launch inputs at uptime %i', (uptime, attempt) => {
    const options = setup()
    const direct = { CUTTLELY_COORDINATOR_RECOVERY: '5', PORT: '1234' }
    const recovery = coordinatorRecovery({ ...options, env: direct, uptime: () => uptime })
    recovery.failed(failure)
    expect(options.wait).not.toHaveBeenCalled()
    expect(options.exec).toHaveBeenCalledWith(process.execPath, [process.execPath, ...process.execArgv, ...process.argv.slice(1)], {
        ...direct,
        CUTTLELY_COORDINATOR_RECOVERY: String(attempt)
    })
    expect(options.exit).toHaveBeenCalledWith(1)
    expect(options.log.error).toHaveBeenCalledWith(expect.stringContaining('manually'))
    expect(JSON.stringify(options.log.error.mock.calls)).not.toContain('sensitive')
})

it('exits when execve is unavailable', () => {
    const options = setup()
    coordinatorRecovery({ ...options, env: {}, exec: null }).failed(failure)
    expect(options.exit).toHaveBeenCalledWith(1)
})

it('only retries recovery starts, never a durable refusal, and skips the uninitialized pool', async () => {
    const error = { code: 'STORAGE_START_FAILED' }
    const transient = { ...error, retryable: true }
    expect(retryRecoveryStart(transient, {})).toBe(false)
    expect(retryRecoveryStart(transient, env)).toBe(true)
    expect(retryRecoveryStart(error, env)).toBe(false)
    expect(retryRecoveryStart({ ...transient, status: 409 }, env)).toBe(false)
    expect(retryRecoveryStart(new Error(), env)).toBe(false)
    expect(recoveryRefusal(new Error('private SQL'))).not.toContain('private SQL')
    expect(retryRecoveryStart(new Error('Connection terminated unexpectedly'), env)).toBe(true)
    expect(retryRecoveryStart({ driverError: { code: '57P01' } }, env)).toBe(true)
    expect(retryRecoveryStart({ name: 'SettingsStorageError', retryable: false }, env)).toBe(false)
    expect(retryRecoveryStart(new Error('Query read timeout'), env)).toBe(true)
    expect(retryRecoveryStart({ code: '57014', message: 'canceling statement due to statement timeout' }, env)).toBe(true)
    expect(retryRecoveryStart({ code: '57014', message: 'canceling statement due to user request' }, env)).toBe(false)
    expect(retryRecoveryStart(new Error('invalid settings store'), env)).toBe(false)
    expect(retryRecoveryStart({ code: '28P01' }, env)).toBe(false)
    const options = setup()
    await coordinatorRecovery(options).retryStart()
    expect(options.probe).not.toHaveBeenCalled()
    expect(options.exit).toHaveBeenCalledWith(77)
})
