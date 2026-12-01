import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { ownedDraftSource, publishedCanvasSource } from '../canvas-ownership.mjs'
import { HarnessError } from '../errors.mjs'
import { managedUploadActor } from '../prediction-files.mjs'
import { bundledExecutorCommand, bundledExecutorSelected } from './native-bundled-executor.mjs'

const program = readFileSync(new URL('./managed-files/offline_worker.py', import.meta.url), 'utf8')
const maxFile = 256 * 1024
const maxInput = 6 * 1024 * 1024
const maxReply = 7 * 1024 * 1024
const inputPath = /^(?:uploads|output)\/[A-Za-z0-9][A-Za-z0-9 ._-]{0,119}$/
const imageDigest = /^(?:sha256:[a-f0-9]{64}|[a-z0-9][a-z0-9._:/-]*@sha256:[a-f0-9]{64})$/
const workerUnavailable = () => new HarnessError('native_worker_unavailable', 'The offline execution worker is unavailable.')
const workerTimedOut = () => new HarnessError('native_worker_timeout', 'The offline execution worker reached its time limit.')
let active = 0

export function offlineWorkerReady() {
    return bundledExecutorSelected() || imageDigest.test(process.env.CUTTLELY_NATIVE_WORKER_IMAGE || '')
}

export function offlineWorkerGrantSource(context, role, setting) {
    if (!context.checkRole || context.replay || !role?.name) return undefined
    const options = context.moduleOptions?.flowOptions
    const caller = options?.nestedFlowCaller
    const authority = options?.harnessCaller
    if (
        options?.nestedFlowDepth !== 0 ||
        !managedUploadActor(caller) ||
        caller.via !== authority?.via ||
        caller.apiKeyId !== authority.apiKeyId
    )
        return undefined
    const roster = context.roster
    if (!roster || (roster.tryId && roster.tryOwner !== managedUploadActor(caller))) return undefined
    const raw = process.env[setting]
    const automatic =
        raw === undefined &&
        bundledExecutorSelected() &&
        ['CUTTLELY_NATIVE_OFFLINE_PYTHON', 'CUTTLELY_NATIVE_OFFLINE_TERMINALS'].includes(setting) &&
        roster.specialists?.includes(role) &&
        (setting === 'CUTTLELY_NATIVE_OFFLINE_PYTHON' ? role.codeExecution === true : role.shell === true)
    const draft = automatic && ownedDraftSource(roster)
    if (draft && (caller.via !== 'session' || draft.owner !== managedUploadActor(caller))) return undefined
    const published = draft
        ? { workspaceId: draft.workspaceId, chatflowId: draft.chatflowId, createdAt: draft.revision, updatedAt: draft.revision }
        : roster.tryId
        ? publishedCanvasSource(roster, { livePrediction: !automatic })
        : roster
    if (!published?.workspaceId || !published.chatflowId || !published.createdAt) return undefined
    if (
        !roster.tryId &&
        caller.via === 'api_key' &&
        (authority.harnessIds?.[context.name] !== published.chatflowId || options.expectedHarnessChatflowId !== published.chatflowId)
    )
        return undefined
    if (automatic) return published
    if (!raw || raw.length > 32768) return undefined
    let grants
    try {
        grants = JSON.parse(raw)
    } catch {
        return undefined
    }
    if (!Array.isArray(grants)) return undefined
    const matches = grants.filter(
        (grant) =>
            grant &&
            Object.keys(grant).length === 4 &&
            grant.workspaceId === published.workspaceId &&
            grant.flowId === published.chatflowId &&
            grant.generation === published.createdAt &&
            grant.role === role.name
    )
    if (matches.length !== 1) return undefined
    return published
}

export function hasOfflineWorkerGrant(context, role, setting) {
    if (!offlineWorkerGrantSource(context, role, setting)) return false
    context.assertNativeAuthority()
    return true
}

function safeFiles(files, outputOnly = false) {
    if (!files || typeof files !== 'object' || Array.isArray(files)) throw workerUnavailable()
    const entries = Object.entries(files)
    if (entries.length > 16) throw workerUnavailable()
    for (const [name, data] of entries) {
        if (!inputPath.test(name) || (outputOnly && !name.startsWith('output/')) || typeof data !== 'string' || data.length > maxFile * 2)
            throw workerUnavailable()
        const bytes = Buffer.from(data, 'base64')
        if (bytes.length > maxFile || bytes.toString('base64') !== data) throw workerUnavailable()
    }
    return Object.fromEntries(entries)
}

