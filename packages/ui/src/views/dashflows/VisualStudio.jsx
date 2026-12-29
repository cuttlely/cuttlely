import FilterBar from './FilterBar'
import FilterEditor from './FilterEditor'
import useFilteredView from './useFilteredView'
import { cardView, resolveCardSnapshot, pruneFilters, selectionLabels } from './filterSelections'
import SourcePicker from './SourcePicker'
import ParamControls from './ParamControls'
import FieldSelect, { TableFields } from './FieldSelect'
import AdvancedCardData from './AdvancedCardData'
import useStagedData, { dataDifference } from './useStagedData'
import { applyStagedCard, reconcileCardForSource } from './paramControls'
import DisplaySettings from './DisplaySettings'
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import * as Router from 'react-router-dom'
import { UNSAFE_DataRouterContext } from 'react-router'
import Clarification, { useClarification } from './Clarification'
import { Drawer, useMediaQuery } from '@mui/material'
import ReactFlow, { Background, Controls } from 'reactflow'
import {
    IconArrowLeft,
    IconArrowUp,
    IconArrowBackUp,
    IconArrowForwardUp,
    IconSparkles,
    IconLayoutGrid,
    IconDatabase,
    IconEye,
    IconAdjustments,
    IconNotes,
    IconRefresh,
    IconChevronLeft,
    IconChevronRight,
    IconChevronDown
} from '@tabler/icons-react'
import PropTypes from 'prop-types'
import isEqual from 'lodash/isEqual'
import { arrange, cardPosition, cardFootprint, keepOrMove, themes, views, cardTypeValue, applyCardType } from './business'
import { DASHFLOW_QUERY_TIMEOUT_MS } from './requestLimits'
import MeetingBrief from './MeetingBrief'
import CanvasStart from './CanvasStart'
import { canvasProposal, previewHelp, layoutStarters, starterSlots } from './reportStarters'
import { humanColumns, fieldLabel, isSafeDashboardLinkUrl } from './presentation'
import { applyGlobalFilter, countGlobalTableMatches, detectGlobalFacets, hasActiveGlobalFilter } from './globalFilter'
import { rowsToCsv } from './csvExport'
import EvidencePanel from './EvidencePanel'
import { filterCardSnapshot } from './cachedViews'
import { chartLabels } from './GuidedCard'
import useStudioDraft, { explain } from './useStudioDraft'
import { RouterExitGuard } from '@/utils/usePrompt'
import StudioLibrary, { componentFor } from './StudioLibrary'
import StudioRailResize from './StudioRailResize'
import {
    clampRailWidth,
    clearStoredRailWidth,
    RAIL_DEFAULT,
    RAIL_MIN,
    RAIL_WIDE,
    RAIL_WIDE_AT,
    measureRightPanelWidth,
    railMaxFor,
    railWidthKey,
    readStoredRailWidth,
    writeStoredRailWidth
} from './studioRailWidth'
import {
    buildQueryCard,
    findCatalogQueryByKey,
    inferCard,
    placeWithoutOverlap,
    suggestDrilldown,
    supportedKindsForColumns,
    dedupeQueries,
    normalizeCatalogItem,
    titleDifferentiatorMap
} from './queryPalette'
import StudioShare from './StudioShare'
import {
    applyEdits,
    addVerified,
    computeRequiredZoom,
    EDITOR_MIN_ZOOM,
    here,
    MAX_BLOCKS,
    MAX_CARDS,
    MAX_CARDS_PER_PAGE,
    MAX_PAGES,
    pageOf,
    questionRequest,
    snap,
    VIEWER_MIN_READABLE_ZOOM
} from './studio'
import { occupied, addPendingSlot, removePendingSlot, nextSlot, fillCandidates, bestFit } from './pendingSlots'
import './visualStudio.css'

function Tile({ data }) {
    const { Card, block } = data
    if (data.dropHint) {
        return <div className='vs-drop-hint' style={{ width: data.dropHint.width, height: data.dropHint.height }} aria-hidden='true' />
    }
    if (data.pending)
        return (
            <div
                className={'vs-placeholder' + (data.active ? ' is-active' : '')}
                style={{ width: data.pending.width, height: data.pending.height }}
                role='button'
                tabIndex={0}
                aria-pressed={data.active}
                aria-label={'Chart box: ' + data.pending.label}
                onClick={data.onActivate}
                onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return
                    if (['Enter', ' ', 'Delete', 'Backspace'].includes(e.key)) {
                        e.preventDefault()
                        e.stopPropagation()
                        if (e.key === 'Enter' || e.key === ' ') data.onActivate()
                        else data.onRemove()
                    }
                }}
            >
                <IconSparkles size={30} />
                <strong>{data.pending.label}</strong>
                {data.active ? data.busy || 'Type your question below' : 'Click to fill this box'}
                <button
                    type='button'
                    className='vs-placeholder-remove'
                    aria-label={'Remove ' + data.pending.label + ' box'}
                    title='Remove box'
                    onClick={(e) => {
                        e.stopPropagation()
                        data.onRemove()
                    }}
                >
                    ×
                </button>
            </div>
        )
    if (!block)
        return (
            <div className='vs-card-data'>
                <Card data={data} />
                {data.unapplied && (
                    <span className='vs-unapplied' role='status'>
                        Unapplied changes
                    </span>
                )}
            </div>
        )
    return (
        <section className={'vs-block vs-' + block.kind} style={{ width: block.width, height: block.height }}>
            {block.kind === 'image' ? <img alt={block.text} src={block.src} /> : block.text}
        </section>
    )
}
Tile.propTypes = { data: PropTypes.object }
const nodeTypes = { tile: Tile }
const noFilterDescriptors = []
const ignore = () => {}
const url = (id) => (id ? '/dashflows/' + encodeURIComponent(id) : '/dashflows')
const typeOptions = { ...themes, light: 'Light', dark: 'Dark', office: 'Office', 'high-visibility': 'High visibility' }
const sameBinding = (a, b) =>
    a &&
    ['source', 'hash', 'params', 'aggregateSql', 'lookup', 'rowsPath', 'comparison', 'selectionCountPath'].every((k) => isEqual(a[k], b[k]))

function RouterAppLink({ to, onClick, reloadWhenPathnameDiffersFrom, children, ...rest }) {
    const { pathname } = Router.useLocation()
    const reloadDocument = Boolean(reloadWhenPathnameDiffersFrom && pathname !== reloadWhenPathnameDiffersFrom)
    return (
        <Router.Link to={to} onClick={onClick} reloadDocument={reloadDocument} {...rest}>
            {children}
        </Router.Link>
    )
}
RouterAppLink.propTypes = {
    to: PropTypes.string.isRequired,
    onClick: PropTypes.func,
    reloadWhenPathnameDiffersFrom: PropTypes.string,
    children: PropTypes.node
}

function AppLink({ to, onClick, reloadWhenPathnameDiffersFrom, children, ...rest }) {
    const inRouter = Router.useInRouterContext()
    return inRouter ? (
        <RouterAppLink to={to} onClick={onClick} reloadWhenPathnameDiffersFrom={reloadWhenPathnameDiffersFrom} {...rest}>
            {children}
        </RouterAppLink>
    ) : (
        <a href={to} {...rest}>
            {children}
        </a>
    )
}
AppLink.propTypes = {
    to: PropTypes.string.isRequired,
    onClick: PropTypes.func,
    reloadWhenPathnameDiffersFrom: PropTypes.string,
    children: PropTypes.node
}

