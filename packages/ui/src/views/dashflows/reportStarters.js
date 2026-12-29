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

const M = { width: 360, height: 448 }
const T = { width: 752, height: 420 }
export const layoutStarters = [
    {
        id: 'executive',
        name: 'Executive KPI overview',
        does: 'Three headline numbers, a trend over time and a ranking of what drives them.',
        needs: 'One dataset with at least one number column and one date column.',
        slots: [
            { kind: 'metric', label: 'Headline number 1', question: 'Show the total for the main measure.', x: 0, y: 0, ...M },
            { kind: 'metric', label: 'Headline number 2', question: 'Show the count of records.', x: 392, y: 0, ...M },
            { kind: 'metric', label: 'Headline number 3', question: 'Show the average of the main measure.', x: 784, y: 0, ...M },
            { kind: 'trend', label: 'Trend over time', question: 'Show the main measure by month.', x: 0, y: 480, ...M },
            { kind: 'bar', label: 'Top contributors', question: 'Show the main measure by category, largest first.', x: 392, y: 480, ...M }
        ]
    },
    {
        id: 'sales',
        name: 'Sales and revenue breakdown',
        does: 'Total revenue, its split by segment, a ranking by region and the rows behind them.',
        needs: 'One dataset with an amount column and at least one category column such as region or product.',
        slots: [
            { kind: 'metric', label: 'Total revenue', question: 'Show total revenue.', x: 0, y: 0, ...M },
            { kind: 'donut', label: 'Share by segment', question: 'Show revenue split by segment.', x: 392, y: 0, ...M },
            { kind: 'bar', label: 'Revenue by region', question: 'Show revenue by region, largest first.', x: 784, y: 0, ...M },
            {
                kind: 'table',
                label: 'Largest deals',
                question: 'List the 20 largest records with name, date and amount.',
                x: 0,
                y: 480,
                ...T
            }
        ]
    },
    {
        id: 'operations',
        name: 'Operations table and trends',
        does: 'Two trends, one open-items count and a working list you can sort.',
        needs: 'One dataset with a date column and a status or owner column.',
        slots: [
            { kind: 'trend', label: 'Volume over time', question: 'Show the number of records by week.', x: 0, y: 0, ...M },
            { kind: 'trend', label: 'Second trend', question: 'Show the main measure by week.', x: 392, y: 0, ...M },
            { kind: 'metric', label: 'Open items', question: 'Show the count of open records.', x: 784, y: 0, ...M },
            { kind: 'table', label: 'Working list', question: 'List open records with owner, status and date.', x: 0, y: 480, ...T }
        ]
    }
]
export const starterSlots = (starter, page, uuid = () => crypto.randomUUID()) =>
    starter.slots.map((s) => ({ ...s, id: uuid(), page, starter: starter.id }))

const FILE_SPECS = {
    executive: [
        ['SUM', null],
        ['COUNT', null],
        ['MEDIAN', null],
        ['SUM', 'date'],
        ['SUM', 'text']
    ],
    sales: [['SUM', null], ['SUM', 'text'], ['SUM', 'text2'], null],
    operations: [['COUNT', 'date'], ['SUM', 'date'], ['COUNT', null], null]
}

// File dashboards use their existing editable chart specs and two-column grid.
export function layoutSpecs(starter, columns) {
    const numeric = columns.find((c) => c.type === 'numeric')
    const text = columns.filter((c) => c.type === 'text')
    const date = columns.find((c) => c.type === 'date')
    const groups = { date, text: text[0], text2: text[1] || text[0] }
    const seen = new Set()
    const specs = []
    for (const [i, entry] of (FILE_SPECS[starter?.id] || []).entries()) {
        if (!entry) continue
        const [op, type] = entry
        if (type && !groups[type]) continue
        const measure = op === 'COUNT' || !numeric ? '*' : numeric.name
        const operation = measure === '*' ? 'COUNT' : op
        const kind = starter.slots[i].kind
        const spec = {
            operation,
            measure,
            group: type ? groups[type].name : null,
            chart: kind === 'donut' && !['SUM', 'COUNT'].includes(operation) ? 'bar' : kind
        }
        const key = JSON.stringify(spec)
        if (!seen.has(key)) {
            seen.add(key)
            specs.push(spec)
        }
        if (specs.length === 10) break
    }
    return specs
}
