import { creationIdentity, creationUnconfirmed, postOnce } from '../release.js'
import { validateSecrets } from './safety.js'
import { CliError } from '../remote.js'
import { baseDigest, diagnose } from './diagnose.js'
import { load, review } from './index.js'

const hash = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const uuid = (value) => typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value)
const invalid = () => {
    throw new CliError('invalid_response', 'Unexpected project response. Inspect the current state before retrying.')
}
function revisions(live, draft) {
    if (!hash(live) || !(draft === null || hash(draft)))
        throw new CliError('invalid_revision', 'Use the live and draft hashes from project plan. Use none for an absent draft.')
    return { expectLive: live, expectDraft: draft }
}
function receipt(doc, action, origin, kind, id) {
    const data = doc?.data
    const start = action === 'test'
    const created = doc?.command === 'project create' && uuid(data?.requestId) && typeof data.created === 'boolean'
    const resumable = action === 'check' && doc?.ok === false && data?.status === 'running'
    if (
        !(doc?.ok === true || resumable) ||
        data?.server !== origin ||
        data.kind !== kind ||
        data.id !== id ||
        !hash(data.baseDigest) ||
        !hash(data.liveRevision) ||
        !hash(data.draftHash) ||
        (start
            ? (doc.command !== 'project apply' && !created) || data.liveChanged !== false || data.checkId !== undefined
            : !['project test', 'project check'].includes(doc.command) ||
              !uuid(data.checkId) ||
              (kind !== 'DASHFLOW' && !validScores(data)) ||
              !(data.status === 'passed' || (action === 'check' && data.status === 'running')))
    ) {
        throw new CliError(
            'invalid_receipt',
            start
                ? 'Use the JSON project create or apply receipt for this target and server.'
                : 'Use a matching JSON project test or check receipt. Deploy requires a passed check.'
        )
    }
    return data
}
const count = (n) => Number.isSafeInteger(n) && n >= 0
const metric = (n) => (n === null || count(n) ? n : invalid())
const text = (s) => (typeof s === 'string' && s.length > 0 && s.length <= 255 && !/[\p{Cc}\p{Cf}]/u.test(s) ? s : invalid())
const list = (v) => (Array.isArray(v) ? v : invalid())
function discovery({ credentials, models, sources, harness }, requireHarness = false) {
    return {
        harness: harness === undefined ? undefined : text(harness),
        credentialChoices: list(credentials).map(({ name, credentialName }) => ({
            name: text(name),
            credentialName: text(credentialName)
        })),
        models: list(models).map(({ name, label, credentialNames, modelNames }) => ({
            name: text(name),
            label: text(label),
            credentialNames: list(credentialNames).map(text),
            modelNames: list(modelNames).map(text)
        })),
        sources: list(sources).map(({ key, name, hash: sourceHash, columns, params, harness }) => ({
            ...(requireHarness ? { harness: text(harness) } : {}),
            key: text(key),
            name: text(name),
            hash: hash(sourceHash) ? sourceHash : invalid(),
            columns: list(columns).map(({ name, type }) => ({ name: text(name), type: text(type) })),
            params: list(params).map(({ name, type, required }) => ({
                name: text(name),
                type: text(type),
                required: typeof required === 'boolean' ? required : invalid()
            }))
        }))
    }
}
async function catalog(ctx, kind, path) {
    const row = await ctx.json(await ctx.request(path))
    if (row?.kind !== kind) invalid()
    const ids = new Set()
    const nodes = list(row.nodes).map(({ name, label, example }) => {
        const id = text(example?.id)
        if (ids.has(id) || example.data?.id !== id || example.data.name !== name || validateSecrets(example).length) invalid()
        ids.add(id)
        return { name: text(name), label: text(label), example }
    })
    return { kind, server: ctx.origin, ...discovery(row, kind === 'DASHFLOW'), nodes }
}

