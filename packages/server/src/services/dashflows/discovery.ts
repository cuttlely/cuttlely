import { AppError } from '../../errors/appError'
import { contextFor, loadHarness } from '../harnesses'

// Only the server can attach this callback. The normal specialist bridge checks the
// exact binding, credential, signature, parameter schema and read-only limits.
export function dashboardReader(mod: any, record: any) {
    let context: ReturnType<typeof contextFor> | undefined
    return async (item: any, params: any, fences: Record<string, unknown> = {}) => {
        const bridge = await loadHarness('bridge.mjs')
        const ctx = await (context ??= contextFor(record))
        let fields: unknown
        const inspect = item.columns?.length === 0
        const raw = await bridge.executeSpecialistTool(record.name, item.specialist, item.name, params, {
            ...ctx,
            harness: record,
            bindingIndex: item.bindingIndex,
            ...fences,
            ...(inspect
                ? {
                      flowOptions: {
                          ...ctx.flowOptions,
                          captureDashflowColumns: (columns: unknown) => {
                              fields = columns
                          }
                      }
                  }
                : {})
        })
        if (!inspect) return raw
        const { pin } = mod.sourceFor(record, item.key)
        const result = typeof raw === 'string' ? JSON.parse(raw) : raw
        const dashflowColumns = mod.discoverColumns(result, pin, { hash: item.hash, params }, fields)
        return { ...result, dashflowColumns }
    }
}

// Reuse observations only within this request, for the exact source and arguments.
export function designReader(mod: any, record: any) {
    const run = dashboardReader(mod, record)
    const reads = new Map<string, Promise<any>>()
    return (item: any, params: any) => {
        const key = JSON.stringify([item.key, item.hash, Object.entries(params).sort(([a], [b]) => a.localeCompare(b))])
        let pending = reads.get(key)
        if (!pending) {
            pending = run(item, params).catch((error: any) => {
                if ((error instanceof mod.DashFlowError && error.status !== 422) || (error instanceof AppError && error.statusCode !== 422))
                    throw error
                throw new AppError(
                    422,
                    'Could not verify “' + (item.displayName || item.name) + '”. Check its connection and inputs, or choose another source.'
                )
            })
            reads.set(key, pending)
        }
        return pending
    }
}

export async function resolveBindings(mod: any, record: any, definition: any, items: any[], read: ReturnType<typeof designReader>) {
    const pending = new Map<string, any>()
    for (const card of definition.cards) {
        for (const ref of [card, card.lookup].filter(Boolean)) {
            const item = items.find((i) => i.key === ref.source)
            if (!item || item.hash !== ref.hash) throw new AppError(409, 'The tested source changed. Select it again.')
            if (!item.columns.length) {
                mod.checkSourceArguments(item, ref.params)
                pending.set(JSON.stringify([item.key, ref.params]), { item, params: ref.params })
            }
        }
    }
    const observed = new Map<string, any>()
    for (const { item, params } of pending.values()) {
        const { dashflowColumns } = await read(item, params)
        const previous = observed.get(item.key)
        if (previous && JSON.stringify(previous.columns) !== JSON.stringify(dashflowColumns))
            throw new AppError(422, 'The result columns vary by selection. Choose a consistent source.')
        observed.set(item.key, { ...item, columns: dashflowColumns })
    }
    return items.map((item) => observed.get(item.key) || item)
}

export type Selection = { item: any; params: Record<string, unknown> }

// Rank locally before sending a bounded inventory. Repeated specialist bindings
// must not crowd out less common queries on large harnesses.
export function shortlist(items: any[], question: string) {
    const words = (s: string) =>
        s
            .toLowerCase()
            .match(/[a-z0-9]+/g)
            ?.map((w) => w.replace(/s$/, '')) || []
    const tokens = [...new Set(words(question).filter((w) => w.length > 2))]
    const ranked = items
        .map((item) => {
            const name = words([item.displayName, item.name].join(' '))
            const description = words(String(item.purpose || ''))
            const score =
                tokens.reduce((s, t) => s + (name.includes(t) ? 5 : description.includes(t) ? 1 : 0), 0) +
                (name.includes('dash') || name.includes('dashboard') ? 3 : 0)
            return { item, score }
        })
        .sort((a, b) => b.score - a.score)
    const seen = new Set<string>()
    const candidates: any[] = []
    for (const { item } of ranked) {
        const id = JSON.stringify([item.hash, item.name, item.params])
        if (seen.has(id)) continue
        seen.add(id)
        candidates.push(item)
        if (candidates.length === 64) break
    }
    return candidates
}

