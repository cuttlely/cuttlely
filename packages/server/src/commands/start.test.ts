jest.mock('../settings/bootstrap', () => ({ startState: { ignored: false, dir: 'settings', applied: [], problems: [] } }))
jest.mock('../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }))
jest.mock('../DataSource', () => ({ init: jest.fn() }))
jest.mock('../index', () => ({ setInitFailureHandler: jest.fn(), start: jest.fn(), getInstance: jest.fn() }))
jest.mock('../settings/applyWhenIdle', () => ({ startApplyWhenIdle: jest.fn() }))
jest.mock('../settings/safeboot', () => ({ finishStart: jest.fn() }))
jest.mock('../utils/appStoreSource', () => ({ setCoordinatorFailureListener: jest.fn() }))
jest.mock('../utils/launchEnvironment', () => ({ launchEnvironment: { CUTTLELY_SUPERVISED: '1', CUTTLELY_COORDINATOR_RECOVERY: '1' } }))

import Start from './start'
import * as Server from '../index'
import { finishStart } from '../settings/safeboot'
import { resetRestartRequest } from '../settings/restart'

afterEach(() => {
    resetRestartRequest()
    jest.restoreAllMocks()
    jest.useRealTimers()
})

it.each([
    ['stop', 76],
    ['stay', 77]
] as const)('a failed recovery start honors the safe boot outcome %s', async (outcome, expected) => {
    jest.useFakeTimers()
    const exit = jest.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('exit')
    })
    const error = Object.assign(new Error('offline'), { code: 'ECONNREFUSED' })
    jest.mocked(Server.getInstance).mockReturnValue({ initError: error, AppDataSource: { isInitialized: false } } as any)
    jest.mocked(finishStart).mockReturnValue(outcome)
    jest.mocked(Server.start).mockImplementation(async () => {
        await jest.mocked(Server.setInitFailureHandler).mock.calls.at(-1)![0]!()
    })
    const command = new Start([], {} as any)
    const result = command.run().catch((e) => {
        if (e === error) return command.catch(e)
        throw e
    })
    const check = expect(result).rejects.toThrow('exit')
    await jest.advanceTimersByTimeAsync(300)
    await check
    expect(exit).toHaveBeenCalledWith(expected)
})

it.each(['Connection terminated unexpectedly', 'unclassified initialization failure'])(
    'never listens after a failed recovery start with an open pool (%s)',
    async (message) => {
        const error = new Error(message)
        jest.mocked(Server.getInstance).mockReturnValue({ initError: error, AppDataSource: { isInitialized: true } } as any)
        jest.mocked(finishStart).mockReturnValue('stay')
        jest.mocked(Server.start).mockImplementation(async () => {
            await jest.mocked(Server.setInitFailureHandler).mock.calls.at(-1)![0]!()
        })
        await expect(new Start([], {} as any).run()).rejects.toBe(error)
    }
)
