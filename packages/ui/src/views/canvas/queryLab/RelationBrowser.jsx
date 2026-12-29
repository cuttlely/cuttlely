import PropTypes from 'prop-types'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
    Alert,
    Box,
    Button,
    Checkbox,
    Chip,
    CircularProgress,
    FormControl,
    InputLabel,
    MenuItem,
    Select,
    Stack,
    TextField,
    Typography
} from '@mui/material'
import { deterministicCompare, findUnavailableSelections, formatRelationKindLabel } from './model'
import { statusChipSx } from './statusChip'

const ROW_HEIGHT = 44
const VISIBLE_WINDOW_ROWS = 40

const STORED_VIEW_TIP = 'A stored (materialized) view is a query result the database saves. It reads like a table.'

const KIND_OPTIONS = [
    { key: 'table', label: 'Table' },
    { key: 'materialized_view', label: 'Stored view', tip: STORED_VIEW_TIP },
    { key: 'view', label: 'View' }
]

const RelationBrowser = ({
    catalog,
    loading = false,
    error = null,
    selectedRelations = [],
    isUnrestrictedManual = false,
    disabled = false,
    inspectedRelationName,
    onInspectRelation,
    onToggleRelation,
    onSelectRelations,
    onClearRelations,
    onClearAllDenyAll,
    onRemoveUnavailable,
    onLoadMore
}) => {
    const [schemaFilter, setSchemaFilter] = useState('__all__')
    const [searchText, setSearchText] = useState('')
    const [activeKinds, setActiveKinds] = useState(() => new Set(['table', 'materialized_view', 'view']))
    const [selectedOnly, setSelectedOnly] = useState(false)
    const [scrollTop, setScrollTop] = useState(0)
    const listContainerRef = useRef(null)

    const relations = useMemo(() => (Array.isArray(catalog?.relations) ? catalog.relations : []), [catalog?.relations])
    const schemas = useMemo(() => {
        if (Array.isArray(catalog?.schemas) && catalog.schemas.length > 0) return catalog.schemas
        const counts = new Map()
        for (const r of relations) {
            counts.set(r.schema, (counts.get(r.schema) || 0) + 1)
        }
        return Array.from(counts.entries())
            .sort((a, b) => deterministicCompare(a[0], b[0]))
            .map(([name, relationCount]) => ({ name, relationCount }))
    }, [catalog?.schemas, relations])

    const selectedSet = useMemo(() => new Set((selectedRelations || []).map((r) => r.name)), [selectedRelations])
    const unavailableSelections = useMemo(
        () => (catalog ? findUnavailableSelections(selectedRelations, relations, catalog) : []),
        [catalog, selectedRelations, relations]
    )

    const filteredRelations = useMemo(() => {
        const needle = searchText.trim().toLowerCase()
        return relations.filter((rel) => {
            if (schemaFilter !== '__all__' && rel.schema !== schemaFilter) return false
            if (activeKinds.size > 0 && !activeKinds.has(rel.kind)) return false
            if (selectedOnly && !selectedSet.has(rel.name)) return false
            if (needle) {
                const hay = `${rel.name} ${rel.schema} ${rel.relation} ${rel.comment || ''}`.toLowerCase()
                if (!hay.includes(needle)) return false
            }
            return true
        })
    }, [relations, schemaFilter, activeKinds, selectedOnly, selectedSet, searchText])

    // Group filtered relations by schema for indeterminate schema headers
    const flatRows = useMemo(() => {
        const bySchema = new Map()
        for (const rel of filteredRelations) {
            if (!bySchema.has(rel.schema)) bySchema.set(rel.schema, [])
            bySchema.get(rel.schema).push(rel)
        }
        const rows = []
        const sortedSchemas = Array.from(bySchema.keys()).sort(deterministicCompare)
        for (const schemaName of sortedSchemas) {
            const items = bySchema.get(schemaName).sort((a, b) => deterministicCompare(a.name, b.name))
            const selectedInSchema = items.filter((r) => selectedSet.has(r.name)).length
            rows.push({
                type: 'schema',
                key: `schema:${schemaName}`,
                schemaName,
                items,
                selectedCount: selectedInSchema
            })
            for (const rel of items) {
                rows.push({
                    type: 'relation',
                    key: `rel:${rel.name}`,
                    relation: rel
                })
            }
        }
        return rows
    }, [filteredRelations, selectedSet])

    useEffect(() => {
        setScrollTop(0)
        if (listContainerRef.current) listContainerRef.current.scrollTop = 0
    }, [searchText, schemaFilter, activeKinds, selectedOnly, catalog?.catalogId])

    const maxStartIndex = Math.max(0, flatRows.length - VISIBLE_WINDOW_ROWS)
    const startIndex = Math.min(Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - 5), maxStartIndex)
    const endIndex = Math.min(flatRows.length, startIndex + VISIBLE_WINDOW_ROWS)
    const visibleRows = flatRows.slice(startIndex, endIndex)
    const topSpacer = startIndex * ROW_HEIGHT
    const bottomSpacer = Math.max(0, (flatRows.length - endIndex) * ROW_HEIGHT)

    const toggleKind = (kind) => {
        setActiveKinds((prev) => {
            const next = new Set(prev)
            if (next.has(kind)) next.delete(kind)
            else next.add(kind)
            return next
        })
    }

    const filteredSelectedCount = filteredRelations.filter((r) => selectedSet.has(r.name)).length

    return (
        <Box
            sx={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, minHeight: 0, overflowX: 'hidden', overflowY: 'auto' }}
            data-testid='ql-relation-browser'
        >
            <Box sx={{ p: 1.5, flexShrink: 0, borderBottom: '1px solid', borderColor: 'divider' }}>
                {isUnrestrictedManual && (
                    <Alert severity='info' variant='outlined' sx={{ mb: 1.25 }} data-testid='ql-unrestricted-manual-notice'>
                        This specialist can currently read every table. Tick specific tables below to limit it. Query Lab never ticks tables
                        for you.
                    </Alert>
                )}

                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ mb: 1 }}>
                    <FormControl size='small' sx={{ minWidth: 150 }}>
                        <InputLabel id='ql-schema-filter-label' title='A schema is a folder of tables inside the database.'>
                            Schema
                        </InputLabel>
                        <Select
                            labelId='ql-schema-filter-label'
                            label='Schema'
                            title='A schema is a folder of tables inside the database.'
                            value={schemaFilter}
                            onChange={(e) => setSchemaFilter(e.target.value)}
                            data-testid='ql-schema-select'
                        >
                            <MenuItem value='__all__'>All schemas ({schemas.length})</MenuItem>
                            {schemas.map((s) => (
                                <MenuItem key={s.name} value={s.name}>
                                    {s.name} ({s.relationCount})
                                </MenuItem>
                            ))}
                        </Select>
                    </FormControl>

                    <TextField
                        size='small'
                        fullWidth
                        label='Search tables'
                        placeholder='Type a table name, schema or description'
                        value={searchText}
                        onChange={(e) => setSearchText(e.target.value)}
                        inputProps={{ 'data-testid': 'ql-relation-search' }}
                    />
                </Stack>

                <Stack direction='row' spacing={0.75} alignItems='center' flexWrap='wrap' useFlexGap sx={{ mb: 1 }}>
                    {KIND_OPTIONS.map((opt) => {
                        const active = activeKinds.has(opt.key)
                        return (
                            <Chip
                                key={opt.key}
                                label={opt.label}
                                title={opt.tip}
                                size='small'
                                clickable
                                color={active ? 'primary' : 'default'}
                                variant={active ? 'filled' : 'outlined'}
                                onClick={() => toggleKind(opt.key)}
                                data-testid={`ql-kind-chip-${opt.key}`}
                            />
                        )
                    })}
                    <Chip
                        label={`Selected only (${selectedRelations.length})`}
                        size='small'
                        clickable
                        color={selectedOnly ? 'secondary' : 'default'}
                        variant={selectedOnly ? 'filled' : 'outlined'}
                        onClick={() => setSelectedOnly((v) => !v)}
                        data-testid='ql-selected-only-chip'
                    />
                </Stack>

                <Stack direction='row' spacing={1} alignItems='center' flexWrap='wrap' useFlexGap sx={{ rowGap: 0.75 }}>
                    <Button
                        size='small'
                        variant='outlined'
                        disabled={disabled || filteredRelations.length === 0}
                        onClick={() => onSelectRelations?.(filteredRelations)}
                        data-testid='ql-select-filtered'
                        sx={{ textTransform: 'none', whiteSpace: 'nowrap', flexShrink: 0 }}
                    >
                        Select all shown ({filteredRelations.length})
                    </Button>
                    <Button
                        size='small'
                        variant='outlined'
                        disabled={disabled || filteredSelectedCount === 0}
                        onClick={() => onClearRelations?.(filteredRelations)}
                        data-testid='ql-clear-filtered'
                        sx={{ textTransform: 'none', whiteSpace: 'nowrap', flexShrink: 0 }}
                    >
                        Unselect shown ({filteredSelectedCount})
                    </Button>
                    <Button
                        size='small'
                        variant='text'
                        color='warning'
                        disabled={disabled || selectedRelations.length === 0}
                        onClick={() => onClearAllDenyAll?.()}
                        data-testid='ql-clear-all-deny'
                        title='Unselects every table. After you apply, this specialist cannot read any table.'
                        sx={{ textTransform: 'none', whiteSpace: 'nowrap', flexShrink: 0 }}
                    >
                        Block all tables
                    </Button>
                    <Typography
                        variant='caption'
                        color='text.secondary'
                        role='status'
                        aria-live='polite'
                        sx={{ ml: 'auto', flexBasis: { xs: '100%', sm: 'auto' } }}
                        data-testid='ql-selection-live-region'
                    >
                        {selectedRelations.length} selected · {filteredRelations.length} shown
                    </Typography>
                </Stack>
            </Box>

            {unavailableSelections.length > 0 && (
                <Box sx={{ p: 1.25, borderBottom: '1px solid', borderColor: 'divider' }} data-testid='ql-unavailable-selections'>
                    <Alert severity='warning' variant='outlined'>
                        <Typography variant='caption' sx={{ fontWeight: 700, display: 'block', mb: 0.5 }}>
                            Missing tables ({unavailableSelections.length}) — selected earlier but no longer in the database:
                        </Typography>
                        <Stack direction='row' spacing={0.75} flexWrap='wrap' useFlexGap>
                            {unavailableSelections.map((rel) => (
                                <Chip
                                    key={rel.name}
                                    size='small'
                                    sx={(theme) => statusChipSx(theme, 'warning')}
                                    variant='outlined'
                                    label={rel.name}
                                    onDelete={disabled ? undefined : () => onRemoveUnavailable?.(rel.name)}
                                    data-testid={`ql-unavailable-${rel.name}`}
                                />
                            ))}
                        </Stack>
                    </Alert>
                </Box>
            )}

            {error && (
                <Alert severity='error' variant='outlined' sx={{ m: 1.5 }} data-testid='ql-catalog-error'>
                    {error.message || 'Could not load the table list.'}
                </Alert>
            )}

            {loading && relations.length === 0 ? (
                <Stack direction='row' spacing={1} alignItems='center' justifyContent='center' sx={{ p: 4 }}>
                    <CircularProgress size={20} />
                    <Typography variant='body2' color='text.secondary'>
                        Loading tables (read-only)…
                    </Typography>
                </Stack>
            ) : flatRows.length === 0 ? (
                <Box sx={{ p: 3 }}>
                    <Typography variant='body2' color='text.secondary'>
                        {relations.length === 0
                            ? 'No tables loaded yet. Pick a database on the left, then select Refresh.'
                            : 'No tables match these filters.'}
                    </Typography>
                    {catalog?.nextCursor && onLoadMore && (
                        <Box sx={{ mt: 1.5 }}>
                            <Button
                                size='small'
                                variant='outlined'
                                disabled={loading}
                                onClick={onLoadMore}
                                data-testid='ql-load-more-relations'
                                sx={{ textTransform: 'none' }}
                            >
                                {loading ? 'Loading…' : 'Load more tables'}
                            </Button>
                        </Box>
                    )}
                </Box>
            ) : (
                <Box
                    role='tree'
                    aria-label='Database tables'
                    ref={listContainerRef}
                    onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
                    sx={{ flex: 1, minHeight: 220, overflowY: 'auto', px: 1 }}
                    data-testid='ql-virtualized-list'
                >
                    {topSpacer > 0 && <Box sx={{ height: topSpacer }} />}
                    {visibleRows.map((row) => {
                        if (row.type === 'schema') {
                            const allChecked = row.items.length > 0 && row.selectedCount === row.items.length
                            const indeterminate = row.selectedCount > 0 && row.selectedCount < row.items.length
                            return (
                                <Box
                                    key={row.key}
                                    role='treeitem'
                                    aria-expanded='true'
                                    sx={{
                                        height: ROW_HEIGHT,
                                        display: 'flex',
                                        alignItems: 'center',
                                        px: 0.5,
                                        borderBottom: '1px solid',
                                        borderColor: 'divider',
                                        bgcolor: 'action.hover'
                                    }}
                                >
                                    <Checkbox
                                        size='small'
                                        disabled={disabled}
                                        checked={allChecked}
                                        indeterminate={indeterminate}
                                        inputProps={{ 'aria-label': `Select all tables in schema ${row.schemaName}` }}
                                        onChange={() => {
                                            if (allChecked) onClearRelations?.(row.items)
                                            else onSelectRelations?.(row.items)
                                        }}
                                        data-testid={`ql-schema-checkbox-${row.schemaName}`}
                                    />
                                    <Typography variant='subtitle2' sx={{ fontWeight: 700, fontFamily: 'monospace' }}>
                                        {row.schemaName}
                                    </Typography>
                                    <Typography variant='caption' color='text.secondary' sx={{ ml: 1 }}>
                                        {row.selectedCount}/{row.items.length}
                                    </Typography>
                                </Box>
                            )
                        }

                        const rel = row.relation
                        const checked = selectedSet.has(rel.name)
                        const inspected = rel.name === inspectedRelationName
                        return (
                            <Box
                                key={row.key}
                                role='treeitem'
                                aria-selected={inspected}
                                tabIndex={0}
                                onKeyDown={(e) => {
                                    if (e.key === ' ' && !disabled) {
                                        e.preventDefault()
                                        onToggleRelation?.(rel)
                                    } else if (e.key === 'Enter') {
                                        onInspectRelation?.(rel.name)
                                    }
                                }}
                                onClick={() => onInspectRelation?.(rel.name)}
                                data-testid={`ql-relation-row-${rel.name}`}
                                sx={{
                                    height: ROW_HEIGHT,
                                    display: 'flex',
                                    alignItems: 'center',
                                    pl: 2.5,
                                    pr: 1,
                                    cursor: 'pointer',
                                    borderBottom: '1px solid',
                                    borderColor: 'divider',
                                    bgcolor: inspected ? 'action.selected' : 'transparent',
                                    '&:hover': { bgcolor: 'action.hover' }
                                }}
                            >
                                <Checkbox
                                    size='small'
                                    disabled={disabled}
                                    checked={checked}
                                    onClick={(e) => e.stopPropagation()}
                                    onChange={() => onToggleRelation?.(rel)}
                                    inputProps={{ 'aria-label': `Select ${rel.name}` }}
                                    data-testid={`ql-relation-checkbox-${rel.name}`}
                                />
                                <Typography
                                    variant='body2'
                                    sx={{ fontFamily: 'monospace', fontSize: '0.8rem', flex: 1, minWidth: 0 }}
                                    noWrap
                                >
                                    {rel.name}
                                </Typography>
                                <Stack direction='row' spacing={0.5} alignItems='center' sx={{ ml: 1, flexShrink: 0 }}>
                                    <Chip
                                        size='small'
                                        variant='outlined'
                                        label={formatRelationKindLabel(rel.kind)}
                                        title={rel.kind === 'materialized_view' ? STORED_VIEW_TIP : undefined}
                                        sx={(theme) => statusChipSx(theme, rel.kind === 'table' ? 'default' : 'info')}
                                    />
                                    {typeof rel.columnCount === 'number' && (
                                        <Typography variant='caption' color='text.secondary'>
                                            {rel.columnCount} cols
                                        </Typography>
                                    )}
                                </Stack>
                            </Box>
                        )
                    })}
                    {bottomSpacer > 0 && <Box sx={{ height: bottomSpacer }} />}
                    {catalog?.nextCursor && onLoadMore && (
                        <Box sx={{ p: 1.5, textAlign: 'center' }}>
                            <Button size='small' variant='outlined' disabled={loading} onClick={onLoadMore} sx={{ textTransform: 'none' }}>
                                {loading ? 'Loading…' : 'Load more tables'}
                            </Button>
                        </Box>
                    )}
                </Box>
            )}
        </Box>
    )
}

RelationBrowser.propTypes = {
    catalog: PropTypes.object,
    loading: PropTypes.bool,
    error: PropTypes.object,
    selectedRelations: PropTypes.array,
    isUnrestrictedManual: PropTypes.bool,
    disabled: PropTypes.bool,
    inspectedRelationName: PropTypes.string,
    onInspectRelation: PropTypes.func,
    onToggleRelation: PropTypes.func,
    onSelectRelations: PropTypes.func,
    onClearRelations: PropTypes.func,
    onClearAllDenyAll: PropTypes.func,
    onRemoveUnavailable: PropTypes.func,
    onLoadMore: PropTypes.func
}

export default RelationBrowser
