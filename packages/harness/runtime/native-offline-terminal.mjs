import { createHash } from 'node:crypto'
import { extname } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { HarnessError } from '../errors.mjs'
import { matchesTurnType, TURN_FILE_LIMITS, TURN_FILE_TYPES } from '../images.mjs'
import { redactSecrets } from '../trace.mjs'
import { openBackgroundShell } from './native-background-shell.mjs'
import { offlineWorkerGrantSource, offlineWorkerReady, runOfflineWorker } from './native-offline-worker.mjs'
import { bundledExecutorSelected } from './native-bundled-executor.mjs'
import { publishedCanvasSource } from '../canvas-ownership.mjs'

const setting = 'CUTTLELY_NATIVE_OFFLINE_TERMINALS'
const maxSourceBytes = 32 * 1024
const maxFiles = 16
const maxFileBytes = 256 * 1024
const maxSeconds = 30
const name = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,119}$/
const uploadPath = /^uploads\/[A-Za-z0-9][A-Za-z0-9 ._-]{0,119}$/
const outputPath = /^output\/[A-Za-z0-9][A-Za-z0-9 ._-]{0,119}$/
const argsAllowed = new Set(['command', 'workdir', 'timeout', 'background', 'pty'])
const unsupported = () =>
    new HarnessError(
        'native_unsupported',
        'Use a shell command of at most 32 KiB in the offline workspace. Set timeout to 1–30 seconds and workdir within /work.'
    )

function workDirectory(workdir) {
    if (workdir === undefined || ['', '.', './', '/work', '/work/'].includes(workdir)) return ''
    if (typeof workdir !== 'string' || workdir.length > 256) throw unsupported()
    const relative = workdir.replace(/^(?:\/work\/|\.\/)/, '').replace(/\/$/, '')
    if (!relative.split('/').every((part) => name.test(part))) throw unsupported()
    return relative
}

function plan(args, backgroundAvailable) {
    if (
        !args ||
        typeof args !== 'object' ||
        Array.isArray(args) ||
        Object.keys(args).some((key) => !argsAllowed.has(key)) ||
        typeof args.command !== 'string' ||
        !args.command.trim() ||
        args.command.includes('\0') ||
        Buffer.byteLength(args.command) > maxSourceBytes ||
        (args.pty !== undefined && args.pty !== false) ||
        (args.background !== undefined && (typeof args.background !== 'boolean' || (!backgroundAvailable && args.background)))
    )
        throw unsupported()
    const seconds = args.timeout === undefined ? maxSeconds : args.timeout
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > maxSeconds) throw unsupported()
    const directory = workDirectory(args.workdir)
    const source = directory ? `cd -- '/work/${directory}' || exit\n${args.command}` : args.command
    if (Buffer.byteLength(source) > maxSourceBytes) throw unsupported()
    return { source, timeoutMs: seconds * 1000, background: args.background === true }
}

function checkedUploads(context) {
    const uploads = Object.create(null)
    for (const [path, digest] of context.checkedUploadDigests || []) {
        if (!uploadPath.test(path)) continue
        const base64 = context.managedUploads?.[path]
        if (typeof base64 !== 'string' || base64.length > Math.ceil(maxFileBytes / 3) * 4) continue
        const bytes = Buffer.from(base64, 'base64')
        if (bytes.length > maxFileBytes || bytes.toString('base64') !== base64) continue
        if (createHash('sha256').update(bytes).digest('hex') === digest) uploads[path] = base64
    }
    if (Object.keys(uploads).length > maxFiles)
        throw new HarnessError('native_unsupported', 'Attach up to 16 files for one offline terminal turn.')
    return uploads
}

function stdoutForModel(stdout, stderr) {
    const output = [stdout.trimEnd(), stderr.trimEnd()].filter(Boolean).join('\n').trim()
    // Guest output is arbitrary text. Keep ANSI and credential-shaped strings out of the model transcript.
    return redactSecrets(stripVTControlCharacters(output).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, ''))
}

