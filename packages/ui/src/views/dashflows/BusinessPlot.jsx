import { useRef, useEffect, useState } from 'react'
import PropTypes from 'prop-types'
import * as charts from 'echarts/core'
import { BarChart, LineChart, ScatterChart, HeatmapChart, TreemapChart, SankeyChart, MapChart } from 'echarts/charts'
import { CalendarComponent, GridComponent, TooltipComponent, VisualMapComponent } from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'
import { correlation, numeric, display } from './business'
charts.use([
    SVGRenderer,
    BarChart,
    LineChart,
    ScatterChart,
    HeatmapChart,
    TreemapChart,
    SankeyChart,
    MapChart,
    CalendarComponent,
    GridComponent,
    TooltipComponent,
    VisualMapComponent
])
const blocked = (text) => {
    throw new Error(text)
}
const unique = (a) => [...new Set(a)]
const range = (min, max) => ({ show: false, min, max: max === min ? min + 1 : max, inRange: { color: ['#c9eafa', '#176a98', '#8350d8'] } })
export async function plotOptions(card, data, color) {
    const { view } = card
    if (data.length > 500) blocked('Narrow this chart to 500 values or fewer.')
    const vals = data.map((p) => p.value).filter(numeric),
        min = Math.min(...vals),
        max = Math.max(...vals)
    const categories = unique(data.map((p) => p.name)),
        groups = unique(data.map((p) => p.group))
    const axis = {
        axisLabel: { color, fontSize: 10, hideOverlap: true },
        axisLine: { lineStyle: { color } },
        splitLine: { lineStyle: { opacity: 0.13 } }
    }
    const cat = (labels) => ({ ...axis, type: 'category', data: labels })
    const numberAxis = (field) => ({
        ...axis,
        type: 'value',
        axisLabel: { ...axis.axisLabel, formatter: (value) => display(value, field, card) }
    })
    const num = numberAxis(card.valueField)
    const axes = { grid: { left: 8, right: 12, top: 15, bottom: 8, containLabel: true }, xAxis: cat(data.map((p) => p.name)), yAxis: num }
    if (['sankey', 'treemap'].includes(view) && max === 0) blocked('A positive amount is needed for this view.')
    if (['sankey', 'treemap', 'pareto'].includes(view) && min < 0) blocked('Choose a non-negative measure.')
    if (view === 'treemap')
        return {
            series: [
                {
                    type: 'treemap',
                    roam: false,
                    nodeClick: false,
                    breadcrumb: { show: false },
                    width: '98%',
                    height: '95%',
                    data,
                    levels: [{ itemStyle: { gapWidth: 2 } }]
                }
            ]
        }
    if (view === 'pareto') {
        const sorted = [...data].sort((a, b) => b.value - a.value)
        const total = vals.reduce((a, b) => a + b, 0)
        if (!total) blocked('Cumulative share requires a positive total.')
        let cumulative = 0
        return {
            ...axes,
            xAxis: cat(sorted.map((p) => p.name)),
            yAxis: [num, { ...num, max: 100, min: 0, axisLabel: { color, formatter: '{value}%' } }],
            series: [
                { type: 'bar', data: sorted },
                {
                    type: 'line',
                    name: 'Cumulative %',
                    yAxisIndex: 1,
                    data: sorted.map((p) => ({ ...p, value: +(((cumulative += p.value) / total) * 100).toFixed(1) }))
                }
            ]
        }
    }
    if (view === 'waterfall') {
        let sum = 0
        const bases = data.map(({ value }) => Math.min(sum, (sum += value)))
        return {
            ...axes,
            series: [
                { type: 'bar', stack: 'total', stackStrategy: 'all', silent: true, itemStyle: { opacity: 0 }, data: bases },
                {
                    type: 'bar',
                    stack: 'total',
                    stackStrategy: 'all',
                    data: data.map((p) => ({
                        ...p,
                        value: Math.abs(p.value),
                        name: p.name + ' · ' + display(p.value, card.valueField, card),
                        itemStyle: { color: p.value < 0 ? '#ed846f' : '#22ae96' }
                    }))
                }
            ]
        }
    }
    if (view === 'calendar') {
        const dates = data.map((p) => String(p.raw).slice(0, 10))
        if (
            dates.some(
                (d) => !/^\d{4}-\d\d-\d\d$/.test(d) || !Number.isFinite(Date.parse(d)) || new Date(d).toISOString().slice(0, 10) !== d
            ) ||
            unique(dates).length !== dates.length
        )
            blocked('Choose one value per ISO calendar day.')
        const sorted = [...dates].sort()
        if (Date.parse(sorted.at(-1)) - Date.parse(sorted[0]) > 366 * 86400000) blocked('Choose a range of a year or less.')
        return {
            calendar: {
                range: [sorted[0], sorted.at(-1)],
                left: 32,
                right: 12,
                top: 35,
                bottom: 12,
                yearLabel: { show: false },
                dayLabel: { color },
                monthLabel: { color }
            },
            visualMap: range(min, max),
            series: [{ type: 'heatmap', coordinateSystem: 'calendar', data: data.map((p, i) => ({ ...p, value: [dates[i], p.value] })) }]
        }
    }
    if (view === 'map') {
        const [{ default: world }, { feature }] = await Promise.all([import('world-atlas/countries-110m.json'), import('topojson-client')])
        const geo = feature(world, world.objects.countries)
        const names = new Set(geo.features.map((f) => f.properties.name))
        const missing = categories.filter((c) => !names.has(c))
        if (missing.length || categories.length !== data.length)
            blocked('Use one value per atlas country. Check ' + (missing.slice(0, 3).join(', ') || 'duplicate countries') + '.')
        charts.registerMap('world', geo)
        return {
            visualMap: range(min, max),
            series: [
                {
                    type: 'map',
                    map: 'world',
                    roam: true,
                    data,
                    showLegendSymbol: false,
                    itemStyle: { areaColor: '#94a3b844', borderWidth: 0.3 }
                }
            ]
        }
    }
    if (view === 'sankey') {
        const nodes = [...categories.map((n) => 'From ' + n), ...groups.map((n) => 'To ' + n)]
        return {
            series: [
                {
                    type: 'sankey',
                    left: 6,
                    right: 96,
                    label: { color, width: 90, overflow: 'truncate' },
                    data: nodes.map((name) => ({ name })),
                    links: data.map((p) => ({ ...p, source: 'From ' + p.name, target: 'To ' + p.group })),
                    lineStyle: { color: 'gradient', opacity: 0.48 }
                }
            ]
        }
    }
    if (view === 'heatmap' || view === 'cohort')
        return {
            ...axes,
            xAxis: cat(categories),
            yAxis: cat(groups),
            visualMap: range(min, max),
            series: [
                {
                    type: 'heatmap',
                    data: data.map((p) => ({ ...p, value: [categories.indexOf(p.name), groups.indexOf(p.group), p.value] }))
                }
            ]
        }
    if (view === 'small') {
        if (groups.length > 6) blocked('Choose up to six series for small multiples.')
        const grids = groups.map((g, i) => ({
            left: 85,
            right: 10,
            top: (i * 100) / groups.length + 3 + '%',
            height: 88 / groups.length + '%'
        }))
        return {
            grid: grids,
            xAxis: groups.map((g, i) => ({ ...cat(categories), gridIndex: i, show: false })),
            yAxis: groups.map((g, i) => ({
                ...num,
                gridIndex: i,
                min: Math.min(min, 0),
                max: Math.max(0, max),
                axisLabel: { ...axis.axisLabel, formatter: (v) => (v === Math.max(0, max) ? g : '') }
            })),
            series: groups.map((g, i) => ({
                type: 'bar',
                name: g,
                xAxisIndex: i,
                yAxisIndex: i,
                data: categories.map((c) => data.find((p) => p.group === g && p.name === c) ?? null)
            }))
        }
    }
    if (view === 'distribution') {
        const n = max === min ? 1 : Math.min(14, Math.ceil(Math.sqrt(vals.length))),
            step = (max - min) / n || 1
        const bins = Array(n).fill(0)
        vals.forEach((v) => bins[Math.min(n - 1, Math.floor((v - min) / step))]++)
        return {
            ...axes,
            xAxis: cat(bins.map((_, i) => (min + i * step).toPrecision(4) + ' – ' + (min + (i + 1) * step).toPrecision(4))),
            series: [{ type: 'bar', name: 'Observations', barGap: 0, data: bins }]
        }
    }
    if (view === 'sparkline') return { ...axes, series: [{ type: 'line', data, areaStyle: { opacity: 0.12 } }] }
    if (data.some((p) => !numeric(p.raw))) blocked('Choose two numeric axes.')
    return {
        ...axes,
        xAxis: numberAxis(card.labelField),
        series: [
            {
                type: 'scatter',
                data: data.map((p) => ({
                    ...p,
                    value: [Number(p.raw), p.value],
                    symbolSize:
                        view === 'bubble' ? 6 + 30 * Math.sqrt(Math.abs(p.value) / (Math.max(Math.abs(min), Math.abs(max)) || 1)) : 9
                }))
            }
        ]
    }
}
export default function BusinessPlot({ card, data, inspect }) {
    const el = useRef(null)
    const [error, setError] = useState('')
    useEffect(() => {
        let active = true,
            chart,
            observer
        setError('')
        plotOptions(card, data, getComputedStyle(el.current).color)
            .then((options) => {
                if (!active) return
                chart = charts.init(el.current, null, { renderer: 'svg' })
                chart.setOption({
                    animation: false,
                    color: ['#27bba0', '#a28aff', '#438ee6', '#f0ac45'],
                    tooltip: {
                        renderMode: 'richText',
                        confine: true,
                        formatter: (event) => {
                            const item = event.data
                            const point = Number.isInteger(item?.index) ? data.find((p) => p.index === item.index) : null
                            const safe = (text) => String(text).replace(/[{}]/g, '').slice(0, 160)
                            if (!point) return [safe(event.name || ''), numeric(event.value) ? event.value : ''].join(' ')
                            return [
                                safe(point.name),
                                point.group && safe(point.group),
                                safe(display(point.value, card.valueField, card, true)),
                                event.seriesName === 'Cumulative %' ? event.value + '% cumulative' : ''
                            ]
                                .filter(Boolean)
                                .join(' · ')
                        }
                    },
                    ...options
                })
                chart.on('click', (e) => {
                    if (Number.isInteger(e.data?.index)) inspect(e.data.index)
                })
                if (typeof ResizeObserver !== 'undefined') {
                    observer = new ResizeObserver(() => chart.resize())
                    observer.observe(el.current)
                }
            })
            .catch((e) => {
                if (active) setError(e.message)
            })
        return () => {
            active = false
            observer?.disconnect()
            chart?.dispose()
        }
    }, [card, data, inspect])
    return (
        <>
            {viewDetails(card, data)}
            {error && <p role='alert'>{error}</p>}
            <div
                ref={el}
                role='img'
                aria-label={card.title}
                style={{ height: error ? 0 : 'var(--df-plot-height, 210px)', width: '100%' }}
            />
        </>
    )
}
function viewDetails(card, data) {
    if (card.view === 'correlation')
        return (
            <small>
                Pearson r · {correlation(data.filter((p) => numeric(p.raw)))} · {data.length} pairs
            </small>
        )
    if (card.view === 'bubble') return <small>Size by absolute Y</small>
    return null
}
BusinessPlot.propTypes = { card: PropTypes.object.isRequired, data: PropTypes.array.isRequired, inspect: PropTypes.func.isRequired }
