import { randomUUID } from 'node:crypto'

// A per-delegation output alias. It is never a host pathname or a file reader.
export function issueTurnOutputDirectory() {
    return `/turn-artifacts/${randomUUID()}`
}

export function isTurnOutputBasename(filename) {
    return (
        typeof filename === 'string' &&
        /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}\.[A-Za-z0-9]{1,8}$/u.test(filename) &&
        !filename.includes('..') &&
        !filename.includes(' .')
    )
}

export function issueTurnOutputDestination(filename) {
    if (!isTurnOutputBasename(filename)) {
        throw new TypeError('A safe output basename is required.')
    }
    return `${issueTurnOutputDirectory()}/${filename}`
}