export function openOfflineTerminal(context, role, { ready = offlineWorkerReady, run = runOfflineWorker, sharedFiles = false } = {}) {
    if (
        role?.shell !== true ||
        role.browser ||
        (!bundledExecutorSelected() &&
            (role.codeExecution ||
                role.fileAccess ||
                role.modules?.length ||
                role.mcpServers?.length ||
                role.playbooks?.length ||
                role.preset)) ||
        role.pinFirst ||
        role.trustedOutputs?.length ||
        !ready()
    )
        return null
    const enrolled = offlineWorkerGrantSource(context, role, setting)
    if (!enrolled) return null
    context.assertNativeAuthority()

    const uploads = checkedUploads(context)
    let outputs = Object.create(null)
    function assertEnrolled() {
        if (!offlineWorkerGrantSource(context, role, setting))
            throw new HarnessError('forbidden', 'The offline terminal grant changed during this turn.')
    }

    function assertCurrent() {
        context.workSignal?.throwIfAborted()
        context.assertNativeAuthority()
        assertEnrolled()
    }

    // A live prediction can release its physical Try after dispatch. Its signed
    // actor and saved publication witness remain the authority for the job.
    const published = Boolean(context.roster.tryId && publishedCanvasSource(context.roster, { livePrediction: true }))
    const signal = published ? context.clientSignal : context.workSignal
    const backgroundShell =
        !sharedFiles &&
        (!context.roster.tryId || published) &&
        openBackgroundShell(context, role, enrolled, {
            assertCurrent,
            assertRunning: published
                ? () => {
                      signal?.throwIfAborted()
                      assertEnrolled()
                  }
                : assertCurrent,
            signal,
            formatOutput: stdoutForModel
        })
    return {
        processTool: backgroundShell?.tool,
        manageProcess: backgroundShell?.execute,
        tool: {
            type: 'function',
            function: {
                name: 'terminal',
                description: [
                    'Run a shell command or script in this turn’s offline workspace at /work.',
                    ...(sharedFiles ? ['This terminal shares uploads and output/ files with execute_code in this role.'] : []),
                    ...(backgroundShell
                        ? [
                              'Set background=true to start a bounded job. Use process_manage with its session ID. Read the job result from the final log.'
                          ]
                        : []),
                    'Use ordinary shell syntax including pipelines and redirects. Save files for subsequent calls or chat delivery under output/.',
                    'Each command starts a fresh process. It retains output/ files for this delegation. Other files and shell variables are temporary.',
                    'Verified uploads up to 256 KiB: ' + JSON.stringify(Object.keys(uploads))
                ].join(' '),
                parameters: {
                    type: 'object',
                    properties: {
                        command: { type: 'string', maxLength: maxSourceBytes },
                        timeout: { type: 'integer', minimum: 1, maximum: maxSeconds },
                        workdir: { type: 'string' },
                        background: backgroundShell ? { type: 'boolean' } : { type: 'boolean', enum: [false] },
                        pty: { type: 'boolean', enum: [false] }
                    },
                    required: ['command'],
                    additionalProperties: false
                }
            }
        },
        validate(args) {
            assertCurrent()
            plan(args, Boolean(backgroundShell))
        },
        async execute(args) {
            assertCurrent()
            const { source, timeoutMs, background } = plan(args, Boolean(backgroundShell))
            const request = {
                language: 'shell',
                source,
                files: { ...uploads, ...outputs },
                timeoutMs
            }
            if (background) return backgroundShell.start((signal) => run({ ...request, signal }))
            const result = await run({ ...request, signal: context.workSignal })
            assertCurrent()
            if (result.exitCode === 0) {
                const saved = Object.entries(result.files).filter(([path]) => outputPath.test(path))
                if (saved.length + Object.keys(uploads).length > maxFiles)
                    throw new HarnessError('native_unsupported', 'Keep at most 16 uploads and output files in the offline workspace.')
                outputs = Object.fromEntries(saved)
            }
            return JSON.stringify({ output: stdoutForModel(result.stdout, result.stderr), exit_code: result.exitCode, error: null })
        },
        generatedFiles() {
            assertCurrent()
            if (sharedFiles) return []
            const generated = []
            for (const [path, base64] of Object.entries(outputs)) {
                if (generated.length >= TURN_FILE_LIMITS.count) break
                const kind = TURN_FILE_TYPES[extname(path).toLowerCase()]
                if (!kind) continue
                const bytes = Buffer.from(base64, 'base64')
                if (!matchesTurnType(kind.type, bytes)) continue
                generated.push({
                    ...kind,
                    name: path.slice('output/'.length),
                    base64,
                    bytes: bytes.length,
                    specialist: role.name,
                    mtime: Date.now()
                })
            }
            return generated
        }
    }
}
