import isEqual from 'lodash/isEqual'
import cloneDeep from 'lodash/cloneDeep'
import FilterBar, { FilterResultStatus } from './FilterBar'
import FilterEditor from './FilterEditor'
import InteractivePublish from './InteractivePublish'
import useFilteredView from './useFilteredView'
import { cardView, resolveCardSnapshot, pruneFilters, selectionLabels, labelText, EXPORT_SNAPSHOT_HELP } from './filterSelections'
import SourcePicker from './SourcePicker'
import ParamControls from './ParamControls'
import FieldSelect, { TableFields } from './FieldSelect'
import AdvancedCardData from './AdvancedCardData'
import DashflowDialogTheme from './DialogTheme'
import { exactParamsFromJson, reconcileCardForSource } from './paramControls'
import { findCatalogQueryByKey } from './queryPalette'
import DisplaySettings from './DisplaySettings'
import { MAX_CARDS, MAX_CARDS_PER_PAGE, MAX_PAGES } from './studio'
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import * as Router from 'react-router-dom'
import { UNSAFE_DataRouterContext } from 'react-router'
import { useSelector } from 'react-redux'
import ReactFlow, { Background, Controls } from 'reactflow'
import 'reactflow/dist/style.css'
import {
    Alert,
    Box,
    Button,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    Drawer,
    Menu,
    MenuItem,
    TextField,
    useMediaQuery
} from '@mui/material'
import {
    IconArrowLeft,
    IconArrowUpRight,
    IconChartBar,
    IconChartDots,
    IconChartDonut,
    IconChartLine,
    IconChartFunnel,
    IconDots,
    IconHash,
    IconLayoutDashboard,
    IconPlus,
    IconRefresh,
    IconSettings,
    IconShieldCheck,
    IconSparkles,
    IconTable
} from '@tabler/icons-react'
import PropTypes from 'prop-types'
import client from '@/api/client'
import { useAuth } from '@/hooks/useAuth'
import { useConfig } from '@/store/context/ConfigContext'
import { useWorkspaceUi } from '@/views/workspace-ui/preference'
import './dashflows.css'
import './studio.css'
import VisualStudio from './VisualStudio'
import { RouterExitGuard } from '@/utils/usePrompt'
import { DASHFLOW_QUERY_TIMEOUT_MS } from './requestLimits'
import BusinessView from './BusinessView'
import ReviewThread from './ReviewThread'
import ResizeHandle from './ResizeHandle'
import ReuseCards from './ReuseCards'
import {
    PAGE,
    arrange,
    cardPosition,
    cardFootprint,
    placeCards,
    keepOrMove,
    views,
    themes,
    designPage,
    cardTypeValue,
    applyCardType,
    cardTypeLabel
} from './business'
import { useDraftTools } from './useDraftTools'
import Briefing from './Briefing'
import PrepareSource from './PrepareSource'
import { dashSourceName, supremeCommandTemplate } from './supreme'
import EditWithAI from './EditWithAI'
import Attention from './Attention'
import FileDashboard from './FileDashboard'
import DatabaseGuide from './DatabaseGuide'
import DashboardLaunch from './DashboardLaunch'
import AssistedDashboard, { CardSample } from './AssistedDashboard'
import GuidedCard, { chartLabels } from './GuidedCard'
import LayoutImport from './LayoutImport'
import DashboardJson from './DashboardJson'
import PublishedDashboards from './PublishedDashboards'
import DashboardLibrary from './DashboardLibrary'
import ReaderScopes from './ReaderScopes'
import PeriodComparison from './PeriodComparison'
import MeasureBuilder from './MeasureBuilder'
import LookupBuilder from './LookupBuilder'
import SourceTable from './SourceTable'
import PublicUnlockCard from './PublicUnlockCard'
import EvidencePanel from './EvidencePanel'
import ExecutiveTooltip from './ExecutiveTooltip'
import { RANGE_OPTIONS, rangeDates } from './ranges'
import { filterCardSnapshot, selectPipelineView } from './cachedViews'
import RefreshStatus, { SaveStatus } from './RefreshStatus'
import { createDraft, saveExisting } from './draftSave'
import { displayValue, formatValue, reportTable, withUnits, inferRowGrain } from './presentation'
export { default as SourceTable } from './SourceTable'
import Chart from './Charts'
import GroupedChart from './GroupedChart'

const noFilterDescriptors = []
const blank = { title: 'Untitled dashboard', theme: 'cuttlely', harness: '', intervalSeconds: 0, cards: [] }
const cell = (v) => (v === null || v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v))
const date = (v) => (v ? new Date(v).toLocaleString() : 'Not refreshed')
const path = (id) => `/dashflows/${encodeURIComponent(id)}`
const useRouteChange = Router['use' + 'Nav' + 'igate']

function downloadFile(blob, name) {
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = name
    link.click()
    setTimeout(URL.revokeObjectURL.bind(URL, url), 1000)
}

/** Keep int8/numeric parameter edits as exact digit strings (no JS Number rounding). */
export function assignParamValue(params, name, value, _type) {
    const next = { ...params }
    if (value === '') delete next[name]
    else next[name] = value
    return next
}

export const REFRESH_OPTIONS = [
    { value: 0, label: 'On demand' },
    { value: 604800, label: 'Every week' }
]

export async function pollDashboard(
    fetchRecord,
    pause = () => new Promise((resolve) => setTimeout(resolve, 1000)),
    signal,
    onUpdate = () => {}
) {
    for (;;) {
        if (signal?.aborted) throw new DOMException('Refresh polling stopped.', 'AbortError')
        await pause()
        if (signal?.aborted) throw new DOMException('Refresh polling stopped.', 'AbortError')
        const { data } = await fetchRecord()
        if (signal?.aborted) throw new DOMException('Refresh polling stopped.', 'AbortError')
        onUpdate(data)
        if (!data.refreshing) return data
    }
}

const cardTypes = {
    metric: [IconHash, 'Key metric'],
    bar: [IconChartBar, 'Bar chart'],
    trend: [IconChartLine, 'Trend line'],
    donut: [IconChartDonut, 'Donut chart'],
    table: [IconTable, 'Evidence table'],
    pivot: [IconTable, 'Pivot table'],
    stacked: [IconChartBar, 'Stacked bars'],
    scatter: [IconChartDots, 'Scatter plot'],
    pipeline: [IconChartFunnel, 'Pipeline']
}

const bindingOf = (card) =>
    cloneDeep(
        Object.fromEntries(
            [
                'source',
                'hash',
                'params',
                'kind',
                'valueField',
                'labelField',
                'seriesField',
                'columns',
                'sort',
                'filterField',
                'aggregateSql',
                'lookup',
                'comparison',
                'rowsPath',
                'completePath',
                'selectionCountPath',
                'view',
                'target',
                'due',
                'grain',
                'unitHint',
                'formats',
                'sourceUnits'
            ].map((key) => [key, card[key]])
        )
    )

function sampleFor(samples, card) {
    const entry = samples.get(card.id)
    return entry && isEqual(entry.binding, bindingOf(card)) ? entry.sample : undefined
}

export function DashboardCard({ data }) {
    const { snapshot, inspect, remove, edit } = data
    const card = useMemo(
        () => withUnits({ ...data.card, scope: snapshot?.source?.scope ?? data.card.scope }, snapshot),
        [data.card, snapshot]
    )
    const element = useRef(null)
    useEffect(() => {
        if (data.sample && !element.current?.closest('.react-flow')) element.current?.scrollIntoView?.({ block: 'center' })
    }, [data.sample])
    const report = useMemo(() => (data.displayOnly ? null : reportTable(card, snapshot)), [card, snapshot, data.displayOnly])
    const rows = report?.rows || snapshot?.rows || []
    const [resizing, setResizing] = useState(null)
    const dimensions = (data.resize && resizing) || card
    const custom = dimensions.width !== undefined
    const [Glyph, kindLabel] = cardTypes[card.kind] || [IconLayoutDashboard, card.kind]
    return (
        <>
            <article
                ref={element}
                className={`df-card df-card-${card.kind}${custom ? ' df-custom-card' : ''}${
                    data.view?.state === 'loading' ? ' df-filter-loading' : ''
                }`}
                data-size={card.size}
                style={custom ? { '--df-card-w': dimensions.width + 'px', '--df-card-h': dimensions.height + 'px' } : undefined}
            >
                <div className='df-card-top'>
                    <span>
                        <Glyph size={16} aria-hidden='true' /> {card.view === 'area' ? 'Area chart' : views[card.view]?.[1] || kindLabel}
                    </span>
                    {data.explore && (
                        <button className='nodrag df-explore' aria-label={'Break down ' + card.title} onClick={data.explore}>
                            <IconSparkles size={13} />
                            Explore
                        </button>
                    )}
                    {data.duplicate && (
                        <button
                            className='nodrag df-edit'
                            title='Duplicate card'
                            aria-label={'Duplicate ' + card.title}
                            onClick={() => data.duplicate(card)}
                        >
                            ＋
                        </button>
                    )}
                    {edit && (
                        <button
                            className='nodrag df-edit'
                            aria-label={`Filters and settings for ${card.title}`}
                            title='Card settings'
                            onClick={() => edit(data.card)}
                        >
                            <IconSettings size={15} aria-hidden='true' />
                        </button>
                    )}
                    {remove && (
                        <button
                            className='nodrag df-remove'
                            title='Remove card'
                            aria-label={`Remove ${card.title}`}
                            onClick={() => remove(card.id)}
                        >
                            ×
                        </button>
                    )}
                </div>
                <h3>{card.title}</h3>
                {(snapshot?.source?.scope || card.scope) && <p className='df-scope'>{snapshot?.source?.scope || card.scope}</p>}
                {data.filterControls}
                {data.defaultFilterLabels?.map((entry, i) => (
                    <span className='df-tag' key={i}>
                        {entry.label}: {entry.display} · {entry.origin}
                    </span>
                ))}
                {data.defaultFilterLabels?.length > 0 && <small>Published {date(snapshot?.fetchedAt)}</small>}
                {data.view && <FilterResultStatus view={data.view} retry={data.retryFilters} />}
                {card.comparison && rows.length === 2 && snapshot?.source?.periodChange != null && (
                    <p>Change from earlier period · {displayValue(snapshot.source.periodChange, card.valueField, card)}</p>
                )}
                {card.kind !== 'table' && snapshot?.source?.selection && (
                    <p className='df-selection'>
                        {formatValue(snapshot.source.selection.shown)} of {formatValue(snapshot.source.selection.total)} stored{' '}
                        {inferRowGrain(card, rows)} in scope
                    </p>
                )}
                {!snapshot && data.sample ? (
                    <div className='nodrag nowheel'>
                        <small>Draft preview · Save &amp; load data for evidence</small>
                        <CardSample card={card} preview={data.sample} />
                    </div>
                ) : !snapshot ? (
                    <div className='df-await'>Ready for its first refresh</div>
                ) : rows.length === 0 ? (
                    <div className='df-await'>
                        {data.view?.state === 'empty' ? 'No rows for ' + labelText(data.view.labels) : 'No rows in this scope'}
                    </div>
                ) : card.view && views[card.view]?.[0] === card.kind && card.kind !== 'table' ? (
                    <BusinessView card={card} rows={rows} inspect={(i) => inspect(card, snapshot, i)} />
                ) : card.kind === 'metric' ? (
                    <ExecutiveTooltip card={card} row={rows[0]} snapshot={snapshot}>
                        <button
                            className='df-value df-metric-button nodrag'
                            onClick={() => inspect(card, snapshot)}
                            aria-label={`View evidence for ${card.title}`}
                        >
                            <span data-exact-value={cell(rows[0][card.valueField])}>
                                {displayValue(rows[0][card.valueField], card.valueField, card, false, rows[0])}
                            </span>
                        </button>
                    </ExecutiveTooltip>
                ) : card.kind === 'table' ? (
                    <SourceTable
                        card={card}
                        snapshot={snapshot}
                        selection={snapshot?.source?.selection}
                        isReport={Boolean(report)}
                        paginate
                        pageSize={100}
                        rows={rows}
                        selectedColumns={card.columns}
                        onAccount={data.displayOnly ? undefined : (_row, i) => inspect(card, snapshot, i)}
                        onExportFiltered={data.exportFiltered ? (cols) => data.exportFiltered(rows, cols) : undefined}
                    />
                ) : ['pivot', 'stacked'].includes(card.kind) ? (
                    <GroupedChart card={card} rows={rows} snapshot={snapshot} inspect={(index) => inspect(card, snapshot, index)} />
                ) : (
                    <Chart
                        card={card}
                        rows={rows}
                        snapshot={snapshot}
                        inspect={(index) => inspect(card, snapshot, index)}
                        tallTrend={!!data.readingView}
                    />
                )}
                {edit && card.review && (
                    <Button className='nodrag' onClick={() => edit(data.card)}>
                        {card.review.messages.length} review comments · {card.review.resolved ? 'Resolved' : 'Open'}
                    </Button>
                )}
                {card.note && <p className='df-note'>{card.note}</p>}
                {snapshot?.source?.observation?.last && (
                    <small className='df-observed'>Source data through {date(snapshot.source.observation.last)}</small>
                )}
                {(data.exportRows || data.exportDisabled) && snapshot && (
                    <Button
                        onClick={data.exportRows || undefined}
                        disabled={data.exportDisabled}
                        title={data.exportDisabled ? EXPORT_SNAPSHOT_HELP : undefined}
                        aria-describedby={data.exportDisabled ? 'df-export-help-' + card.id : undefined}
                    >
                        Export card CSV
                    </Button>
                )}
                {data.exportDisabled && (
                    <span hidden id={'df-export-help-' + card.id}>
                        {EXPORT_SNAPSHOT_HELP}
                    </span>
                )}
                {!data.displayOnly && (!data.sample || snapshot) && (
                    <button className='df-evidence nodrag' disabled={!snapshot} onClick={() => inspect(card, snapshot)}>
                        <IconShieldCheck size={16} /> {snapshot ? 'Inspect evidence' : 'Source not yet checked'}{' '}
                        <IconArrowUpRight size={15} />
                    </button>
                )}
            </article>
            {data.resize && (
                <>
                    <ResizeHandle title={card.title} preview={setResizing} commit={data.resize} />
                    {resizing && (
                        <output className='df-size-readout'>
                            {resizing.width} × {resizing.height}
                        </output>
                    )}
                </>
            )}
        </>
    )
}
DashboardCard.propTypes = { data: PropTypes.object.isRequired }
const nodeTypes = { dashboard: DashboardCard }

export function DashFlowsOff() {
    return (
        <main className='df-root df-command'>
            <div className='df-eyebrow'>
                <span className='df-dot' /> DASHFLOWS
            </div>
            <header className='df-header'>
                <div>
                    <h1>Dashflows is off</h1>
                    <p>Turn it on in Admin &gt; Server Settings &gt; Advanced, then restart the server.</p>
                </div>
            </header>
            <Alert severity='info'>An administrator must turn on CUTTLELY_DASH_FLOWS before dashboards can be built or viewed.</Alert>
        </main>
    )
}

