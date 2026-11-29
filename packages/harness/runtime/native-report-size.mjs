import { declaredSavedDrawing } from './native-presentation.mjs'
import { crc32 } from 'node:zlib'
import { TURN_ARTIFACT_BYTES, TURN_IMAGE_LIMITS } from '../images.mjs'
import { HarnessError } from '../errors.mjs'
import { dataRows } from './native-data-rows.mjs'
import { checkGeneratedReports } from './native-files.mjs'
import { verifiedOfficeFile } from './native-tabular-report.mjs'
import { workerSlots } from './native-worker-slots.mjs'
import { resultPacket } from './native-numeric-code.mjs'

const reportFilename =
    /^(?:chart\.png|report\.pptx|report-[0-9a-f]{16}\.(?:png|csv|pptx|xlsx|pdf|docx)|[A-Za-z0-9][A-Za-z0-9 _-]{0,59}\.(?:[xX][lL][sS][xX]|[dD][oO][cC][xX]))$/

// This closure is created by an admitted render and holds only its own finished outputs.
export function reportSizeReader(context, role, outputs) {
    if (
        !outputs ||
        !context.checkRole ||
        context.replay ||
        !context.managedFileOwner ||
        role.shell !== true ||
        role.fileAccess !== true ||
        role.codeExecution !== true
    )
        return null
    return (name, denied, inspect) => {
        context.workSignal?.throwIfAborted()
        context.assertNativeAuthority()
        if (!reportFilename.test(name)) throw denied()
        const matches = outputs().filter((item) => item.name === name && item.specialist === role.name)
        if (matches.length !== 1 || typeof matches[0].base64 !== 'string' || !matches[0].base64) throw denied()
        return inspect ? inspect(matches[0].base64, matches[0]) : Buffer.byteLength(matches[0].base64, 'base64')
    }
}

