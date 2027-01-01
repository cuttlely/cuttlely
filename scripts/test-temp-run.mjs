import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import testTemp from './test-temp.cjs'

// The supervisor owns the root while every test subprocess inherits its temp
// location. Linux also adopts detached descendants before acknowledging cleanup;
// other platforms retain process-group cleanup where the OS supports it.
export async function runWithTestTemp(command, args, { env = process.env, cwd = process.cwd(), parent } = {}) {
    const scope = testTemp.createTestTempScope(parent)
    let child
    let interrupted
    let killTimer
    let preserveRoot = false
    const subreaper = process.platform === 'linux'
    const handlers = new Map()
    const signalGroup = (signal) => {
        if (!child?.pid) return false
        try {
            if (process.platform === 'win32') return child.kill(signal)
            process.kill(-child.pid, signal)
            return true
        } catch (error) {
            if (error.code !== 'ESRCH') throw error
            return false
        }
    }
    const retireGroup = async () => {
        if (process.platform === 'win32' || !signalGroup(0)) return
        signalGroup('SIGTERM')
        const deadline = performance.now() + 2000
        while (signalGroup(0) && performance.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 25))
        if (signalGroup(0)) signalGroup('SIGKILL')
    }
    try {
        const executable = subreaper ? '/usr/bin/python3' : command
        const arguments_ = subreaper
            ? ['-I', '-B', fileURLToPath(new URL('./test-temp-process.py', import.meta.url)), command, ...args]
            : args
        child = spawn(executable, arguments_, {
            cwd,
            env: { ...env, ...scope.environment },
            stdio: subreaper ? ['inherit', 'inherit', 'inherit', 'pipe'] : 'inherit',
            detached: process.platform !== 'win32'
        })
        let acknowledgement = ''
        if (subreaper)
            child.stdio[3]?.on('data', (chunk) => {
                acknowledgement = (acknowledgement + chunk).slice(-16)
            })
        for (const signal of ['SIGINT', 'SIGTERM']) {
            const handler = () => {
                if (interrupted) return
                interrupted = signal
                signalGroup(signal)
                killTimer = setTimeout(() => signalGroup('SIGKILL'), subreaper ? 7000 : 2000)
            }
            handlers.set(signal, handler)
            process.on(signal, handler)
        }
        const result = await new Promise((resolve, reject) => {
            child.once('error', reject)
            child.once('close', (code, signal) => resolve({ code, signal }))
        })
        preserveRoot = subreaper && acknowledgement !== 'clean\n'
        if (preserveRoot) throw new Error('Test supervision did not confirm descendant cleanup; the owned temporary root was preserved.')
        return interrupted === 'SIGINT' ? 130 : interrupted === 'SIGTERM' ? 143 : result.code ?? 1
    } finally {
        // The leader can leave children behind on success or failure. Retire
        // only the session/process group created above before removing its root.
        if (!subreaper) await retireGroup()
        clearTimeout(killTimer)
        for (const [signal, handler] of handlers) process.removeListener(signal, handler)
        if (!preserveRoot) scope.cleanup()
    }
}
