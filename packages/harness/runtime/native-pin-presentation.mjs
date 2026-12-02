import { createHash } from 'node:crypto'
import { HarnessError } from '../errors.mjs'
import { matchesTurnType, TURN_ARTIFACT_BYTES, TURN_FILE_LIMITS, TURN_FILE_TYPES } from '../images.mjs'
import { specialistSessionId } from '../specialist-run.mjs'
import { VERIFIED_QUERY_POLICY } from '../verified-query-output.mjs'
import { analystCaptureIdentity } from './native-analyst.mjs'
import { renderFixedDocuments } from './native-files.mjs'
import { statementHash } from './pinned-query.mjs'

const formats = {
    pptx: 'power\\s?point(?:\\s+(?:presentation|deck))?|pptx',
    pdf: 'pdf(?:\\s+(?:document|report))?',
    docx: 'word\\s+(?:document|report|file)|docx',
    xlsx: 'excel\\s+(?:workbook|spreadsheet|report|file)|xlsx|xslx',
    csv: 'csv(?:\\s+(?:file|export))?',
    png: 'png(?:\\s+(?:image|chart|diagram))?'
}
const verb = '(?:create|make|build|generate|export|attach|send|return|provide|deliver|save|give(?:\\s+me)?)'
const pageModifier = '(?:single|one|two|three|four|five|six|seven|eight|nine|ten|[1-9]|1[0-9]|20)[ -](?:page|slide)'
const modifier = '(?:(?:a|an|the|one|valid|new|editable|downloadable|requested|real|' + pageModifier + ')\\s+){0,5}\\.?'
const item = modifier + '(?:' + Object.values(formats).join('|') + ')\\b'
const listSeparator = '(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+)'
const create = new RegExp(
    '^(?:(?:and|also|then|please|could you|can you|would you)\\s+)*' +
        verb +
        '(?:\\s+and\\s+' +
        verb +
        ')?\\s+(?:(?:[^.!?;\\n]{1,200}?\\s+(?:as|into|to)|(?:the |our )?(?:verified |reviewed )?(?:results?|report|table|counts|data) in)\\s+)?(' +
        item +
        '(?:' +
        listSeparator +
        item +
        '){0,5})',
    'i'
)
const choices = Object.entries(formats).map(([format, pattern]) => ({
    format,
    named: new RegExp('\\b(?:' + pattern + ')\\b', 'i'),
    declined: new RegExp("\\b(?:do not|don't|don’t|never|avoid|skip|omit|no|without)\\s+(?:\\w+[ -]){0,7}\\.?(?:" + pattern + ')\\b', 'i')
}))

export function requestedDocumentFormats(context) {
    return requestedArtifactFormats(context).filter((format) => !['csv', 'png'].includes(format))
}

export function requestedArtifactFormats(context) {
    const request = context.moduleOptions?.nativeSourceTurn?.question
    if (
        context.moduleOptions?.nativeSourceTurn?.directCallerQuestion !== true ||
        !context.nativeSpecialists ||
        context.replay ||
        !context.recall?.receipt?.ownerScope ||
        !context.roster?.workspaceId ||
        typeof context.assertNativeAuthority !== 'function' ||
        typeof request !== 'string' ||
        request.length > 6000
    )
        return []
    return artifactFormatsInRequest(request)
}

export function documentFormatsInRequest(request) {
    return artifactFormatsInRequest(request).filter((format) => !['csv', 'png'].includes(format))
}

