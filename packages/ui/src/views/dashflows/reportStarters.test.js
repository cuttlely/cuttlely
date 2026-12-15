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
