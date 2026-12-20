import { useState } from 'react'
import PropTypes from 'prop-types'
import { IconArrowUpRight, IconCopy, IconX } from '@tabler/icons-react'
import { attention, numeric } from './business'
import { fieldLabel, displayValue, reportTable, withUnits, compareSourceValues } from './presentation'

// Only describe the active page's stored results. No combining cards,
// parsing narrative reports, looking up hidden fields or calling a model.
export function briefingItem(input, snapshot) {
    const card = withUnits(input, snapshot)
    const figure = (value, field) => displayValue(value, field, card, true)
    const rows = snapshot?.rows
    if (!rows?.length) return null
    const { kind, labelField, valueField } = card
    if (kind === 'table') {
        const report = reportTable(card, snapshot)
        if (report) return { label: 'Records', detail: report.rows.length + ' rows in the report' }
        if (rows.length === 1 && Object.keys(rows[0]).some((key) => /_payload$|^ready_/.test(key))) return null
        if (snapshot.source?.selection)
            return { label: 'Limited selection', detail: rows.length + ' rows shown. Review the selection before drawing conclusions.' }
        const risk = ['risk_radar', 'recorded_risk'].find(
            (key) => (!card.columns || card.columns.includes(key)) && rows.some((r) => r[key] != null)
        )
        const signal = risk && attention(card, { rows: rows.map((r) => ({ recorded_risk: r[risk] })) })
        return signal || { label: 'Records', detail: rows.length + (rows.length === 1 ? ' visible row' : ' visible rows') }
    }
    if (snapshot.source?.selection || card.comparison) return null
    const signal = attention(card, snapshot)
    if (signal) return signal
    if (kind === 'metric' && rows.length === 1 && numeric(rows[0][valueField]))
        return { label: 'Key metric', detail: figure(rows[0][valueField], valueField) }
    if (!['donut', 'bar'].includes(kind) || !labelField || !valueField || card.seriesField || card.view) return null
    // Avoid inferring totals or winners from an incomplete breakdown.
    const labels = rows.map((r) => r[labelField])
    if (
        rows.length < 2 ||
        !labels.every((v) => typeof v === 'string' && v.trim()) ||
        new Set(labels).size !== rows.length ||
        !rows.every((r) => numeric(r[valueField]) && (kind !== 'donut' || Number(r[valueField]) >= 0))
    )
        return null
    const top = rows.reduce((a, r) => (compareSourceValues(r[valueField], a[valueField]) > 0 ? r : a))
    const tied = rows.filter((r) => compareSourceValues(r[valueField], top[valueField]) === 0)
    if (tied.length !== 1) return null
    return { label: 'Largest visible group', detail: top[labelField] + ' · ' + figure(top[valueField], valueField) }
}

function summarizeNodes(pageNodes, filters) {
    return (pageNodes || []).flatMap(({ data: { card, snapshot } }) => {
        if (!card) return []
        const signal = briefingItem(card, snapshot)
        const value = card.filterField && filters[card.filterField]
        const filter = value && fieldLabel(card.filterField) + ' · ' + value
        const through = snapshot?.source?.observation?.last
        const scope = [card.scope, filter, through ? 'Source through ' + through : 'Source date unavailable'].filter(Boolean).join(' · ')
        return signal ? [{ card, snapshot, signal, scope }] : []
    })
}

