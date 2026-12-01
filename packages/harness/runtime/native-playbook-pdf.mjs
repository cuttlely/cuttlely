import { fromMarkdown } from 'mdast-util-from-markdown'
import { HarnessError } from '../errors.mjs'
import { requestedDocumentFormats } from './native-pin-presentation.mjs'
import { renderPlaybookPdf } from './native-files.mjs'
import { workerSlots } from './native-worker-slots.mjs'
import { fileBlocksSchema } from './native-file-blocks.mjs'

export const pdfRenderSlots = workerSlots(2, 32, 'The published PDF renderer is busy.')
const slots = pdfRenderSlots
const denied = () => new HarnessError('native_unsupported', 'Use a published PDF playbook with the content supplied by this caller.')
const spec = {
    type: 'function',
    function: {
        name: 'render_playbook_pdf',
        description:
            'Use this specialist’s published PDF builder for the current caller’s supplied content. In order, specify sections as [kind,value] with h, p, bullet or table. For a table, value is [headers, rows]. Retain the caller’s literal title, content and any cited URLs.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {
                name: { type: 'string', description: 'Use the requested PDF file name, or report.pdf.' },
                title: { type: 'string' },
                subtitle: { type: 'string' },
                blocks: fileBlocksSchema(),
                pageLimit: { type: 'integer', minimum: 1, maximum: 20 },
                references: { type: 'array', items: { type: 'string' } }
            },
            required: ['name', 'title', 'blocks']
        }
    }
}

// A mixed publisher may opt into this one typed document operation. No dormant grant
// is connected or advertised on this path and the worker receives only caller text.
export function publishedPdfOnly(context, specialist) {
    if (
        specialist.shell !== true ||
        specialist.browser !== true ||
        specialist.modules?.length ||
        specialist.mcpServers?.length ||
        specialist.pinFirst
    )
        return false
    const question = context.moduleOptions?.nativeSourceTurn?.question
    if (
        typeof question !== 'string' ||
        /\b(?:browse|search|navigate|download from|website|webpage|execute|terminal|shell|sql|query|database|uploaded|attachment|attached)\b/i.test(
            question
        )
    )
        return false
    return openPlaybookPdf(context, specialist, true)
}

export function openPlaybookPdf(context, specialist, pdfOnly = false) {
    if (
        !context.checkRole ||
        !specialist.fileAccess ||
        !specialist.codeExecution ||
        (!pdfOnly && (specialist.shell || specialist.browser)) ||
        specialist.trustedOutputs?.length ||
        !requestedDocumentFormats(context).includes('pdf')
    )
        return null
    const books = specialist.playbooks || []
    let source
    for (const book of books) {
        if (typeof book.content !== 'string' || book.content.length > 256 * 1024 || !book.content.includes('reportlab.platypus')) continue
        const matches = fromMarkdown(book.content).children.filter(
            (n) =>
                n.type === 'code' &&
                ['py', 'python', 'python3'].includes(n.lang?.toLowerCase()) &&
                n.value.length <= 24576 &&
                /^from reportlab\.platypus import (?=[^\n]*\bSimpleDocTemplate\b)(?=[^\n]*\bParagraph\b)/m.test(n.value) &&
                /^def [A-Za-z]\w*\(/m.test(n.value)
        )
        for (const match of matches) {
            if (source && source !== match.value) return null
            source = match.value
        }
    }
    if (!source) return null
    const caller = context.moduleOptions.nativeSourceTurn.question
    function positions(value) {
        if (typeof value !== 'string' || !value.length || value.length > 4096) return []
        const result = []
        for (let at = caller.indexOf(value); at !== -1; at = caller.indexOf(value, at + 1)) {
            const left = at > 0 && /[\p{L}\p{N}_]/u.test(caller[at - 1]) && /^[\p{L}\p{N}_]/u.test(value)
            const right =
                at + value.length < caller.length && /[\p{L}\p{N}_]/u.test(caller[at + value.length]) && /[\p{L}\p{N}_]$/u.test(value)
            if (!left && !right) result.push(at)
        }
        return result
    }
    function suppliedRow(cells) {
        if (!cells.length) return false
        return positions(cells[0]).some((start) => {
            let end = start + cells[0].length
            for (const cell of cells.slice(1)) {
                const next = positions(cell).find((at) => at >= end && /^[\s,:;|=\t-]{1,8}$/.test(caller.slice(end, at)))
                if (next === undefined) return false
                end = next + cell.length
            }
            return true
        })
    }
    let artifact
    let used = false
    function validate(args) {
        context.assertNativeAuthority()
        const literal = (s) => positions(s).length > 0
        if (
            used ||
            !args ||
            typeof args !== 'object' ||
            Object.keys(args).some((k) => !Object.hasOwn(spec.function.parameters.properties, k)) ||
            typeof args.name !== 'string' ||
            !/^[a-z0-9][a-z0-9._ -]{0,87}\.pdf$/i.test(args.name) ||
            args.name.includes('..') ||
            (args.name !== 'report.pdf' && !literal(args.name)) ||
            !literal(args.title) ||
            !args.title.trim() ||
            (args.subtitle !== undefined && !literal(args.subtitle)) ||
            (args.references !== undefined &&
                (!Array.isArray(args.references) || args.references.length > 16 || !args.references.every(literal))) ||
            (args.pageLimit !== undefined && (!Number.isInteger(args.pageLimit) || args.pageLimit < 1 || args.pageLimit > 20)) ||
            !Array.isArray(args.blocks) ||
            args.blocks.length < 1 ||
            args.blocks.length > 128
        )
            throw denied()
        for (const block of args.blocks) {
            if (!Array.isArray(block) || block.length !== 2) throw denied()
            const [kind, value] = block
            if (kind === 'table') {
                if (!Array.isArray(value) || value.length !== 2) throw denied()
                const [headers, rows] = value
                if (
                    !Array.isArray(headers) ||
                    !headers.every(literal) ||
                    !headers.length ||
                    headers.length > 10 ||
                    !Array.isArray(rows) ||
                    rows.length > 128 ||
                    !rows.every(
                        (cells) => Array.isArray(cells) && cells.length === headers.length && cells.every(literal) && suppliedRow(cells)
                    )
                )
                    throw denied()
            } else if (!['h', 'p', 'bullet'].includes(kind) || !literal(value)) throw denied()
        }
    }
    return {
        tool: spec,
        validate,
        artifact: () => artifact,
        async execute(args) {
            validate(args)
            used = true
            await slots.acquire(context.workSignal)
            try {
                context.workSignal?.throwIfAborted()
                context.assertNativeAuthority()
                const result = await renderPlaybookPdf(source, args, context.workSignal)
                context.workSignal?.throwIfAborted()
                context.assertNativeAuthority()
                if (!Number.isSafeInteger(result.pages) || result.pages < 1 || typeof result.pdf !== 'string' || result.pdf.length > 350000)
                    throw denied()
                const bytes = Buffer.from(result.pdf, 'base64')
                if (bytes.length > 256 * 1024 || !bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw denied()
                artifact = {
                    name: args.name,
                    type: 'pdf',
                    mime: 'application/pdf',
                    base64: result.pdf,
                    bytes: bytes.length,
                    specialist: specialist.name,
                    mtime: Date.now()
                }
                return { content: JSON.stringify({ name: args.name, pages: result.pages, bytes: bytes.length }), error: false }
            } finally {
                slots.release()
            }
        }
    }
}
