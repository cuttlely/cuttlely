import { useEffect, useRef, useState } from 'react'
import { IconArrowUpRight } from '@tabler/icons-react'
import PropTypes from 'prop-types'
import ExecutiveTooltip from './ExecutiveTooltip'
import { accountIdentity } from './AccountReport'
import { displayValue, compareSourceValues, fieldLabel, formatValue, humanColumns, inferRowGrain, safeExternalUrl } from './presentation'

const DEFAULT_PAGE_SIZES = [25, 50, 100, 250]
const PROSE_KEY_RE = /(?:^|_)(?:notes?|next_action|summary|description|comment|reason|details?)$/i
const COMPACT_LIMIT = 6
const PRIORITY_BUCKETS = [
    /^(?:account_name|opportunity_name|name|ticket_id|case_number)$/i,
    /(?:risk_tier|risk_radar|recorded_risk|tier|health|status)/i,
    /(?:acv|arr|amount|revenue|value|mrr)/i,
    /(?:renewal|close_date|due_date|date)/i,
    /(?:account_owner|owner|ae|csm|assignee)/i,
    /(?:next_action|sla|priority|stage)/i
]

function isProseCell(key, value) {
    return typeof value === 'string' && (PROSE_KEY_RE.test(key) || value.length > 80)
}

function selectCompactColumns(columns, card) {
    if (Array.isArray(card?.priorityColumns) && card.priorityColumns.length > 0) {
        const declared = []
        for (const col of card.priorityColumns) {
            const mapped = !columns.includes(col) && col === 'account_id' && columns.includes('account_name') ? 'account_name' : col
            if (columns.includes(mapped) && !declared.includes(mapped)) declared.push(mapped)
        }
        if (declared.length > 0) return declared.slice(0, COMPACT_LIMIT)
    }
    const picked = []
    if (columns.length > 0) picked.push(columns[0])
    for (const pattern of PRIORITY_BUCKETS) {
        if (picked.length >= COMPACT_LIMIT) break
        const match = columns.find((col) => !picked.includes(col) && pattern.test(col))
        if (match) picked.push(match)
    }
    for (const col of columns) {
        if (picked.length >= COMPACT_LIMIT) break
        if (!picked.includes(col)) picked.push(col)
    }
    return picked
}

function tableValue(value, field, card, detail, row) {
    if (!/^(?:risk_radar|recorded_risk)$/.test(field) || !value) return displayValue(value, field, card, detail, row)
    const level = /^(high|critical)/i.test(value) ? 'df-risk-high' : /^moderate/i.test(value) ? 'df-risk-moderate' : ''
    return <span className={'df-risk-pill ' + level}>{formatValue(value, field)}</span>
}