export function inventory(candidates: any[]) {
    let budget = 39000
    const sources = []
    for (const item of candidates) {
        const entry: { source: number; [key: string]: unknown } = {
            source: sources.length,
            name: String(item.displayName || item.name).slice(0, 120),
            specialist: String(item.specialist).slice(0, 80),
            purpose: String(item.purpose || '').slice(0, 190),
            parameters: item.params.map((p: any) => ({
                name: p.name,
                type: p.type,
                required: (p.required && p.default === undefined) || undefined,
                choices: p.allowedValues?.slice(0, 12),
                min: p.min,
                max: p.max
            }))
        }
        budget -= JSON.stringify(entry).length + 1
        if (budget < 0) break
        sources.push(entry)
    }
    return sources
}

export function selectedSources(mod: any, choices: any, items: any[], limit: number): Selection[] {
    if (
        !Array.isArray(choices) ||
        !choices.length ||
        choices.length > limit ||
        new Set(choices.map((x) => x?.source)).size !== choices.length
    )
        throw new AppError(422, 'Choose a more specific measure or time period.')
    return choices.map((x: any) => {
        const item = Number.isInteger(x?.source) && items[x.source]
        const params = x?.params === undefined ? {} : x.params
        if (
            !item ||
            Object.keys(x).some((k) => k !== 'source' && k !== 'params') ||
            !params ||
            typeof params !== 'object' ||
            Array.isArray(params)
        )
            throw new AppError(422, 'The suggested source is unavailable.')
        // Validate all bindings before the first read, including unknown keys and bounds.
        mod.checkSourceArguments(item, params)
        return { item, params }
    })
}

export async function previewDesign(mod: any, record: any, definition: any, items: any[], read: ReturnType<typeof designReader>) {
    const cards = []
    const previews = []
    const unavailable: string[] = []
    const schemas = new Map<string, unknown>()
    for (const card of definition.cards) {
        const one = { ...definition, cards: [card] }
        try {
            const scoped = await resolveBindings(mod, record, one, items, read)
            if (mod.validateBindings(one, scoped).length) throw new AppError(422, 'Unsupported fields')
            const snapshot = await mod.materialize(one, record, read)
            const { rows } = snapshot.cards[0]
            const source = scoped.find((i: any) => i.key === card.source)
            schemas.set(source.key, { key: source.key, hash: source.hash, columns: source.columns })
            cards.push(card)
            previews.push({
                cardId: card.id,
                count: rows.length,
                rows: rows.slice(0, card.kind === 'table' ? 3 : 20).map((row: any) => {
                    const keys =
                        card.kind === 'table'
                            ? card.columns || Object.keys(row).slice(0, 5)
                            : [card.labelField, card.valueField].filter(Boolean)
                    return Object.fromEntries(
                        keys
                            .filter((key: string) => Object.prototype.hasOwnProperty.call(row, key))
                            .map((key: string) => {
                                const value = row[key]
                                return [
                                    key,
                                    typeof value === 'string'
                                        ? value.slice(0, 160)
                                        : typeof value === 'object' && value !== null
                                        ? '…'
                                        : value
                                ]
                            })
                    )
                })
            })
        } catch (error) {
            if (error instanceof AppError && error.statusCode !== 422) throw error
            if (error instanceof mod.DashFlowError && (error as any).status !== 422) throw error
            if (!(error instanceof AppError || error instanceof mod.DashFlowError)) throw error
            unavailable.push(card.title)
        }
    }
    if (!cards.length)
        throw new AppError(422, 'No card could be verified. Check the selected harness connection, query inputs and result limits.')
    return { definition: { ...definition, cards }, previews, schemas: [...schemas.values()], unavailable }
}
