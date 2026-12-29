import type { ChildProcess } from 'child_process'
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

export function exitAfterCoordinatorLoss(): never {
    for (const child of children) {
        try {
            if (child.pid && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
        } catch {
            // An already exiting child must never prevent the owner from exiting.
        }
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
