import { HarnessError } from '../errors.mjs'
import { NativeAuthoringInputError } from './native-authoring-input.mjs'
import { requestedDocumentFormats } from './native-pin-presentation.mjs'
import { pdfRenderSlots } from './native-playbook-pdf.mjs'
import { renderPlaybookPdf } from './native-files.mjs'
import { fileBlocksSchema } from './native-file-blocks.mjs'

// Fixed application code runs in the packaged, fuel-metered ReportLab component.
// The model supplies text and table cells, never Python, paths, imports or a template.
const renderer = String.raw`import io
import os
import tempfile
from pathlib import Path
from html import escape
from reportlab.pdfgen.canvas import Canvas
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, KeepTogether
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter

def render_pdf(folder, name, title, blocks, limit=None, subtitle='', references=None):
    for size in ([10.5] if limit is None else [10.5, 10, 9.5]):
        counts = {'pages': 0}
        class CountingCanvas(Canvas):
            def showPage(self):
                counts['pages'] += 1
                super().showPage()
        body = ParagraphStyle('body', fontName='Helvetica', fontSize=size, leading=size*1.35, spaceAfter=5)
        heading = ParagraphStyle('heading', parent=body, fontName='Helvetica-Bold', fontSize=size+2, leading=size*1.5, textColor=colors.HexColor('#6A3DF2'), spaceBefore=7, keepWithNext=True)
        title_style = ParagraphStyle('title', parent=heading, fontSize=20, leading=24, spaceAfter=8)
        small = ParagraphStyle('reference', parent=body, fontSize=8, leading=10, spaceAfter=3)
        story = [Paragraph(escape(title), title_style)]
        if subtitle:
            story.append(Paragraph(escape(subtitle), body))
        for kind, value in blocks:
            if kind == 'table':
                headers, rows = value
                cells = [[Paragraph(escape(cell), small) for cell in row] for row in [headers]+rows]
                table = Table(cells, repeatRows=1)
                table.setStyle(TableStyle([('BACKGROUND',(0,0),(-1,0),colors.HexColor('#F5F6FC')),('VALIGN',(0,0),(-1,-1),'TOP'),('LINEBELOW',(0,0),(-1,0),0.5,colors.HexColor('#D9DCE8')),('BOTTOMPADDING',(0,0),(-1,-1),5)]))
                story.extend([table, Spacer(1,6)])
            else:
                text = ('- ' if kind == 'bullet' else '') + value
                story.append(Paragraph(escape(text), heading if kind == 'h' else body))
        if references:
            story.append(Paragraph('Sources', heading))
            for reference in references:
                story.append(Paragraph(escape(reference), small))
        stream = io.BytesIO()
        SimpleDocTemplate(stream, pagesize=letter, leftMargin=48, rightMargin=48, topMargin=40, bottomMargin=40, title=title, author='Cuttlely').build(story, canvasmaker=CountingCanvas)
        payload = stream.getvalue()
        if limit is not None and counts['pages'] > limit:
            continue
        with tempfile.NamedTemporaryFile(dir=Path(folder), delete=False) as pending:
            pending.write(payload)
            temporary = pending.name
        os.replace(temporary, Path(folder)/name)
        return {'name':name, 'pages':counts['pages'], 'bytes':len(payload)}
    raise ValueError('The text exceeds the requested page limit.')`

const denied = () =>
    new HarnessError('native_unsupported', 'Use bounded PDF text and tables with the current request and source references.')
const words = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
const countPattern = '(?:[1-9]|1[0-9]|20|' + words.join('|') + ')'
const count = (value) => (words.includes(value.toLowerCase()) ? words.indexOf(value.toLowerCase()) + 1 : Number(value))

export function requestedPdfPageLimit(question) {
    const limits = []
    if (/\bsingle[- ]page\b/i.test(question)) limits.push(1)
    for (const match of question.matchAll(new RegExp('\\b(' + countPattern + ')[- ]page\\b', 'gi'))) limits.push(count(match[1]))
    for (const match of question.matchAll(
        new RegExp('\\b(at most|up to|no more than|under|fewer than|less than)\\s+(' + countPattern + ')\\s+pages?\\b', 'gi')
    ))
        limits.push(count(match[2]) - (/^(?:under|fewer than|less than)$/i.test(match[1]) ? 1 : 0))
    return limits.length ? Math.min(...limits) : undefined
}

