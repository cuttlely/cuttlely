import { isTurnOutputBasename, issueTurnOutputDestination } from './native-output-destination.mjs'
import { documentFormatsInRequest } from './native-pin-presentation.mjs'
import { HarnessError } from '../errors.mjs'
import { managedUploadActor } from '../prediction-files.mjs'
import { matchesTurnType, TURN_FILE_LIMITS, TURN_FILE_TYPES } from '../images.mjs'
import { assignedPresentation } from './native-presentation.mjs'

const invalid = () => new HarnessError('native_unsupported', 'Use only the slide content and PowerPoint filename in this request.')

const contentLabels = new Set(
    'a an the and only this these following supplied slide slides page pages title subtitle heading label labels value values number numbers text content data bullet bullets item items units total totals'.split(
        ' '
    )
)

function field(raw) {
    const value = raw?.trim().replace(/^(?:"([^"]+)"|“([^”]+)”|'([^']+)')$/u, (_, a, b, c) => a ?? b ?? c)
    return value && value.length <= 300 && !/[\p{Cc}<>|`]/u.test(value) ? value : undefined
}

function heading(raw) {
    if (
        /[;\n]|(?:[.!?]\s+)|\b(?:and|then)\s+(?:email|send|upload|download|fetch|open|read|query|browse|run|save|export|attach|delete)\b/iu.test(
            raw
        )
    )
        return
    return field(raw)
}

// Literal rows are displayed as the saved class's two editable columns. Preserve
// each row's associations and order, including duplicate labels and amounts.
function orderedContent(filename, title, kind, text) {
    const lines = text.trim().split(/\r?\n/u)
    if (!title || lines.length < 1 || lines.length > 9) return
    let args, method
    if (/^bullet/iu.test(kind)) {
        const items = lines.map((line) => field(/^\s*[-*•]\s+(.+)$/u.exec(line)?.[1]))
        if (items.some((item) => !item)) return
        method = 'bullets'
        args = [title, items]
    } else {
        const rows = lines.map((line) =>
            line
                .trim()
                .replace(/^\||\|$/gu, '')
                .split('|')
                .map(field)
        )
        if (rows.length > 1 && rows[1].length === 2 && rows[1].every((cell) => /^:?-{3,}:?$/u.test(cell))) rows.splice(1, 1)
        if (rows.length < 2 || rows.some((row) => row.length !== 2 || row.some((cell) => !cell))) return
        method = 'two_col'
        args = [title, ...[0, 1].map((column) => [rows[0][column], rows.slice(1).map((row) => row[column])])]
    }
    return { filename, callerValues: [...new Set(args.flat(Infinity))], callerLayout: { method, args } }
}

export function literalPresentationRequest(question) {
    if (typeof question !== 'string' || question.length > 6000) return
    const parsed =
        /^\s*((?:(?:please|would you|could you|can you)\s+)*(?:create|make|generate|build|provide|return|export)\s+(?:(?:a|an|new|editable|downloadable)\s+){0,4})(Power\s?Point(?:\s+(?:presentation|deck|report))?|pptx|presentation|slide deck)\b([\s\S]*)$/iu.exec(
            question
        )
    if (!parsed) return
    const format = /^(?:presentation|slide deck)$/iu.test(parsed[2]) ? 'PowerPoint' : parsed[2]
    if (!documentFormatsInRequest(parsed[1] + format).includes('pptx')) return
    const target = /^\s+(?:named|called)\s+(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s,]+))(?=[\s,]|$)/iu.exec(parsed[3])
    const filename = target ? target[1] ?? target[2] ?? target[3] : 'report.pptx'
    if (!isTurnOutputBasename(filename) || !/\.pptx$/iu.test(filename)) return
    const rest = parsed[3].slice(target?.[0].length ?? 0).replace(/^[,\s]+/u, '')
    const structured =
        /^(?:titled|with (?:the |a )?title[: ]+)\s*(.+?)(?:\s+(?:and|with|using)\s+|[.:,;]\s*)(?:(?:the|these|this|following|the following)\s+)?(bullet(?:s| points)|table(?: data)?|two columns)\s*:\s*\n([\s\S]+)$/iu.exec(
            rest
        )
    if (structured) return orderedContent(filename, heading(structured[1]), structured[2], structured[3])
    const valued =
        /^(?:titled|with (?:the |a )?title[: ]+)\s*([^\r\n]+?)\s+and (?:the |a )?(?:value|number)\s+(-?\d{1,24}(?:\.\d{1,8})?)[.!?]?\s*$/iu.exec(
            rest
        )
    if (valued && heading(valued[1])) return { filename, callerValues: [...new Set([heading(valued[1]), valued[2]])] }
    const match = /^(?:containing|with|using)\s+([\s\S]+)$/iu.exec(rest)
    if (!match) return
    const values = []
    const remaining = match[1].replace(
        /"([^"\r\n]{1,300})"|“([^”\r\n]{1,300})”|'([^'\r\n]{1,300})'|(?<![\w.])-?\d{1,24}(?:\.\d{1,8})?(?![\w])/gu,
        (all, double, curved, single) => {
            values.push(double ?? curved ?? single ?? all)
            return ' '
        }
    )
    if (!values.length || values.length > 48 || values.some((text) => /[\x00-\x1f]/u.test(text))) return
    if (
        remaining
            .replace(/[,.!:\s-]/gu, ' ')
            .trim()
            .split(/\s+/u)
            .some((word) => word && !contentLabels.has(word.toLowerCase()))
    )
        return
    return { filename, callerValues: [...new Set(values)] }
}

export function openCallerPresentation(context, role) {
    const turn = context.moduleOptions?.nativeSourceTurn
    const caller = context.moduleOptions?.flowOptions?.nestedFlowCaller
    if (
        !context.checkRole ||
        context.replay ||
        !turn?.directCallerQuestion ||
        !managedUploadActor(caller) ||
        !context.roster?.workspaceId ||
        !context.roster?.chatflowId ||
        !context.chatId ||
        role.codeExecution !== true ||
        role.fileAccess ||
        role.browser ||
        role.shell ||
        role.pinFirst ||
        role.trustedOutputs?.length ||
        role.modules?.length ||
        role.mcpServers?.length
    )
        return
    const requested = literalPresentationRequest(turn.question)
    if (!requested) return
    const destination = issueTurnOutputDestination(requested.filename)
    let artifact
    const check = () => {
        context.workSignal?.throwIfAborted()
        context.assertNativeAuthority()
    }
    const draw = assignedPresentation(
        role,
        () => {
            check()
            return {
                ...requested,
                destination,
                assertCurrent: check,
                replace(name, bytes) {
                    check()
                    if (
                        name !== requested.filename ||
                        typeof bytes !== 'string' ||
                        bytes.length > 4 * Math.ceil(TURN_FILE_LIMITS.bytes / 3) ||
                        !matchesTurnType('pptx', Buffer.from(bytes, 'base64'))
                    )
                        throw invalid()
                    artifact = {
                        name,
                        type: 'pptx',
                        mime: TURN_FILE_TYPES['.pptx'].mime,
                        base64: bytes,
                        specialist: role.name,
                        mtime: Date.now()
                    }
                }
            }
        },
        context.workSignal
    )
    if (!draw) return
    return {
        draw,
        destination,
        finish() {
            check()
            if (!artifact) throw invalid()
            return artifact
        }
    }
}
