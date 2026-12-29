import PropTypes from 'prop-types'
import { useContext, useState } from 'react'
import { CanvasPanelContext } from '@/store/context/CanvasPanelContext'
import { useSelector } from 'react-redux'
import { Alert, Box, Button, Divider, Typography } from '@mui/material'

import NodeInputHandler from './NodeInputHandler'
import {
    MODEL_NOTE,
    datasetGate,
    datasetSwitchLocked,
    fieldHint,
    postgresGroups,
    selectedRelationCount,
    setCount,
    withActionText
} from '@/utils/postgresPanel'
import { MODE_TEXT, modeDetail, useAnalystMode, useToolInstructions } from '@/utils/analystStatus'

const isQueryLabActive = (chatflow) => {
    if (chatflow?.type !== 'HARNESS' || !chatflow?.chatbotConfig) return false
    try {
        const cfg = typeof chatflow.chatbotConfig === 'string' ? JSON.parse(chatflow.chatbotConfig) : chatflow.chatbotConfig
        const ql = cfg?.queryLab
        const llm = ql?.llm
        return Boolean(
            ql?.version === 1 &&
                ql.enabled === true &&
                typeof llm?.provider === 'string' &&
                llm.provider.trim() &&
                typeof llm?.model === 'string' &&
                llm.model.trim() &&
                typeof llm?.credentialId === 'string' &&
                llm.credentialId.trim() &&
                typeof llm?.temperature === 'number' &&
                Number.isFinite(llm.temperature) &&
                llm.temperature >= 0 &&
                llm.temperature <= 2
        )
    } catch {
        return false
    }
}

// The mode the server would use for this card, read from the server, never guessed from text.
export const ModeBadge = ({ mode, loading, onRetry, detail }) => {
    if (loading) {
        return (
            <Typography variant='caption' color='text.secondary' role='status' sx={{ display: 'block', px: 2, pt: 1 }}>
                Checking where queries go…
            </Typography>
        )
    }
    const text = MODE_TEXT[mode]
    if (!text) return null
    return (
        <Alert
            severity={text.severity}
            variant='outlined'
            role='status'
            data-testid='analyst-mode'
            data-mode={mode}
            sx={{ mx: 2, mt: 1, py: 0 }}
            action={
                (mode === 'unavailable' || mode === 'invalid') && onRetry ? (
                    <Button
                        color='inherit'
                        size='small'
                        onClick={onRetry}
                        sx={{ whiteSpace: 'nowrap', flexShrink: 0, textTransform: 'none' }}
                    >
                        Check again
                    </Button>
                ) : null
            }
        >
            <strong>{text.badge}</strong> {detail ?? text.detail}
        </Alert>
    )
}

ModeBadge.propTypes = { mode: PropTypes.string, loading: PropTypes.bool, onRetry: PropTypes.func, detail: PropTypes.string }

const DATASET_MISSING = {
    connection: 'a saved database connection',
    tables: 'at least one selected table or view',
    blocked: 'tables unblocked (Block all tables is on, so nothing can be shared)'
}

export const DatasetGateHint = ({ data }) => {
    const { ready, missing } = datasetGate(data)
    const needs = missing.map((item) => DATASET_MISSING[item]).join(' and ')
    if (!ready && data.inputs?.allowDashflowDatasets === true) {
        return (
            <Alert
                severity='warning'
                variant='outlined'
                role='status'
                data-testid='pg-dataset-gate'
                sx={{ mx: 2, mb: 1, py: 0.5, bgcolor: 'background.paper', color: 'text.primary', borderColor: 'divider' }}
            >
                On, but not in effect: {needs}. You can turn it off, or finish the setup.
            </Alert>
        )
    }
    return (
        <Typography
            role='status'
            data-testid='pg-dataset-gate'
            variant='caption'
            color='text.secondary'
            sx={{ display: 'block', px: 2, mt: -1, pb: 1 }}
        >
            {ready ? fieldHint('allowDashflowDatasets') : `Off until this tool has ${needs}.`}
        </Typography>
    )
}

DatasetGateHint.propTypes = { data: PropTypes.object.isRequired }

