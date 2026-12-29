import { placeWithoutOverlap } from './queryPalette'
import { displayValue, rowLabel } from './presentation'

export const PAGE = 'Overview'
export const chartLabels = {
    table: 'Evidence table',
    metric: 'Key metric',
    trend: 'Time series',
    bar: 'Bar chart',
    donut: 'Donut chart',
    scatter: 'Scatter plot',
    pipeline: 'Pipeline stages',
    pivot: 'Pivot table',
    stacked: 'Stacked bars'
}
export const views = {
    goal: ['metric', 'Goal gauge', 'Show a single total to compare with my target.'],
    bullet: ['metric', 'Bullet chart', 'Show one actual measure for comparison to plan.'],
    variance: ['metric', 'Variance', 'Show one actual value to compare with a baseline.'],
    threshold: ['metric', 'Threshold alert', 'Show one measure to monitor against a limit.'],
    countdown: ['metric', 'Countdown', 'Show one total to monitor against a deadline.'],
    scenario: ['metric', 'What if?', 'Show one measure to model a percentage change.'],
    sparkline: ['trend', 'KPI & sparkline', 'Show one total per period in chronological order.'],
    change: ['trend', 'What changed?', 'Compare the latest two complete periods in date order.'],
    waterfall: ['bar', 'Waterfall', 'Show signed contributions by category in display order.'],
    treemap: ['bar', 'Treemap', 'Show positive totals by category.'],
    pareto: ['bar', 'Pareto', 'Show positive contributions by category.'],
    map: ['bar', 'World map', 'Show totals by country using full country names.'],
    scorecard: ['bar', 'Scorecard', 'Compare totals across teams.'],
    opportunities: ['bar', 'Top opportunities', 'Rank values by account.'],
    distribution: ['bar', 'Distribution', 'Break down numeric values by unique record.'],
    outliers: ['bar', 'Anomalies', 'Show a comparable measure for each group.'],
    calendar: ['trend', 'Calendar', 'Show totals by ISO date.'],
    heatmap: ['stacked', 'Heatmap', 'Show one value per pair of dimensions.'],
    cohort: ['stacked', 'Cohort matrix', 'Show the measured value by starting cohort and elapsed period.'],
    small: ['stacked', 'Small multiples', 'Show one metric per date and group.'],
    sankey: ['stacked', 'Flow diagram', 'Show positive flow amounts by origin and destination.'],
    bubble: ['scatter', 'Bubble chart', 'Compare two numeric measures. Bubble area represents the magnitude of Y.'],
    correlation: ['scatter', 'Correlation', 'Compare two numeric measures for the same population.'],
    watchlist: ['table', 'Watchlist', 'List the highest priority records with owners and due dates.'],
    actions: ['table', 'Next actions', 'List records with their recorded next action, owner and due date.']
}
export function cardTypeValue(card) {
    return views[card.view]?.[0] === card.kind ? 'view:' + card.view : 'kind:' + card.kind
}
export function applyCardType(card, value) {
    return value.startsWith('view:')
        ? { ...card, kind: views[value.slice(5)][0], view: value.slice(5) }
        : { ...card, kind: value.slice(5), view: undefined }
}
export function cardTypeLabel(card, labels) {
    return views[card.view]?.[0] === card.kind ? views[card.view][1] : labels[card.kind] ?? 'Card'
}
export const themes = { cuttlely: 'Cuttlely', executive: 'Executive', midnight: 'Midnight', paper: 'Paper', brand: 'Custom brand' }
export const journeys = {
    'Executive briefing': 'Summarize outcomes, trend, largest exceptions and risks for leadership.',
    'Business health check': 'Show performance, deteriorating indicators and exceptions.',
    'Pipeline & forecast': 'Show forecast by stage, pipeline value and slipping opportunities.',
    'Customer 360': 'Show revenue, adoption, engagement, issues and account health for the named account.',
    'Compare anything': 'Compare the specified groups side by side on the same measure.',
    'What changed?': 'Compare matched periods in chronological order and identify measurable changes.',
    'Risk & exceptions': 'Show high-risk records, amounts, dates and assigned owners.',
    'Goal tracker': 'Show progress on a single metric against a target. Include its trend if available.',
    'Weekly business review': 'Show performance, week-over-week trends and outstanding next steps.',
    'Explore my data': 'Suggest complementary metrics and breakdowns from the available sources, including an evidence table.'
}
// Explicit dimensions take precedence over the selected width and kind defaults.
export function cardFootprint(card) {
    return {
        width: card.width || (card.size === 'full' ? 860 : card.size === 'wide' ? 580 : card.kind === 'table' ? 752 : 360),
        height: card.height || (card.kind === 'table' ? 420 : 448)
    }
}

