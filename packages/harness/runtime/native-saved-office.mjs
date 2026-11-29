import { createHash } from 'node:crypto'
import { HarnessError } from '../errors.mjs'
import { renderFixedDocuments } from './native-files.mjs'

// This is the reviewed literal helper in the saved report assignment. Its
// implementation is interpreted as data below the tool boundary, never imported.
const formats = {
    xlsx: {
        declaration: /^def make_xlsx\(name, sheets\):\n(?:[ \t][^\n]*(?:\n|$)|\n)*/gmu,
        hash: '5ac407c935aeee5eb6ed6036f465245f9b06b56e4660446352bb3b148bb27e06',
        call: /\bmake_xlsx\s*\(/u,
        cell: 'workbookCell',
        name: 'workbookName'
    },
    docx: {
        declaration: /^def make_docx\(name, title, subtitle, sections\):\n(?:[ \t][^\n]*(?:\n|$)|\n)*/gmu,
        hash: '5512f7061926a200d32a58f2583ad68559929c0e1a78242a1a2a888de8d0ae0c',
        call: /\bmake_docx\s*\(/u,
        cell: 'documentCell',
        name: 'documentName'
    }
}
const digest = (text) => createHash('sha256').update(text).digest('hex')
const denied = () => new HarnessError('native_unsupported', 'Use the assigned report helper with this report’s verified rows.')

export function assignedOfficeReport(role, format, getSource, signal) {
    const recipe = formats[format]
    if (!recipe || typeof getSource !== 'function') return
    const assigned = [role.instructions, ...(role.playbooks ?? []).map((book) => book.content)].some((text) => {
        if (typeof text !== 'string' || text.length > 256 * 1024) return false
        const definitions = text.replaceAll('\r\n', '\n').matchAll(recipe.declaration)
        return Array.from(definitions).some((part) => digest(part[0].trimEnd()) === recipe.hash)
    })
    if (!assigned) return
    return (args) => {
        if (typeof args?.code !== 'string' || !recipe.call.test(args.code)) return
        if (
            args.code.length > 32000 ||
            Object.keys(args).some((key) => key !== 'code' && key !== 'reset') ||
            (args.reset !== undefined && typeof args.reset !== 'boolean')
        )
            throw denied()
        const source = getSource(format)
        if (!source) throw denied()
        const cell = args.code.trim()
        if (digest(cell) === recipe.hash) return async () => ({ output: '' })
        return async () => {
            source.assertCurrent()
            const document = await renderFixedDocuments(
                { ...source.record, [recipe.cell]: cell, ...(source.documentImage && { documentImage: source.documentImage }) },
                signal
            )
            source.assertCurrent()
            const name = document[recipe.name]
            const data = document.documents?.[format]
            if (typeof name !== 'string' || !data) throw denied()
            source.replace(name, data)
            return { output: name + '\n' }
        }
    }
}