export default function MeetingBrief({
    nodes,
    allPages,
    title,
    page,
    refreshedAt,
    filters,
    theme = 'dark',
    onInspect,
    onSelectPage,
    onClose
}) {
    const [copy, setCopy] = useState('')
    const [scopeMode, setScopeMode] = useState('page')
    const hasMultiPage = Array.isArray(allPages) && allPages.length > 1
    const isAllPages = scopeMode === 'all' && hasMultiPage

    const currentItems = summarizeNodes(nodes, filters)
    const currentCount = nodes.filter((n) => n.data.card).length

    const pageGroups = isAllPages
        ? allPages.map((p) => ({
              page: p.page,
              items: summarizeNodes(p.nodes, filters),
              count: (p.nodes || []).filter((n) => n.data?.card).length
          }))
        : []

    const totalItems = isAllPages ? pageGroups.reduce((sum, g) => sum + g.items.length, 0) : currentItems.length
    const totalCharts = isAllPages ? pageGroups.reduce((sum, g) => sum + g.count, 0) : currentCount
    const pagesWithItems = isAllPages ? pageGroups.filter((g) => g.items.length > 0).length : 0

    const heading = isAllPages ? title + ' · All pages' : title + ' · ' + page
    const captured = 'Snapshot saved ' + new Date(refreshedAt).toLocaleString()
    const coverage = isAllPages
        ? `${totalItems} of ${totalCharts} charts summarized across ${pagesWithItems} ${pagesWithItems === 1 ? 'page' : 'pages'}`
        : `${currentItems.length} of ${currentCount} charts summarized`

    const text = isAllPages
        ? [
              heading,
              captured,
              coverage,
              ...pageGroups
                  .filter((g) => g.items.length > 0)
                  .map(
                      (g) =>
                          '=== ' +
                          g.page +
                          ' ===\n\n' +
                          g.items
                              .map(({ card, signal, scope }) => card.title + ' — ' + signal.label + ' · ' + signal.detail + '\n' + scope)
                              .join('\n\n')
                  )
          ].join('\n\n')
        : [
              heading,
              captured,
              coverage,
              ...currentItems.map(({ card, signal, scope }) => card.title + ' — ' + signal.label + ' · ' + signal.detail + '\n' + scope)
          ].join('\n\n')

    async function copyBrief() {
        try {
            await navigator.clipboard.writeText(text)
            setCopy('Copied')
        } catch {
            setCopy('Select the text below to copy it manually.')
        }
    }

    function renderFinding({ card, snapshot, signal, scope }, findingPage) {
        if (!onInspect) {
            return (
                <article className='vs-finding vs-finding-static' key={card.id}>
                    <span>{signal.label}</span>
                    <strong>{card.title}</strong>
                    <b>{signal.detail}</b>
                    <small>{scope}</small>
                </article>
            )
        }
        return (
            <button
                type='button'
                className='vs-finding'
                key={card.id}
                onClick={() => {
                    if (findingPage) onSelectPage?.(findingPage)
                    onInspect({ card, snapshot })
                }}
                aria-label={'Inspect ' + card.title}
            >
                <span>
                    {signal.label}
                    <IconArrowUpRight size={16} />
                </span>
                <strong>{card.title}</strong>
                <b>{signal.detail}</b>
                <small>{scope}</small>
                <span>Inspect evidence</span>
            </button>
        )
    }

    const themeClass = theme === 'light' ? 'vs-brief-light' : 'vs-brief-dark'

    return (
        <section className={'vs-brief ' + themeClass} aria-label='Meeting brief'>
            <div className='vs-brief-head'>
                <strong>Meeting brief</strong>
                <button type='button' aria-label='Close brief' onClick={onClose}>
                    <IconX size={18} />
                </button>
            </div>
            {hasMultiPage && (
                <div className='vs-brief-scope' role='group' aria-label='Brief scope'>
                    <button
                        type='button'
                        aria-pressed={!isAllPages}
                        onClick={() => {
                            setScopeMode('page')
                            setCopy('')
                        }}
                    >
                        Current page
                    </button>
                    <button
                        type='button'
                        aria-pressed={isAllPages}
                        onClick={() => {
                            setScopeMode('all')
                            setCopy('')
                        }}
                    >
                        All pages
                    </button>
                </div>
            )}
            <h2>{heading}</h2>
            <p>{captured}</p>
            <p>
                {coverage}. {totalItems < totalCharts ? 'Open the remaining charts for their details. ' : ''}Figures can overlap across
                charts.
            </p>
            {totalItems > 0 && (
                <button type='button' className='vs-copy' onClick={copyBrief}>
                    <IconCopy size={17} />
                    Copy meeting brief
                </button>
            )}
            {copy && <p role='status'>{copy}</p>}
            {copy && copy !== 'Copied' && <textarea aria-label='Meeting notes' readOnly value={text} onFocus={(e) => e.target.select()} />}
            {isAllPages
                ? pageGroups
                      .filter((g) => g.items.length > 0)
                      .map((g) => (
                          <div className='vs-brief-page-group' key={g.page}>
                              <h3>{g.page}</h3>
                              {g.items.map((item) => renderFinding(item, g.page))}
                          </div>
                      ))
                : currentItems.map((item) => renderFinding(item, null))}
        </section>
    )
}
MeetingBrief.propTypes = {
    nodes: PropTypes.array.isRequired,
    allPages: PropTypes.array,
    title: PropTypes.string.isRequired,
    page: PropTypes.string.isRequired,
    refreshedAt: PropTypes.string.isRequired,
    filters: PropTypes.object.isRequired,
    theme: PropTypes.oneOf(['dark', 'light']),
    onInspect: PropTypes.func,
    onSelectPage: PropTypes.func,
    onClose: PropTypes.func.isRequired
}
