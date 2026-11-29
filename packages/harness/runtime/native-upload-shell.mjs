import { setImmediate as yieldToTurn } from 'node:timers/promises'
import { csvRecords } from './native-tabular-report.mjs'
import { reportSizeReader } from './native-report-size.mjs'
import { HarnessError } from '../errors.mjs'

const unsupported = () =>
    new HarnessError(
        'native_unsupported',
        'Use sha256sum on verified uploads. For verified text uploads use wc -c, wc -l, wc -lc, head or tail. Request one file for a short sample.'
    )
const maxSampleBytes = 4096
const textPath = /^uploads\/[A-Za-z0-9][A-Za-z0-9 ._-]{0,127}\.(?:csv|tsv|txt)$/i
const uploadPath = /^uploads\/[A-Za-z0-9][A-Za-z0-9 ._-]{0,131}$/
const countCommand = /wc -(?:l -c|c -l|lc|cl|c|l)/
const request = new RegExp('^(' + countCommand.source + '|sha256sum|(?:head|tail)(?: -n (?:10|[1-9])| -(?:10|[1-9]))?) (.+)$')
const countPipe = new RegExp('^[ \t]*(' + countCommand.source + ')[ \t]*$')

function countRow(flags, lines, size, width, source) {
    return [
        ...(flags.includes('l') ? [String(lines).padStart(width)] : []),
        ...(flags.includes('c') ? [String(size).padStart(width)] : []),
        ...(source ? [source] : [])
    ].join(' ')
}

