import { ChildProcess, execFileSync } from 'child_process'
import { channel } from 'diagnostics_channel'
import fs from 'fs'

let terminating = false
export function markTerminating() {
    terminating = true
}

// Track even detached and unreferenced helpers, including runtime session recovery.
const children = new Set<ChildProcess>()
channel('child_process').subscribe((event) => {
    const child = (event as { process: ChildProcess }).process
    children.add(child)
    child.once('close', () => children.delete(child))
})

// A disappearing process or a failed lookup must not block the remaining kills or the exit.
function bestEffort<T>(action: () => T): T | undefined {
    try {
        return action()
    } catch {
        return undefined
    }
}

function descendants(pid: number) {
    // Capture the tree before killing parents and losing their child links.
    const tree = new Set([pid])
    if (process.platform === 'linux') {
        // The slim runtime may lack ps. Check every thread because any of them can spawn a child.
        for (const parent of tree) {
            const tasks = `/proc/${parent}/task`
            for (const tid of bestEffort(() => fs.readdirSync(tasks)) ?? []) {
                const list = bestEffort(() => fs.readFileSync(`${tasks}/${tid}/children`, 'utf8'))
                for (const id of list?.match(/\d+/g) ?? []) tree.add(Number(id))
            }
        }
    } else {
        const rows = execFileSync('/bin/ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8', timeout: 1000 })
            .trim()
            .split('\n')
            .map((row) => row.trim().split(/\s+/).map(Number))
        for (const parent of tree) {
            for (const [id, ppid] of rows) if (ppid === parent) tree.add(id)
        }
    }
    tree.delete(pid)
    return tree
}

export function exitAfterCoordinatorLoss(): never {
    for (const child of children) {
        const { pid } = child
        if (!pid || pid <= 1 || child.exitCode !== null || child.signalCode !== null) continue
        if (process.platform === 'win32') {
            bestEffort(() => execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', timeout: 1000 }))
        } else {
            const nested = bestEffort(() => descendants(pid))
            // Only target a group led by this child. Its PID cannot be the server's pre-existing group ID.
            bestEffort(() => process.kill(-pid, 'SIGKILL'))
            for (const id of nested ?? []) {
                if (id > 1) bestEffort(() => process.kill(id, 'SIGKILL'))
            }
        }
        bestEffort(() => child.kill('SIGKILL'))
    }
    process.exit(terminating ? 0 : 77)
}

export function connectionFailure(error: unknown): boolean {
    const { code, message, retryable } = (error ?? {}) as { code?: string; message?: string; retryable?: boolean }
    return (
        retryable === true ||
        /^(08...|57P0[123]|53300|ECONNRESET|ECONNREFUSED|EPIPE|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH)$/.test(code || '') ||
        /^(Connection terminated|Connection ended|timeout exceeded when trying to connect|Query read timeout)/i.test(message || '')
    )
}

export function retryRecoveryBoot(error: unknown, unopened = false) {
    if (process.env.CUTTLELY_COORDINATOR_RECOVERY !== '1') return
    const { code, status, coordinatorBusy } = (error ?? {}) as { code?: string; status?: number; coordinatorBusy?: boolean }
    if (status === 409) {
        if (!coordinatorBusy) return
        const marker = process.env.CUTTLELY_COORDINATOR_BUSY_FILE
        if (marker) fs.writeFileSync(marker, 'busy', { flag: 'wx' })
    } else if (!unopened && code !== 'STORAGE_START_FAILED' && !connectionFailure(error)) return
    exitAfterCoordinatorLoss()
}
