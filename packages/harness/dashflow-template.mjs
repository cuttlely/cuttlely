// Templates carry layout only. Each destination chooses its own tested bindings and reporting scope.
import { DASHFLOW_LIMITS } from './dashflows.mjs'
const kinds = new Set(['table', 'bar', 'trend', 'metric', 'donut', 'scatter', 'pipeline', 'pivot', 'stacked'])
const coordinate = (value) => Number.isFinite(value) && value >= 0 && value <= 5000
export function layoutTemplate(definition) {
    return {
        format: 'cuttlely.dashflow-layout.v1',
        title: definition.title,
        ...(definition.theme ? { theme: definition.theme } : {}),
        cards: definition.cards.map(({ id, kind, title, x, y, size, page, view, width, height }) => ({
            id,
            kind,
            title,
            x,
            y,
            ...(width !== undefined || height !== undefined ? { width, height } : {}),
            ...(page ? { page } : {}),
            ...(view ? { view } : {}),
            ...(size ? { size } : {})
        }))
    }
}

export function bindLayoutTemplate(layout, harness, bindings, sources) {
    if (
        layout?.format !== 'cuttlely.dashflow-layout.v1' ||
        !Array.isArray(layout.cards) ||
        layout.cards.length > DASHFLOW_LIMITS.maxCards ||
        !Array.isArray(bindings) ||
        bindings.length !== layout.cards.length
    )
        throw new Error('Choose a dashboard layout and bind every card.')
    const ids = new Set()
    const bound = new Map(bindings.map((b) => [b?.id, b]))
    const catalog = new Map(sources.map((s) => [s.key, s]))
    const cards = layout.cards.map(({ id, kind, title, x, y, size, page, view, width, height }) => {
        const binding = bound.get(id)
        const source = catalog.get(binding?.source)
        if (!source || ids.has(id) || !kinds.has(kind) || !coordinate(x) || !coordinate(y))
            throw new Error('Every card needs a unique layout entry and a tested destination source.')
        ids.add(id)
        return {
            id,
            kind,
            title,
            x,
            y,
            ...(width !== undefined || height !== undefined ? { width, height } : {}),
            ...(page ? { page } : {}),
            ...(view ? { view } : {}),
            ...(size ? { size } : {}),
            source: source.key,
            hash: source.hash,
            params: binding.params,
            scope: binding.scope,
            valueField: binding.valueField || '',
            labelField: binding.labelField || '',
            columns: binding.columns,
            seriesField: binding.seriesField
        }
    })
    return {
        title: layout.title,
        ...(layout.theme ? { theme: layout.theme } : {}),
        visibility: 'personal',
        intervalSeconds: 0,
        harness,
        cards
    }
}