export default function SourceTable({
    rows,
    selectedColumns,
    onAccount,
    allowName,
    card,
    snapshot,
    selection,
    isReport = false,
    detail = false,
    selectAnyRow = false,
    limit,
    pageSize,
    pageSizeOptions = DEFAULT_PAGE_SIZES,
    paginate = false,
    onExportFiltered
}) {
    const initialSize = pageSize ?? limit ?? 100
    const [sort, setSort] = useState(null)
    const [page, setPage] = useState(0)
    const [activePageSize, setActivePageSize] = useState(initialSize)
    const [compact, setCompact] = useState(false)
    const [expandedCells, setExpandedCells] = useState(() => new Set())
    const [overflowX, setOverflowX] = useState(false)
    const scrollRef = useRef(null)

    useEffect(() => {
        setActivePageSize(initialSize)
    }, [initialSize])

    useEffect(() => {
        setPage(0)
        setExpandedCells(new Set())
    }, [rows, activePageSize])

    const effectiveSize = Math.max(1, Number(paginate ? activePageSize : initialSize) || 100)
    const pages = Math.max(1, Math.ceil(rows.length / effectiveSize))
    const current = paginate ? Math.max(0, Math.min(page, pages - 1)) : 0
    const offset = current * effectiveSize
    const ordered = rows.map((row, index) => ({ row, index }))
    if (sort) ordered.sort((a, b) => compareSourceValues(a.row[sort.field], b.row[sort.field]) * sort.direction)
    const columns = humanColumns(rows, selectedColumns)
    const compactColumns = columns.length > COMPACT_LIMIT ? selectCompactColumns(columns, card) : columns
    const visibleColumns = !detail && compact && columns.length > COMPACT_LIMIT ? compactColumns : columns
    const sizeChoices = [...new Set([...pageSizeOptions, activePageSize])].sort((a, b) => a - b)
    const showPager = paginate && (rows.length > effectiveSize || (rows.length > 0 && activePageSize !== initialSize))
    const grain = inferRowGrain(card, rows)

    useEffect(() => {
        const el = scrollRef.current
        if (!el) return
        const check = () => setOverflowX(el.scrollWidth > el.clientWidth + 1)
        check()
        if (typeof ResizeObserver === 'undefined') return
        const observer = new ResizeObserver(check)
        observer.observe(el)
        return () => observer.disconnect()
    }, [rows, visibleColumns, current])

    function toggleExpanded(cellKey) {
        setExpandedCells((prev) => {
            const next = new Set(prev)
            if (next.has(cellKey)) next.delete(cellKey)
            else next.add(cellKey)
            return next
        })
    }

    return (
        <>
            {isReport && rows.length > effectiveSize && (
                <p className='df-selection'>
                    Showing {Math.min(effectiveSize, rows.length)} of {formatValue(rows.length)} report {grain} per page · Inspect evidence
                    to search all rows
                </p>
            )}
            {selection && (
                <p className='df-selection'>
                    Showing up to {Math.min(effectiveSize, rows.length)} per page · {formatValue(selection.shown)} of{' '}
                    {formatValue(selection.total)} stored {grain} in scope
                </p>
            )}
            {!detail && (columns.length > COMPACT_LIMIT || onExportFiltered) && (
                <div className='df-table-controls nodrag'>
                    {columns.length > COMPACT_LIMIT && (
                        <button
                            type='button'
                            className='df-compact-toggle'
                            aria-pressed={compact}
                            onClick={() => setCompact((prev) => !prev)}
                        >
                            {compact ? `All (${columns.length} cols)` : `Compact (${compactColumns.length} cols)`}
                        </button>
                    )}
                    {onExportFiltered && (
                        <button type='button' className='df-compact-toggle' onClick={() => onExportFiltered(visibleColumns)}>
                            Export filtered CSV
                        </button>
                    )}
                </div>
            )}
            <div ref={scrollRef} key={current} className='df-table-scroll nodrag nowheel' data-overflow-x={overflowX ? 'true' : undefined}>
                <table>
                    <thead>
                        <tr>
                            {visibleColumns.map((key) => (
                                <th
                                    key={key}
                                    aria-sort={sort?.field === key ? (sort.direction === 1 ? 'ascending' : 'descending') : 'none'}
                                >
                                    <button
                                        type='button'
                                        className='df-sort-header'
                                        onClick={() => {
                                            setPage(0)
                                            setSort({ field: key, direction: sort?.field === key ? -sort.direction : 1 })
                                        }}
                                    >
                                        {fieldLabel(key)} {sort?.field === key ? (sort.direction === 1 ? '↑' : '↓') : '↕'}
                                    </button>
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {ordered.slice(offset, offset + effectiveSize).map(({ row, index }) => (
                            <tr key={index}>
                                {visibleColumns.map((key) => {
                                    const cellKey = `${index}:${key}`
                                    const expanded = expandedCells.has(cellKey)
                                    const isPrimaryLink = !detail && card && onAccount && key === visibleColumns[0]
                                    const isAccountLink =
                                        !isPrimaryLink &&
                                        onAccount &&
                                        key === 'account_name' &&
                                        (accountIdentity(row) || (allowName && row.account_name?.trim?.()))
                                    const isDetailRowLink =
                                        detail && selectAnyRow && onAccount && !isAccountLink && key === visibleColumns[0]
                                    const prose = !detail && !isPrimaryLink && !isAccountLink && isProseCell(key, row[key])
                                    const extLink = typeof row[key] === 'string' ? safeExternalUrl(row[key]) : null
                                    return (
                                        <td
                                            key={key}
                                            title={typeof row[key] === 'object' ? '' : displayValue(row[key], key, card, true, row)}
                                            className={key.endsWith('_id') ? 'df-secondary-id' : undefined}
                                        >
                                            {isPrimaryLink ? (
                                                <ExecutiveTooltip card={{ ...card, valueField: key }} row={row} snapshot={snapshot}>
                                                    <button
                                                        type='button'
                                                        className='df-account-link'
                                                        onClick={() => onAccount(row, index)}
                                                        aria-label={
                                                            'Inspect ' +
                                                            fieldLabel(key) +
                                                            ' ' +
                                                            displayValue(row[key], key, card, true, row)
                                                        }
                                                    >
                                                        {tableValue(row[key], key, card, detail, row)}{' '}
                                                        <IconArrowUpRight aria-hidden='true' size={14} />
                                                    </button>
                                                </ExecutiveTooltip>
                                            ) : isAccountLink ? (
                                                <button type='button' className='df-account-link' onClick={() => onAccount(row, index)}>
                                                    {formatValue(row[key], key)} <IconArrowUpRight aria-hidden='true' size={14} />
                                                </button>
                                            ) : isDetailRowLink ? (
                                                <button type='button' className='df-account-link' onClick={() => onAccount(row, index)}>
                                                    {tableValue(row[key], key, card, detail, row)}{' '}
                                                    <IconArrowUpRight aria-hidden='true' size={14} />
                                                </button>
                                            ) : extLink ? (
                                                <a
                                                    href={extLink.href}
                                                    target='_blank'
                                                    rel='noopener noreferrer'
                                                    referrerPolicy='no-referrer'
                                                    className='df-ext-link'
                                                    title={extLink.href}
                                                    aria-label={extLink.label + ' (opens in new tab)'}
                                                    onClick={(e) => e.stopPropagation()}
                                                >
                                                    {extLink.label}
                                                </a>
                                            ) : prose ? (
                                                <button
                                                    type='button'
                                                    className={expanded ? 'df-cell-prose df-cell-expanded' : 'df-cell-prose'}
                                                    aria-expanded={expanded}
                                                    onClick={(e) => {
                                                        e.stopPropagation()
                                                        toggleExpanded(cellKey)
                                                    }}
                                                >
                                                    {tableValue(row[key], key, card, detail, row)}
                                                </button>
                                            ) : (
                                                tableValue(row[key], key, card, detail, row)
                                            )}
                                        </td>
                                    )
                                })}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            {showPager && (
                <nav aria-label='Table pages' className='df-report-pager nodrag'>
                    <label className='df-pager-size'>
                        Rows
                        <select
                            aria-label='Rows per page'
                            value={effectiveSize}
                            onChange={(e) => {
                                setActivePageSize(Number(e.target.value))
                                setPage(0)
                            }}
                        >
                            {sizeChoices.map((size) => (
                                <option key={size} value={size}>
                                    {size}
                                </option>
                            ))}
                        </select>
                    </label>
                    <span aria-live='polite'>
                        Showing {offset + 1}–{Math.min(offset + effectiveSize, rows.length)} of {rows.length}
                    </span>
                    <button type='button' aria-label='Previous page' disabled={current === 0} onClick={() => setPage(current - 1)}>
                        Previous
                    </button>
                    <button type='button' aria-label='Next page' disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>
                        Next
                    </button>
                </nav>
            )}
        </>
    )
}
SourceTable.propTypes = {
    rows: PropTypes.array.isRequired,
    selectedColumns: PropTypes.array,
    onAccount: PropTypes.func,
    allowName: PropTypes.bool,
    card: PropTypes.object,
    snapshot: PropTypes.object,
    selection: PropTypes.object,
    isReport: PropTypes.bool,
    detail: PropTypes.bool,
    selectAnyRow: PropTypes.bool,
    paginate: PropTypes.bool,
    limit: PropTypes.number,
    pageSize: PropTypes.number,
    pageSizeOptions: PropTypes.arrayOf(PropTypes.number),
    onExportFiltered: PropTypes.func
}
