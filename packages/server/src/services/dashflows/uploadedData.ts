import { createHash, randomUUID } from 'node:crypto'

type Field = { name: string; type: 'text' | 'numeric' | 'date' }
type Cell = string | number | null
export type FileData = { columns: Field[]; rows: Cell[][] }
export const isUpload = (name: unknown): name is string => typeof name === 'string' && name.startsWith('upload:')
export const fileHash = (content: string) => createHash('sha256').update(content).digest('hex')
export const safeField = (name: unknown) =>
    typeof name === 'string' && /^[a-z][a-z0-9_]{0,62}$/.test(name) && !['constructor', 'prototype'].includes(name)
export function parseFileData(input: FileData): FileData {
    const invalid = () => new Error('Use 1–40 distinct columns with simple headings and up to 5,000 data rows.')
    if (
        !Array.isArray(input?.columns) ||
        !input.columns.length ||
        input.columns.length > 40 ||
        !Array.isArray(input.rows) ||
        !input.rows.length ||
        input.rows.length > 5000
    )
        throw invalid()
    const names = new Set()
    const columns = input.columns.map((c) => {
        if (!safeField(c?.name) || names.has(c.name) || !['numeric', 'text', 'date'].includes(c.type)) throw invalid()
        names.add(c.name)
        return { name: c.name, type: c.type }
    })
    const rows = input.rows.map((row, i) => {
        if (!Array.isArray(row) || row.length !== columns.length) throw invalid()
        return row.map((value, j) => {
            if (value === null || value === '') return null
            const { name, type } = columns[j]
            const bad = () => new Error('Check row ' + (i + 1) + ' in ' + name + '. Choose another column type or correct the value.')
            if (typeof value !== 'string' && !(typeof value === 'number' && Number.isFinite(value))) throw bad()
            const text = String(value)
            if (text.length > 2000 || text.includes('\u0000')) throw bad()
            if (type === 'numeric' && (!/^-?\d{1,24}(?:\.\d{1,16})?$/.test(text) || !Number.isFinite(Number(text)))) throw bad()
            if (
                type === 'date' &&
                (!/^\d{4}-\d\d-\d\d$/.test(text) ||
                    !Number.isFinite(Date.parse(text)) ||
                    new Date(text).toISOString().slice(0, 10) !== text)
            )
                throw bad()
            return text
        })
    })
    if (Buffer.byteLength(JSON.stringify({ columns, rows })) > 512000)
        throw new Error('Choose fewer rows or columns. The selected data exceeds 500 KB.')
    return { columns, rows }
}

export function fileSourceItem(file: { id: string; hash: string; title: string; columns: Field[] }) {
    return {
        key: 'upload:' + file.id,
        hash: file.hash,
        columns: file.columns,
        params: [],
        name: file.title,
        displayName: file.title,
        specialist: 'Private upload',
        purpose: 'Imported records',
        version: 1
    }
}

export function validFileColumns(columns: unknown): columns is Field[] {
    if (!Array.isArray(columns) || !columns.length || columns.length > 40) return false
    const names = new Set<string>()
    return columns.every((c) => {
        if (!c || !safeField(c.name) || names.has(c.name) || !['numeric', 'text', 'date'].includes(c.type)) return false
        names.add(c.name)
        return true
    })
}

export function fileSource(file: { id: string; hash: string; title: string; importedAt: string; content: string }) {
    if (fileHash(file.content) !== file.hash) throw new Error('File verification failed.')
    const parsed: FileData = JSON.parse(file.content)
    return {
        item: fileSourceItem({ ...file, columns: parsed.columns }),
        importedAt: file.importedAt,
        rows: parsed.rows.map((row) => Object.fromEntries(parsed.columns.map((c, i) => [c.name, row[i]])))
    }
}

export function fileDefinitionProblem(def: any, item: ReturnType<typeof fileSourceItem>) {
    if (
        def.visibility !== 'personal' ||
        def.harness !== item.key ||
        def.intervalSeconds ||
        def.delivery ||
        def.audience ||
        def.refreshOnOpenSeconds ||
        !def.cards.length ||
        def.cards.some(
            (c: any) =>
                c.source !== item.key ||
                c.hash !== item.hash ||
                c.lookup ||
                c.comparison ||
                c.selectionCountPath ||
                c.rowsPath ||
                c.completePath ||
                Object.keys(c.params).length
        )
    )
        return 'Use one private uploaded dataset and on-demand refresh only.'
    return null
}

export function checkFileDefinition(def: any, source: ReturnType<typeof fileSource>, mod: any) {
    const { item } = source
    const problem = fileDefinitionProblem(def, item)
    if (problem) throw new Error(problem)
    const problems = mod.validateBindings(def, [item])
    if (problems.length) throw new Error('Choose fields from this file for every card.')
}

export function fileSnapshot(def: any, source: ReturnType<typeof fileSource>, mod: any, math: any) {
    checkFileDefinition(def, source, mod)
    const { item, rows: inputs, importedAt } = source
    const cards = def.cards.map((card: any) => {
        const spec = card.aggregateSql ? math.describeAggregate(card.aggregateSql, item.columns) : null
        const rows = spec ? math.aggregateRows(inputs, spec) : inputs
        const bad = () => new Error('Check the fields for “' + card.title + '”. Choose a number to chart or use a table.')
        if (card.kind === 'metric' && rows.length !== 1) throw bad()
        if (card.kind !== 'table') {
            if (rows.length > 500) throw new Error('Group the values into 500 or fewer categories, or choose a table.')
            for (const row of rows) {
                const v = row[card.valueField]
                if (
                    v !== null &&
                    (!Number.isFinite(Number(v)) ||
                        String(v).trim() === '' ||
                        (['donut', 'pipeline', 'stacked'].includes(card.kind) && Number(v) < 0))
                )
                    throw bad()
                if (card.kind === 'scatter' && (!Number.isFinite(Number(row[card.labelField])) || row[card.labelField] == null)) throw bad()
            }
        }
        return {
            cardId: card.id,
            rows,
            ...(spec ? { evidenceRows: inputs } : {}),
            source: {
                harness: item.key,
                pin: item.name,
                hash: item.hash,
                version: 1,
                id: item.key,
                scope: card.scope,
                params: {},
                ...(spec ? { groupBy: spec.dimension || null } : {})
            },
            fetchedAt: importedAt
        }
    })
    if (Buffer.byteLength(JSON.stringify(cards)) > 8000000)
        throw new Error('This file and its evidence exceed 8 MB. Remove some cards or columns.')
    return { id: randomUUID(), refreshedAt: new Date().toISOString(), cards }
}

export function previewFileCards(input: any, mod: any, math: any) {
    const content = JSON.stringify(parseFileData(input))
    const file = fileSource({
        id: 'preview',
        hash: fileHash(content),
        importedAt: new Date().toISOString(),
        content,
        title: 'Private preview'
    })
    const def = mod.validateDefinition({
        title: 'Preview',
        harness: file.item.key,
        visibility: 'personal',
        intervalSeconds: 0,
        cards: input.cards.map((c: any) => ({ ...c, source: file.item.key, hash: file.item.hash }))
    })
    const result = fileSnapshot(def, file, mod, math)
    return result.cards.map(({ cardId, rows }: any, i: number) => ({
        cardId,
        count: rows.length,
        rows: def.cards[i].kind === 'table' ? rows.slice(0, 20) : rows
    }))
}