export default function VisualStudio(props) {
    const {
        client,
        sources,
        canShare,
        canPublish,
        canRun,
        canExport,
        manage,
        authorSql,
        published,
        publicLink,
        publicToken,
        Card,
        user,
        workspaceId,
        dashboards,
        onFile,
        onDatabase,
        intent
    } = props
    const dataRouter = Boolean(useContext(UNSAFE_DataRouterContext))
    const state = useStudioDraft(props)
    const { draft, change, move, history, dirty, record, setRecord, adoptPublished, ready, phase, problem } = state
    const confirmExit = (event) => {
        if (
            !dataRouter &&
            dirty &&
            !published &&
            !window.confirm('You have unsaved dashboard changes that are not saved yet. Leave without them?')
        )
            event.preventDefault()
    }
    const [preview, toggle] = useState(false)
    const [readingOverride, setReadingOverride] = useState(null)
    const [pagesMenuOpen, setPagesMenuOpen] = useState(false)
    const [linksMenuOpen, setLinksMenuOpen] = useState(false)
    const [pageQuery, setPageQuery] = useState('')
    const [globalSearchInput, setGlobalSearchInput] = useState('')
    const [globalQuery, setGlobalQuery] = useState('')
    const [globalFacets, setGlobalFacets] = useState({})
    const [newLinkLabel, setNewLinkLabel] = useState('')
    const [newLinkUrl, setNewLinkUrl] = useState('')
    const [newLinkDesc, setNewLinkDesc] = useState('')
    const [linkError, setLinkError] = useState('')
    useEffect(() => {
        const timer = setTimeout(() => setGlobalQuery(globalSearchInput), 150)
        return () => clearTimeout(timer)
    }, [globalSearchInput])
    const [workSize, setWorkSize] = useState({ w: 1280, h: 720 })
    const editing = !published && !preview
    const displayOnly =
        (publicLink && (record?.publicMode === 'display' || !draft.harness)) ||
        (record?.publicMode === 'display' && published && !draft.harness)
    const [panel, open] = useState('')
    const [tab, show] = useState('Appearance')
    const [selected, select] = useState([])
    const [drag, setDrag] = useState({})
    const [pendingSlots, setPendingSlots] = useState([])
    const pendingSlotsRef = useRef(pendingSlots)
    pendingSlotsRef.current = pendingSlots
    const [activeSlotId, setActiveSlotId] = useState(null)
    const [layoutId, setLayoutId] = useState(null)
    const [fillKey, setFillKey] = useState('')
    const initialLayout = useRef(new URLSearchParams(window.location.search).get('layout'))
    const [replaceSlot, setReplaceSlot] = useState(null)
    const [question, setQuestion] = useState(intent || '')
    const [starter, setStarter] = useState(null)
    const [retryable, setRetryable] = useState(false)
    const [elapsed, setElapsed] = useState(0)
    const reply = useClarification(question)
    const savedQuery = useRef(null)
    const ask = (value) => {
        savedQuery.current = null
        reply.clear()
        recover(null)
        setQuestion(value)
        setStarter(null)
        setRetryable(false)
        fail('')
    }
    const [error, fail] = useState('')
    const [busy, setBusy] = useState('')
    const working = Boolean(busy)
    useEffect(() => {
        if (!working) return
        const start = Date.now()
        setElapsed(0)
        const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000)
        return () => clearInterval(timer)
    }, [working])
    const [samples, setSamples] = useState({})
    const [paletteQueries, setPaletteQueries] = useState({})
    const [queryDropHint, setQueryDropHint] = useState(null)
    const [paletteAnnouncement, setPaletteAnnouncement] = useState('')
    const handleQueriesLoaded = useCallback((targetHarness, items) => {
        setPaletteQueries((prev) => ({ ...prev, [targetHarness]: items }))
    }, [])
    const inspectorSourcesAllowed = editing && !published && !publicLink && !preview
    const paletteAllowed = inspectorSourcesAllowed && !draft.harness?.startsWith('upload:')
    const [brief, showBrief] = useState(false)
    const [evidence, inspect] = useState(null)
    const [filters, filter] = useState({})
    const filteredView = useFilteredView({
        client,
        id: record?.id,
        publicationId: record?.publicationId,
        snapshot: record?.snapshot?.id,
        descriptors: published && !publicLink ? record?.filterDescriptors || noFilterDescriptors : noFilterDescriptors,
        enabled: published && !publicLink
    })
    const viewState = filteredView.state
    useEffect(() => {
        inspect(null)
    }, [viewState.appliedGeneration, viewState.resetKey, viewState.terminal])
    useEffect(() => {
        inspect((prev) => (prev ? { ...prev, view: cardView(prev.card, viewState) } : null))
    }, [viewState])
    const [page, go] = useState(pageOf(draft.cards[0] || {}))
    const pageSlots = pendingSlots.filter((s) => s.page === page)
    const slot = replaceSlot || pageSlots.find((s) => s.id === activeSlotId) || null
    const fillSlots = pageSlots.filter((s) => s.starter)
    const fillDue = Boolean(layoutId && fillSlots.length && draft.harness && paletteAllowed)
    const fillQueries = paletteQueries[draft.harness]
    const candidates = useMemo(() => fillCandidates(fillQueries), [fillQueries])
    const fillChoice = candidates.find((q) => q.key === fillKey) || bestFit(candidates, fillSlots)
    const fillTitles = useMemo(() => titleDifferentiatorMap(candidates), [candidates])
    useEffect(() => {
        if (!pendingSlots.some((s) => s.starter)) setLayoutId(null)
    }, [pendingSlots])
    useEffect(() => {
        if (!fillDue || fillQueries !== undefined) return
        const h = draft.harness
        const controller = new AbortController()
        client
            .get('/dashflows/sources/' + encodeURIComponent(h) + '/queries', { signal: controller.signal })
            .then(({ data }) => {
                if (!controller.signal.aborted)
                    setPaletteQueries((prev) =>
                        prev[h]
                            ? prev
                            : {
                                  ...prev,
                                  [h]: dedupeQueries((data?.queries || []).map(normalizeCatalogItem)).items
                              }
                    )
            })
            .catch(() => {
                if (!controller.signal.aborted) setPaletteQueries((prev) => (prev[h] ? prev : { ...prev, [h]: [] }))
            })
        return () => controller.abort()
    }, [fillDue, fillQueries, draft.harness, client])
    const [preferences, configure] = useState(null)
    const [status, notify] = useState('')
    const [recovery, recover] = useState(null)
    const small = useMediaQuery('(max-width:760px)')
    const [library, expand] = useState(!small)
    useEffect(() => {
        // On a narrow screen the dock becomes an overlay that covers card controls.
        if (small) expand(false)
    }, [small])
    const bodyRef = useRef(null)
    const panelRef = useRef(null)
    const railKey = railWidthKey(workspaceId, user)
    const [railWidth, setRailWidth] = useState(() => readStoredRailWidth(railKey))
    const [railResizing, setRailResizing] = useState(false)
    const [bodyWidth, setBodyWidth] = useState(Infinity)
    const [rightPanelWidth, setRightPanelWidth] = useState(0)
    useEffect(() => {
        setRailWidth(readStoredRailWidth(railKey))
    }, [railKey])
    useEffect(() => {
        const bodyEl = bodyRef.current
        if (!bodyEl) return
        const measure = () => {
            const bw = bodyEl.clientWidth || bodyEl.getBoundingClientRect?.().width || Infinity
            setBodyWidth(bw > 0 ? bw : Infinity)
            setRightPanelWidth(measureRightPanelWidth(bodyEl, panelRef.current))
        }
        measure()
        if (typeof ResizeObserver === 'undefined') return
        const ro = new ResizeObserver(measure)
        ro.observe(bodyEl)
        const rightPanelEl = panelRef.current || bodyEl.querySelector('.vs-panel')
        if (rightPanelEl) ro.observe(rightPanelEl)
        return () => ro.disconnect()
    }, [panel, editing, library, small])
    const maxRailWidth = railMaxFor(bodyWidth, rightPanelWidth)
    const effectiveRailWidth = clampRailWidth(railWidth, bodyWidth, rightPanelWidth)
    const railWide = effectiveRailWidth >= RAIL_WIDE_AT
    const canExpandRail = maxRailWidth >= RAIL_WIDE_AT
    const commitRailWidth = useCallback(
        (next) => {
            const clamped = clampRailWidth(next, bodyWidth, rightPanelWidth)
            setRailWidth(clamped)
            writeStoredRailWidth(railKey, clamped)
        },
        [bodyWidth, rightPanelWidth, railKey]
    )
    const resetRailWidth = useCallback(() => {
        setRailWidth(RAIL_DEFAULT)
        clearStoredRailWidth(railKey)
    }, [railKey])
    const toggleWideRail = useCallback(() => {
        if (railWide) {
            commitRailWidth(RAIL_DEFAULT)
        } else {
            commitRailWidth(Math.min(RAIL_WIDE, maxRailWidth))
        }
    }, [railWide, commitRailWidth, maxRailWidth])
    const flow = useRef()
    const draftRef = useRef(draft)
    draftRef.current = draft
    const workRef = useRef(null)
    const pagesMenuRef = useRef(null)
    const prompt = useRef()
    const image = useRef()
    const request = useRef()
    const cache = useRef(new Map())
    const items = here(draft, page)
    const active = selected.length === 1 ? items.find((c) => c.id === selected[0]) : null
    const pages = useMemo(
        () => [
            ...new Set(
                [...draft.cards, ...(draft.blocks || [])].map(pageOf).concat(
                    pendingSlots.map((s) => s.page),
                    page
                )
            )
        ],
        [draft.cards, draft.blocks, pendingSlots, page]
    )
    const source = sources.find((s) => s.name === draft.harness)
    const title = source?.label || source?.name || draft.harness || 'Choose data'
    const canFile = onFile && !record && !draft.cards.length && !draft.blocks?.length && !dirty
    const startFile = canFile ? () => (layoutId ? onFile(question, layoutId) : onFile(question)) : undefined
    const advanced = url(record?.id) + '?advanced=1'
    const blocked = !!busy || !!phase || dirty
    const noRoom =
        draft.cards.filter((c) => pageOf(c) === page).length + pageSlots.length >= MAX_CARDS_PER_PAGE ||
        draft.cards.length + pendingSlots.length >= MAX_CARDS
    const allSources = draft.cards.length > 0
    const display = (card) => resolveCardSnapshot(card, baseDisplay(card), viewState)
    const baseDisplay = (card) => {
        const value = cache.current.get(card.id)
        return sameBinding(value?.card, card) ? value.item : null
    }

    useEffect(() => {
        if (!record?.snapshot) return
        cache.current = new Map(
            record.snapshot.cards.map((item) => [item.cardId, { item, card: record.definition.cards.find((c) => c.id === item.cardId) }])
        )
        setSamples({})
        if (!published && Object.keys(samples).length) fit()
        // A binding refresh can expand a chart beyond its preview dimensions.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [record?.snapshot, record?.definition, published])
    useEffect(() => () => request.current?.abort(), [])
    useEffect(() => {
        if (!published) setReadingOverride(null)
    }, [page, published])
    useEffect(() => {
        const el = workRef.current
        if (!el || typeof ResizeObserver === 'undefined') return
        const measure = () => {
            const w = el.clientWidth || 1280
            const h = el.clientHeight || 720
            setWorkSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }))
        }
        measure()
        const observer = new ResizeObserver(measure)
        observer.observe(el)
        return () => observer.disconnect()
    }, [])
    useEffect(() => {
        if (!pagesMenuOpen) return
        const onKey = (e) => {
            if (e.key === 'Escape') {
                setPagesMenuOpen(false)
                setPageQuery('')
            }
        }
        const onDown = (e) => {
            if (pagesMenuRef.current && !pagesMenuRef.current.contains(e.target)) {
                setPagesMenuOpen(false)
                setPageQuery('')
            }
        }
        document.addEventListener('keydown', onKey)
        document.addEventListener('mousedown', onDown)
        return () => {
            document.removeEventListener('keydown', onKey)
            document.removeEventListener('mousedown', onDown)
        }
    }, [pagesMenuOpen])
    // Consume a direct template link once, after the new dashboard is available.
    useEffect(() => {
        const template = layoutStarters.find((s) => s.id === initialLayout.current)
        if (!template || !editing || record || dirty || draft.cards.length || draft.blocks?.length || (!sources.length && !canFile)) return
        initialLayout.current = null
        startLayout(template)
    })
    function startLayout(template) {
        if (busy || !editing || items.length || pageSlots.length) return
        if (!sources.length) return canFile ? onFile(question, template.id) : undefined
        const made = starterSlots(template, page)
        storeSlots([...pendingSlotsRef.current, ...made])
        setLayoutId(template.id)
        activate(made[0])
        if (!source) open('source')
        fit()
    }
    function reset() {
        setReplaceSlot(null)
        select([])
        fail('')
        recover(null)
        notify('')
        open('')
        ask('')
        filter({})
    }
    function update(next) {
        next = pruneFilters(next, draftRef.current)
        draftRef.current = next
        reply.clear()
        change(next)
        notify('')
        fail('')
        recover(null)
    }
    function edit(ids, fn) {
        const map = (list) => list.map((c) => (ids.includes(c.id) ? fn(c) : c)).filter(Boolean)
        const latest = draftRef.current
        update({ ...latest, cards: map(latest.cards), blocks: map(latest.blocks || []) })
    }
    function patch(card, props) {
        edit([card.id], (c) => applyStagedCard(c, props))
    }
    const staging = useStagedData({
        client,
        harness: draft.harness,
        cards: draft.cards,
        commit: (card, patch) => {
            const latest = draftRef.current
            update({ ...latest, cards: latest.cards.map((c) => (c.id === card.id ? applyStagedCard(c, patch) : c)) })
        }
    })
    const dataCard = active?.source ? staging.card(active) : active
    const [derivedCheck, setDerivedCheck] = useState(null)
    useEffect(() => {
        if (!active?.source || !(active.aggregateSql || active.lookup || active.comparison)) {
            setDerivedCheck(null)
            return
        }
        let alive = true
        const timer = setTimeout(() => {
            client
                .post('/dashflows/validate-card', { harness: draft.harness, card: active })
                .then(({ data }) => {
                    if (alive) setDerivedCheck({ card: active, data })
                })
                .catch(() => {})
        }, 400)
        return () => {
            alive = false
            clearTimeout(timer)
        }
    }, [active, draft.harness, client])
    const stagedCheck = staging.checks.get(active?.id)
    const derivedData =
        derivedCheck && derivedCheck.card?.id === active?.id && derivedCheck.card?.source === active?.source ? derivedCheck.data : {}
    const dataCheck = stagedCheck
        ? {
              ...stagedCheck,
              outputColumns: stagedCheck.outputColumns || (stagedCheck.pending ? derivedData.outputColumns : stagedCheck.outputColumns)
          }
        : derivedCheck?.card === active
        ? derivedCheck.data
        : derivedData.outputColumns
        ? { outputColumns: derivedData.outputColumns }
        : {}
    const [sourceNotices, setSourceNotices] = useState({})
    const stageData = (patch) => staging.stage(active.id, patch)
    useEffect(() => {
        if (!editing) for (const id of staging.stagedData.keys()) staging.discard(id, false, true)
        // Transient inspector edits leave with the editor.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editing])
    function duplicate(card) {
        const latest = draftRef.current
        const slots = pendingSlotsRef.current
        const full =
            latest.cards.filter((c) => pageOf(c) === page).length + slots.filter((s) => s.page === page).length >= MAX_CARDS_PER_PAGE ||
            latest.cards.length + slots.length >= MAX_CARDS
        if (card.kind && card.source && full) return fail('This page is full. Add a page in Settings.')
        const list = card.source ? 'cards' : 'blocks'
        update({
            ...latest,
            [list]: [
                ...(latest[list] || []),
                {
                    ...card,
                    id: crypto.randomUUID(),
                    ...cardPosition(
                        occupied(here(latest, page), pendingSlotsRef.current, page),
                        card.source ? cardFootprint(card) : { width: card.width, height: card.height }
                    )
                }
            ]
        })
    }
    function keepSlotsClear(nextDraft, targetPage = null) {
        const byPage = new Map()
        const placedByPage = new Map()
        let changed = false
        const nextSlots = pendingSlotsRef.current.map((s) => {
            if (targetPage && s.page !== targetPage) return s
            if (!byPage.has(s.page)) {
                byPage.set(s.page, here(nextDraft, s.page))
                placedByPage.set(s.page, [])
            }
            const placed = placedByPage.get(s.page)
            const pos = keepOrMove([...byPage.get(s.page), ...placed], { x: s.x, y: s.y }, { width: s.width, height: s.height })
            if (pos.x !== s.x || pos.y !== s.y) changed = true
            const moved = { ...s, ...pos }
            placed.push(moved)
            return moved
        })
        if (changed) storeSlots(nextSlots)
    }
    function undo(back) {
        if (!busy) {
            const target = back ? history.past.at(-1) : history.future[0]
            reset()
            move(back)
            if (target) keepSlotsClear(target)
        }
    }
    function storeSlots(list) {
        pendingSlotsRef.current = list
        setPendingSlots(list)
    }
    function focusSlot(next, options = {}) {
        setReplaceSlot(null)
        setActiveSlotId(next.id)
        prepareSlot(next, options)
    }
    function activate(next) {
        if (!busy) focusSlot(next)
    }
    function prepareSlot(next, { replacePrompt = false } = {}) {
        const untouchedSuggestion = Boolean(slot?.question && question === slot.question)
        ask(next.replace ? '' : replacePrompt || !question || untouchedSuggestion ? next.question || '' : question)
        fail('')
        recover(null)
        notify('')
        open('')
        if (small) expand(false)
        prompt.current?.focus()
    }
    function setSlot(next) {
        if (next.replace) {
            setReplaceSlot(next)
            prepareSlot(next)
        } else activate(next)
    }
    function removeSlot(id) {
        if (busy) return
        const remaining = removePendingSlot(pendingSlotsRef.current, id)
        storeSlots(remaining)
        if (activeSlotId === id) {
            const next = nextSlot(remaining, page)
            if (next) focusSlot(next, { replacePrompt: true })
            else setActiveSlotId(null)
        }
    }
    function add(item, position) {
        if (!item || busy) return
        const latest = draftRef.current
        const slots = pendingSlotsRef.current
        const full =
            latest.cards.filter((c) => pageOf(c) === page).length + slots.filter((s) => s.page === page).length >= MAX_CARDS_PER_PAGE ||
            latest.cards.length + slots.length >= MAX_CARDS
        if (!item.block && full) return fail('This page already has 12 charts. Add another page in Settings.')
        const itemSize = item.block ? { width: 368, height: item.block === 'image' ? 224 : item.block === 'divider' ? 32 : 96 } : undefined
        const pos = item.block
            ? position
                ? placeWithoutOverlap(occupied(here(latest, page), slots, page), position, itemSize)
                : cardPosition(occupied(here(latest, page), slots, page), itemSize)
            : null
        if (item.block) {
            if ((latest.blocks || []).length >= MAX_BLOCKS) return fail(`This dashboard already has ${MAX_BLOCKS} layout elements.`)
            if (item.block === 'image' && !item.src) {
                image.current.position = pos
                image.current.click()
                return
            }
            const block = {
                id: crypto.randomUUID(),
                page,
                ...pos,
                kind: item.block,
                text: ['image', 'divider'].includes(item.block) ? '' : item.label,
                width: 368,
                height: item.block === 'image' ? 224 : item.block === 'divider' ? 32 : 96,
                ...(item.src ? { src: item.src } : {})
            }
            update({ ...latest, blocks: [...(latest.blocks || []), block] })
            select([block.id])
            show('Appearance')
            open('inspect')
            return
        }
        select([])
        const made = addPendingSlot(slots, item, here(latest, page), page, position)
        storeSlots(made.slots)
        activate(made.slot)
        if (!position) fit()
        if (!source) open('source')
    }
    function fit() {
        const minZoom = editing ? EDITOR_MIN_ZOOM : VIEWER_MIN_READABLE_ZOOM
        setTimeout(() => flow.current?.fitView({ padding: 0.12, minZoom, maxZoom: 1, duration: 220 }), 100)
    }
    async function submit(prepared) {
        if (busy || !question.trim() || (!prepared && reply.blocked)) return
        if (!source) {
            if (!sources.length && startFile) return startFile()
            open('source')
            return
        }
        const filled = replaceSlot ? null : slot?.id
        const controller = new AbortController()
        request.current = controller
        const options = { signal: controller.signal, timeout: DASHFLOW_QUERY_TIMEOUT_MS }
        const context = reply.turn?.context
        let text = reply.request.trim() + (slot?.hint ? ' ' + slot.hint : '')
        // A failed preview can follow a successful team dataset save.
        // Retrying this question must only read the already tested version.
        const existing = savedQuery.current
        let preferred = context?.preferred || (existing?.harness === draft.harness && existing?.text === text ? existing?.key : undefined)
        fail('')
        notify('')
        recover(null)
        try {
            if (authorSql && !preferred && (prepared || context?.prepare)) {
                setBusy('Checking approved tables')
                const path = '/dashflows/datasets/' + encodeURIComponent(draft.harness)
                const { data: plan } = await client.post(path + '/suggest', { question: text }, options)
                if (controller.signal.aborted) return
                if (plan.clarification) return reply.ask(plan.clarification, { ...context, prepare: true })
                if (!plan.sql) throw Error('No approved table matches that question.')
                setBusy('Testing the read-only query')
                const { data: saved } = await client.post(
                    path + '/save',
                    { nodeId: plan.nodeId, title: plan.title, sql: plan.sql, params: [], sampleValues: {} },
                    options
                )
                if (controller.signal.aborted) return
                const key = 'ds_' + saved.datasetId.replaceAll('-', '') + '_v' + saved.version
                preferred = 'dataset_' + key + ':0:' + key
                savedQuery.current = { harness: draft.harness, text, key: preferred }
            }
            setBusy('Checking sources and chart values')
            const focus =
                context?.focus !== undefined
                    ? context.focus
                    : slot ||
                      (active?.source &&
                      /\b(?:it|this|that|these)\b/i.test(text) &&
                      /\b(?:break|split|group|filter|compare|only)\b/i.test(text)
                          ? { replace: active.id, x: active.x, y: active.y }
                          : null)
            const changed = focus?.replace && draft.cards.find((c) => c.id === focus.replace)
            if (changed) text = 'For the chart “' + changed.title + '”, ' + text
            if (text.length > 2000) throw Error('Shorten the question or answer before continuing.')
            const body = questionRequest(draft, text, focus, page, preferred)
            const response = await canvasProposal(client, body, starter, options, setBusy)
            if (controller.signal.aborted) return
            const { data } = response
            if (data.clarification) {
                if (
                    authorSql &&
                    !prepared &&
                    !preferred &&
                    /no available dashboard sources|no complete results|no approved|no matching|no tested|could not find/i.test(
                        data.clarification
                    )
                )
                    recover(true)
                return reply.ask(data.clarification, { focus, preferred })
            }
            const latest = draftRef.current
            const omitted = []
            if (data.edits) {
                const patch = applyEdits(latest, data.edits)
                const nextDraft = { ...latest, ...patch }
                update(nextDraft)
                keepSlotsClear(nextDraft)
            } else {
                const reserved = pendingSlotsRef.current.filter((s) => s.page === page && s.id !== focus?.id)
                const next = addVerified(latest, data, focus, page, undefined, reserved)
                omitted.push(...next.skipped)
                setSamples((prev) => ({ ...prev, ...next.samples }))
                update(next.definition)
            }
            reset()
            if (filled) {
                const remaining = removePendingSlot(pendingSlotsRef.current, filled)
                storeSlots(remaining)
                const next = nextSlot(remaining, page)
                if (next) focusSlot(next, { replacePrompt: true })
                else setActiveSlotId(null)
            }
            const missing = [...new Set([...omitted, ...(data.review?.uncovered || []), ...(data.unavailable || [])])]
            notify(
                missing.length
                    ? 'Added the verified cards. Could not verify ' +
                          missing.slice(0, 3).join(', ') +
                          (missing.length > 3 ? ' and ' + (missing.length - 3) + ' more.' : '.')
                    : 'Applied to your draft'
            )
            fit()
        } catch (e) {
            if (controller.signal.aborted) return
            const canRetry = !!preferred || (!prepared && !context?.prepare)
            const transient = !e.response || e.response.status === 429 || e.response.status >= 500
            setRetryable(canRetry && transient)
            const reason = e.response || e.code ? previewHelp(e) : explain(e)
            fail(preferred ? 'The team query is saved. ' + reason : reason)
            if (authorSql && !preferred && !prepared && !context?.prepare && [400, 422].includes(e.response?.status)) recover(true)
        } finally {
            if (request.current === controller) setBusy('')
        }
    }
    async function fillTemplate() {
        const chosen = fillChoice,
            todo = fillSlots
        if (busy || !chosen || !todo.length) return
        const controller = new AbortController()
        request.current = controller
        const options = { signal: controller.signal, timeout: DASHFLOW_QUERY_TIMEOUT_MS }
        let local = draftRef.current
        const made = [],
            done = [],
            previews = {}
        let stopped = ''
        fail('')
        notify('')
        recover(null)
        setRetryable(false)
        try {
            for (const [i, s] of todo.entries()) {
                setBusy('Filling box ' + (i + 1) + ' of ' + todo.length)
                try {
                    const response = await canvasProposal(
                        client,
                        questionRequest(local, s.question, s, page, chosen.key),
                        null,
                        options,
                        setBusy
                    )
                    if (controller.signal.aborted) return
                    const { data } = response
                    if (data.clarification || data.definition?.cards?.[0]?.source !== chosen.key) continue
                    const reserved = pendingSlotsRef.current.filter((x) => x.page === page && x.id !== s.id)
                    const next = addVerified(local, data, s, page, undefined, reserved)
                    const { size: _size, ...card } = next.definition.cards.at(-1)
                    const fitted = { ...card, width: s.width, height: s.height }
                    local = { ...local, cards: [...local.cards, fitted] }
                    made.push(fitted)
                    done.push(s.id)
                    Object.assign(previews, next.samples)
                } catch (e) {
                    if (controller.signal.aborted) return
                    if ((e.response || e.code) && ![400, 422].includes(e.response?.status)) {
                        stopped = previewHelp(e)
                        break
                    }
                }
            }
            const left = todo.length - made.length
            const summary =
                'Filled ' +
                made.length +
                ' of ' +
                todo.length +
                ' boxes.' +
                (left ? ' ' + left + (left === 1 ? ' box needs' : ' boxes need') + ' your input.' : '') +
                (stopped ? ' ' + stopped : '')
            if (!made.length) return fail(summary)
            const latest = draftRef.current
            const name = layoutStarters.find((x) => x.id === todo[0].starter)?.name
            update({
                ...latest,
                ...(name && !latest.cards.length && latest.title === 'Untitled dashboard' ? { title: name } : {}),
                cards: [...latest.cards, ...made]
            })
            setSamples((prev) => ({ ...prev, ...previews }))
            storeSlots(pendingSlotsRef.current.filter((s) => !done.includes(s.id)))
            if (done.includes(activeSlotId)) {
                const next = todo.find((s) => !done.includes(s.id))
                if (next) focusSlot(next, { replacePrompt: true })
                else setActiveSlotId(null)
            }
            notify(summary)
            fit()
        } finally {
            if (request.current === controller) setBusy('')
        }
    }
    function inspectCard(card) {
        select([card.id])
        open('inspect')
        show('Appearance')
    }
    function placeQuery(query, queryPreview, point, paramOverrides) {
        if (!query || busy || !editing) return
        if (query.status === 'needs_params' && !paramOverrides) {
            return fail('Enter the required inputs in the Saved queries tile before adding this card.')
        }
        const currentDraft = draftRef.current
        const currentItems = occupied(here(currentDraft, page), pendingSlotsRef.current, page)
        const pageFull =
            currentDraft.cards.filter((c) => pageOf(c) === page).length + pendingSlotsRef.current.filter((s) => s.page === page).length >=
                MAX_CARDS_PER_PAGE || currentDraft.cards.length + pendingSlotsRef.current.length >= MAX_CARDS
        if (pageFull) return fail('This page already has 12 charts. Add another page in Settings.')
        const inferred = inferCard(query, queryPreview)
        const placement = point ? placeWithoutOverlap(currentItems, point, inferred.size) : cardPosition(currentItems, inferred.size)
        const built = buildQueryCard(currentDraft, query, queryPreview, placement, page, undefined, paramOverrides)
        if (built.refused) return fail(built.message)
        update({ ...currentDraft, cards: [...currentDraft.cards, built.card] })
        if (queryPreview && Array.isArray(queryPreview.rows)) {
            setSamples((prev) => ({
                ...prev,
                [built.card.id]: { cardId: built.card.id, count: queryPreview.count, rows: queryPreview.rows }
            }))
        }
        select([built.card.id])
        open('inspect')
        show('Appearance')
        setPaletteAnnouncement(`Added ${built.card.title} as ${chartLabels[built.card.kind] || built.card.kind}`)
    }
    function drop(e) {
        e.preventDefault()
        setQueryDropHint(null)
        if (!editing) return
        const qpRaw = e.dataTransfer.getData('application/x-dashflow-query')
        if (qpRaw) {
            try {
                const parsed = JSON.parse(qpRaw)
                const list = paletteQueries[parsed.harness] || []
                const found = findCatalogQueryByKey(list, parsed.key)
                if (!found) return
                const point = !small && flow.current ? flow.current.screenToFlowPosition({ x: e.clientX, y: e.clientY }) : null
                placeQuery(found, found.status === 'ready' ? found.preview : null, point, found.appliedParams)
            } catch {
                /* Ignore malformed drag payload. */
            }
            return
        }
        const item = componentFor(e.dataTransfer.getData('application/x-grasp'))
        if (!item || !flow.current) return
        const point = flow.current.screenToFlowPosition({ x: e.clientX, y: e.clientY })
        add(item, { x: snap(point.x), y: snap(point.y) })
    }
    function commitDrag(moved) {
        const positions = new Map(moved.map((n) => [n.id, { x: snap(n.position.x), y: snap(n.position.y) }]))
        setDrag({})
        edit([...positions.keys()], (c) => ({ ...c, ...positions.get(c.id) }))
    }
    useEffect(() => {
        if (!editing || busy || brief || evidence) return
        const onKey = (e) => {
            if (e.defaultPrevented) return
            if (typeof e.target?.closest === 'function' && e.target.closest('.vs-rail-resize,[role="separator"]')) return
            if (typeof e.target?.closest === 'function' && e.target.closest('input,select,textarea,[contenteditable],button')) {
                if (e.key === 'Escape' && e.target.closest('.vs-panel')) {
                    const hasStaged = selected.some(
                        (id) => staging.stagedData.has(id) || staging.checks.has(id) || !!sourceNotices[id]?.length
                    )
                    if (hasStaged) {
                        for (const id of selected) staging.discard(id, false, true)
                        setSourceNotices((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => !selected.includes(id))))
                    }
                }
                return
            }
            if (e.key === 'Escape') {
                for (const id of selected) staging.discard(id, false, true)
                setSourceNotices((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => !selected.includes(id))))
                reset()
                return
            }
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
                e.preventDefault()
                undo(!e.shiftKey)
            } else if (selected.length && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
                e.preventDefault()
                edit(selected, (c) => ({
                    ...c,
                    x: snap(c.x + (e.key === 'ArrowRight' ? 16 : e.key === 'ArrowLeft' ? -16 : 0)),
                    y: snap(c.y + (e.key === 'ArrowDown' ? 16 : e.key === 'ArrowUp' ? -16 : 0))
                }))
            }
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    })
    const hasTableCards = useMemo(() => draft.cards.some((c) => c.kind === 'table'), [draft.cards])
    const detectedFacets = useMemo(
        () =>
            !editing && hasTableCards
                ? detectGlobalFacets(
                      draft.cards,
                      record?.snapshot ? { ...record.snapshot, cards: draft.cards.map((card) => display(card)).filter(Boolean) } : null
                  )
                : [],
        // display reads the base cache and the applied interactive state.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [editing, hasTableCards, draft.cards, record, viewState]
    )
    const globalFilterState = useMemo(() => ({ query: globalQuery, facets: globalFacets }), [globalQuery, globalFacets])
    const globalFilterActive = !editing && hasActiveGlobalFilter(globalFilterState)
    const safeLinks = useMemo(
        () =>
            (draft.links || []).filter(
                (item) => item && typeof item.label === 'string' && item.label.trim() && isSafeDashboardLinkUrl(item.url)
            ),
        [draft.links]
    )
    const canExportCard = Boolean(
        record?.snapshot?.id &&
            ((published && !publicLink && canExport) || (publicLink && publicToken && record?.definition?.allowPublicCsvExport === true))
    )
    const downloadCsv = (blobOrText, name) => {
        const blob = blobOrText instanceof Blob ? blobOrText : new Blob([blobOrText], { type: 'text/csv;charset=utf-8' })
        const href = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = href
        a.download = (name || 'dashboard-card').replace(/[\\/:*?"<>|]/g, '_').trim() + '.csv'
        document.body.appendChild(a)
        a.click()
        a.remove()
        setTimeout(() => URL.revokeObjectURL(href), 1000)
    }
    const exportCardCsv = async (card) => {
        try {
            const pathUrl =
                publicLink && publicToken
                    ? '/public-dashflows/' + encodeURIComponent(publicToken) + '/cards/' + encodeURIComponent(card.id) + '/export'
                    : '/dashflows/' + encodeURIComponent(record.id) + '/cards/' + encodeURIComponent(card.id) + '/export'
            const { data } = await client.get(pathUrl, {
                params: { snapshot: record.snapshot.id, filterValue: filters[card.filterField] || undefined },
                responseType: 'blob',
                ...(publicLink ? { withCredentials: true } : {})
            })
            downloadCsv(data, card.title)
        } catch (e) {
            fail(explain(e))
        }
    }
    // The match count is only shown in the viewer toolbar while a global filter is active, so skip
    // scanning every table across all pages while editing or when no filter/search is active.
    const { matchedRows: globalMatchedRows, totalRows: globalTotalRows } = useMemo(
        () =>
            globalFilterActive
                ? countGlobalTableMatches(
                      draft.cards,
                      (card) => filterCardSnapshot(card, display(card), filters[card.filterField]),
                      globalFilterState
                  )
                : { matchedRows: 0, totalRows: 0 },
        // display() reads the snapshot cache keyed by record.snapshot / record.definition.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [globalFilterActive, draft.cards, globalFilterState, filters, record?.snapshot, record?.definition, viewState]
    )
    const detailSnapshots = useMemo(() => {
        if (!evidence || displayOnly) return null
        const map = {}
        for (const card of draft.cards) {
            if (card.kind !== 'table') continue
            const baseSnapshot = filterCardSnapshot(card, display(card), filters[card.filterField])
            if (!baseSnapshot) continue
            map[card.id] = globalFilterActive ? applyGlobalFilter(card, baseSnapshot, globalFilterState) : baseSnapshot
        }
        return map
        // display() reads the snapshot cache keyed by record.snapshot / record.definition.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
        evidence,
        displayOnly,
        draft.cards,
        filters,
        globalFilterActive,
        globalFilterState,
        record?.snapshot,
        record?.definition,
        viewState
    ])
    const nodes = items.map((card) => {
        const isCard = !!chartLabels[card.kind]
        const baseSnapshot = isCard ? filterCardSnapshot(card, display(card), filters[card.filterField]) : null
        const snapshot = isCard && globalFilterActive ? applyGlobalFilter(card, baseSnapshot, globalFilterState) : baseSnapshot
        const data = isCard
            ? {
                  Card,
                  unapplied: staging.stagedData.has(card.id),
                  card,
                  snapshot,
                  displayOnly,
                  sample: samples[card.id],
                  view: cardView(card, viewState),
                  defaultFilterLabels:
                      cardView(card, viewState).state === 'default' && record?.filterDescriptors
                          ? selectionLabels(card.id, record.filterDescriptors, {
                                selections: {},
                                cardOverrides: {}
                            })
                          : undefined,
                  filterControls:
                      published && !publicLink && record?.filterDescriptors ? (
                          <FilterBar controller={filteredView} cards={draft.cards} cardId={card.id} />
                      ) : null,
                  retryFilters: filteredView.retry,
                  exportDisabled: canExportCard && cardView(card, viewState).state !== 'default',
                  exportRows: canExportCard && cardView(card, viewState).state === 'default' ? () => void exportCardCsv(card) : null,
                  exportFiltered:
                      canExportCard && cardView(card, viewState).state === 'default' && globalFilterActive && card.kind === 'table'
                          ? (filteredRows, cols) => downloadCsv(rowsToCsv(filteredRows, cols), card.title + '-filtered')
                          : null,
                  inspect: displayOnly
                      ? ignore
                      : (card, snapshot, row) => {
                            card = { ...card, scope: snapshot.source?.scope ?? card.scope }
                            const view = cardView(card, viewState)
                            // An aggregated bar passes its first source row plus every contributing row, so the evidence explains the total.
                            const aggregated = Boolean(row && typeof row === 'object' && Array.isArray(row.indexes))
                            const index = aggregated ? row.index : row
                            const value = snapshot.rows[index]?.[card.filterField]
                            if (value != null && card.filterField) filter({ ...filters, [card.filterField]: String(value) })
                            if (aggregated) {
                                inspect({
                                    card,
                                    snapshot,
                                    view,
                                    row: index,
                                    aggregate: { indexes: row.indexes, summed: Boolean(row.summed), value: row.value }
                                })
                                return
                            }
                            inspect({ card, snapshot, row, view })
                        },
                  ...(editing && !busy
                      ? {
                            edit: inspectCard,
                            remove: (id) => edit([id], () => null),
                            duplicate,
                            resize: (size) => patch(card, { width: size?.width, height: size?.height })
                        }
                      : {})
              }
            : { block: card }
        return {
            id: card.id,
            type: 'tile',
            data,
            position: drag[card.id] || { x: card.x, y: card.y },
            selected: editing && selected.includes(card.id),
            dragHandle: isCard ? '.df-card-top' : undefined
        }
    })
    const canBrief = ready && !!record?.snapshot?.refreshedAt && draft.cards.length > 0
    const allPages = useMemo(() => {
        if (!brief || !canBrief) return []
        return pages.map((p) => ({
            page: p,
            nodes: draft.cards
                .filter((c) => pageOf(c) === p)
                .map((card) => ({
                    data: {
                        card,
                        snapshot: (() => {
                            const base = filterCardSnapshot(
                                card,
                                record?.snapshot?.cards?.find((d) => d.cardId === card.id),
                                filters[card.filterField]
                            )
                            return globalFilterActive ? applyGlobalFilter(card, base, globalFilterState) : base
                        })()
                    }
                }))
        }))
    }, [brief, canBrief, pages, draft.cards, record, filters, globalFilterActive, globalFilterState])
    const pageCardCounts = useMemo(() => {
        const counts = new Map()
        for (const c of draft.cards) {
            const p = pageOf(c)
            counts.set(p, (counts.get(p) || 0) + 1)
        }
        return counts
    }, [draft.cards])
    const pageIndex = Math.max(0, pages.indexOf(page))
    const visiblePages = useMemo(() => {
        if (pages.length <= 8) return pages
        const start = Math.max(0, Math.min(pageIndex - 2, pages.length - 5))
        return pages.slice(start, start + 5)
    }, [pages, pageIndex])
    const autoReading =
        !editing &&
        !small &&
        items.length > 0 &&
        (published || computeRequiredZoom(items, workSize.w, workSize.h) < VIEWER_MIN_READABLE_ZOOM)
    const effectiveReading = readingOverride !== null ? readingOverride : autoReading
    const activeMinZoom = editing ? EDITOR_MIN_ZOOM : VIEWER_MIN_READABLE_ZOOM
    const fields = active?.source ? humanColumns(display(active)?.rows || []) : []
    const activeSourceMeta = useMemo(
        () => (dataCard?.source && draft.harness ? findCatalogQueryByKey(paletteQueries[draft.harness] || [], dataCard.source) : null),
        [dataCard, draft.harness, paletteQueries]
    )
    useEffect(() => {
        if (
            !inspectorSourcesAllowed ||
            panel !== 'inspect' ||
            !active?.source ||
            !draft.harness ||
            activeSourceMeta ||
            typeof client?.get !== 'function'
        )
            return
        let cancelled = false
        client
            .get('/dashflows/sources/' + encodeURIComponent(draft.harness))
            .then(({ data }) => {
                if (!cancelled && Array.isArray(data?.sources)) {
                    setPaletteQueries((prev) => (prev[draft.harness]?.length ? prev : { ...prev, [draft.harness]: data.sources }))
                }
            })
            .catch(() => {})
        return () => {
            cancelled = true
        }
    }, [inspectorSourcesAllowed, panel, active, draft.harness, activeSourceMeta, client])
    const testedColumns = activeSourceMeta?.columns || []
    const inspectorFields =
        dataCard?.aggregateSql || dataCard?.lookup || dataCard?.comparison
            ? (dataCheck.outputColumns || []).map((c) => c.name)
            : testedColumns.length
            ? testedColumns.map((c) => c.name)
            : fields
    const drilldownTargets = useMemo(
        () => (active?.source ? draft.cards.filter((c) => c.id !== active.id && c.kind === 'table') : []),
        [active, draft.cards]
    )
    const drilldownSuggestion = useMemo(
        () => (active?.source && !active.drilldown ? suggestDrilldown(draft, active) : null),
        [active, draft]
    )
    const selectedRows = active?.source ? display(active)?.rows || [] : []
    const saveSource = async () => {
        try {
            await client.put('/dashflows/designer-settings', preferences)
            configure(null)
            notify('Workspace default saved for new dashboards.')
            open('')
        } catch (e) {
            fail(explain(e))
        }
    }
    if (!small)
        for (const s of pageSlots)
            nodes.push({
                id: 'pending-' + s.id,
                type: 'tile',
                position: { x: s.x, y: s.y },
                data: {
                    pending: s,
                    active: s.id === slot?.id,
                    busy: s.id === slot?.id ? busy : '',
                    onActivate: () => activate(s),
                    onRemove: () => removeSlot(s.id)
                },
                selectable: false,
                draggable: false
            })
    if (queryDropHint && editing) {
        nodes.push({
            id: '__query_drop_hint__',
            type: 'tile',
            position: { x: queryDropHint.x, y: queryDropHint.y },
            data: { dropHint: queryDropHint },
            selectable: false,
            draggable: false
        })
    }
    const board = (
        <div
            ref={workRef}
            className='vs-work'
            onDrop={drop}
            onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget)) setQueryDropHint(null)
            }}
            onDragOver={(e) => {
                e.preventDefault()
                e.dataTransfer.dropEffect = 'copy'
                if (editing && flow.current && e.dataTransfer.types?.includes('application/x-dashflow-query')) {
                    const pt = flow.current.screenToFlowPosition({ x: e.clientX, y: e.clientY })
                    const nextX = snap(pt.x)
                    const nextY = snap(pt.y)
                    setQueryDropHint((prev) =>
                        prev && prev.x === nextX && prev.y === nextY ? prev : { x: nextX, y: nextY, width: 360, height: 448 }
                    )
                }
            }}
        >
            {small || (effectiveReading && !editing) ? (
                <div key={page} className={small ? 'vs-stack' : 'vs-stack vs-reading'}>
                    {nodes
                        .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)
                        .map((n) => (
                            <div
                                key={n.id}
                                data-block={!!n.data.block}
                                data-wide={
                                    !!n.data.block ||
                                    n.data.card?.kind === 'table' ||
                                    n.data.card?.size === 'full' ||
                                    n.data.card?.width > 540
                                }
                            >
                                <Tile
                                    data={{
                                        ...(editing ? n.data : { ...n.data, sample: n.data.snapshot ? undefined : n.data.sample }),
                                        readingView: !small
                                    }}
                                />
                                {n.data.block && editing && (
                                    <button onClick={() => inspectCard(n.data.block)}>Edit {n.data.block.kind}</button>
                                )}
                            </div>
                        ))}
                </div>
            ) : (
                <ReactFlow
                    key={page}
                    nodeTypes={nodeTypes}
                    nodes={nodes}
                    edges={[]}
                    onInit={(v) => {
                        flow.current = v
                        if (items.length) fit()
                    }}
                    defaultViewport={{ x: 36, y: 44, zoom: 1 }}
                    snapToGrid
                    snapGrid={[16, 16]}
                    nodesDraggable={editing && !busy}
                    nodesConnectable={false}
                    elementsSelectable={editing && !busy}
                    deleteKeyCode={null}
                    nodesFocusable={false}
                    minZoom={activeMinZoom}
                    maxZoom={1.5}
                    onNodesChange={(changes) => {
                        const moved = changes.filter((c) => c.type === 'position' && c.position)
                        if (moved.length) setDrag((old) => ({ ...old, ...Object.fromEntries(moved.map((c) => [c.id, c.position])) }))
                        const toggles = changes.filter((c) => c.type === 'select')
                        if (toggles.length)
                            select((old) => {
                                const next = new Set(old)
                                for (const c of toggles) c.selected ? next.add(c.id) : next.delete(c.id)
                                return [...next]
                            })
                    }}
                    onNodeClick={(e, node) => {
                        if (
                            !node.data.pending &&
                            editing &&
                            !busy &&
                            !e.target.closest('button') &&
                            !e.metaKey &&
                            !e.ctrlKey &&
                            !e.shiftKey
                        )
                            inspectCard(items.find((c) => c.id === node.id))
                    }}
                    onNodeDragStop={(_e, n, all) => commitDrag(all?.length ? all : [n])}
                    onSelectionDragStop={(_e, nodes) => commitDrag(nodes)}
                    onPaneClick={() => {
                        open('')
                        select([])
                    }}
                    proOptions={{ hideAttribution: true }}
                >
                    {editing && <Background gap={20} size={1.3} color='var(--vs-dot)' />}
                    <Controls showInteractive={false} />
                </ReactFlow>
            )}
            {!items.length && !pageSlots.length && !replaceSlot && !busy && !reply.turn && editing && (
                <CanvasStart
                    noSources={!sources.length}
                    onLayout={sources.length || canFile ? startLayout : undefined}
                    onFile={startFile}
                    onDatabase={startFile && onDatabase ? () => onDatabase(draft.harness) : undefined}
                    onReview={(review) => {
                        ask(review.question)
                        setStarter(review)
                        if (!source) open('source')
                        else prompt.current?.focus()
                    }}
                    onExample={(kind, text) => {
                        add(componentFor(kind))
                        ask(text)
                        prompt.current?.focus()
                    }}
                />
            )}
            {editing && selected.length > 1 && (
                <div className='vs-selection'>
                    {selected.length} selected{' '}
                    <button
                        onClick={() =>
                            edit(selected, (c) => ({ ...c, x: Math.min(...items.filter((i) => selected.includes(i.id)).map((i) => i.x)) }))
                        }
                    >
                        Align left
                    </button>
                    <button
                        onClick={() =>
                            edit(selected, (c) => ({ ...c, y: Math.min(...items.filter((i) => selected.includes(i.id)).map((i) => i.y)) }))
                        }
                    >
                        Align top
                    </button>
                </div>
            )}
        </div>
    )
    return (
        <main
            className={'df-root df-command vs' + (railResizing ? ' is-rail-resizing' : '')}
            data-df-theme={draft.theme || 'cuttlely'}
            style={draft.theme === 'brand' ? { '--df-accent': draft.accent } : undefined}
        >
            <div className='vs-top'>
                {!publicLink && (
                    <AppLink
                        aria-label='Back to Dashflows'
                        title='Back to Dashflows'
                        to={record || published ? '/dashflows?dashboards=1' : '/workspace/grasp'}
                        reloadWhenPathnameDiffersFrom={record && !published ? url(record.id) : undefined}
                        onClick={confirmExit}
                    >
                        <IconArrowLeft size={19} />
                    </AppLink>
                )}
                <div className='vs-name'>
                    <small>GRASP &nbsp; / &nbsp; {published ? 'DASHBOARD' : preview ? 'PREVIEW' : 'DASHFLOWS'}</small>
                    {editing ? (
                        <input
                            aria-label='Dashboard title'
                            maxLength={120}
                            disabled={!!busy}
                            value={draft.title}
                            onChange={(e) => {
                                const latest = draftRef.current
                                update({ ...latest, title: e.target.value })
                            }}
                            onBlur={() => {
                                const latest = draftRef.current
                                if (!latest.title.trim()) update({ ...latest, title: 'Untitled dashboard' })
                            }}
                        />
                    ) : (
                        <strong>{draft.title}</strong>
                    )}
                </div>
                {editing && (
                    <>
                        <button className='vs-source' title='Choose which data this dashboard uses' onClick={() => open('source')}>
                            <IconDatabase size={15} />
                            {title} ▾
                        </button>
                        <span className='vs-save' role='status'>
                            {problem
                                ? 'Save needs attention'
                                : phase ||
                                  (!draft.harness
                                      ? sources.length
                                          ? 'Step 1 of 3 · Choose data'
                                          : ''
                                      : dirty
                                      ? 'Changes pending'
                                      : record
                                      ? draft.visibility === 'personal'
                                          ? 'Private draft saved'
                                          : 'Team draft saved'
                                      : 'Private draft')}
                        </span>
                        <button aria-label='Undo' title='Undo' disabled={!history.past.length || !!busy} onClick={() => undo(true)}>
                            <IconArrowBackUp />
                        </button>
                        <button aria-label='Redo' title='Redo' disabled={!history.future.length || !!busy} onClick={() => undo(false)}>
                            <IconArrowForwardUp />
                        </button>
                        <button
                            aria-label='Refresh data'
                            title='Refresh data'
                            disabled={blocked || !record || !allSources}
                            onClick={state.refresh}
                        >
                            <IconRefresh size={18} />
                        </button>
                        <button aria-label='Settings' title='Settings' onClick={() => open('settings')}>
                            <IconAdjustments size={18} />
                        </button>
                    </>
                )}
                {!published && (
                    <button
                        onClick={() => {
                            reset()
                            setReadingOverride(null)
                            toggle(!preview)
                            fit()
                        }}
                        disabled={!!busy}
                    >
                        <IconEye size={16} />
                        {preview ? 'Edit dashboard' : 'Preview'}
                    </button>
                )}
                {editing && canPublish && (
                    <button className='vs-primary' disabled={!record || !!busy} onClick={() => open('share')}>
                        Publish
                    </button>
                )}
            </div>
            <nav className='vs-pages' aria-label='Dashboard controls and pages'>
                {published && !publicLink && (
                    <FilterBar
                        controller={filteredView}
                        cards={draft.cards}
                        onReload={() => {
                            void client
                                .get(url(record.id) + '/published')
                                .then(({ data }) => state.adoptSaved(data))
                                .catch((e) => fail(explain(e)))
                        }}
                    />
                )}
                {record?.published && (
                    <small>
                        {record.publicationInteractive || record.publicationId ? 'Interactive publication' : 'Frozen publication'}
                    </small>
                )}
                <div className='vs-toolbar-row'>
                    <div className='vs-toolbar-left'>
                        {editing && (
                            <button type='button' aria-label='Components' aria-expanded={library} onClick={() => expand(!library)}>
                                <IconLayoutGrid size={15} />
                                Components
                            </button>
                        )}
                        {!editing && !small && (
                            <button type='button' onClick={() => setReadingOverride(!effectiveReading)}>
                                <IconLayoutGrid size={15} />
                                {effectiveReading
                                    ? autoReading && readingOverride === null && !published
                                        ? 'Canvas view (auto-fit: Reading)'
                                        : 'Canvas view'
                                    : 'Reading view'}
                            </button>
                        )}
                        {canBrief && (
                            <button type='button' className='vs-brief-open' disabled={!!busy} onClick={() => showBrief(true)}>
                                <IconNotes size={16} />
                                Meeting brief
                            </button>
                        )}
                        <div className='vs-pages-menu-wrap' ref={pagesMenuRef}>
                            <button
                                type='button'
                                className='vs-pages-trigger'
                                aria-haspopup='menu'
                                aria-expanded={pagesMenuOpen}
                                disabled={!!busy}
                                onClick={() => {
                                    setPagesMenuOpen((prev) => !prev)
                                    setPageQuery('')
                                }}
                            >
                                Pages · {pageIndex + 1}/{pages.length}
                                <IconChevronDown size={14} />
                            </button>
                            {pagesMenuOpen && (
                                <div className='vs-pages-menu' role='menu' aria-label='Dashboard pages'>
                                    {pages.length > 10 && (
                                        <input
                                            type='search'
                                            className='vs-pages-filter'
                                            aria-label='Filter pages'
                                            placeholder='Filter pages…'
                                            value={pageQuery}
                                            onChange={(e) => setPageQuery(e.target.value)}
                                        />
                                    )}
                                    <div className='vs-pages-list'>
                                        {pages
                                            .map((p, idx) => ({ p, idx, count: pageCardCounts.get(p) || 0 }))
                                            .filter(
                                                ({ p }) => !pageQuery.trim() || p.toLowerCase().includes(pageQuery.trim().toLowerCase())
                                            )
                                            .map(({ p, idx, count }) => (
                                                <button
                                                    key={p}
                                                    type='button'
                                                    role='menuitem'
                                                    aria-current={page === p ? 'page' : undefined}
                                                    onClick={() => {
                                                        go(p)
                                                        reset()
                                                        setPagesMenuOpen(false)
                                                        setPageQuery('')
                                                    }}
                                                >
                                                    <span className='vs-page-index'>{idx + 1}</span>
                                                    <span className='vs-page-title'>{p}</span>
                                                    <span className='vs-page-count'>
                                                        {count} {count === 1 ? 'card' : 'cards'}
                                                    </span>
                                                </button>
                                            ))}
                                    </div>
                                </div>
                            )}
                        </div>
                        {pages.length > 1 && (
                            <div className='vs-page-steppers'>
                                <button
                                    type='button'
                                    aria-label='Previous dashboard page'
                                    disabled={!!busy || pageIndex <= 0}
                                    onClick={() => {
                                        go(pages[pageIndex - 1])
                                        reset()
                                    }}
                                >
                                    <IconChevronLeft size={15} />
                                </button>
                                <button
                                    type='button'
                                    aria-label='Next dashboard page'
                                    disabled={!!busy || pageIndex >= pages.length - 1}
                                    onClick={() => {
                                        go(pages[pageIndex + 1])
                                        reset()
                                    }}
                                >
                                    <IconChevronRight size={15} />
                                </button>
                            </div>
                        )}
                    </div>
                    <div className='vs-toolbar-right'>
                        {editing && (
                            <>
                                <button
                                    type='button'
                                    disabled={!!busy || pages.length >= MAX_PAGES}
                                    onClick={() => {
                                        go('Page ' + (pages.length + 1))
                                        reset()
                                    }}
                                >
                                    + Page
                                </button>
                                <button
                                    type='button'
                                    disabled={!!busy || !items.length}
                                    onClick={() => {
                                        const latest = draftRef.current
                                        const arranged = arrange(latest.cards, page)
                                        const nextDraft = { ...latest, cards: arranged }
                                        update(nextDraft)
                                        keepSlotsClear(nextDraft, page)
                                        fit()
                                    }}
                                >
                                    Tidy layout
                                </button>
                                <button type='button' onClick={() => open('recent')}>
                                    My dashboards
                                </button>
                            </>
                        )}
                        {Object.entries(filters).map(([key, value]) => (
                            <button type='button' key={key} onClick={() => filter({})}>
                                {key} · {value} ×
                            </button>
                        ))}
                        {safeLinks.length > 0 && safeLinks.length <= 3 && (
                            <div className='vs-related-links' aria-label='Related dashboards'>
                                {safeLinks.map((item, idx) => {
                                    const external = item.url.startsWith('https://')
                                    return (
                                        <a
                                            key={item.url + ':' + idx}
                                            href={item.url}
                                            title={item.description || item.label}
                                            target={external ? '_blank' : undefined}
                                            rel={external ? 'noopener noreferrer' : undefined}
                                        >
                                            {item.label}
                                        </a>
                                    )
                                })}
                            </div>
                        )}
                        {safeLinks.length > 3 && (
                            <div className='vs-pages-menu-wrap'>
                                <button
                                    type='button'
                                    className='vs-pages-trigger'
                                    aria-haspopup='menu'
                                    aria-expanded={linksMenuOpen}
                                    onClick={() => setLinksMenuOpen((prev) => !prev)}
                                >
                                    Related dashboards ({safeLinks.length})
                                    <IconChevronDown size={14} />
                                </button>
                                {linksMenuOpen && (
                                    <div className='vs-pages-menu' role='menu' aria-label='Related dashboards'>
                                        {safeLinks.map((item, idx) => {
                                            const external = item.url.startsWith('https://')
                                            return (
                                                <a
                                                    key={item.url + ':' + idx}
                                                    role='menuitem'
                                                    className='vs-related-menu-item'
                                                    href={item.url}
                                                    title={item.description || item.label}
                                                    target={external ? '_blank' : undefined}
                                                    rel={external ? 'noopener noreferrer' : undefined}
                                                    onClick={() => setLinksMenuOpen(false)}
                                                >
                                                    <span>{item.label}</span>
                                                    {item.description && <small>{item.description}</small>}
                                                </a>
                                            )
                                        })}
                                    </div>
                                )}
                            </div>
                        )}
                        {record?.snapshot?.refreshedAt && (
                            <small>Snapshot · {new Date(record.snapshot.refreshedAt).toLocaleString()}</small>
                        )}
                    </div>
                </div>
                <div className='vs-page-tabs' data-compact={pages.length > 8 ? 'true' : undefined}>
                    {visiblePages.map((p) => (
                        <button
                            type='button'
                            key={p}
                            title={p}
                            aria-current={page === p}
                            disabled={!!busy}
                            onClick={() => {
                                go(p)
                                reset()
                            }}
                        >
                            {p}
                        </button>
                    ))}
                </div>
            </nav>
            <div className='vs-body' ref={bodyRef}>
                {editing && library && (
                    <div
                        className={'vs-library-wrap' + (railWide ? ' vs-rail-wide' : '')}
                        style={{ '--vs-rail-width': effectiveRailWidth + 'px' }}
                    >
                        <StudioLibrary
                            needsData={!draft.harness && !draft.cards.length && !draft.blocks?.length}
                            onChooseData={() => open('source')}
                            onStartFile={startFile}
                            disabled={!!busy}
                            onAdd={add}
                            storageKey={'grasp-favorites:' + workspaceId + ':' + user}
                            rail={{
                                width: effectiveRailWidth,
                                wide: railWide,
                                canExpand: canExpandRail,
                                onToggleWide: toggleWideRail,
                                onResetWidth: resetRailWidth
                            }}
                            queryPalette={
                                paletteAllowed
                                    ? {
                                          client,
                                          harness: draft.harness,
                                          harnesses: sources,
                                          locked: draft.cards.length > 0,
                                          onChangeHarness: (nextHarness) => {
                                              const latest = draftRef.current
                                              if (latest.cards.length === 0) update({ ...latest, harness: nextHarness })
                                          },
                                          onPlace: (query, queryPreview, paramOverrides) =>
                                              placeQuery(query, queryPreview, null, paramOverrides),
                                          onQueriesLoaded: handleQueriesLoaded,
                                          disabled: !!busy,
                                          noRoom,
                                          editing,
                                          announcement: paletteAnnouncement
                                      }
                                    : undefined
                            }
                        />
                        {!small && (
                            <StudioRailResize
                                width={effectiveRailWidth}
                                min={RAIL_MIN}
                                max={maxRailWidth}
                                onPreview={setRailWidth}
                                onCommit={commitRailWidth}
                                onReset={resetRailWidth}
                                onDragStateChange={setRailResizing}
                            />
                        )}
                    </div>
                )}
                <div className='vs-center'>
                    {preview && !published && (problem || phase) && (
                        <div className='vs-message' role={problem ? 'alert' : 'status'}>
                            {problem || phase}
                            {problem && <button onClick={state.retry}>Retry</button>}
                        </div>
                    )}
                    {(editing ? error || problem || status : error) && (
                        <div role={problem || error ? 'alert' : 'status'} className='vs-message'>
                            {problem || error || status}
                            {!editing ? null : problem ? (
                                <button onClick={state.retry}>Retry</button>
                            ) : error && retryable ? (
                                <button disabled={!!busy} onClick={() => submit(false)}>
                                    Retry preview
                                </button>
                            ) : recovery ? (
                                <button disabled={!!busy} onClick={() => submit(true)}>
                                    Test &amp; save an approved team query
                                </button>
                            ) : status && history.past.length ? (
                                <button onClick={() => undo(true)}>Undo</button>
                            ) : null}
                            {!problem && (
                                <button
                                    aria-label='Dismiss'
                                    onClick={() => {
                                        fail('')
                                        notify('')
                                    }}
                                >
                                    ×
                                </button>
                            )}
                        </div>
                    )}
                    {fillDue && (
                        <div
                            className='vs-fill'
                            role={fillChoice ? 'group' : 'status'}
                            aria-label={fillChoice ? 'Fill this dashboard' : undefined}
                            data-testid='vs-fill'
                        >
                            {fillChoice ? (
                                <>
                                    <select
                                        aria-label='Dataset'
                                        value={fillChoice.key}
                                        disabled={!!busy}
                                        onChange={(e) => setFillKey(e.target.value)}
                                    >
                                        {candidates.map((q) => (
                                            <option key={q.key} value={q.key}>
                                                {q.title}
                                                {fillTitles.get(q.key) ? ' · ' + fillTitles.get(q.key) : ''}
                                            </option>
                                        ))}
                                    </select>
                                    <button type='button' className='vs-primary' disabled={!!busy} onClick={fillTemplate}>
                                        Fill this dashboard
                                    </button>
                                    <span>
                                        Fills the {fillSlots.length} {fillSlots.length === 1 ? 'empty box' : 'empty boxes'} from this
                                        dataset. You can still fill or change any box yourself.
                                    </span>
                                </>
                            ) : fillQueries === undefined ? (
                                'Looking for ready datasets…'
                            ) : (
                                <span>
                                    No ready dataset in this source yet. Fill a box by typing a question below
                                    {startFile ? (
                                        <>
                                            , or{' '}
                                            <button type='button' disabled={!!busy} onClick={startFile}>
                                                use sample data
                                            </button>
                                            .
                                        </>
                                    ) : (
                                        '.'
                                    )}
                                </span>
                            )}
                        </div>
                    )}
                    {editing && !problem && reply.turn && (
                        <div className='vs-clarification'>
                            <Clarification
                                reply={reply}
                                busy={!!busy}
                                onContinue={() => submit(false)}
                                onDismiss={() => {
                                    reply.clear()
                                    recover(null)
                                    fail('')
                                    prompt.current?.focus()
                                }}
                            />
                            {recovery && (
                                <button className='vs-primary' disabled={!!busy || reply.tooLong} onClick={() => submit(true)}>
                                    Test &amp; save an approved team query
                                </button>
                            )}
                        </div>
                    )}
                    {!editing && hasTableCards && record?.snapshot?.cards?.length > 0 && (
                        <div className='vs-global-filter' role='search' aria-label='Filter dashboard rows'>
                            <input
                                type='search'
                                aria-label='Search dashboard rows'
                                placeholder='Search rows across tables…'
                                value={globalSearchInput}
                                onChange={(e) => setGlobalSearchInput(e.target.value)}
                            />
                            {detectedFacets.map((facet) => (
                                <select
                                    key={facet.key}
                                    aria-label={facet.label}
                                    value={globalFacets[facet.key] || ''}
                                    onChange={(e) => setGlobalFacets((prev) => ({ ...prev, [facet.key]: e.target.value }))}
                                >
                                    <option value=''>All {facet.label}</option>
                                    {facet.options.map((opt) => (
                                        <option key={opt} value={opt}>
                                            {opt}
                                        </option>
                                    ))}
                                </select>
                            ))}
                            {globalFilterActive && (
                                <>
                                    <span className='vs-global-filter-count' role='status'>
                                        {globalMatchedRows} of {globalTotalRows} rows · KPIs reflect full snapshot
                                    </span>
                                    <button
                                        type='button'
                                        onClick={() => {
                                            setGlobalSearchInput('')
                                            setGlobalQuery('')
                                            setGlobalFacets({})
                                        }}
                                    >
                                        Clear
                                    </button>
                                </>
                            )}
                        </div>
                    )}
                    {board}
                    {editing && (
                        <form
                            className='vs-ask'
                            onSubmit={(e) => {
                                e.preventDefault()
                                submit(false)
                            }}
                        >
                            {starter && !busy && !reply.turn && (
                                <div>
                                    <b>{starter.name}</b>
                                    <span>Edit the question or choose Build to check the data.</span>
                                    <button type='button' aria-label='Clear starter' onClick={reset}>
                                        ×
                                    </button>
                                </div>
                            )}
                            {small && pageSlots.length > 0 && (
                                <div role='list' aria-label='Chart boxes'>
                                    {pageSlots.map((s) => (
                                        <span role='listitem' key={s.id}>
                                            <button
                                                type='button'
                                                aria-pressed={s.id === slot?.id}
                                                disabled={!!busy}
                                                onClick={() => activate(s)}
                                            >
                                                {s.label}
                                            </button>
                                            <button
                                                type='button'
                                                aria-label={'Remove ' + s.label + ' box'}
                                                disabled={!!busy}
                                                onClick={() => removeSlot(s.id)}
                                            >
                                                ×
                                            </button>
                                        </span>
                                    ))}
                                </div>
                            )}
                            {slot && (
                                <div>
                                    <b>
                                        {slot.replace ? 'Edit · ' : ''}
                                        {slot.label}
                                    </b>
                                    <span>
                                        {slot.hint ||
                                            {
                                                table: 'Ask for a list and the details you need',
                                                metric: 'Ask for one total or a count',
                                                trend: 'Choose a measure and a time period',
                                                donut: 'Ask for a total split into groups'
                                            }[slot.kind] ||
                                            'Ask for one metric and a breakdown'}
                                    </span>
                                    <button
                                        type='button'
                                        aria-label='Remove chart choice'
                                        disabled={!!busy}
                                        onClick={() => {
                                            if (replaceSlot) {
                                                setReplaceSlot(null)
                                                ask(question)
                                            } else removeSlot(slot.id)
                                            prompt.current?.focus()
                                        }}
                                    >
                                        ×
                                    </button>
                                </div>
                            )}
                            {busy && (
                                <div role='status'>
                                    <progress />
                                    <span>{busy}…</span>
                                    <span aria-hidden='true'>{elapsed}s</span>
                                    {elapsed >= 20 && <span>Still waiting for the source. You can cancel and keep your question.</span>}
                                    <button type='button' onClick={() => request.current?.abort()}>
                                        Cancel
                                    </button>
                                </div>
                            )}
                            <label>
                                <IconSparkles size={21} />
                                <textarea
                                    rows={Math.min(
                                        5,
                                        Math.max(
                                            1,
                                            question
                                                .split('\n')
                                                .reduce((n, line) => n + Math.max(1, Math.ceil(line.length / (small ? 32 : 72))), 0)
                                        )
                                    )}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                                            e.preventDefault()
                                            submit(false)
                                        }
                                    }}
                                    aria-label='Ask Grasp'
                                    ref={prompt}
                                    disabled={!!busy}
                                    maxLength={1800}
                                    value={question}
                                    onChange={(e) => ask(e.target.value)}
                                    placeholder={
                                        slot
                                            ? 'e.g. Revenue at risk by region'
                                            : allSources
                                            ? 'Ask for another chart or describe a change…'
                                            : 'Describe your dashboard…'
                                    }
                                />
                                <button className='vs-primary' aria-label='Build' disabled={!!busy || !question.trim() || reply.blocked}>
                                    {small ? null : 'Build'} <IconArrowUp size={19} />
                                </button>
                            </label>
                        </form>
                    )}
                </div>
                {editing && panel === 'filters' && (
                    <FilterEditor
                        client={client}
                        record={record}
                        definition={draft}
                        dirty={dirty || staging.stagedData.size > 0}
                        saving={!!phase || working}
                        onChange={update}
                        onSaved={state.adoptSaved}
                        onClose={() => open('')}
                        Card={Card}
                    />
                )}
                {editing && panel === 'share' && record && (
                    <StudioShare
                        {...{ client, canShare, record, setRecord, adoptPublished, ready }}
                        onRefresh={state.refresh}
                        onClose={() => open('')}
                    />
                )}
                {editing && panel && panel !== 'share' && panel !== 'filters' && (panel !== 'inspect' || active) && (
                    <aside className='vs-panel' ref={panelRef}>
                        <header>
                            {
                                { source: 'Data source', inspect: 'Edit element', settings: 'Dashboard settings', recent: 'My dashboards' }[
                                    panel
                                ]
                            }
                            <button aria-label='Close panel' onClick={() => open('')}>
                                ×
                            </button>
                        </header>
                        {panel === 'recent' && (
                            <>
                                {record && (
                                    <AppLink to='/dashflows' reloadWhenPathnameDiffersFrom={url(record.id)} onClick={confirmExit}>
                                        + New dashboard
                                    </AppLink>
                                )}
                                {dashboards.map((r) => (
                                    <AppLink key={r.id} to={url(r.id)} onClick={confirmExit}>
                                        {r.definition.title}
                                    </AppLink>
                                ))}
                                <a href='/dashflows?advanced=1'>Import or use a spreadsheet</a>
                            </>
                        )}
                        {panel === 'source' && (
                            <>
                                <p>
                                    {draft.cards.length
                                        ? 'Bound charts keep their source. Start a new dashboard to use another source.'
                                        : 'Choose which workspace data to ask about.'}
                                </p>
                                {sources.map((s) => (
                                    <button
                                        key={s.name}
                                        disabled={!!busy || !!draft.cards.length}
                                        aria-pressed={s.name === draft.harness}
                                        onClick={() => {
                                            const latest = draftRef.current
                                            update({ ...latest, harness: s.name })
                                            open('')
                                            prompt.current?.focus()
                                        }}
                                    >
                                        {s.label || s.name}
                                        {s.isDefault ? ' · Default' : ''}
                                        {s.description && <small>{s.description}</small>}
                                    </button>
                                ))}
                                {!sources.length && (
                                    <p>No shared source is available. Ask a workspace owner to publish one, or use a spreadsheet.</p>
                                )}
                                {manage && source && (
                                    <>
                                        <button
                                            onClick={() =>
                                                configure({ name: source.name, label: title, description: source.description || '' })
                                            }
                                        >
                                            Set workspace default
                                        </button>
                                        {preferences && (
                                            <>
                                                <label>
                                                    Friendly name
                                                    <input
                                                        value={preferences.label}
                                                        maxLength={80}
                                                        onChange={(e) => configure({ ...preferences, label: e.target.value })}
                                                    />
                                                </label>
                                                <label>
                                                    Description
                                                    <input
                                                        value={preferences.description}
                                                        maxLength={300}
                                                        onChange={(e) => configure({ ...preferences, description: e.target.value })}
                                                    />
                                                </label>
                                                <button onClick={saveSource}>Save workspace default</button>
                                            </>
                                        )}
                                    </>
                                )}
                                {startFile ? (
                                    <button type='button' onClick={startFile}>
                                        Use a spreadsheet or sample data
                                    </button>
                                ) : (
                                    <a href='/dashflows?advanced=1'>Use a spreadsheet or import</a>
                                )}
                            </>
                        )}
                        {panel === 'settings' && (
                            <button onClick={() => open('filters')} disabled={draft.harness?.startsWith('upload:')}>
                                Dashboard filters
                            </button>
                        )}
                        {panel === 'settings' && (
                            <>
                                <label>
                                    Theme
                                    <select
                                        value={draft.theme || 'cuttlely'}
                                        onChange={(e) =>
                                            update({
                                                ...draftRef.current,
                                                theme: e.target.value,
                                                accent: e.target.value === 'brand' ? draftRef.current.accent || '#845ce4' : undefined
                                            })
                                        }
                                    >
                                        {Object.entries(typeOptions).map(([id, label]) => (
                                            <option value={id} key={id}>
                                                {label}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                                {draft.theme === 'brand' && (
                                    <input
                                        aria-label='Accent color'
                                        type='color'
                                        value={draft.accent}
                                        onChange={(e) => {
                                            const latest = draftRef.current
                                            update({ ...latest, accent: e.target.value })
                                        }}
                                    />
                                )}
                                <label>
                                    Meeting brief style
                                    <select
                                        value={draft.briefStyle || 'dark'}
                                        onChange={(e) => {
                                            const latest = draftRef.current
                                            update({ ...latest, briefStyle: e.target.value })
                                        }}
                                    >
                                        <option value='dark'>Dark</option>
                                        <option value='light'>Light</option>
                                    </select>
                                </label>
                                <div className='vs-links-editor'>
                                    <strong>Related dashboards ({(draft.links || []).length}/8)</strong>
                                    {(draft.links || []).map((item, idx) => (
                                        <div className='vs-link-row' key={item.url + ':' + idx}>
                                            <span>
                                                {item.label} <small>{item.url}</small>
                                            </span>
                                            <button
                                                type='button'
                                                aria-label={'Remove link ' + item.label}
                                                onClick={() => {
                                                    const latest = draftRef.current
                                                    const nextLinks = (latest.links || []).filter((_, i) => i !== idx)
                                                    update({ ...latest, links: nextLinks.length ? nextLinks : undefined })
                                                }}
                                            >
                                                ×
                                            </button>
                                        </div>
                                    ))}
                                    {(draft.links || []).length < 8 && (
                                        <div className='vs-link-add'>
                                            <input
                                                aria-label='Related dashboard label'
                                                placeholder='Label (max 60 chars)'
                                                maxLength={60}
                                                value={newLinkLabel}
                                                onChange={(e) => {
                                                    setNewLinkLabel(e.target.value)
                                                    setLinkError('')
                                                }}
                                            />
                                            <input
                                                aria-label='Related dashboard URL'
                                                placeholder='/dashboards/... or https://...'
                                                maxLength={512}
                                                value={newLinkUrl}
                                                onChange={(e) => {
                                                    setNewLinkUrl(e.target.value)
                                                    setLinkError('')
                                                }}
                                            />
                                            <input
                                                aria-label='Related dashboard description'
                                                placeholder='Optional description'
                                                maxLength={160}
                                                value={newLinkDesc}
                                                onChange={(e) => setNewLinkDesc(e.target.value)}
                                            />
                                            {linkError && <small role='alert'>{linkError}</small>}
                                            <button
                                                type='button'
                                                onClick={() => {
                                                    const label = newLinkLabel.trim()
                                                    const linkUrl = newLinkUrl.trim()
                                                    const description = newLinkDesc.trim()
                                                    if (!label) return setLinkError('Enter a link label.')
                                                    if (!isSafeDashboardLinkUrl(linkUrl))
                                                        return setLinkError('Use a /dashboards/... path or an https:// URL.')
                                                    const latest = draftRef.current
                                                    const nextLinks = [
                                                        ...(latest.links || []),
                                                        { label, url: linkUrl, ...(description ? { description } : {}) }
                                                    ]
                                                    update({ ...latest, links: nextLinks })
                                                    setNewLinkLabel('')
                                                    setNewLinkUrl('')
                                                    setNewLinkDesc('')
                                                    setLinkError('')
                                                }}
                                            >
                                                Add link
                                            </button>
                                        </div>
                                    )}
                                </div>
                                <p>Shift-drag to select several charts. Drag the top edge to move one. Resize from the bottom right.</p>
                                <a href='/dashflows?advanced=1'>Upload data or import a dashboard</a>
                                {authorSql && (
                                    <AppLink to={'/dashflows-sql?harness=' + encodeURIComponent(draft.harness)} onClick={confirmExit}>
                                        SQL datasets
                                    </AppLink>
                                )}
                            </>
                        )}
                        {panel === 'inspect' && active && (
                            <>
                                {active.source && (
                                    <nav>
                                        {['Ask AI', 'Appearance', 'Data', 'Advanced'].map((t) => (
                                            <button key={t} aria-pressed={t === tab} onClick={() => show(t)}>
                                                {t}
                                            </button>
                                        ))}
                                    </nav>
                                )}
                                {!active.source || tab === 'Appearance' ? (
                                    <>
                                        {active.kind !== 'divider' && (
                                            <label>
                                                {active.source ? 'Title' : active.kind === 'image' ? 'Image description' : 'Text'}
                                                <input
                                                    maxLength={active.source ? 120 : 1000}
                                                    value={active.source ? active.title : active.text}
                                                    onChange={(e) => patch(active, { [active.source ? 'title' : 'text']: e.target.value })}
                                                />
                                            </label>
                                        )}
                                        {active.source && (
                                            <DisplaySettings
                                                key={active.id}
                                                card={active}
                                                snapshot={display(active)}
                                                onChange={(formats) => patch(active, { formats })}
                                            />
                                        )}
                                        {active.source && (
                                            <label>
                                                Chart type
                                                <select
                                                    value={cardTypeValue(active)}
                                                    onChange={(e) => {
                                                        const next = applyCardType(active, e.target.value)
                                                        const nextKind = next.kind
                                                        const defaults = testedColumns.length
                                                            ? inferCard(
                                                                  { ...activeSourceMeta, columns: testedColumns },
                                                                  samples[active.id] || null,
                                                                  nextKind
                                                              )
                                                            : null
                                                        const nextPatch = {
                                                            kind: nextKind,
                                                            view: next.view,
                                                            ...(!['table', 'bar', 'donut', 'trend', 'stacked'].includes(nextKind)
                                                                ? { drilldown: undefined }
                                                                : {}),
                                                            ...(nextKind !== 'stacked' ? { seriesField: undefined } : {})
                                                        }
                                                        if (defaults) {
                                                            if (nextKind === 'table') {
                                                                nextPatch.valueField = ''
                                                                nextPatch.labelField = ''
                                                                if (!active.columns?.length && defaults.columns?.length) {
                                                                    nextPatch.columns = defaults.columns
                                                                }
                                                            } else {
                                                                if (!active.valueField && defaults.valueField)
                                                                    nextPatch.valueField = defaults.valueField
                                                                if (nextKind === 'metric') {
                                                                    nextPatch.labelField = ''
                                                                } else if (!active.labelField && defaults.labelField) {
                                                                    nextPatch.labelField = defaults.labelField
                                                                }
                                                                if (nextKind === 'stacked' && !active.seriesField && defaults.seriesField) {
                                                                    nextPatch.seriesField = defaults.seriesField
                                                                }
                                                            }
                                                        }
                                                        patch(active, nextPatch)
                                                    }}
                                                >
                                                    {Object.entries(chartLabels)
                                                        .filter(([k]) => {
                                                            if (active.kind === k) return true
                                                            if (
                                                                ['bar', 'donut', 'trend', 'pipeline'].includes(active.kind) &&
                                                                ['bar', 'donut', 'trend', 'pipeline'].includes(k)
                                                            )
                                                                return true
                                                            if (
                                                                testedColumns.length > 0 &&
                                                                supportedKindsForColumns(testedColumns).includes(k)
                                                            )
                                                                return true
                                                            return false
                                                        })
                                                        .flatMap(([k, v]) => [
                                                            <option key={k} value={'kind:' + k}>
                                                                {v}
                                                            </option>,
                                                            ...Object.entries(views)
                                                                .filter(([, variant]) => variant[0] === k)
                                                                .map(([key, variant]) => (
                                                                    <option key={key} value={'view:' + key}>
                                                                        {'\u00a0\u00a0' + variant[1]}
                                                                    </option>
                                                                ))
                                                        ])}
                                                </select>
                                            </label>
                                        )}
                                        {views[active.view] &&
                                            active.kind === 'metric' &&
                                            (active.view === 'countdown' ? (
                                                <label>
                                                    Target date
                                                    <input
                                                        type='date'
                                                        value={active.due || ''}
                                                        onChange={(e) => patch(active, { due: e.target.value || undefined })}
                                                    />
                                                </label>
                                            ) : (
                                                <label>
                                                    Target
                                                    <input
                                                        type='number'
                                                        value={active.target ?? ''}
                                                        onChange={(e) =>
                                                            patch(active, {
                                                                target: e.target.value === '' ? undefined : Number(e.target.value)
                                                            })
                                                        }
                                                    />
                                                </label>
                                            ))}
                                        {['width', 'height'].map((k) => (
                                            <label key={k}>
                                                {k === 'width' ? 'Width' : 'Height'}
                                                <input
                                                    type='range'
                                                    min={active.source ? (k === 'width' ? 280 : 200) : k === 'width' ? 160 : 32}
                                                    max={k === 'width' ? 1200 : 960}
                                                    step='8'
                                                    value={active[k] || (k === 'width' ? 360 : 448)}
                                                    onChange={(e) =>
                                                        patch(active, {
                                                            [k]: Number(e.target.value),
                                                            [k === 'width' ? 'height' : 'width']:
                                                                active[k === 'width' ? 'height' : 'width'] || (k === 'width' ? 448 : 360)
                                                        })
                                                    }
                                                />
                                            </label>
                                        ))}
                                        <button onClick={() => duplicate(active)}>Duplicate</button>
                                        <button
                                            onClick={() => {
                                                edit([active.id], () => null)
                                                reset()
                                            }}
                                        >
                                            Remove
                                        </button>
                                    </>
                                ) : tab === 'Ask AI' ? (
                                    <>
                                        <p>Keep the current chart in place while checking a new question.</p>
                                        <button
                                            onClick={() => setSlot({ label: active.title, replace: active.id, x: active.x, y: active.y })}
                                        >
                                            Ask about this chart
                                        </button>
                                        <button
                                            onClick={() => {
                                                setSlot({
                                                    label: active.title,
                                                    replace: active.id,
                                                    x: active.x,
                                                    y: active.y,
                                                    kind: 'donut'
                                                })
                                                ask('Break that down by region')
                                            }}
                                        >
                                            Break down by region
                                        </button>
                                    </>
                                ) : tab === 'Data' ? (
                                    <>
                                        <p>Source · {activeSourceMeta?.displayName || activeSourceMeta?.name || dataCard.source}</p>
                                        <button
                                            type='button'
                                            onClick={(e) => e.currentTarget.nextElementSibling?.querySelector('input')?.focus()}
                                        >
                                            Change source
                                        </button>
                                        <SourcePicker
                                            client={client}
                                            harness={draft.harness}
                                            kind={dataCard.kind}
                                            card={dataCard}
                                            sources={draft.harness?.startsWith('upload:') ? paletteQueries[draft.harness] : undefined}
                                            onLoaded={(items) => setPaletteQueries((prev) => ({ ...prev, [draft.harness]: items }))}
                                            onChange={(next, previous) => {
                                                if (
                                                    previous &&
                                                    previous.hash === next.hash &&
                                                    (next.key === dataCard.source || next.aliasKeys?.includes(dataCard.source))
                                                )
                                                    return
                                                const result = reconcileCardForSource(dataCard, next, dataCard.kind, previous)
                                                setSourceNotices((prev) => ({ ...prev, [active.id]: result.cleared }))
                                                stageData(dataDifference(dataCard, result.card))
                                            }}
                                        />
                                        {!!sourceNotices[active.id]?.length && (
                                            <p role='status'>
                                                Cleared because the new source does not have them:{' '}
                                                {sourceNotices[active.id].map((item) => item.field).join(', ')}
                                            </p>
                                        )}
                                        <label>
                                            Scope
                                            <input
                                                maxLength={500}
                                                required
                                                value={dataCard.scope || ''}
                                                onChange={(e) => stageData({ scope: e.target.value })}
                                            />
                                        </label>
                                        {['valueField', 'labelField', 'seriesField']
                                            .filter(
                                                (slot) =>
                                                    slot === 'valueField' ||
                                                    (slot === 'labelField' &&
                                                        ['bar', 'trend', 'donut', 'scatter', 'pipeline', 'pivot', 'stacked'].includes(
                                                            dataCard.kind
                                                        )) ||
                                                    (slot === 'seriesField' && ['pivot', 'stacked'].includes(dataCard.kind))
                                            )
                                            .map((slot) => (
                                                <FieldSelect
                                                    key={slot}
                                                    card={dataCard}
                                                    slot={slot}
                                                    source={activeSourceMeta}
                                                    outputColumns={
                                                        dataCard.aggregateSql || dataCard.lookup || dataCard.comparison
                                                            ? dataCheck.outputColumns || []
                                                            : undefined
                                                    }
                                                    problems={dataCheck.problems}
                                                    onChange={(value) => stageData({ [slot]: value || undefined })}
                                                />
                                            ))}
                                        <ParamControls
                                            specs={activeSourceMeta?.params || []}
                                            params={dataCard.params || {}}
                                            problems={dataCheck.problems}
                                            onChange={(params) => {
                                                staging.invalid(active.id, '')
                                                stageData({ params })
                                            }}
                                        />
                                        <AdvancedCardData
                                            key={active.id + ':' + (staging.resets.get(active.id) || 0)}
                                            card={dataCard}
                                            specs={activeSourceMeta?.params}
                                            onChange={stageData}
                                            onInvalid={(message) => staging.invalid(active.id, message)}
                                        />
                                        {['bar', 'donut', 'trend', 'stacked', 'pipeline'].includes(dataCard.kind) && (
                                            <label>
                                                Sort
                                                <select
                                                    value={dataCard.sort || ''}
                                                    onChange={(e) => stageData({ sort: e.target.value || undefined })}
                                                >
                                                    <option value=''>Source order</option>
                                                    <option value='value-desc'>Value high→low</option>
                                                    <option value='value-asc'>Value low→high</option>
                                                </select>
                                            </label>
                                        )}
                                        {staging.stagedData.has(active.id) && (
                                            <div className='vs-staged-status'>
                                                <p role='status'>
                                                    {dataCheck.failed
                                                        ? 'Could not check this card.'
                                                        : dataCheck.pending
                                                        ? 'Checking card…'
                                                        : 'Not applied yet. Complete the marked fields.'}
                                                </p>
                                                {dataCheck.failed && (
                                                    <button type='button' onClick={staging.retry}>
                                                        Try again
                                                    </button>
                                                )}
                                                <button
                                                    type='button'
                                                    onClick={() => {
                                                        staging.discard(active.id, false, true)
                                                        setSourceNotices((prev) => ({ ...prev, [active.id]: [] }))
                                                    }}
                                                >
                                                    Discard changes
                                                </button>
                                            </div>
                                        )}
                                        {staging.issues.get(active.id) && <p role='alert'>{staging.issues.get(active.id)}</p>}
                                        {dataCheck.problems?.map((problem, index) => (
                                            <p role='alert' key={index}>
                                                {problem.message}
                                            </p>
                                        ))}
                                        {dataCheck.warnings?.map((warning, index) => (
                                            <p role='status' key={index}>
                                                {warning.message}
                                            </p>
                                        ))}
                                        {['table', 'bar', 'donut', 'trend', 'stacked'].includes(dataCard.kind) &&
                                            drilldownTargets.length > 0 && (
                                                <div className='vs-dd-control'>
                                                    <label>
                                                        Drill-down
                                                        <select
                                                            value={dataCard.drilldown?.cardId || ''}
                                                            onChange={(e) => {
                                                                const targetId = e.target.value
                                                                if (!targetId) {
                                                                    stageData({ drilldown: undefined })
                                                                    return
                                                                }
                                                                const target = drilldownTargets.find((c) => c.id === targetId)
                                                                if (!target) return
                                                                const matchField =
                                                                    dataCard.kind === 'table'
                                                                        ? dataCard.labelField ||
                                                                          dataCard.columns?.[0] ||
                                                                          inspectorFields[0] ||
                                                                          ''
                                                                        : dataCard.labelField || inspectorFields[0] || ''
                                                                const targetCols = target.columns || []
                                                                const detailField =
                                                                    targetCols.find((c) => c.toLowerCase() === matchField.toLowerCase()) ||
                                                                    targetCols[0] ||
                                                                    matchField
                                                                if (matchField && detailField) {
                                                                    stageData({
                                                                        drilldown: { cardId: target.id, matchField, detailField }
                                                                    })
                                                                }
                                                            }}
                                                        >
                                                            <option value=''>None</option>
                                                            {drilldownTargets.map((t) => (
                                                                <option key={t.id} value={t.id}>
                                                                    {t.title}
                                                                </option>
                                                            ))}
                                                        </select>
                                                    </label>
                                                    {drilldownSuggestion && (
                                                        <div className='vs-dd-suggest'>
                                                            <span>Link to detail table: {drilldownSuggestion.targetTitle}</span>
                                                            <button
                                                                type='button'
                                                                onClick={() =>
                                                                    stageData({
                                                                        drilldown: {
                                                                            cardId: drilldownSuggestion.cardId,
                                                                            matchField: drilldownSuggestion.matchField,
                                                                            detailField: drilldownSuggestion.detailField
                                                                        }
                                                                    })
                                                                }
                                                            >
                                                                Link
                                                            </button>
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        {dataCard.kind === 'table' && (
                                            <TableFields
                                                card={dataCard}
                                                source={activeSourceMeta}
                                                outputColumns={
                                                    dataCard.aggregateSql || dataCard.lookup || dataCard.comparison
                                                        ? dataCheck.outputColumns || []
                                                        : undefined
                                                }
                                                problems={dataCheck.problems}
                                                onChange={stageData}
                                            />
                                        )}
                                        <label>
                                            Link charts by
                                            <select
                                                value={dataCard.filterField || ''}
                                                onChange={(e) => stageData({ filterField: e.target.value || undefined })}
                                            >
                                                <option value=''>No shared filter</option>
                                                {fields.map((k) => (
                                                    <option key={k} value={k}>
                                                        {fieldLabel(k)}
                                                    </option>
                                                ))}
                                            </select>
                                        </label>
                                        {dataCard.filterField && (
                                            <label>
                                                Filter this view
                                                <select
                                                    value={filters[dataCard.filterField] || ''}
                                                    onChange={(e) => filter({ ...filters, [dataCard.filterField]: e.target.value })}
                                                >
                                                    <option value=''>All</option>
                                                    {[...new Set(selectedRows.map((row) => row[dataCard.filterField]))]
                                                        .filter((v) => v != null)
                                                        .map((v) => (
                                                            <option key={v}>{v}</option>
                                                        ))}
                                                </select>
                                            </label>
                                        )}
                                    </>
                                ) : (
                                    <p>Use the advanced editor for bindings, comparison periods, formulas and schedules.</p>
                                )}
                            </>
                        )}
                        {(panel === 'settings' || tab === 'Advanced') && !blocked && (
                            <>
                                <a href={advanced}>Open advanced editor</a>
                                {editing && !publicLink && !draft.harness?.startsWith('upload:') && (
                                    <a href={advanced + '&json=1'}>Edit dashboard JSON</a>
                                )}
                            </>
                        )}
                    </aside>
                )}
            </div>
            <input
                type='file'
                ref={image}
                hidden
                accept='image/jpeg,image/png,image/webp'
                onChange={(e) => {
                    const file = e.target.files[0]
                    e.target.value = ''
                    if (!file) return
                    if (file.size > 47000 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
                        return fail('Choose a PNG, JPEG or WebP smaller than 47 KB.')
                    const reader = new FileReader()
                    reader.onload = () => add({ block: 'image', src: reader.result }, image.current.position)
                    reader.readAsDataURL(file)
                }}
            />
            {canBrief && (
                <Drawer anchor='right' open={brief} onClose={() => showBrief(false)} sx={{ zIndex: 'modal' }}>
                    {brief && (
                        <MeetingBrief
                            nodes={nodes}
                            allPages={allPages}
                            page={page}
                            title={draft.title}
                            refreshedAt={record.snapshot.refreshedAt}
                            filters={filters}
                            theme={draft.briefStyle || 'dark'}
                            onClose={() => showBrief(false)}
                            onSelectPage={(nextPage) => {
                                if (nextPage && nextPage !== page) {
                                    go(nextPage)
                                    reset()
                                }
                            }}
                            onInspect={
                                displayOnly
                                    ? undefined
                                    : (item) => {
                                          showBrief(false)
                                          inspect(item)
                                      }
                            }
                        />
                    )}
                </Drawer>
            )}
            <Drawer anchor='right' open={!!evidence} onClose={() => inspect(null)} sx={{ zIndex: 'modal' }}>
                {evidence && !displayOnly && (
                    <EvidencePanel
                        key={`${evidence.card.id}:${evidence.row ?? 'all'}`}
                        evidence={evidence}
                        harness={draft.harness}
                        canRun={canRun}
                        publicToken={publicToken}
                        dashboard={{ definition: draft, snapshot: record?.snapshot }}
                        definition={draft}
                        detailSnapshots={detailSnapshots}
                        onClose={() => inspect(null)}
                    />
                )}
            </Drawer>
            {/* Browser Back inside the app is a router navigation, which beforeunload does not see. */}
            <RouterExitGuard
                message='You have unsaved dashboard changes that are not saved yet. Leave without them?'
                when={!published && !publicLink && dirty}
            />
        </main>
    )
}
VisualStudio.propTypes = {
    client: PropTypes.func.isRequired,
    sources: PropTypes.array,
    canShare: PropTypes.bool,
    canPublish: PropTypes.bool,
    canRun: PropTypes.bool,
    canExport: PropTypes.bool,
    manage: PropTypes.bool,
    authorSql: PropTypes.bool,
    published: PropTypes.bool,
    publicLink: PropTypes.bool,
    publicToken: PropTypes.string,
    Card: PropTypes.elementType,
    user: PropTypes.string,
    workspaceId: PropTypes.string,
    dashboards: PropTypes.array,
    intent: PropTypes.string,
    onFile: PropTypes.func,
    onDatabase: PropTypes.func,
    initial: PropTypes.object,
    definition: PropTypes.object
}
