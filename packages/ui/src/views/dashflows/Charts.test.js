/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import Chart, { aggregateBarRows, chartOrderedRows, sortedRows } from './Charts'

it('sorts rendered values while retaining original evidence row indices and nulls last', () => {
    const rows = [{ value: '12' }, { value: null }, { value: '90' }]
    expect(sortedRows(rows, 'value', 'value-desc').map((r) => r.index)).toEqual([2, 0, 1])
    expect(sortedRows(rows, 'value', 'value-asc').map((r) => r.index)).toEqual([0, 2, 1])
    expect(rows[0].value).toBe('12')
})

it('trend keeps returned observation order even with a saved value-sort config', () => {
    const rows = [
        { period: 'A', amount: '10' },
        { period: 'B', amount: '30' },
        { period: 'C', amount: '20' }
    ]
    const saved = { kind: 'trend', valueField: 'amount', labelField: 'period', sort: 'value-desc', title: 'Trajectory' }
    expect(chartOrderedRows(saved, rows).map((r) => r.index)).toEqual([0, 1, 2])
    expect(chartOrderedRows(saved, rows).map((r) => r.row.period)).toEqual(['A', 'B', 'C'])
    // bar still honors value-sort
    expect(chartOrderedRows({ ...saved, kind: 'bar' }, rows).map((r) => r.index)).toEqual([1, 2, 0])
})

