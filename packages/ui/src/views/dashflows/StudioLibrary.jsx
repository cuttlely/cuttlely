import { useState } from 'react'
import PropTypes from 'prop-types'
import { IconLayoutSidebarLeftCollapse, IconLayoutSidebarLeftExpand, IconSearch, IconStar, IconStarFilled } from '@tabler/icons-react'
import { chartLabels } from './GuidedCard'
import { views } from './business'
import QueryPalette from './QueryPalette'
const groups = {
    Charts: [
        ...Object.entries(chartLabels).map(([kind, label]) => ({ kind, label })),
        { view: 'area', kind: 'trend', label: 'Area chart' }
    ],
    Insights: Object.entries(views).map(([view, [kind, label, hint]]) => ({ view, kind, label, hint })),
    Layout: ['heading', 'text', 'section', 'divider', 'image'].map((block) => ({ block, label: block[0].toUpperCase() + block.slice(1) }))
}
const key = (item) => item.view || item.block || item.kind
const all = Object.values(groups).flat()
export const componentFor = (id) => all.find((item) => key(item) === id)
const aliases = {
    donut: 'pie pie chart doughnut share proportion ring',
    metric: 'kpi value number total indicator',
    trend: 'line graph line chart trend time',
    bar: 'column graph ranking',
    pipeline: 'funnel stages',
    table: 'list data grid records',
    goal: 'progress target',
    map: 'geography country',
    area: 'filled line',
    watchlist: 'risk list',
    actions: 'to do tasks'
}
function thumbnail(kind, view) {
    const shapes = {
        area: (
            <>
                <path d='M3 27L15 13L25 20L46 5V29H3Z' opacity='.35' />
                <path d='M3 27L15 13L25 20L46 5' stroke='currentColor' strokeWidth='3' fill='none' />
            </>
        ),
        goal: (
            <>
                <path d='M6 26A19 19 0 0 1 44 26' stroke='currentColor' strokeWidth='6' fill='none' opacity='.45' />
                <path d='M6 26A19 19 0 0 1 34 9' stroke='currentColor' strokeWidth='6' fill='none' />
                <path d='M21 25L35 13L26 28Z' />
            </>
        ),
        bullet: (
            <>
                <rect x='3' y='6' width='44' height='20' rx='3' opacity='.25' />
                <rect x='3' y='12' width='29' height='8' rx='2' />
                <rect x='36' y='3' width='3' height='26' />
            </>
        ),
        variance: <path d='M2 16H22M12 6V26M29 16H48' fill='none' stroke='currentColor' strokeWidth='4' />,
        threshold: (
            <>
                <path d='M3 12H47' stroke='currentColor' strokeWidth='2' strokeDasharray='4 3' />
                <path d='M4 26L16 18L26 22L39 6' stroke='currentColor' strokeWidth='3' fill='none' />
                <circle cx='39' cy='6' r='4' />
            </>
        ),
        countdown: (
            <>
                <circle cx='25' cy='16' r='13' fill='none' stroke='currentColor' strokeWidth='3' />
                <path d='M25 7V16L32 21' stroke='currentColor' strokeWidth='3' fill='none' />
            </>
        ),
        scenario: (
            <>
                <path d='M3 28L17 15L28 15L44 4' fill='none' stroke='currentColor' strokeWidth='3' />
                <path d='M28 15L44 27' stroke='currentColor' strokeWidth='3' strokeDasharray='4 2' />
            </>
        ),
        donut: (
            <>
                <circle cx='25' cy='16' r='11' stroke='#8082f6' strokeWidth='7' fill='none' />
                <circle cx='25' cy='16' r='11' stroke='currentColor' strokeWidth='7' fill='none' strokeDasharray='24 80' />
            </>
        ),
        metric: (
            <text x='3' y='23' fontWeight='bold' fontSize='19'>
                42%
            </text>
        ),
        scatter: [6, 21, 10, 15, 4, 16, 9].map((v, i) => <circle key={i} cx={6 + i * 6} cy={v + 4} r='3' opacity={i % 2 ? 0.6 : 1} />),
        trend: <path d='M3 26L15 13L25 20L44 4' stroke='currentColor' strokeWidth='4' fill='none' />,
        pipeline: [42, 30, 18, 8].map((v, i) => (
            <rect key={v} x={25 - v / 2} y={2 + i * 8} width={v} height='5' rx='2' opacity={1 - i * 0.14} />
        )),
        table: <path d='M4 4H46V28H4ZM4 12H46M4 20H46M20 4V28' fill='none' stroke='currentColor' strokeWidth='2' />,
        divider: <path d='M4 15H46' stroke='currentColor' strokeWidth='2' />,
        image: <path d='M4 28L18 8L28 21L36 13L46 28Z' />
    }
    return (
        <svg viewBox='0 0 50 32' fill='currentColor' aria-hidden='true'>
            {shapes[view] ||
                shapes[kind] ||
                (['heading', 'text', 'section'].includes(kind) ? (
                    <text x='4' y='25' fontSize='24'>
                        Aa
                    </text>
                ) : kind === 'pivot' ? (
                    shapes.table
                ) : (
                    [10, 23, 15, 28].map((n, i) => (
                        <g key={n}>
                            <rect x={5 + i * 11} y={30 - n} width='8' height={n} rx='2' opacity={0.6 + i * 0.13} />
                            {kind === 'stacked' && <rect x={5 + i * 11} y={30 - n} width='8' height={n / 2} fill='#8f99ff' />}
                        </g>
                    ))
                ))}
        </svg>
    )
}
export default function StudioLibrary({ onAdd, storageKey, disabled, queryPalette, rail, needsData, onChooseData, onStartFile }) {
    const [query, search] = useState('')
    const [stars, setStars] = useState(() => {
        try {
            const ids = JSON.parse(localStorage.getItem(storageKey))
            return Array.isArray(ids) ? ids : []
        } catch {
            return []
        }
    })
    const matches = (i) => [i.label, key(i), aliases[key(i)]].join(' ').toLowerCase().includes(query.trim().toLowerCase())
    function star(id) {
        const next = stars.includes(id) ? stars.filter((v) => v !== id) : [...stars, id]
        setStars(next)
        try {
            localStorage.setItem(storageKey, JSON.stringify(next))
        } catch {
            /* Keep tab-local preferences. */
        }
    }
    return (
        <aside className='vs-library' aria-label='Component library'>
            {rail && (
                <div className='vs-library-head'>
                    <span>Components</span>
                    <button
                        type='button'
                        className='vs-rail-expand'
                        aria-pressed={Boolean(rail.wide)}
                        aria-label={rail.wide ? 'Collapse components panel' : 'Expand components panel'}
                        title={
                            !rail.wide && !rail.canExpand
                                ? 'Widen the window to expand'
                                : rail.wide
                                ? 'Collapse components panel'
                                : 'Expand components panel'
                        }
                        disabled={!rail.wide && !rail.canExpand}
                        onClick={rail.onToggleWide}
                    >
                        {rail.wide ? <IconLayoutSidebarLeftCollapse size={16} /> : <IconLayoutSidebarLeftExpand size={16} />}
                    </button>
                </div>
            )}
            {queryPalette && <QueryPalette {...queryPalette} />}
            {needsData ? (
                <section className='vs-step' aria-label='Step 1: choose data'>
                    <h3>Step 1 · Choose your data</h3>
                    <p>Pick a data source, or start with a spreadsheet or our sample sales data. Charts appear here once data is chosen.</p>
                    <button disabled={disabled} onClick={onChooseData}>
                        Choose a data source
                    </button>
                    {onStartFile && (
                        <button disabled={disabled} onClick={onStartFile}>
                            Use a spreadsheet or sample data
                        </button>
                    )}
                </section>
            ) : (
                <>
                    <label>
                        <IconSearch size={16} />
                        <input
                            aria-label='Find a component'
                            placeholder='Search components'
                            value={query}
                            onChange={(e) => search(e.target.value)}
                        />
                    </label>
                    {!all.some(matches) && (
                        <div role='status'>
                            <p>No matching components. Try “bar”, “line” or “table”.</p>
                            <button onClick={() => search('')}>Clear search</button>
                        </div>
                    )}
                    {Object.entries({ Favorites: all.filter((i) => stars.includes(key(i))), ...groups }).map(([group, items]) => {
                        const shown = items.filter(matches)
                        return shown.length ? (
                            <section key={group}>
                                <h3>{group}</h3>
                                <div>
                                    {shown.map((item) => {
                                        const id = key(item)
                                        return (
                                            <div key={id}>
                                                <button
                                                    draggable={!disabled}
                                                    disabled={disabled}
                                                    title={item.hint || 'Click or drag onto the canvas'}
                                                    onDragStart={(e) => {
                                                        e.dataTransfer.setData('application/x-grasp', id)
                                                        e.dataTransfer.effectAllowed = 'copy'
                                                    }}
                                                    onClick={() => onAdd(item)}
                                                >
                                                    {thumbnail(item.kind || item.block, item.view)}
                                                    {item.label}
                                                </button>
                                                <button
                                                    aria-label={'Favorite ' + item.label}
                                                    aria-pressed={stars.includes(id)}
                                                    onClick={() => star(id)}
                                                >
                                                    {stars.includes(id) ? <IconStarFilled size={13} /> : <IconStar size={13} />}
                                                </button>
                                            </div>
                                        )
                                    })}
                                </div>
                            </section>
                        ) : null
                    })}
                </>
            )}
        </aside>
    )
}
StudioLibrary.propTypes = {
    onAdd: PropTypes.func,
    storageKey: PropTypes.string,
    disabled: PropTypes.bool,
    queryPalette: PropTypes.object,
    rail: PropTypes.object,
    needsData: PropTypes.bool,
    onChooseData: PropTypes.func,
    onStartFile: PropTypes.func
}