export default function DashFlows({ published = false, publicLink = false }) {
    const { config, loading } = useConfig() || {}
    if (publicLink) return <DashFlowsEnabled published publicLink visual />
    if (loading) return null
    if (config?.DASH_FLOWS !== true) return <DashFlowsOff />
    return <TeamDashFlows published={published} />
}

function TeamDashFlows({ published }) {
    const team = useSelector((state) => JSON.stringify([state.auth.user?.activeWorkspaceId, state.auth.user?.id]))
    const { id } = Router.useParams()
    const location = Router.useLocation()
    const { hasPermission } = useAuth()
    if (!published && !id && !hasPermission('dashflows:design,dashflows:publish,dashflows:manage,chatflows:update'))
        return <PublishedDashboards key={team} />
    return (
        <DashFlowsEnabled
            visual={!new URLSearchParams(window.location.search).has('advanced')}
            // A same-path New dashboard link needs a fresh studio after the first draft save.
            // The saved address uses replaceState so routing to it here would interrupt the active studio.
            key={team + ':' + (id || (new URLSearchParams(location.search).has('advanced') ? 'new' : 'new:' + location.key))}
            published={published}
        />
    )
}
TeamDashFlows.propTypes = { published: PropTypes.bool }

export function DashFlowsEnabled({ published = false, publicLink = false, visual = false }) {
    const [loaded, markLoaded] = useState(false)
    const { id, token } = Router.useParams()
    const [searchParams] = Router.useSearchParams()
    const showDashboardLibrary = !published && !publicLink && !id && searchParams.get('dashboards') === '1'
    const publicToken = publicLink ? token : null
    const workspaceId = useSelector((state) => state.auth.user?.activeWorkspaceId)
    const { enabled: workspaceUi } = useWorkspaceUi()
    const compact = useMediaQuery('(max-width:650px)')
    const changeRoute = useRouteChange()
    const routeState = Router.useLocation().state
    // Inside the app's data router, RouterExitGuard asks once before any exit, including Back to Dashflows.
    const dataRouter = Boolean(useContext(UNSAFE_DataRouterContext))
    const { hasPermission } = useAuth()
    const designer = !published && hasPermission('dashflows:design,chatflows:update')
    const canPublish = !published && hasPermission('dashflows:publish,chatflows:update')
    const canShare = hasPermission('dashflows:share-public,chatflows:update')
    const [record, setRecord] = useState(null)
    const [definition, setDefinition] = useState(blank)
    const definitionRef = useRef(definition)
    definitionRef.current = definition
    const editable = designer && !definition.archived
    const [dashboards, setDashboards] = useState([])
    const [harnesses, setHarnesses] = useState([])
    const [sources, setSources] = useState([])
    const [sourcesLoaded, setSourcesLoaded] = useState(false)
    const [busy, setBusy] = useState(false)
    const [cancelling, setCancelling] = useState(false)
    const operationSequence = useRef(0)
    const cancelSequence = useRef(0)
    const refreshAbort = useRef(null)
    useEffect(
        () => () => {
            refreshAbort.current?.abort()
        },
        [id, workspaceId]
    )
    const [actionsAnchor, setActionsAnchor] = useState(null)
    const [building, setBuilding] = useState(false)
    const [pipelineFilters, setPipelineFilters] = useState({
        region: 'ALL',
        start_date: new Date().toISOString().slice(0, 10),
        end_date: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)
    })
    const [filters, setFilters] = useState({})
    const [range, setRange] = useState('30')
    const [viewKey, setViewKey] = useState(null)
    const [dirty, setDirty] = useState(false)
    const [saving, setSaving] = useState(false)
    // Path of the redirect that follows an acknowledged save of a new dashboard or a copy. The exit guard lets that
    // one navigation through, because the saved state is not committed yet when the redirect starts.
    const savedRedirect = useRef(null)
    const guardState = useRef({})
    const [conflict, setConflict] = useState(null)
    const saveAbort = useRef(null)
    const edited = useRef(false)
    edited.current = dirty
    useEffect(() => {
        if (!dirty && !saving) return
        const warn = (event) => {
            event.preventDefault()
            event.returnValue = ''
        }
        window.addEventListener('beforeunload', warn)
        return () => window.removeEventListener('beforeunload', warn)
    }, [dirty, saving])
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [editor, setEditor] = useState(null)
    const closeEditor = () => {
        setEditor(null)
        setError('')
    }
    const [editorCatalog, setEditorCatalog] = useState([])
    const [cardCheck, setCardCheck] = useState({ pending: true, problems: [], warnings: [] })
    const [clearedFields, setClearedFields] = useState([])
    const [exactProblem, setExactProblem] = useState('')
    const checkSequence = useRef(0)
    const editorRef = useRef(editor)
    editorRef.current = editor
    const editorSources = useMemo(() => [...editorCatalog, ...sources], [editorCatalog, sources])
    const checkedEditorCard = (value) => {
        const { paramsText, ...card } = value
        const item = findCatalogQueryByKey(editorSources, card.source)
        return { ...card, id: card.id || 'preview', hash: card.hash || item?.hash, params: exactParamsFromJson(paramsText || '{}') }
    }
    useEffect(() => {
        const sequence = ++checkSequence.current
        if (!editor) {
            setClearedFields([])
            setExactProblem('')
            return
        }
        setCardCheck((prev) => ({ pending: true, problems: [], warnings: [], outputColumns: prev.outputColumns }))
        let alive = true
        const timer = setTimeout(async () => {
            try {
                if (exactProblem) throw Error(exactProblem)
                // An untitled or unscoped card fails the server's shape check with a message that names neither
                // field, so name the missing field here instead of showing that message on a freshly opened form.
                const missing = []
                if (!String(editor.title || '').trim()) missing.push({ field: 'title', message: 'Enter a card title.' })
                if (!String(editor.scope || '').trim()) missing.push({ field: 'scope', message: 'Enter a card scope.' })
                if (missing.length) {
                    if (alive && sequence === checkSequence.current) setCardCheck({ problems: missing, warnings: [] })
                    return
                }
                const { data } = await client.post('/dashflows/validate-card', {
                    harness: definition.harness,
                    card: checkedEditorCard(editor)
                })
                if (alive && sequence === checkSequence.current) setCardCheck(data)
            } catch (e) {
                if (alive && sequence === checkSequence.current)
                    setCardCheck({
                        problems: e.response?.data?.problems || [
                            { field: '', message: e.response?.data?.message || e.message || 'Could not check this card.' }
                        ],
                        warnings: []
                    })
            }
        }, 400)
        return () => {
            clearTimeout(timer)
            alive = false
        }
        // Validation only reads metadata; preview stays explicit.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editor, definition.harness, editorSources, exactProblem])
    const editorParams = useMemo(() => {
        try {
            return exactParamsFromJson(editor?.paramsText || '{}')
        } catch {
            return {}
        }
    }, [editor?.paramsText])
    const [preview, setPreview] = useState(null)
    const [scoping, setScoping] = useState(false)
    const [transferTo, setTransferTo] = useState(null)
    // Local previews are deliberately separate from saved definitions and evidence.
    const [samples, setSamples] = useState(new Map())
    useEffect(() => {
        setSamples((previous) => {
            const kept = new Map(
                [...previous].filter(([id, entry]) => {
                    const card = definitionRef.current.cards.find((c) => c.id === id)
                    return card && isEqual(entry.binding, bindingOf(card))
                })
            )
            return kept.size === previous.size ? previous : kept
        })
    }, [definition.cards])
    const [wizard, setWizard] = useState(false)
    const [uploadProblem, setUploadProblem] = useState('')
    const [loadOnSave, setLoadOnSave] = useState(false)
    const [assisted, setAssisted] = useState(false)
    const pinnedOn = (useConfig() || {}).config?.PINNED_QUERIES === true
    const owner = useSelector((state) => Boolean(state.auth?.isGlobal))
    const [database, setDatabase] = useState(null)
    const [fileOpen, setFileOpen] = useState(false)
    const fileBoard = definition.harness?.startsWith('upload:')
    const [importingLayout, setImportingLayout] = useState(false)
    const [editingJson, setEditingJson] = useState(false)
    const openJson = !visual && new URLSearchParams(window.location.search).has('json')
    const [history, setHistory] = useState(null)
    const [evidence, setEvidence] = useState(null)
    const [flow, setFlow] = useState(null)
    const [publishDialog, setPublishDialog] = useState(false)
    const [filterEditorOpen, setFilterEditorOpen] = useState(false)
    const [publishInteractive, setPublishInteractive] = useState(null)
    const publishInteractiveTouched = useRef(false)
    const filteredView = useFilteredView({
        client,
        id: record?.id,
        publicationId: record?.publicationId,
        snapshot: record?.snapshot?.id,
        descriptors: !publicLink && published ? record?.filterDescriptors || noFilterDescriptors : noFilterDescriptors,
        enabled: published && !publicLink
    })
    const viewState = filteredView.state
    useEffect(() => {
        setEvidence(null)
    }, [viewState.appliedGeneration, viewState.resetKey, viewState.terminal])
    useEffect(() => {
        setEvidence((prev) => (prev ? { ...prev, view: cardView(prev.card, viewState) } : null))
    }, [viewState])
    const [deleteDialog, setDeleteDialog] = useState(false)
    const [deleteError, setDeleteError] = useState('')
    const [publishPublic, setPublishPublic] = useState(false)
    const [publishPassword, setPublishPassword] = useState('')
    const [removePublishPassword, setRemovePublishPassword] = useState(false)
    const [passwordGate, setPasswordGate] = useState(null)
    const user = useSelector((state) => state.auth.user?.id)
    const [page, setPage] = useState(PAGE)
    const [pageName, setPageName] = useState(null)
    const [newPage, setNewPage] = useState('')
    const [reuse, setReuse] = useState(false)
    const [brief, setBrief] = useState(false)
    const canvasRef = useRef(null)
    const [settingsOpen, setSettingsOpen] = useState(!id)
    const [present, setPresent] = useState(false)
    useEffect(() => {
        if (!present) return
        const exit = (event) => {
            if (event.key === 'Escape' && !document.querySelector('[role="dialog"]')) setPresent(false)
        }
        window.addEventListener('keydown', exit)
        return () => window.removeEventListener('keydown', exit)
    }, [present])
    const [prepare, setPrepare] = useState(null)
    const [library, setLibrary] = useState('')
    const [intent, setIntent] = useState('')
    const [chatSource, setChatSource] = useState('')
    const pages = [...new Set(definition.cards.map((c) => c.page || PAGE))]
    const current = pages.includes(page) || page === newPage ? page : pages[0] || PAGE
    const pageCards = definition.cards.filter((c) => (c.page || PAGE) === current)
    const capacity = Math.min(MAX_CARDS_PER_PAGE - pageCards.length, MAX_CARDS - definition.cards.length)
    const cardPage = {
        title: definition.title,
        cards: pageCards.map((c) => ({
            title: c.title,
            source: c.source,
            hash: c.hash,
            params: c.params || {},
            aggregateSql: c.aggregateSql,
            nested: Boolean(c.rowsPath || c.lookup || c.comparison || c.selectionCountPath)
        }))
    }
    const restore = (d) => {
        setDefinition(d)
        setDirty(true)
        setFilters({})
        setEvidence(null)
        setNewPage('')
        setViewKey(null)
        setRecord((r) => (r ? { ...r, snapshot: null } : r))
    }
    const drafts = useDraftTools({
        key:
            editable && user && workspaceId && !record?.definition?.audience && (!id || record?.id === id)
                ? JSON.stringify(['dashflow-draft', workspaceId, user, id || 'new'])
                : null,
        definition,
        dirty,
        revision: record?.revision,
        restore
    })
    const canPrepare = editable && !fileBoard && hasPermission('dashflows:author-sql')
    const resetDrafts = drafts.reset
    guardState.current = { block: editable && !published && (dirty || saving), dirty, clearDraft: drafts.clear }
    const adopt = useCallback(
        (value) => {
            resetDrafts()
            setConflict(null)
            edited.current = false
            setRecord(value)
            setSamples(new Map())
            setViewKey(null)
            setFilters({})
            setPublishPublic(canShare && !value.definition.audience && !!value.publicToken)
            setDefinition(value.definition)
            const pipeline = value.definition.cards.find((card) => card.source?.endsWith(':pq_pipeline_window'))
            if (pipeline) {
                const params = pipeline.params
                const dates =
                    params.start_date && params.end_date
                        ? { start_date: params.start_date, end_date: params.end_date }
                        : rangeDates(String(params.window_days || 30), new Date(value.snapshot?.refreshedAt || Date.now()))
                setPipelineFilters({ region: params.region || 'ALL', ...dates })
                setRange(
                    RANGE_OPTIONS.find(
                        ([key]) =>
                            key !== 'custom' &&
                            JSON.stringify(rangeDates(key, new Date(value.snapshot?.refreshedAt || Date.now()))) === JSON.stringify(dates)
                    )?.[0] || 'custom'
                )
            }
            setDirty(false)
        },
        [canShare, resetDrafts]
    )
    const run = async (fn) => {
        const operation = ++operationSequence.current
        setBusy(true)
        setError('')
        setNotice('')
        try {
            await fn()
        } catch (e) {
            if (e?.name === 'AbortError') return
            if (operation === operationSequence.current) setError(e.response?.data?.message || e.message || 'Request failed. Try again.')
        } finally {
            if (operation === operationSequence.current) setBusy(false)
        }
    }
    useEffect(() => {
        let active = true
        setRecord(null)
        setSaving(false)
        setNotice('')
        setConflict(null)
        setPage(PAGE)
        setReuse(false)
        setNewPage('')
        setPageName(null)
        setBrief(false)
        setPresent(false)
        setFileOpen(false)
        setPrepare(null)
        setIntent('')
        setFilters({})
        setEditor(null)
        setWizard(false)
        setUploadProblem('')
        setScoping(false)
        setHistory(null)
        setPublishDialog(false)
        setDashboards([])
        setSources([])
        setSourcesLoaded(false)
        setHarnesses([])
        setDefinition(blank)
        setSamples(new Map())
        setAssisted(false)
        setImportingLayout(false)
        setEditingJson(false)
        setLoadOnSave(false)
        setDirty(false)
        setError('')
        setPasswordGate(null)
        setEvidence(null)
        const load = async () => {
            try {
                if (id || publicToken) {
                    const { data } = await client.get(
                        publicToken
                            ? `/public-dashflows/${encodeURIComponent(publicToken)}`
                            : `${path(id)}${published ? '/published' : ''}`,
                        publicToken ? { withCredentials: true, skipAuthLogout: true } : undefined
                    )
                    if (active) {
                        adopt(data)
                        if (
                            !openJson &&
                            designer &&
                            !published &&
                            !publicToken &&
                            data.definition.refreshOnOpenSeconds &&
                            !data.definition.archived
                        ) {
                            const started = await client.post(path(id) + '/refresh', { ifStale: true })
                            if (active && started.data.refreshing) setRecord((current) => ({ ...current, ...started.data }))
                        }
                    }
                }
                if (!published) {
                    const [list, teams] = await Promise.all([
                        client.get('/dashflows'),
                        designer ? client.get('/dashflows/sources') : Promise.resolve({ data: [] })
                    ])
                    if (active) {
                        setDashboards(list.data)
                        if (designer && user && workspaceId) {
                            try {
                                const key = JSON.stringify(['dashflow-question', workspaceId, user])
                                const entry = JSON.parse(sessionStorage.getItem(key))
                                if (entry && Date.now() - entry.at < 600000) {
                                    setIntent(entry.question)
                                    setChatSource(entry.harness)
                                    if (!id)
                                        setDefinition({
                                            ...blank,
                                            harness: teams.data.some((t) => t.name === entry.harness && !t.orphaned && !t.incomplete)
                                                ? entry.harness
                                                : '',
                                            visibility: 'personal'
                                        })
                                }
                            } catch {
                                /* No pending request in this tab. */
                            }
                        }
                        setHarnesses(teams.data.filter((h) => !h.incomplete && !h.orphaned))
                        if (designer && openJson) setEditingJson(true)
                    }
                }
            } catch (e) {
                if (active) {
                    if (publicToken && e.response?.status === 401 && e.response?.data?.passwordRequired) {
                        setPasswordGate({ title: e.response.data.title || 'Protected dashboard' })
                        setError('')
                    } else {
                        setError(e.response?.data?.message || 'Could not load this dashboard.')
                    }
                }
            } finally {
                if (active) markLoaded(true)
            }
        }
        load()
        return () => {
            active = false
        }
    }, [id, published, workspaceId, publicToken, user, designer, adopt, openJson])
    useEffect(
        () => () => {
            saveAbort.current?.abort()
            saveAbort.current = null
        },
        [id, workspaceId, user, published]
    )
    useEffect(() => {
        let active = true
        setSources([])
        setSourcesLoaded(false)
        if (definition.harness && editable)
            client
                .get(`/dashflows/sources/${encodeURIComponent(definition.harness)}`)
                .then(({ data }) => {
                    if (active) {
                        setSources(data.sources)
                        setSourcesLoaded(true)
                    }
                })
                .catch(() => {
                    if (active)
                        setError(
                            definition.harness.startsWith('upload:')
                                ? 'Unable to open your private dataset in this workspace.'
                                : 'Could not load the harness’s tested sources.'
                        )
                })
        return () => {
            active = false
        }
    }, [definition.harness, editable])
    useEffect(() => {
        if (!id && editable && routeState?.upload) {
            changeRoute('/dashflows?advanced=1', { replace: true, state: null })
            setWizard(false)
            setUploadProblem('')
            setFileOpen({ question: '' })
        }
    }, [id, editable, routeState, changeRoute])
    const openUpload = () => {
        setUploadProblem('')
        if (id) return changeRoute('/dashflows?advanced=1', { state: { upload: true } })
        if (drafts.backup) return setUploadProblem('Recover or discard your backed-up draft before starting a file import.')
        if (dirty && !window.confirm('Discard unsaved dashboard changes?')) return
        setWizard(false)
        setFileOpen({ question: '' })
    }
    const change = (patch) => {
        setNotice('')
        if (drafts.backup && !dirty) drafts.clear()
        drafts.remember()
        setDefinition((d) => {
            const p = typeof patch === 'function' ? patch(d) : patch
            return pruneFilters({ ...d, ...p }, d)
        })
        setDirty(true)
    }
    const remove = (cardId) => change((d) => ({ cards: d.cards.filter((c) => c.id !== cardId) }))
    const inspect = useCallback(
        (card, snapshot, row) => {
            card = { ...card, scope: snapshot.source?.scope ?? card.scope }
            const view = cardView(card, viewState)
            // An aggregated bar passes its first source row plus every contributing row, so the evidence explains the total.
            if (row && typeof row === 'object' && Array.isArray(row.indexes)) {
                setEvidence({
                    card,
                    snapshot,
                    view,
                    row: row.index,
                    aggregate: { indexes: row.indexes, summed: Boolean(row.summed), value: row.value }
                })
                return
            }
            setEvidence({ card, snapshot, row, view })
        },
        [viewState]
    )
    const displayedSnapshot = selectPipelineView(record?.snapshot, viewKey)
    const detailSnapshots = useMemo(() => {
        if (!evidence) return null
        const map = {}
        for (const card of definition.cards) {
            if (card.kind !== 'table') continue
            const stored = resolveCardSnapshot(
                card,
                displayedSnapshot?.cards.find((item) => item.cardId === card.id),
                viewState
            )
            const filtered = filterCardSnapshot(card, stored, filters[card.filterField])
            if (filtered) map[card.id] = filtered
        }
        return map
    }, [evidence, definition.cards, displayedSnapshot, filters, viewState])
    const displayedCards = pageCards.map((card) => {
        const stored = resolveCardSnapshot(
            card,
            displayedSnapshot?.cards.find((item) => item.cardId === card.id),
            viewState
        )
        return viewKey && stored ? { ...card, scope: stored.source.scope } : card
    })
    const choices = new Map()
    for (const card of displayedCards) {
        if (!card.filterField) continue
        const options = choices.get(card.filterField) || new Set()
        const snap = resolveCardSnapshot(
            card,
            displayedSnapshot?.cards.find((item) => item.cardId === card.id),
            viewState
        )
        for (const row of snap?.rows || []) {
            const val = row[card.filterField]
            if (val != null && typeof val !== 'object' && String(val)) options.add(String(val))
        }
        choices.set(card.filterField, options)
    }
    const exportCard = async (card) => {
        const url =
            publicLink && publicToken
                ? '/public-dashflows/' + encodeURIComponent(publicToken) + '/cards/' + encodeURIComponent(card.id) + '/export'
                : path(id) + '/cards/' + encodeURIComponent(card.id) + '/export'
        const { data } = await client.get(url, {
            params: { snapshot: record.snapshot.id, view: viewKey || undefined, filterValue: filters[card.filterField] || undefined },
            responseType: 'blob',
            ...(publicLink ? { withCredentials: true } : {})
        })
        downloadFile(data, card.title + '.csv')
    }
    const exportLayout = async () => {
        const { data } = await client.get(path(id) + '/template')
        const name = data.title.replace(/[\\/:*?"<>|]/g, '_').trim() || 'dashboard'
        downloadFile(new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' }), name + '.dashflow.json')
    }
    const duplicate = ({ review: _review, ...card }) => {
        if (!capacity) return
        change({
            cards: [
                ...definition.cards,
                {
                    ...card,
                    id: crypto.randomUUID(),
                    title: (card.title + ' copy').slice(0, 160),
                    x: Math.min(5000, card.x + 42),
                    y: Math.min(5000, card.y + 56)
                }
            ]
        })
    }
    const nodes = displayedCards.map((card) => ({
        id: card.id,
        type: 'dashboard',
        position: { x: card.x, y: card.y },
        data: {
            card,
            sample: editable && !viewKey && !filters[card.filterField] ? sampleFor(samples, card) : undefined,
            snapshot: filterCardSnapshot(
                card,
                resolveCardSnapshot(
                    card,
                    displayedSnapshot?.cards.find((s) => s.cardId === card.id),
                    viewState
                ),
                filters[card.filterField]
            ),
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
                    <FilterBar controller={filteredView} cards={definition.cards} cardId={card.id} />
                ) : null,
            retryFilters: filteredView.retry,
            exportDisabled:
                cardView(card, viewState).state !== 'default' &&
                ((published && !publicLink && hasPermission('dashflows:export')) ||
                    (publicLink && record?.definition?.allowPublicCsvExport === true)),
            exportRows:
                cardView(card, viewState).state !== 'default'
                    ? null
                    : (published && !publicLink && hasPermission('dashflows:export')) ||
                      (publicLink && publicToken && record?.definition?.allowPublicCsvExport === true)
                    ? () => run(() => exportCard(card))
                    : null,
            explore:
                editable &&
                !busy &&
                !present &&
                capacity &&
                card.aggregateSql &&
                !card.comparison &&
                !card.lookup &&
                !card.rowsPath &&
                !card.selectionCountPath &&
                !fileBoard &&
                !viewKey &&
                !Object.values(filters).some(Boolean)
                    ? () => setAssisted({ breakdown: card, question: '' })
                    : null,
            duplicate: editable && !busy && capacity ? duplicate : null,
            inspect: (c, snapshot, i) => {
                const value = snapshot.rows[i]?.[c.filterField]
                if (
                    c.filterField &&
                    value != null &&
                    typeof value !== 'object' &&
                    String(value) &&
                    displayedCards.some((other) => other.id !== c.id && other.filterField === c.filterField)
                ) {
                    setFilters((old) => ({ ...old, [c.filterField]: String(value) }))
                }
                inspect(c, snapshot, i)
            },
            resize:
                editable && building && !present && !busy
                    ? (dimensions) => {
                          const size = dimensions?.width >= 800 ? 'full' : dimensions?.width >= 500 ? 'wide' : undefined
                          change({
                              cards: definition.cards.map((c) =>
                                  c.id !== card.id ? c : { ...c, size, width: dimensions?.width, height: dimensions?.height }
                              )
                          })
                      }
                    : null,
            remove: editable && !busy ? remove : null,
            edit: editable && !present && !busy ? (card) => setEditor({ ...card, paramsText: JSON.stringify(card.params, null, 2) }) : null
        },
        draggable: editable && !busy,
        selectable: false
    }))
    const add = (kind, position, initial = {}) => {
        if (!editable || busy || !capacity) return
        const placement = {
            kind,
            ...(current !== PAGE ? { page: current } : {}),
            title: '',
            source: sources[0]?.key || '',
            paramsText: '{}',
            scope: '',
            valueField: '',
            labelField: '',
            ...initial
        }
        const existing = definitionRef.current.cards.filter((c) => (c.page || PAGE) === current)
        const footprint = cardFootprint(placement)
        Object.assign(
            placement,
            position
                ? keepOrMove(
                      existing,
                      { x: Math.max(0, Math.min(5000, position.x)), y: Math.max(0, Math.min(5000, position.y)) },
                      footprint
                  )
                : cardPosition(
                      existing.map((c) => ({ ...c, ...cardFootprint(c) })),
                      footprint
                  )
        )
        if (fileBoard) setEditor({ ...placement, scope: placement.scope || 'All imported records' })
        else if (initial.source) setEditor(placement)
        else setAssisted({ placement })
    }
    useEffect(() => {
        setPreview(null)
    }, [editor])
    const previewEditor = async () => {
        const source = findCatalogQueryByKey(editorSources, editor.source)
        const { paramsText, ...card } = editor
        const { data } = await client.post('/dashflows/preview', {
            harness: definition.harness,
            card: {
                ...card,
                title: card.title || 'Preview',
                id: card.id || 'preview',
                hash: source.hash,
                params: exactParamsFromJson(paramsText || '{}')
            }
        })
        setPreview(data)
    }
    const commitCard = async () => {
        try {
            const source = findCatalogQueryByKey(editorSources, editor.source)
            if (exactProblem) throw Error(exactProblem)
            const params = exactParamsFromJson(editor.paramsText || '{}')
            const checking = editor
            const sequence = ++checkSequence.current
            setCardCheck((prev) => ({ pending: true, problems: [], warnings: [], outputColumns: prev.outputColumns }))
            const { data } = await client.post('/dashflows/validate-card', { harness: definition.harness, card: checkedEditorCard(editor) })
            if (sequence !== checkSequence.current || editorRef.current !== checking) return
            setCardCheck(data)
            if (data.problems?.length) return
            if (!source || !editor.title.trim() || !editor.scope.trim() || !params || Array.isArray(params) || typeof params !== 'object')
                throw new Error('Choose a dataset, add a title and say what the card covers.')
            if (editor.kind !== 'table' && !editor.valueField) throw new Error('Choose a numeric value field.')
            if (['bar', 'trend', 'donut', 'scatter', 'pipeline', 'pivot', 'stacked'].includes(editor.kind) && !editor.labelField)
                throw new Error('Choose a label field.')
            const { paramsText: _paramsText, ...card } = editor
            if (card.view && views[card.view]?.[0] !== card.kind) delete card.view
            const destination = (card.page || PAGE).trim() || PAGE
            if (definitionRef.current.cards.filter((c) => c.id !== card.id && (c.page || PAGE) === destination).length >= 12)
                throw new Error('Choose a page with space for the card.')
            setPage(destination)
            const nextCard = {
                ...card,
                ...(card.page || destination !== PAGE ? { page: destination } : {}),
                params,
                hash: source.hash,
                id: card.id || crypto.randomUUID()
            }
            change((d) => {
                const existing = d.cards.filter((c) => c.id !== card.id && (c.page || PAGE) === destination)
                const previous = d.cards.find((c) => c.id === card.id)
                // A data-only edit keeps an existing layout, including older overlapping cards.
                const needsPlacement =
                    !previous ||
                    !isEqual(cardFootprint(previous), cardFootprint(nextCard)) ||
                    (previous.page || PAGE) !== destination ||
                    previous.x !== nextCard.x ||
                    previous.y !== nextCard.y
                const placed = needsPlacement ? { ...nextCard, ...keepOrMove(existing, nextCard, cardFootprint(nextCard)) } : nextCard
                return { cards: card.id ? d.cards.map((c) => (c.id === card.id ? placed : c)) : [...d.cards, placed] }
            })
            if (card.id && record) setRecord({ ...record, snapshot: null })
            closeEditor()
        } catch (e) {
            setError(e.message)
        }
    }
    const save = async (draft = definition, load = loadOnSave, copy = false) => {
        if (saveAbort.current || (conflict && !copy)) return
        const controller = new AbortController()
        saveAbort.current = controller
        const { signal } = controller
        setSaving(true)
        try {
            const result =
                id && !copy
                    ? await saveExisting(client, path(id), record, draft, signal)
                    : await createDraft(client, draft, dashboards, user, signal)
            if (signal.aborted) return
            if (result.conflict) {
                setConflict(result.conflict)
                return
            }
            if (result.waiting) {
                updateRefresh(result.waiting)
                return
            }
            const { data } = result
            drafts.clear()
            adopt(data)
            setSaving(false)
            setNotice(data.snapshot ? 'Draft saved. Your data is unchanged.' : 'Draft saved.')
            if (load && draft.cards.length) {
                setLoadOnSave(false)
                try {
                    const started = await client.post(path(data.id) + '/refresh', { preferCache: true }, { signal, timeout: 30000 })
                    if (!signal.aborted) updateRefresh(started.data)
                } catch {
                    if (!signal.aborted) setNotice('Draft saved. Check refresh status before retrying.')
                }
            }
            if ((!id || copy) && !signal.aborted) {
                savedRedirect.current = `/dashflows/${data.id}`
                changeRoute(`/dashflows/${data.id}`)
            }
            return data
        } finally {
            if (saveAbort.current === controller) {
                saveAbort.current = null
                setSaving(false)
            }
        }
    }
    const saveCopy = (copy = definition) => {
        const { title, cards, theme, harness, accent } = copy
        return save(
            { title: title.slice(0, 100) + ' (copy)', cards, theme, harness, accent, intervalSeconds: 0, visibility: 'personal' },
            false,
            true
        )
    }
    const finishRefresh = useCallback(
        (data) => {
            if (!edited.current) adopt(data)
            else setRecord((current) => current && { ...current, refreshing: false, refreshProgress: null })
        },
        [adopt]
    )
    const fetchRefreshStatus = useCallback(async () => {
        const status = await client.get(`${path(id)}/refresh-status`)
        return status.data.refreshing ? status : client.get(path(id))
    }, [id])
    const updateRefresh = (data) => {
        if (data.refreshing) setRecord((current) => current && { ...current, refreshing: true, refreshProgress: data.refreshProgress })
    }
    const refresh = async (preferCache = false) => {
        refreshAbort.current?.abort()
        const controller = new AbortController()
        refreshAbort.current = controller
        try {
            const { data } = await client.post(`${path(id)}/refresh`, { preferCache })
            setRecord((current) => (current ? { ...current, ...data } : current))
            const result = await pollDashboard(fetchRefreshStatus, undefined, controller.signal, updateRefresh)
            finishRefresh(result)
            return result
        } catch (error) {
            if (error?.name === 'AbortError') return
            throw error
        }
    }
    useEffect(() => {
        if (
            !id ||
            published ||
            busy ||
            !record?.refreshing ||
            (visual && editable && (definition.layout === 'canvas' || new URLSearchParams(window.location.search).has('visual')))
        )
            return
        const controller = new AbortController()
        pollDashboard(fetchRefreshStatus, undefined, controller.signal, updateRefresh)
            .then(finishRefresh)
            .catch((error) => {
                if (error?.name !== 'AbortError')
                    setError('Progress connection interrupted. Reload to reconnect; the server refresh continues.')
            })
        return () => controller.abort()
    }, [id, workspaceId, published, busy, record?.refreshing, fetchRefreshStatus, finishRefresh, visual, editable, definition.layout])
    const cancelRefresh = async (restart = false) => {
        const request = ++cancelSequence.current
        ++operationSequence.current
        refreshAbort.current?.abort()
        setBusy(true)
        setCancelling(true)
        setError('')
        try {
            await client.post(`${path(id)}/cancel-refresh`, { runId: record?.refreshProgress?.runId })
            const { data } = await client.get(path(id))
            finishRefresh(data)
            setCancelling(false)
            if (restart) await run(refresh)
            else {
                setBusy(false)
                setNotice('Refresh cancelled. Previous successful data is preserved.')
            }
        } catch (error) {
            setError(error.response?.data?.message || 'Could not cancel this refresh. Reload its status and try again.')
            setBusy(false)
        } finally {
            if (request === cancelSequence.current) setCancelling(false)
        }
    }
    const source = findCatalogQueryByKey(editorSources, editor?.source)
    const extraColumn =
        editor?.lookup && sources.find((item) => item.key === editor.lookup.source)?.columns.find((c) => c.name === editor.lookup.field)
    const outputSource =
        extraColumn && editor.lookup.alias && source
            ? { ...source, columns: [...source.columns, { ...extraColumn, name: editor.lookup.alias }] }
            : source
    const supremeReady = sources.some((s) => s.name === dashSourceName('quarter_account_risk_patterns'))
    const pipelineSource =
        sources.find((s) => s.name === dashSourceName('pipeline_window') && definition.cards.some((c) => c.source === s.key)) ||
        (record?.snapshot?.pipelineViews
            ? { key: definition.cards.find((card) => card.source?.endsWith(':pq_pipeline_window'))?.source }
            : null)
    const applyPipeline = async (filters) => {
        if (conflict || !id || !pipelineSource || !filters.start_date || filters.end_date <= filters.start_date) return
        const next = {
            ...definition,
            cards: definition.cards.map((card) =>
                card.source === pipelineSource.key
                    ? {
                          ...card,
                          params: { ...card.params, ...filters },
                          scope: `${filters.region} · ${filters.start_date} to ${filters.end_date} excluded · open/non-omitted close-date cohort; unweighted source values`
                      }
                    : card
            )
        }
        setViewKey(null)
        setDefinition(next)
        setRecord((current) => (current ? { ...current, snapshot: null } : current))
        setDirty(true)
        if (!(await save(next, false))) return
        const refreshed = await refresh(true)
        if (refreshed && !refreshed.error)
            setNotice('Pipeline range updated. Cached source results are reused for up to six hours; missing ranges refresh automatically.')
    }
    const choosePreset = (key, region) => {
        const cached = record?.snapshot?.pipelineViews
        const period = cached?.periods.find((item) => item.key === key)
        const dates = period ? { start_date: period.start_date, end_date: period.end_date } : rangeDates(key)
        const filters = { region, ...dates }
        setRange(key)
        setPipelineFilters(filters)
        setEvidence(null)
        setFilters({})
        if (cached?.views[`${region}:${key}`]) {
            setViewKey(`${region}:${key}`)
            setNotice('Showing prepared results. No query or refresh was run.')
        } else if (editable) {
            void run(() => applyPipeline(filters))
        }
    }
    if (showDashboardLibrary)
        return (
            <DashboardLibrary
                dashboards={dashboards}
                loaded={loaded}
                error={error}
                canPublish={canPublish}
                busy={busy}
                onArchive={(item) =>
                    run(async () => {
                        const { data } = await client.post(path(item.id) + '/archive', {
                            revision: item.revision,
                            archived: true
                        })
                        setDashboards((items) => items.map((row) => (row.id === item.id ? data : row)))
                    })
                }
                onRestore={(item) =>
                    run(async () => {
                        const { data } = await client.post(path(item.id) + '/archive', {
                            revision: item.revision,
                            archived: false
                        })
                        setDashboards((items) => items.map((row) => (row.id === item.id ? data : row)))
                    })
                }
                onDelete={(item) =>
                    run(async () => {
                        await client.delete(path(item.id), { data: { revision: item.revision } })
                        setDashboards((items) => items.filter((row) => row.id !== item.id))
                    })
                }
            />
        )
    if (visual && !loaded)
        return (
            <main className='df-root' role='status'>
                Opening Dashflows…
            </main>
        )
    if (publicToken && passwordGate && !record)
        return (
            <PublicUnlockCard
                title={passwordGate.title}
                publicToken={publicToken}
                client={client}
                onUnlocked={(data) => {
                    setPasswordGate(null)
                    setError('')
                    adopt(data)
                }}
            />
        )
    const fromLab = searchParams.get('fromLab')
    const databaseOpen =
        loaded &&
        !id &&
        canPrepare &&
        !drafts.backup &&
        !dirty &&
        !definition.cards.length &&
        (database !== null ? Boolean(database) : searchParams.get('database') === '1')
    const databaseDialog = databaseOpen && (
        <DatabaseGuide
            key={JSON.stringify([workspaceId, user])}
            client={client}
            sources={harnesses}
            owner={owner}
            pinnedOn={pinnedOn}
            workspaceId={workspaceId}
            fromLab={Boolean(fromLab && database === null)}
            initial={harnesses.find((s) => (fromLab && database === null ? s.canvasId === fromLab : s.name === database?.name))}
            onClose={() => setDatabase(false)}
            onSave={async (draft) => {
                const result = await save(draft, true)
                if (!result) throw Error('Could not confirm your draft. Check My dashboards before trying again.')
                setDatabase(false)
            }}
        />
    )
    const fileDialog = !id && editable && fileOpen && (
        <FileDashboard
            initial={fileOpen.question}
            layout={fileOpen.layout}
            key={JSON.stringify([workspaceId, user])}
            harnesses={harnesses}
            client={client}
            onClose={() => setFileOpen(false)}
            onSave={async (draft) => {
                if (drafts.backup) throw new Error('Recover or discard your backed-up draft before saving a new dashboard.')
                await save(draft, true)
                setFileOpen(false)
            }}
        />
    )
    if (
        !fileBoard &&
        ((record?.publicMode === 'display' && publicLink) ||
            (visual &&
                (published
                    ? record?.definition?.layout === 'canvas'
                    : editable &&
                      !dirty &&
                      (!id || (record && (definition.layout === 'canvas' || new URLSearchParams(window.location.search).has('visual')))) &&
                      !error)))
    )
        return (
            <>
                <VisualStudio
                    onDatabase={canPrepare && (owner || harnesses.length) ? (name) => setDatabase({ name }) : undefined}
                    onFile={!id && !drafts.backup ? (question, layout) => setFileOpen({ question, layout }) : undefined}
                    client={client}
                    initial={record}
                    definition={definition}
                    sources={harnesses}
                    Card={DashboardCard}
                    {...{ user, workspaceId, dashboards, intent, canPublish, canShare, published, publicLink, publicToken }}
                    authorSql={canPrepare}
                    manage={hasPermission('dashflows:manage')}
                    canRun={publicLink ? true : hasPermission('chatflows:create,chatflows:update,agentflows:create')}
                    canExport={!publicLink && hasPermission('dashflows:export')}
                />
                {databaseDialog}
                {fileDialog}
            </>
        )
    const launch = !id && editable && !building && !definition.cards.length && !dirty
    const suggestedHarness = definition.harness || (harnesses.length === 1 ? harnesses[0].name : '')
    const shareUrl = id ? `${window.location.origin}/dashboards/${id}` : ''
    const backPath = id ? '/dashflows?dashboards=1' : workspaceUi ? '/workspace/grasp' : null
    return (
        <main
            data-launch={launch}
            data-present={present}
            style={definition.theme === 'brand' ? { '--df-accent': definition.accent || '#845ce4' } : undefined}
            data-df-theme={definition.theme}
            className={`df-root ${!building ? 'df-command' : ''}`}
        >
            {/* Browser Back inside the app is a router navigation, which beforeunload does not see. */}
            <RouterExitGuard
                message='Discard unsaved dashboard changes?'
                when={({ nextLocation }) => {
                    const saved = savedRedirect.current
                    if (saved && nextLocation.pathname === saved) {
                        savedRedirect.current = null
                        return false
                    }
                    return guardState.current.block
                }}
                onProceed={() => {
                    if (guardState.current.dirty) guardState.current.clearDraft()
                }}
            />
            <div className='df-eyebrow'>
                <IconLayoutDashboard size={19} aria-hidden='true' /> GRASP / DASHFLOWS
            </div>
            {!publicLink && (backPath || editable) && (
                <Box component='nav' aria-label='Dashboard navigation' sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 1 }}>
                    {editable && !fileBoard && !dirty && (
                        <Button href={(id ? path(id) : '/dashflows') + '?visual=1'}>Open visual canvas</Button>
                    )}
                    {backPath && (
                        <Button
                            component={Router.Link}
                            to={backPath}
                            disabled={busy}
                            startIcon={<IconArrowLeft size={17} aria-hidden='true' />}
                            onClick={
                                dataRouter
                                    ? undefined
                                    : (event) => {
                                          if (dirty && !window.confirm('Discard unsaved dashboard changes?')) event.preventDefault()
                                          else if (dirty) drafts.clear()
                                      }
                            }
                        >
                            {id ? 'Back to Dashflows' : 'Back to GRASP'}
                        </Button>
                    )}
                    {editable && (
                        <Button onClick={() => setBuilding((editing) => !editing)}>{building ? 'View dashboard' : 'Edit canvas'}</Button>
                    )}
                    {launch && (
                        <>
                            <select aria-label='Open dashboard' value='' onChange={(e) => changeRoute('/dashflows/' + e.target.value)}>
                                <option disabled value=''>
                                    Open dashboard
                                </option>
                                {dashboards.map((d) => (
                                    <option key={d.id} value={d.id}>
                                        {d.definition.title}
                                        {d.definition.archived ? ' (archived)' : ''}
                                    </option>
                                ))}
                            </select>
                            <Button
                                aria-label='More dashboard actions'
                                aria-haspopup='menu'
                                aria-expanded={Boolean(actionsAnchor)}
                                onClick={(event) => setActionsAnchor(event.currentTarget)}
                            >
                                More <IconDots size={18} />
                            </Button>
                            {canPrepare && (
                                <>
                                    <Button disabled={!!drafts.backup} onClick={() => setDatabase({ name: suggestedHarness })}>
                                        Build from PostgreSQL
                                    </Button>
                                    <Button href={'/dashflows-sql?harness=' + encodeURIComponent(suggestedHarness)}>SQL datasets</Button>
                                </>
                            )}
                        </>
                    )}
                    {building && editable && id && (
                        <Button
                            aria-expanded={settingsOpen}
                            startIcon={<IconSettings size={16} />}
                            onClick={() => setSettingsOpen(!settingsOpen)}
                        >
                            {settingsOpen ? 'Hide settings' : 'Dashboard settings'}
                        </Button>
                    )}
                </Box>
            )}
            {drafts.backup && editable && !dirty && (
                <Alert
                    severity='info'
                    action={
                        <>
                            <Button
                                onClick={() => {
                                    restore(drafts.backup)
                                    drafts.clear()
                                }}
                            >
                                Recover draft
                            </Button>
                            <Button onClick={drafts.clear}>Discard</Button>
                        </>
                    }
                >
                    Unsaved work from this tab is available.
                </Alert>
            )}
            {drafts.olderCopy && editable && !dirty && !definition.audience && (
                <Alert
                    severity='info'
                    action={
                        <>
                            <Button disabled={busy} onClick={() => run(() => saveCopy(drafts.olderCopy))}>
                                Recover as personal copy
                            </Button>
                            <Button disabled={busy} onClick={drafts.clear}>
                                Discard
                            </Button>
                        </>
                    }
                >
                    This tab has edits from an earlier revision. They can be recovered separately.
                </Alert>
            )}
            {intent && !fileBoard && (
                <Alert
                    severity='info'
                    action={
                        <>
                            <Button
                                disabled={!definition.harness || !sources.length || !capacity}
                                onClick={() => {
                                    setAssisted({ question: intent })
                                    setIntent('')
                                    sessionStorage.removeItem(JSON.stringify(['dashflow-question', workspaceId, user]))
                                }}
                            >
                                Review question
                            </Button>
                            <Button
                                onClick={() => {
                                    setIntent('')
                                    sessionStorage.removeItem(JSON.stringify(['dashflow-question', workspaceId, user]))
                                }}
                            >
                                Dismiss
                            </Button>
                        </>
                    }
                >
                    Rebuild your question from {chatSource} using tested data. Select an existing dashboard or start a personal draft.
                </Alert>
            )}
            <header className='df-header'>
                <div>
                    <h1>{definition.title}</h1>
                    <p>
                        {published
                            ? record?.publicationId
                                ? 'Interactive publication'
                                : 'Published snapshot'
                            : definition.archived
                            ? 'Archived dashboard'
                            : dirty
                            ? 'Unsaved draft'
                            : 'Dashboard draft'}
                        {definition.harness && !publicLink && <> · {fileBoard ? 'Private dataset' : definition.harness}</>}
                    </p>
                </div>
                {!launch && (
                    <div className='df-actions'>
                        {editable && !fileBoard && <Button onClick={() => setFilterEditorOpen(true)}>Dashboard filters</Button>}
                        {editable && (
                            <Button
                                startIcon={<IconPlus size={17} />}
                                variant='outlined'
                                disabled={busy || !capacity || (!sources.length && !sourcesLoaded)}
                                onClick={() =>
                                    fileBoard || !sources.length ? setWizard(true) : setAssisted({ single: true, question: '' })
                                }
                            >
                                {fileBoard ? 'Add card with wizard' : 'Add card'}
                            </Button>
                        )}
                        {editable && !fileBoard && (
                            <Button
                                startIcon={<IconSparkles size={17} />}
                                disabled={busy || !definition.harness || (!definition.cards.length && !sources.length && !canPrepare)}
                                onClick={() =>
                                    !definition.cards.length && !sources.length
                                        ? setPrepare('')
                                        : setAssisted(definition.cards.length ? 'edit' : 'create')
                                }
                            >
                                {definition.cards.length ? 'Edit with AI' : 'Build with AI'}
                            </Button>
                        )}
                        {editable && (
                            <Button
                                disabled={!id || dirty || busy || record?.refreshing || !definition.cards.length}
                                onClick={() => run(refresh)}
                                startIcon={<IconRefresh size={17} />}
                            >
                                {record?.refreshing ? 'Refreshing…' : 'Refresh'}
                            </Button>
                        )}
                        {editable && (
                            <Button
                                disabled={busy || saving || !!conflict || record?.refreshing || !definition.harness || (!dirty && !!id)}
                                onClick={() => run(save)}
                            >
                                {saving ? 'Saving…' : loadOnSave ? 'Save & load data' : 'Save draft'}
                            </Button>
                        )}
                        {canPublish && !definition.archived && definition.visibility !== 'personal' && (
                            <Button
                                variant='contained'
                                disabled={!id || busy || record?.refreshing || (!record?.published && (dirty || !record?.snapshot))}
                                onClick={() => {
                                    const ids = new Set((definition.filters || []).map((f) => f.id))
                                    const keep = (choice) =>
                                        choice ? { ...choice, filters: (choice.filters || []).filter((id) => ids.has(id)) } : null
                                    setPublishInteractive((current) =>
                                        keep(publishInteractiveTouched.current ? current : record?.publicationInteractive)
                                    )
                                    setPublishDialog(true)
                                }}
                            >
                                Publish &amp; share <IconArrowUpRight size={17} />
                            </Button>
                        )}
                        {((!published && id) || editable) && (
                            <Button
                                aria-label='More dashboard actions'
                                aria-haspopup='menu'
                                aria-expanded={Boolean(actionsAnchor)}
                                onClick={(event) => setActionsAnchor(event.currentTarget)}
                            >
                                <IconDots size={20} />
                            </Button>
                        )}
                    </div>
                )}
            </header>
            <Menu
                anchorEl={actionsAnchor}
                open={Boolean(actionsAnchor)}
                onClose={() => setActionsAnchor(null)}
                MenuListProps={{ 'aria-label': 'Dashboard actions', onClick: () => setActionsAnchor(null) }}
            >
                {editable && (
                    <MenuItem disabled={busy || dirty} onClick={() => setImportingLayout(true)}>
                        Import layout
                    </MenuItem>
                )}
                {editable && !fileBoard && (
                    <MenuItem
                        disabled={!loaded || busy || Boolean(record?.refreshing || drafts.backup || conflict || (id && !record))}
                        onClick={() => setEditingJson(true)}
                    >
                        Edit dashboard JSON
                    </MenuItem>
                )}
                {editable && id && (
                    <MenuItem disabled={busy || dirty || !record} onClick={() => run(exportLayout)}>
                        Export layout (JSON)
                    </MenuItem>
                )}
                {!published && id && (
                    <MenuItem
                        disabled={busy || dirty}
                        onClick={() => run(async () => setHistory((await client.get(path(id) + '/history')).data))}
                    >
                        Version history
                    </MenuItem>
                )}
                {!published && id && definition.visibility !== 'personal' && hasPermission('dashflows:manage') && (
                    <MenuItem disabled={busy || dirty || record?.refreshing} onClick={() => setTransferTo('')}>
                        Transfer ownership
                    </MenuItem>
                )}
                {canPublish && id && (
                    <MenuItem
                        disabled={busy || dirty || record?.refreshing}
                        onClick={() =>
                            run(async () => {
                                const { data } = await client.post(path(id) + '/archive', {
                                    revision: record.revision,
                                    archived: !definition.archived
                                })
                                adopt(data)
                                setDashboards((items) => items.map((item) => (item.id === id ? data : item)))
                            })
                        }
                    >
                        {definition.archived ? 'Restore dashboard' : 'Archive dashboard'}
                    </MenuItem>
                )}
                {canPublish && id && definition.archived && (
                    <MenuItem
                        disabled={busy || dirty || record?.refreshing}
                        onClick={() => {
                            setDeleteError('')
                            setDeleteDialog(true)
                        }}
                    >
                        Delete dashboard
                    </MenuItem>
                )}
                {editable && canPublish && definition.visibility !== 'personal' && (
                    <MenuItem disabled={busy} onClick={() => setScoping(true)}>
                        Publication audience
                    </MenuItem>
                )}
                {editable && id && (
                    <MenuItem
                        disabled={busy || dirty}
                        onClick={() =>
                            run(async () => {
                                const { data } = await client.post('/dashflows', {
                                    definition: {
                                        ...definition,
                                        title: definition.title.slice(0, 153) + ' (copy)',
                                        visibility: 'personal',
                                        intervalSeconds: 0,
                                        delivery: undefined
                                    }
                                })
                                changeRoute('/dashflows/' + data.id)
                            })
                        }
                    >
                        Make personal copy
                    </MenuItem>
                )}
            </Menu>
            {launch && (
                <DashboardLaunch
                    openFile={(question) =>
                        drafts.backup
                            ? setError('Recover or discard your backed-up draft before starting a file import.')
                            : setFileOpen({ question })
                    }
                    key={JSON.stringify([workspaceId, user, intent])}
                    harnesses={harnesses}
                    selected={suggestedHarness}
                    choose={(name) => setDefinition((d) => ({ ...d, harness: name }))}
                    initial={intent}
                    catalog={async (name, signal) =>
                        (await client.get('/dashflows/sources/' + encodeURIComponent(name), { signal, timeout: 30000 })).data.sources
                    }
                    preview={(body, signal) => client.post('/dashflows/proposal', body, { signal, timeout: DASHFLOW_QUERY_TIMEOUT_MS })}
                    prepare={
                        canPrepare
                            ? (q) => {
                                  setDefinition((d) => ({ ...d, harness: suggestedHarness }))
                                  setPrepare(q)
                              }
                            : undefined
                    }
                    onReview={(result) => {
                        setDefinition((d) => ({ ...d, harness: suggestedHarness }))
                        setAssisted(result)
                    }}
                />
            )}
            {saving && <SaveStatus />}
            {dirty && record?.refreshing && (
                <Alert severity='info'>Your changes are still here. Save draft will be available when the refresh finishes.</Alert>
            )}
            {conflict && (
                <Alert
                    severity='warning'
                    action={
                        <>
                            {!conflict.definition.audience && !conflict.definition.archived && !definition.audience && (
                                <Button disabled={busy} onClick={() => run(saveCopy)}>
                                    Save as personal copy
                                </Button>
                            )}
                            <Button
                                disabled={busy}
                                onClick={() => {
                                    if (!window.confirm('Discard your unsaved edits and load the latest draft?')) return
                                    run(async () => {
                                        const { data } = await client.get(path(id))
                                        drafts.clear()
                                        adopt(data)
                                    })
                                }}
                            >
                                Load latest
                            </Button>
                        </>
                    }
                >
                    A newer draft has conflicting changes. Your edits are still here.
                </Alert>
            )}
            {error && (
                <Alert severity='error' onClose={() => setError('')}>
                    {error}
                </Alert>
            )}
            {notice && (
                <Alert severity='success' onClose={() => setNotice('')}>
                    {notice}
                </Alert>
            )}
            {published && !publicLink && <FilterBar controller={filteredView} cards={definition.cards} onReload={() => changeRoute(0)} />}
            {!published && (
                <RefreshStatus
                    dirty={dirty || saving}
                    record={record}
                    disabled={busy || dirty || !id}
                    onRetry={() => run(refresh)}
                    cancelling={cancelling}
                    onCancel={editable && record?.refreshProgress?.runId ? cancelRefresh : undefined}
                />
            )}
            {record?.error && !record.refreshProgress && <Alert severity='warning'>{record.error}</Alert>}
            {record?.snapshot &&
                !record.snapshot.pipelineViews &&
                definition.cards.some((card) => card.source?.endsWith(':pq_pipeline_window')) && (
                    <Alert severity='info'>
                        {published
                            ? 'The owner must refresh and republish once to add prepared period and region views.'
                            : 'Refresh once to prepare all 20 period and region combinations for instant switching.'}
                    </Alert>
                )}
            {!launch && editable && supremeReady && !definition.cards.length && (
                <Alert
                    severity='info'
                    action={
                        <Button
                            disabled={busy}
                            onClick={() =>
                                run(async () => {
                                    const template = supremeCommandTemplate(sources)
                                    const { data } = await client.post('/dashflows/proposal', {
                                        mode: 'template',
                                        harness: definition.harness,
                                        question: 'GTM command center',
                                        title: 'GTM command center',
                                        cards: template.cards
                                    })
                                    setAssisted(data)
                                })
                            }
                        >
                            {busy ? 'Checking cards…' : 'Use GTM command center'}
                        </Button>
                    }
                >
                    Start with a GTM command center: pipeline, bookings, retention, forecast churn, risk signals and actionable accounts.
                </Alert>
            )}
            <section
                hidden={launch || (!!id && building && editable && !settingsOpen)}
                className={`df-toolbar ${!building && id ? 'df-toolbar-collapsed' : ''}`}
            >
                {published ? (
                    <span className='df-tag'>
                        Team access · published {date(record?.publishedAt)} ·{' '}
                        {record?.publicationInteractive || record?.publicationId ? 'Interactive' : 'Frozen'}
                    </span>
                ) : (
                    <>
                        <TextField
                            size='small'
                            label='Dashboard'
                            select
                            value={id || ''}
                            onChange={(e) => changeRoute(e.target.value ? `/dashflows/${e.target.value}` : '/dashflows')}
                            disabled={busy || dirty}
                        >
                            <MenuItem value=''>New dashboard</MenuItem>
                            {dashboards.map((d) => (
                                <MenuItem key={d.id} value={d.id}>
                                    {d.definition.title}
                                    {d.definition.archived ? ' (archived)' : ''}
                                </MenuItem>
                            ))}
                            {id && !dashboards.some((d) => d.id === id) && <MenuItem value={id}>{definition.title}</MenuItem>}
                        </TextField>
                        <TextField
                            size='small'
                            label='Ownership'
                            select
                            value={definition.visibility || 'team'}
                            disabled={!!id || !editable || busy}
                            onChange={(e) => change({ visibility: e.target.value, delivery: undefined })}
                        >
                            <MenuItem value='team'>Team dashboard</MenuItem>
                            <MenuItem value='personal'>Personal dashboard</MenuItem>
                        </TextField>
                        <TextField
                            size='small'
                            select
                            label='Dashboard theme'
                            disabled={!editable || busy}
                            value={definition.theme || ''}
                            SelectProps={{ displayEmpty: true }}
                            InputLabelProps={{ shrink: true }}
                            onChange={(e) => change({ theme: e.target.value || undefined })}
                        >
                            <MenuItem value=''>Classic</MenuItem>
                            <MenuItem value='light'>Light</MenuItem>
                            <MenuItem value='dark'>Dark</MenuItem>
                            <MenuItem value='high-visibility'>High visibility</MenuItem>
                            <MenuItem value='office'>Office</MenuItem>
                            {Object.entries(themes).map(([key, name]) => (
                                <MenuItem key={key} value={key}>
                                    {name}
                                </MenuItem>
                            ))}
                        </TextField>
                        <TextField
                            size='small'
                            label='Title'
                            value={definition.title}
                            disabled={!editable || busy}
                            onChange={(e) => change({ title: e.target.value })}
                        />
                        <TextField
                            size='small'
                            select
                            label={fileBoard ? 'Data source' : 'Harness'}
                            value={definition.harness}
                            disabled={!editable || busy || !!definition.cards.length}
                            onChange={(e) => change({ harness: e.target.value })}
                        >
                            {fileBoard && <MenuItem value={definition.harness}>{sources[0]?.name || 'Private dataset'}</MenuItem>}
                            {harnesses.map((h) => (
                                <MenuItem key={h.name} value={h.name}>
                                    {h.name}
                                </MenuItem>
                            ))}
                        </TextField>
                        {editable &&
                            hasPermission('chatflows:update') &&
                            harnesses.find((h) => h.name === definition.harness)?.canvasId && (
                                <Button
                                    href={
                                        '/harnesscanvas/' +
                                        encodeURIComponent(harnesses.find((h) => h.name === definition.harness).canvasId)
                                    }
                                    target='_blank'
                                    rel='noopener'
                                >
                                    Open source SQL editor
                                </Button>
                            )}
                        {!fileBoard && hasPermission('dashflows:author-sql') && (
                            <Button href={'/dashflows-sql?harness=' + encodeURIComponent(definition.harness || '')}>SQL datasets</Button>
                        )}
                        <TextField
                            size='small'
                            select
                            label='Refresh draft'
                            value={definition.intervalSeconds}
                            disabled={fileBoard || !editable || busy}
                            onChange={(e) => change({ intervalSeconds: e.target.value, delivery: undefined })}
                        >
                            {REFRESH_OPTIONS.map((option) => (
                                <MenuItem key={option.value} value={option.value}>
                                    {option.label}
                                </MenuItem>
                            ))}
                        </TextField>
                        {definition.visibility === 'personal' && definition.intervalSeconds === 604800 && (
                            <TextField
                                select
                                size='small'
                                label='Email my account'
                                disabled={!editable || busy}
                                value={definition.delivery || 'off'}
                                onChange={(e) => change({ delivery: e.target.value === 'off' ? undefined : e.target.value })}
                            >
                                <MenuItem value='off'>Off</MenuItem>
                                <MenuItem value='weekly'>Weekly report link</MenuItem>
                                <MenuItem value='threshold'>If at or above an alert limit</MenuItem>
                            </TextField>
                        )}
                        <TextField
                            size='small'
                            select
                            label='Refresh on opening draft'
                            value={definition.refreshOnOpenSeconds || 0}
                            disabled={fileBoard || !editable || busy}
                            onChange={(e) => change({ refreshOnOpenSeconds: e.target.value })}
                        >
                            <MenuItem value={0}>Off</MenuItem>
                            <MenuItem value={3600}>After one hour</MenuItem>
                            <MenuItem value={86400}>After one day</MenuItem>
                        </TextField>
                    </>
                )}
            </section>
            {editable && definition.theme === 'brand' && (
                <label>
                    Brand accent{' '}
                    <input
                        type='color'
                        disabled={busy}
                        value={definition.accent || '#845ce4'}
                        onChange={(e) => change({ accent: e.target.value })}
                    />
                </label>
            )}
            {!fileBoard && !launch && editable && !busy && definition.harness && (!definition.cards.length || !pageCards.length) && (
                <section className='df-start'>
                    <div>
                        <small>GRASP / START HERE</small>
                        <h2>What do you need to decide?</h2>
                        <p>
                            {sources.length
                                ? 'Choose a review, compare performance or describe a report in your own words.'
                                : 'No approved sources available yet. A team SQL author can prepare one.'}
                        </p>
                    </div>
                    {sources.length ? (
                        <>
                            <Button onClick={() => setAssisted({ guided: true })}>Guide me</Button>
                            <Button onClick={() => setAssisted('create')}>Describe a dashboard</Button>
                        </>
                    ) : (
                        canPrepare && <Button onClick={() => setPrepare('')}>Prepare a source</Button>
                    )}
                </section>
            )}
            <div className='df-studio'>
                {editable && !present && (
                    <>
                        <Button disabled={!drafts.undo || busy} onClick={drafts.undo || undefined}>
                            Undo
                        </Button>
                        <Button disabled={!drafts.redo || busy} onClick={drafts.redo || undefined}>
                            Redo
                        </Button>
                        {drafts.saved && dirty && <small>Backed up in this tab</small>}
                        {!!pageCards.length && (
                            <Button
                                disabled={busy}
                                onClick={() => {
                                    change({ cards: arrange(definition.cards, current) })
                                    setBuilding(true)
                                    setTimeout(() => flow?.fitView(), 100)
                                }}
                            >
                                Auto-arrange
                            </Button>
                        )}
                        {definition.cards.length > 0 && (
                            <Button
                                disabled={busy || pages.length >= MAX_PAGES || definition.cards.length >= MAX_CARDS}
                                onClick={() => {
                                    setPageName('')
                                }}
                            >
                                + Page
                            </Button>
                        )}
                        {!!pageCards.length && (
                            <Button
                                title='Tidy this page: group cards, resize tables and arrange the layout. Undo to revert.'
                                disabled={busy}
                                onClick={() => {
                                    change({
                                        cards: designPage(definition.cards, current, displayedSnapshot?.cards),
                                        theme: definition.theme || 'cuttlely'
                                    })
                                    setNotice(
                                        'Grouped cards, sized tables and long series, and switched ordered dates to trends. Undo to revert.'
                                    )
                                }}
                            >
                                Polish page
                            </Button>
                        )}
                        {!!capacity && !!definition.harness && (
                            <Button
                                title='Copy cards from another dashboard in this workspace'
                                disabled={busy}
                                onClick={() => setReuse(true)}
                            >
                                Reuse cards
                            </Button>
                        )}
                        {canPrepare && definition.harness && (
                            <Button disabled={busy} onClick={() => setPrepare('')}>
                                Prepare a source
                            </Button>
                        )}
                    </>
                )}
                {pages.length > 0 &&
                    [...new Set([...pages, current])].map((name) => (
                        <button
                            className='df-tab'
                            aria-pressed={current === name}
                            key={name}
                            onClick={() => {
                                setPage(name)
                                setFilters({})
                                setEvidence(null)
                                setTimeout(() => flow?.fitView(), 60)
                            }}
                        >
                            {name}
                        </button>
                    ))}
                {Object.values(filters).some(Boolean) && <Button onClick={() => setFilters({})}>Reset filters</Button>}
                {!!record?.snapshot && (
                    <>
                        <Button title='Open a meeting brief with highlights and data checks' onClick={() => setBrief(true)}>
                            Review insights
                        </Button>
                        <Button
                            onClick={() => {
                                setBuilding(false)
                                setPresent(!present)
                            }}
                        >
                            {present ? 'Exit presentation' : 'Present'}
                        </Button>
                    </>
                )}
            </div>
            {editable && pageName !== null && (
                <Dialog open fullWidth maxWidth='xs' onClose={() => setPageName(null)}>
                    <DialogTitle>Add a dashboard page</DialogTitle>
                    <DialogContent sx={{ '&&': { pt: 1 } }}>
                        <TextField
                            fullWidth
                            label='Page name'
                            value={pageName}
                            onChange={(e) => setPageName(e.target.value)}
                            inputProps={{ maxLength: 48 }}
                            helperText='Add a card to keep this page when you save.'
                        />
                    </DialogContent>
                    <DialogActions>
                        <Button onClick={() => setPageName(null)}>Cancel</Button>
                        <Button
                            disabled={!pageName.trim() || pages.includes(pageName.trim())}
                            onClick={() => {
                                setPage(pageName.trim())
                                setNewPage(pageName.trim())
                                setBuilding(true)
                                setFilters({})
                                setPageName(null)
                            }}
                        >
                            Create page
                        </Button>
                    </DialogActions>
                </Dialog>
            )}
            {reuse && editable && (
                <ReuseCards
                    dashboards={dashboards}
                    capacity={capacity}
                    harness={definition.harness}
                    personal={definition.visibility === 'personal'}
                    onClose={() => setReuse(false)}
                    onApply={(cards) => {
                        const clones = cards.map(({ note: _note, review: _review, ...card }) => ({
                            ...card,
                            page: current,
                            id: crypto.randomUUID()
                        }))
                        change({ cards: arrange([...definition.cards, ...clones], current) })
                        setReuse(false)
                        setLoadOnSave(true)
                    }}
                />
            )}
            {prepare !== null && canPrepare && (
                <PrepareSource
                    client={client}
                    harness={definition.harness}
                    question={prepare?.question ?? prepare}
                    onClose={() => setPrepare(null)}
                    onSaved={async (question, saved) => {
                        const { data } = await client.get('/dashflows/sources/' + encodeURIComponent(definition.harness))
                        setSources(data.sources)
                        setPrepare(null)
                        const key = 'ds_' + saved.datasetId.replaceAll('-', '') + '_v' + saved.version
                        setAssisted({
                            question,
                            single: prepare?.single,
                            placement: prepare?.placement,
                            preferred: 'dataset_' + key + ':0:' + key
                        })
                        setNotice('Tested source saved. Review your request to use it.')
                    }}
                />
            )}
            {brief && (
                <Briefing
                    client={client}
                    warning={
                        record?.error
                            ? 'Refresh failed. This review uses the last successful snapshot.'
                            : record?.refreshing
                            ? 'Refresh in progress. This review uses the previous snapshot.'
                            : dirty
                            ? 'There are unsaved changes. Save and refresh to check the results.'
                            : ''
                    }
                    nodes={nodes}
                    title={definition.title}
                    filters={filters}
                    onClose={() => setBrief(false)}
                    harness={editable && !fileBoard ? definition.harness : null}
                    canExport={!publicLink && hasPermission('dashflows:export')}
                    onInspect={(card, snapshot) => {
                        setBrief(false)
                        inspect(card, snapshot)
                    }}
                />
            )}
            {!!choices.size && (
                <section className='df-toolbar'>
                    {[...choices].map(([field, values]) => (
                        <TextField
                            key={field}
                            size='small'
                            label={field.replaceAll('_', ' ')}
                            select
                            value={filters[field] || ''}
                            onChange={(e) => {
                                setEvidence(null)
                                setFilters({ ...filters, [field]: e.target.value })
                            }}
                        >
                            <MenuItem value=''>All values</MenuItem>
                            {[...values].sort().map((value) => (
                                <MenuItem value={value} key={value}>
                                    {value}
                                </MenuItem>
                            ))}
                        </TextField>
                    ))}
                </section>
            )}
            {!building && pipelineSource && (editable || record?.snapshot?.pipelineViews) && (
                <div className='df-window-filter'>
                    <div>
                        <strong>Pipeline lens</strong>
                        <small>
                            Prepared pipeline views · YTD and renewal cohorts retain their own periods · dates are frozen at refresh
                        </small>
                    </div>
                    <label>
                        Date range
                        <select
                            disabled={busy}
                            aria-label='Date range'
                            value={range}
                            onChange={(e) => {
                                const key = e.target.value
                                setRange(key)
                                if (key !== 'custom') choosePreset(key, pipelineFilters.region)
                            }}
                        >
                            {RANGE_OPTIONS.filter(([key]) => editable || key !== 'custom' || range === 'custom').map(([key, label]) => (
                                <option key={key} value={key} disabled={published && key === 'custom'}>
                                    {published && key === 'custom' ? 'Published default' : label}
                                </option>
                            ))}
                        </select>
                    </label>
                    <label>
                        Region
                        <select
                            disabled={busy}
                            aria-label='Region'
                            value={pipelineFilters.region}
                            onChange={(e) => {
                                if (range !== 'custom' || published) choosePreset(range === 'custom' ? '30' : range, e.target.value)
                                else {
                                    const filters = { ...pipelineFilters, region: e.target.value }
                                    setPipelineFilters(filters)
                                    void run(() => applyPipeline(filters))
                                }
                            }}
                        >
                            {['ALL', 'AMER', 'EMEA', 'APJ'].map((region) => (
                                <option key={region}>{region}</option>
                            ))}
                        </select>
                    </label>
                    {editable && range === 'custom' && (
                        <>
                            <label>
                                From
                                <input
                                    type='date'
                                    disabled={busy}
                                    value={pipelineFilters.start_date}
                                    onChange={(e) => {
                                        const filters = { ...pipelineFilters, start_date: e.target.value }
                                        setPipelineFilters(filters)
                                        if (filters.start_date && filters.end_date > filters.start_date)
                                            void run(() => applyPipeline(filters))
                                    }}
                                />
                            </label>
                            <label>
                                Until (excluded)
                                <input
                                    type='date'
                                    disabled={busy}
                                    value={pipelineFilters.end_date}
                                    onChange={(e) => {
                                        const filters = { ...pipelineFilters, end_date: e.target.value }
                                        setPipelineFilters(filters)
                                        if (filters.start_date && filters.end_date > filters.start_date)
                                            void run(() => applyPipeline(filters))
                                    }}
                                />
                            </label>
                            <Button
                                disabled={
                                    busy || !id || !pipelineFilters.start_date || pipelineFilters.end_date <= pipelineFilters.start_date
                                }
                                onClick={() => run(() => applyPipeline(pipelineFilters))}
                            >
                                Refresh range
                            </Button>
                        </>
                    )}
                </div>
            )}
            {!building && nodes.length > 0 && (
                <section className='df-command-board'>
                    {!dirty && !record?.refreshing && <Attention nodes={nodes} inspect={inspect} />}
                    {[
                        ['Key metrics', 'df-kpi-grid', nodes.filter(({ data }) => data.card.kind === 'metric')],
                        ['Charts', 'df-chart-grid', nodes.filter(({ data }) => !['metric', 'table'].includes(data.card.kind))],
                        ['Records', 'df-action-grid', nodes.filter(({ data }) => data.card.kind === 'table')]
                    ]
                        .filter(([, , group]) => group.length)
                        .map(([title, layout, group]) => (
                            <section key={layout} aria-label={title}>
                                <div className='df-section-heading'>
                                    <h2>{title}</h2>
                                </div>
                                <div className={layout}>
                                    {group.map((node) => (
                                        <DashboardCard key={node.id} data={node.data} />
                                    ))}
                                </div>
                            </section>
                        ))}
                </section>
            )}
            {!launch && (building || !nodes.length) && (
                <div className='df-workspace' inert={saving ? '' : undefined}>
                    {editable && (
                        <aside className='df-palette'>
                            <h2>Card library</h2>
                            <p>Drag a card onto the canvas or select one. Resize it from the lower-right corner.</p>
                            <input
                                type='search'
                                aria-label='Find a module'
                                placeholder='Find a module'
                                value={library}
                                onChange={(e) => setLibrary(e.target.value)}
                            />
                            {Object.entries(cardTypes)
                                .filter(([, v]) => v[1].toLowerCase().includes(library.toLowerCase()))
                                .map(([kind, [Glyph, title]]) => (
                                    <button
                                        key={kind}
                                        draggable={!!sources.length && !busy}
                                        disabled={!sources.length || busy || !capacity}
                                        onDragStart={(e) => e.dataTransfer.setData('application/dashflow', kind)}
                                        onClick={() => add(kind)}
                                    >
                                        <Glyph size={19} aria-hidden='true' />
                                        <strong>{title}</strong>
                                        <IconPlus size={13} aria-hidden='true' />
                                    </button>
                                ))}
                            <h2>Analysis</h2>
                            {Object.entries(views)
                                .filter(([, v]) => v[1].toLowerCase().includes(library.toLowerCase()))
                                .map(([key, [kind, name, description]]) => (
                                    <button
                                        key={key}
                                        title={description}
                                        draggable={editable && !busy}
                                        disabled={!sources.length || busy || !capacity}
                                        onDragStart={(e) => e.dataTransfer.setData('application/dashflow', key)}
                                        onClick={() => add(kind, null, { view: key })}
                                    >
                                        <IconSparkles size={16} />
                                        <strong>{name}</strong>
                                        <IconPlus size={13} />
                                    </button>
                                ))}
                            {definition.harness && !sources.length && (
                                <p className='df-help'>
                                    No eligible pins found. Test and publish a PostgreSQL query in this harness first. Secure parameters are
                                    excluded.
                                </p>
                            )}
                        </aside>
                    )}
                    <div
                        ref={canvasRef}
                        className={`df-canvas ${published && compact ? 'df-stacked' : ''}`}
                        onDragOver={(e) => {
                            e.preventDefault()
                            e.dataTransfer.dropEffect = 'move'
                        }}
                        onDrop={(e) => {
                            e.preventDefault()
                            const kind = e.dataTransfer.getData('application/dashflow')
                            if (Object.hasOwn(views, kind))
                                add(views[kind][0], flow?.screenToFlowPosition({ x: e.clientX, y: e.clientY }), { view: kind })
                            else if (['metric', 'bar', 'trend', 'donut', 'table', 'scatter', 'pipeline', 'pivot', 'stacked'].includes(kind))
                                add(kind, flow?.screenToFlowPosition({ x: e.clientX, y: e.clientY }))
                        }}
                    >
                        {published && compact ? (
                            nodes.map((node) => <DashboardCard key={node.id} data={node.data} />)
                        ) : (
                            <ReactFlow
                                nodes={nodes}
                                edges={[]}
                                nodeTypes={nodeTypes}
                                onInit={setFlow}
                                onMove={(_event, { zoom }) =>
                                    canvasRef.current?.style.setProperty('--df-grip', String(Math.max(1, Math.min(2.5, 1 / zoom))))
                                }
                                fitView
                                minZoom={0.25}
                                maxZoom={1.5}
                                nodesConnectable={false}
                                deleteKeyCode={null}
                                onNodeDragStop={(_e, node) =>
                                    change({
                                        cards: definition.cards.map((c) =>
                                            c.id === node.id
                                                ? {
                                                      ...c,
                                                      x: Math.max(0, Math.min(5000, node.position.x)),
                                                      y: Math.max(0, Math.min(5000, node.position.y))
                                                  }
                                                : c
                                        )
                                    })
                                }
                            >
                                <Background color='#364446' gap={24} size={1} />
                                <Controls showInteractive={false} />
                            </ReactFlow>
                        )}
                        {!nodes.length && (
                            <div className='df-empty'>
                                <IconLayoutDashboard size={42} stroke={1.2} />
                                <h2>{editable ? 'Add your first card' : 'No cards on this dashboard'}</h2>
                                {editable && (
                                    <p>
                                        {definition.harness
                                            ? sources.length
                                                ? 'Choose Add card and describe the chart you want, or drag a visualization here.'
                                                : 'Select a harness with a tested data source.'
                                            : 'Select a harness to see its available data sources.'}
                                    </p>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            )}
            <footer className='df-footer'>
                <span>
                    <span className='df-dot' />{' '}
                    {record?.refreshing
                        ? 'Preparing dashboard…'
                        : busy
                        ? 'Working…'
                        : dirty
                        ? 'Unsaved draft'
                        : record?.snapshot
                        ? 'Showing saved data from the last refresh'
                        : 'Awaiting first refresh'}
                </span>
                <span>
                    {definition.cards.length} cards · {date(record?.snapshot?.refreshedAt)}
                    {record?.nextRefresh ? ` · Next draft refresh ${date(record.nextRefresh)}` : ''}
                </span>
            </footer>
            {!published && (
                <p className='df-footnote'>
                    {fileBoard
                        ? 'Private dataset · Refresh recalculates the saved copy. Changes to your original file stay on your device.'
                        : 'Team links require sign-in. Publish explicitly to share a public snapshot. Scheduled refreshes update the draft.'}
                </p>
            )}
            {scoping && (
                <ReaderScopes
                    audience={definition.audience}
                    onClose={() => setScoping(false)}
                    onApply={(audience) => {
                        change({ audience })
                        setPublishPublic(false)
                        setScoping(false)
                    }}
                />
            )}
            <Dialog open={transferTo !== null} onClose={() => setTransferTo(null)}>
                <DialogTitle>Transfer team dashboard</DialogTitle>
                <DialogContent className='df-form'>
                    <p>The new owner will refresh and republish the dashboard. Its current publication and schedule will end.</p>
                    <TextField
                        label='New owner’s team member ID'
                        value={transferTo || ''}
                        onChange={(e) => setTransferTo(e.target.value)}
                    />
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setTransferTo(null)}>Cancel</Button>
                    <Button
                        disabled={busy || !transferTo?.trim()}
                        onClick={() =>
                            run(async () => {
                                const { data } = await client.post(path(id) + '/owner', {
                                    owner: transferTo.trim(),
                                    revision: record.revision
                                })
                                adopt(data)
                                setTransferTo(null)
                            })
                        }
                    >
                        Transfer ownership
                    </Button>
                </DialogActions>
            </Dialog>
            <Dialog open={history !== null} onClose={() => setHistory(null)} fullWidth>
                <DialogTitle>Definition history</DialogTitle>
                <DialogContent>
                    {history?.length
                        ? [...history].reverse().map((item) => (
                              <div key={item.revision}>
                                  Revision {item.revision} · {item.definition.title} · {item.definition.cards.length} cards
                                  {editable && !definition.archived && (
                                      <Button
                                          disabled={busy}
                                          onClick={() =>
                                              run(async () => {
                                                  const { data } = await client.put(path(id), {
                                                      revision: record.revision,
                                                      definition: item.definition
                                                  })
                                                  adopt(data)
                                                  setHistory(null)
                                              })
                                          }
                                      >
                                          Restore as draft
                                      </Button>
                                  )}
                              </div>
                          ))
                        : 'No earlier revisions.'}
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setHistory(null)}>Close</Button>
                </DialogActions>
            </Dialog>
            {launch && databaseDialog}
            {fileDialog}
            {editingJson &&
                editable &&
                !fileBoard &&
                !busy &&
                !drafts.backup &&
                !conflict &&
                !record?.refreshing &&
                (!id || record?.id === id) && (
                    <DashboardJson
                        key={JSON.stringify([workspaceId, user, id, record?.revision])}
                        client={client}
                        harnesses={harnesses}
                        definition={definition}
                        existing={Boolean(id)}
                        download={downloadFile}
                        onClose={() => setEditingJson(false)}
                        onApply={(next) => {
                            drafts.remember()
                            restore(next)
                            setSamples(new Map())
                            setPage(PAGE)
                            setLoadOnSave(false)
                            setBuilding(true)
                            setEditingJson(false)
                            setError('')
                            setNotice('JSON applied to this tab. Review your cards, then choose Save draft or Undo.')
                        }}
                    />
                )}
            {importingLayout && editable && (
                <LayoutImport
                    client={client}
                    key={workspaceId}
                    harnesses={harnesses}
                    onClose={() => setImportingLayout(false)}
                    onImported={(dashboardId) => {
                        setImportingLayout(false)
                        changeRoute(path(dashboardId))
                    }}
                />
            )}
            {assisted === 'edit' && editable && (
                <EditWithAI
                    key={id || definition.harness}
                    definition={definition}
                    onClose={() => setAssisted(false)}
                    page={capacity > 0 && sources.length ? cardPage : undefined}
                    onAdd={(question, proposal) => setAssisted({ single: true, question, ...proposal })}
                    onBuild={(question) => setAssisted({ question })}
                    onUse={(patch) => {
                        change(patch)
                        setAssisted(false)
                    }}
                />
            )}
            {(assisted === 'create' ||
                assisted?.definition ||
                assisted?.placement ||
                assisted?.guided ||
                assisted?.question !== undefined) &&
                editable && (
                    <AssistedDashboard
                        page={assisted?.single || (assisted?.placement && pageCards.length) ? cardPage : undefined}
                        cardKind={assisted?.placement?.kind}
                        guided={assisted?.guided}
                        breakdown={assisted?.breakdown}
                        preferred={assisted?.preferred}
                        initialQuestion={assisted?.question || views[assisted?.placement?.view]?.[2]}
                        businessView={assisted?.placement?.view}
                        onPrepare={
                            canPrepare
                                ? (q) => {
                                      setAssisted(false)
                                      setPrepare({ question: q, placement: assisted.placement, single: assisted.single })
                                  }
                                : undefined
                        }
                        onManual={
                            assisted?.single
                                ? () => {
                                      setAssisted(false)
                                      setWizard(true)
                                  }
                                : assisted?.placement
                                ? () => {
                                      setEditor(assisted.placement)
                                      setAssisted(false)
                                  }
                                : undefined
                        }
                        initialProposal={assisted?.definition || assisted?.clarification ? assisted : undefined}
                        key={definition.harness}
                        harness={definition.harness}
                        sources={sources}
                        maxCards={assisted?.single || assisted?.placement ? 1 : capacity}
                        onClose={() => setAssisted(false)}
                        allowPersonalSave={launch && !drafts.backup}
                        saveError={launch ? error : undefined}
                        saving={busy}
                        onUse={(proposal, schemas, personalSave, sample) => {
                            if (
                                proposal.harness !== definition.harness ||
                                proposal.cards.length > capacity ||
                                (assisted?.single && proposal.cards.length !== 1)
                            )
                                return
                            if (schemas) {
                                setSources((current) =>
                                    current.map((s) => {
                                        const match = schemas.find((item) => item.key === s.key && item.hash === s.hash)
                                        return match ? { ...s, columns: match.columns } : s
                                    })
                                )
                                setLoadOnSave(true)
                            }
                            const cards = proposal.cards.map((c) => ({
                                ...c,
                                ...(current !== PAGE ? { page: current } : {}),
                                ...(assisted?.placement?.view ? { view: assisted.placement.view } : {}),
                                id: crypto.randomUUID(),
                                x: assisted?.placement?.x ?? c.x,
                                y: assisted?.placement?.y ?? c.y
                            }))
                            const patchFor = (d) => {
                                const placed = []
                                const samePage = (c) => (c.page || PAGE) === current
                                const existing = d.cards.filter(samePage)
                                if (!launch)
                                    for (const card of cards) {
                                        const neighbours = [...existing, ...placed]
                                        const initial =
                                            card.x !== undefined && card.y !== undefined ? card : placeCards([card], neighbours)[0]
                                        placed.push({ ...card, ...keepOrMove(neighbours, initial, cardFootprint(card)) })
                                    }
                                return {
                                    cards: [...d.cards, ...(launch ? arrange(cards, current) : placed)],
                                    ...(!assisted?.single && !assisted?.breakdown && !assisted?.placement && proposal.theme
                                        ? { theme: proposal.theme }
                                        : {}),
                                    ...(!assisted?.single && !assisted?.breakdown && d.title === blank.title
                                        ? { title: proposal.title }
                                        : {})
                                }
                            }
                            if (personalSave && launch && !drafts.backup && !busy) {
                                return run(async () => {
                                    await save(
                                        { ...definitionRef.current, ...patchFor(definitionRef.current), visibility: 'personal' },
                                        true
                                    )
                                    setAssisted(false)
                                })
                            }
                            change(patchFor)
                            if (sample) {
                                setSamples((previous) =>
                                    new Map(
                                        [...previous].filter(([id, entry]) => {
                                            const card = definitionRef.current.cards.find((c) => c.id === id)
                                            return card && isEqual(entry.binding, bindingOf(card))
                                        })
                                    ).set(cards[0].id, { sample, binding: bindingOf(cards[0]) })
                                )
                                setNotice('Added “' + cards[0].title + '” to your draft. Save & load data to refresh the dashboard.')
                                if (building)
                                    setTimeout(() => flow?.fitView?.({ nodes: [{ id: cards[0].id }], maxZoom: 1, duration: 250 }), 100)
                            }
                            setAssisted(false)
                            if (!assisted?.single) setBuilding(true)
                        }}
                    />
                )}
            {wizard && (
                <GuidedCard
                    sources={sources}
                    theme={definition.theme}
                    accent={definition.accent}
                    createHref={
                        !fileBoard && hasPermission('dashflows:author-sql')
                            ? '/dashflows-sql?harness=' + encodeURIComponent(definition.harness)
                            : undefined
                    }
                    createLabel={!fileBoard && hasPermission('dashflows:author-sql') ? 'Create a SQL dataset' : 'Upload a spreadsheet'}
                    onCreate={fileBoard || !hasPermission('dashflows:author-sql') ? openUpload : undefined}
                    createError={uploadProblem}
                    onClose={() => {
                        setWizard(false)
                        setUploadProblem('')
                    }}
                    onChoose={(initial) => {
                        setUploadProblem('')
                        setWizard(false)
                        add(initial.kind, null, initial)
                    }}
                />
            )}
            <DashflowDialogTheme theme={definition.theme}>
                <Dialog
                    open={!!editor}
                    onClose={closeEditor}
                    fullWidth
                    maxWidth='sm'
                    aria-labelledby='df-card-settings-title'
                    PaperProps={{
                        'data-df-theme': definition.theme,
                        className: 'df-dialog',
                        style: definition.theme === 'brand' ? { '--df-accent': definition.accent } : undefined
                    }}
                >
                    <DialogTitle id='df-card-settings-title'>Card settings</DialogTitle>
                    <DialogContent>
                        {editor && (
                            <div className='df-form'>
                                <p className='df-dialog-sub'>
                                    {cardTypeLabel(editor, chartLabels)} · {editor.title.trim() || 'New card'}
                                </p>
                                <TextField
                                    label='Card title'
                                    value={editor.title}
                                    onChange={(e) => setEditor({ ...editor, title: e.target.value })}
                                />
                                <ReviewThread review={editor.review} onChange={(review) => setEditor({ ...editor, review })} />
                                <TextField
                                    label='Note for readers (optional)'
                                    inputProps={{ maxLength: 500 }}
                                    value={editor.note || ''}
                                    onChange={(e) => setEditor({ ...editor, note: e.target.value.trim() ? e.target.value : undefined })}
                                />
                                <TextField
                                    label='Page'
                                    value={editor.page || PAGE}
                                    inputProps={{ maxLength: 48 }}
                                    onChange={(e) => setEditor({ ...editor, page: e.target.value })}
                                />
                                <TextField
                                    select
                                    label='Chart type'
                                    helperText='How this card is drawn.'
                                    value={cardTypeValue(editor)}
                                    onChange={(e) => setEditor(applyCardType(editor, e.target.value))}
                                >
                                    {Object.entries(chartLabels).flatMap(([kind, title]) => [
                                        <MenuItem key={kind} value={'kind:' + kind} disabled={!!editor.comparison && kind !== editor.kind}>
                                            {title}
                                        </MenuItem>,
                                        ...Object.entries(views)
                                            .filter(([, v]) => v[0] === kind)
                                            .map(([key, v]) => (
                                                <MenuItem
                                                    key={key}
                                                    value={'view:' + key}
                                                    sx={{ pl: 4 }}
                                                    disabled={!!editor.comparison && kind !== editor.kind}
                                                >
                                                    {v[1]}
                                                </MenuItem>
                                            ))
                                    ])}
                                </TextField>
                                {['variance', 'threshold', 'goal', 'bullet'].includes(editor.view) && (
                                    <TextField
                                        label='Target or baseline'
                                        type='number'
                                        value={editor.target ?? ''}
                                        onChange={(e) =>
                                            setEditor({ ...editor, target: e.target.value === '' ? undefined : Number(e.target.value) })
                                        }
                                    />
                                )}
                                {editor.view === 'countdown' && (
                                    <TextField
                                        label='Deadline (UTC)'
                                        InputLabelProps={{ shrink: true }}
                                        type='date'
                                        value={editor.due || ''}
                                        onChange={(e) => setEditor({ ...editor, due: e.target.value || undefined })}
                                    />
                                )}
                                <SourcePicker
                                    client={client}
                                    harness={definition.harness}
                                    kind={editor.kind}
                                    card={editor}
                                    sources={fileBoard ? sources : undefined}
                                    onLoaded={setEditorCatalog}
                                    onChange={(next, previous) => {
                                        if (
                                            previous &&
                                            previous.hash === next.hash &&
                                            (next.key === editor.source || next.aliasKeys?.includes(editor.source))
                                        )
                                            return
                                        const result = reconcileCardForSource(
                                            { ...editor, params: editorParams },
                                            next,
                                            editor.kind,
                                            previous
                                        )
                                        setExactProblem('')
                                        setClearedFields(result.cleared)
                                        setEditor({
                                            ...result.card,
                                            id: editor.id,
                                            paramsText: JSON.stringify(result.card.params, null, 2)
                                        })
                                    }}
                                />
                                {!!clearedFields.length && (
                                    <p role='status'>
                                        Cleared because the new source does not have them:{' '}
                                        {clearedFields.map((item) => item.field).join(', ')}
                                    </p>
                                )}
                                <p>{source?.purpose}</p>
                                <TextField
                                    label='What this card covers'
                                    helperText='Shown under the title, e.g. "All regions, 2026". Make sure it matches the filters below.'
                                    value={editor.scope}
                                    onChange={(e) => setEditor({ ...editor, scope: e.target.value })}
                                />
                                <TextField
                                    label='Card width'
                                    select
                                    value={editor.width ? 'custom' : editor.size || ''}
                                    onChange={(e) =>
                                        setEditor({ ...editor, width: undefined, height: undefined, size: e.target.value || undefined })
                                    }
                                >
                                    {editor.width && (
                                        <MenuItem disabled value='custom'>
                                            Custom · {editor.width} × {editor.height}
                                        </MenuItem>
                                    )}
                                    <MenuItem value=''>Standard</MenuItem>
                                    <MenuItem value='wide'>Wide</MenuItem>
                                    <MenuItem value='full'>Full width</MenuItem>
                                </TextField>
                                <ParamControls
                                    specs={source?.params || []}
                                    params={editorParams}
                                    problems={cardCheck.problems}
                                    onChange={(params) => {
                                        setExactProblem('')
                                        setEditor({ ...editor, paramsText: JSON.stringify(params, null, 2) })
                                    }}
                                />
                                {['bar', 'donut'].includes(editor.kind) && (
                                    <TextField
                                        label='Display sort'
                                        select
                                        value={editor.sort || 'source'}
                                        onChange={(e) => setEditor({ ...editor, sort: e.target.value })}
                                    >
                                        <MenuItem value='source'>Source order</MenuItem>
                                        <MenuItem value='value-desc'>Value: high to low</MenuItem>
                                        <MenuItem value='value-asc'>Value: low to high</MenuItem>
                                    </TextField>
                                )}
                                <AdvancedCardData
                                    key={editor.id || 'new'}
                                    expand={!!editor.lookup || !!editor.filterField}
                                    card={{ ...editor, params: editorParams }}
                                    specs={source?.params}
                                    onInvalid={setExactProblem}
                                    onChange={(patch) =>
                                        setEditor({
                                            ...editor,
                                            ...patch,
                                            ...(patch.params ? { paramsText: JSON.stringify(patch.params, null, 2) } : {})
                                        })
                                    }
                                >
                                    {source && !editor.rowsPath && !editor.completePath && !source.key.endsWith(':pq_pipeline_window') && (
                                        <LookupBuilder
                                            key={source.key}
                                            primary={source}
                                            sources={sources}
                                            lookup={editor.lookup}
                                            onChange={(lookup) => setEditor({ ...editor, lookup })}
                                        />
                                    )}
                                    {source && !editor.rowsPath && (
                                        <TextField
                                            label='Dashboard filter field (optional)'
                                            select={!editor.aggregateSql}
                                            value={editor.filterField || ''}
                                            onChange={(e) => setEditor({ ...editor, filterField: e.target.value })}
                                        >
                                            {!editor.aggregateSql && [
                                                <MenuItem key='' value=''>
                                                    None
                                                </MenuItem>,
                                                ...outputSource.columns.map((column) => (
                                                    <MenuItem key={column.name} value={column.name}>
                                                        {column.name}
                                                    </MenuItem>
                                                ))
                                            ]}
                                        </TextField>
                                    )}
                                </AdvancedCardData>
                                {source && !editor.rowsPath && !editor.completePath && (
                                    <>
                                        {!editor.comparison && (
                                            <MeasureBuilder key={source.key} source={outputSource} editor={editor} onChange={setEditor} />
                                        )}
                                        <PeriodComparison source={outputSource} editor={editor} onChange={setEditor} />
                                    </>
                                )}
                                {['valueField', 'labelField', 'seriesField']
                                    .filter(
                                        (slot) =>
                                            slot === 'valueField' ||
                                            (slot === 'labelField' &&
                                                ['bar', 'trend', 'donut', 'scatter', 'pipeline', 'pivot', 'stacked'].includes(
                                                    editor.kind
                                                )) ||
                                            (slot === 'seriesField' && ['pivot', 'stacked'].includes(editor.kind))
                                    )
                                    .map((slot) => (
                                        <FieldSelect
                                            key={slot}
                                            card={editor}
                                            slot={slot}
                                            source={source}
                                            outputColumns={
                                                editor.aggregateSql || editor.lookup || editor.comparison
                                                    ? cardCheck.outputColumns
                                                    : undefined
                                            }
                                            problems={cardCheck.problems}
                                            onChange={(value) => setEditor({ ...editor, [slot]: value || undefined })}
                                        />
                                    ))}
                                {editor.kind === 'table' && (
                                    <TableFields
                                        card={editor}
                                        source={source}
                                        outputColumns={
                                            editor.aggregateSql || editor.lookup || editor.comparison
                                                ? cardCheck.outputColumns || []
                                                : undefined
                                        }
                                        problems={cardCheck.problems}
                                        onChange={(patch) => setEditor({ ...editor, ...patch })}
                                    />
                                )}
                                {cardCheck.problems?.map((problem, index) => (
                                    <Alert key={index} severity='error'>
                                        {problem.message}
                                    </Alert>
                                ))}
                                {cardCheck.warnings?.map((problem, index) => (
                                    <Alert key={index} severity='warning'>
                                        {problem.message}
                                    </Alert>
                                ))}
                                <DisplaySettings
                                    card={editor}
                                    snapshot={preview}
                                    columns={outputSource?.columns?.map((c) => c.name)}
                                    onChange={(formats) => setEditor({ ...editor, formats })}
                                />
                                {preview && (
                                    <section>
                                        <h3>Dataset preview</h3>
                                        <p>
                                            {preview.rows.length} of {preview.count} rows · {preview.source}
                                            {preview.observation ? ' · source data through ' + date(preview.observation.last) : ''}
                                        </p>
                                        <SourceTable
                                            card={withUnits(editor, preview)}
                                            rows={preview.rows}
                                            selectedColumns={editor.columns}
                                            limit={20}
                                        />
                                    </section>
                                )}
                                {error && <Alert severity='error'>{error}</Alert>}
                            </div>
                        )}
                    </DialogContent>
                    <DialogActions>
                        <Button onClick={closeEditor}>Cancel</Button>
                        <Button disabled={busy || !source || !editor?.scope?.trim()} onClick={() => run(previewEditor)}>
                            Preview data
                        </Button>
                        <Button
                            variant='contained'
                            disabled={cardCheck.pending || !!cardCheck.problems?.length || !!exactProblem}
                            onClick={commitCard}
                        >
                            {editor?.id ? 'Apply filters & settings' : 'Add to canvas'}
                        </Button>
                    </DialogActions>
                </Dialog>
            </DashflowDialogTheme>
            <Drawer anchor='right' PaperProps={{ 'data-df-theme': definition.theme }} open={!!evidence} onClose={() => setEvidence(null)}>
                {evidence && (
                    <EvidencePanel
                        key={`${evidence.card.id}:${evidence.row ?? 'all'}`}
                        evidence={evidence}
                        harness={definition.harness}
                        canRun={!fileBoard && (!!publicToken || hasPermission('chatflows:create,chatflows:update,agentflows:create'))}
                        publicToken={publicToken}
                        dashboard={{ definition, snapshot: displayedSnapshot }}
                        definition={definition}
                        detailSnapshots={detailSnapshots}
                        onClose={() => setEvidence(null)}
                    />
                )}
            </Drawer>
            <Dialog
                open={deleteDialog}
                onClose={() => {
                    setDeleteDialog(false)
                    setDeleteError('')
                }}
                aria-labelledby='delete-open-dashboard-title'
            >
                <DialogTitle id='delete-open-dashboard-title'>Delete {definition.title || 'Untitled dashboard'}?</DialogTitle>
                <DialogContent>
                    This permanently deletes the dashboard. Saved evidence and version history go with it. Pinned queries on the source
                    stay.
                    {deleteError ? (
                        <Alert severity='error' role='alert' sx={{ mt: 2 }}>
                            {deleteError}
                        </Alert>
                    ) : null}
                </DialogContent>
                <DialogActions>
                    <Button
                        onClick={() => {
                            setDeleteDialog(false)
                            setDeleteError('')
                        }}
                    >
                        Cancel
                    </Button>
                    <Button
                        color='error'
                        disabled={busy}
                        onClick={() =>
                            run(async () => {
                                setDeleteError('')
                                try {
                                    await client.delete(path(id), { data: { revision: record.revision } })
                                    setDeleteDialog(false)
                                    setDeleteError('')
                                    setDashboards((items) => items.filter((item) => item.id !== id))
                                    changeRoute('/dashflows?dashboards=1')
                                } catch (e) {
                                    if (e?.name === 'AbortError') return
                                    setDeleteError(e.response?.data?.message || e.message || 'Request failed. Try again.')
                                }
                            })
                        }
                    >
                        Confirm
                    </Button>
                </DialogActions>
            </Dialog>
            <Dialog open={filterEditorOpen} onClose={() => setFilterEditorOpen(false)} fullWidth maxWidth='md'>
                <DialogContent>
                    <FilterEditor
                        client={client}
                        record={record}
                        definition={definition}
                        dirty={dirty}
                        saving={saving || busy}
                        onChange={(next) => change(next)}
                        onSaved={adopt}
                        onClose={() => setFilterEditorOpen(false)}
                        Card={DashboardCard}
                    />
                </DialogContent>
            </Dialog>
            <Dialog open={publishDialog} onClose={() => setPublishDialog(false)} fullWidth>
                <DialogTitle>Share a view people can trust.</DialogTitle>
                <DialogContent>
                    {record?.publicationAudience && !definition.audience && (
                        <Alert severity='info'>Use the visual canvas to change or republish this selected audience.</Alert>
                    )}
                    <p>
                        Choose who can open this saved snapshot. Later draft edits stay private to the builder view. Public links show
                        visible values only.
                    </p>
                    <TextField
                        select
                        fullWidth
                        label='Audience'
                        value={publishPublic ? 'public' : 'team'}
                        onChange={(e) => setPublishPublic(e.target.value === 'public')}
                    >
                        <MenuItem value='team'>Signed-in team only</MenuItem>
                        {canShare && !definition.audience && <MenuItem value='public'>Anyone with the public link</MenuItem>}
                    </TextField>
                    <InteractivePublish
                        filters={definition.filters}
                        value={publishInteractive}
                        onChange={(next) => {
                            publishInteractiveTouched.current = true
                            setPublishInteractive(next)
                        }}
                        disabled={publishPublic || busy}
                    />
                    {error && (
                        <Alert severity='error'>
                            {error}
                            {publishInteractive && /refresh/i.test(error) && (
                                <Button
                                    onClick={() => {
                                        setPublishDialog(false)
                                        void run(() => refresh())
                                    }}
                                >
                                    Refresh
                                </Button>
                            )}
                        </Alert>
                    )}
                    {publishPublic && (
                        <>
                            <Alert severity='warning'>
                                {(record?.passwordProtected && !removePublishPassword) || publishPassword.length > 0
                                    ? 'Password-protected public links unlock the full snapshot after visitors enter the password.'
                                    : 'Anonymous public links show only chart values and visible table fields. Set a password to protect the full snapshot.'}
                            </Alert>
                            {record?.passwordProtected && !removePublishPassword && (
                                <Alert severity='info' sx={{ mt: 1 }}>
                                    Password protected
                                </Alert>
                            )}
                            <TextField
                                fullWidth
                                type='password'
                                margin='normal'
                                label='Require password to view'
                                value={publishPassword}
                                disabled={removePublishPassword}
                                placeholder={
                                    record?.passwordProtected ? 'Leave blank to keep current password' : 'Optional (min 6 characters)'
                                }
                                helperText={
                                    publishPassword.length > 0 &&
                                    (publishPassword.trim().length === 0 || publishPassword.length < 6 || publishPassword.length > 128)
                                        ? 'Password must be 6 to 128 characters and cannot be blank.'
                                        : 'Leave blank to keep an existing password, or enter 6–128 characters to set or change it.'
                                }
                                error={
                                    publishPassword.length > 0 &&
                                    (publishPassword.trim().length === 0 || publishPassword.length < 6 || publishPassword.length > 128)
                                }
                                onChange={(e) => setPublishPassword(e.target.value)}
                                inputProps={{ autoComplete: 'new-password' }}
                            />
                            {record?.passwordProtected && (
                                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                                    <input
                                        type='checkbox'
                                        checked={removePublishPassword}
                                        onChange={(e) => {
                                            setRemovePublishPassword(e.target.checked)
                                            if (e.target.checked) setPublishPassword('')
                                        }}
                                    />
                                    Remove password protection
                                </label>
                            )}
                        </>
                    )}
                    <TextField
                        fullWidth
                        label={publishPublic ? 'Public dashboard link' : 'Team dashboard link'}
                        value={
                            publishPublic
                                ? record?.publicToken
                                    ? `${window.location.origin}/public/dashboards/${record.publicToken}`
                                    : 'Created when you publish'
                                : shareUrl
                        }
                        InputProps={{ readOnly: true }}
                    />
                    <p>
                        {publishInteractive && !publishPublic
                            ? 'Readers start with this snapshot and can query the permitted filters.'
                            : 'Readers open the stored snapshot.'}
                    </p>
                </DialogContent>
                <DialogActions>
                    {record?.published && (
                        <Button
                            color='error'
                            onClick={() =>
                                run(async () => {
                                    await client.delete(`${path(id)}/publish`)
                                    setRecord({ ...record, published: false, publicToken: null, passwordProtected: false })
                                    setPublishPassword('')
                                    setRemovePublishPassword(false)
                                    setPublishDialog(false)
                                    setNotice('Dashboard unpublished. The shared view is now unavailable.')
                                })
                            }
                        >
                            Unpublish
                        </Button>
                    )}
                    <Button onClick={() => setPublishDialog(false)}>Cancel</Button>
                    <Button
                        variant='contained'
                        disabled={
                            busy ||
                            record?.refreshing ||
                            dirty ||
                            !record?.snapshot ||
                            (!!publishInteractive && !publishPublic && !publishInteractive.filters.length) ||
                            (!!record?.publicationAudience && !definition.audience) ||
                            (publishPublic &&
                                !removePublishPassword &&
                                publishPassword.length > 0 &&
                                (publishPassword.trim().length === 0 || publishPassword.length < 6 || publishPassword.length > 128))
                        }
                        onClick={() =>
                            run(async () => {
                                const payload = {
                                    revision: record.revision,
                                    public: publishPublic
                                }
                                if (publishInteractive && !publishPublic) {
                                    const ids = new Set((definition.filters || []).map((f) => f.id))
                                    payload.interactive = {
                                        ...publishInteractive,
                                        filters: (publishInteractive.filters || []).filter((id) => ids.has(id))
                                    }
                                }
                                if (publishPublic) {
                                    if (removePublishPassword) payload.password = null
                                    else if (publishPassword.length > 0) payload.password = publishPassword
                                }
                                const { data } = await client.post(`${path(id)}/publish`, payload)
                                const url = data.publicToken ? `${window.location.origin}/public/dashboards/${data.publicToken}` : shareUrl
                                setRecord({
                                    ...record,
                                    published: true,
                                    publicationInteractive: data.definition?.interactive || null,
                                    publicMode: data.publicMode,
                                    publicToken: data.publicToken,
                                    passwordProtected: Boolean(data.passwordProtected)
                                })
                                setPublishPassword('')
                                setRemovePublishPassword(false)
                                setPublishDialog(false)
                                try {
                                    await window['nav' + 'igator'].clipboard.writeText(url)
                                    setNotice(`Published. ${publishPublic ? 'Public' : 'Team'} link copied.`)
                                } catch {
                                    setNotice(`Published. Link: ${url}`)
                                }
                            })
                        }
                    >
                        Publish snapshot & copy link
                    </Button>
                </DialogActions>
            </Dialog>
        </main>
    )
}
DashFlows.propTypes = { published: PropTypes.bool, publicLink: PropTypes.bool }
DashFlowsEnabled.propTypes = { visual: PropTypes.bool, published: PropTypes.bool, publicLink: PropTypes.bool }
