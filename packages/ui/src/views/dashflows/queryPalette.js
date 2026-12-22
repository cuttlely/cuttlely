import isEqual from 'lodash/isEqual'
import { cardPosition } from './business'
import { snap } from './studio'

const NUMERIC_TYPES = new Set([
    'numeric',
    'int2',
    'int4',
    'int8',
    'float4',
    'float8',
    'smallint',
    'integer',
    'bigint',
    'real',
    'double precision'
])

const TEMPORAL_TYPES = new Set(['date', 'timestamp', 'timestamptz', 'timestamp without time zone', 'timestamp with time zone'])

const TEXT_TYPES = new Set(['text', 'varchar', 'character varying', 'char', 'character', 'citext', 'bpchar', 'name', 'uuid'])

const DRILLDOWN_KINDS = new Set(['table', 'bar', 'donut', 'trend', 'stacked'])

const PREFERRED_VALUE_NAME = /(total|count|amount|revenue|value)/i

export function columnRole(column) {
    const type = String(column?.type || '')
        .trim()
        .toLowerCase()
    if (NUMERIC_TYPES.has(type)) return 'number'
    if (TEMPORAL_TYPES.has(type)) return 'time'
    if (TEXT_TYPES.has(type) || type.startsWith('varchar') || type.startsWith('character')) return 'text'
    return 'other'
}

export function humanizeQueryTitle(query) {
    const explicit = String(query?.displayName || query?.title || query?.purpose || '').trim()
    if (explicit) return explicit.slice(0, 120)
    const stripped = String(query?.name || '')
        .replace(/^pq_/i, '')
        .replace(/_/g, ' ')
        .trim()
    if (!stripped) return 'Saved query'
    return (stripped[0].toUpperCase() + stripped.slice(1)).slice(0, 120)
}

export function defaultQueryParams(query, overrides) {
    const params = {}
    const declared = Array.isArray(query?.params) ? query.params : []
    for (const param of declared) {
        const hasOverride =
            overrides &&
            Object.prototype.hasOwnProperty.call(overrides, param.name) &&
            overrides[param.name] !== undefined &&
            overrides[param.name] !== null &&
            overrides[param.name] !== ''
        if (hasOverride) {
            params[param.name] = overrides[param.name]
        } else if (param.default !== undefined && param.default !== null && param.default !== '') {
            params[param.name] = param.default
        }
    }
    return params
}

export function buildQueryScope(title, params) {
    const entries = Object.entries(params || {}).filter(([, v]) => v !== undefined && v !== null && v !== '')
    const suffix = entries.length ? ' · ' + entries.map(([k, v]) => `${k} = ${v}`).join(', ') : ''
    return `Saved query · ${title || 'Saved query'}${suffix}`.slice(0, 500)
}

function pickPrimaryNumeric(numericCols) {
    if (!numericCols.length) return null
    return numericCols.find((col) => PREFERRED_VALUE_NAME.test(col.name)) || numericCols[0]
}

function sizeForKind(kind) {
    if (kind === 'table') return { width: 752, height: 420 }
    if (kind === 'metric') return { width: 320, height: 220 }
    return undefined
}

export function supportedKindsForColumns(columns) {
    const list = Array.isArray(columns) ? columns.filter((c) => c && c.name) : []
    const numeric = list.filter((c) => columnRole(c) === 'number')
    const nonNumeric = list.filter((c) => columnRole(c) !== 'number')
    const kinds = ['table']
    if (numeric.length >= 1) {
        kinds.unshift('metric')
        if (list.length >= 2) {
            kinds.push('bar', 'donut', 'trend')
        }
        if (nonNumeric.length >= 2) {
            kinds.push('stacked')
        }
    }
    return kinds
}

