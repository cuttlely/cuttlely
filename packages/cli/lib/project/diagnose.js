import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { CliError } from '../remote.js'
import { components } from './components.js'
import { patch } from './edits.js'
import { validateSecrets } from './safety.js'

// Bind a report to local content, independent of indentation. A server draftHash
// may describe a credential-resolved, stamped definition and is never a substitute.
export const baseDigest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

const actions = {
    route_failed: 'Compare the selected route with the specialist roster, routing summaries and default specialist.',
    specialist_failed:
        'Inspect this step’s specialist, its model connection and attached tool references. Reproduce the failure in a draft check.',
    tool_failed: 'Check this step’s tool inputs and approved bindings. Confirm access separately before a retry.',
    interrupted: 'Inspect the latest run status before retrying any action.',
    cancelled: 'Confirm why the run stopped and whether any tools completed before requesting another run.',
    validation_failed: 'Run project inspect on the matching design. Resolve the first invalid field or connection and check again.',
    incomplete: 'Obtain a terminal check or trace before inferring a cause.',
    evaluation_failed:
        'Compare the failed case with its expected answer. Check role routing and instructions, then rerun the same evaluation.',
    evaluation_error: 'Check that the evaluator can score this case. Repeat the check after resolving the evaluator error.',
    replay_error: 'Check model availability, credential references and tool access before retrying the case.',
    check_incomplete: 'Wait for the complete check receipt. Inspect the latest revisions before retrying.',
    stale_check: 'Inspect the current draft and repeat the check on the exact revision you intend to edit.',
    dashflow_refresh_failed: 'Check source availability and inspect refresh results in the authorized workspace.',
    dashflow_source_binding: 'Compare source keys, tested hashes and columns with the authorized workspace inventory.',
    dashflow_invalid_design: 'Inspect the dashboard against its schema. Verify unique card IDs, layout and matching bindings.',
    invalid_layout: 'Check the affected position and dimensions against the local schema, preserving source bindings.',
    invalid_route: 'Inspect the roster and match the default specialist to one unique specialist name.',
    invalid_connection: 'Compare the edge handles with the selected output and input ports. Match the corresponding instance reference.',
    invalid_instructions: 'Check the instructions and prompt fields on this node against its component definition.',
    invalid_project: 'Use project inspect and the matching schema to locate the invalid setting. Check the component with project nodes.',
    invalid_credentials: 'Confirm that the named credential and its type exist in the authorized workspace.',
    forbidden: 'Confirm the exact target and required grants with its owner before retrying.',
    timeout: 'Inspect the current run or check by ID before starting another one.',
    unknown: 'Obtain the structured check, trace or project inspect result. No supported failure code identified the cause.'
}

function codeFor(code) {
    if (typeof code !== 'string' || code.length > 64) return 'unknown'
    const key = code.toLowerCase()
    if (key === 'permission_denied') return 'forbidden'
    if (['dashflow_stale_check', 'dashflow_stale_revision', 'conflict'].includes(key)) return 'stale_check'
    return Object.hasOwn(actions, key) ? key : 'unknown'
}

// Paths, messages and suggested repairs can contain arbitrary text. Retain
// only known structural locations and produce guidance from static text.
function issueHint(issue) {
    const path = typeof issue?.path === 'string' && issue.path.length < 128 ? issue.path : ''
    if (/^nodes\[\d+\]\.data\.inputs\.(specialistName|defaultSpecialist|routingSummary)$/.test(path)) return { code: 'invalid_route', path }
    if (/^nodes\[\d+\]\.data\.inputs\.(instructions|humanMessagePrompt|systemMessagePrompt|template)$/.test(path))
        return { code: 'invalid_instructions', path }
    if (
        /^edges(\[\d+\](\.(id|source|target|sourceHandle|targetHandle))?)?$/.test(path) ||
        /^nodes\[\d+\]\.data\.inputs\.(chatModel|specialists|attached|model|memory|fallbackModel|chatPromptTemplate|inputModeration|prompt|outputParser)$/.test(
            path
        )
    )
        return { code: 'invalid_connection', path }
    if (/^nodes\[\d+\]\.position$/.test(path)) return { code: 'invalid_layout', path }
    if (/^(template\.)?cards\[\d+\]\.(id|x|y|height|width|page|title|kind)$/.test(path)) return { code: 'dashflow_invalid_design', path }
    if (/^bindings\[\d+\]\.(source|id|valueField|labelField|seriesField|columns)$/.test(path))
        return { code: 'dashflow_source_binding', path }
    if (/^nodes\[\d+\]\.data\.(credential|inputs\.FLOWISE_CREDENTIAL_ID)$/.test(path)) return { code: 'invalid_credentials', path }
    return { code: 'invalid_project' }
}

