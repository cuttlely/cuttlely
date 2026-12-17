import { regionalForecast, supportsForecast, opportunityView } from './regionalForecast'
import { previewTable } from './discovery'
jest.mock('../harnesses', () => ({}))
it('keeps date direction and user selections separate from the clarification prompt', () => {
    const base = 'Donut of commited ACV broken up by region over 90 days'
    expect(regionalForecast(base)?.clarification).toContain('past or next')
    const next = regionalForecast(base + '\nAdditional detail: next\nIn reply to: past or next?')
    const past = regionalForecast('Show committed ACV across regions for the past 90 days by close date.')
    expect(next?.sql).toContain("forecast_category = 'Commit'")
    expect(next?.sql).toContain("close_date < (now() AT TIME ZONE 'UTC')::date + 90")
    expect(past?.sql).toContain("close_date >= (now() AT TIME ZONE 'UTC')::date - 90")
    expect(past?.scope).toContain('excluding today')
    expect(past?.sql).not.toContain('coalesce(total_acv')
    for (const ask of [
        'next 90 days for Example',
        'next 90 days in EMEA only',
        'as of last quarter',
        'next 90 days; delete',
        'next 91 days',
        'next 90 days by owner'
    ])
        expect(regionalForecast(base + ' ' + ask)).toBeUndefined()
    expect(regionalForecast('Revenue at risk by region')).toBeUndefined()
    expect(supportsForecast({ name: opportunityView, columns: ['total_acv numeric'] })).toBe(false)
})
it('previews typed rows in a bounded sample, respecting selected fields and never parsing formatted text', () => {
    const card = { kind: 'table' }
    const packet = {
        headers: ['Account', 'Renewal ACV'],
        complete: true,
        total_rows: 265,
        complete_rows: Array.from({ length: 265 }, (_, i) => ['Demo ' + i, 10000])
    }
    const snapshot = { rows: [{ ready_csv_report: '| Account | Renewal ACV |', table_payload: JSON.stringify(packet) }] }
    const projected = previewTable(card, snapshot)
    expect(projected?.count).toBe(265)
    expect(projected?.rows).toHaveLength(3)
    expect(projected?.rows[1]).toEqual({ account_name: 'Demo 1', renewal_acv: 10000 })
    expect(previewTable({ ...card, columns: ['ready_csv_report'] }, snapshot)).toBeUndefined()
    expect(previewTable(card, { ...snapshot, evidenceRows: [] })).toBeUndefined()
    for (const patch of [
        { complete: false },
        { headers: ['account_id', 'acv'] },
        { truncated: true },
        { total_rows: 266 },
        { headers: ['ACV', 'acv'] }
    ])
        expect(previewTable(card, { rows: [{ table_payload: { ...packet, ...patch } }] })).toBeUndefined()
})