export function inferCard(query, preview, preferredKind) {
    const columns = Array.isArray(query?.columns) ? query.columns.filter((c) => c && c.name) : []
    const numericCols = columns.filter((c) => columnRole(c) === 'number')
    const temporalCols = columns.filter((c) => columnRole(c) === 'time')
    const textCols = columns.filter((c) => columnRole(c) === 'text')
    const otherCols = columns.filter((c) => columnRole(c) === 'other')
    const bestNumeric = pickPrimaryNumeric(numericCols)
    const title = humanizeQueryTitle(query)
    const scope = buildQueryScope(title, defaultQueryParams(query))

    const tableResult = () => ({
        kind: 'table',
        valueField: '',
        labelField: '',
        columns: columns.slice(0, 12).map((c) => c.name),
        title,
        scope,
        size: sizeForKind('table')
    })

    if (preferredKind) {
        if (preferredKind === 'table') return tableResult()
        if (preferredKind === 'metric') {
            return {
                kind: 'metric',
                valueField: bestNumeric?.name || '',
                labelField: '',
                title,
                scope,
                size: sizeForKind('metric')
            }
        }
        if (preferredKind === 'trend') {
            return {
                kind: 'trend',
                labelField: temporalCols[0]?.name || textCols[0]?.name || columns[0]?.name || '',
                valueField: bestNumeric?.name || '',
                sort: 'source',
                title,
                scope
            }
        }
        if (preferredKind === 'donut') {
            return {
                kind: 'donut',
                labelField: textCols[0]?.name || temporalCols[0]?.name || columns[0]?.name || '',
                valueField: bestNumeric?.name || '',
                title,
                scope
            }
        }
        if (preferredKind === 'bar') {
            return {
                kind: 'bar',
                labelField: textCols[0]?.name || temporalCols[0]?.name || columns[0]?.name || '',
                valueField: bestNumeric?.name || '',
                ...(preview && preview.count > 6 ? { sort: 'value-desc' } : {}),
                title,
                scope
            }
        }
        if (preferredKind === 'stacked') {
            const dimCols = [...textCols, ...temporalCols, ...otherCols]
            return {
                kind: 'stacked',
                labelField: dimCols[0]?.name || columns[0]?.name || '',
                seriesField: dimCols[1]?.name || '',
                valueField: bestNumeric?.name || '',
                title,
                scope
            }
        }
    }

    const hasPreview = preview && typeof preview.count === 'number' && Array.isArray(preview.rows)

    if (!hasPreview) {
        // Schema-only inference when no preview is available.
        if (numericCols.length === 1 && columns.length === 1) {
            return {
                kind: 'metric',
                valueField: bestNumeric.name,
                labelField: '',
                title,
                scope,
                size: sizeForKind('metric')
            }
        }
        if (temporalCols.length === 1 && numericCols.length === 1 && textCols.length === 0 && otherCols.length === 0) {
            return {
                kind: 'trend',
                labelField: temporalCols[0].name,
                valueField: bestNumeric.name,
                sort: 'source',
                title,
                scope
            }
        }
        if (textCols.length === 1 && numericCols.length === 1 && temporalCols.length === 0 && otherCols.length === 0) {
            return {
                kind: 'bar',
                labelField: textCols[0].name,
                valueField: bestNumeric.name,
                title,
                scope
            }
        }
        return tableResult()
    }

    // 1. KPI (metric)
    if (preview.count === 1 && numericCols.length >= 1) {
        return {
            kind: 'metric',
            valueField: bestNumeric.name,
            labelField: '',
            title,
            scope,
            size: sizeForKind('metric')
        }
    }

    // 2. Trend
    if (temporalCols.length === 1 && numericCols.length === 1 && textCols.length === 0 && otherCols.length === 0 && preview.count >= 2) {
        return {
            kind: 'trend',
            labelField: temporalCols[0].name,
            valueField: bestNumeric.name,
            sort: 'source',
            title,
            scope
        }
    }

    // 3. Donut & 4. Bar
    if (textCols.length === 1 && numericCols.length === 1 && temporalCols.length === 0 && otherCols.length === 0) {
        const allNonNegative =
            preview.rows.length > 0 &&
            preview.rows.every((row) => {
                const raw = row?.[bestNumeric.name]
                if (raw === null || raw === undefined) return true
                const num = Number(raw)
                return Number.isFinite(num) && num >= 0
            })
        if (preview.count >= 2 && preview.count <= 6 && allNonNegative) {
            return {
                kind: 'donut',
                labelField: textCols[0].name,
                valueField: bestNumeric.name,
                title,
                scope
            }
        }
        return {
            kind: 'bar',
            labelField: textCols[0].name,
            valueField: bestNumeric.name,
            ...(preview.count > 6 ? { sort: 'value-desc' } : {}),
            title,
            scope
        }
    }

    // 5. Stacked
    if (textCols.length === 2 && numericCols.length === 1 && temporalCols.length === 0 && otherCols.length === 0) {
        const distinctSeries = new Set(
            preview.rows.map((row) => row?.[textCols[1].name]).filter((val) => val !== null && val !== undefined)
        )
        if (distinctSeries.size >= 1 && distinctSeries.size <= 6) {
            return {
                kind: 'stacked',
                labelField: textCols[0].name,
                seriesField: textCols[1].name,
                valueField: bestNumeric.name,
                title,
                scope
            }
        }
    }

    // 6. Table fallback
    return tableResult()
}

