import { HarnessError } from '../errors.mjs'
import { NativeAuthoringInputError } from './native-authoring-input.mjs'
import { matchesTurnType, TURN_FILE_TYPES, TURN_IMAGE_TYPES } from '../images.mjs'
import { requestedArtifactFormats } from './native-pin-presentation.mjs'
import { renderAuthoredFile } from './native-files.mjs'
import { pdfRenderSlots } from './native-playbook-pdf.mjs'
import { fileBlocksSchema } from './native-file-blocks.mjs'

const denied = () => new HarnessError('native_unsupported', 'Use the requested file format with bounded text and rectangular tables.')
const validText = (value, max = 4096) => typeof value === 'string' && value.length <= max && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)
const validCell = (value) =>
    value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)) || validText(value, 512)

// These tools author files; they do not execute model-supplied code or templates.
// Existing SQL projections, uploaded-report analysis and caller JSON keep their paths.
export function openNativeAuthoring(context, specialist, { render = renderAuthoredFile } = {}) {
    if (
        !context.checkRole ||
        !specialist.codeExecution ||
        !specialist.fileAccess ||
        specialist.shell ||
        specialist.browser ||
        specialist.trustedOutputs?.length
    )
        return null
    const requested = requestedArtifactFormats(context)
    if (requested.filter((format) => format !== 'png').length > 4)
        throw new HarnessError('file_limit', 'Request at most four document or CSV downloads in one turn. A PNG can accompany them.')
    const formats = requested.filter((format) => format !== 'pdf')
    if (!formats.length) return null
    const words = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
    const requestedSlides = new RegExp('\\b([1-9]|1[0-9]|20|' + words.join('|') + ')[ -]slides?\\b', 'i').exec(
        context.moduleOptions.nativeSourceTurn.question
    )
    const slideCount = requestedSlides ? words.indexOf(requestedSlides[1].toLowerCase()) + 1 || Number(requestedSlides[1]) : undefined
    const artifacts = new Map(),
        attempts = new Map()
    function validate(args) {
        context.assertNativeAuthority()
        if (args && (artifacts.has(args.format) || (attempts.get(args.format) || 0) >= 2)) throw denied()
        if (
            !args ||
            Object.keys(args).some((key) => !['name', 'format', 'title', 'blocks'].includes(key)) ||
            !formats.includes(args.format) ||
            !validText(args.title, 240) ||
            !args.title.trim() ||
            typeof args.name !== 'string' ||
            !/^[a-z0-9][a-z0-9._ -]{0,87}\.(docx|xlsx|pptx|csv|png)$/i.test(args.name) ||
            args.name.includes('..') ||
            !args.name.endsWith('.' + args.format) ||
            !Array.isArray(args.blocks) ||
            !args.blocks.length ||
            args.blocks.length > 128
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
                    !headers.every((v) => validText(v, 512)) ||
                    !Array.isArray(rows) ||
                    rows.length > 128 ||
                    !rows.every((row) => Array.isArray(row) && row.length === headers.length && row.every(validCell))
                )
                    throw new NativeAuthoringInputError(denied().message)
                cells += headers.length * (rows.length + 1)
            } else {
                if (!['h', 'p', 'bullet'].includes(kind) || !validText(value) || (['xlsx', 'csv'].includes(args.format) && kind !== 'h'))
                    throw new NativeAuthoringInputError(denied().message)
                cells++
            }
        }
        if (
            cells > 768 ||
            Buffer.byteLength(JSON.stringify(args)) > 32768 ||
            (args.format === 'csv' && (args.blocks.length !== 1 || args.blocks[0][0] !== 'table'))
        )
            throw new NativeAuthoringInputError(denied().message)
        if (args.format === 'pptx' && slideCount !== undefined) {
            const count = args.blocks.filter(([kind]) => kind === 'h').length + (args.blocks[0][0] === 'h' ? 0 : 1)
            if (count !== slideCount)
                throw new NativeAuthoringInputError(`Supply exactly ${slideCount} slides, starting each with an h block.`)
        }
        return args
    }
    return {
        tool: {
            type: 'function',
            function: {
                name: 'render_file',
                description:
                    'Create an actual downloadable file with the bundled isolated renderer. Use [kind,value] blocks: h (heading), p (paragraph), bullet, or table with [headers,rows]. PowerPoint h starts a slide: use exactly the requested slides, concise text and at most 12 table rows per slide. Word retains editable text/tables. Excel accepts h (worksheet name) and table only; preserves numeric/boolean/null cells and literal strings, freezes headers and adds filters. CSV accepts exactly one table and preserves rows with spreadsheet formula protection. PNG renders a readable text/table image. Include actual source dates and source references as text when required. No Python, imports, paths, templates or external worker configuration. Retry a layout error once with shorter sections.',
                parameters: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                        name: { type: 'string' },
                        format: { type: 'string', enum: formats },
                        title: { type: 'string' },
                        blocks: fileBlocksSchema(true)
                    },
                    required: ['name', 'format', 'title', 'blocks']
                }
            }
        },
        validate,
        formats,
        artifacts: () => [...artifacts.values()],
        async execute(args) {
            validate(args)
            attempts.set(args.format, (attempts.get(args.format) || 0) + 1)
            await pdfRenderSlots.acquire(context.workSignal)
            try {
                context.workSignal?.throwIfAborted()
                context.assertNativeAuthority()
                const result = await render({ format: args.format, title: args.title, blocks: args.blocks }, context.workSignal)
                context.workSignal?.throwIfAborted()
                context.assertNativeAuthority()
                if (result.error) return { content: JSON.stringify({ error: result.error }), error: true }
                if (typeof result.base64 !== 'string' || result.base64.length > 14 * 1024 ** 2) throw denied()
                const bytes = Buffer.from(result.base64, 'base64')
                if (
                    !matchesTurnType(args.format, bytes) ||
                    bytes.toString('base64') !== result.base64 ||
                    bytes.length > (args.format === 'png' ? 5 : 10) * 1024 ** 2
                )
                    throw denied()
                const type = TURN_FILE_TYPES['.' + args.format] || TURN_IMAGE_TYPES['.' + args.format]
                artifacts.set(args.format, {
                    ...type,
                    name: args.name,
                    base64: result.base64,
                    bytes: bytes.length,
                    specialist: specialist.name,
                    mtime: Date.now()
                })
                return { content: JSON.stringify({ name: args.name, bytes: bytes.length, format: args.format }), error: false }
            } finally {
                pdfRenderSlots.release()
            }
        }
    }
}
