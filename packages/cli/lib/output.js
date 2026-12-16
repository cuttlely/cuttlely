import { stripVTControlCharacters } from 'node:util'
import { CliError } from './remote.js'

// Apply the same boundary to every result, including streamed events and failure receipts.
const privateField =
    /^(?:authorization|auth|cookie|setcookie|password|passphrase|secret|clientsecret|sessiontoken|refreshtoken|accesstoken|idtoken|apikey|bearer|credentials?|headers|stack|stacktrace|agentflowexecuteddata|base64|runfilereceipt|flowdata|toolinput|tooloutput)$/i
function clean(value, key, depth = 0) {
    if (depth > 48) throw new CliError('invalid_response', 'The server response is too deeply nested.')
    if (typeof value === 'string') {
        const s = key ? value.replaceAll(key, () => '[redacted]') : value
        return s
            .replace(/\bBearer\s+[^\s"',]+/gi, 'Bearer [redacted]')
            .replace(/([?&](?:token|key|api_key|signature|access_token|x-amz-signature)=)[^&\s]+/gi, '$1[redacted]')
    }
    if (!value || typeof value !== 'object') return value
    if (Array.isArray(value)) return value.map((v) => clean(v, key, depth + 1))
    return Object.fromEntries(
        Object.entries(value)
            .filter(([name]) => !privateField.test(name.replace(/[-_]/g, '')))
            .map(([name, v]) => [key && name === key && key.length >= 8 ? '[redacted]' : name, clean(v, key, depth + 1)])
    )
}

function human({ ok, command, data, error }) {
    if (!ok) return [error.message, data?.runId && 'Run ID ' + data.runId].filter(Boolean).join('\n')
    if (command === 'agent-guide') return data.guide?.trimEnd() ?? 'Wrote ' + data.path
    if (command === 'capabilities') return data.commands.map((c) => c.name + '  ' + c.flags.map((f) => '--' + f).join(' ')).join('\n')
    if (command === 'doctor')
        return 'Ready · ' + data.server + ' · Cuttlely ' + data.version + '\nBearer verified. Resource access depends on the selected flow.'
    if (command === 'run' && typeof data.text === 'string') return data.text
    if (command.startsWith('harness ')) {
        return [data.harness, data.runId, data.status].filter(Boolean).join(' · ') + (data.result?.text ? '\n' + data.result.text : '')
    }
    return JSON.stringify(data, null, 2)
}
export function render(payload, format, write, key) {
    const safe = clean(payload, key)
    if (format === 'text') {
        // Preserve line breaks and tabs, suppress terminal commands and bidi overrides.
        write(stripVTControlCharacters(human(safe)).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, ''))
    } else write(JSON.stringify(safe))
}

export function outputError({ command, cause, format, out, err, key, signal }) {
    const failure = cause instanceof CliError ? cause : new CliError('unexpected_error', 'Unable to complete this command.')
    const { status, retryable = false, data } = failure.details
    const error = { code: failure.code.toLowerCase(), message: failure.message, status, retryable }
    let exit = failure.exit
    if (signal.aborted) {
        const timedOut = signal.reason === 'timeout'
        error.code = timedOut ? 'timeout' : 'interrupted'
        error.message =
            (timedOut ? 'Deadline reached.' : 'Interrupted.') + ' Remote work may still be running. Check its status before retrying.'
        if (command === 'flow apply') error.message += ' Run flow plan and inspect the current draft before another write.'
        if (command === 'flow create' || command === 'flow import')
            error.message += ' Keep the original --request-id and identical inputs for recovery.'
        if (command === 'flow publish' || command === 'deploy')
            error.message += ' Review Live and version history before another publication.'
        exit = timedOut ? 2 : 130
    }
    const payload = { ok: false, command, error, data }
    const write = format === 'text' ? err : out
    try {
        render(payload, format, write, key)
    } catch {
        render({ ok: false, command, error }, format, write, key)
    }
    return exit
}
