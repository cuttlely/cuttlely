import { useState } from 'react'
import { Alert, MenuItem, Stack, TextField, Typography } from '@mui/material'
import { IconBolt, IconCoin, IconMessages, IconStack2 } from '@tabler/icons-react'
import PropTypes from 'prop-types'
import { Comparison, CsvButton, PricingSource } from './reporting'
import { costLabel } from '@/views/usage/query'
import { DetailTable, Empty, MetricCards, money, number, Pair, Panel, Rankings, Trend, words } from './visuals'

const TOKENS = [
    { key: 'inputTokens', label: 'Input' },
    { key: 'outputTokens', label: 'Output', color: 'info' }
]
const HOUR = 3_600_000
const columns = ['Input tokens', 'Output tokens', 'Est. cost (USD)'].map((name) => ({ name, align: 'right' }))
const usageCells = (row) => [number(row.inputTokens), number(row.outputTokens), costLabel(row)]
const totalTokens = (row) => row.inputTokens + row.outputTokens

function hourlyRows({ range, items, hours, key, fields }) {
    const end = Math.min(Date.parse(range.endDate) + 24 * HOUR - HOUR, Math.floor(Date.now() / HOUR) * HOUR)
    const start = Math.max(Date.parse(range.startDate), end - (hours - 1) * HOUR)
    const byHour = new Map(items.map((row) => [row.at, row]))
    return Array.from({ length: Math.max(0, Math.floor((end - start) / HOUR) + 1) }, (_, index) => {
        const at = new Date(start + index * HOUR).toISOString()
        return { at, ...(byHour.get(at) ?? (key ? { [key]: 0 } : fields)) }
    })
}

