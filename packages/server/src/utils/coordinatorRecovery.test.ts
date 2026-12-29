import { coordinatorRecovery, recoveryRefusal, retryRecoveryStart } from './coordinatorRecovery'
import { requestRestart, resetRestartRequest, setRestartHandler } from '../settings/restart'

const failure = { code: 'coordinator_connection_lost' }
const env = { CUTTLELY_SUPERVISED: '1', CUTTLELY_COORDINATOR_RECOVERY: '1' }
const setup = () => ({
    env,
    log: { warn: jest.fn(), error: jest.fn() },
    wait: jest.fn(async (_ms: number) => {}),
    busy: jest.fn(() => false),
    probe: jest.fn(async () => {}),
    shutdown: jest.fn(async () => {}),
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

it('waits for activity and probes with capped backoff, then drains and exits only once', async () => {
    const options = setup()
    options.busy.mockReturnValueOnce(true)
    for (let i = 0; i < 7; i++) options.probe.mockRejectedValueOnce(Object.assign(new Error('sensitive detail'), { code: 'ECONNREFUSED' }))
    const recovery = coordinatorRecovery(options)
    await recovery.failed({ code: 'storage_activation_failed' })
    expect(options.wait).not.toHaveBeenCalled()
    const done = recovery.failed(failure)
    await recovery.failed(failure)
    setRestartHandler(jest.fn())
    expect(requestRestart({ env })).toBe(false)
    await done
    expect(options.wait.mock.calls.flat()).toEqual([250, 1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000])
    expect(options.log.warn).toHaveBeenCalledTimes(7)
    expect(JSON.stringify(options.log.warn.mock.calls)).not.toContain('sensitive')
    expect(options.shutdown).toHaveBeenCalledTimes(1)
    expect(options.exit).toHaveBeenCalledWith(77)
    expect(options.exec).not.toHaveBeenCalled()
})

it('bounds a stuck transition, unresponsive probe and drain', async () => {
    jest.useFakeTimers()
    const options = setup()
    const hang = () => new Promise<void>(() => {})
    options.busy.mockReturnValue(true)
    options.probe.mockImplementationOnce(hang)
    options.shutdown.mockImplementation(hang)
    const done = coordinatorRecovery(options).failed(failure)
    await jest.advanceTimersByTimeAsync(3000)
    expect(options.busy).toHaveBeenCalledTimes(120)
    expect(options.log.warn).toHaveBeenCalledWith(expect.stringContaining('timed out'))
    expect(options.exit).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(5000)
    await done
    expect(options.exit).toHaveBeenCalledWith(77)
})

it.each(['probe', 'shutdown'] as const)('operator stop during %s prevents replacement', async (step) => {
    const options = setup()
    const recovery = coordinatorRecovery(options)
    options[step].mockImplementation(async () => recovery.cancel())
    await recovery.failed(failure)
    expect(options.exit).not.toHaveBeenCalled()
    expect(options.exec).not.toHaveBeenCalled()
})

it.each([
    [10, 60, 6],
    [600, 2, 1]
])('direct replacement carries its launch inputs and backs off at uptime %i', async (uptime, seconds, attempt) => {
    const options = setup()
    const direct = { CUTTLELY_COORDINATOR_RECOVERY: '5', PORT: '1234' }
    const recovery = coordinatorRecovery({ ...options, env: direct, uptime: () => uptime })
    await recovery.failed(failure)
    expect(options.wait).toHaveBeenLastCalledWith(seconds * 1000)
    expect(options.exec).toHaveBeenCalledWith(process.execPath, [process.execPath, ...process.execArgv, ...process.argv.slice(1)], {
        ...direct,
        CUTTLELY_COORDINATOR_RECOVERY: String(attempt)
    })
    expect(options.exit).not.toHaveBeenCalled()
    expect(options.log.error).toHaveBeenCalledWith(expect.stringContaining('manually'))
    expect(JSON.stringify(options.log.error.mock.calls)).not.toContain('sensitive')
})

it('leaves the fenced process available for inspection when execve is unavailable', async () => {
    const options = setup()
    await coordinatorRecovery({ ...options, env: {}, exec: null }).failed(failure)
    expect(options.log.error).toHaveBeenCalledWith(expect.stringContaining('manually'))
    expect(options.shutdown).not.toHaveBeenCalled()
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
    expect(options.shutdown).not.toHaveBeenCalled()
    expect(options.exit).toHaveBeenCalledWith(77)
})