export function keepOrMove(existing, point, footprint) {
    const clear = existing.every((card) => {
        const size = cardFootprint(card)
        return (
            point.x >= card.x + size.width + 32 ||
            point.x + footprint.width + 32 <= card.x ||
            point.y >= card.y + size.height + 32 ||
            point.y + footprint.height + 32 <= card.y
        )
    })
    return clear
        ? { x: point.x, y: point.y }
        : placeWithoutOverlap(
              existing.map((c) => ({ ...c, ...cardFootprint(c) })),
              point,
              footprint
          )
}

export function placeCards(cards, existing) {
    const placed = []
    for (const card of cards) {
        const rectangles = [...existing, ...placed].map((c) => ({ ...c, ...cardFootprint(c) }))
        placed.push({ ...card, ...cardPosition(rectangles, cardFootprint(card)) })
    }
    return placed
}

// Place an addition in the first free slot without moving hand-positioned cards.
export function cardPosition(cards, size) {
    const list = Array.isArray(cards) ? cards : []
    const w = size?.width || 360
    const h = size?.height || 448
    const width = (c) => cardFootprint(c).width
    const height = (c) => cardFootprint(c).height
    const xs = [0, ...list.map((c) => c.x + width(c) + 32)].sort((a, b) => a - b)
    const ys = [0, ...list.map((c) => c.y + height(c) + 32)].sort((a, b) => a - b)
    for (const limit of [856, 5000])
        for (const y of ys)
            for (const x of xs) {
                if (x > limit || y > 5000) continue
                if (list.every((c) => x >= c.x + width(c) + 32 || x + w + 32 <= c.x || y >= c.y + height(c) + 32 || y + h + 32 <= c.y))
                    return { x, y }
            }
    const lowest = list.reduce((max, c) => Math.max(max, (c.y || 0) + height(c)), -32)
    return { x: 0, y: lowest + 32 }
}
export function arrange(cards, page) {
    const group = cards.filter((c) => (c.page || PAGE) === page)
    const width = (c) => c.width || (c.size === 'full' ? 860 : c.size === 'wide' ? 580 : 360)
    // Bound the number of rows to keep even twelve tall cards within the canvas.
    const limit = Math.max(1216, Math.ceil(group.length / 5) * (Math.max(0, ...group.map(width)) + 32))
    let y = 0,
        x = 0,
        rowHeight = 0
    return cards.map((card) => {
        if ((card.page || PAGE) !== page) return card
        if (x && x + width(card) > limit) {
            x = 0
            y += rowHeight + 32
            rowHeight = 0
        }
        const positioned = { ...card, x, y }
        x += width(card) + 32
        rowHeight = Math.max(rowHeight, card.height || 448)
        return positioned
    })
}
export const numeric = (v) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && Number.isFinite(Number(v))
export const display = displayValue
export function points(card, rows) {
    return rows.flatMap((r, index) =>
        numeric(r[card.valueField])
            ? [
                  {
                      index,
                      name: rowLabel(r, card.labelField, card),
                      raw: r[card.labelField],
                      value: Number(r[card.valueField]),
                      group: card.seriesField ? rowLabel(r, card.seriesField, card) : ''
                  }
              ]
            : []
    )
}
export function correlation(points) {
    const x = points.map((p) => Number(p.raw)),
        y = points.map((p) => p.value)
    const center = (a) => {
        const mean = a.reduce((s, v) => s + v, 0) / a.length
        return a.map((v) => v - mean)
    }
    const dx = center(x),
        dy = center(y)
    const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0)
    const r = dot(dx, dy) / Math.sqrt(dot(dx, dx) * dot(dy, dy))
    return Number.isFinite(r) && points.length >= 3 ? r.toFixed(3) : 'unavailable'
}
export function describe(card, snapshot, analysis = 'overview') {
    const rows = snapshot?.rows
    if (!rows) return 'Awaiting refresh'
    if (!rows.length) return 'No matching records'
    if (analysis === 'actions' && card.kind === 'table') {
        const next = rows.find((row) => row.next_step || row.next_action)
        return next ? String(next.next_step || next.next_action).slice(0, 250) : 'No recorded next step in this view'
    }
    if (card.kind === 'table') return rows.length + ' stored records' + (snapshot.source?.selection ? ' in selection' : '')
    const p = points(card, rows)
    if (!p.length) return 'No numeric observations'
    if (analysis === 'coverage') return p.length + ' numeric values across ' + rows.length + ' rows'
    if (analysis === 'movement' && !card.comparison) {
        if (card.seriesField) return movementByGroup(card, rows) || 'Choose one value per group for consecutive calendar months'
        if (
            card.kind !== 'trend' ||
            rows.length < 2 ||
            !rows.every(
                (r, i) => /^\d{4}-\d{2}(-\d{2})?$/.test(r[card.labelField]) && (!i || r[card.labelField] > rows[i - 1][card.labelField])
            )
        )
            return 'Choose an ordered time series to review changes'
        const [a, b] = rows.slice(-2)
        if (!numeric(a[card.valueField]) || !numeric(b[card.valueField])) return 'Comparison unavailable'
        return (
            a[card.labelField] +
            ' → ' +
            b[card.labelField] +
            ' · ' +
            display(a[card.valueField], card.valueField, card) +
            ' → ' +
            display(b[card.valueField], card.valueField, card)
        )
    }
    const leading = p.reduce((a, b) => ((analysis === 'lowest' ? a.value < b.value : a.value > b.value) ? a : b))
    if (analysis === 'range') {
        const low = p.reduce((a, b) => (a.value < b.value ? a : b))
        return (
            'Range · ' +
            display(rows[low.index][card.valueField], card.valueField, card) +
            ' to ' +
            display(rows[leading.index][card.valueField], card.valueField, card)
        )
    }
    const exact = display(rows[leading.index][card.valueField], card.valueField, card)
    if (card.kind === 'metric') return exact
    if (card.comparison && ['movement', 'overview'].includes(analysis))
        return snapshot.source?.periodChange == null
            ? 'Comparison unavailable'
            : 'Change ' + display(snapshot.source.periodChange, card.valueField, card)
    return (
        (analysis === 'lowest' ? 'Lowest · ' : 'Highest · ') +
        leading.name +
        (leading.group ? ' / ' + leading.group : '') +
        ' · ' +
        exact +
        ' · ' +
        p.length +
        '/' +
        rows.length +
        ' values'
    )
}