export default function Overview({ data, filteredModel }) {
    const [granularity, setGranularity] = useState('day')
    const { usage, flows, questionTrend, recordedQuestions, nativeRetainedQuestions, nativeHourlyTokens, flowConversations } = data
    const names = new Map(flows.map((flow) => [flow.id, flow.name]))
    const byFlow = new Map(usage.flows.map((row) => [row.flowId, row]))
    const flowQuestions = new Map(data.flowQuestions.map(({ flowId, count }) => [flowId, count]))
    const activeFlowIds = new Set([...byFlow.keys(), ...flowQuestions.keys()])
    const servingRows = [...activeFlowIds]
        .map((id) => {
            const row = byFlow.get(id)
            return {
                id,
                cells: [names.get(id) ?? id, number(flowQuestions.get(id) ?? 0), ...(row ? usageCells(row) : ['—', '—', '—'])],
                sort: flowQuestions.get(id) ?? 0,
                tokens: row ? totalTokens(row) : 0
            }
        })
        .sort((a, b) => b.sort - a.sort || b.tokens - a.tokens)
    const dailyCounts = new Map()
    for (const { at, count } of questionTrend) {
        const day = at.slice(0, 10)
        dailyCounts.set(day, (dailyCounts.get(day) ?? 0) + count)
    }
    const daily = usage.days.map((row) => ({
        at: row.day,
        ...row,
        count: dailyCounts.get(row.day) ?? 0,
        estimatedCostUsd: row.inputTokens + row.outputTokens ? row.estimatedCostUsd : 0
    }))
    const recent = hourlyRows({ range: usage, items: questionTrend, hours: Number(granularity), key: 'count' })
    const nativeHours = hourlyRows({
        range: usage,
        items: nativeHourlyTokens,
        hours: 72,
        fields: { inputTokens: null, outputTokens: null }
    })
    const peak = daily.reduce((max, { count }) => Math.max(max, count), 0)
    const cost = usage.totals.estimatedCostUsd
    const { previousUsage, pricing } = data
    const exportRows = [
        ...daily.map((row) => ['day', row.day, row, row.count]),
        ...[...activeFlowIds].map((id) => ['flow', names.get(id) ?? id, byFlow.get(id), flowQuestions.get(id) ?? 0]),
        ...usage.models.map((row) => ['model', row.model, row, null])
    ].map(([group, label, row, questions]) => [
        group,
        label,
        usage.startDate,
        usage.endDate,
        row?.inputTokens,
        row?.outputTokens,
        row?.price === 'no price' ? null : row?.estimatedCostUsd,
        row?.price,
        questions,
        pricing.url,
        pricing.status,
        pricing.fetchedAt
    ])

    return (
        <Stack spacing={2}>
            <MetricCards
                items={[
                    {
                        label: 'Metered tokens',
                        value: number(totalTokens(usage.totals)),
                        detail: number(usage.totals.inputTokens) + ' input · ' + number(usage.totals.outputTokens) + ' output',
                        icon: IconStack2
                    },
                    {
                        label: 'Estimated model cost',
                        value: money(cost),
                        detail: usage.totals.price === 'partial' ? 'USD · partial pricing coverage' : 'USD · current model rates',
                        icon: IconCoin,
                        color: 'success'
                    },
                    {
                        label: 'Recorded questions',
                        value: number(recordedQuestions),
                        detail: number(peak) + ' on the busiest UTC day',
                        icon: IconMessages,
                        color: 'info'
                    },
                    {
                        label: 'Active flows',
                        value: number(activeFlowIds.size),
                        detail: number(flowConversations) + ' retained chat and agentflow conversations',
                        icon: IconBolt,
                        color: 'warning'
                    }
                ]}
            />
            {filteredModel && (
                <Alert severity='info'>
                    The model filter applies to metered tokens and estimated costs. Question and execution counts describe the selected
                    flows.
                </Alert>
            )}
            {usage.totals.unpricedModels?.length > 0 && (
                <Alert severity='warning'>The catalog has no price for {usage.totals.unpricedModels.join(', ')}.</Alert>
            )}
            <Pair>
                <Panel
                    title='Token usage'
                    detail='Metered input and output tokens per UTC day'
                    actions={
                        <CsvButton
                            name='sqwd-usage.csv'
                            columns={[
                                'Grouping',
                                'Label',
                                'Start date (UTC)',
                                'End date (UTC)',
                                'Input tokens',
                                'Output tokens',
                                'Estimated USD',
                                'Price coverage',
                                'Recorded questions',
                                'Catalog URL',
                                'Catalog status',
                                'Catalog fetch time (UTC)'
                            ]}
                            rows={exportRows}
                        />
                    }
                >
                    {totalTokens(usage.totals) > 0 ? (
                        <Trend title='Daily input and output tokens' data={daily} series={TOKENS} />
                    ) : (
                        <Empty>No metered tokens in this period.</Empty>
                    )}
                </Panel>
                <Panel title='Estimated cost trend' detail='Model charges calculated in USD at current rates'>
                    {cost != null && totalTokens(usage.totals) > 0 ? (
                        <Trend
                            title='Daily estimated model cost in USD'
                            data={daily}
                            series={[{ key: 'estimatedCostUsd', label: 'Estimated cost', color: 'success' }]}
                            format={money}
                            axisFormat={money}
                            line
                        />
                    ) : (
                        <Empty>No priced tokens in this period.</Empty>
                    )}
                </Panel>
            </Pair>
            <Pair>
                <Panel
                    title='Question volume'
                    detail={
                        'Stored flow messages and retained agent-team runs · ' + number(nativeRetainedQuestions) + ' agent-team questions'
                    }
                    actions={
                        <TextField
                            select
                            label='Interval'
                            size='small'
                            value={granularity}
                            onChange={(event) => setGranularity(event.target.value)}
                            sx={{ minWidth: 135 }}
                        >
                            <MenuItem value='day'>Daily</MenuItem>
                            <MenuItem value='24'>Hourly · 24h</MenuItem>
                            <MenuItem value='72'>Hourly · 72h</MenuItem>
                        </TextField>
                    }
                >
                    {recordedQuestions ? (
                        <Trend
                            title='Recorded questions over time'
                            data={granularity === 'day' ? daily : recent}
                            series={[{ key: 'count', label: 'Questions', color: 'info' }]}
                            hourly={granularity !== 'day'}
                        />
                    ) : (
                        <Empty>No questions recorded in this period.</Empty>
                    )}
                </Panel>
                <Panel title='Question channels'>
                    <Rankings rows={data.questionSources.map((row) => ({ ...row, label: words(row.label) }))} />
                </Panel>
            </Pair>
            <Pair>
                <Panel title='Question themes' detail='Keyword-based grouping of retained questions'>
                    <Rankings rows={data.questionThemes} />
                </Panel>
                <Panel title='Question intent' detail='Keyword-based grouping of requested actions'>
                    <Rankings rows={data.questionIntents} />
                </Panel>
            </Pair>
            {nativeHours.some(({ inputTokens, outputTokens }) => inputTokens != null || outputTokens != null) && (
                <Panel
                    title='Hourly agent-team tokens'
                    detail='Retained metered runs by start time · final 72 hours of the selected period'
                >
                    <Trend title='Hourly agent-team input and output tokens' data={nativeHours} series={TOKENS} hourly />
                </Panel>
            )}
            <Panel title='Serving by flow' detail='Retained questions, metered tokens and estimated model cost'>
                <DetailTable
                    label='Serving by flow'
                    columns={[{ name: 'Flow' }, { name: 'Questions', align: 'right' }, ...columns]}
                    rows={servingRows}
                />
            </Panel>
            <Pair>
                <Panel title='Model usage'>
                    <DetailTable
                        label='Model usage'
                        columns={[{ name: 'Model' }, ...columns]}
                        rows={[...usage.models]
                            .sort((a, b) => totalTokens(b) - totalTokens(a))
                            .map((row) => ({ id: row.model, cells: [row.model, ...usageCells(row)] }))}
                    />
                </Panel>
                <Panel title='Agentflow execution states' detail='Executions created in the selected period'>
                    <Rankings rows={data.agentflowExecutions.map((row) => ({ ...row, label: words(row.label) }))} />
                </Panel>
            </Pair>
            {previousUsage && (
                <Comparison
                    title='Usage period comparison'
                    detail={
                        'Previous period ' +
                        previousUsage.startDate +
                        ' to ' +
                        previousUsage.endDate +
                        ' UTC. Both periods use the same catalog rates.'
                    }
                    items={[
                        {
                            name: 'Input tokens',
                            current: usage.totals.inputTokens,
                            previous: previousUsage.totals.inputTokens,
                            format: number
                        },
                        {
                            name: 'Output tokens',
                            current: usage.totals.outputTokens,
                            previous: previousUsage.totals.outputTokens,
                            format: number
                        },
                        {
                            name: 'Estimated model cost (USD)',
                            current: cost,
                            previous: previousUsage.totals.estimatedCostUsd,
                            format: money,
                            comparable: usage.totals.price === 'known' && previousUsage.totals.price === 'known'
                        }
                    ]}
                />
            )}
            <PricingSource source={pricing} />
            <Typography variant='caption' color='text.secondary'>
                Cost figures cover model usage. Hosting, database, storage, network and vendor invoice charges are outside these estimates.
            </Typography>
        </Stack>
    )
}
Overview.propTypes = { data: PropTypes.object.isRequired, filteredModel: PropTypes.bool }
