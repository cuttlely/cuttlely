import { contextFor, loadHarness } from '../harnesses'

// Only the server can attach this callback. The normal specialist bridge checks the
// exact binding, credential, signature, parameter schema and read-only limits.
export function dashboardReader(mod: any, record: any) {
    let context: ReturnType<typeof contextFor> | undefined
    return async (item: any, params: any, { signal, ...fences }: { signal?: AbortSignal } & Record<string, unknown> = {}) => {
        const bridge = await loadHarness('bridge.mjs')
        const ctx = await (context ??= contextFor(record))
        let fields: unknown
        const inspect = item.columns?.length === 0
        const raw = await bridge.executeSpecialistTool(record.name, item.specialist, item.name, params, {
            ...ctx,
            harness: record,
            bindingIndex: item.bindingIndex,
            ...fences,
            ...(inspect || signal
                ? {
                      flowOptions: {
                          ...ctx.flowOptions,
                          ...(signal ? { dashflowSignal: signal } : {}),
                          ...(inspect
                              ? {
                                    captureDashflowColumns: (columns: unknown) => {
                                        fields = columns
                                    }
                                }
                              : {})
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
                if ((error instanceof mod.DashFlowError && error.status !== 422) || (error?.statusCode && error.statusCode !== 422))
                    throw error
                throw new mod.DashFlowError(
                    'Could not verify “' +
                        (item.displayName || item.name) +
                        '”. Check its connection and inputs, or choose another source.',
                    422
                )
            })
            reads.set(key, pending)
        }
        return pending
    }
}

export async function resolveBindings(
    mod: any,
    record: any,
    definition: any,
    items: any[],
    read: ReturnType<typeof designReader>,
    { skipColumnDiscovery = false } = {}
) {
    const pending = new Map<string, any>()
    for (const card of definition.cards) {
        for (const ref of [card, card.lookup].filter(Boolean)) {
            const item = items.find((i) => i.key === ref.source)
            if (!item || item.hash !== ref.hash) throw new mod.DashFlowError('The tested source changed. Select it again.', 409)
            if (skipColumnDiscovery) mod.checkSourceArguments(item, ref.params)
            if (!item.columns.length) {
                if (!skipColumnDiscovery) mod.checkSourceArguments(item, ref.params)
                if (!skipColumnDiscovery) pending.set(JSON.stringify([item.key, ref.params]), { item, params: ref.params })
            }
        }
    }
    const observed = new Map<string, any>()
    for (const { item, params } of pending.values()) {
        const { dashflowColumns } = await read(item, params)
        const previous = observed.get(item.key)
        if (previous && JSON.stringify(previous.columns) !== JSON.stringify(dashflowColumns))
            throw new mod.DashFlowError('The result columns vary by selection. Choose a consistent source.', 422)
        observed.set(item.key, { ...item, columns: dashflowColumns })
    }
    return items.map((item) => observed.get(item.key) || item)
}

export type Selection = { item: any; params: Record<string, unknown> }

// Rank locally before sending a bounded inventory. Repeated specialist bindings
// must not crowd out less common queries on large harnesses.
export function shortlist(items: any[], question: string, includeFields = false) {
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
            const fields = includeFields ? words(item.columns.map((c: any) => c.name).join(' ')) : []
            const score =
                tokens.reduce((s, t) => s + (fields.includes(t) ? 3 : 0), 0) +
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

export function inventory(candidates: any[], includeFields = false) {
    let budget = includeFields ? 32000 : 39000
    const sources = []
    for (const item of candidates) {
        const entry: { source: number; [key: string]: unknown } = {
            source: sources.length,
            name: String(item.displayName || item.name).slice(0, 120),
            specialist: String(item.specialist).slice(0, 80),
            ...(includeFields
                ? {
                      fields: item.columns
                          .slice(0, 32)
                          .map((c: any) => c.name)
                          .join(', ')
                          .slice(0, 400)
                  }
                : {}),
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
        throw new mod.DashFlowError('Choose a more specific measure or time period.', 422)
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
            throw new mod.DashFlowError('The suggested source is unavailable.', 422)
        // Validate all bindings before the first read, including unknown keys and bounds.
        mod.checkSourceArguments(item, params)
        return { item, params }
    })
}

// A bounded author preview uses the same complete typed table as the canvas.
// Never parse prose, promote an embedded ID, or undo a projection or selection.
export function previewTable(card: any, snapshot: any) {
    if (
        card.kind !== 'table' ||
        card.columns ||
        card.aggregateSql ||
        card.lookup ||
        card.rowsPath ||
        card.filterField ||
        snapshot.evidenceRows ||
        snapshot.source?.selection ||
        snapshot.rows.length !== 1
    )
        return
    const row = snapshot.rows[0]
    if (!row?.table_payload || Object.keys(row).some((k) => !['table_payload', 'ready_csv_report'].includes(k))) return
    let packet = row.table_payload
    try {
        if (typeof packet === 'string') packet = JSON.parse(packet)
    } catch {
        return
    }
    const headers = packet?.headers,
        lines = packet?.complete_rows
    if (
        !Array.isArray(headers) ||
        !headers.length ||
        headers.length > 12 ||
        !Array.isArray(lines) ||
        lines.length > 10000 ||
        packet.complete !== true ||
        (packet.truncated != null && packet.truncated !== false) ||
        (packet.total_rows != null && Number(packet.total_rows) !== lines.length)
    )
        return
    const total = Number(packet.cohort_total_rows ?? lines.length)
    if (!Number.isSafeInteger(total) || total < lines.length) return
    const fields = headers.map((v: any) =>
        typeof v === 'string' && v.length <= 80
            ? v
                  .trim()
                  .toLowerCase()
                  .replace(/[ -]+/g, '_')
                  .replace(/^account$/, 'account_name')
            : ''
    )
    if (
        new Set(fields).size !== fields.length ||
        fields.some(
            (k) =>
                !/^[a-z][a-z0-9_]*$/.test(k) ||
                ['account_id', 'constructor', 'prototype', 'original_record'].includes(k) ||
                k.endsWith('_markdown')
        )
    )
        return
    if (
        !lines.every(
            (line: any) =>
                Array.isArray(line) &&
                line.length === fields.length &&
                line.every((v) => v === null || ['string', 'number', 'boolean'].includes(typeof v))
        )
    )
        return
    // Keep the original count without building thousands of throwaway objects.
    return { count: lines.length, rows: lines.slice(0, 3).map((line: any[]) => Object.fromEntries(fields.map((k, i) => [k, line[i]]))) }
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
            if (mod.validateBindings(one, scoped).length) throw new mod.DashFlowError('Unsupported fields', 422)
            const snapshot = await mod.materialize(one, record, read)
            const report = previewTable(card, snapshot.cards[0])
            const { rows } = report || snapshot.cards[0]
            const source = scoped.find((i: any) => i.key === card.source)
            schemas.set(source.key, { key: source.key, hash: source.hash, columns: source.columns })
            cards.push(card)
            previews.push({
                cardId: card.id,
                ...(snapshot.cards[0].source?.units ? { units: snapshot.cards[0].source.units } : {}),
                count: report?.count ?? rows.length,
                ...(card.kind === 'donut' &&
                (!rows.some((r: any) => Number(r[card.valueField]) > 0) ||
                    rows.some(
                        (r: any) =>
                            r[card.valueField] == null || !Number.isFinite(Number(r[card.valueField])) || Number(r[card.valueField]) < 0
                    ))
                    ? { invalidComposition: true }
                    : {}),
                rows: rows.slice(0, card.kind === 'table' ? 3 : 20).map((row: any) => {
                    const keys =
                        card.kind === 'table'
                            ? card.columns || Object.keys(row).slice(0, 5)
                            : [card.labelField, card.seriesField, card.valueField].filter(Boolean)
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
            if (error instanceof mod.DashFlowError && (error as any).status !== 422) throw error
            if (!(error instanceof mod.DashFlowError)) throw error
            unavailable.push(card.title)
        }
    }
    if (!cards.length)
        throw new mod.DashFlowError(
            'No card could be verified. Check the selected harness connection, query inputs and result limits.',
            422
        )
    return { definition: { ...definition, cards }, previews, schemas: [...schemas.values()], unavailable }
}
