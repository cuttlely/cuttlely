import {
    displayValue,
    compactMoney,
    exactMoney,
    fieldLabel,
    formatValue,
    humanColumns,
    rowLabel,
    reportTable,
    safeExternalUrl,
    sourceRecords
} from './presentation'

it('uses account and opportunity names for ID-based chart bindings without guessing missing names', () => {
    expect(rowLabel({ account_id: '001000000000000AAA', account_name: 'Example company' }, 'account_id')).toBe('Example company')
    expect(rowLabel({ opportunity_id: '006000000000000AAA', opportunity_name: 'Annual renewal' }, 'opportunity_id')).toBe('Annual renewal')
    expect(rowLabel({ account_id: '001000000000000AAA' }, 'account_id')).toBe('Account name unavailable')
    expect(
        humanColumns(
            [{ account_id: 'id', account_name: 'Example company', opportunity_id: 'opp', opportunity_name: 'Renewal' }],
            ['account_id', 'opportunity_id']
        )
    ).toEqual(['account_name', 'opportunity_name'])
})
it('formats exact decimal strings, dates and familiar labels without inventing currency or zeroes', () => {
    expect(formatValue('9007199254740993.12345', 'renewal_acv')).toBe('9,007,199,254,740,993.12')
    expect(formatValue('2026-12-15', 'renewal_date')).toBe('Dec 15, 2026')
    expect(formatValue('77.96', 'retention_pct')).toBe('77.96%')
    expect(formatValue(null, 'renewal_acv')).toBe('Not provided')
    expect(formatValue('001000000000000123', 'opportunity_id')).toBe('001000000000000123')
    expect(fieldLabel('renewal_acv')).toBe('Renewal ACV')
})
it('reads cached pipeline details from a projected chart envelope and discloses page coverage', () => {
    const rows = Array.from({ length: 120 }, (_, i) => ({ account_name: `Example ${i}`, account_id: String(i) }))
    const result = sourceRecords({
        rows: [{ opportunity_type: 'Renewal', deal_count: 250 }],
        evidenceRows: [{ deal_count: 250, next_page: 2, deal_details: rows }]
    })
    expect(result.rows).toHaveLength(100)
    expect(result.total).toBe(250)
    expect(result.available).toBe(120)
    expect(result.paged).toBe(true)
    expect(result.rows[99]).toBe(rows[99])
})
it('opens typed renewal envelopes and does not invent account records for aggregate-only pins', () => {
    const rows = [{ account_name: 'Example', account_id: '001000000000000AAA', renewal_acv: '123.45' }]
    expect(sourceRecords({ rows, source: { selection: { total: 55 } } }).total).toBe(55)
    expect(
        sourceRecords({
            rows: [],
            evidenceRows: [{ risk_quarter_payload: JSON.stringify({ inline_rows: rows, total_eligible_renewal_opportunities: 55 }) }]
        }).rows
    ).toEqual(rows)
    expect(sourceRecords({ rows: [{ retention_pct: '77.9' }] }).rows).toEqual([])
})

it('rounds monetary ACV to cents without rounding counts or percentages', () => {
    for (const field of ['renewal_acv', 'total_acv', 'current_account_acv', 'gross_racv', 'total_nacv']) {
        expect(formatValue('12345.6789', field)).toBe('12,345.68')
        expect(formatValue('1.005', field)).toBe('1.01')
        expect(formatValue('-999.995', field)).toBe('-1,000.00')
        expect(formatValue('-0.004', field)).toBe('0.00')
        expect(formatValue('42', field)).toBe('42.00')
    }
    expect(formatValue('18', 'unknown_acv_count')).toBe('18')
    expect(formatValue('12.345', 'acv_change_pct')).toBe('12.345%')
})

it('formats compact currency with raw precision at unit boundaries', () => {
    expect(compactMoney('999999.99', 'forecast_churn')).toBe('$1m')
    expect(compactMoney('-0.004', 'arr')).toBe('$0')
    expect(compactMoney(0, 'has_churn')).toBeNull()
    expect(compactMoney(3, 'churn_count')).toBeNull()
    expect(exactMoney('-12000.5', 'total_arr')).toBe('-$12,000.50')
})

it('formats at-risk revenue as currency and keeps counts and percentages numeric', () => {
    expect(compactMoney('1520000', 'sum_revenue_at_risk')).toBe('$1.5m')
    expect(compactMoney(3, 'count_revenue_at_risk')).toBeNull()
    expect(compactMoney(33, 'revenue_pct')).toBeNull()
})

