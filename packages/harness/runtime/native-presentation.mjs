import { HarnessError } from '../errors.mjs'
import { runPresentationWorker } from './native-files.mjs'

export const declaredSavedDrawing = Symbol('declaredSavedDrawing')
const denied = () =>
    new HarnessError('native_unsupported', 'Use the assigned editable presentation builder and the data and images of this report.')
const builder = /^class ([A-Za-z][A-Za-z0-9_]{0,63}):$/u
const maxCode = 32_000

// Take literal class and theme bindings only from this assigned, saved inline
// playbook. A model cannot define its own drawing class or provide its palette.
function savedBuilder(role) {
    const found = new Map()
    for (const text of [role.instructions, ...(role.playbooks ?? []).map((book) => book.content)]) {
        if (typeof text !== 'string' || text.length > 256 * 1024 || !text.includes('add_textbox')) continue
        const lines = text.split(/\r?\n/)
        const theme = lines.findIndex((line) => /^THEMES\s*=\s*\{/u.test(line))
        const end = lines.findIndex((line, index) => index >= theme && /^\}\s*$/u.test(line))
        const font = lines.find((line) => /^FONT\s*=\s*["']/u.test(line))
        const dimensions = lines.find((line) => /^SW,\s*SH,\s*M\s*=/u.test(line))
        if (theme < 0 || end <= theme || end - theme > 80 || !font || !dimensions) continue
        const constants = [...lines.slice(theme, end + 1), font, dimensions].join('\n')
        for (let start = 0; start < lines.length; start++) {
            const name = builder.exec(lines[start])?.[1]
            if (!name) continue
            let last = start + 1
            while (last < lines.length && (!lines[last].trim() || /^\s/u.test(lines[last]))) last++
            const definition = lines.slice(start, last).join('\n').trimEnd()
            if (definition.length <= maxCode && definition.includes('.add_textbox(') && definition.includes('.slides.add_slide('))
                found.set(JSON.stringify([definition, constants]), { definition, constants, name })
            start = last - 1
        }
    }
    return found.size === 1 ? found.values().next().value : null
}

export function assignedPresentation(role, getSource, signal) {
    if (typeof getSource !== 'function') return null
    const saved = savedBuilder(role)
    if (!saved) return null
    const initial = new RegExp('^[A-Za-z][A-Za-z0-9_]{0,47}\\s*=\\s*' + saved.name + '\\(')
    let retained
    return (args, registered) => {
        if (
            !args ||
            typeof args.code !== 'string' ||
            args.code.length > maxCode ||
            Object.keys(args).some((k) => k !== 'reset' && k !== 'code') ||
            (args.reset !== undefined && typeof args.reset !== 'boolean')
        )
            return null
        const code = args.code.replaceAll('\r\n', '\n').trim()
        const definition = code === saved.definition || code.endsWith('\n' + saved.definition)
        const followup = !definition && /^(?:[A-Za-z][A-Za-z0-9_]{0,47}\s*=\s*)?[A-Za-z][A-Za-z0-9_]{0,47}\.save\(/u.test(code)
        if (!definition && !initial.test(code) && !followup) return null
        if (!definition && !registered) throw denied()
        const source = getSource()
        const allowPair = source?.kind === 'csv-report' && typeof source.replacePair === 'function'
        if (!source || (followup && (!retained || !allowPair))) throw denied()
        return async () => {
            signal?.throwIfAborted()
            if (definition) {
                const validated = await runPresentationWorker(
                    { definition: saved.definition, constants: saved.constants, declaration: code },
                    signal
                )
                if (validated.declared !== true) throw denied()
                source.assertCurrent()
                retained = undefined
                return { output: '', [declaredSavedDrawing]: '# The assigned ' + saved.name + ' class was defined in this report session.' }
            }
            if (followup) retained.source.assertCurrent()
            const cell = followup ? retained.cell : code
            const inputFilename = followup ? retained.inputFilename : source.filename
            const result = await runPresentationWorker(
                {
                    definition: saved.definition,
                    constants: saved.constants,
                    cell,
                    ...(allowPair && { allowPair: true }),
                    ...(followup && { followup: code }),
                    filename: inputFilename,
                    ...(source.callerValues
                        ? { callerValues: source.callerValues, callerLayout: source.callerLayout, destination: source.destination }
                        : { values: source.values }),
                    image: source.image
                },
                signal
            )
            source.assertCurrent()
            if (typeof result.output !== 'string' || !result.base64) throw denied()
            if (result.pdf) {
                if (!allowPair || result.filename !== result.stem + '.pptx') throw denied()
                source.replacePair(result.stem, result.base64, result.pdf, result.slides)
            } else {
                if (followup || ![source.filename, 'report.pptx'].includes(result.filename)) throw denied()
                source.replace(result.filename, result.base64)
            }
            const next = allowPair ? getSource() : undefined
            retained = next?.kind === 'csv-report' && next.replacePair ? { cell, inputFilename, source: next } : undefined
            return { output: result.output }
        }
    }
}