export function artifactFormatsInRequest(request) {
    // Quoted/example/file content and hypothetical work are not a positive caller choice.
    if (
        /<\/?(?:doc|file)\b|[`"“”]|(?:^|\n)\s*>|(?:^|\s)['‘][^\n]+['’](?:\s|[.!?;]|$)/i.test(request) ||
        /\b(?:if|unless|hypothetical(?:ly)?|suppose|assuming|for example|example (?:request|prompt)|imagine)\b/i.test(request)
    )
        return []
    const wanted = new Set()
    const exclusiveText =
        /\b(?:return|reply(?:\s+with)?|respond(?:\s+with)?|output)\s+only\s+(?:json|(?:the\s+)?title|(?:the\s+)?text)\b/i.test(request)
    for (const part of request.split(/(?<=[.!?;])\s+|\n+/)) {
        const instruction = part.trim()
        // Match only the prefix before inspecting the remaining explicit file request. Keeping the
        // separator and remainder out of one regex avoids repeated backtracking on long whitespace.
        const prefix =
            !exclusiveText &&
            /^(return|provide|deliver|give(?:\s+me)?)\s+(?:the\s+)?(?:computed\s+)?(?:number|result|answer)\s+and\b/i.exec(instruction)
        const rest = prefix ? instruction.slice(prefix[0].length).trim() : ''
        const compound = rest && !/\bor\b/i.test(rest) && /\b(?:download|file|export|attachment)[.!?]?$/i.test(rest)
        const directive = compound ? `${prefix[1]} ${rest}` : instruction
        const match = create.exec(directive)
        if (!match || /^\s*(?:,?\s*or\b|\/)/i.test(directive.slice(match[0].length))) continue
        for (const choice of choices) {
            if (choice.named.test(match[1]) && !choice.declined.test(request)) wanted.add(choice.format)
        }
    }
    return [...wanted]
}

function requestedFormats(context, specialist) {
    return specialist.codeExecution === true &&
        specialist.trustedOutputPolicy === VERIFIED_QUERY_POLICY &&
        specialist.trustedOutputs?.length
        ? requestedDocumentFormats(context)
        : []
}

export function requestedPinPresentation(context, specialist) {
    return requestedFormats(context, specialist).length > 0
}

function list(value) {
    if (typeof value === 'string') {
        try {
            value = JSON.parse(value)
        } catch {
            return []
        }
    }
    return Array.isArray(value) ? value : []
}

const labelTypes = new Set(['text', 'character varying', 'varchar', 'character', 'bpchar', 'name'])
const countTypes = new Set(['smallint', 'integer', 'bigint', 'int2', 'int4', 'int8'])
const validHeader = (value) => typeof value === 'string' && /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(value)

// A reviewed pin can have an empty testedColumns list when its operator account can't
// inspect column types. Derive just this fixed grouped COUNT projection from its already
// authorized, executed statement. Nothing here constructs or executes SQL.
function projection(entry) {
    const columns = entry.testedColumns
    if (!Array.isArray(columns)) return null
    if (columns.length) {
        if (
            columns.length !== 2 ||
            columns.some((c) => !validHeader(c?.name)) ||
            columns[0].name === columns[1].name ||
            !labelTypes.has(columns[0].type) ||
            !countTypes.has(columns[1].type)
        )
            return null
        return columns.map((c) => c.name)
    }
    const sql = entry.sql.replace(/--[^\r\n]*/g, ' ').trim()
    // Unquoted PostgreSQL identifiers have lower-case result labels.
    const match =
        /^select\s+(\w+)\s*,\s*count\s*\(\s*\*\s*\)\s+(?:as\s+)?(\w+)\s+from\s+(\w+)\s*\.\s*(\w+)\s+where\s+(\w+)\s+is\s+true\s+group\s+by\s+(\w+)\s+order\s+by\s+(\w+)(?:\s+(?:asc|desc))?\s+limit\s+\d+\s*;?$/i.exec(
            sql
        )
    if (!match || !match.slice(1).every(validHeader)) return null
    const [label, count, , , , group, order] = match.slice(1).map((name) => name.toLowerCase())
    return label !== count && group === label && (order === label || order === count) ? [label, count] : null
}

// The projection comes from the exact saved, destination-tested pin. Never accept labels, rows,
// identifiers or a destination from a model call. A previous session/turn cannot supply this receipt.
export function pinPresentationTable(context, specialist, captures) {
    const formats = requestedFormats(context, specialist)
    if (!formats.length || captures.length !== 1) return null
    const [item] = captures
    const identity = analystCaptureIdentity(context, true)
    const origin = context.pinPresentationOrigins?.get(item)
    if (
        !item?.callId ||
        origin?.harness !== identity.harness ||
        origin.chatId !== identity.chatId ||
        origin.specialist !== specialist.name ||
        origin.sourceTurn !== item.sourceTurn ||
        item.sourceTurn !== specialistSessionId(specialist.profileName, context.chatId, context.turnId) ||
        !/^pq_[a-z0-9_]+$/.test(item.toolName || '') ||
        item.pinned?.name !== item.toolName ||
        !Number.isInteger(item.pinned.version) ||
        item.pinned.version < 1 ||
        !/^[a-f0-9]{64}$/.test(item.pinned.hash || '') ||
        specialist.trustedOutputs.some((entry) => entry.pin === item.toolName)
    )
        return null
    const calls = (context.toolLog || []).filter((call) => call.callId === item.callId)
    if (
        calls.length !== 1 ||
        calls[0].specialist !== specialist.name ||
        calls[0].status !== 'done' ||
        !(calls[0].name === item.toolName || calls[0].name?.endsWith('__' + item.toolName))
    )
        return null
    const result = item.result
    if (
        !result ||
        result.error ||
        result.status === 'error' ||
        result.columnsChanged ||
        result.truncated ||
        result.cursor ||
        result.hasMore ||
        result.moreRows ||
        result.nextPage ||
        result.sourceExecution === 'not_executed' ||
        !Array.isArray(result.rows) ||
        result.rows.length < 1 ||
        result.rows.length > 100
    )
        return null
    const stampInfo = result.pinned
    if (
        !stampInfo ||
        stampInfo.name !== item.toolName ||
        stampInfo.version !== item.pinned.version ||
        (stampInfo.hash || stampInfo.statementHash) !== item.pinned.hash
    )
        return null
    const options = [...(specialist.modules || []), ...(specialist.mcpServers || [])]
        .filter((binding) => binding.nodeName === 'postgreSQLMCP')
        .flatMap((binding) => list(binding.inputs?.pinnedQueries))
        .filter((entry) => entry?.name === item.toolName)
    if (options.length !== 1) return null
    const [entry] = options
    if (
        entry.id !== item.pinned.id ||
        stampInfo.id !== entry.id ||
        entry.version !== item.pinned.version ||
        entry.needsRetest ||
        !entry.testedStamp ||
        statementHash(entry) !== item.pinned.hash
    )
        return null
    const headers = projection(entry)
    if (!headers) return null
    const rows = []
    for (const row of result.rows) {
        if (!row || typeof row !== 'object' || Object.keys(row).length !== 2 || !Object.keys(row).every((key, i) => key === headers[i]))
            return null
        const label = row[headers[0]],
            value = row[headers[1]]
        if (typeof label !== 'string' || !label.trim() || label.length > 200 || /[\u0000-\u001f\u007f]/.test(label)) return null
        if (
            !(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) &&
            !(typeof value === 'string' && /^(?:0|[1-9]\d{0,18})$/.test(value))
        )
            return null
        rows.push([label, String(value)])
    }
    return { formats, headers, rows }
}

export async function renderPinDocuments(context, specialist, captures, answer, render = renderFixedDocuments) {
    const table = pinPresentationTable(context, specialist, captures)
    if (!table || typeof answer !== 'string' || answer.length > 64000) return null
    // Attach only the label/count pairs actually disclosed in this protected answer.
    // A failed step, a different report or an unrelated successful answer cannot authorize a deck.
    for (const [label, count] of table.rows) {
        const field = RegExp.escape(label)
        const value = new RegExp(
            '(?<![\\p{L}\\p{N}_])' +
                field +
                '(?![\\p{L}\\p{N}_])(?:[ \\t:*|=–—-]+|\\s+(?:has|with|is|was|totaled|totalled)\\s+)' +
                count +
                '(?![\\p{L}\\p{N}_]|[.,]\\d)',
            'iu'
        )
        if (!value.test(answer)) return null
    }
    const check = () => {
        context.workSignal?.throwIfAborted()
        context.assertNativeAuthority()
    }
    check()
    const result = await render(table, context.workSignal)
    check()
    let totalBytes = 0
    return table.formats.map((type) => {
        const encoded = result?.documents?.[type]
        if (result?.error || typeof encoded !== 'string' || encoded.length > 4 * Math.ceil(TURN_FILE_LIMITS.bytes / 3))
            throw new HarnessError('trusted_output', 'The verified database report could not be rendered.')
        const bytes = Buffer.from(encoded, 'base64')
        totalBytes += bytes.length
        if (
            !bytes.length ||
            bytes.length > TURN_FILE_LIMITS.bytes ||
            totalBytes > TURN_ARTIFACT_BYTES ||
            bytes.toString('base64') !== encoded ||
            !matchesTurnType(type, bytes) ||
            (type === 'pdf' && !(Number.isSafeInteger(result.pdfPages) && result.pdfPages > 0 && result.pdfPages <= 512))
        )
            throw new HarnessError('trusted_output', 'The verified database report could not be validated.')
        const id = createHash('sha256').update(captures[0].callId).update(bytes).digest('hex').slice(0, 16)
        return {
            name: 'report-' + id + '.' + type,
            type,
            mime: TURN_FILE_TYPES['.' + type].mime,
            base64: encoded,
            specialist: specialist.name,
            mtime: Date.now()
        }
    })
}
