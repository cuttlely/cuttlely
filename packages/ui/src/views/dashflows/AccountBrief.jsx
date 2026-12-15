import { useState } from 'react'
import { Button } from '@mui/material'
import { IconCopy, IconAlertTriangle } from '@tabler/icons-react'
import PropTypes from 'prop-types'
import { accountIdentity } from './AccountReport'
import { exactMoney, fieldLabel, formatValue } from './presentation'
import SourceTable from './SourceTable'

const urgent = (row) => /^(high|critical|severe)\b/i.test(row.risk_radar || row.recorded_risk || '')

export function dealBrief(selected, rows) {
    const id = accountIdentity(selected)
    const matches = rows.filter((row) => (id ? accountIdentity(row) === id : !row.account_id && row.account_name === selected.account_name))
    const amount = ['renewal_acv', 'deal_acv'].find((key) => matches.some((row) => Object.hasOwn(row, key)))
    const dates = matches
        .map((row) => row.renewal_date)
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)))
        .sort()
    const ids = matches.map((row) => row.opportunity_id)
    const distinct = matches.length && ids.every((key) => typeof key === 'string' && key.trim()) && new Set(ids).size === ids.length
    const units = new Set(matches.map((row) => row.currency_iso_code ?? row.currency_code ?? row.currency ?? null))
    const known = amount ? matches.map((row) => String(row[amount])).filter((text) => /^-?\d+(\.\d+)?$/.test(text)) : []
    let total
    if (distinct && known.length && units.size === 1 && [null, 'USD', '$'].includes([...units][0])) {
        // Sum fixed-point values first, then round once for display.
        const scale = known.reduce((n, value) => Math.max(n, value.split('.')[1]?.length || 0), 2)
        const sum = known.reduce((sum, value) => {
            const [integer, fraction = ''] = value.split('.')
            return sum + BigInt(integer + fraction.padEnd(scale, '0'))
        }, 0n)
        const digits = (sum < 0n ? -sum : sum).toString().padStart(scale + 1, '0')
        total = exactMoney((sum < 0n ? '-' : '') + digits.slice(0, -scale) + '.' + digits.slice(-scale), amount)
    }
    const flags = matches.filter(urgent)
    const facts = [
        [distinct ? 'Opportunities' : 'Matching rows', matches.length],
        ...(total ? [['Known ' + fieldLabel(amount).toLowerCase().replace('acv', 'ACV'), total]] : []),
        ...(dates.length ? [['Earliest renewal', formatValue(dates[0], 'renewal_date')]] : []),
        ...(flags.length ? [['High or critical risk', flags.length]] : [])
    ]
    const notes = [
        id
            ? 'Matched by account ID.'
            : 'Exact name matches only. These rows may belong to different accounts. A verified ID is required for live health reports.',
        amount && !distinct && 'Total withheld because opportunity IDs are missing or repeated.',
        amount && distinct && known.length && !total ? 'Check currency before combining these amounts.' : '',
        amount &&
            known.length < matches.length &&
            matches.length - known.length + (matches.length - known.length === 1 ? ' row' : ' rows') + ' without an exact amount.',
        flags.length ? 'Review the flagged deals with their owners first.' : ''
    ]
        .filter(Boolean)
        .join(' ')
    return { matches, flags, facts, notes }
}

export default function AccountBrief({ selected, rows, fetchedAt, title }) {
    const [onlyRisk, filter] = useState(false)
    const [status, setStatus] = useState('')
    const { matches, flags, facts, notes } = dealBrief(selected, rows)
    const copy = async () => {
        const brief = [
            selected.account_name,
            title,
            'Stored rows only · ' + (fetchedAt || 'Snapshot date unavailable'),
            ...facts.map((pair) => pair.join(' · ')),
            notes
        ]
        try {
            await navigator.clipboard.writeText(brief.join('\n'))
            setStatus('Brief copied')
        } catch {
            setStatus('Clipboard unavailable. Select the summary to copy it.')
        }
    }
    return (
        <section className='df-account-brief' aria-label='Account brief'>
            <div className='df-evidence-section-heading'>
                <strong>Across this snapshot</strong>
                <Button size='small' onClick={copy} startIcon={<IconCopy size={16} />}>
                    Copy brief
                </Button>
            </div>
            <span role='status'>{status}</span>
            <div className='df-account-facts'>
                {facts.map(([label, value]) => (
                    <div key={label}>
                        <span>{label}</span>
                        <strong>{value}</strong>
                    </div>
                ))}
            </div>
            <p>{notes} Based on the stored records for this selection, before search and risk filters.</p>
            {matches.length > 1 && (
                <details>
                    <summary>Compare {matches.length} records</summary>
                    {!!flags.length && (
                        <Button startIcon={<IconAlertTriangle size={16} />} aria-pressed={onlyRisk} onClick={() => filter(!onlyRisk)}>
                            {onlyRisk ? 'Show all' : 'High and critical only'}
                        </Button>
                    )}
                    <SourceTable
                        key={String(onlyRisk)}
                        rows={onlyRisk ? flags : matches}
                        selectedColumns={[
                            'opportunity_name',
                            'opportunity_id',
                            'renewal_date',
                            'close_date',
                            'renewal_acv',
                            'deal_acv',
                            'risk_radar',
                            'recorded_risk',
                            'stage',
                            'owner',
                            'next_step'
                        ]}
                        limit={10}
                        paginate
                    />
                </details>
            )}
        </section>
    )
}
AccountBrief.propTypes = {
    selected: PropTypes.object.isRequired,
    rows: PropTypes.array.isRequired,
    fetchedAt: PropTypes.string,
    title: PropTypes.string.isRequired
}