// A path selects an admitted checksum or verified text bytes for this turn.
export function openUploadShell(context, role) {
    if (
        !context.checkRole ||
        context.replay ||
        !context.managedFileOwner ||
        role.shell !== true ||
        role.browser ||
        role.codeExecution ||
        role.fileAccess ||
        role.modules?.length ||
        role.mcpServers?.length ||
        role.playbooks?.length ||
        role.preset ||
        role.pinFirst ||
        role.trustedOutputs?.length
    )
        return null
    const paths = new Set([...(context.checkedUploadFiles || [])].filter((source) => textPath.test(source)))
    const digests = new Map([...(context.checkedUploadDigests || [])].filter(([source]) => uploadPath.test(source)))
    if (!paths.size && !digests.size) return null
    const verified = new Map()
    function parse(args) {
        if (
            !args ||
            typeof args !== 'object' ||
            Object.keys(args).some((key) => !['command', 'workdir'].includes(key)) ||
            (args.workdir !== undefined && !['.', ''].includes(args.workdir)) ||
            typeof args.command !== 'string' ||
            args.command.length > 320 ||
            /[\r\n]/.test(args.command)
        )
            throw unsupported()
        // A verified filename cannot contain a pipe. Only a final count of the sampled bytes is meaningful here.
        const [input, sink, extra] = args.command.split('|')
        const pipe = sink === undefined ? undefined : countPipe.exec(sink)?.[1]
        if (extra !== undefined || (sink !== undefined && !pipe)) throw unsupported()
        const match = request.exec(input.trimEnd())
        if (!match) throw unsupported()
        const operation = match[1]
        let operands = match[2]
        const count = operation.startsWith('wc')
        const checksum = operation === 'sha256sum'
        if ((count || checksum) && pipe) throw unsupported()
        const stdin = count && operands.startsWith('<')
        if (stdin) operands = operands.slice(1).trimStart()
        else if (operands.startsWith('-- ')) operands = operands.slice(3).trimStart()
        // Match whole, quoted or unquoted operands. The receipt set is the only source of bytes.
        const sources = []
        const allowed = checksum ? digests : paths
        const token = /(?:"([^"]+)"|'([^']+)'|([^ '"\t]+))(?:[ \t]+|$)/y
        while (token.lastIndex < operands.length) {
            const part = token.exec(operands)
            if (!part) throw unsupported()
            const path = part[1] ?? part[2] ?? part[3]
            if (!allowed.has(path) || !Object.hasOwn(context.managedUploads, path)) throw unsupported()
            sources.push(path)
        }
        if (!sources.length || (((!count && !checksum) || stdin) && sources.length !== 1)) throw unsupported()
        return { operation, sources, stdin, pipe }
    }
    function bytes(source) {
        if (!verified.has(source)) {
            const body = Buffer.from(context.managedUploads[source], 'base64')
            let newlines = 0
            for (const byte of body) if (byte === 10) newlines++
            verified.set(source, { body, newlines })
        }
        return verified.get(source)
    }
    function inspect({ operation, sources, stdin, pipe }) {
        if (operation === 'sha256sum') return sources.map((source) => digests.get(source) + '  ' + source).join('\n')
        if (operation.startsWith('wc')) {
            const flags = operation.slice(3)
            const counts = sources.map((source) => {
                const { body, newlines } = bytes(source)
                return { source: stdin ? '' : source, lines: newlines, size: body.length }
            })
            const total = counts.reduce((sum, row) => ({ lines: sum.lines + row.lines, size: sum.size + row.size }), { lines: 0, size: 0 })
            if (counts.length > 1) counts.push({ ...total, source: 'total' })
            const width = String(total.size).length
            return counts
                .map(({ source, lines, size }) => countRow(flags, lines, size, width, source))
                .join('\n')
                .trimStart()
        }
        const { body, newlines } = bytes(sources[0])
        const count = Number(operation.match(/\d+$/)?.[0] || 10)
        const fromStart = operation.startsWith('head')
        const lines = newlines + (body.length && body.at(-1) !== 10 ? 1 : 0)
        // Keep the raw text windows disjoint. Count-only pipelines never return the sampled bytes.
        const maxLines = fromStart ? Math.ceil((lines - 1) / 2) : Math.floor((lines - 1) / 2)
        if (!pipe && count > maxLines) throw unsupported()
        let start = 0,
            end = body.length
        if (count < lines && fromStart) {
            end = 0
            for (let i = 0; i < count; i++) end = body.indexOf(10, end) + 1
        } else if (count < lines) {
            let before = body.length - (body.at(-1) === 10 ? 1 : 0)
            for (let i = 0; i < count; i++) before = body.lastIndexOf(10, before - 1)
            start = before + 1
        }
        const sample = body.subarray(start, end)
        if (pipe) {
            const unterminated = sample.length > 0 && sample.at(-1) !== 10
            const lineCount = Math.min(count, lines) - Number(unterminated)
            // GNU wc uses a seven-character count field for a pipe of unknown length.
            return countRow(pipe.slice(3), lineCount, sample.length, 7).trimStart()
        }
        if (sample.length > maxSampleBytes) throw unsupported()
        let output
        try {
            output = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(sample)
        } catch {
            throw unsupported()
        }
        if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(output)) throw unsupported()
        return output.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '')
    }
    function read(args) {
        context.workSignal?.throwIfAborted()
        context.assertNativeAuthority()
        return inspect(parse(args))
    }
    return {
        tool: {
            type: 'function',
            function: {
                name: 'terminal',
                description: [
                    ...(digests.size
                        ? ['Use sha256sum FILE for the SHA-256 digest of these verified uploads: ' + JSON.stringify([...digests.keys()])]
                        : []),
                    ...(paths.size
                        ? [
                              'Count bytes or newline characters with wc -c, -l or -lc. Use head or tail -n N to sample 1–10 lines, up to 4096 bytes, leaving the middle private. wc accepts multiple verified files and reports the total; use < for one input without a filename in the result. Pipe a head or tail sample to wc -c, -l or -lc to count its original bytes or line endings. Verified text uploads: ' +
                                  JSON.stringify([...paths])
                          ]
                        : [])
                ].join(' '),
                parameters: {
                    type: 'object',
                    properties: { command: { type: 'string' }, workdir: { type: 'string', enum: ['.', ''] } },
                    required: ['command'],
                    additionalProperties: false
                }
            }
        },
        validate(args) {
            read(args)
        },
        execute(args) {
            const output = read(args)
            context.workSignal?.throwIfAborted()
            context.assertNativeAuthority()
            return JSON.stringify({ output, exit_code: 0, error: null })
        }
    }
}

// Only the group cardinality leaves the worker. GNU cut selects raw bytes on
// physical lines. Check every selected field against its verified CSV record
// before using a text pipeline as evidence for a caller-approved report.
const unavailableCount = () =>
    new HarnessError(
        'native_unsupported',
        'Verify the grouping column from the completed caller-approved CSV report. Its raw delimited fields must match the CSV groups.'
    )
const distinctPipe =
    /^tail -n \+2 (?:-- )?(?:"([^"]+)"|'([^']+)'|([^\s'"]+))[ \t]*\|[ \t]*cut -d(?:,|','|",") -f ?([1-9][0-9]{0,2})[ \t]*\|[ \t]*LC_ALL=C sort(?: -u|[ \t]*\|[ \t]*uniq)[ \t]*\|[ \t]*wc -l$/
const countDescription =
    'After the caller-approved grouped report completes, verify the number of groups with tail -n +2 FILE | cut -d, -fN | LC_ALL=C sort -u | wc -l. Use only the verified upload and the one-based grouping column N. This returns only the count.'

