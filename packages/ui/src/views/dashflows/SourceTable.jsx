import { useState } from 'react'
import { IconArrowUpRight } from '@tabler/icons-react'
import PropTypes from 'prop-types'
import ExecutiveTooltip from './ExecutiveTooltip'
import { accountIdentity } from './AccountReport'
import { displayValue, compareSourceValues, fieldLabel, formatValue, humanColumns } from './presentation'

function tableValue(value, field, card, detail, row) {
    if (!/risk_radar|recorded_risk/.test(field) || !value) return displayValue(value, field, card, detail, row)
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
    detail = false,
    limit = 100,
    paginate = false
}) {
    const [sort, setSort] = useState(null)
    const [page, setPage] = useState(0)
    const pages = Math.ceil(rows.length / limit)
    const current = paginate ? Math.max(0, Math.min(page, pages - 1)) : 0
    const offset = current * limit
    const ordered = rows.map((row, index) => ({ row, index }))
    if (sort) ordered.sort((a, b) => compareSourceValues(a.row[sort.field], b.row[sort.field]) * sort.direction)
    const columns = humanColumns(rows, selectedColumns)
    return (
        <>
            {paginate && pages > 1 && (
                <nav aria-label='Report pages' className='df-report-pager'>
                    <button type='button' aria-label='Previous page' disabled={!current} onClick={() => setPage(current - 1)}>
                        Previous
                    </button>
                    <span aria-live='polite'>
                        {offset + 1}–{Math.min(offset + limit, rows.length)} of {rows.length}
                    </span>
                    <button type='button' aria-label='Next page' disabled={current === pages - 1} onClick={() => setPage(current + 1)}>
                        Next
                    </button>
                </nav>
            )}
            <div key={current} className='df-table-scroll nodrag nowheel'>
                <table>
                    <thead>
                        <tr>
                            {columns.map((key) => (
                                <th
                                    key={key}
                                    aria-sort={sort?.field === key ? (sort.direction === 1 ? 'ascending' : 'descending') : 'none'}
                                >
                                    <button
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
                        {ordered.slice(offset, offset + limit).map(({ row, index }) => (
                            <tr key={index}>
                                {columns.map((key) => (
                                    <td
                                        key={key}
                                        title={typeof row[key] === 'object' ? '' : displayValue(row[key], key, card, true, row)}
                                        className={key.endsWith('_id') ? 'df-secondary-id' : undefined}
                                    >
                                        {!detail && card && onAccount && key === columns[0] ? (
                                            <ExecutiveTooltip card={{ ...card, valueField: key }} row={row} snapshot={snapshot}>
                                                <button
                                                    className='df-account-link'
                                                    onClick={() => onAccount(row, index)}
                                                    aria-label={
                                                        'Inspect ' + fieldLabel(key) + ' ' + displayValue(row[key], key, card, true, row)
                                                    }
                                                >
                                                    {tableValue(row[key], key, card, detail, row)}{' '}
                                                    <IconArrowUpRight aria-hidden='true' size={14} />
                                                </button>
                                            </ExecutiveTooltip>
                                        ) : onAccount &&
                                          key === 'account_name' &&
                                          (accountIdentity(row) || (allowName && row.account_name?.trim?.())) ? (
                                            <button className='df-account-link' onClick={() => onAccount(row, index)}>
                                                {formatValue(row[key], key)} <IconArrowUpRight aria-hidden='true' size={14} />
                                            </button>
                                        ) : (
                                            tableValue(row[key], key, card, detail, row)
                                        )}
                                    </td>
                                ))}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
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
    detail: PropTypes.bool,
    paginate: PropTypes.bool,
    limit: PropTypes.number
}
