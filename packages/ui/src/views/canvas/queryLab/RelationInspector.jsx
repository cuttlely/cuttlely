import PropTypes from 'prop-types'
import {
    Alert,
    Box,
    Chip,
    CircularProgress,
    Divider,
    Stack,
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableRow,
    Typography
} from '@mui/material'
import { formatRelationKindLabel } from './model'

const RelationInspector = ({ relationName, detail, loading = false, error = null, fetchedAt = null }) => {
    if (!relationName) {
        return (
            <Box sx={{ p: 2 }} data-testid='ql-relation-inspector-empty'>
                <Typography variant='body2' color='text.secondary'>
                    Select a table, view, or materialized view to inspect its columns, keys, and metadata.
                </Typography>
            </Box>
        )
    }

    return (
        <Box sx={{ p: 2 }} data-testid='ql-relation-inspector' aria-label={`Schema details for ${relationName}`}>
            <Stack direction='row' spacing={1} alignItems='center' flexWrap='wrap' sx={{ mb: 1 }}>
                <Typography variant='subtitle2' sx={{ fontFamily: 'monospace', fontWeight: 700 }}>
                    {relationName}
                </Typography>
                {detail?.relation?.kind && <Chip size='small' variant='outlined' label={formatRelationKindLabel(detail.relation.kind)} />}
                {detail?.relation?.isPartition && <Chip size='small' variant='outlined' label='Partitioned' />}
            </Stack>

            {loading && (
                <Stack direction='row' spacing={1} alignItems='center' sx={{ py: 1 }}>
                    <CircularProgress size={16} />
                    <Typography variant='caption' color='text.secondary'>
                        Loading read-only column metadata…
                    </Typography>
                </Stack>
            )}

            {error && (
                <Alert severity='error' variant='outlined' sx={{ my: 1 }}>
                    {error.message || 'Could not load relation metadata.'}
                </Alert>
            )}

            {!loading && detail && (
                <>
                    {detail.relation?.comment && (
                        <Typography variant='body2' color='text.secondary' sx={{ mb: 1 }}>
                            {detail.relation.comment}
                        </Typography>
                    )}

                    <Stack direction='row' spacing={2} flexWrap='wrap' sx={{ mb: 1 }}>
                        <Typography variant='caption' color='text.secondary'>
                            Estimated rows:{' '}
                            <strong>
                                {typeof detail.relation?.estimatedRows === 'number'
                                    ? detail.relation.estimatedRows.toLocaleString()
                                    : 'Unavailable'}
                            </strong>
                            {detail.relation?.estimateSource ? ` (${detail.relation.estimateSource})` : ''}
                        </Typography>
                        {fetchedAt && (
                            <Typography variant='caption' color='text.secondary'>
                                Metadata fetched: {fetchedAt}
                            </Typography>
                        )}
                    </Stack>

                    {(detail.primaryKey?.length > 0 || detail.uniqueKeys?.length > 0 || detail.foreignKeys?.length > 0) && (
                        <Box sx={{ mb: 1.5 }}>
                            {detail.primaryKey?.length > 0 && (
                                <Typography variant='caption' sx={{ display: 'block' }}>
                                    <strong>Primary key:</strong> {detail.primaryKey.join(', ')}
                                </Typography>
                            )}
                            {detail.uniqueKeys?.length > 0 && (
                                <Typography variant='caption' sx={{ display: 'block' }}>
                                    <strong>Unique keys:</strong>{' '}
                                    {detail.uniqueKeys.map((uk) => `${uk.name} (${(uk.columns || []).join(', ')})`).join('; ')}
                                </Typography>
                            )}
                            {detail.foreignKeys?.length > 0 && (
                                <Typography variant='caption' sx={{ display: 'block' }}>
                                    <strong>Foreign keys:</strong>{' '}
                                    {detail.foreignKeys
                                        .map(
                                            (fk) =>
                                                `(${(fk.columns || []).join(', ')}) -> ${fk.target} (${(fk.targetColumns || []).join(
                                                    ', '
                                                )})`
                                        )
                                        .join('; ')}
                                </Typography>
                            )}
                        </Box>
                    )}

                    <Divider sx={{ mb: 1 }} />

                    <Table size='small' aria-label='Columns'>
                        <TableHead>
                            <TableRow>
                                <TableCell sx={{ fontWeight: 700, py: 0.5 }}>Column</TableCell>
                                <TableCell sx={{ fontWeight: 700, py: 0.5 }}>Type</TableCell>
                                <TableCell sx={{ fontWeight: 700, py: 0.5 }}>Nullable</TableCell>
                                <TableCell sx={{ fontWeight: 700, py: 0.5 }}>Comment</TableCell>
                            </TableRow>
                        </TableHead>
                        <TableBody>
                            {(detail.columns || []).map((col) => (
                                <TableRow key={col.name}>
                                    <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.78rem', py: 0.5 }}>{col.name}</TableCell>
                                    <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.78rem', py: 0.5 }}>{col.type}</TableCell>
                                    <TableCell sx={{ fontSize: '0.78rem', py: 0.5 }}>{col.nullable ? 'Yes' : 'No'}</TableCell>
                                    <TableCell sx={{ fontSize: '0.78rem', py: 0.5 }}>
                                        {col.comment || '—'}
                                        {col.commentTruncated ? '…' : ''}
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                </>
            )}
        </Box>
    )
}

RelationInspector.propTypes = {
    relationName: PropTypes.string,
    detail: PropTypes.object,
    loading: PropTypes.bool,
    error: PropTypes.object,
    fetchedAt: PropTypes.string
}

export default RelationInspector
