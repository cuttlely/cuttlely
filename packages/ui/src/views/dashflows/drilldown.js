function utcDays(value) {
    if (typeof value !== 'string' || value.length < 10) return null
    const slice = value.slice(0, 10)
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(slice)
    if (!match) return null
    const year = Number(match[1])
    const month = Number(match[2])
    const day = Number(match[3])
    const ms = Date.UTC(year, month - 1, day)
    const parsed = new Date(ms)
    if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return null
    return Math.floor(ms / 86400000)
}

export function resolveDrilldown({ card, summaryRow, definition, detailSnapshots }) {
    const config = card?.drilldown
    if (!config || !summaryRow || typeof summaryRow !== 'object') return null
    const detailCard = definition?.cards?.find((item) => item.id === config.cardId)
    const detailSnapshot = detailSnapshots?.[config.cardId]
    if (!detailCard || !detailSnapshot || !Array.isArray(detailSnapshot.rows)) {
        return { unavailable: true }
    }
    const label = typeof config.label === 'string' && config.label.trim() ? config.label.trim() : 'Accounts'
    const columns =
        Array.isArray(config.columns) && config.columns.length
            ? config.columns
            : Array.isArray(detailCard.columns) && detailCard.columns.length
            ? detailCard.columns
            : undefined
    const selection = detailSnapshot.source?.selection
    const partial =
        selection && Number.isFinite(selection.shown) && Number.isFinite(selection.total) && selection.shown < selection.total
            ? { shown: selection.shown, total: selection.total }
            : null
    const matchField = config.matchField || (card.kind !== 'table' ? card.labelField : card.columns?.[0] ?? Object.keys(summaryRow)[0])
    const rawValue = matchField ? summaryRow[matchField] : undefined
    if (rawValue === null || rawValue === undefined || typeof rawValue === 'object') {
        return { detailCard, detailSnapshot, rows: [], columns, label, matchValue: '', partial }
    }
    const displayValue = String(rawValue)
    const mappedValue =
        config.valueMap && Object.prototype.hasOwnProperty.call(config.valueMap, displayValue)
            ? String(config.valueMap[displayValue])
            : displayValue
    const detailField = config.detailField || matchField
    const sourceRows = detailSnapshot.rows
    let rows = []
    if (config.dateBuckets) {
        const asOfDays = utcDays(config.dateBuckets.asOf)
        const bucket = Array.isArray(config.dateBuckets.buckets)
            ? config.dateBuckets.buckets.find((item) => item.value === mappedValue)
            : null
        if (asOfDays !== null && bucket) {
            if (bucket.missing === true) {
                rows = sourceRows.filter((row) => {
                    const cell = row?.[detailField]
                    return cell === null || cell === undefined || cell === '' || utcDays(cell) === null
                })
            } else {
                rows = sourceRows.filter((row) => {
                    const rowDays = utcDays(row?.[detailField])
                    if (rowDays === null) return false
                    const diff = rowDays - asOfDays
                    if (bucket.minDays !== undefined && diff < bucket.minDays) return false
                    if (bucket.maxDays !== undefined && diff > bucket.maxDays) return false
                    return true
                })
            }
        }
    } else {
        rows = sourceRows.filter((row) => {
            const cell = row?.[detailField]
            return cell !== null && cell !== undefined && String(cell) === mappedValue
        })
    }
    if (
        card.kind === 'stacked' &&
        typeof card.seriesField === 'string' &&
        card.seriesField &&
        card.seriesField !== matchField &&
        rows.length > 0
    ) {
        const seriesValue = summaryRow[card.seriesField]
        const whereHasSeries = Array.isArray(config.where) && config.where.some((cond) => cond.field === card.seriesField)
        if (!whereHasSeries && seriesValue !== null && seriesValue !== undefined && typeof seriesValue !== 'object') {
            const expectedSeries = String(seriesValue)
            rows = rows.filter((row) => {
                const cell = row?.[card.seriesField]
                return cell !== null && cell !== undefined && String(cell) === expectedSeries
            })
        }
    }
    if (Array.isArray(config.where) && config.where.length > 0 && rows.length > 0) {
        rows = rows.filter((row) =>
            config.where.every((cond) => {
                const cell = row?.[cond.field]
                if (cell === null || cell === undefined) return false
                const cellStr = String(cell)
                return cond.in.some((allowed) => String(allowed) === cellStr)
            })
        )
    }
    return {
        detailCard,
        detailSnapshot,
        rows,
        columns,
        label,
        matchValue: displayValue,
        partial
    }
}
