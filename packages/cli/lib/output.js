import { stripVTControlCharacters } from 'node:util'
import { CliError } from './remote.js'

// Apply the same boundary to every result, including streamed events and failure receipts.
const privateField =
    /^(?:authorization|auth|cookie|setcookie|password|passphrase|secret|clientsecret|sessiontoken|refreshtoken|accesstoken|idtoken|apikey|bearer|credentials?|headers|stack|stacktrace|agentflowexecuteddata|base64|runfilereceipt|flowdata|toolinput|tooloutput)$/i
function redactKeys(value, key) {
    const s = key ? value.replaceAll(key, () => '[redacted]') : value
    return s.replace(/ctu_(?:(?:live|test)_[0-9a-f]{16}|cli)_[A-Za-z0-9_-]{43}/g, '[redacted]')
}

// A model may echo an access key across several token frames. Keep only the
// potential key prefix between writes, even when metadata intervenes.
export function eventWriter(command, format, write, key) {
    let pending = ''
    const send = (event) => render({ command, event }, format, write, key)
    return (event) => {
        if (event.event !== 'token' || typeof event.data !== 'string') {
            if (pending && event.event === 'end') send({ event: 'token', data: pending })
            send(event)
            return
        }
        const text = redactKeys(pending + event.data, key)
        const tail = text.slice(-68).match(/(?:c|ct|ctu|ctu_[A-Za-z0-9_-]{0,64})$/)?.[0]
        let cut = text.length - (tail?.length || 0)
        if (key) {
            let i = text.indexOf(key[0], Math.max(0, text.length - key.length + 1))
            while (i >= 0 && i < cut && !key.startsWith(text.slice(i))) i = text.indexOf(key[0], i + 1)
            if (i >= 0) cut = Math.min(cut, i)
        }
        pending = text.slice(cut)
        if (cut) send({ ...event, data: text.slice(0, cut) })
    }
}

function clean(value, key, depth = 0) {
    if (depth > 48) throw new CliError('invalid_response', 'The server response is too deeply nested.')
    if (typeof value === 'string') {
        return redactKeys(value, key)
            .replace(/\bBearer\s+[^\s"',]+/gi, 'Bearer [redacted]')
            .replace(/([?&](?:token|key|api_key|signature|access_token|x-amz-signature)=)[^&\s]+/gi, '$1[redacted]')
    }
    if (!value || typeof value !== 'object') return value
    if (Array.isArray(value)) return value.map((v) => clean(v, key, depth + 1))
    return Object.fromEntries(
        Object.entries(value)
            .filter(([name]) => !privateField.test(name.replace(/[-_]/g, '')))
            .map(([name, v]) => [redactKeys(name, key?.length >= 8 ? key : undefined), clean(v, key, depth + 1)])
    )
}

function human({ ok, command, data, error }) {
    if (!ok) return [error.message, data?.runId && 'Run ID ' + data.runId].filter(Boolean).join('\n')
    if (command === 'agent-guide') return data.guide?.trimEnd() ?? 'Wrote ' + data.path
    if (command === 'capabilities') return data.commands.map((c) => c.name + '  ' + c.flags.map((f) => '--' + f).join(' ')).join('\n')
    if (command === 'login' || command === 'whoami') {
        const access = data.scopes.includes('project:write') ? 'Draft editing' : 'Read only'
        return [
            'Signed in · ' + data.workspaceName + ' · ' + data.server,
            access + ' · Expires ' + data.expiresAt,
            ...(command === 'login'
                ? ['Run cuttlely whoami to list your projects.']
                : data.projects.map((p) => [p.kind, p.name, p.id].join(' · ')))
        ].join('\n')
    }
    if (command === 'logout') return 'Signed out of ' + data.server
    if (command === 'doctor')
        return 'Ready · ' + data.server + ' · Cuttlely ' + data.version + '\nBearer verified. Resource access depends on the selected flow.'
    if (command === 'project lifecycle') return [data.title, data.archived ? 'archived' : 'active', 'revision ' + data.revision].join(' · ')
    if (command === 'project archive' || command === 'project restore')
        return [data.id, data.archived ? 'archived' : 'active', 'revision ' + data.revision].join(' · ')
    if (command === 'project delete') return data.id + ' · deleted: true'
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
        if (command === 'login')
            error.message = timedOut ? 'Sign-in timed out. Run cuttlely login again for a fresh code.' : 'Sign-in cancelled.'
        if (command === 'logout') error.message = 'Sign-out was interrupted. Run cuttlely logout again to confirm revocation.'
        if (command === 'project apply') error.message += ' Run project plan and inspect the current draft before another write.'
        if (command === 'flow apply') error.message += ' Run flow plan and inspect the current draft before another write.'
        if (command === 'flow create' || command === 'flow import' || command === 'project create')
            error.message += ' Keep the original --request-id and identical inputs for recovery.'
        if (command === 'flow publish' || command === 'deploy' || command === 'project deploy')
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
