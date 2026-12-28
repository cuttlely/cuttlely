import { labelText } from './filterSelections'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Button, TextField, MenuItem } from '@mui/material'
import PropTypes from 'prop-types'
import { measureInputRows } from './cachedViews'
import AccountReport, { accountIdentity } from './AccountReport'
import AccountBrief from './AccountBrief'
import SourceTable from './SourceTable'
import { resolveDrilldown } from './drilldown'
import {
    collectAccountTabs,
    withUnits,
    formatValue,
    reportTable,
    safeExternalUrl,
    selectedRecordFields,
    sourceRecords
} from './presentation'

function RecordValue({ row, field }) {
    const link = safeExternalUrl(row?.[field.key])
    if (!link) return field.value
    return (
        <a
            href={link.href}
            target='_blank'
            rel='noopener noreferrer'
            referrerPolicy='no-referrer'
            className='df-ext-link'
            title={link.href}
            aria-label={link.label + ' (opens in new tab)'}
            onClick={(e) => e.stopPropagation()}
        >
            {link.label}
        </a>
    )
}
RecordValue.propTypes = {
    row: PropTypes.object,
    field: PropTypes.shape({
        key: PropTypes.string.isRequired,
        value: PropTypes.node
    }).isRequired
}

export default function EvidencePanel({ evidence, harness, canRun, publicToken, dashboard, definition, detailSnapshots, onClose }) {
    const { snapshot: stored } = evidence
    const view = evidence.view || { state: 'default', labels: [] }
    const filtered = ['ok', 'cached', 'empty'].includes(view.state) || (['loading', 'failed'].includes(view.state) && !!view.queriedAt)
    const card = useMemo(() => withUnits(evidence.card, stored), [evidence.card, stored])
    const report = useMemo(() => reportTable(card, stored), [card, stored])
    const snapshot = report ? { ...stored, rows: report.rows } : stored
    const aggregateIndexes =
        Array.isArray(evidence.aggregate?.indexes) && Number.isInteger(evidence.row)
            ? evidence.aggregate.indexes.filter((i) => Number.isInteger(i) && snapshot.rows[i] != null)
            : []
    const aggregateGroup = aggregateIndexes.length > 1 ? aggregateIndexes.map((i) => snapshot.rows[i]) : null
    const initial = evidence.row === undefined ? null : snapshot.rows[evidence.row]
    const selectedInsight =
        aggregateGroup && initial && typeof initial === 'object' && evidence.aggregate.summed
            ? { ...initial, [card.valueField]: evidence.aggregate.value }
            : initial
    const effectiveDefinition = definition || dashboard?.definition
    const drilldown = useMemo(
        () =>
            card.drilldown && Number.isInteger(evidence.row)
                ? resolveDrilldown({
                      card,
                      summaryRow: initial,
                      definition: effectiveDefinition,
                      detailSnapshots
                  })
                : null,
        [card, evidence.row, initial, effectiveDefinition, detailSnapshots]
    )
    const drilldownActive = Boolean(drilldown && !drilldown.unavailable)
    const drilldownUnavailable = Boolean(drilldown?.unavailable)
    const drilldownDetailCard = useMemo(
        () => (drilldownActive ? withUnits(drilldown.detailCard, drilldown.detailSnapshot) : null),
        [drilldownActive, drilldown]
    )
    const [selected, setSelected] = useState(() => (drilldownActive ? null : initial && typeof initial === 'object' ? initial : null))
    const [activeTab, setActiveTab] = useState('details')
    const [search, setSearch] = useState('')
    const [risk, setRisk] = useState('All risks')
    const selectedPanel = useRef(null)
    const tabRefs = useRef({})
    useEffect(() => {
        setActiveTab('details')
        if (selected) selectedPanel.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
    }, [selected])
    const accountTabs = useMemo(
        () => (selected && dashboard ? collectAccountTabs(selected, dashboard) : { notes: [], tickets: [], renewals: [], highlights: [] }),
        [selected, dashboard]
    )
    const summaryRows = selectedInsight ? [selectedInsight] : snapshot.rows
    const pointSelected =
        initial &&
        ['scatter', 'pipeline', 'table'].includes(card.kind) &&
        !card.aggregateSql &&
        !snapshot.evidenceRows &&
        !snapshot.source?.selection
    const evidenceRows = aggregateGroup
        ? card.aggregateSql
            ? measureInputRows(snapshot, aggregateGroup)
            : aggregateGroup
        : card.aggregateSql
        ? measureInputRows(snapshot, summaryRows)
        : pointSelected
        ? [initial]
        : snapshot.evidenceRows || snapshot.rows
    const missingGroup = initial != null && snapshot.source?.groupBy === undefined
    const details = report || sourceRecords(snapshot)
    const generic =
        card.kind === 'table' &&
        !pointSelected &&
        !card.aggregateSql &&
        (!details.rows.length ||
            (report && !['account_name', 'opportunity_name', 'opportunity_id'].some((key) => Object.hasOwn(report.rows[0], key))))
    const records =
        card.aggregateSql || pointSelected
            ? { rows: evidenceRows, available: evidenceRows.length, total: evidenceRows.length, paged: false }
            : generic && !report
            ? {
                  rows: snapshot.rows,
                  available: snapshot.rows.length,
                  total: details.total ?? snapshot.rows.length,
                  paged: false
              }
            : details
    const activeRows = drilldownActive ? drilldown.rows : records.rows
    const risks = [...new Set(activeRows.map((r) => r.risk_radar || r.recorded_risk).filter(Boolean))]
    const visible = activeRows.filter(
        (r) =>
            (risk === 'All risks' || (r.risk_radar || r.recorded_risk) === risk) &&
            Object.values(r).some(
                (v) =>
                    typeof v !== 'object' &&
                    String(v ?? '')
                        .toLowerCase()
                        .includes(search.toLowerCase())
            )
    )
    return (
        <div className='df-drawer df-evidence-panel'>
            <div className='df-evidence-heading'>
                <div>
                    <span className='df-eyebrow'>BEHIND THE NUMBERS</span>
                    <h2>{card.title}</h2>
                </div>
                <Button onClick={onClose}>Close</Button>
            </div>
            <p>{stored.source?.scope || card.scope}</p>
            {(view.labels || []).map((entry, i) => (
                <span className='df-tag' key={i}>
                    {entry.label}: {entry.display} · {entry.origin}
                </span>
            ))}
            {view.state === 'loading' && <p>Showing previous selection: {labelText(view.labels)}</p>}
            {view.state === 'failed' && (
                <p>
                    Previous selection: {labelText(view.labels)} · could not update for {labelText(view.pendingLabels)}
                </p>
            )}
            {card.aggregateSql && (
                <details>
                    <summary>Calculation and inputs</summary>
                    <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{card.aggregateSql}</pre>
                    {snapshot.evidenceRows && <p>{evidenceRows.length} input rows for this selection</p>}
                </details>
            )}
            <div className='df-evidence-freshness'>
                {snapshot.source?.observation && (
                    <>
                        <span>Source data ({snapshot.source.observation.field})</span>
                        <strong>
                            {snapshot.source.observation.first === snapshot.source.observation.last
                                ? snapshot.source.observation.last
                                : snapshot.source.observation.first + ' – ' + snapshot.source.observation.last}
                        </strong>
                    </>
                )}
                <span>{filtered ? (view.state === 'cached' ? 'Cached · queried' : 'Queried') : 'Stored snapshot'}</span>
                <strong>
                    {Number.isFinite(Date.parse(filtered ? view.queriedAt : snapshot.fetchedAt))
                        ? new Date(filtered ? view.queriedAt : snapshot.fetchedAt).toLocaleString()
                        : 'Unavailable'}
                </strong>
                <span>{filtered ? 'Filtered view · not saved' : 'Exploring does not run a query'}</span>
            </div>
            {(card.kind !== 'table' || drilldownActive) && (
                <>
                    {aggregateGroup && (
                        <section className='df-evidence-section' data-testid='df-aggregated-rows'>
                            <div className='df-evidence-section-heading'>
                                <h3>Rows combined in this bar</h3>
                                <span>{aggregateGroup.length} rows</span>
                            </div>
                            <SourceTable
                                rows={aggregateGroup}
                                card={card}
                                detail
                                selectedColumns={[
                                    card.labelField,
                                    card.seriesField,
                                    card.valueField,
                                    ...Object.keys(aggregateGroup[0] || {}).filter(
                                        (key) => ![card.labelField, card.valueField, card.seriesField].includes(key)
                                    )
                                ].filter(Boolean)}
                            />
                        </section>
                    )}
                    <section className='df-evidence-section'>
                        <h3>{initial ? 'Selected insight' : 'Source summary'}</h3>
                        <SourceTable
                            rows={summaryRows}
                            card={card}
                            detail
                            selectedColumns={
                                card.kind === 'table'
                                    ? card.columns
                                    : card.kind === 'metric'
                                    ? [
                                          card.valueField,
                                          'window_start_inclusive',
                                          'window_end_exclusive',
                                          'start_date',
                                          'end_exclusive',
                                          'cohort_start',
                                          'cohort_end_exclusive',
                                          'renewal_year',
                                          'source_as_of',
                                          'latest_opportunity_sync'
                                      ]
                                    : [
                                          card.labelField,
                                          card.valueField,
                                          ...(card.comparison ? ['source_rows', 'known_values', 'period_coverage'] : []),
                                          'risk_signal_scope',
                                          'percent_of_risk_accounts',
                                          'known_deal_acv',
                                          'known_acv_count'
                                      ].filter(Boolean)
                            }
                        />
                    </section>
                </>
            )}
            {drilldownActive ? (
                <section className='df-evidence-section'>
                    <div className='df-evidence-section-heading'>
                        <h3>{drilldown.label}</h3>
                        <span>
                            {drilldown.rows.length} {drilldown.rows.length === 1 ? 'account' : 'accounts'}
                        </span>
                    </div>
                    {drilldown.partial && (
                        <p className='df-coverage'>
                            This list comes from a partial stored selection ({formatValue(drilldown.partial.shown)} of{' '}
                            {formatValue(drilldown.partial.total)}).
                        </p>
                    )}
                    {drilldown.rows.length === 0 ? (
                        <p>No accounts match &quot;{drilldown.matchValue}&quot; in this snapshot.</p>
                    ) : (
                        <>
                            <div className='df-evidence-filters'>
                                <TextField
                                    size='small'
                                    label='Find account or opportunity'
                                    value={search}
                                    onChange={(e) => setSearch(e.target.value)}
                                />
                                <TextField select size='small' label='Recorded risk' value={risk} onChange={(e) => setRisk(e.target.value)}>
                                    {['All risks', ...risks].map((v) => (
                                        <MenuItem key={v} value={v}>
                                            {v}
                                        </MenuItem>
                                    ))}
                                </TextField>
                                <span>{visible.length} matching records</span>
                            </div>
                            <SourceTable
                                card={drilldownDetailCard}
                                selectedColumns={drilldown.columns}
                                detail
                                selectAnyRow
                                rows={visible}
                                paginate
                                pageSize={100}
                                pageSizeOptions={[25, 50, 100, 250]}
                                allowName
                                onAccount={setSelected}
                            />
                            {!visible.length && <p>No records match these filters.</p>}
                        </>
                    )}
                </section>
            ) : (
                <>
                    {drilldownUnavailable && <Alert severity='info'>The drill-down detail card is not available in this snapshot.</Alert>}
                    <section className='df-evidence-section'>
                        <div className='df-evidence-section-heading'>
                            <h3>
                                {card.aggregateSql
                                    ? 'Rows behind this measure'
                                    : pointSelected
                                    ? 'Selected source record'
                                    : generic
                                    ? 'Source records'
                                    : 'Accounts & opportunities'}
                            </h3>
                            <span>{records.rows.length} available here</span>
                        </div>
                        {report && !records.rows.length ? (
                            <p>No rows in this report.</p>
                        ) : records.rows.length ? (
                            <>
                                <p className='df-coverage'>
                                    {records.total != null
                                        ? `${records.rows.length} of ${formatValue(records.total)} source records in this scope.`
                                        : `${records.rows.length} stored source records.`}{' '}
                                    {records.paged ||
                                    (!report && records.available > 100) ||
                                    (records.total != null && Number(records.total) > records.rows.length)
                                        ? 'This is a limited selection, not the full population. Totals above cover the source-defined cohort.'
                                        : report && !pointSelected
                                        ? 'Search and sort across all stored report rows.'
                                        : 'All available records from this source snapshot are shown.'}
                                </p>
                                <div className='df-evidence-filters'>
                                    <TextField
                                        size='small'
                                        label={generic ? 'Find a record' : 'Find account or opportunity'}
                                        value={search}
                                        onChange={(e) => setSearch(e.target.value)}
                                    />
                                    {(!report || risks.length > 0) && (
                                        <TextField
                                            select
                                            size='small'
                                            label='Recorded risk'
                                            value={risk}
                                            onChange={(e) => setRisk(e.target.value)}
                                        >
                                            {['All risks', ...risks].map((v) => (
                                                <MenuItem key={v} value={v}>
                                                    {v}
                                                </MenuItem>
                                            ))}
                                        </TextField>
                                    )}
                                    <span>{visible.length} matching records</span>
                                </div>
                                <SourceTable
                                    card={card}
                                    detail
                                    selectAnyRow
                                    rows={visible}
                                    paginate
                                    pageSize={100}
                                    allowName={!!report}
                                    onAccount={setSelected}
                                />
                                {!visible.length && <p>No records match these filters.</p>}
                            </>
                        ) : card.aggregateSql ? (
                            <Alert severity='info'>
                                {missingGroup
                                    ? 'This snapshot predates grouped drilldowns. Refresh the draft to inspect this group.'
                                    : 'No source rows in this group.'}
                            </Alert>
                        ) : (
                            <Alert severity='info'>
                                This source provides summary measures, not individual account records. Its available source rows are shown
                                above; no account list has been inferred from the totals.
                            </Alert>
                        )}
                    </section>
                </>
            )}
            {selected &&
                (() => {
                    const selectedCard = drilldownActive ? drilldownDetailCard : card
                    const detailModel = selectedRecordFields(selected, selectedCard)
                    const hasAccountForBrief = Boolean(
                        accountIdentity(selected) || (typeof selected.account_name === 'string' && selected.account_name.trim())
                    )
                    const tabs = [{ id: 'details', label: 'Details' }]
                    if (accountTabs.notes.length > 0) tabs.push({ id: 'notes', label: 'Meeting notes', count: accountTabs.notes.length })
                    if (accountTabs.tickets.length > 0) tabs.push({ id: 'tickets', label: 'Tickets', count: accountTabs.tickets.length })
                    if (accountTabs.renewals.length > 0)
                        tabs.push({ id: 'renewals', label: 'Renewals & opps', count: accountTabs.renewals.length })
                    if (dashboard && accountIdentity(selected) && canRun) tabs.push({ id: 'report', label: 'Health report' })
                    const currentTab = tabs.some((t) => t.id === activeTab) ? activeTab : 'details'
                    const onTabKeyDown = (event, index) => {
                        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
                        event.preventDefault()
                        const nextIndex =
                            event.key === 'Home'
                                ? 0
                                : event.key === 'End'
                                ? tabs.length - 1
                                : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
                        const nextId = tabs[nextIndex].id
                        setActiveTab(nextId)
                        tabRefs.current[nextId]?.focus?.()
                    }
                    const renderTabCards = (entries) =>
                        entries.map((entry, idx) => {
                            const fields = selectedRecordFields(entry.row, entry.card)
                            return (
                                <article className='df-tab-card' key={entry.cardTitle + '-' + idx}>
                                    <span className='df-tab-card-source'>{entry.cardTitle}</span>
                                    {fields.facts.length > 0 && (
                                        <div className='df-account-facts'>
                                            {fields.facts.map(({ key, label, value }) => (
                                                <div key={key}>
                                                    <span>{label}</span>
                                                    <strong>
                                                        <RecordValue row={entry.row} field={{ key, value }} />
                                                    </strong>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                    {fields.prose.map(({ key, label, value }) => (
                                        <div className='df-record-prose-block' key={key}>
                                            <span className='df-record-prose-label'>{label}</span>
                                            <p className='df-note-prose'>
                                                <RecordValue row={entry.row} field={{ key, value }} />
                                            </p>
                                        </div>
                                    ))}
                                </article>
                            )
                        })
                    return (
                        <section ref={selectedPanel} className='df-evidence-section df-selected-account'>
                            <div className='df-evidence-section-heading'>
                                <h3>{detailModel.title}</h3>
                                <Button onClick={() => setSelected(null)}>Clear selection</Button>
                            </div>
                            {tabs.length > 1 && (
                                <div role='tablist' className='df-evidence-tabs' aria-label='Account evidence sections'>
                                    {tabs.map((tab, idx) => (
                                        <button
                                            key={tab.id}
                                            ref={(el) => {
                                                if (el) tabRefs.current[tab.id] = el
                                                else delete tabRefs.current[tab.id]
                                            }}
                                            type='button'
                                            role='tab'
                                            id={'df-tab-' + tab.id}
                                            aria-selected={currentTab === tab.id}
                                            aria-controls={'df-tabpanel-' + tab.id}
                                            tabIndex={currentTab === tab.id ? 0 : -1}
                                            onClick={() => setActiveTab(tab.id)}
                                            onKeyDown={(e) => onTabKeyDown(e, idx)}
                                        >
                                            {tab.label}
                                            {tab.count != null && <span className='df-tab-count'>{tab.count}</span>}
                                        </button>
                                    ))}
                                </div>
                            )}
                            <div
                                role={tabs.length > 1 ? 'tabpanel' : undefined}
                                id={tabs.length > 1 ? 'df-tabpanel-' + currentTab : undefined}
                                aria-labelledby={tabs.length > 1 ? 'df-tab-' + currentTab : undefined}
                            >
                                {currentTab === 'details' && (
                                    <>
                                        {detailModel.facts.length > 0 && (
                                            <div className='df-account-facts'>
                                                {detailModel.facts.map(({ key, label, value }) => (
                                                    <div key={key}>
                                                        <span>{label}</span>
                                                        <strong>
                                                            <RecordValue row={selected} field={{ key, value }} />
                                                        </strong>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                        {detailModel.prose.map(({ key, label, value }) => (
                                            <div className='df-record-prose-block' key={key}>
                                                <span className='df-record-prose-label'>{label}</span>
                                                <p className='df-record-prose'>
                                                    <RecordValue row={selected} field={{ key, value }} />
                                                </p>
                                            </div>
                                        ))}
                                        {accountTabs.highlights.length > 0 && (
                                            <div className='df-cross-card-highlights'>
                                                <span className='df-record-prose-label'>Across this dashboard</span>
                                                <div className='df-account-facts'>
                                                    {accountTabs.highlights.map((h) => (
                                                        <div key={h.cardId + ':' + h.key}>
                                                            <span>
                                                                {h.cardTitle} · {h.label}
                                                            </span>
                                                            <strong>{h.value}</strong>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                        {!publicToken && hasAccountForBrief && (
                                            <AccountBrief
                                                key={'brief-' + (selected.account_id || selected.account_name)}
                                                selected={selected}
                                                rows={
                                                    drilldownActive
                                                        ? drilldown.rows
                                                        : pointSelected && (report || details.rows.includes(initial))
                                                        ? details.rows
                                                        : records.rows
                                                }
                                                fetchedAt={drilldownActive ? drilldown.detailSnapshot.fetchedAt : snapshot.fetchedAt}
                                                title={selectedCard.title}
                                            />
                                        )}
                                        {(selected.account_id || selected.opportunity_id) && (
                                            <details>
                                                <summary>Record identifiers</summary>
                                                <dl>
                                                    {selected.account_id && (
                                                        <>
                                                            <dt>Account ID</dt>
                                                            <dd>{selected.account_id}</dd>
                                                        </>
                                                    )}
                                                    {selected.opportunity_id && (
                                                        <>
                                                            <dt>Opportunity ID</dt>
                                                            <dd>{selected.opportunity_id}</dd>
                                                        </>
                                                    )}
                                                </dl>
                                            </details>
                                        )}
                                        {!dashboard && accountIdentity(selected) && (
                                            <AccountReport
                                                key={selected.account_id}
                                                row={selected}
                                                harness={harness}
                                                canRun={canRun}
                                                publicToken={publicToken}
                                            />
                                        )}
                                    </>
                                )}
                                {currentTab === 'notes' && renderTabCards(accountTabs.notes)}
                                {currentTab === 'tickets' && renderTabCards(accountTabs.tickets)}
                                {currentTab === 'renewals' && renderTabCards(accountTabs.renewals)}
                                {/* Kept mounted (hidden) while another tab is open so a started health report keeps its status and result. */}
                                {dashboard && canRun && accountIdentity(selected) && (
                                    <div hidden={currentTab !== 'report'}>
                                        <AccountReport
                                            key={selected.account_id}
                                            row={selected}
                                            harness={harness}
                                            canRun={canRun}
                                            publicToken={publicToken}
                                        />
                                    </div>
                                )}
                            </div>
                        </section>
                    )
                })()}
            <details className='df-technical-evidence'>
                <summary>Source verification & exact data</summary>
                <Alert severity='info'>
                    Pinned execution verified. Business scope and parameter selection are author supplied; they are not independently
                    certified.
                </Alert>
                <dl>
                    <dt>Harness / query</dt>
                    <dd>
                        {snapshot.source.harness} / {snapshot.source.pin}
                    </dd>
                    <dt>Source version</dt>
                    <dd>{snapshot.source.version}</dd>
                    {!publicToken && snapshot.source.lineage && (
                        <>
                            <dt>Current Query Lab metric for this source</dt>
                            <dd>
                                {snapshot.source.lineage.metricLabel} · revision {snapshot.source.lineage.revision}
                                {snapshot.source.lineage.sources?.length > 0 && <div>{snapshot.source.lineage.sources.join(', ')}</div>}
                            </dd>
                        </>
                    )}
                    <dt>Query fingerprint</dt>
                    <dd className='df-hash'>{snapshot.source.hash}</dd>
                    <dt>Exact parameters</dt>
                    <dd>
                        <pre>{JSON.stringify(snapshot.source.params, null, 2)}</pre>
                    </dd>
                </dl>
                <details>
                    <summary>{card.aggregateSql ? 'Measure input rows' : 'Original typed source data'}</summary>
                    <pre>{JSON.stringify(report && !pointSelected ? stored.rows : evidenceRows, null, 2)}</pre>
                </details>
            </details>
        </div>
    )
}
EvidencePanel.propTypes = {
    evidence: PropTypes.object.isRequired,
    harness: PropTypes.string.isRequired,
    canRun: PropTypes.bool,
    publicToken: PropTypes.string,
    dashboard: PropTypes.shape({
        definition: PropTypes.object,
        snapshot: PropTypes.object
    }),
    definition: PropTypes.object,
    detailSnapshots: PropTypes.object,
    onClose: PropTypes.func.isRequired
}