export function designPage(cards, page, snapshots = []) {
    return arrange(
        cards.map((c) => {
            if ((c.page || PAGE) !== page) return c
            const rows = snapshots.find((s) => s.cardId === c.id)?.rows || []
            const temporal =
                rows.length > 1 &&
                rows.every((r, i) => /^\d{4}-\d{2}-\d{2}/.test(r[c.labelField]) && (!i || r[c.labelField] > rows[i - 1][c.labelField]))
            const kind = c.kind === 'bar' && !c.view && !c.comparison && temporal ? 'trend' : c.kind
            const size = kind === 'table' ? 'full' : kind === 'pivot' || rows.length > 12 ? 'wide' : undefined
            return { ...c, kind, size: c.width ? c.size : size }
        }),
        page
    )
}

// Highlight observable exceptions. Avoid assigning confidence scores from missing timestamps.
export function reviewFlags(card, snapshot) {
    const flags = []
    if (
        ['threshold', 'variance', 'goal', 'bullet'].includes(card.view) &&
        (!numeric(card.target) || (['goal', 'bullet'].includes(card.view) && card.target <= 0))
    )
        flags.push('Set a valid target in card settings.')
    if (card.view === 'countdown' && !card.due) flags.push('Add a deadline.')
    if (!snapshot?.rows) return [...flags, 'Save and refresh to check the source.']
    if (!snapshot.rows.length) flags.push('No matching records. Check the filters.')
    if (snapshot.source?.selection) flags.push('Only a selection of the matching records is shown.')
    if (!snapshot.source?.observation?.last) flags.push('Source date unavailable.')
    if (card.kind !== 'table') {
        const missing = snapshot.rows.filter((r) => !numeric(r[card.valueField])).length
        if (missing) flags.push(missing + ' missing or nonnumeric values.')
    }
    return flags
}

