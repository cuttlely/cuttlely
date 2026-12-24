import PropTypes from 'prop-types'
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Box, Button, Chip, Divider, Drawer, IconButton, Stack, Typography, useMediaQuery } from '@mui/material'
import { IconX } from '@tabler/icons-react'
import { useTheme } from '@mui/material/styles'
import ConnectionRail from './ConnectionRail'
import RelationBrowser from './RelationBrowser'
import RelationInspector from './RelationInspector'
import SuggestionAssistant from './SuggestionAssistant'
import SyncPreview from './SyncPreview'
import ContractEditor from './ContractEditor'
import useQueryLab from './useQueryLab'
import { applyLocalScopePlan } from './model'
import {
    QUERY_LAB_CHECKED_TABLES_EXPLAIN,
    QUERY_LAB_MAPPING_EXPLAIN,
    QUERY_LAB_NO_SPECIALIST,
    QUERY_LAB_SCOPE_EXPLAIN,
    queryLabAppliedSavePublish,
    queryLabOrderedPath,
    queryLabSaveUpdatesLive
} from './copy'

const connectionDialects = {
    postgreSQLMCP: 'postgres',
    snowflakeQueryLab: 'snowflake',
    salesforceQueryLab: 'soql',
    bigqueryQueryLab: 'bigquery',
    databricksQueryLab: 'databricks'
}