export const ToolInstructions = ({ data }) => {
    const [open, setOpen] = useState(false)
    const { instructions, loading, error } = useToolInstructions(data, open)
    return (
        <Box
            component='details'
            data-testid='pg-tool-instructions'
            onToggle={(event) => setOpen(event.currentTarget.open)}
            sx={{ mx: 2, mb: 2, color: 'text.primary' }}
        >
            <Box component='summary' sx={{ cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }}>
                Instructions sent to the AI model
            </Box>
            <Typography variant='caption' color='text.secondary' component='p'>
                Cuttlely writes these. They cannot be edited here.
            </Typography>
            {loading && <Typography role='status'>Loading model instructions…</Typography>}
            {error && <Typography role='status'>{error}</Typography>}
            {instructions.map((option, index) => (
                <Typography
                    key={`${option.name}-${index}`}
                    variant='body2'
                    sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', mt: 1 }}
                >
                    {option.description}
                </Typography>
            ))}
        </Box>
    )
}

ToolInstructions.propTypes = { data: PropTypes.object.isRequired }

const GroupHeader = ({ title, open, onToggle, count, id }) => {
    const folding = typeof onToggle === 'function'
    const text = (
        <Typography variant='overline' sx={{ fontWeight: 600, lineHeight: 1.6 }}>
            {folding ? <span aria-hidden='true'>{open ? '▾ ' : '▸ '}</span> : null}
            {title}
            {!open && count > 0 ? ` · ${count} set` : ''}
        </Typography>
    )
    return (
        <Box sx={{ px: 2, pt: 2, pb: 0.5 }}>
            <Divider sx={{ mb: 1 }} />
            {folding ? (
                <Box
                    component='button'
                    type='button'
                    onClick={onToggle}
                    aria-expanded={open}
                    aria-controls={id}
                    data-testid={`group-${id}`}
                    sx={{
                        all: 'unset',
                        cursor: 'pointer',
                        display: 'block',
                        width: '100%',
                        borderRadius: 1,
                        color: 'text.primary',
                        '&:hover': { bgcolor: 'action.hover' },
                        '&:focus-visible': { outline: '2px solid', outlineColor: 'text.primary', outlineOffset: 2 }
                    }}
                >
                    {text}
                </Box>
            ) : (
                text
            )}
        </Box>
    )
}

GroupHeader.propTypes = {
    title: PropTypes.string,
    open: PropTypes.bool,
    onToggle: PropTypes.func,
    count: PropTypes.number,
    id: PropTypes.string
}