function requestKey(source, params) {
    return JSON.stringify([source, Object.entries(params || {}).sort(([a], [b]) => a.localeCompare(b))])
}

export function resolveQueryBinding(draft, query, params = {}) {
    const cards = Array.isArray(draft?.cards) ? draft.cards : []
    const existing = cards.find((card) => card.source === query.key && card.hash === query.hash && isEqual(card.params || {}, params || {}))
    if (existing) {
        return {
            reused: true,
            refused: false,
            binding: {
                source: existing.source,
                hash: existing.hash,
                params: existing.params || {}
            }
        }
    }

    const distinct = new Set()
    for (const card of cards) {
        if (card.source) distinct.add(requestKey(card.source, card.params))
        if (card.lookup?.source) distinct.add(requestKey(card.lookup.source, card.lookup.params))
    }
    distinct.add(requestKey(query.key, params))

    if (cards.length + 1 > 12 && distinct.size > 24) {
        return {
            reused: false,
            refused: true,
            message:
                'This dashboard already uses 24 distinct source requests. Drop a saved query that is already on the dashboard, or start another dashboard.'
        }
    }

    return {
        reused: false,
        refused: false,
        binding: {
            source: query.key,
            hash: query.hash,
            params
        }
    }
}

export function buildQueryCard(draft, query, preview, placement, page, uuid, paramOverrides) {
    const params = defaultQueryParams(query, paramOverrides)
    const resolved = resolveQueryBinding(draft, query, params)
    if (resolved.refused) {
        return { refused: true, message: resolved.message }
    }
    const inferred = inferCard(query, preview)
    const scope = buildQueryScope(inferred.title, resolved.binding.params)
    const id = uuid || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `card-${Date.now()}`)
    const card = {
        id,
        kind: inferred.kind,
        title: inferred.title,
        x: placement?.x ?? 0,
        y: placement?.y ?? 0,
        ...(inferred.size ? { width: inferred.size.width, height: inferred.size.height } : {}),
        ...(page ? { page } : {}),
        source: resolved.binding.source,
        hash: resolved.binding.hash,
        params: resolved.binding.params,
        scope,
        valueField: inferred.valueField,
        labelField: inferred.labelField,
        ...(inferred.seriesField ? { seriesField: inferred.seriesField } : {}),
        ...(inferred.columns ? { columns: inferred.columns } : {}),
        ...(inferred.sort ? { sort: inferred.sort } : {})
    }
    return { refused: false, reused: resolved.reused, card }
}

