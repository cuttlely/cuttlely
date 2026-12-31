import { pruneFilters } from './filterSelections'
import { PAGE, cardPosition, arrange } from './business'

export const MAX_CARDS = 72
export const MAX_PAGES = 24
export const MAX_CARDS_PER_PAGE = 12
export const MAX_BLOCKS = 48
export function outline(definition) {
    return {
        title: definition.title,
        theme: definition.theme || 'default',
        cards: definition.cards.map(({ title, kind, size, comparison }) => ({
            title,
            kind,
            size: size || 'standard',
            comparison: !!comparison
        }))
    }
}

export function applyEdits(definition, edits) {
    const patch = {}
    const cards = [...definition.cards]
    for (const { target, field, value } of edits) {
        if (target === 'dashboard') {
            patch[field] = field === 'theme' && value === 'default' ? undefined : value
        } else if (field === 'remove') cards[target] = null
        else {
            const card = { ...cards[target], [field]: value }
            if (field === 'kind' && value !== cards[target].kind) delete card.view
            if (field === 'size') {
                delete card.width
                delete card.height
                if (value === 'standard') delete card.size
            }
            cards[target] = card
        }
    }
    const next = pruneFilters({ ...definition, ...patch, cards: cards.filter(Boolean) }, definition)
    return { ...patch, cards: next.cards, ...(next.filters ? { filters: next.filters } : {}) }
}

export const chooseSource = (sources) => sources.find((s) => s.isDefault)?.name || (sources.length === 1 ? sources[0].name : '')
export const pageOf = (c) => c.page || PAGE
export const here = (draft, page) => [...draft.cards, ...(draft.blocks || [])].filter((c) => pageOf(c) === page)
export const snap = (n) => Math.max(0, Math.min(5000, Math.round(n / 16) * 16))
export function questionRequest(draft, question, slot, page, preferred) {
    const harness = draft.harness
    const cards = draft.cards.filter((c) => (slot?.replace ? c.id === slot.replace : pageOf(c) === page))
    const context = {
        title: draft.title,
        cards: cards.map((c) => ({
            title: c.title,
            source: c.source,
            hash: c.hash,
            params: c.params || {},
            aggregateSql: c.aggregateSql,
            nested: Boolean(c.rowsPath || c.lookup || c.comparison || c.selectionCountPath)
        }))
    }
    if (slot || preferred)
        return {
            mode: 'card',
            harness,
            question,
            page: context,
            ...(slot?.kind ? { cardKind: slot.kind } : {}),
            ...(preferred ? { preferred } : {})
        }
    if (!draft.cards.length) return { harness, question, discover: true, sources: [], maxCards: 12 }
    return { harness, question, mode: 'edit', dashboard: outline(draft), page: context }
}
export function addVerified(draft, result, slot, page, uuid = () => crypto.randomUUID(), reserved = []) {
    const requested = result.definition?.cards
    if (!requested?.length || (slot && (requested.length !== 1 || (slot.kind && requested[0].kind !== slot.kind))))
        throw Error(result.clarification || 'I could not verify that chart. Try naming the amount, grouping or time period.')
    const skipped = []
    const cards = requested.filter((card) => {
        const preview = result.previews?.find((p) => p.cardId === card.id)
        if (preview?.count > 0 && preview.rows?.length && !preview.invalidComposition) return true
        skipped.push(card.title)
        return false
    })
    if (!cards.length) throw Error('No verified rows for this question. Try a different date range or filter.')
    const previous = draft.cards.find((c) => c.id === slot?.replace)
    const rest = draft.cards.filter((c) => c !== previous)
    if (rest.length + cards.length > MAX_CARDS || rest.filter((c) => pageOf(c) === page).length + cards.length > MAX_CARDS_PER_PAGE)
        throw Error('Start another page for more charts. Each page holds 12.')
    const samples = {}
    const occupied = [...here(draft, page), ...reserved]
    const added = cards.map((c) => {
        const preview = result.previews?.find((p) => p.cardId === c.id)
        const id = previous?.id || uuid()
        const dimensions = c.kind === 'table' && !c.width ? { width: 752, height: 420 } : {}
        // Place with the size the card will actually have, so a 752-wide table never lands in a narrower gap.
        const placedSize = previous?.width
            ? { width: previous.width, height: previous.height }
            : { width: c.width || dimensions.width, height: c.height || dimensions.height }
        const position = slot?.x !== undefined ? slot : cardPosition(occupied, placedSize)
        const next = {
            ...c,
            ...dimensions,
            id,
            page,
            x: position.x,
            y: position.y,
            ...(slot?.view ? { view: slot.view } : {}),
            ...(previous?.width ? { width: previous.width, height: previous.height } : {})
        }
        occupied.push(next)
        samples[id] = { ...preview, cardId: id }
        return next
    })
    const placed = !slot && !draft.cards.length && !draft.blocks?.length && !reserved.length ? arrange(added, page) : added
    const initial = !draft.cards.length && draft.title === 'Untitled dashboard'
    return {
        definition: pruneFilters(
            {
                ...draft,
                ...(initial ? { title: slot ? added[0].title : result.definition.title } : {}),
                cards: previous ? draft.cards.map((c) => (c === previous ? added[0] : c)) : [...rest, ...placed]
            },
            draft
        ),
        samples,
        skipped
    }
}
export function displayRows(card, data, scope) {
    const fields = card.kind === 'table' ? card.columns : [card.valueField, card.labelField, card.seriesField]
    return (data?.rows || [])
        .filter((row) => !scope?.field || scope.values.includes(row[scope.field]))
        .map((row) => Object.fromEntries((fields || []).filter((k) => k && Object.hasOwn(row, k)).map((k) => [k, row[k]])))
}

export const VIEWER_MIN_READABLE_ZOOM = 0.65
export const EDITOR_MIN_ZOOM = 0.25

export function computeRequiredZoom(items, viewportWidth = 1280, viewportHeight = 720) {
    if (!Array.isArray(items) || !items.length) return 1
    const vw = Number(viewportWidth) > 0 ? Number(viewportWidth) : 1280
    const vh = Number(viewportHeight) > 0 ? Number(viewportHeight) : 720
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const item of items) {
        const x = Number.isFinite(Number(item?.x)) ? Number(item.x) : 0
        const y = Number.isFinite(Number(item?.y)) ? Number(item.y) : 0
        const w = Number.isFinite(Number(item?.width)) && Number(item.width) > 0 ? Number(item.width) : 420
        const h = Number.isFinite(Number(item?.height)) && Number(item.height) > 0 ? Number(item.height) : 300
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x + w > maxX) maxX = x + w
        if (y + h > maxY) maxY = y + h
    }
    const boxWidth = Math.max(1, maxX - minX)
    const boxHeight = Math.max(1, maxY - minY)
    return Math.min(1, (vw * 0.92) / boxWidth, (vh * 0.92) / boxHeight)
}
