import { createHash } from 'node:crypto'
import path from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { HarnessError } from '../errors.mjs'
import { matchesTurnType, TURN_BINARY_FILE, TURN_FILE_LIMITS, TURN_FILE_TYPES, TURN_IMAGE_LIMITS, TURN_IMAGE_TYPES } from '../images.mjs'
import { checkoutOfflinePython } from './native-offline-python-continuity.mjs'
import { openOfflinePythonSession } from './native-offline-python-session.mjs'
import { hasOfflineWorkerGrant, offlineWorkerReady } from './native-offline-worker.mjs'
import { workerSlots } from './native-worker-slots.mjs'
import { bundledExecutorSelected } from './native-bundled-executor.mjs'

const maxSourceBytes = 32 * 1024
const maxWorkerFileBytes = 256 * 1024
const maxWorkerFiles = 16
const maxStdoutBytes = 50_000
const maxCapturedWorkerStdout = 32_768
const maxStderrBytes = 10_000
const inputPath = /^uploads\/[A-Za-z0-9][A-Za-z0-9 ._-]{0,119}$/
const outputPath = /^output\/[A-Za-z0-9][A-Za-z0-9 ._-]{0,119}$/
const unsupported = () => new HarnessError('native_unsupported', 'Supply non-empty Python source and an optional boolean reset flag.')

function reportedText(text, maximum) {
    const bytes = Buffer.from(text)
    return {
        text: stripVTControlCharacters(bytes.subarray(0, maximum).toString('utf8')).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, ''),
        total: bytes.length,
        captured: Math.min(bytes.length, maximum)
    }
}

