import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { HarnessError } from '../errors.mjs'
import { managedUploadActor } from '../prediction-files.mjs'

const jobs = new Map()
const retentionMs = 120000
const maxJobs = 32
const maxJobsPerOwner = 8
const maxActivePerOwner = 2
const maxOutputChars = 8192
const sessionIdPattern = /^proc_[0-9a-f]{32}$/
const actions = ['list', 'poll', 'log', 'wait', 'kill', 'status', 'cancel']
const processArguments = new Set(['action', 'session_id', 'timeout'])
const invalidProcess = () => new HarnessError('native_unsupported', 'Specify a process action and its complete session ID.')

function ownerOf(context, role, source) {
    const owner = [
        context.name,
        source.workspaceId,
        source.chatflowId,
        source.createdAt,
        source.updatedAt ?? source.createdAt,
        managedUploadActor(context.moduleOptions.flowOptions.nestedFlowCaller),
        context.chatId,
        role.name
    ]
    return owner.every((part) => typeof part === 'string' && part.length > 0 && part.length <= 256) ? JSON.stringify(owner) : null
}

function isActive(job) {
    return job.status === 'running' || job.status === 'cancelling'
}

function remove(job) {
    clearTimeout(job.expiry)
    jobs.delete(job.id)
}

function makeRoom(owner) {
    const owned = [...jobs.values()].filter((job) => job.owner === owner)
    if (owned.filter(isActive).length >= maxActivePerOwner)
        throw new HarnessError('native_worker_busy', 'The background terminal is busy. Retry shortly.')
    const oldest = owned.length >= maxJobsPerOwner ? owned.find((job) => !isActive(job)) : undefined
    if (oldest) remove(oldest)
    if (jobs.size < maxJobs) return
    const completed = [...jobs.values()].find((job) => !isActive(job))
    if (!completed) throw new HarnessError('native_worker_busy', 'The background terminal is busy. Retry shortly.')
    remove(completed)
}

function stop(job) {
    if (!isActive(job)) return
    job.status = 'cancelling'
    job.controller.abort()
}

function summary(job, includeOutput = true) {
    return {
        session_id: job.id,
        status: job.status,
        exit_code: job.exitCode,
        ...(includeOutput && { output: job.output })
    }
}

async function waitForCompletion(job, milliseconds, signal) {
    const timer = new AbortController()
    try {
        await Promise.race([
            job.done,
            delay(milliseconds, undefined, { signal: signal ? AbortSignal.any([signal, timer.signal]) : timer.signal, ref: false })
        ])
    } finally {
        timer.abort()
    }
}

export function openBackgroundShell(context, role, source, { assertCurrent, assertRunning, signal, formatOutput }) {
    const owner = ownerOf(context, role, source)
    if (!owner) return null

    function lookup(args) {
        assertCurrent()
        if (
            !args ||
            typeof args !== 'object' ||
            Array.isArray(args) ||
            Object.keys(args).some((key) => !processArguments.has(key)) ||
            !actions.includes(args.action) ||
            (args.action === 'list'
                ? args.session_id !== undefined
                : typeof args.session_id !== 'string' || !sessionIdPattern.test(args.session_id)) ||
            (args.timeout !== undefined &&
                (args.action !== 'wait' || !Number.isInteger(args.timeout) || args.timeout < 1 || args.timeout > 30))
        )
            throw invalidProcess()
        if (args.action === 'list') return null
        const job = jobs.get(args.session_id)
        if (!job || job.owner !== owner || job.invalidated)
            throw new HarnessError('native_unsupported', 'No background process is available with that ID in this conversation.')
        return job
    }

    return {
        tool: {
            type: 'function',
            function: {
                name: 'process_manage',
                description: 'List, poll, read the final log, wait for, or stop background terminal jobs in this conversation.',
                parameters: {
                    type: 'object',
                    properties: {
                        action: { type: 'string', enum: actions },
                        session_id: { type: 'string', description: 'Complete ID from the terminal result. Required except for list.' },
                        timeout: { type: 'integer', minimum: 1, maximum: 30, description: 'Maximum seconds to wait.' }
                    },
                    required: ['action'],
                    additionalProperties: false
                }
            }
        },
        start(run) {
            makeRoom(owner)
            const job = {
                id: 'proc_' + randomUUID().replaceAll('-', ''),
                owner,
                controller: new AbortController(),
                status: 'running',
                output: '',
                exitCode: null
            }
            jobs.set(job.id, job)
            function invalidate() {
                job.invalidated = true
                stop(job)
            }
            function isCurrent() {
                if (job.controller.signal.aborted) return false
                try {
                    assertRunning()
                    return true
                } catch {
                    invalidate()
                    return false
                }
            }
            const timer = setInterval(isCurrent, 250)
            timer.unref()
            signal?.addEventListener('abort', invalidate, { once: true })
            job.done = Promise.resolve()
                .then(() => (isCurrent() ? run(job.controller.signal) : undefined))
                .then((result) => {
                    if (!isCurrent()) return
                    job.output = formatOutput(result.stdout, result.stderr).slice(-maxOutputChars)
                    job.exitCode = result.exitCode
                    job.status = 'exited'
                })
                .catch((error) => {
                    if (!isCurrent()) return
                    if (error?.code === 'native_worker_timeout') {
                        job.status = 'timed_out'
                        job.exitCode = 124
                    } else {
                        job.status = 'failed'
                        job.output = 'The offline background worker could not complete the command.'
                    }
                })
                .finally(() => {
                    clearInterval(timer)
                    signal?.removeEventListener('abort', invalidate)
                    if (job.invalidated) remove(job)
                    else job.expiry = setTimeout(() => remove(job), retentionMs).unref()
                    if (job.controller.signal.aborted) job.status = 'cancelled'
                })
            return JSON.stringify(summary(job))
        },
        async execute(args) {
            const job = lookup(args)
            if (!job)
                return JSON.stringify({
                    processes: [...jobs.values()].filter((job) => job.owner === owner && !job.invalidated).map((job) => summary(job, false))
                })
            if (args.action === 'kill' || args.action === 'cancel') stop(job)
            if (args.action === 'wait' && isActive(job)) await waitForCompletion(job, (args.timeout ?? 5) * 1000, context.workSignal)
            lookup(args)
            return JSON.stringify(summary(job))
        }
    }
}
