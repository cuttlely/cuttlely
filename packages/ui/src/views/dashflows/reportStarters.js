import { dashSourceName } from './supreme'

export const reportStarters = [
    {
        id: 'risk',
        name: 'Renewal risk',
        question:
            'Show the 20 highest-risk open renewals in each of the next 7, 30 and 90 days, with account, renewal date, value, score and risk drivers.'
    },
    {
        id: 'churn',
        name: 'Past churn',
        question:
            'For the last complete calendar quarter, show realized churn, baseline and retention by contract renewal date. Separately list the 15 largest losses by actual close date, including contractions.'
    },
    {
        id: 'actions',
        name: 'Action items',
        question:
            'Show deals closing soon, stale deals and recorded risks across all regions. List next actions, affected records and ACV by signal. Exclude IBM-created opportunities.'
    }
]

// A shortcut chooses a layout only. The server verifies every binding and returns the actual preview.
export function reportTemplate(starter, sources, now = new Date()) {
    const cards = []
    const add = (slug, title, scope, params, chart) => {
        const matches = sources.filter((s) => s.name === dashSourceName(slug))
        const source = matches.find((s) => s.specialist?.startsWith('sql_assets')) || (matches.length === 1 && matches[0])
        if (!source) return
        const i = cards.length
        cards.push({ id: 'report-' + i, title, scope, params, source: source.key, hash: source.hash, x: 0, y: i * 365, ...chart })
    }
    const table = (columns) => ({ kind: 'table', size: 'full', columns: columns.split(' ') })
    const metric = (valueField) => ({ kind: 'metric', valueField })
    if (starter.id === 'risk') {
        for (const days of [7, 30, 90]) {
            const path = 'risk_quarter_payload.'
            add(
                'renewals_at_risk_quarter',
                'Next ' + days + ' days · renewal risk',
                'Top 20 open, non-omitted renewals by risk score from today UTC. Windows overlap. Scores show priority, not probability.',
                { period: 'next_days', window_days: days, top_n: 20, quarter_offset: 0 },
                {
                    ...table('account_name renewal_date renewal_acv risk_radar heuristic_risk_score risk_drivers'),
                    rowsPath: path + 'inline_rows',
                    selectionCountPath: path + 'returned_rows',
                    selectionTotalPath: path + 'total_eligible_renewal_opportunities'
                }
            )
        }
    } else if (starter.id === 'churn') {
        const year = now.getUTCFullYear()
        const month = Math.floor(now.getUTCMonth() / 3) * 3
        const iso = (m, day = 1) => new Date(Date.UTC(year, m, day)).toISOString().slice(0, 10)
        const dates = { start_date: iso(month - 3), end_date: iso(month) }
        const period = dates.start_date + ' through ' + iso(month, 0)
        const scope = period + ' · contract renewal date · closed deals excluding Admin'
        for (const [title, field] of [
            ['Renewal baseline', 'closed_baseline'],
            ['Realized churn', 'closed_churn'],
            ['Retention %', 'retention_pct']
        ])
            add('realized_retention', title, scope, dates, metric(field))
        const path = 'realized_churn_date_range_ranking_payload.'
        add(
            'realized_churn_date_range_ranking',
            'Largest loss events',
            period +
                ' · actual close date · up to 15 losses including contractions. This selection uses a different date basis from the renewal totals.',
            { ...dates, top_n: 15 },
            {
                ...table('display_rank account_name actual_close_date realized_churn_acv stage_name opportunity_name'),
                rowsPath: path + 'events',
                selectionCountPath: path + 'returned_event_count',
                selectionTotalPath: path + 'matching_event_count'
            }
        )
        add(
            'realized_retention',
            'Renewal totals and coverage',
            scope,
            dates,
            table('closed_opportunities closed_baseline closed_churn retention_pct source_as_of')
        )
    } else if (starter.id === 'actions') {
        const scope = 'All regions and managers · IBM-created opportunities excluded'
        const params = { region: 'ALL', manager: 'ALL', include_ibm: false }
        for (const [title, field] of [
            ['Closing soon', 'deal_count'],
            ['Deals with recorded risk', 'recorded_risk_deals'],
            ['Stale deals', 'stale_deals']
        ])
            add('gtm_dash_snapshot', title, scope, params, metric(field))
        const actionScope = scope + ' · signals overlap, so review amounts separately'
        add('gtm_dash_actions', 'What needs attention', actionScope, params, table('action records unit affected_acv signal source_as_of'))
        add('gtm_dash_actions', 'ACV by action', actionScope, params, {
            kind: 'bar',
            size: 'full',
            labelField: 'action',
            valueField: 'affected_acv',
            sort: 'value-desc'
        })
    }
    return cards.length === (starter.id === 'risk' ? 3 : 5) ? { mode: 'template', title: starter.name, cards } : null
}

export function previewHelp(error) {
    const status = error.response?.status
    if (status === 429) {
        const limit = /The limit is (\d+) a minute\./i.exec(error.response?.data?.message)?.[1]
        const reason = limit ? 'This harness allows ' + limit + ' runs a minute.' : 'The preview limit was reached.'
        return reason + ' Wait a minute, then choose Retry preview. Your request is still here.'
    }
    if (error.code === 'ECONNABORTED' || status === 504)
        return 'The preview took too long. Your request is still here. Try one measure or a shorter date range, then preview again.'
    if (status === 401) return 'Your session expired. Copy your request before signing in again.'
    if (status === 403) return 'You need access to this source. Choose another harness or ask your workspace owner for access.'
    if (status === 409) return 'A source changed. Preview again to check the latest version before saving.'
    if (status === 422)
        return 'Grasp couldn’t verify the requested data. Try one measure and a shorter date range, or choose another source. The result is still unknown.'
    if (status === 400)
        return 'Check the dates and measure in your request. If you chose a report, try editing its question or using a different harness.'
    if (!status || status >= 500)
        return 'The preview service is temporarily unavailable. Your request is still here. Check your connection and retry.'
    return 'Preview failed. Try a different harness or use your own data.'
}

// Only an unchanged, deliberately selected starter may bind the prepared
// layout. An edited question always goes through normal intent discovery.
export async function canvasProposal(client, body, starter, options, progress) {
    if (starter && body.discover && body.question === starter.question) {
        progress('Looking for a saved report')
        try {
            const { data } = await client.get('/dashflows/sources/' + encodeURIComponent(body.harness), options)
            const layout = reportTemplate(starter, data.sources || [])
            if (layout && !options.signal.aborted) {
                progress('Checking ' + layout.cards.length + ' report cards')
                return await client.post('/dashflows/proposal', { harness: body.harness, question: body.question, ...layout }, options)
            }
        } catch (e) {
            if (e.response?.status !== 422 || options.signal.aborted) throw e
        }
        progress('Looking for other approved sources')
    }
    if (!options.signal.aborted) return client.post('/dashflows/proposal', body, options)
}
