import {
    changeSideStores,
    closeSideStores,
    makeAppStoreSource,
    reconcileInterruptedWork,
    registerAppStoreSource,
    sideStoreAdmission,
    storageJobsBlocked,
    setCoordinatorFailureListener,
    whenStorageReady,
    writeStorageJob
} from './appStoreSource'
import { isDraining, setStorageJobsStopped } from '../settings/runs'
import { EventEmitter } from 'events'

function fakeDataSource(fail = false) {
    const runners: any[] = []
    const dataSource = {
        createQueryRunner: jest.fn(() => {
            const runner = {
                isTransactionActive: false,
                connect: jest.fn(async () => undefined),
                startTransaction: jest.fn(async () => {
                    runner.isTransactionActive = true
                }),
                commitTransaction: jest.fn(async () => {
                    runner.isTransactionActive = false
                }),
                rollbackTransaction: jest.fn(async () => {
                    runner.isTransactionActive = false
                }),
                release: jest.fn(async () => undefined),
                query: jest.fn(async (sql: string, _params: unknown[], structured: boolean) => {
                    if (fail && sql.startsWith('INSERT')) throw new Error('write failed')
                    return structured ? { records: [{ sql }] } : [[{ sql }], 1]
                })
            }
            runners.push(runner)
            return runner
        })
    }
    return { dataSource: dataSource as any, runners }
}

const previousType = process.env.DATABASE_TYPE
afterEach(() => {
    if (previousType === undefined) delete process.env.DATABASE_TYPE
    else process.env.DATABASE_TYPE = previousType
})

it('reads rows through the app pool and releases every runner', async () => {
    process.env.DATABASE_TYPE = ' Postgres '
    const { dataSource, runners } = fakeDataSource()
    const source = makeAppStoreSource(dataSource)
    expect(source.dialect).toBe('postgres')
    expect(source.ownsConnection(dataSource)).toBe(true)
    expect(source.ownsConnection(fakeDataSource().dataSource)).toBe(false)
    expect(await source.query('UPDATE t SET a=$1 RETURNING id', [1])).toEqual([{ sql: 'UPDATE t SET a=$1 RETURNING id' }])
    expect(runners[0].query).toHaveBeenCalledWith('UPDATE t SET a=$1 RETURNING id', [1], true)
    expect(runners[0].release).toHaveBeenCalled()
})

it('commits a transaction on one connection, and rolls it back on an error', async () => {
    process.env.DATABASE_TYPE = 'postgres'
    const ok = fakeDataSource()
    const result = await makeAppStoreSource(ok.dataSource).transaction(async (tx) => {
        await tx.query('SELECT 1')
        return (await tx.query('SELECT 2'))[0]
    })
    expect(result).toEqual({ sql: 'SELECT 2' })
    expect(ok.runners).toHaveLength(1)
    expect(ok.runners[0].commitTransaction).toHaveBeenCalled()
    expect(ok.runners[0].release).toHaveBeenCalled()
    const failing = fakeDataSource(true)
    await expect(makeAppStoreSource(failing.dataSource).transaction((tx) => tx.query('INSERT INTO t VALUES (1)'))).rejects.toThrow(
        'write failed'
    )
    expect(failing.runners[0].rollbackTransaction).toHaveBeenCalled()
    expect(failing.runners[0].commitTransaction).not.toHaveBeenCalled()
    expect(failing.runners[0].release).toHaveBeenCalled()
})