// The Postgres (MCP) card's settings in plain-language groups. The fields are the node's own, saved as before.
const PostgresPanelSections = ({ node, readOnly = false, onEditInQueryLab, onDetachManagedScope }) => {
    const data = node.data
    // A picked connection is written onto the node data in place, so redraw to re-read it for the badge.
    const [, redraw] = useState(0)
    const { mode, loading, retry } = useAnalystMode(data, true)
    // In sandbox mode the server keeps its own tables, so there is nothing to tick.
    const catalog = useSelector((state) => state.canvas.componentNodes)
    const chatflow = useSelector((state) => state.canvas.chatflow)
    const managedScope = data?.queryLabManaged?.version === 1 ? data.queryLabManaged : null
    const { pendingDetachNodeIds = [] } = useContext(CanvasPanelContext)
    const detachPendingSave = pendingDetachNodeIds.includes(node.id)
    const qlEnabled = isQueryLabActive(chatflow)
    const effectiveRelationCount = selectedRelationCount(data?.inputs?.analystRelations)
    const isDenyAll = data?.inputs?.analystDenyAll === true
    const groups = postgresGroups(data, { catalog, hide: mode === 'sandbox' ? ['analystRelations'] : [] })
    const [open, setOpen] = useState(() => Object.fromEntries(groups.map((group) => [group.key, !group.collapsed])))

    return groups.map((group) => {
        const id = `${node.id}-${group.key}`
        const isOpen = open[group.key] !== false
        const toggle = group.collapsed ? () => setOpen((value) => ({ ...value, [group.key]: !isOpen })) : undefined
        return (
            <Box key={group.key} component='section' aria-label={group.title}>
                <GroupHeader title={group.title} open={isOpen} onToggle={toggle} count={setCount(group, data.inputs)} id={id} />
                <Box id={id} hidden={!isOpen}>
                    {group.key === 'source' && <ModeBadge mode={mode} loading={loading} onRetry={retry} detail={modeDetail(mode, data)} />}
                    {group.key === 'see' && managedScope && (
                        <Alert
                            severity='info'
                            variant='outlined'
                            data-testid='ql-managed-scope-banner'
                            sx={{ mx: 2, mt: 1, py: 0.5 }}
                            action={
                                qlEnabled && onEditInQueryLab ? (
                                    <Button
                                        size='small'
                                        color='inherit'
                                        onClick={() => onEditInQueryLab(node.id)}
                                        data-testid='ql-edit-in-query-lab-btn'
                                        sx={{ textTransform: 'none', whiteSpace: 'nowrap' }}
                                    >
                                        Edit in Query Lab
                                    </Button>
                                ) : !qlEnabled && !readOnly && onDetachManagedScope ? (
                                    <Button
                                        size='small'
                                        color='inherit'
                                        onClick={() => onDetachManagedScope(node.id)}
                                        data-testid='ql-detach-manual-btn'
                                        sx={{ textTransform: 'none', whiteSpace: 'nowrap' }}
                                    >
                                        Detach to manual
                                    </Button>
                                ) : null
                            }
                        >
                            <strong>{qlEnabled ? 'Inherited Query Lab scope' : 'Saved mapped scope'}</strong>
                            {' · '}
                            {isDenyAll
                                ? 'Deny all (0 relations)'
                                : `${effectiveRelationCount} ${effectiveRelationCount === 1 ? 'relation' : 'relations'}`}
                        </Alert>
                    )}
                    {group.key === 'see' && mode === 'sandbox' && (
                        <Typography variant='caption' color='text.secondary' sx={{ display: 'block', px: 2, pt: 1 }}>
                            Sandbox: the analyst keeps its own tables, so there are no tables to pick here.
                        </Typography>
                    )}
                    {group.key === 'model' && (
                        <Typography variant='body2' color='text.secondary' sx={{ px: 2, pt: 1 }}>
                            {MODEL_NOTE}
                        </Typography>
                    )}
                    {group.fields.map((field) => {
                        // Sandbox runs without a connection, so the connection is not marked as needed there. Display only.
                        const inputParam = withActionText(
                            mode === 'sandbox' && field.type === 'credential' ? { ...field, optional: true } : field,
                            mode
                        )
                        return (
                            <Box key={`${node.id}:${inputParam.name}`}>
                                <NodeInputHandler
                                    inputParam={inputParam}
                                    data={data}
                                    isAdditionalParams={true}
                                    disabled={
                                        readOnly ||
                                        datasetSwitchLocked(inputParam, data) ||
                                        Boolean(
                                            (managedScope || detachPendingSave) &&
                                                (inputParam.name === 'analystRelations' || inputParam.name === 'analystDenyAll')
                                        )
                                    }
                                    onCredentialSelect={() => redraw((value) => value + 1)}
                                />
                                {inputParam.name === 'allowDashflowDatasets' ? (
                                    <DatasetGateHint data={data} />
                                ) : fieldHint(inputParam.name) ? (
                                    <Typography variant='caption' color='text.secondary' sx={{ display: 'block', px: 2, mt: -1, pb: 1 }}>
                                        {fieldHint(inputParam.name)}
                                    </Typography>
                                ) : null}
                            </Box>
                        )
                    })}
                    {group.key === 'advanced' && <ToolInstructions data={data} />}
                </Box>
            </Box>
        )
    })
}

PostgresPanelSections.propTypes = {
    node: PropTypes.object.isRequired,
    readOnly: PropTypes.bool,
    onEditInQueryLab: PropTypes.func,
    onDetachManagedScope: PropTypes.func
}

export default PostgresPanelSections