function distinctPlan(context, args, getScope) {
    if (typeof args?.command !== 'string' || !args.command.startsWith('tail -n +2 ')) return null
    if (
        Object.keys(args).some((key) => !['command', 'workdir'].includes(key)) ||
        (args.workdir !== undefined && !['.', ''].includes(args.workdir)) ||
        args.command.length > 320 ||
        /[\r\n]/.test(args.command)
    )
        throw unavailableCount()
    const match = distinctPipe.exec(args.command)
    if (!match) throw unavailableCount()
    const source = match[1] ?? match[2] ?? match[3],
        column = Number(match[4]),
        scope = getScope()
    if (
        !scope ||
        !textPath.test(source) ||
        !context.checkedUploadFiles?.has(source) ||
        !Object.hasOwn(context.managedUploads, source) ||
        scope.source !== source ||
        scope.column !== column
    )
        throw unavailableCount()
    const encoded = context.managedUploads[source]
    function check() {
        context.workSignal?.throwIfAborted()
        context.assertNativeAuthority()
        if (getScope() !== scope || context.managedUploads[source] !== encoded) throw unavailableCount()
    }
    check()
    return async () => {
        check()
        if (typeof encoded !== 'string' || Buffer.byteLength(encoded, 'base64') > 4 * 1024 ** 2) throw unavailableCount()
        const data = Buffer.from(encoded, 'base64'),
            records = csvRecords(data),
            values = new Set()
        let start = 0,
            lines = 0
        while (start < data.length) {
            if (lines % 512 === 0) {
                await yieldToTurn()
                check()
            }
            if (lines++ > 50000) throw unavailableCount()
            const lf = data.indexOf(10, start),
                end = lf < 0 ? data.length : lf
            const row = records.next()
            if (row.done) throw unavailableCount()
            if (lines > 1) {
                const line = data.subarray(start, end)
                let first = 0,
                    after = line.indexOf(44)
                // With no comma GNU cut passes the whole input line through.
                if (after >= 0) {
                    for (let index = 1; index < column; index++) {
                        if (after < 0) {
                            first = line.length
                            break
                        }
                        first = after + 1
                        after = line.indexOf(44, first)
                    }
                }
                const raw = line.subarray(first, after < 0 ? line.length : after).toString('utf8')
                const group = row.value[column - 1]
                if (raw !== group && !(after < 0 && raw === group + '\r')) throw unavailableCount()
                values.add(raw)
                if (values.size > scope.count) throw unavailableCount()
            }
            start = end + 1
        }
        check()
        if (!records.next().done || scope.count !== values.size) throw unavailableCount()
        scope.confirm()
        return JSON.stringify({ output: String(values.size), exit_code: 0, error: null })
    }
}

// Only an admitted report operation supplies this reader. A size query cannot open a
// path or see another delegation, previous turn, workspace manifest or caller upload.
export function openReportSizeShell(context, role, outputs, reportScope) {
    const read = reportSizeReader(context, role, outputs)
    if (!read) return null
    const denied = () => new HarnessError('native_unsupported', 'Count one completed file from this report with wc -c or stat -c %s.')
    function inspect(args) {
        context.workSignal?.throwIfAborted()
        const reject = () => {
            context.assertNativeAuthority()
            throw denied()
        }
        if (
            !args ||
            Array.isArray(args) ||
            Object.keys(args).some((key) => !['command', 'workdir'].includes(key)) ||
            (args.workdir !== undefined && args.workdir !== '.' && args.workdir !== '') ||
            typeof args.command !== 'string' ||
            args.command.length > 128 ||
            /[\r\n]/.test(args.command)
        )
            return reject()
        const parts = /^(wc -c|stat -c %s) (?:-- )?((?:\.\/)?([^ /]+))$/.exec(args.command)
        if (!parts) return reject()
        const size = read(parts[3], denied)
        return parts[1] === 'wc -c' ? size + ' ' + parts[2] : String(size)
    }
    return {
        tool: {
            type: 'function',
            function: {
                name: 'terminal',
                description:
                    (reportScope ? countDescription + ' ' : '') +
                    'Check the byte size of one file this role has already generated in this report. After generation use wc -c FILE or stat -c %s FILE with the exact output filename, such as chart.png. ' +
                    (reportScope ? 'Other commands and files are unavailable.' : 'No other command or file is available.'),
                parameters: {
                    type: 'object',
                    properties: { command: { type: 'string' }, workdir: { type: 'string', enum: ['.', ''] } },
                    required: ['command'],
                    additionalProperties: false
                }
            }
        },
        validate(args) {
            if (!reportScope || !distinctPlan(context, args, reportScope)) inspect(args)
        },
        execute(args) {
            const distinct = reportScope && distinctPlan(context, args, reportScope)
            return distinct ? distinct() : JSON.stringify({ output: inspect(args), exit_code: 0, error: null })
        }
    }
}