const QueryLabWorkbench = forwardRef(function QueryLabWorkbench(
    {
        chatflow,
        queryLabSettings,
        canDesignDashboard = false,
        nodes = [],
        edges = [],
        credentialsById = {},
        draftStatus = null,
        isDirty = false,
        saveBusy = false,
        pinJobRunning = false,
        editorRevision = 0,
        initialFocusNodeId = null,
        focusRequestId = 0,
        visible = true,
        onApplyGraphUpdate,
        onSaveHarness,
        onConnectCredential,
        onAddSpecialist,
        onPendingSelectionEditsChange,
        onPendingContractEditsChange,
        currentUserId = ''
    },
    ref
) {
    const theme = useTheme()
    const catalogOnly = queryLabSettings?.catalogOnly === true
    const saveUpdatesLive = queryLabSaveUpdatesLive(draftStatus)
    const isNarrow = useMediaQuery(theme.breakpoints.down('lg'))
    const [assistantDrawerOpen, setAssistantDrawerOpen] = useState(false)
    const contractEditorRef = useRef(null)
    const [contractDirty, setContractDirty] = useState(false)

    const ql = useQueryLab({
        chatflowId: chatflow?.id,
        configRevision: queryLabSettings?.revision ?? 1,
        nodes,
        edges,
        draftStatus,
        chatflowUpdatedDate: chatflow?.updatedDate || '',
        editorRevision,
        initialFocusNodeId,
        focusRequestId,
        visible,
        isDirty,
        saveBusy
    })

    const handleApplyPlan = (plan) => {
        const updated = applyLocalScopePlan(nodes, edges, plan, ql.draftBindings)
        onApplyGraphUpdate?.(updated)
        ql.markAppliedCheckpoint(updated.nodes)
    }

    // Lets the canvas page save or discard unapplied selection edits when the user leaves with them pending.
    const latest = useRef({})
    latest.current = { ql, nodes, edges, onApplyGraphUpdate, contractEditorRef }
    useImperativeHandle(
        ref,
        () => ({
            discardSelectionEdits: () => latest.current.ql.discardSelectionEdits(),
            discardContractDraft: () => latest.current.contractEditorRef.current?.discardDraft(),
            saveContractDraft: async () => {
                const editor = latest.current.contractEditorRef.current
                if (!editor?.isDirty()) return { ok: true }
                try {
                    await editor.saveDraft()
                    return { ok: true }
                } catch (error) {
                    return { ok: false, message: error?.message || 'The contract draft could not be saved.' }
                }
            },
            // Previews the pending selection edits and applies them to the canvas when the plan needs no review.
            // Returns { ok: true } once applied, or { ok: false, message } when the user has to review something first.
            applyPendingSelectionEdits: async () => {
                const data = await latest.current.ql.runPreviewSync()
                const plan = data?.plan
                if (!plan) {
                    return {
                        ok: false,
                        message: 'The sync preview could not be verified. Review the selection in Query Lab, then try again.'
                    }
                }
                const blockers = Array.isArray(plan.blockers) ? plan.blockers : []
                if (blockers.length > 0) {
                    return { ok: false, message: 'The mapping has a blocker shown in Query Lab. Resolve it there, or discard the edits.' }
                }
                if (Array.isArray(plan.splits) && plan.splits.length > 0) {
                    return {
                        ok: false,
                        message:
                            'This mapping needs a Split by scope review. Confirm the split in Query Lab, apply it and save, or discard the edits.'
                    }
                }
                const { nodes: currentNodes, edges: currentEdges, ql: current, onApplyGraphUpdate: apply } = latest.current
                const updated = applyLocalScopePlan(currentNodes, currentEdges, plan, current.draftBindings)
                apply?.(updated)
                current.markAppliedCheckpoint(updated.nodes)
                return { ok: true }
            }
        }),
        []
    )

    const pendingSelectionEdits = Boolean(ql.hasPendingSelectionEdits)
    useEffect(() => {
        onPendingSelectionEditsChange?.(pendingSelectionEdits)
    }, [pendingSelectionEdits, onPendingSelectionEditsChange])
    useEffect(() => () => onPendingSelectionEditsChange?.(false), [onPendingSelectionEditsChange])
    useEffect(() => {
        onPendingContractEditsChange?.(contractDirty)
    }, [contractDirty, onPendingContractEditsChange])
    useEffect(() => () => onPendingContractEditsChange?.(false), [onPendingContractEditsChange])

    const handleSave = async () => {
        // Only queue the save; the dirty-to-clean acknowledgement clears the unsaved-mapping warning.
        await onSaveHarness?.()
    }

    const interactionBlocked =
        ql.activeSpecialist?.status === 'multiple-connections' ||
        ql.activeSpecialist?.status === 'missing-connection' ||
        !ql.activeSpecialist ||
        !ql.activePostgresNode

    // A specialist change can render once before the catalog follows the new wire.
    const activeConnectionId =
        !interactionBlocked && ql.activePostgresNode.nodeId === ql.activeSpecialist.primaryPostgresNodeId
            ? ql.activePostgresNode.nodeId
            : ''
    const selected = activeConnectionId ? ql.selectedRelations : []
    const relationHint = selected.length === 1 ? selected[0] : selected.find((relation) => relation.name === ql.inspectedRelationName)

    return (
        <Box
            data-testid='query-lab-workbench'
            onKeyDown={(e) => {
                // Suspend canvas keyboard/delete handlers while workbench has focus (§6.1).
                e.stopPropagation()
            }}
            sx={{
                display: 'flex',
                flexDirection: 'column',
                height: '100%',
                width: '100%',
                overflow: 'hidden',
                bgcolor: 'background.default'
            }}
        >
            {/* Workbench Header */}
            <Box
                sx={{
                    px: 2,
                    py: 1,
                    borderBottom: '1px solid',
                    borderColor: 'divider',
                    bgcolor: 'background.paper'
                }}
            >
                <Stack direction='row' alignItems='center' justifyContent='space-between' spacing={1} flexWrap='wrap' useFlexGap>
                    <Stack direction='row' alignItems='center' spacing={1} flexWrap='wrap' useFlexGap>
                        <Typography variant='h6' sx={{ fontWeight: 700, fontSize: '1rem' }}>
                            Query Lab
                        </Typography>
                        {chatflow?.name && (
                            <Typography variant='body2' color='text.secondary'>
                                {chatflow.name}
                            </Typography>
                        )}
                        <Chip
                            size='small'
                            variant='outlined'
                            label={draftStatus?.draft ? 'Draft' : 'Live'}
                            sx={{ height: 20, fontSize: '0.7rem' }}
                        />
                        {ql.appliedNeedsSave && (
                            <Chip
                                size='small'
                                color='warning'
                                label='Applied changes need Save'
                                data-testid='ql-applied-needs-save'
                                sx={{ height: 20, fontSize: '0.7rem', fontWeight: 600 }}
                            />
                        )}
                    </Stack>

                    {canDesignDashboard && chatflow?.id && (
                        <Button
                            size='small'
                            variant='outlined'
                            href={'/dashflows?database=1&fromLab=' + encodeURIComponent(chatflow.id)}
                            target='_blank'
                            rel='noopener noreferrer'
                            title='Open a new tab with published tables only. Pending changes stay here.'
                        >
                            Build a dashboard ↗
                        </Button>
                    )}
                    {!catalogOnly && isNarrow && (
                        <Button
                            size='small'
                            variant='outlined'
                            onClick={() => setAssistantDrawerOpen(true)}
                            data-testid='ql-open-assistant-drawer'
                            sx={{ textTransform: 'none' }}
                        >
                            Suggestion assistant
                        </Button>
                    )}
                </Stack>
                <Typography variant='body2' color='text.secondary' sx={{ mt: 0.75 }} data-testid='ql-ordered-path'>
                    {queryLabOrderedPath({ saveUpdatesLive })}
                </Typography>
                <Typography variant='body2' color='text.secondary' sx={{ mt: 0.5 }} data-testid='ql-mapping-scope-explain'>
                    {QUERY_LAB_MAPPING_EXPLAIN} {QUERY_LAB_SCOPE_EXPLAIN}
                </Typography>
                <Typography variant='body2' color='text.secondary' sx={{ mt: 0.5 }} data-testid='ql-workbench-status'>
                    {ql.specialists.length === 0
                        ? QUERY_LAB_NO_SPECIALIST
                        : interactionBlocked
                        ? 'On Canvas, connect one database node with a saved read-only credential to the specialist you want to configure.'
                        : pendingSelectionEdits
                        ? QUERY_LAB_CHECKED_TABLES_EXPLAIN
                        : ql.appliedNeedsSave
                        ? queryLabAppliedSavePublish({
                              postgresSource: Boolean(ql.activePostgresNode && !ql.activePostgresNode.requiresManagedScope),
                              saveUpdatesLive
                          })
                        : 'Pick a specialist and inspect its tables. Select only the data it needs. Browsing reads the catalog without sampling business rows.'}
                </Typography>
                {ql.specialists.length === 0 && (
                    <Stack direction='row' spacing={1} sx={{ mt: 1 }} flexWrap='wrap' useFlexGap>
                        <Button
                            size='small'
                            variant='contained'
                            onClick={() => onAddSpecialist?.()}
                            disabled={!onAddSpecialist}
                            data-testid='ql-add-specialist'
                            sx={{ textTransform: 'none' }}
                        >
                            Add a specialist
                        </Button>
                    </Stack>
                )}
            </Box>

            {/* Main 3-pane body */}
            <Box sx={{ display: 'flex', flexDirection: { xs: 'column', md: 'row' }, flex: 1, minHeight: 0, overflow: 'hidden' }}>
                <ConnectionRail
                    postgresNodes={ql.postgresNodes}
                    specialists={ql.specialists}
                    credentialsById={credentialsById}
                    selectedSpecialistId={ql.selectedSpecialistId}
                    onSelectSpecialist={ql.setSelectedSpecialistId}
                    selectedPostgresNodeId={ql.selectedPostgresNodeId}
                    onSelectPostgresNode={ql.setSelectedPostgresNodeId}
                    onRefreshCatalog={(nodeId) => ql.loadCatalog({ nodeId, refresh: true })}
                    onConnectCredential={onConnectCredential}
                    onAddSpecialist={onAddSpecialist}
                    catalogLoading={ql.catalogLoading}
                />

                {/* Center browser + inspector */}
                <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, minHeight: 0, overflow: 'hidden' }}>
                    <RelationBrowser
                        catalog={ql.activeCatalog}
                        loading={ql.catalogLoading}
                        error={ql.catalogError}
                        selectedRelations={ql.selectedRelations}
                        isUnrestrictedManual={Boolean(ql.activeSpecialist?.isUnrestrictedManual)}
                        disabled={interactionBlocked}
                        inspectedRelationName={ql.inspectedRelationName}
                        onInspectRelation={ql.inspectRelation}
                        onToggleRelation={ql.toggleRelation}
                        onSelectRelations={ql.selectRelations}
                        onClearRelations={ql.clearRelations}
                        onClearAllDenyAll={ql.clearAllDenyAll}
                        onRemoveUnavailable={ql.removeUnavailable}
                        onLoadMore={
                            ql.activeCatalog?.nextCursor
                                ? () => ql.loadCatalog({ nodeId: ql.selectedPostgresNodeId, cursor: ql.activeCatalog.nextCursor })
                                : undefined
                        }
                    />
                    <Divider />
                    <Box sx={{ maxHeight: 240, overflowY: 'auto', bgcolor: 'background.paper' }}>
                        <RelationInspector
                            relationName={ql.inspectedRelationName}
                            detail={ql.inspectedDetail}
                            loading={ql.detailLoading}
                            error={ql.detailError}
                            fetchedAt={ql.activeCatalog?.fetchedAt || null}
                        />
                    </Box>
                </Box>

                {/* Right assistant drawer (docked on lg+, collapsible Drawer on narrower viewports) */}
                {catalogOnly ? null : !isNarrow ? (
                    <SuggestionAssistant
                        specialist={ql.activeSpecialist}
                        postgresNode={ql.activePostgresNode}
                        llmConfig={queryLabSettings?.workspaceModel ? { workspace: true } : queryLabSettings?.llm || null}
                        catalog={ql.activeCatalog}
                        selectedRelations={ql.selectedRelations}
                        suggestionResult={ql.suggestionResult}
                        loading={ql.suggestionLoading}
                        error={ql.suggestionError}
                        stale={ql.suggestionStale}
                        disabled={interactionBlocked}
                        cooldownSeconds={ql.suggestCooldownSeconds}
                        onRequestSuggestions={ql.requestSuggestions}
                        onCancelSuggestions={ql.cancelSuggestions}
                        onInspectRelation={ql.inspectRelation}
                        onApplyProposals={ql.applyProposals}
                    />
                ) : (
                    <Drawer
                        anchor='right'
                        open={assistantDrawerOpen}
                        onClose={() => setAssistantDrawerOpen(false)}
                        aria-label='Suggestion assistant'
                    >
                        <Box sx={{ width: 340, maxWidth: '90vw' }}>
                            <Box sx={{ display: 'flex', justifyContent: 'flex-end', px: 1, pt: 1 }}>
                                <IconButton
                                    size='small'
                                    aria-label='Close suggestion assistant'
                                    title='Close'
                                    onClick={() => setAssistantDrawerOpen(false)}
                                    data-testid='ql-close-assistant-drawer'
                                >
                                    <IconX size={18} />
                                </IconButton>
                            </Box>
                            <SuggestionAssistant
                                specialist={ql.activeSpecialist}
                                postgresNode={ql.activePostgresNode}
                                llmConfig={queryLabSettings?.workspaceModel ? { workspace: true } : queryLabSettings?.llm || null}
                                catalog={ql.activeCatalog}
                                selectedRelations={ql.selectedRelations}
                                suggestionResult={ql.suggestionResult}
                                loading={ql.suggestionLoading}
                                error={ql.suggestionError}
                                stale={ql.suggestionStale}
                                disabled={interactionBlocked}
                                cooldownSeconds={ql.suggestCooldownSeconds}
                                onRequestSuggestions={ql.requestSuggestions}
                                onCancelSuggestions={ql.cancelSuggestions}
                                onInspectRelation={ql.inspectRelation}
                                onApplyProposals={ql.applyProposals}
                            />
                        </Box>
                    </Drawer>
                )}
            </Box>

            {/* Bottom Sync Preview */}
            <ContractEditor
                ref={contractEditorRef}
                catalogOnly={catalogOnly}
                chatflowId={chatflow?.id}
                chatflowUpdatedDate={chatflow?.updatedDate || ''}
                draftHash={draftStatus?.draft?.hash || ''}
                activeSpecialistId={ql.activeSpecialist?.nodeId}
                activeConnectionId={activeConnectionId}
                connectionDialects={Object.fromEntries(
                    nodes
                        .filter((node) => Object.hasOwn(connectionDialects, node.data?.name))
                        .map((node) => [node.id, connectionDialects[node.data.name]])
                )}
                relationHint={relationHint}
                currentUserId={currentUserId}
                visible={visible}
                onDirtyChange={setContractDirty}
            />

            <SyncPreview
                plan={ql.effectivePlan}
                syncPreviewMeta={ql.syncPreviewMeta}
                hasPendingSelectionEdits={ql.hasPendingSelectionEdits}
                appliedNeedsSave={ql.appliedNeedsSave}
                isDirty={isDirty}
                saveBusy={saveBusy}
                draftStatus={draftStatus}
                postgresSource={Boolean(ql.activePostgresNode && !ql.activePostgresNode.requiresManagedScope)}
                pinJobRunning={pinJobRunning}
                hasVerifiedPreview={ql.hasVerifiedPreview}
                activeSpecialistMultipleConnections={ql.activeSpecialist?.status === 'multiple-connections'}
                activeSpecialistMissingConnection={ql.activeSpecialist?.status === 'missing-connection'}
                previewLoading={ql.previewLoading}
                previewError={ql.previewError}
                onPreviewSync={ql.runPreviewSync}
                onApplyPlan={handleApplyPlan}
                onDiscardSelectionEdits={ql.discardSelectionEdits}
                onSaveHarness={handleSave}
            />
        </Box>
    )
})

QueryLabWorkbench.propTypes = {
    chatflow: PropTypes.object,
    queryLabSettings: PropTypes.object,
    canDesignDashboard: PropTypes.bool,
    nodes: PropTypes.array,
    edges: PropTypes.array,
    credentialsById: PropTypes.object,
    draftStatus: PropTypes.object,
    isDirty: PropTypes.bool,
    saveBusy: PropTypes.bool,
    pinJobRunning: PropTypes.bool,
    editorRevision: PropTypes.number,
    initialFocusNodeId: PropTypes.string,
    focusRequestId: PropTypes.number,
    visible: PropTypes.bool,
    onApplyGraphUpdate: PropTypes.func,
    onSaveHarness: PropTypes.func,
    onConnectCredential: PropTypes.func,
    onAddSpecialist: PropTypes.func,
    onPendingSelectionEditsChange: PropTypes.func,
    onPendingContractEditsChange: PropTypes.func,
    currentUserId: PropTypes.string
}

QueryLabWorkbench.displayName = 'QueryLabWorkbench'

export default QueryLabWorkbench