// Use only explicit pairs in comparable calendar periods. A missing group is never a zero.
export function movementByGroup(card, rows) {
    if (!['stacked', 'pivot'].includes(card.kind) || !card.seriesField) return null
    const periods = [...new Set(rows.map((r) => r[card.labelField]))]
    if (periods.length < 2 || !periods.every((p) => typeof p === 'string' && /^\d{4}-(0[1-9]|1[012])$/.test(p))) return null
    const [previous, latest] = periods.sort().slice(-2)
    if (Date.parse(latest + '-01') - Date.parse(previous + '-01') > 31 * 86400000) return null
    const groups = new Map()
    for (const row of rows) {
        const when = row[card.labelField]
        if (when !== latest && when !== previous) continue
        const group = row[card.seriesField]
        if (group == null || String(group).trim() === '') return null
        const pair = groups.get(group) || new Map()
        if (pair.has(when)) return null
        pair.set(when, row[card.valueField])
        groups.set(group, pair)
    }
    const changes = []
    for (const [group, pair] of groups) {
        if (!numeric(pair.get(latest)) || !numeric(pair.get(previous))) continue
        const delta = Number(pair.get(latest)) - Number(pair.get(previous))
        if (Number.isFinite(delta)) changes.push({ group, delta })
    }
    changes.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
    if (!changes.length) return 'No comparable pairs in ' + previous + ' and ' + latest
    return (
        previous +
        ' → ' +
        latest +
        ' · Largest observed changes · ' +
        changes
            .slice(0, 3)
            .map(({ group, delta }) => String(group) + ' ' + (delta > 0 ? '+' : '') + display(delta.toFixed(2), card.valueField, card))
            .join(', ') +
        ' · ' +
        changes.length +
        '/' +
        groups.size +
        ' groups with both values'
    )
}

// Evidence signals are local to the displayed snapshot and active filters.
// Never project an incomplete time series, infer severity from prose, or count
// a sample as the whole population.
export function attention(card, snapshot) {
    const rows = snapshot?.rows
    if (!rows?.length || snapshot.source?.selection) return null
    const key = card.valueField
    const value = rows[0]?.[key]
    if (card.kind === 'metric' && rows.length === 1 && numeric(value) && numeric(card.target)) {
        if (card.view === 'threshold' && Number(value) >= Number(card.target))
            return { label: 'Limit reached', detail: display(value, key, card) + ' against a limit of ' + display(card.target, key, card) }
        if (['bullet', 'goal'].includes(card.view) && Number(card.target) > 0 && Number(value) < Number(card.target))
            return { label: 'Below goal', detail: display(value, key, card) + ' of ' + display(card.target, key, card) }
    }
    if (card.kind === 'table') {
        const flagged = rows.filter((row) =>
            /^(high|high risk|critical|critical risk|severe)$/i.test(String(row.risk_radar || row.recorded_risk || '').trim())
        )
        if (flagged.length)
            return {
                label: 'Recorded risk',
                detail:
                    flagged.length +
                    ' of ' +
                    rows.length +
                    ' visible ' +
                    (rows.length === 1 ? 'record' : 'records') +
                    ' marked high or worse'
            }
    }
    if (card.kind !== 'trend' || rows.length < 3) return null
    const periods = rows.map((row) => ({ period: row[card.labelField], value: row[key] }))
    if (!periods.every((p) => typeof p.period === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(p.period))) return null
    periods.sort((a, b) => a.period.localeCompare(b.period))
    const last = periods.slice(-3)
    if (new Set(periods.map((p) => p.period)).size !== rows.length || !last.every((p) => numeric(p.value))) return null
    const month = (p) => Number(p.period.slice(0, 4)) * 12 + Number(p.period.slice(5))
    const direction = Math.sign(Number(last[1].value) - Number(last[0].value))
    if (!direction || month(last[2]) - month(last[0]) !== 2 || Math.sign(Number(last[2].value) - Number(last[1].value)) !== direction)
        return null
    return {
        label: direction > 0 ? 'Two monthly increases' : 'Two monthly declines',
        detail: last[0].period + ' – ' + last[2].period + ' · ' + last.map((p) => display(p.value, key, card)).join(' → ')
    }
}