function dockerCommand(executable, args, { input = '', timeout, signal, limit = maxReply }) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(signal.reason)
            return
        }
        const child = spawn(executable, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
        let size = 0
        const chunks = []
        let failure
        function stop(cause) {
            failure ??= cause
            child.kill('SIGKILL')
        }
        const onAbort = () => stop(signal.reason)
        const timer = setTimeout(() => stop(workerTimedOut()), timeout)
        signal?.addEventListener('abort', onAbort, { once: true })
        if (signal?.aborted) onAbort()
        child.on('error', () => {
            failure ??= workerUnavailable()
        })
        child.stdout.on('data', (chunk) => {
            size += chunk.length
            if (size > limit) stop(workerUnavailable())
            else chunks.push(chunk)
        })
        child.stdin.on('error', () => {})
        child.on('close', (status) => {
            clearTimeout(timer)
            signal?.removeEventListener('abort', onAbort)
            if (failure) reject(failure)
            else resolve({ status, output: Buffer.concat(chunks).toString('utf8') })
        })
        child.stdin.end(input)
    })
}

function validatedResponse(stdout) {
    let reply
    try {
        reply = JSON.parse(stdout)
    } catch {
        throw workerUnavailable()
    }
    if (reply?.error === 'native_worker_busy')
        throw new HarnessError('native_worker_busy', 'The offline execution worker is busy. Retry shortly.')
    if (
        !reply ||
        !Number.isInteger(reply.exitCode) ||
        reply.exitCode < 0 ||
        reply.exitCode > 255 ||
        typeof reply.stdout !== 'string' ||
        !Number.isInteger(reply.stdoutBytesTotal) ||
        reply.stdoutBytesTotal < 0 ||
        reply.stdoutBytesTotal > maxFile ||
        typeof reply.stderr !== 'string' ||
        typeof reply.timedOut !== 'boolean'
    )
        throw workerUnavailable()
    if (reply.timedOut) throw workerTimedOut()
    return {
        exitCode: reply.exitCode,
        stdout: reply.stdout,
        stdoutBytesTotal: reply.stdoutBytesTotal,
        stderr: reply.stderr,
        files: safeFiles(reply.files, true)
    }
}

export function acquireOfflineWorkerSlot(signal) {
    signal?.throwIfAborted()
    if (active >= 4) throw new HarnessError('native_worker_busy', 'The offline execution worker is busy. Retry shortly.')
    active += 1
    let released = false
    return () => {
        if (released) return
        released = true
        active -= 1
    }
}

export function offlineWorkerContainer(name, program, mode = 'run') {
    if (!offlineWorkerReady()) throw workerUnavailable()
    if (bundledExecutorSelected()) return bundledExecutorCommand(mode)
    const executable = process.env.CUTTLELY_NATIVE_WORKER_DOCKER || 'docker'
    const image = process.env.CUTTLELY_NATIVE_WORKER_IMAGE
    return {
        executable,
        args: [
            'run',
            '--rm',
            '--interactive',
            '--init',
            '--name',
            name,
            '--pull=never',
            '--network=none',
            '--ipc=none',
            '--read-only',
            '--cap-drop=ALL',
            '--security-opt=no-new-privileges',
            '--user=65532:65532',
            '--pids-limit=32',
            '--cpus=1',
            '--memory=128m',
            '--memory-swap=128m',
            '--ulimit=nofile=64:64',
            '--ulimit=core=0:0',
            '--log-driver=none',
            '--tmpfs',
            '/work:rw,noexec,nosuid,nodev,size=16m,mode=1777',
            '--tmpfs',
            '/tmp:rw,noexec,nosuid,nodev,size=4m,mode=1777',
            '--entrypoint',
            '/usr/local/bin/python3',
            image,
            '-I',
            '-S',
            '-B',
            '-c',
            program
        ]
    }
}

export async function removeOfflineWorker(executable, name) {
    // Closing the bundled client's connection cancels the job. The root broker
    // retires its uid and reaps all descendants before reusing the physical slot.
    if (executable === '/usr/bin/python3') return
    try {
        await dockerCommand(executable, ['rm', '-f', name], { timeout: 6000, limit: 4096 })
    } catch {
        // The guest has its own finite lifetime and removes itself on exit.
    }
}

export async function runOfflineWorker({ language, source, files, timeoutMs = 10000, signal }) {
    signal?.throwIfAborted()
    if (!offlineWorkerReady()) throw workerUnavailable()
    if (
        !['python', 'shell'].includes(language) ||
        typeof source !== 'string' ||
        !source.trim() ||
        source.includes('\0') ||
        Buffer.byteLength(source) > 32768 ||
        !Number.isInteger(timeoutMs) ||
        timeoutMs < 100 ||
        timeoutMs > 30000
    )
        throw new HarnessError('native_unsupported', 'Provide a bounded command or code cell for the offline worker.')
    const input = JSON.stringify({ language, source, files: safeFiles(files), timeoutMs })
    if (Buffer.byteLength(input) > maxInput) throw workerUnavailable()
    const name = 'cuttlely-offline-' + randomUUID()
    const { executable, args } = offlineWorkerContainer(name, program)
    const release = acquireOfflineWorkerSlot(signal)
    try {
        const { status, output } = await dockerCommand(executable, args, { input: input + '\n', timeout: timeoutMs + 8000, signal })
        if (status !== 0) throw workerUnavailable()
        signal?.throwIfAborted()
        return validatedResponse(output)
    } finally {
        try {
            await removeOfflineWorker(executable, name)
        } finally {
            release()
        }
    }
}
