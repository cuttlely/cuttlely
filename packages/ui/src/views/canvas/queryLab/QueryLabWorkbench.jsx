import PropTypes from 'prop-types'
import { flushSync } from 'react-dom'
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import {
    Box,
    Button,
    Chip,
    Dialog,
    DialogActions,
    DialogContent,
    DialogContentText,
    DialogTitle,
    Divider,
    Drawer,
    IconButton,
    Stack,
    Tooltip,
    Typography,
    useMediaQuery
} from '@mui/material'
import { IconInfoCircle, IconX } from '@tabler/icons-react'
import { useTheme } from '@mui/material/styles'
import ConnectionRail from './ConnectionRail'
import RelationBrowser from './RelationBrowser'
import RelationInspector from './RelationInspector'
import SuggestionAssistant from './SuggestionAssistant'
import SyncPreview from './SyncPreview'
import ContractEditor from './ContractEditor'
import useQueryLab from './useQueryLab'
import { applyLocalScopePlan, scopeRollback, mergeScopeRollback, revertScopeRollback } from './model'
import { queryLabNextStep } from './nextStep'
import { srOnly, statusChipSx } from './statusChip'
import { QUERY_LAB_MAPPING_EXPLAIN, QUERY_LAB_SCOPE_EXPLAIN, queryLabOrderedPath, queryLabSaveUpdatesLive } from './copy'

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
        onRestoreClean,
        onSaveHarness,
        onConnectCredential,
        onAddSpecialist,
        onOpenCanvas,
        onExit,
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
    const rollbackRef = useRef(null)
    const rollbackCanvasRef = useRef(null)
    const discardExitTimerRef = useRef(null)
    const [cancelDialogOpen, setCancelDialogOpen] = useState(false)
    const [contractDirty, setContractDirty] = useState(false)

    useEffect(() => () => clearTimeout(discardExitTimerRef.current), [])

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

    useEffect(() => {
        // Only a save acknowledgement ends rollback history; binding resets are Canvas edits.
        rollbackRef.current = null
        rollbackCanvasRef.current = null
    }, [ql.saveRevision])

    const handleApplyPlan = (plan) => {
        const updated = applyLocalScopePlan(nodes, edges, plan, ql.draftBindings)
        if (!rollbackRef.current) rollbackCanvasRef.current = { isDirty, editorRevision, applyCount: 0 }
        rollbackRef.current = mergeScopeRollback(rollbackRef.current, scopeRollback(nodes, edges, updated))
        rollbackCanvasRef.current.applyCount += 1
        onApplyGraphUpdate?.(updated)
        ql.markAppliedCheckpoint(updated.nodes)
    }

    // Lets the canvas page save or discard unapplied selection edits when the user leaves with them pending.
    const latest = useRef({})
    latest.current = { ql, handleApplyPlan, contractEditorRef, onExit }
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
                latest.current.handleApplyPlan(plan)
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

    const handleCancel = () => {
        if (!ql.hasPendingSelectionEdits && !contractDirty && !rollbackRef.current) onExit?.()
        else setCancelDialogOpen(true)
    }

    const handleDiscardAndExit = () => {
        // Restore the graph and pending flags before leaving.
        flushSync(() => {
            ql.discardSelectionEdits()
            contractEditorRef.current?.discardDraft()
            setContractDirty(false)
            if (rollbackRef.current) {
                const baseline = rollbackCanvasRef.current
                // Only the Query Lab applies may have dirtied an initially clean Canvas.
                const restoreClean = baseline && !baseline.isDirty && editorRevision === baseline.editorRevision + baseline.applyCount
                onApplyGraphUpdate?.(revertScopeRollback(nodes, edges, rollbackRef.current))
                if (restoreClean) onRestoreClean?.()
                ql.clearApplied()
                rollbackRef.current = null
                rollbackCanvasRef.current = null
            }
            setCancelDialogOpen(false)
        })
        // The host mirrors Redux and pending flags through effects. Let those renders
        // update the router blocker before navigation; unrelated edits still block.
        clearTimeout(discardExitTimerRef.current)
        discardExitTimerRef.current = setTimeout(() => {
            discardExitTimerRef.current = null
            latest.current.onExit?.()
        }, 0)
    }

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
    const nextStep = queryLabNextStep({
        specialists: ql.specialists,
        postgresNodes: ql.postgresNodes,
        activeSpecialist: ql.activeSpecialist,
        activePostgresNode: ql.activePostgresNode,
        hasPendingSelectionEdits: ql.hasPendingSelectionEdits,
        hasVerifiedPreview: ql.hasVerifiedPreview,
        appliedNeedsSave: ql.appliedNeedsSave,
        isDirty,
        hasDraft: Boolean(draftStatus?.draft),
        saveUpdatesLive
    })
    const headerAction = {
        'add-specialist': onAddSpecialist,
        'add-database': onOpenCanvas,
        'wire-database': onOpenCanvas && (() => onOpenCanvas(ql.activeSpecialist.nodeId)),
        'fix-connections': onOpenCanvas && (() => onOpenCanvas(ql.activeSpecialist.nodeId)),
        'connect-credential': onConnectCredential && (() => onConnectCredential(ql.activePostgresNode.nodeId))
    }
    const showHeaderAction = Object.hasOwn(headerAction, nextStep.key)
    const howItWorks = `${QUERY_LAB_MAPPING_EXPLAIN} ${QUERY_LAB_SCOPE_EXPLAIN}`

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
                        <Tooltip title={howItWorks}>
                            <IconButton
                                size='small'
                                aria-label='How Query Lab works'
                                aria-describedby='ql-how-it-works-text'
                                data-testid='ql-how-it-works'
                            >
                                <IconInfoCircle size={18} />
                            </IconButton>
                        </Tooltip>
                        <Box component='span' id='ql-how-it-works-text' data-testid='ql-how-it-works-text' sx={srOnly}>
                            {howItWorks}
                        </Box>
                        {chatflow?.name && (
                            <Typography variant='body2' color='text.secondary'>
                                {chatflow.name}
                            </Typography>
                        )}
                        <Chip
                            size='small'
                            variant='outlined'
                            label={draftStatus?.draft ? 'Draft' : 'Live'}
                            sx={(theme) => statusChipSx(theme, 'default')}
                        />
                        {ql.appliedNeedsSave && (
                            <Chip
                                size='small'
                                variant='outlined'
                                label='Applied changes need Save'
                                data-testid='ql-applied-needs-save'
                                sx={(theme) => statusChipSx(theme, 'warning')}
                            />
                        )}
                    </Stack>

                    {onExit && (
                        <Button
                            size='small'
                            variant='text'
                            onClick={handleCancel}
                            data-testid='ql-cancel'
                            aria-label='Cancel and leave Query Lab'
                        >
                            Cancel
                        </Button>
                    )}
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
                <Typography variant='body2' color='text.secondary' sx={{ mt: 0.5 }} data-testid='ql-workbench-status'>
                    {nextStep.hint}
                </Typography>
                {showHeaderAction && (
                    <Stack direction='row' spacing={1} sx={{ mt: 1 }} flexWrap='wrap' useFlexGap>
                        <Button
                            size='small'
                            variant='contained'
                            onClick={() => headerAction[nextStep.key]?.()}
                            disabled={!headerAction[nextStep.key]}
                            data-testid={nextStep.key === 'add-specialist' ? 'ql-add-specialist' : 'ql-next-step'}
                            sx={{ textTransform: 'none' }}
                        >
                            {nextStep.label}
                        </Button>
                    </Stack>
                )}
            </Box>

            <Dialog
                open={cancelDialogOpen}
                onClose={() => setCancelDialogOpen(false)}
                aria-labelledby='ql-cancel-title'
                data-testid='ql-cancel-dialog'
            >
                <DialogTitle id='ql-cancel-title'>Discard Query Lab changes?</DialogTitle>
                <DialogContent>
                    {ql.hasPendingSelectionEdits && <DialogContentText>Table choices you have not applied will be lost.</DialogContentText>}
                    {rollbackRef.current && (
                        <DialogContentText>
                            Table changes you applied but have not saved will be undone on the Canvas, and saved queries they marked for
                            re-testing get their tested status back. Your other Canvas edits are kept.
                        </DialogContentText>
                    )}
                    {contractDirty && <DialogContentText>Unsaved semantic contract edits will be lost.</DialogContentText>}
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setCancelDialogOpen(false)}>Keep editing</Button>
                    <Button onClick={handleDiscardAndExit} data-testid='ql-cancel-confirm'>
                        Discard and exit
                    </Button>
                </DialogActions>
            </Dialog>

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
                <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, minHeight: 0, overflowY: 'auto' }}>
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
                    {ql.inspectedRelationName && (
                        <>
                            <Divider />
                            <Box sx={{ maxHeight: { xs: 160, lg: 200 }, overflowY: 'auto', bgcolor: 'background.paper', flexShrink: 0 }}>
                                <RelationInspector
                                    relationName={ql.inspectedRelationName}
                                    detail={ql.inspectedDetail}
                                    loading={ql.detailLoading}
                                    error={ql.detailError}
                                    fetchedAt={ql.activeCatalog?.fetchedAt || null}
                                />
                            </Box>
                        </>
                    )}
                </Box>

                {/* Right assistant drawer (docked on lg+, collapsible Drawer on narrower viewports) */}
                {catalogOnly ? null : !isNarrow ? (
                    <SuggestionAssistant
                        primaryKey={nextStep.key}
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
                                primaryKey={nextStep.key}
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
                primaryKey={nextStep.key}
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
    onRestoreClean: PropTypes.func,
    onSaveHarness: PropTypes.func,
    onConnectCredential: PropTypes.func,
    onAddSpecialist: PropTypes.func,
    onOpenCanvas: PropTypes.func,
    onExit: PropTypes.func,
    onPendingSelectionEditsChange: PropTypes.func,
    onPendingContractEditsChange: PropTypes.func,
    currentUserId: PropTypes.string
}

QueryLabWorkbench.displayName = 'QueryLabWorkbench'

export default QueryLabWorkbench
