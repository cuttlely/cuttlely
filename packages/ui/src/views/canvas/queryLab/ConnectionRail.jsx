import PropTypes from 'prop-types'
import { Alert, Box, Button, Chip, Divider, List, ListItemButton, ListItemText, Stack, Typography } from '@mui/material'
import { ONE_CONNECTION_NOTICE } from './model'
import { QUERY_LAB_INHERITED_EXPLAIN, QUERY_LAB_NO_SPECIALIST } from './copy'

const STATUS_META = {
    'scope-required': { label: 'Scope required', color: 'warning' },
    manual: { label: 'Manual', color: 'default' },
    inherited: { label: 'Inherited', color: 'success' },
    'pending-sync': { label: 'Pending sync', color: 'warning' },
    'split-required': { label: 'Split required', color: 'warning' },
    'no-relations': { label: 'No relations', color: 'default' },
    'missing-connection': { label: 'Missing connection', color: 'error' },
    'multiple-connections': { label: 'Multiple connections', color: 'error' }
}

const ConnectionRail = ({
    postgresNodes = [],
    specialists = [],
    credentialsById = {},
    selectedSpecialistId,
    onSelectSpecialist,
    selectedPostgresNodeId,
    onSelectPostgresNode,
    onRefreshCatalog,
    onConnectCredential,
    onAddSpecialist,
    catalogLoading = false
}) => {
    const activeSpecialist = specialists.find((s) => s.nodeId === selectedSpecialistId) || null
    const specialistHasManagedConnection = Boolean(activeSpecialist?.primaryPostgresNodeId)

    return (
        <Box
            component='aside'
            aria-label='Connections and specialists'
            data-testid='query-lab-connection-rail'
            sx={{
                width: { xs: '100%', md: 260 },
                minWidth: { md: 240 },
                maxWidth: { md: 280 },
                flexShrink: 0,
                borderRight: { md: '1px solid' },
                borderBottom: { xs: '1px solid', md: 'none' },
                borderColor: 'divider',
                display: 'flex',
                flexDirection: 'column',
                overflowY: 'auto',
                p: 1.5,
                gap: 1.5
            }}
        >
            <Box>
                <Stack direction='row' alignItems='center' justifyContent='space-between' sx={{ mb: 0.75 }}>
                    <Typography variant='overline' sx={{ fontWeight: 700 }}>
                        Query Lab connections
                    </Typography>
                    {selectedPostgresNodeId && (
                        <Button
                            size='small'
                            variant='text'
                            disabled={catalogLoading}
                            onClick={() => onRefreshCatalog?.(selectedPostgresNodeId)}
                            data-testid='ql-refresh-catalog'
                            sx={{ textTransform: 'none', minWidth: 0, px: 0.75 }}
                        >
                            {catalogLoading ? 'Refreshing…' : 'Refresh'}
                        </Button>
                    )}
                </Stack>

                {postgresNodes.length === 0 ? (
                    <Typography variant='body2' color='text.secondary'>
                        Add a PostgreSQL, Snowflake, Salesforce, BigQuery or Databricks connection on the Canvas and wire it to a
                        specialist.
                    </Typography>
                ) : (
                    <List dense disablePadding>
                        {postgresNodes.map((pg) => {
                            const cred = pg.credentialId ? credentialsById[pg.credentialId] : null
                            const credLabel = cred?.name || (pg.credentialId ? 'Saved credential' : 'No credential selected')
                            const isSelected = pg.nodeId === selectedPostgresNodeId
                            const isSecondForSpecialist =
                                specialistHasManagedConnection &&
                                activeSpecialist?.primaryPostgresNodeId !== pg.nodeId &&
                                !(activeSpecialist?.wiredPostgresIds || []).includes(pg.nodeId)

                            return (
                                <Box key={pg.nodeId} sx={{ mb: 0.75 }}>
                                    <ListItemButton
                                        selected={isSelected}
                                        disabled={isSecondForSpecialist}
                                        onClick={() => onSelectPostgresNode?.(pg.nodeId)}
                                        data-testid={`ql-connection-${pg.nodeId}`}
                                        sx={{ borderRadius: 1, border: '1px solid', borderColor: 'divider' }}
                                    >
                                        <ListItemText
                                            primary={
                                                <Typography variant='body2' sx={{ fontWeight: 600 }} noWrap>
                                                    {pg.label}
                                                </Typography>
                                            }
                                            secondary={
                                                <Stack direction='row' spacing={0.5} alignItems='center' sx={{ mt: 0.25 }} flexWrap='wrap'>
                                                    <Typography variant='caption' color='text.secondary' noWrap>
                                                        {credLabel}
                                                    </Typography>
                                                    <Chip
                                                        size='small'
                                                        variant='outlined'
                                                        color={pg.credentialId ? 'success' : 'warning'}
                                                        label={pg.credentialId ? 'Configured' : 'Unavailable'}
                                                        sx={{ height: 18, fontSize: '0.68rem' }}
                                                    />
                                                </Stack>
                                            }
                                        />
                                    </ListItemButton>
                                    {!pg.credentialId && onConnectCredential && (
                                        <Button
                                            size='small'
                                            variant='outlined'
                                            fullWidth
                                            sx={{ mt: 0.5, textTransform: 'none' }}
                                            onClick={() => onConnectCredential(pg.nodeId)}
                                            data-testid={`ql-connect-credential-${pg.nodeId}`}
                                        >
                                            Connect existing credential
                                        </Button>
                                    )}
                                </Box>
                            )
                        })}
                    </List>
                )}

                {postgresNodes.length > 1 && (
                    <Typography
                        variant='caption'
                        color='text.secondary'
                        sx={{ display: 'block', mt: 0.5 }}
                        data-testid='ql-one-connection-note'
                    >
                        {ONE_CONNECTION_NOTICE}
                    </Typography>
                )}
            </Box>

            <Divider />

            <Box>
                <Typography variant='overline' sx={{ fontWeight: 700, display: 'block', mb: 0.75 }}>
                    Specialists ({specialists.length})
                </Typography>

                {specialists.length === 0 ? (
                    <Box data-testid='ql-no-specialist'>
                        <Typography variant='body2' color='text.secondary'>
                            {QUERY_LAB_NO_SPECIALIST}
                        </Typography>
                        {onAddSpecialist && (
                            <Button
                                size='small'
                                variant='outlined'
                                fullWidth
                                sx={{ mt: 1, textTransform: 'none' }}
                                onClick={() => onAddSpecialist()}
                                data-testid='ql-add-specialist-rail'
                            >
                                Add a specialist
                            </Button>
                        )}
                    </Box>
                ) : (
                    <List dense disablePadding>
                        {specialists.map((sp) => {
                            const meta = STATUS_META[sp.status] || STATUS_META.manual
                            const selected = sp.nodeId === selectedSpecialistId
                            return (
                                <ListItemButton
                                    key={sp.nodeId}
                                    selected={selected}
                                    onClick={() => onSelectSpecialist?.(sp.nodeId)}
                                    data-testid={`ql-specialist-${sp.nodeId}`}
                                    sx={{
                                        borderRadius: 1,
                                        border: '1px solid',
                                        borderColor: selected ? 'primary.main' : 'divider',
                                        mb: 0.75,
                                        alignItems: 'flex-start'
                                    }}
                                >
                                    <ListItemText
                                        primary={
                                            <Stack direction='row' justifyContent='space-between' alignItems='center' spacing={0.5}>
                                                <Typography variant='body2' sx={{ fontWeight: 600 }} noWrap>
                                                    {sp.specialistName}
                                                </Typography>
                                                <Chip
                                                    size='small'
                                                    variant='outlined'
                                                    color={meta.color}
                                                    label={meta.label}
                                                    title={sp.status === 'inherited' ? QUERY_LAB_INHERITED_EXPLAIN : undefined}
                                                    data-testid={`ql-specialist-status-${sp.nodeId}`}
                                                    sx={{ height: 18, fontSize: '0.68rem', flexShrink: 0 }}
                                                />
                                            </Stack>
                                        }
                                        secondary={
                                            <Box sx={{ mt: 0.25 }}>
                                                {sp.routingSummary && (
                                                    <Typography variant='caption' color='text.secondary' sx={{ display: 'block' }} noWrap>
                                                        {sp.routingSummary}
                                                    </Typography>
                                                )}
                                                <Typography variant='caption' color='text.secondary'>
                                                    {sp.isUnrestrictedManual
                                                        ? 'All readable relations (manual)'
                                                        : `${sp.mappedCount} ${sp.mappedCount === 1 ? 'relation' : 'relations'}`}
                                                </Typography>
                                            </Box>
                                        }
                                    />
                                </ListItemButton>
                            )
                        })}
                    </List>
                )}

                {activeSpecialist?.status === 'inherited' && (
                    <Alert severity='info' variant='outlined' sx={{ mt: 1 }} data-testid='ql-inherited-explain'>
                        {QUERY_LAB_INHERITED_EXPLAIN}
                    </Alert>
                )}
                {activeSpecialist?.status === 'scope-required' && (
                    <Alert severity='info' variant='outlined' sx={{ mt: 1 }} data-testid='ql-scope-required'>
                        Select at least one relation, preview the changes and apply the scope before running queries.
                    </Alert>
                )}
                {activeSpecialist?.status === 'multiple-connections' && (
                    <Alert severity='error' variant='outlined' sx={{ mt: 1 }} data-testid='ql-multiple-connections-alert'>
                        <strong>QL_MULTIPLE_POSTGRES_CONNECTIONS:</strong> {ONE_CONNECTION_NOTICE}
                    </Alert>
                )}
            </Box>
        </Box>
    )
}

ConnectionRail.propTypes = {
    postgresNodes: PropTypes.array,
    specialists: PropTypes.array,
    credentialsById: PropTypes.object,
    selectedSpecialistId: PropTypes.string,
    onSelectSpecialist: PropTypes.func,
    selectedPostgresNodeId: PropTypes.string,
    onSelectPostgresNode: PropTypes.func,
    onRefreshCatalog: PropTypes.func,
    onConnectCredential: PropTypes.func,
    onAddSpecialist: PropTypes.func,
    catalogLoading: PropTypes.bool
}

export default ConnectionRail
