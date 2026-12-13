import fs from 'fs'
import path from 'path'
import vm from 'vm'
import ts from 'typescript'

// Exercise the real listener's startup statements without booting a database,
// gateway or HTTP listener. The other startup services are inert stand-ins.
const source = ts.createSourceFile('index.ts', fs.readFileSync(path.join(__dirname, 'index.ts'), 'utf8'), ts.ScriptTarget.Latest, true)
let startup = ''
function findStartup(node: ts.Node) {
    if (ts.isBlock(node)) {
        const start = node.statements.findIndex((statement) => statement.getText(source) === 'harnessesService.startHarnessRuntime()')
        if (start >= 0)
            startup = node.statements
                .slice(start)
                .map((statement) => statement.getText(source))
                .join('\n')
    }
    ts.forEachChild(node, findStartup)
}
findStartup(source)

describe('listener Hermes warm-up scheduling', () => {
    afterEach(() => jest.useRealTimers())

    test.each([false, true])('bundled profiles enabled: %s', async (bundled) => {
        expect(startup).not.toBe('')
        jest.useFakeTimers()
        const warmHarnesses = jest.fn()
        const interval = jest.fn(setInterval)
        const health = jest.fn()
        vm.runInNewContext(ts.transpileModule(startup, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, {
            harnessesService: { startHarnessRuntime: jest.fn(), warmHarnesses },
            preparesBundledProfiles: () => bundled,
            etlService: { resumeEtlRuns: jest.fn() },
            startHarnessSchedulerIfReady: jest.fn(),
            startDashflowScheduler: jest.fn(),
            serverApp: {},
            flowVersionsService: { startGithubSync: jest.fn() },
            process: { env: {} },
            fetch: health,
            setInterval: interval
        })
        expect(warmHarnesses).toHaveBeenCalledTimes(bundled ? 1 : 0)
        expect(interval).toHaveBeenCalledTimes(bundled ? 1 : 0)
        await jest.advanceTimersByTimeAsync(24 * 5 * 60000)
        expect(warmHarnesses).toHaveBeenCalledTimes(bundled ? 25 : 0)
        expect(health).not.toHaveBeenCalled()
        jest.clearAllTimers()
    })
})
