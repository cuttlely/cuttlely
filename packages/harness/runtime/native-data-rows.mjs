import { callRowWorker } from './native-row-worker.mjs'
import { HarnessError } from '../errors.mjs'

// Select the bounded AST worker. It validates every statement before use.
export function startsDataRows(source) {
    if (/^(?:[ \t]*(?:#[^\r\n]*)?\r?\n)*import[ \t]+(?:csv|json)(?:[ \t]*,[ \t]*(?:csv|json))?[ \t]*(?:#[^\r\n]*)?\r?\n/.test(source))
        return true
    return /^(?:[ \t]*(?:#[^\r\n]*)?\r?\n)*(?:def[ \t]+_?[A-Za-z]|try[ \t]*:|raise[ \t]+|[A-Za-z][A-Za-z0-9_]{0,47}[ \t]*=(?!=)|print[ \t]*\()/.test(
        source
    )
}

export async function dataRows(action, code, signal, input) {
    const packet = await callRowWorker({ action, code, ...input }, signal, input?.checkpoint === undefined ? 64 * 1024 : 256 * 1024)
    if (packet.unsupported)
        throw new HarnessError('native_unsupported', 'Choose bounded data rows and the operations in the execute_code schema.')
    return packet
}
