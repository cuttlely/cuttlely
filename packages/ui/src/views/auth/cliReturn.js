// Local sign-in and external identity providers both return to /. Remember only
// the public URL suffix in this tab. No user-supplied redirect or pairing code.
const pending = 'cuttlely.cli.return'
const valid = (value) => typeof value === 'string' && /^[a-f0-9]{56}$/.test(value)

export function cliChallenge(search) {
    const entries = [...new URLSearchParams(search)]
    return entries.length === 1 && entries[0][0] === 'challenge' && valid(entries[0][1]) ? entries[0][1] : null
}

export function rememberCliReturn(challenge) {
    try {
        if (valid(challenge)) {
            sessionStorage.setItem(pending, JSON.stringify({ challenge, expires: Date.now() + 5 * 60 * 1000 }))
        } else sessionStorage.removeItem(pending)
        return true
    } catch {
        return false
    }
}

export function cliReturnPath() {
    try {
        const request = JSON.parse(sessionStorage.getItem(pending))
        if (request && valid(request.challenge) && Number.isFinite(request.expires) && request.expires > Date.now()) {
            return '/cli-login?challenge=' + request.challenge
        }
    } catch {
        // Storage may be blocked. The user can reopen the link in the terminal.
    }
    return null
}