async function create(ctx, kind, path) {
    const { name, requestId } = creationIdentity(ctx.flags)
    // Match Native's saved roster and reserved draft profile names before sending a write.
    if (kind === 'HARNESS' && (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(name) || /^(?:try[a-f0-9]{8,32}|tryx[a-f0-9]{16})$/i.test(name)))
        throw new CliError(
            'usage',
            'Use a Harness name of up to 64 characters starting with a letter. Use letters, digits, underscores and hyphens. Avoid reserved draft names.'
        )
    const definition = await load(ctx.flags.file)
    const design = review(definition, kind)
    if (kind === 'DASHFLOW' && (design.format === 'layout' || !design.cards))
        throw new CliError('invalid_project', 'Bind at least one card to an approved source from project catalog.')
    const digest = baseDigest(definition)
    return postOnce(
        ctx,
        path,
        { name, definition, requestId },
        (row, status) => {
            if (
                ![200, 201].includes(status) ||
                row?.kind !== kind ||
                !uuid(row.id) ||
                row.requestId !== requestId ||
                typeof row.created !== 'boolean' ||
                row.liveChanged !== false ||
                !hash(row.liveRevision) ||
                !hash(row.draftHash) ||
                row.baseDigest !== digest ||
                row.checkId !== undefined
            )
                return
            const { id, created, liveRevision, draftHash } = row
            return { kind, id, server: ctx.origin, requestId, created, liveRevision, draftHash, baseDigest: digest, liveChanged: false }
        },
        (status) => creationUnconfirmed(status, { kind, requestId })
    )
}
function trace({ runId, status, durationMs, route, specialists, failures, tokens }) {
    const stage = ({ status, ms }) => ({
        status: [
            'queued',
            'pending',
            'running',
            'succeeded',
            'done',
            'completed',
            'failed',
            'skipped',
            'cancelled',
            'interrupted',
            'timeout',
            'unknown'
        ].includes(status)
            ? status
            : invalid(),
        ms: metric(ms)
    })
    const step = ({ name, ...details }) => ({
        name: name === null || (typeof name === 'string' && /^[A-Za-z_][A-Za-z0-9_-]{0,120}$/.test(name)) ? name : invalid(),
        ...stage(details)
    })
    if (!['succeeded', 'queued', 'running', 'failed', 'completed_with_errors', 'cancelled'].includes(status)) invalid()
    return {
        runId,
        status,
        durationMs: metric(durationMs),
        route: { ...stage(route), steps: metric(route.steps) },
        specialists: list(specialists).map((s) => ({ ...step(s), tools: list(s.tools).map(step) })),
        tokens: { prompt: metric(tokens.prompt), completion: metric(tokens.completion) },
        failures: list(failures).map(({ code, step }) => {
            if (
                ![
                    'route_failed',
                    'specialist_failed',
                    'tool_failed',
                    'timeout',
                    'validation_failed',
                    'cancelled',
                    'interrupted',
                    'incomplete'
                ].includes(code)
            )
                invalid()
            return { code, step: step === undefined ? undefined : metric(step) }
        })
    }
}
function validScores({ total, completed, passed, failed, errored, failures, status }, previous) {
    if (
        ![total, completed, passed, failed, errored].every(count) ||
        !total ||
        completed > total ||
        !Array.isArray(failures) ||
        (previous?.total !== undefined && (previous.total !== total || previous.completed > completed))
    )
        return false
    for (const item of failures) {
        if (
            !['evaluation_failed', 'evaluation_error', 'replay_error', 'check_incomplete'].includes(item?.code) ||
            !((count(item.caseIndex) && item.caseIndex < total) || (item.caseIndex === -1 && item.code === 'check_incomplete'))
        )
            return false
    }
    // A threshold can allow failed scores. A pass still requires complete coverage
    // by an integral number of evaluators, with no execution or scoring errors.
    return (
        status !== 'passed' ||
        (completed === total &&
            passed > 0 &&
            !errored &&
            Number.isSafeInteger(passed + failed) &&
            (passed + failed) % total === 0 &&
            failures.length <= failed &&
            new Set(failures.map((f) => f.caseIndex)).size === failures.length &&
            failures.every((f) => f.code === 'evaluation_failed') &&
            Boolean(failed) === Boolean(failures.length))
    )
}
export async function remoteProject(ctx) {
    const { command, flags, args, origin: server } = ctx
    const action = command.slice('project '.length)
    const kind = flags.kind.toUpperCase()
    if (!['HARNESS', 'CHATFLOW', 'DASHFLOW'].includes(kind)) throw new CliError('invalid_project', 'Choose HARNESS, CHATFLOW or DASHFLOW.')
    const prefix = '/projects/' + kind.toLowerCase() + '/'
    if (action === 'catalog') return catalog(ctx, kind, prefix + 'catalog')
    if (action === 'create') return create(ctx, kind, prefix + 'create')
    const id = args[0].toLowerCase()
    const identity = { kind, id, server }
    if (['lifecycle', 'archive', 'restore', 'delete'].includes(action)) {
        if (kind !== 'DASHFLOW') throw new CliError('invalid_project', 'Choose DASHFLOW for dashboard lifecycle commands.')
        if (action === 'delete' && flags.yes !== true)
            throw new CliError('usage', 'Pass --yes to permanently delete this archived dashboard.')
        const revision = flags.revision === undefined ? undefined : Number(flags.revision)
        if (action !== 'lifecycle' && (!Number.isSafeInteger(revision) || revision < 1 || String(revision) !== String(flags.revision)))
            throw new CliError('usage', 'Use the numeric revision from project lifecycle.')
        const path = prefix + id + (action === 'lifecycle' ? '/lifecycle' : action === 'delete' ? '' : '/archive')
        const body = action === 'lifecycle' ? undefined : action === 'delete' ? { revision } : { revision, archived: action === 'archive' }
        const method = action === 'lifecycle' ? undefined : action === 'delete' ? 'DELETE' : undefined
        const data = await ctx.json(await ctx.request(path, { body, method }))
        if (action === 'delete') {
            if (data?.id !== id || data.deleted !== true) invalid()
            return { ...identity, deleted: true }
        }
        if (data?.id !== id || typeof data.title !== 'string' || typeof data.archived !== 'boolean' || !Number.isSafeInteger(data.revision))
            invalid()
        return { ...identity, title: data.title, archived: data.archived, revision: data.revision }
    }
    const request = async (path, body, method) => {
        const data = await ctx.json(await ctx.request(prefix + id + '/' + path, { body, method }))
        if (data?.kind !== kind || data.id !== id) invalid()
        if (!['trace', 'discover'].includes(action) && (!hash(data.liveRevision) || !(data.draftHash === null || hash(data.draftHash))))
            invalid()
        return data
    }
    if (action.startsWith('contract-')) {
        if (kind !== 'HARNESS') throw new CliError('invalid_project', 'Choose a private HARNESS for contracts.')
        return (await import('./contract.js')).remoteContract(action, identity, flags, request)
    }
    if (action === 'discover') return { ...identity, ...discovery(await request('discovery')) }
    if (action === 'trace') {
        const runId = flags['run-id']
        if (kind !== 'HARNESS' || !/^run_[a-zA-Z0-9-]{8,80}$/.test(runId))
            throw new CliError('invalid_run', 'Use a Harness and an owned run ID.')
        const data = await request('trace/' + runId)
        if (data.runId !== runId || !Array.isArray(data.specialists) || !Array.isArray(data.failures)) invalid()
        const projection = trace(data)
        return { ...identity, ...projection, diagnosis: diagnose(projection) }
    }
    if (action === 'state') {
        const { liveRevision, draftHash } = await request('state')
        return { ...identity, liveRevision, draftHash }
    }
    if (action === 'plan' || action === 'apply') {
        const definition = await load(flags.file)
        review(definition, kind)
        const plan = action === 'plan'
        const data = plan
            ? await request('plan', { definition })
            : await request(
                  'draft',
                  { definition, ...revisions(flags['expect-live'], flags['expect-draft'] === 'none' ? null : flags['expect-draft']) },
                  'PUT'
              )
        if ((kind !== 'DASHFLOW' || data.baseDigest !== undefined) && data.baseDigest !== baseDigest(definition)) invalid()
        if (plan ? typeof data.changed !== 'boolean' : data.liveChanged !== false || !data.draftHash) invalid()
        return {
            ...identity,
            liveRevision: data.liveRevision,
            draftHash: data.draftHash,
            baseDigest: baseDigest(definition),
            changed: data.changed,
            ...(plan ? { readOnly: true } : { liveChanged: false })
        }
    }
    const prior = receipt(await load(flags.receipt), action, server, kind, id)
    const expect = revisions(prior.liveRevision, prior.draftHash)
    let checkId = prior.checkId
    if (action === 'deploy') {
        const data = await request('publish', { ...expect, checkId })
        if (
            data.liveChanged !== true ||
            data.checkId !== checkId ||
            (kind === 'DASHFLOW'
                ? data.draftHash !== prior.draftHash
                : data.publishedHash !== prior.draftHash ||
                  data.draftHash !== null ||
                  typeof data.version !== 'string' ||
                  !/^[0-9a-f]{40}$/.test(data.version))
        )
            invalid()
        const { liveRevision, draftHash, publishedHash, version, historyRefreshPending } = data
        if (kind === 'DASHFLOW') return { ...identity, checkId, liveRevision, draftHash, liveChanged: true }
        if (historyRefreshPending !== undefined && historyRefreshPending !== true) invalid()
        return { ...identity, checkId, liveRevision, draftHash, publishedHash, version, historyRefreshPending, liveChanged: true }
    }
    let latest
    for (;;) {
        let result
        try {
            result = checkId ? await request('checks/' + checkId) : await request('checks', expect)
        } catch (error) {
            if (latest && error instanceof CliError) error.details.data = latest
            throw error
        }
        const { status, liveRevision, draftHash } = result
        if (!uuid(result.checkId) || (checkId && checkId !== result.checkId) || !['running', 'passed', 'failed', 'stale'].includes(status))
            invalid()
        checkId = result.checkId
        if (status === 'stale' || draftHash !== prior.draftHash || liveRevision !== prior.liveRevision)
            throw new CliError('stale_check', 'The checked version changed. Plan again before any write.', 5, {
                data: { ...identity, checkId, status: 'stale', code: 'stale_check' }
            })
        latest = checkResult(result, latest ?? prior, {
            ...identity,
            liveRevision,
            draftHash,
            checkId,
            baseDigest: prior.baseDigest,
            status
        })
        latest.diagnosis = diagnose(latest)
        if (status === 'failed')
            throw new CliError('check_failed', 'Draft check failed. Review the diagnosis before editing.', 5, { data: latest })
        if (status === 'passed' || !flags.wait) return latest
        try {
            await ctx.sleep(1500)
        } catch {
            throw new CliError('interrupted', 'Use project check to resume polling.', 2, { data: latest })
        }
    }
}

function checkResult(result, previous, base) {
    if (base.kind === 'DASHFLOW') {
        if (result.code !== undefined && result.code !== 'DASHFLOW_REFRESH_FAILED') invalid()
        if (base.status === 'passed' && result.code) invalid()
        return { ...base, code: result.code }
    }
    if (!validScores(result, previous)) invalid()
    const { total, completed, passed, failed, errored, failures } = result
    return { ...base, total, completed, passed, failed, errored, failures: failures.map(({ caseIndex, code }) => ({ caseIndex, code })) }
}