export function placeWithoutOverlap(items, point, size) {
    const cards = Array.isArray(items) ? items : []
    const w = size?.width || 360
    const h = size?.height || 448
    const itemW = (c) => c.width || (c.size === 'full' ? 860 : c.size === 'wide' ? 580 : 360)
    const itemH = (c) => c.height || 448
    const overlaps = (x, y) =>
        cards.some((c) => !(x >= c.x + itemW(c) + 32 || x + w + 32 <= c.x || y >= c.y + itemH(c) + 32 || y + h + 32 <= c.y))

    const startX = Math.max(0, Math.min(5000, snap(point?.x ?? 0)))
    const startY = Math.max(0, Math.min(5000, snap(point?.y ?? 0)))
    if (!overlaps(startX, startY)) return { x: startX, y: startY }

    for (let y = startY; y <= 5000; y += 16) {
        const x0 = y === startY ? startX + 16 : 0
        for (let x = x0; x <= 5000; x += 16) {
            if (!overlaps(x, y)) return { x, y }
        }
    }
    return cardPosition(cards, size)
}

export function suggestDrilldown(draft, card) {
    if (!card || !DRILLDOWN_KINDS.has(card.kind)) return null
    const matchField = card.kind === 'table' ? card.labelField || card.columns?.[0] : card.labelField
    if (!matchField) return null
    const needle = String(matchField).toLowerCase()
    const cards = Array.isArray(draft?.cards) ? draft.cards : []
    for (const target of cards) {
        if (!target || target.id === card.id || target.kind !== 'table') continue
        const targetFields = [...(Array.isArray(target.columns) ? target.columns : []), ...(target.labelField ? [target.labelField] : [])]
        const detailField = targetFields.find((col) => typeof col === 'string' && col.toLowerCase() === needle)
        if (detailField) {
            return {
                cardId: target.id,
                targetTitle: target.title || 'Detail table',
                matchField,
                detailField
            }
        }
    }
    return null
}

export function namedColumns(item) {
    if (!Array.isArray(item?.columns)) return []
    return item.columns.filter((col) => col && typeof col.name === 'string' && col.name.trim() !== '')
}

export function hasNamedColumns(item) {
    return namedColumns(item).length > 0
}

export function normalizeQueryName(name) {
    return String(name || '')
        .trim()
        .toLowerCase()
}

export function canonicalQueryKey(item) {
    const normName = normalizeQueryName(item?.name)
    const binding = typeof item?.bindingHash === 'string' ? item.bindingHash.trim() : ''
    const prefix = binding ? binding + '|' : ''
    const hash = typeof item?.hash === 'string' ? item.hash.trim() : ''
    if (hash) return prefix + normName + '|' + hash
    const version = item?.version != null ? String(item.version).trim() : ''
    return prefix + normName + '|' + version
}

function compareVersions(a, b) {
    const sa = String(a ?? '').trim()
    const sb = String(b ?? '').trim()
    if (sa === sb) return 0
    const na = Number(sa)
    const nb = Number(sb)
    if (sa !== '' && sb !== '' && Number.isFinite(na) && Number.isFinite(nb)) {
        return na - nb
    }
    return sa.localeCompare(sb)
}

function parseTimestamp(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value !== 'string' || !value.trim()) return Number.NEGATIVE_INFINITY
    const ms = Date.parse(value)
    return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY
}

function isBetterCopy(candidate, incumbent) {
    const candReady = hasNamedColumns(candidate)
    const incReady = hasNamedColumns(incumbent)
    if (candReady !== incReady) return candReady

    const verCmp = compareVersions(candidate?.version, incumbent?.version)
    if (verCmp !== 0) return verCmp > 0

    const candTested = parseTimestamp(candidate?.testedAt)
    const incTested = parseTimestamp(incumbent?.testedAt)
    if (candTested !== incTested) return candTested > incTested

    return false
}