describe('structured report evidence', () => {
    const card = { kind: 'table' }
    const packet = {
        headers: ['Account', 'Renewal ACV'],
        complete_rows: [['<b>Example</b>', '123456.789']],
        complete: true,
        truncated: false,
        total_rows: 1
    }
    const source = (payload) => ({ rows: [{ ready_csv_report: '| Account | Renewal ACV |', table_payload: payload }] })
    it('preserves source precision and never fabricates values from the text rendition', () => {
        expect(reportTable(card, source(JSON.stringify(packet)))).toEqual({
            rows: [{ account_name: '<b>Example</b>', renewal_acv: '123456.789' }],
            total: 1
        })
        expect(reportTable(card, source(null))).toBeNull()
        expect(reportTable(card, source({ ...packet, complete_rows: [], total_rows: 0 }))).toEqual({ rows: [], total: 0 })
    })
    it.each([
        { complete: false },
        { truncated: true },
        { total_rows: 12 },
        { cohort_total_rows: 0 },
        { complete_rows: [['short']] },
        { complete_rows: [[{}, '12']] },
        { headers: ['Account', 'Account name'] },
        { headers: ['Account ID', 'Name'] },
        { headers: ['__proto__', 'Name'] },
        { headers: ['Revenue', 'Constructor'] }
    ])('rejects malformed, incomplete or unsafe packets %j', (patch) => {
        expect(reportTable(card, source({ ...packet, ...patch }))).toBeNull()
    })
    it('respects projections and leaves ordinary, filtered and aggregate sources alone', () => {
        for (const patch of [
            { columns: ['ready_csv_report'] },
            { kind: 'metric' },
            { filterField: 'region' },
            { aggregateSql: 'count(*)' }
        ]) {
            expect(reportTable({ ...card, ...patch }, source(packet))).toBeNull()
        }
        const { rows } = source(packet)
        expect(reportTable(card, { rows: [...rows, ...rows] })).toBeNull()
        expect(reportTable(card, { rows: [{ ...rows[0], notes: 'do not hide' }] })).toBeNull()
        expect(reportTable(card, { rows, evidenceRows: [] })).toBeNull()
        expect(reportTable(card, { rows, source: { selection: { total: 1, shown: 1 } } })).toBeNull()
    })
})

describe('display units on a saved card', () => {
    it('applies the reporting symbol only to monetary measures', () => {
        for (const field of ['closed_baseline', 'sum_closed_baseline', 'renewal_baseline', 'total_racv', 'mrr']) {
            expect(displayValue('104133920.57000000001500000', field, {}, true)).toBe('$104,133,920.57')
            expect(displayValue('104133920.57000000001500000', field)).toBe('$104.1m')
        }
        for (const field of [
            'baseline',
            'count_closed_baseline',
            'churn_flag',
            'risk_score',
            'acv_count',
            'churn_probability',
            'acv_rate'
        ]) {
            expect(displayValue('12', field)).toBe('12')
        }
        expect(displayValue('18.40', 'churn_pct')).toBe('18.40%')
        expect(displayValue('0', 'closed_baseline', {}, true)).toBe('$0.00')
        expect(displayValue(null, 'closed_baseline')).toBe('Not provided')
    })
    it('prefers manual overrides and declared units, with no currency conversion', () => {
        const card = { valueField: 'total', unitHint: 'currency' }
        expect(displayValue(12000, 'total', card)).toBe('$12k')
        card.sourceUnits = { total: 'percent' }
        expect(displayValue(12, 'total', card)).toBe('12%')
        card.formats = { total: { type: 'currency', currency: 'EUR', decimals: 2, scale: 'millions', accounting: true } }
        expect(displayValue('-1234567.899', 'total', card)).toBe('(€1.23m)')
        expect(displayValue('-1234567.899', 'total', card, true)).toBe('(€1,234,567.90)')
        expect(displayValue('1.005', 'total', card, true, { currency_iso_code: 'GBP' })).toBe('£1.01')
        expect(displayValue('9007199254740993.1234565', 'total', { formats: { total: { type: 'number', decimals: 6 } } })).toBe(
            '9,007,199,254,740,993.123457'
        )
        expect(displayValue('00042', 'account_id', { formats: { account_id: { type: 'currency' } } })).toBe('00042')
        expect(displayValue('2026-07-01T00:00:00Z', 'start', { formats: { start: { type: 'date', dateStyle: 'iso' } } })).toBe('2026-07-01')
    })
})

