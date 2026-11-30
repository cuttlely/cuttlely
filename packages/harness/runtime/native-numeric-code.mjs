import { existsSync } from 'node:fs'
import { dataRows, startsDataRows } from './native-data-rows.mjs'
import { issueTurnOutputDirectory } from './native-output-destination.mjs'
import { workerSlots } from './native-worker-slots.mjs'
import { TURN_FILE_LIMITS, TURN_FILE_TYPES, matchesTurnType } from '../images.mjs'
import { HarnessError } from '../errors.mjs'

const sourceLimit = 8192
const itemLimit = 128
const digitsLimit = 64
const usage =
    'Use print(operation([integer, ...])), where operation is sum, len, min, max, or sorted. For ranked values use print(sorted([integer, ...], reverse=True)[:N]); reverse=True or False and the 0–128 item prefix are optional. Supply up to 128 signed decimal integers, 64 digits per integer, and 8192 source characters. Start with a local assignment or print a bounded data expression directly. Use numbers, strings, lists or dictionaries, collect rows with for/append/extend, and print fields, counts or totals in the same call. Supports field lookup, filters using and/or/not and string.startswith, single-loop list comprehensions, sum(value for row in rows) over one bounded source, len(set(ids)) on a named list or tuple for a distinct count, per-key totals, zip, enumerate, items, scalar conversion, Python round(number[, ndigits]) and sorted(values, reverse=True or False). Example: rows = [{"amount": 12}, {"amount": 8}]\namounts = []\nfor row in rows:\n    amounts.append(row["amount"])\nprint(sum(amounts)). With import json, use json.loads or json.dumps on bounded in-cell data.'
// Match the literal list first. The two bounded suffixes cannot admit expressions as sort keys or slice bounds.
const csvOutputUsage =
    'With a verified CSV input and File Access, write one result of up to 8192 UTF-8 bytes under output/ using csv.writer or csv.DictWriter, writeheader, writerow and writerows.'
const collection = /^print[ \t]*\([ \t]*(sum|len|min|max|sorted)[ \t]*\([ \t]*\[([\d,+\- \t]*)\]([\s\S]*)$/
const plainEnd = /^[ \t]*\)[ \t]*\)[ \t]*(?:\r?\n)?$/
const rankedEnd =
    /^[ \t]*(?:,[ \t]*reverse[ \t]*=[ \t]*(True|False)[ \t]*)?\)[ \t]*(?:\[[ \t]*:[ \t]*(0|[1-9]\d{0,2})[ \t]*\][ \t]*)?\)[ \t]*(?:\r?\n)?$/
const integer = /^[+-]?(?:0|[1-9]\d*)$/

function unsupported() {
    throw new HarnessError('native_unsupported', 'The native code tool accepts bounded data calculations. ' + usage)
}

// Parse one literal-list form. BigInt keeps the integer result exact at the documented size limit.
function parseCollection(name, args, sampler, session) {
    if (name !== 'execute_code' || !args || typeof args !== 'object' || Array.isArray(args)) unsupported()
    if (
        Object.keys(args).some((key) => key !== 'code' && key !== 'reset') ||
        (Object.hasOwn(args, 'reset') && typeof args.reset !== 'boolean') ||
        (args.reset && !session)
    )
        unsupported()
    if (typeof args.code !== 'string' || args.code.length > sourceLimit) unsupported()
    if (sampler?.accepts(args.code)) return { sample: args.code }
    const match = collection.exec(args.code)
    const operation = match?.[1]
    const suffix = match && (operation === 'sorted' ? rankedEnd : plainEnd).exec(match[3])
    if (!suffix || suffix[0] !== match[3]) {
        if (
            session ||
            startsDataRows(args.code) ||
            /^(?:from|import)[ \t]+(?:collections|csv|datetime|hashlib|io|json|math|statistics)\b/m.test(args.code)
        )
            return { rows: args.code }
        unsupported()
    }
    const descending = suffix[1] === 'True'
    const limit = suffix[2] === undefined ? itemLimit : Number(suffix[2])
    if (limit > itemLimit) unsupported()
    const body = match[2].trim()
    const items = body.split(',')
    if (!items.at(-1).trim()) items.pop()
    if (items.length > itemLimit) unsupported()
    const values = []
    for (const item of items) {
        const literal = item.trim()
        if (!integer.test(literal)) {
            // A signed expression such as 4 - 9 can also match the literal-list prefix.
            if (/^[+-]?\d+$/.test(literal)) unsupported()
            return { rows: args.code }
        }
        if (literal.replace(/^[+-]/, '').length > digitsLimit) unsupported()
        values.push(BigInt(literal))
    }
    return { operation, values, descending, limit }
}