export function dedupeQueries(rawItems) {
    const list = Array.isArray(rawItems) ? rawItems : []
    const uniqueByKey = []
    const seenKeys = new Set()
    for (const item of list) {
        if (!item || typeof item.key !== 'string' || !item.key) continue
        if (seenKeys.has(item.key)) continue
        seenKeys.add(item.key)
        uniqueByKey.push(item)
    }

    const namesOf = (item) => {
        const names = []
        const add = (value) => {
            const n = typeof value === 'string' ? value.trim() : ''
            if (n && !names.includes(n)) names.push(n)
        }
        add(item?.specialist)
        if (Array.isArray(item?.specialists)) for (const s of item.specialists) add(s)
        return names
    }
    const groups = new Map()
    const order = []
    for (const item of uniqueByKey) {
        const canonical = canonicalQueryKey(item)
        const existing = groups.get(canonical)
        const names = namesOf(item)
        if (!existing) {
            const initialKeys = [item.key, ...(Array.isArray(item.aliasKeys) ? item.aliasKeys : [])]
            groups.set(canonical, { winner: item, keys: new Set(initialKeys), maxCopies: Number(item.copies) || 1, specialists: names })
            order.push(canonical)
        } else {
            for (const n of names) if (!existing.specialists.includes(n)) existing.specialists.push(n)
            existing.keys.add(item.key)
            if (Array.isArray(item.aliasKeys)) {
                for (const alias of item.aliasKeys) existing.keys.add(alias)
            }
            existing.maxCopies = Math.max(existing.maxCopies, Number(item.copies) || 1)
            if (isBetterCopy(item, existing.winner)) {
                existing.winner = item
            }
        }
    }

    const items = order.map((canonical) => {
        const group = groups.get(canonical)
        const allKeys = [...group.keys]
        const aliasKeys = allKeys.filter((k) => k !== group.winner.key)
        const copies = Math.max(group.maxCopies, allKeys.length)
        const winnerName = typeof group.winner?.specialist === 'string' ? group.winner.specialist.trim() : ''
        const specialists = winnerName ? [winnerName, ...group.specialists.filter((n) => n !== winnerName)] : [...group.specialists]
        return {
            ...group.winner,
            copies,
            aliasKeys,
            specialists
        }
    })

    return {
        items,
        duplicatesRemoved: Math.max(0, list.length - items.length)
    }
}

export function splitAndSortQueries(items) {
    const list = Array.isArray(items) ? items : []
    const compare = (a, b) => {
        const titleCmp = humanizeQueryTitle(a).toLowerCase().localeCompare(humanizeQueryTitle(b).toLowerCase())
        if (titleCmp !== 0) return titleCmp
        const nameCmp = String(a?.name || '')
            .toLowerCase()
            .localeCompare(String(b?.name || '').toLowerCase())
        if (nameCmp !== 0) return nameCmp
        return String(a?.key || '').localeCompare(String(b?.key || ''))
    }
    const ready = []
    const untested = []
    for (const item of list) {
        const isReady = typeof item?.ready === 'boolean' ? item.ready : hasNamedColumns(item)
        if (isReady) ready.push(item)
        else untested.push(item)
    }
    ready.sort(compare)
    untested.sort(compare)
    return { ready, untested }
}

