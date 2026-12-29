/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { fireEvent, render, screen } from '@testing-library/react'
import DashboardLaunch from './DashboardLaunch'
import { reportStarters, reportTemplate, previewHelp, canvasProposal } from './reportStarters'
const sources = [
    'renewals_at_risk_quarter',
    'realized_retention',
    'realized_churn_date_range_ranking',
    'gtm_dash_snapshot',
    'gtm_dash_actions'
].map((slug, i) => ({ name: 'pq_' + slug, key: 'approved-' + i, hash: String(i).repeat(64) }))
it('binds only complete report designs with dates, measures and selection counts', () => {
    const [risk, churn, actions] = reportStarters
    expect(reportTemplate(risk, [])).toBeNull()
    expect(reportTemplate(churn, sources.slice(0, 2))).toBeNull()
    expect(reportTemplate(actions, sources).cards.map((c) => c.source)).toEqual([
        'approved-3',
        'approved-3',
        'approved-3',
        'approved-4',
        'approved-4'
    ])
    const watch = reportTemplate(risk, sources).cards
    expect(watch.map((c) => c.params.window_days)).toEqual([7, 30, 90])
    expect(watch.every((c) => c.selectionCountPath && c.selectionTotalPath && c.columns.includes('risk_drivers'))).toBe(true)
    const history = reportTemplate(churn, sources, new Date('2027-01-01T00:00:00Z')).cards
    expect(history.every((c) => c.params.start_date === '2026-10-01' && c.params.end_date === '2027-01-01')).toBe(true)
    expect(history.find((c) => c.rowsPath).scope).toMatch(/close date/)
    expect(history.find((c) => c.valueField === 'closed_churn').scope).toMatch(/renewal date/)
})
it('retains a question through an outage and previews an edited question through automatic discovery', async () => {
    const preview = jest
        .fn()
        .mockRejectedValueOnce({ response: { status: 503 } })
        .mockResolvedValueOnce({ data: { clarification: 'Which region?' } })
    const onReview = jest.fn()
    const catalog = jest.fn().mockResolvedValue(sources)
    render(
        <DashboardLaunch
            harnesses={[{ name: 'Analyst' }]}
            selected='Analyst'
            choose={jest.fn()}
            initial=''
            preview={preview}
            catalog={catalog}
            onReview={onReview}
            openFile={jest.fn()}
        />
    )
    fireEvent.click(screen.getByRole('button', { name: /Renewal risk/ }))
    const input = screen.getByLabelText('Dashboard request')
    const button = screen.getByRole('button', { name: 'Preview dashboard' })
    fireEvent.click(button)
    expect((await screen.findByRole('alert')).textContent).toMatch(/temporarily unavailable/i)
    expect(input.value).toContain('90')
    expect(preview.mock.calls[0][0].mode).toBe('template')
    fireEvent.change(input, { target: { value: 'Show renewal risk in Europe' } })
    fireEvent.click(button)
    await screen.findByRole('button', { name: 'Preview dashboard' })
    expect(preview.mock.calls[1][0].discover).toBe(true)
    expect(catalog).toHaveBeenCalledTimes(1)
})
it('explains limits and source verification without claiming zero results or leaking diagnostics', () => {
    expect(previewHelp({ response: { status: 429 } })).toMatch(/minute/i)
    expect(previewHelp({ response: { status: 429, data: { message: 'Too many harness runs. The limit is 3 a minute.' } } })).toMatch(
        /3 runs a minute/
    )
    expect(previewHelp({ code: 'ECONNABORTED' })).toMatch(/shorter date range/i)
    expect(previewHelp({ response: { status: 422, data: { message: 'No card could be verified. SQL secret' } } })).not.toContain('secret')
    expect(previewHelp({ response: { status: 403 } })).toMatch(/access/i)
})