function calculate({ operation, values, descending, limit }) {
    if (!values.length && (operation === 'min' || operation === 'max'))
        return { error: `ValueError: ${operation}() iterable argument is empty` }
    switch (operation) {
        case 'sum':
            return { value: values.reduce((a, b) => a + b, 0n) }
        case 'len':
            return { value: values.length }
        case 'min':
            return { value: values.reduce((a, b) => (a < b ? a : b)) }
        case 'max':
            return { value: values.reduce((a, b) => (a > b ? a : b)) }
        case 'sorted':
            values.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
            if (descending) values.reverse()
            return { value: '[' + values.slice(0, limit).join(', ') + ']' }
    }
}

export function openNativeNumericCode(
    specialist,
    rolePolicy,
    sampler,
    signal,
    inlineTotal,
    files,
    session = false,
    allowTurnFiles = false
) {
    if (rolePolicy !== 'on-demand' || specialist?.codeExecution !== true || specialist.shell || specialist.browser) return null
    const analysisAvailable =
        !inlineTotal &&
        (existsSync(new URL('./analysis-assets/analysis.cwasm', import.meta.url)) ||
            existsSync('/opt/cuttlely-analysis-assets/analysis.cwasm'))
    const turns = session && workerSlots(1, 64, 'The native data session is busy.')
    let count = 0
    let saved = { checkpoint: '', sources: new Set() }
    let confirmedInlineTotal
    const turnFiles =
        allowTurnFiles && session && !files && !specialist.fileAccess && !inlineTotal && !specialist.trustedOutputs?.length
            ? new Map()
            : null
    const outputDirectory = turnFiles && issueTurnOutputDirectory()
    const turnOutput = outputDirectory ? { allowTurnFiles: true, outputDirectory } : {}
    const validatedSources = new WeakMap()
    async function rowSource(args) {
        const checkpoint = args.reset ? '' : saved.checkpoint
        const analysisSession = typeof checkpoint === 'string' && checkpoint.startsWith('@analysis:')
        const known = validatedSources.get(args)
        if (known?.code === args.code && known.executionCount === count && known.checkpoint === checkpoint) return known
        const { source, outputPath } = await dataRows('validate', args.code, signal, {
            ...(session && { checkpoint: analysisSession || turnFiles ? checkpoint : '', analysisSession }),
            ...(inlineTotal && { protectedInlineTotal: true }),
            ...turnOutput
        })
        if (source !== undefined) {
            if (!sampler?.csvRows) unsupported()
            sampler.csvRows(source, false)
        }
        if (outputPath && !turnFiles && (!files || specialist.fileAccess !== true || !source)) unsupported()
        if (outputPath && turnFiles && (source || (!turnFiles.has(outputPath) && turnFiles.size >= TURN_FILE_LIMITS.count))) unsupported()
        const cell = { code: args.code, checkpoint, executionCount: count, source, outputPath }
        validatedSources.set(args, cell)
        return cell
    }
    return {
        confirmedInlineTotal: () => confirmedInlineTotal,
        generatedFiles: () => (turnFiles ? [...turnFiles.values()] : []),
        tools: [
            {
                type: 'function',
                function: {
                    name: 'execute_code',
                    description: [
                        usage,
                        analysisAvailable &&
                            'For offline data analysis, use statistics, collections.Counter, supported math functions, or io.StringIO. Use bounded Python loops over supplied rows, median/mean and group totals. Use sets or frozensets for distinct data and bounded literal f-string formats for numeric values or explicit calendar dates. A verified CSV can be read through its exact uploads/ path. Data locals and named data helpers continue within this delegation. Helpers may yield JSON rows, scan nested data, and call other helpers. A generator may traverse nested data recursively with a checked integer depth limit. Use textwrap.wrap for report labels and decimal.Decimal with explicit rounding for money. Parse a numeric calendar date with datetime.strptime(value, "%m/%d/%Y").date() or date.strptime(value, "%m/%d/%Y"). Use a literal numeric year/month/day format.',
                        session
                            ? 'Bounded data locals persist for this specialist delegation only, up to 64 KiB of encoded state. Reset starts fresh.'
                            : 'Each call is stateless.',
                        sampler?.note,
                        files && sampler && csvOutputUsage,
                        turnFiles &&
                            `To return a CSV, use csv.writer or csv.DictWriter with open("inventory.csv", "w", newline=""). Save a plain CSV filename or use this turn folder: ${outputDirectory}. Each CSV can contain up to 8192 UTF-8 bytes.`
                    ]
                        .filter(Boolean)
                        .join(' '),
                    parameters: {
                        type: 'object',
                        properties: {
                            code: {
                                type: 'string',
                                maxLength: sourceLimit,
                                description: 'A bounded scalar or row calculation that prints its result.'
                            },
                            reset: {
                                type: 'boolean',
                                ...(!session && { enum: [false] }),
                                description: session
                                    ? 'Clear locals before this cell.'
                                    : 'Optional. The numeric tool has no persistent kernel.'
                            }
                        },
                        additionalProperties: false,
                        required: ['code']
                    }
                }
            }
        ],
        validate(name, args) {
            const parsed = parseCollection(name, args, sampler, session)
            if (parsed.rows !== undefined) return rowSource(args)
        },
        execute(name, args) {
            const parsed = parseCollection(name, args, sampler, session)
            return session ? runSession(parsed, args) : run(parsed, args)
        }
    }

    async function runSession(parsed, args) {
        await turns.acquire(signal)
        try {
            signal?.throwIfAborted()
            const cell = args.reset ? { checkpoint: '', sources: new Set() } : { ...saved, sources: new Set(saved.sources) }
            for (const path of cell.sources) sampler.csvRows(path, false)
            if (cell.checkpoint === false)
                throw new HarnessError(
                    'native_unsupported',
                    'The previous cell exceeded 64 KiB of retained data. Use reset=true to start fresh.'
                )
            const packet = JSON.parse(await run(parsed, args, cell))
            signal?.throwIfAborted()
            for (const path of cell.sources) sampler.csvRows(path, false)
            const reused = count > 0 && !args.reset
            packet.kernel = { mode: 'session', reused, execution_count: reused ? count + 1 : 1, state_reset: count > 0 && !!args.reset }
            saved = cell
            count = packet.kernel.execution_count
            return JSON.stringify(packet)
        } finally {
            turns.release()
        }
    }

    function run(parsed, args, cell) {
        const start = performance.now()
        if (parsed.rows !== undefined)
            return (async () => {
                const { source, outputPath } = await rowSource(args)
                const input = source === undefined ? undefined : sampler.csvRows(source, true)
                const proof =
                    source === undefined && inlineTotal ? { inlineTotal: { field: inlineTotal.field, values: inlineTotal.values } } : input
                const {
                    output,
                    error,
                    stdoutBytes,
                    confirmedInlineTotal: confirmed,
                    csvFile,
                    checkpoint
                } = await dataRows('run', parsed.rows, signal, {
                    ...(outputPath ? { ...input, outputPath } : proof),
                    ...(cell && { checkpoint: cell.checkpoint }),
                    ...turnOutput
                })
                if (cell) {
                    if (source !== undefined) cell.sources.add(source)
                    for (const path of cell.sources) sampler.csvRows(path, false)
                    cell.checkpoint = checkpoint
                }
                if (confirmed && !error) {
                    const [sum, count] = inlineTotal.output.trimEnd().split(' ')
                    if (output === inlineTotal.output || output === count + ' ' + sum + '\n') confirmedInlineTotal = inlineTotal.summary
                }
                if (source !== undefined) sampler.csvRows(source, false)
                if (csvFile && !error) {
                    if (!outputPath || csvFile.path !== outputPath || typeof csvFile.base64 !== 'string' || csvFile.base64.length > 10924)
                        unsupported()
                    const bytes = Buffer.from(csvFile.base64, 'base64')
                    if (bytes.length > 8192 || bytes.toString('base64') !== csvFile.base64) unsupported()
                    if (turnFiles) {
                        if (!/^[A-Za-z0-9][A-Za-z0-9_ .-]{0,78}\.csv$/i.test(outputPath) || !matchesTurnType('csv', bytes)) unsupported()
                        signal?.throwIfAborted()
                        turnFiles.set(outputPath, {
                            name: outputPath,
                            type: 'csv',
                            mime: TURN_FILE_TYPES['.csv'].mime,
                            base64: csvFile.base64,
                            bytes: bytes.length,
                            specialist: specialist.name,
                            mtime: Date.now()
                        })
                        return resultPacket(start, output, error, stdoutBytes)
                    }
                    const written = await files.execute('write_csv_output', { path: outputPath, content: bytes.toString('utf8') })
                    if (written.error)
                        throw new HarnessError('workspace_changed', 'The CSV output could not be saved in the current workspace.', 409)
                    sampler.csvRows(source, false)
                }
                return resultPacket(start, output, error, stdoutBytes)
            })()
        if (parsed.sample !== undefined)
            return sampler.execute(parsed.sample).then(({ output, stdoutBytes }) => resultPacket(start, output, undefined, stdoutBytes))
        const { value, error } = calculate(parsed)
        return resultPacket(start, error ? '' : String(value) + '\n', error)
    }
}

export function resultPacket(start, output, error, bytes = Buffer.byteLength(output)) {
    return JSON.stringify({
        status: error ? 'error' : 'success',
        output: output + (error ? '\n--- stderr ---\n' + error + '\n' : ''),
        exit_code: error ? 1 : 0,
        tool_calls_made: 0,
        duration_seconds: Math.round((performance.now() - start) / 10) / 100,
        kernel: {
            mode: 'stateless',
            reused: false,
            execution_count: 1,
            state_reset: false
        },
        stdout_truncated: false,
        stdout_bytes_captured: bytes,
        stdout_bytes_total: bytes,
        stdout_bytes_omitted: 0,
        // The public preview retains the start and end of this serialized packet.
        ...(error && { error })
    })
}