test('selectedRecordFields orders deal fields and prose, excludes hidden/object/empty fields, and dedupes risk drivers', () => {
    const { selectedRecordFields } = require('./presentation')
    const longText = 'This is a long narrative value exceeding sixty characters in total length.'
    const row = {
        account_id: '001000000000000AAA',
        opportunity_id: '006000000000000BBB',
        original_record: { nested: true },
        table_payload: { complete_rows: [] },
        ready_csv_report: 'a,b',
        risk_quarter_payload: { inline_rows: [] },
        deal_details: [],
        inline_rows: [],
        report_markdown: '# Hidden',
        account_name: 'Synthetic Corp',
        status: 'Active',
        renewal_acv: 48000,
        opportunity_name: 'FY27 Expansion',
        count_flag: true,
        empty_str: '   ',
        null_field: null,
        notes: 'First paragraph.\nSecond paragraph.',
        next_action: 'Follow up with sponsor before Friday',
        risk_drivers: 'Executive sponsor departed',
        recorded_risk_drivers: 'Executive sponsor departed',
        custom_long: longText,
        multiline_note: 'Line 1\nLine 2'
    }
    const model = selectedRecordFields(row, {})
    expect(model.title).toBe('Synthetic Corp')
    expect(model.facts.map((f) => f.key)).toEqual(['opportunity_name', 'renewal_acv', 'status', 'count_flag'])
    expect(model.prose.map((p) => p.key)).toEqual(['notes', 'next_action', 'risk_drivers', 'custom_long', 'multiline_note'])
    expect(model.prose.find((p) => p.key === 'notes').value).toBe('First paragraph.\nSecond paragraph.')
    expect(model.prose.find((p) => p.key === 'recorded_risk_drivers')).toBeUndefined()

    // Title fallbacks
    expect(selectedRecordFields({ opportunity_name: 'Q4 Renewal' }).title).toBe('Q4 Renewal')
    expect(selectedRecordFields({ name: 'Record A' }).title).toBe('Record A')
    expect(selectedRecordFields({ title: 'Meeting 1' }).title).toBe('Meeting 1')
    expect(selectedRecordFields({ subject: 'Support Case' }).title).toBe('Support Case')
    expect(selectedRecordFields({ status: 'Open', amount: 42 }).title).toBe('Selected record')
})

describe('safeExternalUrl (Item 9B)', () => {
    it('accepts safe http/https URLs, normalizes href, and builds compact labels without query/fragment', () => {
        expect(safeExternalUrl('https://example.com')).toEqual({
            href: 'https://example.com/',
            label: 'example.com'
        })
        expect(safeExternalUrl('http://example.com/a')).toEqual({
            href: 'http://example.com/a',
            label: 'example.com/a'
        })
        expect(safeExternalUrl('HTTPS://Example.COM/a')).toEqual({
            href: 'https://example.com/a',
            label: 'example.com/a'
        })
        const longUrl = 'https://x.lightning.force.com/lightning/r/Account/001Ab0000012345ABCdef/view?token=abc#frag'
        const parsedLong = safeExternalUrl(longUrl)
        expect(parsedLong).not.toBeNull()
        expect(parsedLong.href).toBe(new URL(longUrl).href)
        expect(parsedLong.label.length).toBe(38)
        expect(parsedLong.label.endsWith('…')).toBe(true)
        expect(parsedLong.label).not.toContain('token=')
        expect(parsedLong.label).not.toContain('abc')
        expect(parsedLong.label).not.toContain('#frag')

        const spaced = '  https://example.com/path?x=1  '
        expect(safeExternalUrl(spaced)).toEqual({
            href: new URL(spaced.trim()).href,
            label: 'example.com/path'
        })
    })

    it('rejects unsafe schemes, credentials, control/whitespace chars, backslashes, overlong strings, and non-strings', () => {
        const badValues = [
            'javascript:alert(1)',
            ' javascript:alert(1)',
            'JaVaScRiPt:alert(1)',
            'data:text/html,<b>x</b>',
            'vbscript:msgbox(1)',
            'file:///etc/passwd',
            'mailto:a@b.com',
            '//evil.com',
            'salesforce.com/x',
            'https:evil.com',
            'https://user:pass@evil.com',
            'https://salesforce.com@evil.com',
            'https://x.com/a b',
            'https://x.com/a\nb',
            'https://x.com/' + String.fromCharCode(0),
            'https:\\\\evil.com',
            'https://x.com\\@evil.com',
            'https://x.com/a\tb',
            'See https://x.com',
            '',
            '   ',
            'https://example.com/' + 'a'.repeat(2029),
            42,
            true,
            null,
            undefined,
            {},
            []
        ]
        for (const val of badValues) {
            expect(safeExternalUrl(val)).toBeNull()
        }
    })
})