// The Cuttlely grant binds the operation to the current signed turn and saved
// role. The worker owns process isolation and accepts no model-supplied host options.
export function openOfflinePython(
    context,
    specialist,
    { ready = offlineWorkerReady, granted = hasOfflineWorkerGrant, run, openSession = openOfflinePythonSession } = {}
) {
    if (
        specialist?.codeExecution !== true ||
        (specialist.shell && !bundledExecutorSelected()) ||
        specialist.browser ||
        specialist.pinFirst ||
        specialist.trustedOutputs?.length ||
        !granted(context, specialist, 'CUTTLELY_NATIVE_OFFLINE_PYTHON') ||
        !ready()
    )
        return null

    const signal = context.workSignal
    const turns = workerSlots(1, 16, 'The offline Python delegation is busy.')
    const uploads = Object.create(null)
    const stateful = !run
    let inputFailure
    let uploadCount = 0
    for (const [key, digest] of context.checkedUploadDigests || []) {
        if (!inputPath.test(key)) continue
        const data = context.managedUploads?.[key]
        if (++uploadCount > maxWorkerFiles || (typeof data === 'string' && Buffer.byteLength(data, 'base64') > maxWorkerFileBytes)) {
            inputFailure = new HarnessError('native_unsupported', 'Offline Python accepts up to 16 verified files, each at most 256 KiB.')
            break
        }
        const bytes = typeof data === 'string' && Buffer.from(data, 'base64')
        if (!bytes || bytes.toString('base64') !== data || createHash('sha256').update(bytes).digest('hex') !== digest) {
            inputFailure = new HarnessError('upload_changed', 'The admitted upload could not be verified. Send the file again.', 409)
            break
        }
        uploads[key] = data
    }
    let sessionUploads = uploads
    let scratch = Object.create(null)
    let priorFiles = Object.create(null)
    let session, lease, lost, closed
    let checkedOut = false
    let transferred = false
    let successful = false
    let executionCount = 0
    let totalCells = 0

    function check() {
        signal?.throwIfAborted()
        context.assertNativeAuthority()
        if (closed) throw new HarnessError('native_worker_unavailable', 'The offline Python delegation has ended.')
    }

    async function discard() {
        const active = session
        session = undefined
        executionCount = 0
        scratch = Object.create(null)
        priorFiles = Object.create(null)
        successful = false
        await active?.close()
    }

    async function restore() {
        if (checkedOut || !stateful) return false
        lease = await checkoutOfflinePython(context, specialist, uploads)
        checkedOut = true
        const state = lease?.state
        if (state) {
            session = state.session
            sessionUploads = state.uploads
            executionCount = state.executionCount
            scratch = state.files
            priorFiles = state.files
        }
        return lease?.reset === true
    }

    function validate(name, args) {
        check()
        if (
            name !== 'execute_code' ||
            !args ||
            typeof args !== 'object' ||
            Array.isArray(args) ||
            Object.keys(args).some((key) => !['code', 'reset'].includes(key)) ||
            typeof args.code !== 'string' ||
            !args.code.trim() ||
            args.code.includes('\0') ||
            Buffer.byteLength(args.code) > maxSourceBytes ||
            (Object.hasOwn(args, 'reset') && typeof args.reset !== 'boolean')
        )
            throw unsupported()
        if (inputFailure) throw inputFailure
    }

    const api = {
        tools: [
            {
                type: 'function',
                function: {
                    name: 'execute_code',
                    description:
                        'Run Python with the standard library and packages preinstalled in the worker image in an offline workspace. Verified inputs are under uploads/. Use at most 16 files of 256 KiB each.' +
                        (stateful
                            ? ' Variables, functions and files can continue in this signed chat on the same worker. Kernels expire after idle time and have a 32-cell lifetime. Reset starts a new kernel with the original inputs.'
                            : ' Each call starts a fresh interpreter. Successful flat files under output/ persist for this delegation. Reset clears them.') +
                        (specialist.fileAccess
                            ? ' Save artifacts under output/ to attach them to the chat. PNG and JPEG appear inline. Other formats are downloads.'
                            : '') +
                        (Object.keys(uploads).length ? ' Verified inputs: ' + JSON.stringify(Object.keys(uploads)) : ''),
                    parameters: {
                        type: 'object',
                        properties: { code: { type: 'string', maxLength: maxSourceBytes }, reset: { type: 'boolean' } },
                        required: ['code'],
                        additionalProperties: false
                    }
                }
            }
        ],
        validate,
        async execute(name, args, shellRequest) {
            if (shellRequest && (!bundledExecutorSelected() || !specialist.shell)) throw unsupported()
            validate(name, args)
            await turns.acquire(signal)
            try {
                check()
                const started = performance.now()
                let result, reused, reset
                try {
                    const replaced = await restore()
                    check()
                    reset = replaced || Boolean(args.reset && (session || lost || Object.keys(scratch).length))
                    if (args.reset) {
                        await discard()
                        lost = false
                        check()
                    }
                    reused = Boolean(stateful && executionCount)
                    if (stateful) {
                        if (lost)
                            throw new HarnessError(
                                'native_worker_unavailable',
                                'The offline Python kernel ended. Use reset to start again.'
                            )
                        if (totalCells >= 32)
                            throw new HarnessError('tool_limit', 'The offline Python delegation reached its 32-cell limit.')
                        session ??= openSession({ files: sessionUploads, ...(lease ? {} : { signal }) })
                        totalCells += 1
                        result = await session.execute(args.code, { signal, ...shellRequest })
                    } else {
                        result = await run({
                            language: 'python',
                            source: args.code,
                            files: { ...uploads, ...scratch },
                            timeoutMs: 20_000,
                            signal
                        })
                    }
                    check()
                    if (stateful || result.exitCode === 0) {
                        if (Object.keys(sessionUploads).length + Object.keys(result.files).length > maxWorkerFiles)
                            throw new HarnessError(
                                'native_unsupported',
                                'Keep no more than 16 verified inputs and output files in this delegation.'
                            )
                        scratch = result.files
                    }
                    executionCount += 1
                    successful = result.exitCode === 0
                } catch (error) {
                    if (session) {
                        lost = true
                        await discard()
                    }
                    throw error
                }
                if (shellRequest) return result
                const stdout = reportedText(result.stdout, maxStdoutBytes)
                if (Number.isSafeInteger(result.stdoutBytesTotal) && result.stdoutBytesTotal >= 0) {
                    stdout.total = result.stdoutBytesTotal
                    stdout.captured = Math.min(stdout.total, stdout.captured, maxCapturedWorkerStdout)
                }
                const stderr = reportedText(result.stderr, maxStderrBytes)
                const error = result.exitCode === 0 ? undefined : `Python exited with status ${result.exitCode}.`
                const output = stdout.text + (stderr.text ? '\n--- stderr ---\n' + stderr.text : '')
                return JSON.stringify({
                    status: error ? 'error' : 'success',
                    output,
                    exit_code: result.exitCode,
                    tool_calls_made: 0,
                    duration_seconds: Math.round((performance.now() - started) / 10) / 100,
                    kernel: {
                        mode: stateful ? 'session' : 'stateless',
                        reused,
                        execution_count: stateful ? executionCount : 1,
                        state_reset: reset
                    },
                    stdout_truncated: stdout.total > stdout.captured,
                    stdout_bytes_captured: stdout.captured,
                    stdout_bytes_total: stdout.total,
                    stdout_bytes_omitted: stdout.total - stdout.captured,
                    ...(error && { error })
                })
            } finally {
                turns.release()
            }
        },
        async runShell(request) {
            request.signal?.throwIfAborted()
            return api.execute('execute_code', { code: request.source }, { language: 'shell', timeoutMs: request.timeoutMs })
        },
        complete() {
            if (!lease || !session || !successful || lost) return
            check()
            lease.complete({ session, executionCount, uploads: sessionUploads, files: scratch })
            transferred = true
        },
        async close() {
            closed = true
            if (transferred) return
            lease?.discard()
            await discard()
        },
        confirmedInlineTotal: () => undefined,
        generatedFiles() {
            check()
            if (!specialist.fileAccess) return []
            const artifacts = []
            let images = 0
            let files = 0
            for (const [filename, base64] of Object.entries(scratch)) {
                if (!outputPath.test(filename) || (lease && priorFiles[filename] === base64)) continue
                const name = filename.slice('output/'.length)
                if (name.includes('..')) continue
                const extension = path.extname(name).toLowerCase()
                const image = TURN_IMAGE_TYPES[extension]
                const kind = image || TURN_FILE_TYPES[extension] || TURN_BINARY_FILE
                if (image ? images >= TURN_IMAGE_LIMITS.count : files >= TURN_FILE_LIMITS.count) continue
                if (typeof base64 !== 'string' || base64.length > Math.ceil(maxWorkerFileBytes / 3) * 4) continue
                const bytes = Buffer.from(base64, 'base64')
                if (bytes.length > maxWorkerFileBytes || bytes.toString('base64') !== base64 || !matchesTurnType(kind.type, bytes)) continue
                artifacts.push({ name, ...kind, base64, bytes: bytes.length, specialist: specialist.name, mtime: Date.now() })
                if (image) images += 1
                else files += 1
            }
            return artifacts
        }
    }
    return api
}