function sourceUrls(sources) {
    const urls = new Set()
    for (const item of sources || []) {
        for (const value of [item?.name, item?.url, item?.source, item?.metadata?.source, item?.metadata?.url]) {
            if (typeof value !== 'string' || value.length > 1024 || /[\x00-\x20\x7f<>"\\]/.test(value)) continue
            try {
                const url = new URL(value)
                if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) urls.add(value)
            } catch {
                // Source labels without URLs do not authorize a citation destination.
            }
        }
    }
    return urls
}

export function openNativePdf(context, specialist, { sources = () => [], render = renderPlaybookPdf } = {}) {
    if (
        !context.checkRole ||
        !specialist.fileAccess ||
        !specialist.codeExecution ||
        specialist.shell ||
        specialist.browser ||
        specialist.trustedOutputs?.length ||
        !requestedDocumentFormats(context).includes('pdf')
    )
        return null
    const pageLimit = requestedPdfPageLimit(context.moduleOptions.nativeSourceTurn.question)
    const allowedProperties = new Set(['name', 'title', 'subtitle', 'blocks', 'pageLimit', 'references'])
    const text = (value, max) => typeof value === 'string' && value.length <= max && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)
    let artifact,
        attempts = 0
    function validate(args) {
        context.assertNativeAuthority()
        if (artifact || attempts >= 2) throw denied()
        if (
            !args ||
            typeof args !== 'object' ||
            Object.keys(args).some((key) => !allowedProperties.has(key)) ||
            typeof args.name !== 'string' ||
            !/^[a-z0-9][a-z0-9._ -]{0,87}\.pdf$/i.test(args.name) ||
            args.name.includes('..') ||
            !text(args.title, 240) ||
            !args.title.trim() ||
            (args.subtitle !== undefined && !text(args.subtitle, 600)) ||
            !Array.isArray(args.blocks) ||
            !args.blocks.length ||
            args.blocks.length > 128 ||
            (args.pageLimit !== undefined && (!Number.isInteger(args.pageLimit) || args.pageLimit < 1 || args.pageLimit > 20)) ||
            (pageLimit !== undefined && (pageLimit < 1 || (args.pageLimit !== undefined && args.pageLimit > pageLimit)))
        )
            throw new NativeAuthoringInputError(denied().message)
        let cells = 0
        for (const block of args.blocks) {
            if (!Array.isArray(block) || block.length !== 2) throw new NativeAuthoringInputError(denied().message)
            const [kind, value] = block
            if (kind === 'table') {
                if (!Array.isArray(value) || value.length !== 2) throw new NativeAuthoringInputError(denied().message)
                const [headers, rows] = value
                if (
                    !Array.isArray(headers) ||
                    !headers.length ||
                    headers.length > 10 ||
                    !headers.every((v) => text(v, 512)) ||
                    !Array.isArray(rows) ||
                    rows.length > 128 ||
                    !rows.every((row) => Array.isArray(row) && row.length === headers.length && row.every((v) => text(v, 512)))
                )
                    throw new NativeAuthoringInputError(denied().message)
                cells += headers.length * (rows.length + 1)
            } else {
                if (!['h', 'p', 'bullet'].includes(kind) || !text(value, 4096)) throw new NativeAuthoringInputError(denied().message)
                cells++
            }
        }
        const approved = sourceUrls(sources())
        const references = args.references ?? [...approved].slice(0, 16)
        if (
            cells > 768 ||
            !Array.isArray(references) ||
            references.length > 16 ||
            !references.every((url) => approved.has(url)) ||
            Buffer.byteLength(JSON.stringify({ ...args, references })) > 32768
        )
            throw new NativeAuthoringInputError(denied().message)
        return { ...args, references, ...(pageLimit !== undefined && { pageLimit: Math.min(args.pageLimit ?? pageLimit, pageLimit) }) }
    }
    return {
        tool: {
            type: 'function',
            function: {
                name: 'render_pdf',
                description:
                    'Create the requested downloadable PDF with the bundled isolated renderer. Supply concise plain-text headings, paragraphs, bullets or tables as [kind,value]. Tables use [headers,rows] with string cells. Preserve source facts and dates; use the source response to write the briefing. References are added from actual current-turn source metadata by default; do not invent citation URLs. No Python imports, filesystem paths or separate execution worker are needed. A failed render may be retried once with shorter wording; never discard required facts.',
                parameters: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                        name: { type: 'string', description: 'A PDF basename, such as briefing.pdf.' },
                        title: { type: 'string' },
                        subtitle: { type: 'string' },
                        blocks: fileBlocksSchema(),
                        pageLimit: { type: 'integer', minimum: 1, maximum: Math.max(1, pageLimit ?? 20) },
                        references: {
                            type: 'array',
                            items: { type: 'string' },
                            description: 'Optional subset of actual source URLs; omit to include the current source references.'
                        }
                    },
                    required: ['name', 'title', 'blocks']
                }
            }
        },
        validate,
        artifact: () => artifact,
        async execute(args) {
            const input = validate(args)
            attempts++
            await pdfRenderSlots.acquire(context.workSignal)
            try {
                context.workSignal?.throwIfAborted()
                context.assertNativeAuthority()
                const result = await render(renderer, input, context.workSignal)
                context.workSignal?.throwIfAborted()
                context.assertNativeAuthority()
                if (
                    !Number.isSafeInteger(result.pages) ||
                    result.pages < 1 ||
                    result.pages > (input.pageLimit ?? 20) ||
                    typeof result.pdf !== 'string' ||
                    result.pdf.length > 350000
                )
                    return {
                        content: JSON.stringify({
                            error: 'The PDF could not be rendered within the requested page and file limits. Condense the wording without dropping required facts, then retry once.'
                        }),
                        error: true
                    }
                const bytes = Buffer.from(result.pdf, 'base64')
                if (
                    bytes.toString('base64') !== result.pdf ||
                    bytes.length > 256 * 1024 ||
                    !bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))
                )
                    throw denied()
                artifact = {
                    name: input.name,
                    type: 'pdf',
                    mime: 'application/pdf',
                    base64: result.pdf,
                    bytes: bytes.length,
                    specialist: specialist.name,
                    mtime: Date.now()
                }
                return { content: JSON.stringify({ name: input.name, pages: result.pages, bytes: bytes.length }), error: false }
            } finally {
                pdfRenderSlots.release()
            }
        }
    }
}