const denied = () => new HarnessError('native_unsupported', 'Read the size of one completed output from this report.')
const bindName = /^([a-zA-Z][a-zA-Z0-9_]{0,31}) *= *(.+)$/
const reserved = new Set(
    'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield os Path Image zipfile print RuntimeError'.split(
        ' '
    )
)
function literal(text) {
    const m = /^(["'])([^"']+)\1$/.exec(text)
    return m && reportFilename.test(m[2]) ? m[2] : null
}
function assignment(line) {
    const m = bindName.exec(line)
    return m && !reserved.has(m[1]) ? { key: m[1], value: m[2] } : null
}

// Read only PNG chunks from an admitted, generated artifact. Pillow's verify checks
// chunk checksums without inflating the pixel data.
function pngMetadata(encoded, verify) {
    if (encoded.length > 4 * Math.ceil(TURN_IMAGE_LIMITS.bytes / 3)) throw denied()
    const png = Buffer.from(encoded, 'base64')
    if (
        png.length < 33 ||
        !png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ||
        png.readUInt32BE(8) !== 13 ||
        png.toString('latin1', 12, 16) !== 'IHDR'
    )
        throw denied()
    const width = png.readUInt32BE(16),
        height = png.readUInt32BE(20)
    if (!width || !height || crc32(png.subarray(12, 29)) !== png.readUInt32BE(29)) throw denied()
    if (verify) {
        let hasData = false
        for (let offset = 33; offset + 12 <= png.length; ) {
            const length = png.readUInt32BE(offset),
                end = offset + length + 8
            if (end + 4 > png.length || crc32(png.subarray(offset + 4, end)) !== png.readUInt32BE(end)) throw denied()
            const chunk = png.toString('latin1', offset + 4, offset + 8)
            if (chunk === 'IDAT') hasData = true
            if (chunk === 'IEND') {
                if (length !== 0 || !hasData) throw denied()
                return
            }
            offset = end + 4
        }
        throw denied()
    }
    return { width, height }
}

function imageCell(lines, previous) {
    const module = 'from PIL import Image'
    let binding = previous?.module === module ? previous.binding : null
    const assigned = assignment(lines[0] || '')
    const filename = assigned && literal(assigned.value)
    if (filename) {
        binding = { key: assigned.key, name: filename }
        lines.shift()
    }
    let subject,
        field,
        tuple = true
    if (lines.length === 1) {
        const direct = /^print\(Image\.open\((.+)\)\.(size|width|height)\)$/.exec(lines[0])
        if (!direct) return null
        subject = direct[1]
        field = direct[2]
    } else if (lines.length === 2) {
        const block = /^with Image\.open\((.+)\) as ([A-Za-z][A-Za-z0-9_]{0,31}):$/.exec(lines[0])
        if (block && !reserved.has(block[2]) && block[2] !== binding?.key) {
            if (!/^[ \t]+\S/.test(lines[1])) return null
            const body = lines[1].trimStart()
            subject = block[1]
            if (body === block[2] + '.verify()') field = 'verify'
            else field = ['size', 'height', 'width'].find((key) => body === 'print(' + block[2] + '.' + key + ')')
            if (!field) return null
        } else {
            const unpack = /^([A-Za-z][A-Za-z0-9_]*) *, *([A-Za-z][A-Za-z0-9_]*) *= *Image\.open\((.+)\)\.size$/.exec(lines[0])
            const output = /^print\(([A-Za-z][A-Za-z0-9_]*), *([A-Za-z][A-Za-z0-9_]*)\)$/.exec(lines[1])
            if (
                !unpack ||
                !output ||
                reserved.has(unpack[1]) ||
                reserved.has(unpack[2]) ||
                unpack[1] === unpack[2] ||
                unpack[1] !== output[1] ||
                unpack[2] !== output[2] ||
                [unpack[1], unpack[2]].includes(binding?.key)
            )
                return null
            subject = unpack[3]
            field = 'size'
            tuple = false
        }
    } else return null
    const name = binding && subject === binding.key ? binding.name : literal(subject)
    if (!name?.endsWith('.png')) return null
    return {
        name,
        next: { module, binding },
        inspect: (encoded) => pngMetadata(encoded, field === 'verify'),
        silent: field === 'verify',
        render: (info) =>
            field === 'size' ? (tuple ? '(' + info.width + ', ' + info.height + ')' : info.width + ' ' + info.height) : String(info[field])
    }
}

// zipfile.testzip() visits and checks every member. The fixed renderer already did
// this on the exact immutable byte string while it was inside the document worker.
function officeCell(lines, previous) {
    let binding = previous?.module === 'import zipfile' ? previous.binding : null
    const assigned = assignment(lines[0] || '')
    const filename = assigned && literal(assigned.value)
    if (filename) {
        binding = { key: assigned.key, name: filename }
        lines.shift()
    }
    const direct =
        lines.length === 1 && /^print\(zipfile\.is_zipfile\(([^()]+)\) and zipfile\.ZipFile\(\1\)\.testzip\(\) is None\)$/.exec(lines[0])
    const block = /^with zipfile\.ZipFile\((.+)\) as ([A-Za-z][A-Za-z0-9_]{0,31}):$/.exec(lines[0] || '')
    if (!direct && (!block || reserved.has(block[2]) || block[2] === binding?.key)) return null
    const subject = (direct || block)[1]
    const name = binding && subject === binding.key ? binding.name : literal(subject)
    if (!name || !/\.(?:xlsx|docx|pptx)$/.test(name)) return null
    let silent = false
    if (block) {
        const call = block[2] + '.testzip()'
        const body = lines[1]?.trimStart()
        const indent = lines[1]?.match(/^[ \t]+/)?.[0]
        if (!indent) return null
        silent = lines.length === 3 && body === 'if ' + call + ' is not None:'
        if (silent) {
            if (
                !lines[2].startsWith(indent) ||
                !/^[ \t]+raise RuntimeError\((["'])([^"'\\\x00-\x1f]{0,160})\1\)$/.test(lines[2].slice(indent.length))
            )
                return null
        } else if (lines.length !== 2 || body !== 'print(' + call + ')') return null
    }
    return {
        name,
        next: { module: 'import zipfile', binding },
        silent,
        inspect: (_encoded, file) => {
            if (!verifiedOfficeFile(file)) throw denied()
        },
        render: () => (direct ? 'True' : 'None')
    }
}

// Recognize a complete metadata cell. Never execute Python or resolve a path.
function metadata(args, previous) {
    if (
        !args ||
        Array.isArray(args) ||
        Object.keys(args).some((k) => k !== 'code' && k !== 'reset') ||
        (args.reset !== undefined && typeof args.reset !== 'boolean') ||
        typeof args.code !== 'string' ||
        args.code.length > 768
    )
        return null
    const lines = args.code
        .trimEnd()
        .split(/\r?\n/)
        .map((line) => line.trimEnd())
    const module =
        lines[0] === 'import zipfile' ||
        lines[0] === 'import os' ||
        lines[0] === 'from pathlib import Path' ||
        lines[0] === 'from PIL import Image'
            ? lines.shift()
            : previous?.module
    if (!module) return null
    if (module === 'import zipfile') return officeCell(lines, previous)
    if (module === 'from PIL import Image') return imageCell(lines, previous)
    const last = /^print\((.+)\)$/.exec(lines.pop() || '')
    if (!last || lines.length > 2) return null
    let expr = last[1]
    const pathlib = module === 'from pathlib import Path'
    const pathLiteral = (value) => (pathlib ? literal(/^Path\((.+)\)$/.exec(value)?.[1] || '') : literal(value))
    const assigned = assignment(lines[0] || '')
    const filename = assigned && pathLiteral(assigned.value)
    let binding = previous?.module === module ? previous.binding : null
    if (filename) {
        binding = { key: assigned.key, name: filename }
        lines.shift()
    }
    const boundName = binding?.name
    const next = { module, binding }
    if (lines.length) {
        const sizeBinding = assignment(lines.shift())
        if (lines.length || !sizeBinding || expr !== sizeBinding.key || (boundName && sizeBinding.key === binding.key)) return null
        expr = sizeBinding.value
    }

    if (boundName && !pathlib) {
        const str =
            /^f(["'])([^"'\\{}\x00-\x1f]{0,80})\{os\.path\.basename\((\w+)\)\}([^"'\\{}\x00-\x1f]{0,80})\{os\.path\.getsize\((\w+)\)\s*\/\/\s*1024\}([^"'\\{}\x00-\x1f]{0,80})\1$/u.exec(
                expr
            )
        if (str && str[3] === binding.key && str[5] === binding.key)
            return {
                name: boundName,
                next,
                formatted: true,
                render: (size) => str[2] + boundName + str[4] + Math.floor(size / 1024) + str[6]
            }
    }
    const size = pathlib ? /^(.+)\.stat\(\)\.st_size(\s*==\s*0)?$/.exec(expr) : /^os\.path\.getsize\((.+)\)(\s*\/\/\s*1024)?$/.exec(expr)
    if (!size) return null
    const name = boundName && size[1] === binding.key ? boundName : pathLiteral(size[1])
    if (!name) return null
    const render = (bytes) => {
        if (!size[2]) return String(bytes)
        if (pathlib) return bytes === 0 ? 'True' : 'False'
        return String(Math.floor(bytes / 1024))
    }
    return { name, next, render }
}

// Keep the helper source between calls. Resolve every filename again from this
// delegation's render closure before running or delivering the Python result.
function reportValidation(args, previous) {
    const source = args?.code
    if (
        typeof source !== 'string' ||
        source.length > 4096 ||
        Object.keys(args).some((key) => key !== 'code' && key !== 'reset') ||
        (args.reset !== undefined && typeof args.reset !== 'boolean')
    )
        return null
    const lines = source.trimEnd().split(/\r?\n/)
    const call = /^([A-Za-z][A-Za-z0-9_]{0,31})\(\[([^\[\]\n]+)\]\)$/.exec(lines.pop() || '')
    if (!call) return null
    const names = call[2].split(',').map((item) => literal(item.trim()))
    if (names.length > 4 || names.some((name) => !name) || new Set(names).size !== names.length) return null
    const helper = lines.length ? lines.join('\n') : previous?.helper
    if (!helper || !helper.includes('\ndef ' + call[1] + '(') || !/^import (?:os|zipfile)(?:, *(?:os|zipfile))?\n/.test(helper)) return null
    return { names, helper, helperName: call[1], code: helper + '\n' + call[0] }
}

const description =
    'After generating an output in this report, use import os with print(os.path.getsize("filename")) or from pathlib import Path with print(Path("filename").stat().st_size). For a generated PNG, from PIL import Image supports Image.open(filename).size, width, height or verify() in a with block. Generated Office files support zipfile.ZipFile(filename) with testzip(). For multiple generated outputs, a read-only Python helper can loop over their exact filenames and print byte-size and integrity checks. Bind one exact output filename to a variable and reuse its metadata within this report. reset:true starts the metadata cell with a fresh binding.'
export function openReportSizeCode(read, plot, signal, presentation, destination, assignedOffice) {
    if (!read && !presentation) return plot
    const toolDescription = !read
        ? 'Use the assigned presentation class and only the caller’s current slide content. Save to the requested filename or its issued destination: ' +
          destination
        : description + (assignedOffice ? ' Use the saved Office helper with a basename and the exact verified report rows.' : '')
    const tool = plot?.tool || {
        type: 'function',
        function: {
            name: 'execute_code',
            parameters: {
                type: 'object',
                properties: { code: { type: 'string' }, reset: { type: 'boolean' } },
                required: ['code'],
                additionalProperties: false
            }
        }
    }
    const turns = workerSlots(1, 64, 'The report metadata session is busy.')
    let previous
    let count = 0
    function validate(args) {
        if (assignedOffice?.(args) || presentation?.(args, !args?.reset && previous?.builder)) return
        const cell = read && metadata(args, args?.reset === true ? null : previous)
        if (cell) {
            read(cell.name, denied)
            return
        }
        const validator = read && reportValidation(args, args?.reset ? null : previous)
        if (validator) {
            for (const name of validator.names) read(name, denied)
            return
        }
        if (plot) return plot.validate(args)
        throw denied()
    }
    async function execute(args) {
        await turns.acquire(signal)
        try {
            const createOfficeDocument = assignedOffice?.(args)
            const draw = !createOfficeDocument && presentation?.(args, !args?.reset && previous?.builder)
            const cell = read && !draw && !createOfficeDocument && metadata(args, args?.reset === true ? null : previous)
            const validator = read && !cell && !createOfficeDocument && reportValidation(args, args?.reset ? null : previous)
            if (!createOfficeDocument && !draw && !cell && !validator) {
                if (plot) return await plot.execute(args)
                throw denied()
            }
            const start = performance.now()
            let text, output, next, declared
            if (createOfficeDocument) {
                text = output = (await createOfficeDocument()).output
            } else if (draw) {
                const rendered = await draw()
                declared = rendered[declaredSavedDrawing]
                text = output = rendered.output
                next = { builder: true }
            } else if (validator) {
                const get = (name) =>
                    read(name, denied, (encoded, file) => {
                        if (/\.(?:docx|xlsx|pptx)$/i.test(name) && !verifiedOfficeFile(file)) throw denied()
                        return encoded
                    })
                const files = Object.fromEntries(validator.names.map((name) => [name, get(name)]))
                if (Object.values(files).reduce((sum, encoded) => sum + Buffer.byteLength(encoded, 'base64'), 0) > TURN_ARTIFACT_BYTES)
                    throw denied()
                const checked = await checkGeneratedReports(validator.code, files, signal)
                if (typeof checked.output !== 'string') throw denied()
                text = checked.output
                output = (await dataRows('clean_stdout', text, signal)).output
                for (const name of validator.names) if (get(name) !== files[name]) throw denied()
                next = { helper: validator.helper, helperName: validator.helperName }
            } else {
                const bytes = read(cell.name, denied, cell.inspect)
                text = cell.silent ? '' : cell.render(bytes) + '\n'
                output = text
                if (cell.formatted) {
                    output = (await dataRows('clean_stdout', text, signal)).output
                    if (read(cell.name, denied) !== bytes) throw denied()
                }
                next = cell.next
            }
            const result = JSON.parse(resultPacket(start, output, undefined, Buffer.byteLength(text)))
            const reused = count > 0 && !args.reset
            result.kernel = {
                mode: 'session',
                reused,
                execution_count: reused ? count + 1 : 1,
                state_reset: count > 0 && args.reset === true
            }
            // Small metadata reads and saved validators use the same Python session.
            // A new binding can replace a helper or filename with the same name.
            const retained = args.reset ? {} : { ...previous }
            if (next?.helperName && retained.binding?.key === next.helperName) delete retained.binding
            if (cell && retained.helperName && new RegExp('\\b' + retained.helperName + '\\b').test(args.code)) {
                delete retained.helper
                delete retained.helperName
            }
            previous = { ...retained, ...next }
            count = result.kernel.execution_count
            const content = JSON.stringify(result)
            return declared ? { content, [declaredSavedDrawing]: declared } : content
        } finally {
            turns.release()
        }
    }
    return {
        tool: {
            ...tool,
            function: {
                ...tool.function,
                description: plot ? plot.tool.function.description : toolDescription,
                parameters: {
                    ...tool.function.parameters,
                    properties: {
                        ...tool.function.parameters.properties,
                        code: { ...tool.function.parameters.properties.code, description: toolDescription },
                        reset: { type: 'boolean' }
                    }
                }
            }
        },
        validate,
        execute
    }
}