const payload = (report) => report?.data ?? report
const list = (value) => (Array.isArray(value) ? value : [])
const count = (value) => Number.isSafeInteger(value) && value >= 0

export function diagnose(report) {
    const data = payload(report) ?? {}
    const digest = typeof data.baseDigest === 'string' && /^[a-f0-9]{64}$/.test(data.baseDigest) ? data.baseDigest : undefined
    const issues = list(data.issues)
    const failures = list(data.failures)
    const hints = issues.slice(0, 30).map(issueHint)
    for (const entry of failures.slice(0, 30)) {
        const code = codeFor(entry?.code)
        if (count(entry?.caseIndex)) hints.push({ code, caseIndex: entry.caseIndex })
        else if (count(entry?.step)) hints.push({ code, step: entry.step })
        else hints.push({ code })
    }
    const primary = codeFor(data.code ?? report?.error?.code)
    if (!hints.length && primary !== 'unknown') hints.push({ code: primary })
    const stopped = ['queued', 'running', 'stale', 'stopped', 'pending', 'cancelled'].includes(data.status)
    const missingScores = data.status === 'passed' && data.kind !== 'DASHFLOW' && (!completeScores(data) || !data.passed)
    const missingSteps = data.status === 'succeeded' && (!count(data.route?.steps) || !Array.isArray(data.specialists))
    const incomplete = stopped || missingScores || missingSteps || (data.completed !== undefined && data.total !== data.completed)
    if (incomplete && !hints.length) {
        const code = data.status === 'stale' ? 'stale_check' : data.status === 'cancelled' ? 'cancelled' : 'incomplete'
        hints.push({ code })
    }
    // Anchor counts scores per evaluator, but total counts cases. A threshold
    // may pass even when a particular case failed.
    const thresholdPass = data.status === 'passed' && !data.errored && failures.every((f) => f?.code === 'evaluation_failed')
    const failed =
        data.valid === false ||
        ['failed', 'completed_with_errors'].includes(data.status) ||
        data.verdict === 'failed' ||
        report?.ok === false ||
        issues.length ||
        (!thresholdPass && (failures.length || (count(data.failed) && data.failed > 0))) ||
        (count(data.errored) && data.errored > 0)
    const passed =
        data.valid === true ||
        ['passed', 'succeeded'].includes(data.status) ||
        (data.status === 'done' &&
            data.verdict === 'passed' &&
            count(data.total) &&
            data.total > 0 &&
            data.total === data.passed &&
            data.failed === 0 &&
            data.errored === 0)
    const status = incomplete ? 'incomplete' : failed ? 'failed' : passed ? 'passed' : 'unknown'
    if (!hints.length && status !== 'passed') hints.push({ code: 'unknown' })
    const suggestions = hints.slice(0, 30).map((hint) => ({ ...hint, action: actions[hint.code] }))

    const repairable = Boolean(digest && status === 'failed' && !passed && repairEvidence(report, data, primary))
    return { status, repairable, ...(digest ? { baseDigest: digest } : {}), suggestions }
}

// Trace output, partial replays and infrastructure failures can guide review,
// but they never qualify a file for correction.
function repairEvidence(report, data, primary) {
    const { command } = report ?? {}
    if (data.runId !== undefined || data.route !== undefined || data.specialists !== undefined || data.errored) return false
    if (['stale_check', 'timeout', 'interrupted', 'forbidden', 'incomplete', 'cancelled'].includes(codeFor(report?.error?.code)))
        return false
    const failures = list(data.failures)
    if (data.valid === false) {
        if ((command && command !== 'project inspect') || data.status !== undefined || failures.length || data.code) return false
        const issues = list(data.issues)
        return (
            issues.length > 0 &&
            issues.every((issue) => !['invalid_credentials', 'dashflow_source_binding', 'invalid_project'].includes(issueHint(issue).code))
        )
    }
    if ((command && command !== 'project check' && command !== 'project test') || data.status !== 'failed') return false
    if (data.kind === 'DASHFLOW') return primary === 'dashflow_invalid_design' && !failures.length
    if (data.code && primary !== 'evaluation_failed') return false
    return failures.length > 0 && completeScores(data)
}

