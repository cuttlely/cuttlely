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

export default function MeetingBrief({ nodes, title, page, refreshedAt, filters, onInspect, onClose }) {
    const [copy, setCopy] = useState('')
    const items = nodes.flatMap(({ data: { card, snapshot } }) => {
        if (!card) return []
        const signal = briefingItem(card, snapshot)
        const value = card.filterField && filters[card.filterField]
        const filter = value && fieldLabel(card.filterField) + ' · ' + value
        const through = snapshot?.source?.observation?.last
        const scope = [card.scope, filter, through ? 'Source through ' + through : 'Source date unavailable'].filter(Boolean).join(' · ')
        return signal ? [{ card, snapshot, signal, scope }] : []
    })
    const count = nodes.filter((n) => n.data.card).length
    const heading = title + ' · ' + page
    const captured = 'Snapshot saved ' + new Date(refreshedAt).toLocaleString()
    const coverage = items.length + ' of ' + count + ' charts summarized'
    const text = [
        heading,
        captured,
        coverage,
        ...items.map(({ card, signal, scope }) => card.title + ' — ' + signal.label + ' · ' + signal.detail + '\n' + scope)
    ].join('\n\n')
    async function copyBrief() {
        try {
            await navigator.clipboard.writeText(text)
            setCopy('Copied')
        } catch {
            setCopy('Select the text below to copy it manually.')
        }
    }
    return (
        <section className='vs-brief' aria-label='Meeting brief'>
            <div className='vs-brief-head'>
                <strong>Meeting brief</strong>
                <button aria-label='Close brief' onClick={onClose}>
                    <IconX size={18} />
                </button>
            </div>
            <h2>{heading}</h2>
            <p>{captured}</p>
            <p>
                {coverage}. {items.length < count ? 'Open the remaining charts for their details. ' : ''}Figures can overlap across charts.
            </p>
            {items.length > 0 && (
                <button className='vs-copy' onClick={copyBrief}>
                    <IconCopy size={17} />
                    Copy meeting brief
                </button>
            )}
            {copy && <p role='status'>{copy}</p>}
            {copy && copy !== 'Copied' && <textarea aria-label='Meeting notes' readOnly value={text} onFocus={(e) => e.target.select()} />}
            {items.map(({ card, snapshot, signal, scope }) => (
                <button
                    className='vs-finding'
                    key={card.id}
                    onClick={() => onInspect({ card, snapshot })}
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
            ))}
        </section>
    )
}
MeetingBrief.propTypes = {
    nodes: PropTypes.array.isRequired,
    title: PropTypes.string.isRequired,
    page: PropTypes.string.isRequired,
    refreshedAt: PropTypes.string.isRequired,
    filters: PropTypes.object.isRequired,
    onInspect: PropTypes.func.isRequired,
    onClose: PropTypes.func.isRequired
}