export function matchesQuery(item, q) {
    const trimmed = String(q || '')
        .trim()
        .toLowerCase()
    if (!trimmed) return true
    const terms = trimmed.split(/\s+/).filter(Boolean)
    if (!terms.length) return true
    const title = humanizeQueryTitle(item)
    const cols = Array.isArray(item?.columns) ? item.columns.map((c) => c?.name || '').join(' ') : ''
    const haystack = [
        title,
        item?.name,
        item?.purpose,
        item?.displayName,
        item?.specialist,
        ...(Array.isArray(item?.specialists) ? item.specialists : []),
        cols
    ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
    return terms.every((term) => haystack.includes(term))
}

export function missingRequiredParams(item) {
    const declared = Array.isArray(item?.params) ? item.params : []
    const missing = []
    for (const p of declared) {
        if (!p || !p.required || !p.name) continue
        const hasDefault = p.default !== undefined && p.default !== null && p.default !== ''
        if (!hasDefault) missing.push(p.name)
    }
    return missing
}

export function normalizeCatalogItem(src) {
    const cols = namedColumns(src)
    const ready = typeof src?.ready === 'boolean' ? src.ready : cols.length > 0
    const title = humanizeQueryTitle(src)
    const missing = ready ? missingRequiredParams(src) : []
    let status = src?.status
    let missingParams = src?.missingParams
    if (!status) {
        if (!ready) {
            status = 'no_columns'
        } else if (missing.length > 0) {
            status = 'needs_params'
            missingParams = missing
        } else {
            status = 'pending'
        }
    }
    return {
        ...src,
        title,
        columns: cols,
        params: Array.isArray(src?.params) ? src.params : [],
        ready,
        copies: Number(src?.copies) || 1,
        aliasKeys: Array.isArray(src?.aliasKeys) ? src.aliasKeys : [],
        status,
        ...(missingParams ? { missingParams } : {})
    }
}

export function tooltipForQuery(query, title, hasNameCollision = false) {
    const parts = [title]
    if (query?.name && query.name !== title) {
        parts.push('Query: ' + query.name)
    }
    if (query?.purpose && query.purpose !== title && query.purpose !== query?.name) {
        parts.push(query.purpose)
    }
    const copies = Number(query?.copies) || 1
    if (query?.specialist && (copies > 1 || hasNameCollision)) {
        parts.push('Specialist: ' + query.specialist)
    }
    if (copies > 1) {
        const others = copies - 1
        parts.push('Also saved on ' + others + ' other ' + (others === 1 ? 'specialist' : 'specialists'))
    }
    if (query?.status === 'failed' && query?.message) {
        parts.push(query.message)
    }
    return parts.join('\n')
}

// Finds a catalog entry by its kept key or by any alias key of a deduplicated copy.
export function findCatalogQueryByKey(queries, key) {
    if (!Array.isArray(queries) || typeof key !== 'string' || !key) return null
    return (
        queries.find((q) => q && q.key === key) || queries.find((q) => q && Array.isArray(q.aliasKeys) && q.aliasKeys.includes(key)) || null
    )
}

export function titleDifferentiatorMap(items) {
    const map = new Map()
    const list = Array.isArray(items) ? items : []
    const groups = new Map()
    for (const q of list) {
        if (!q || !q.key) continue
        const norm = humanizeQueryTitle(q).trim().toLowerCase()
        if (!norm) continue
        if (!groups.has(norm)) groups.set(norm, [])
        groups.get(norm).push(q)
    }
    for (const group of groups.values()) {
        if (group.length < 2) continue
        const specialists = new Set(group.map((q) => String(q.specialist || '').trim()).filter(Boolean))
        if (specialists.size > 1) {
            for (const q of group) {
                const tag = String(q.specialist || '').trim()
                if (tag) map.set(q.key, tag)
            }
            continue
        }
        const colLists = group.map((q) =>
            (Array.isArray(q.columns) ? q.columns : [])
                .map((c) => (typeof c === 'string' ? c : c?.name))
                .filter((name) => typeof name === 'string' && name.trim())
        )
        const common = new Set(colLists[0] || [])
        for (let i = 1; i < colLists.length; i++) {
            const set = new Set(colLists[i])
            for (const name of [...common]) {
                if (!set.has(name)) common.delete(name)
            }
        }
        let allHaveColHint = true
        const hints = group.map((_q, idx) => {
            const uniqueCol = colLists[idx].find((name) => !common.has(name))
            if (!uniqueCol) allHaveColHint = false
            return uniqueCol ? `has ${uniqueCol}` : ''
        })
        if (allHaveColHint) {
            for (let i = 0; i < group.length; i++) map.set(group[i].key, hints[i])
            continue
        }
        for (let i = 0; i < group.length; i++) {
            if (hints[i]) {
                map.set(group[i].key, hints[i])
            } else {
                const raw = String(group[i].hash || group[i].key || '').replace(/[^a-zA-Z0-9]/g, '')
                map.set(group[i].key, '#' + (raw.slice(0, 4) || String(i + 1)))
            }
        }
    }
    return map
}