it('uses verified sales templates only for explicit, unedited starters and respects cancellation and authorization', async () => {
    const starter = reportStarters[1]
    const body = { harness: 'Sales #1', question: starter.question, discover: true, sources: [], maxCards: 12 }
    const controller = new AbortController()
    const options = { signal: controller.signal }
    const client = { get: jest.fn().mockResolvedValue({ data: { sources } }), post: jest.fn().mockResolvedValue({ data: {} }) }
    const run = (request = body) => canvasProposal(client, request, starter, options, jest.fn())
    await run()
    expect(client.get).toHaveBeenCalledWith('/dashflows/sources/Sales%20%231', options)
    expect(client.post.mock.calls[0][1].mode).toBe('template')
    const edited = { ...body, question: body.question + ' in EMEA' }
    await run(edited)
    expect(client.get).toHaveBeenCalledTimes(1)
    expect(client.post).toHaveBeenLastCalledWith('/dashflows/proposal', edited, options)
    client.post.mockRejectedValueOnce({ response: { status: 422 } })
    await run()
    expect(client.post).toHaveBeenLastCalledWith('/dashflows/proposal', body, options)
    client.get.mockRejectedValueOnce({ response: { status: 403 } })
    await expect(run()).rejects.toMatchObject({ response: { status: 403 } })
    controller.abort()
    await run()
    expect(client.post).toHaveBeenCalledTimes(4)
})

// Dashboard templates work with arbitrary tested datasets and uploaded files.
const { layoutStarters, starterSlots, layoutSpecs } = require('./reportStarters')
const { chartLabels } = require('./GuidedCard')
const apart = (a, b) => a.x >= b.x + b.width + 32 || a.x + a.width + 32 <= b.x || a.y >= b.y + b.height + 32 || a.y + a.height + 32 <= b.y

it('layout starters never overlap and stay within one page', () => {
    expect(layoutStarters.map((s) => s.name)).toEqual([
        'Executive KPI overview',
        'Sales and revenue breakdown',
        'Operations table and trends'
    ])
    expect(new Set(layoutStarters.map((s) => s.id)).size).toBe(layoutStarters.length)
    for (const starter of layoutStarters) {
        for (const key of ['name', 'does', 'needs']) expect(starter[key]).toBeTruthy()
        expect(starter.slots.length).toBeLessThanOrEqual(12)
        for (const [i, slot] of starter.slots.entries()) {
            expect(chartLabels[slot.kind]).toBeTruthy()
            expect(slot.x + slot.width).toBeLessThanOrEqual(1144)
            for (const other of starter.slots.slice(i + 1)) expect(apart(slot, other)).toBe(true)
        }
    }
})

it('starterSlots marks every box with its template', () => {
    let id = 0
    for (const starter of layoutStarters) {
        const slots = starterSlots(starter, 'Second page', () => 'box-' + ++id)
        expect(new Set(slots.map((s) => s.id)).size).toBe(starter.slots.length)
        expect(slots.map(({ id, page, starter: template, ...s }) => s)).toEqual(starter.slots)
        expect(slots.every((s) => s.page === 'Second page' && s.starter === starter.id)).toBe(true)
    }
})

it('layoutSpecs binds a starter to file columns', () => {
    const columns = [
        { name: 'Date', type: 'date' },
        { name: 'Region', type: 'text' },
        { name: 'Sales', type: 'numeric' }
    ]
    expect(layoutSpecs(layoutStarters[0], columns)).toEqual([
        { operation: 'SUM', measure: 'Sales', group: null, chart: 'metric' },
        { operation: 'COUNT', measure: '*', group: null, chart: 'metric' },
        { operation: 'MEDIAN', measure: 'Sales', group: null, chart: 'metric' },
        { operation: 'SUM', measure: 'Sales', group: 'Date', chart: 'trend' },
        { operation: 'SUM', measure: 'Sales', group: 'Region', chart: 'bar' }
    ])
    for (const starter of layoutStarters) {
        const specs = layoutSpecs(starter, columns)
        // Every non-table slot has a corresponding file specification.
        expect(specs).toHaveLength(starter.slots.filter((s) => s.kind !== 'table').length)
        expect(specs.length).toBeLessThanOrEqual(10)
        expect(specs.some((s) => s.chart === 'table')).toBe(false)
        expect(
            layoutSpecs(
                starter,
                columns.filter((c) => c.type !== 'numeric')
            ).every((s) => s.operation === 'COUNT' && s.measure === '*')
        ).toBe(true)
        expect(
            layoutSpecs(
                starter,
                columns.filter((c) => c.type !== 'date')
            ).some((s) => s.chart === 'trend')
        ).toBe(false)
    }
    const sales = layoutStarters.find((s) => s.id === 'sales')
    expect(layoutSpecs(sales, [...columns, { name: 'Product', type: 'text' }]).at(-1).group).toBe('Product')
    const countOnly = layoutSpecs(layoutStarters[0], [])
    expect(countOnly).toEqual([{ operation: 'COUNT', measure: '*', group: null, chart: 'metric' }])
    expect(layoutSpecs(undefined, columns)).toEqual([])
})
