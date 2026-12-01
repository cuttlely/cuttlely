import { statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Host-only transport. Neither the canvas nor tool arguments choose a socket,
// executable, image, filesystem, uid or sandbox option.
export function bundledExecutorReady() {
    if (process.platform !== 'linux' || process.env.CUTTLELY_NATIVE_EXECUTOR === 'off') return false
    const endpoint = process.env.CUTTLELY_NATIVE_EXECUTOR_SOCKET
    if (!endpoint || !path.isAbsolute(endpoint) || endpoint.length > 100) return false
    try {
        const directory = statSync(path.dirname(endpoint))
        const socket = statSync(endpoint)
        return directory.uid === 0 && !(directory.mode & 0o022) && socket.isSocket()
    } catch {
        return false
    }
}

export function bundledExecutorSelected() {
    return !process.env.CUTTLELY_NATIVE_WORKER_IMAGE && bundledExecutorReady()
}

export function bundledExecutorCommand(mode) {
    if (!['run', 'python'].includes(mode) || !bundledExecutorSelected()) throw new Error('Bundled executor unavailable')
    return {
        executable: '/usr/bin/python3',
        args: [
            '-I',
            '-B',
            fileURLToPath(new URL('./managed-files/executor_client.py', import.meta.url)),
            process.env.CUTTLELY_NATIVE_EXECUTOR_SOCKET,
            mode
        ]
    }
}
