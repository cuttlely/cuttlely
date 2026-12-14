import { attention } from './business'
const trend = { kind: 'trend', labelField: 'month', valueField: 'count' }
const rows = [
    { month: '2027-01', count: 4 },
    { month: '2026-11', count: 0 },
    { month: '2026-12', count: 2 }
]
it('compares only consecutive months, preserves zero and uses chronological order', () => {
    expect(attention(trend, { rows })).toEqual({ label: 'Two monthly increases', detail: '2026-11 – 2027-01 · 0 → 2 → 4' })
    for (const bad of [{ count: null }, { month: '2027-01' }, { month: '2026-09' }, { count: 9 }, { count: 4 }])
        expect(attention(trend, { rows: [rows[0], rows[1], { ...rows[2], ...bad }] })).toBeNull()
})
it('distinguishes limits from targets and skips missing values', () => {
    const card = { kind: 'metric', valueField: 'sum', target: 4 }
    expect(attention({ ...card, view: 'threshold' }, { rows: [{ sum: 4 }] }).label).toBe('Limit reached')
    expect(attention({ ...card, view: 'goal' }, { rows: [{ sum: 0 }] }).label).toBe('Below goal')
    expect(attention({ ...card, view: 'goal' }, { rows: [{ sum: null }] })).toBeNull()
})
it('uses explicit risk fields, ignores narrative matches and excludes selection samples', () => {
    const rows = [{ recorded_risk: 'High risk' }, { risk_radar: 'Critical' }, { notes: 'high risk' }]
    expect(attention({ kind: 'table' }, { rows }).detail).toMatch(/^2 of 3/)
    expect(attention({ kind: 'table' }, { rows, source: { selection: { total: 100 } } })).toBeNull()
})