it('trend SVG plots left-to-right in observation order despite saved value-desc', () => {
    const inspect = jest.fn()
    const rows = [
        { period: 'A', amount: '10' },
        { period: 'B', amount: '30' },
        { period: 'C', amount: '20' }
    ]
    const card = { kind: 'trend', valueField: 'amount', labelField: 'period', sort: 'value-desc', title: 'Trajectory' }
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    act(() => root.render(createElement(Chart, { card, rows, inspect })))
    const circles = [...container.querySelectorAll('circle')]
    expect(circles.map((c) => c.getAttribute('aria-label'))).toEqual(['A: $10', 'B: $30', 'C: $20'])
    const xs = circles.map((c) => Number(c.getAttribute('cx')))
    expect(xs[0]).toBeLessThan(xs[1])
    expect(xs[1]).toBeLessThan(xs[2])
    expect(container.querySelector('.df-chart-ends').textContent).toBe('AC')
    act(() => circles[1].dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(inspect).toHaveBeenCalledWith(1)
    act(() => root.unmount())
    container.remove()
})

it('labels unobserved comparison periods separately from missing amounts and real zeros', () => {
    const rootNode = document.createElement('div'),
        root = createRoot(rootNode),
        inspect = jest.fn()
    const card = { kind: 'bar', comparison: {}, title: 'Periods', labelField: 'period', valueField: 'total_acv' }
    const rows = [
        { period: 'Prior', total_acv: null, source_rows: 0 },
        { period: 'Later', total_acv: '0', source_rows: 1 }
    ]
    act(() => root.render(createElement(Chart, { card, rows, inspect })))
    expect(rootNode.textContent).toContain('No source rows')
    expect(rootNode.querySelectorAll('button')[1].textContent).toMatch(/\$0/)
    act(() => rootNode.querySelector('button').click())
    expect(inspect).toHaveBeenCalledWith(0)
    act(() => root.render(createElement(Chart, { card, rows: [{ ...rows[0], source_rows: 1 }], inspect })))
    expect(rootNode.textContent).toContain('Missing measure values')
    act(() => root.unmount())
})

it('scatter keeps original evidence indices, skips unpaired rows and handles constant and negative axes', () => {
    const el = document.createElement('div'),
        root = createRoot(el),
        inspect = jest.fn()
    const card = { kind: 'scatter', labelField: 'effort', valueField: 'units', title: 'Effort vs units' }
    const rows = [
        { effort: 1, units: null },
        { effort: -2, units: -1 },
        { effort: -2, units: 0 }
    ]
    act(() => root.render(createElement(Chart, { card, rows, inspect })))
    const dots = [...el.querySelectorAll('circle')]
    expect(dots.length).toBe(2)
    expect(dots[0].getAttribute('cx')).toBe(dots[1].getAttribute('cx'))
    expect(Number(dots[0].getAttribute('cy'))).toBeGreaterThan(Number(dots[1].getAttribute('cy')))
    act(() => dots[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    expect(inspect).toHaveBeenCalledWith(2)
    act(() => root.unmount())
})
it('pipeline keeps stage order even with a saved value sort and median ISO periods sort chronologically', () => {
    const rows = [
        { p: '2026-05', v: '2' },
        { p: '2026-03', v: '7' }
    ]
    const card = { labelField: 'p', valueField: 'v', sort: 'value-desc' }
    expect(chartOrderedRows({ ...card, kind: 'pipeline' }, rows).map((r) => r.index)).toEqual([0, 1])
    expect(
        chartOrderedRows({ ...card, kind: 'trend', aggregateSql: 'SELECT p, MEDIAN(v) AS v FROM source GROUP BY p' }, rows).map(
            (r) => r.index
        )
    ).toEqual([1, 0])
})

it('opens the source row for a pipeline stage and labels zero and missing stages distinctly', () => {
    const el = document.createElement('div'),
        root = createRoot(el),
        inspect = jest.fn()
    const card = { kind: 'pipeline', labelField: 'stage', valueField: 'count', title: 'Pipeline' }
    act(() =>
        root.render(
            createElement(Chart, {
                card,
                rows: [
                    { stage: 'Inbound', count: 0 },
                    { stage: 'Won', count: null }
                ],
                inspect
            })
        )
    )
    const stages = el.querySelectorAll('button')
    expect(stages[0].textContent).toBe('Inbound0')
    expect(stages[1].textContent).toBe('WonNot provided')
    act(() => stages[1].click())
    expect(inspect).toHaveBeenCalledWith(1)
    act(() => root.unmount())
})

it('positions signed bars around the same zero and leaves missing values unpainted', () => {
    const el = document.createElement('div')
    const root = createRoot(el)
    const rows = [-10, 30, 0, null].map((value, i) => ({ value, name: String(i) }))
    act(() =>
        root.render(
            createElement(Chart, {
                card: { kind: 'bar', title: 'Change', valueField: 'value', labelField: 'name' },
                rows,
                inspect: jest.fn()
            })
        )
    )
    const rails = Array.from(el.querySelectorAll('.df-bar-rail'))
    expect(rails.map((rail) => rail.querySelector('b').style.left)).toEqual(Array(4).fill('25%'))
    expect(rails.map((rail) => rail.querySelector('i')?.style.width)).toEqual(['25%', '75%', '0%', undefined])
    expect(rails.slice(0, 2).map((rail) => rail.querySelector('i').style.left)).toEqual(['0%', '25%'])
    act(() => root.unmount())
})

it('orders grouped ISO months chronologically without losing evidence indices', () => {
    const rows = [{ period: '2027-01' }, { period: '2026-12' }]
    expect(
        chartOrderedRows(
            { kind: 'trend', labelField: 'period', aggregateSql: 'SELECT period, SUM(v) AS v FROM source GROUP BY period' },
            rows
        ).map((r) => r.index)
    ).toEqual([1, 0])
})

it('shows regional shares with amounts and suppresses misleading incomplete donuts', () => {
    const el = document.createElement('div'),
        root = createRoot(el),
        inspect = jest.fn()
    const card = {
        kind: 'donut',
        valueField: 'sum_committed_acv',
        labelField: 'region',
        title: 'Open Commit',
        aggregateSql: 'SELECT region, SUM(committed_acv) AS sum_committed_acv FROM source GROUP BY region'
    }
    const rows = ['AMER', 'APJ', 'EMEA'].map((region, i) => ({ region, sum_committed_acv: [50000, 20000, 30000][i] }))
    act(() => root.render(createElement(Chart, { card, rows, inspect })))
    expect(el.querySelectorAll('circle[role=button]')).toHaveLength(3)
    expect(el.querySelector('.df-chart-legend').textContent).toContain('APJ$20k20%')
    expect(el.querySelector('svg').textContent).toContain('$100k')
    act(() => el.querySelectorAll('button')[1].click())
    expect(inspect).toHaveBeenCalledWith(1)
    for (const v of [null, -100]) {
        act(() => root.render(createElement(Chart, { card, rows: [...rows, { region: 'Other', sum_committed_acv: v }], inspect })))
        expect(el.querySelector('svg')).toBeNull()
        expect(el.textContent).toContain('Inspect the evidence')
    }
    act(() => root.unmount())
})

describe('tall trendlines for Reading view', () => {
    const rows = [
        { period: 'A', amount: '10' },
        { period: 'B', amount: '30' },
        { period: 'C', amount: '-5' }
    ]
    const renderChart = (card, tallTrend) => {
        const container = document.createElement('div')
        document.body.appendChild(container)
        const root = createRoot(container)
        act(() => root.render(createElement(Chart, { card, rows, inspect: jest.fn(), tallTrend })))
        const svg = container.querySelector('.df-trend svg')
        const result = {
            viewBox: svg.getAttribute('viewBox'),
            grid: [...svg.querySelectorAll('line')].map((l) => Number(l.getAttribute('y1'))),
            points: [...svg.querySelectorAll('circle')].map((c) => Number(c.getAttribute('cy'))),
            polygons: [...svg.querySelectorAll('polygon')].map((p) => p.getAttribute('points'))
        }
        act(() => root.unmount())
        container.remove()
        return result
    }
    const card = { kind: 'trend', valueField: 'amount', labelField: 'period', title: 'Trajectory' }

    it('keeps the default trend viewBox, grid lines and point range unchanged', () => {
        for (const tall of [undefined, false]) {
            const r = renderChart(card, tall)
            expect(r.viewBox).toBe('0 0 320 155')
            expect(r.grid).toEqual([25, 77, 130])
            expect(Math.min(...r.points)).toBeCloseTo(25)
            expect(Math.max(...r.points)).toBeCloseTo(130)
        }
    })

    it('draws the tall trend with viewBox 0 0 320 240 and grid lines at 24, 120 and 216', () => {
        const r = renderChart(card, true)
        expect(r.viewBox).toBe('0 0 320 240')
        expect(r.grid).toEqual([24, 120, 216])
        expect(Math.min(...r.points)).toBeCloseTo(24)
        expect(Math.max(...r.points)).toBeCloseTo(216)
    })

    it('places the area trend base on the zero line for default and tall trends', () => {
        const baseYs = (polygons) =>
            polygons.flatMap((p) =>
                p
                    .split(' ')
                    .slice(2)
                    .map((pt) => Number(pt.split(',')[1]))
            )
        const normal = renderChart({ ...card, view: 'area' }, false)
        const tall = renderChart({ ...card, view: 'area' }, true)
        expect(normal.polygons.length).toBeGreaterThan(0)
        expect(tall.polygons.length).toBe(normal.polygons.length)
        // low is -5, high is 30: zero sits 5/35 of the span above the bottom line
        for (const y of baseYs(normal.polygons)) expect(y).toBeCloseTo(130 - (5 / 35) * 105)
        for (const y of baseYs(tall.polygons)) expect(y).toBeCloseTo(216 - (5 / 35) * 192)
    })

    it('uses the bottom grid line as the area base when all values are non-negative', () => {
        const positive = rows.map((r) => ({ ...r, amount: String(Math.abs(Number(r.amount))) }))
        const draw = (tallTrend) => {
            const container = document.createElement('div')
            document.body.appendChild(container)
            const root = createRoot(container)
            act(() => root.render(createElement(Chart, { card: { ...card, view: 'area' }, rows: positive, inspect: jest.fn(), tallTrend })))
            const ys = [...container.querySelectorAll('polygon')].flatMap((p) =>
                p
                    .getAttribute('points')
                    .split(' ')
                    .slice(2)
                    .map((pt) => Number(pt.split(',')[1]))
            )
            act(() => root.unmount())
            container.remove()
            return ys
        }
        expect(draw(false).every((y) => y === 130)).toBe(true)
        expect(draw(true).every((y) => y === 216)).toBe(true)
    })
})

it('aggregateBarRows sums duplicate X labels for additive measures, preserves order, and guards non-additive AVG', () => {
    const barCard = { kind: 'bar', labelField: 'region', valueField: 'deals', aggregateSql: 'SELECT region, SUM(deals) FROM t' }
    const dupRows = [
        { region: 'East', stage: 'Won', deals: 5 },
        { region: 'West', stage: 'Won', deals: 3 },
        { region: 'East', stage: 'Open', deals: 7 }
    ]
    const summed = aggregateBarRows(barCard, dupRows)
    expect(summed.aggregated).toBe(true)
    expect(summed.nonAdditiveNote).toBe(false)
    expect(summed.rows).toEqual([
        { region: 'East', stage: 'Won', deals: 12 },
        { region: 'West', stage: 'Won', deals: 3 }
    ])
    expect(summed.rows[0].__sourceIndex).toBe(0)

    // No duplicates -> passthrough unchanged
    const uniqueRows = [
        { region: 'East', deals: 5 },
        { region: 'West', deals: 3 }
    ]
    const passthrough = aggregateBarRows(barCard, uniqueRows)
    expect(passthrough.aggregated).toBe(false)
    expect(passthrough.rows).toBe(uniqueRows)

    // Non-additive AVG with differing values -> does not sum and sets note flag
    const avgCard = { kind: 'bar', labelField: 'region', valueField: 'avg_deal', aggregateSql: 'SELECT region, AVG(amount) FROM t' }
    const avgRows = [
        { region: 'East', stage: 'Won', avg_deal: 100 },
        { region: 'East', stage: 'Open', avg_deal: 50 }
    ]
    const guarded = aggregateBarRows(avgCard, avgRows)
    expect(guarded.aggregated).toBe(false)
    expect(guarded.nonAdditiveNote).toBe(true)
    expect(guarded.rows).toBe(avgRows)

    // Without aggregateSql, integer counts are summed
    const countCard = { kind: 'bar', labelField: 'region', valueField: 'count' }
    const countRes = aggregateBarRows(countCard, [
        { region: 'East', tier: 'A', count: 4 },
        { region: 'East', tier: 'B', count: 6 }
    ])
    expect(countRes.aggregated).toBe(true)
    expect(countRes.rows[0].count).toBe(10)
})

it('aggregateBarRows does not sum underscore-separated avg_days or conversion_rate without aggregateSql', () => {
    const avgDays = aggregateBarRows({ kind: 'bar', labelField: 'region', valueField: 'avg_days' }, [
        { region: 'East', stage: 'A', avg_days: 30 },
        { region: 'East', stage: 'B', avg_days: 60 }
    ])
    expect(avgDays.aggregated).toBe(false)
    expect(avgDays.nonAdditiveNote).toBe(true)

    const convRate = aggregateBarRows({ kind: 'bar', labelField: 'region', valueField: 'conversion_rate' }, [
        { region: 'East', stage: 'A', conversion_rate: 30 },
        { region: 'East', stage: 'B', conversion_rate: 60 }
    ])
    expect(convRate.aggregated).toBe(false)
    expect(convRate.nonAdditiveNote).toBe(true)
})

it('clicking an aggregated bar passes every contributing source row to inspection', () => {
    const card = {
        kind: 'bar',
        labelField: 'region',
        valueField: 'deals',
        aggregateSql: 'SELECT region, stage, COUNT(*) AS deals FROM t GROUP BY region, stage'
    }
    const rows = [
        { region: 'West', stage: 'Won', deals: 2 },
        { region: 'East', stage: 'Won', deals: 4 },
        { region: 'West', stage: 'Open', deals: 3 }
    ]
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const inspect = jest.fn()
    act(() => root.render(createElement(Chart, { card, rows, inspect })))
    const west = [...container.querySelectorAll('button.df-bar-row')].find((b) => b.getAttribute('aria-label').startsWith('West'))
    expect(west.getAttribute('aria-label')).toContain('5')
    act(() => west.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(inspect).toHaveBeenCalledWith({ index: 0, indexes: [0, 2], summed: true, value: 5 })
    const east = [...container.querySelectorAll('button.df-bar-row')].find((b) => b.getAttribute('aria-label').startsWith('East'))
    act(() => east.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(inspect).toHaveBeenLastCalledWith(1)
    act(() => root.unmount())
    container.remove()
})