it('hands the harness the app database dialect and a logger, and never fails the start', async () => {
    process.env.DATABASE_TYPE = 'mysql'
    const { dataSource } = fakeDataSource()
    const log = { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
    const initDashStore = jest.fn(async (options: any) => ({ backend: 'sqlite', dialect: options.source.dialect, log: options.log }))
    expect(await registerAppStoreSource(dataSource, log, async () => ({ initDashStore }))).toEqual({
        backend: 'sqlite',
        dialect: 'mysql',
        log
    })
    expect(dataSource.createQueryRunner).not.toHaveBeenCalled()
    const failed = await registerAppStoreSource(dataSource, log, async () => {
        throw Object.assign(new Error('connection detail that must not be logged'), { code: 'ENOENT' })
    })
    expect(failed).toBeUndefined()
    expect(log.warn).toHaveBeenCalledWith(
        'Dash Flows storage check failed (ENOENT). Dash Flows serves dashflows.sqlite if it is present; while only dashflows.sqlite.migrated is present, its requests answer 503.'
    )
})

it('distinguishes coordinator loss from storage maintenance in API responses', async () => {
    process.env.DATABASE_TYPE = 'postgres'
    const { dataSource } = fakeDataSource()
    const log = { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
    const failure = { code: 'coordinator_connection_lost', message: 'The storage coordinator lost its PostgreSQL connection.' }
    const coordinator = {
        jobsPaused: jest.fn(() => false),
        paused: jest.fn(() => false),
        failure: jest.fn<null | typeof failure, []>(() => null),
        close: jest.fn(),
        transition: jest.fn().mockRejectedValue(new Error('restart required'))
    }
    const request = (path: string, method = 'GET') => {
        const response = {
            status: jest.fn().mockReturnThis(),
            setHeader: jest.fn(),
            json: jest.fn()
        }
        const next = jest.fn()
        sideStoreAdmission({ method, path } as any, response as any, next)
        return response
    }
    try {
        await registerAppStoreSource(dataSource, log, async () => ({ startStorageUpgrade: async () => coordinator }))
        expect(storageJobsBlocked()).toBe(false)
        coordinator.paused.mockReturnValue(true)
        expect(storageJobsBlocked()).toBe(true)
        expect(request('/api/v1/ping/storage-upgrade').json).toHaveBeenCalledWith({ paused: true })
        expect(request('/api/v1/chatflows').json).toHaveBeenCalledWith(expect.objectContaining({ code: 'store_moving' }))

        coordinator.paused.mockReturnValue(false)
        coordinator.jobsPaused.mockReturnValue(true)
        expect(request('/api/v1/chatflows', 'POST').json).toHaveBeenCalledWith(expect.objectContaining({ code: 'jobs_paused' }))

        expect(storageJobsBlocked()).toBe(true)
        coordinator.jobsPaused.mockReturnValue(false)
        coordinator.failure.mockReturnValue(failure)
        expect(storageJobsBlocked()).toBe(true)
        expect(request('/api/v1/ping/storage-upgrade').json).toHaveBeenCalledWith({ paused: false, reason: failure.code })
        for (const method of ['GET', 'POST']) {
            const ordinary = request('/api/v1/chatflows', method)
            expect(ordinary.status).toHaveBeenCalledWith(503)
            expect(ordinary.setHeader).toHaveBeenCalledWith('Retry-After', '30')
            expect(ordinary.json).toHaveBeenCalledWith(failure)
        }
        await expect(changeSideStores('upgrade')).rejects.toMatchObject({ status: 503, code: failure.code })
    } finally {
        await closeSideStores()
    }
})

function reservedConnection() {
    const client = Object.assign(new EventEmitter(), {
        processID: 1234,
        query: jest.fn(async (_sql: string, _params: unknown[]) => ({ rows: [{ ok: true }], fields: [], rowCount: 1 }))
    })
    const release = jest.fn()
    const obtainMasterConnection = jest.fn(async () => [client, release])
    return {
        client,
        release,
        obtainMasterConnection,
        dataSource: { options: { type: 'postgres' }, driver: { obtainMasterConnection } } as any
    }
}

it('tracks only safe diagnostics and successful queries on the reserved PostgreSQL connection', async () => {
    const { client, dataSource, obtainMasterConnection } = reservedConnection()
    const session = await makeAppStoreSource(dataSource).session()
    try {
        expect(session.diagnostics()).toEqual({
            driverCode: null,
            connectionAgeMs: expect.any(Number),
            lastSuccessfulQueryAgeMs: null,
            backendPid: 1234
        })
        await session.execute('SELECT $1', ['synthetic-private-value'])
        expect(client.query).toHaveBeenCalledWith('SELECT $1', ['synthetic-private-value'])
        expect(session.diagnostics()).toEqual({
            driverCode: null,
            connectionAgeMs: expect.any(Number),
            lastSuccessfulQueryAgeMs: expect.any(Number),
            backendPid: 1234
        })
        const sensitive = Object.assign(new Error('CONNECTION_DETAIL_SENTINEL'), {
            code: 'ECONNRESET',
            detail: 'PRIVATE_PARAMETER_SENTINEL',
            connectionString: 'CONNECTION_STRING_SENTINEL'
        })
        expect(session.diagnostics(sensitive).driverCode).toBe('ECONNRESET')
        expect(JSON.stringify(session.diagnostics(sensitive))).not.toMatch(
            /CONNECTION_DETAIL_SENTINEL|CONNECTION_STRING_SENTINEL|PRIVATE_PARAMETER_SENTINEL/
        )
        expect(session.diagnostics({ code: 'secret\nvalue' }).driverCode).toBeNull()
        expect(obtainMasterConnection).toHaveBeenCalledTimes(1)
    } finally {
        session.release()
    }
})

it.each(['error', 'end'])('marks a reserved PostgreSQL %s once, refuses reuse and never reconnects', async (event) => {
    const { client, dataSource, release, obtainMasterConnection } = reservedConnection()
    const session = await makeAppStoreSource(dataSource).session()
    const notify = jest.fn()
    session.onLost(notify)
    const error = Object.assign(new Error('sensitive connection details'), { code: 'ECONNRESET' })
    client.emit(event, error)
    client.emit(event, error)
    expect(notify).toHaveBeenCalledTimes(1)
    expect(session.diagnostics().driverCode).toBe(event === 'error' ? 'ECONNRESET' : null)
    await expect(session.execute('SELECT 1')).rejects.toThrow()
    expect(client.query).not.toHaveBeenCalled()
    session.release()
    session.release()
    expect(release).toHaveBeenCalledTimes(1)
    expect(release).toHaveBeenCalledWith(expect.any(Error))
    expect(client.listenerCount('error')).toBe(0)
    expect(client.listenerCount('end')).toBe(0)
    expect(obtainMasterConnection).toHaveBeenCalledTimes(1)
})

it('discards a timed-out reserved session once and refuses any later query', async () => {
    const { client, dataSource, release } = reservedConnection()
    const session = await makeAppStoreSource(dataSource).session()
    const timeout = Object.assign(new Error('The coordinator heartbeat timed out.'), { code: 'ETIMEDOUT' })
    session.release(timeout)
    session.release()
    expect(release).toHaveBeenCalledTimes(1)
    expect(release).toHaveBeenCalledWith(timeout)
    await expect(session.execute('SELECT 1')).rejects.toThrow(/closed/)
    expect(client.query).not.toHaveBeenCalled()
})

it('fences jobs immediately and delivers a loss that occurred before command startup finished', async () => {
    process.env.DATABASE_TYPE = 'postgres'
    const { dataSource } = fakeDataSource()
    const end = jest.fn(() => new Promise<void>(() => {}))
    const master = Object.assign(new EventEmitter(), { end })
    const active = { end: jest.fn(async () => {}) }
    dataSource.driver = { master, slaves: [Object.assign(new EventEmitter(), { end })] }
    const pausePredictions = jest.fn()
    const listener = jest.fn()
    const failure = { code: 'coordinator_connection_lost', message: 'lost' }
    const startStorageUpgrade = async ({ disconnect, onFailure }: any) => {
        master.emit('acquire', active)
        disconnect()
        onFailure(failure)
        return { failure: () => failure, close: jest.fn() }
    }
    try {
        await registerAppStoreSource(dataSource, console, async () => ({ startStorageUpgrade }), { pausePredictions })
        expect(isDraining()).toBe(true)
        expect(end).toHaveBeenCalledTimes(2)
        expect(active.end).toHaveBeenCalledTimes(1)
        expect(pausePredictions).toHaveBeenCalledWith(true)
        setCoordinatorFailureListener(listener)
        expect(listener).toHaveBeenCalledWith(failure)
    } finally {
        setCoordinatorFailureListener(undefined)
        await closeSideStores()
        setStorageJobsStopped(false)
    }
})

it.each([
    [new Error('The local and PostgreSQL version histories differ. Sensitive details'), false],
    [new Error('Connection terminated unexpectedly'), true],
    [new Error('Query read timeout'), true],
    [Object.assign(new Error('canceling statement due to user request'), { code: '57014' }), false],
    [Object.assign(new Error('Sensitive details'), { code: '57P01' }), true]
] as const)('keeps storage startup diagnostics safe and identifies transient failures (%s)', async (error, retryable) => {
    process.env.DATABASE_TYPE = 'postgres'
    const { dataSource } = fakeDataSource()
    const load = async () => ({
        startStorageUpgrade: async () => {
            throw error
        }
    })
    const failed = registerAppStoreSource(dataSource, console, load)
    await expect(failed).rejects.toMatchObject({ code: 'STORAGE_START_FAILED', retryable })
    await expect(failed).rejects.not.toThrow('Sensitive details')
    if (!retryable) await expect(failed).rejects.toThrow(/verify|backup/i)
})

it('latches a transport error from an active query before the socket end event', async () => {
    const { client, dataSource } = reservedConnection()
    const session = await makeAppStoreSource(dataSource).session()
    const notify = jest.fn()
    session.onLost(notify)
    client.query.mockRejectedValueOnce(new Error('Connection terminated unexpectedly'))
    await expect(session.execute('SELECT 1')).rejects.toThrow()
    expect(notify).toHaveBeenCalledTimes(1)
    client.emit('end')
    expect(notify).toHaveBeenCalledTimes(1)
    session.release()
})

it.each(['upgrade', 'rollback'] as const)('defers startup until %s finishes, including after a failed attempt', async (action) => {
    process.env.DATABASE_TYPE = 'postgres'
    const { dataSource } = fakeDataSource()
    const start = jest.fn()
    const owner = {
        paused: jest.fn(() => true),
        jobsPaused: () => false,
        failure: () => null,
        close: jest.fn(),
        transition: jest
            .fn()
            .mockRejectedValueOnce(new Error('interrupted'))
            .mockImplementation(async () => owner.paused.mockReturnValue(false))
    }
    try {
        await registerAppStoreSource(dataSource, console, async () => ({ startStorageUpgrade: async () => owner }))
        whenStorageReady(start)
        await expect(changeSideStores(action)).rejects.toMatchObject({ status: 503 })
        expect(start).not.toHaveBeenCalled()
        await changeSideStores(action)
        await changeSideStores('check-stop')
        expect(start).toHaveBeenCalledTimes(1)
    } finally {
        await closeSideStores()
    }
})

it('resumes deferred ownership checks after maintenance and cancels the timer on close', async () => {
    jest.useFakeTimers()
    process.env.DATABASE_TYPE = 'postgres'
    const { dataSource } = fakeDataSource()
    const query = jest.fn()
    dataSource.transaction = (work: any) => work({ query })
    let paused = true
    const owner = {
        paused: () => paused,
        jobsPaused: () => false,
        failure: () => null,
        validateWriter: jest.fn(),
        close: jest.fn(),
        transition: async () => {
            paused = false
        }
    }
    try {
        await registerAppStoreSource(dataSource, console, async () => ({ startStorageUpgrade: async () => owner }))
        await reconcileInterruptedWork(dataSource, 100)
        await jest.advanceTimersByTimeAsync(100)
        expect(query).not.toHaveBeenCalled()
        await changeSideStores('upgrade')
        expect(owner.validateWriter).toHaveBeenCalledTimes(1)
        await jest.advanceTimersByTimeAsync(100)
        expect(owner.validateWriter).toHaveBeenCalledTimes(2)
        await closeSideStores()
        await jest.advanceTimersByTimeAsync(500)
        expect(owner.validateWriter).toHaveBeenCalledTimes(2)
    } finally {
        await closeSideStores()
        jest.useRealTimers()
    }
})

it('checks the reserved owner on the job transaction after the write and before commit', async () => {
    process.env.DATABASE_TYPE = 'postgres'
    const calls: string[] = []
    const manager = { query: async (sql: string) => calls.push(sql) }
    const source = {
        transaction: async (work: any) => {
            await work(manager)
            calls.push('commit')
        }
    } as any
    const owner = {
        validateWriter: async (query: any) => {
            await query('check')
            throw new Error('lost')
        },
        close: jest.fn()
    }
    try {
        await registerAppStoreSource(source, console, async () => ({ startStorageUpgrade: async () => owner }))
        await expect(writeStorageJob(source, (db) => db.query('write'))).rejects.toThrow('lost')
        expect(calls).toEqual(['write', 'check'])
    } finally {
        await closeSideStores()
    }
})