function completeScores(data) {
    const { failures } = data
    return (
        Array.isArray(failures) &&
        data.errored === 0 &&
        Boolean(data.failed) === Boolean(failures.length) &&
        count(data.total) &&
        data.total > 0 &&
        data.total === data.completed &&
        count(data.failed) &&
        failures.length <= data.failed &&
        count(data.passed) &&
        count(data.passed + data.failed) &&
        (data.passed + data.failed) % data.total === 0 &&
        new Set(failures.map((f) => f?.caseIndex)).size === failures.length &&
        failures.every((f) => f?.code === 'evaluation_failed' && count(f.caseIndex) && f.caseIndex < data.total)
    )
}

function allowed(value, op, declarations) {
    if (op?.op === 'test') return true
    if (typeof op?.path !== 'string') return false
    const path = op.path
    const scalar = op.op === 'remove' || typeof op.value === 'string' || Number.isFinite(op.value)
    if (/^\/(template\/)?cards\/\d+\/(title|width|height|x|y|page)$/.test(path)) return scalar
    if (/^\/nodes\/\d+\/position\/(x|y)$/.test(path)) return scalar
    if (/^\/edges\/\d+\/(source|sourceHandle|target|targetHandle|id)$/.test(path)) return scalar
    const match = /^\/nodes\/(\d+)\/data\/inputs\/(\w+)$/.exec(path)
    if (!match) return false
    const node = value.nodes?.[match[1]]?.data
    const field = match[2]
    const declared = declarations.get(node?.name)
    if (!declared || !Object.hasOwn(declared.inputs, field)) return false
    const text = op.op === 'remove' || (typeof op.value === 'string' && !/\{\{|\$vars\b/i.test(op.value))
    if (node?.name === 'harnessChief' && ['instructions', 'defaultSpecialist'].includes(field)) return text
    if (node?.name === 'harnessSpecialist' && ['specialistName', 'instructions', 'routingSummary'].includes(field)) return text
    if (['chatPromptTemplate', 'conversationChain'].includes(node?.name) && ['systemMessagePrompt', 'humanMessagePrompt'].includes(field))
        return text
    if (node?.name === 'promptTemplate' && field === 'template') return text
    // Only allow existing typed inputs to receive Studio instance references.
    if (!declared.inputAnchors.some((pin) => pin.name === field)) return false
    const ref = (v) => typeof v === 'string' && /^\{\{[A-Za-z0-9_-]+\.data\.instance\}\}$/.test(v)
    return op.op === 'remove' || op.value === '' || ref(op.value) || (Array.isArray(op.value) && op.value.every(ref))
}

// save is the same local, exclusive writer used by project patch. It clears
// approvals, checks the final document and rejects an invalid graph before I/O.
export async function repair(value, report, ops, save) {
    const diagnosis = diagnose(report)
    const kind = Array.isArray(value?.nodes)
        ? value.nodes.some((n) => ['harnessChief', 'harnessSpecialist'].includes(n?.data?.name))
            ? 'HARNESS'
            : 'CHATFLOW'
        : 'DASHFLOW'
    if (!diagnosis.repairable || (payload(report).kind !== undefined && payload(report).kind !== kind)) {
        throw new CliError(
            'invalid_repair',
            'Supply a failed inspection or completed evaluation for this project with its local base digest.'
        )
    }
    if (diagnosis.baseDigest !== baseDigest(value))
        throw new CliError('stale_report', 'The local file has changed. Inspect or check this version again.', 5)
    // Canvas metadata can be edited by hand. A forged input anchor must never
    // turn a protected setting into an editable connection.
    const declarations = new Map(components(kind).map(({ name, example }) => [name, example.data]))
    if (!Array.isArray(ops) || validateSecrets(ops).length || !ops.every((op) => allowed(value, op, declarations))) {
        throw new CliError(
            'invalid_repair',
            'Limit repairs to role or prompt instructions, routing, existing Studio connections and layout.'
        )
    }
    const candidate = structuredClone(value)
    patch(candidate, ops)
    if (isDeepStrictEqual(value, candidate)) throw new CliError('invalid_repair', 'Supply a patch that changes the candidate.')
    const result = await save(candidate)
    return { ...result, baseDigest: diagnosis.baseDigest, requiresRecheck: true, diagnosis }
}
