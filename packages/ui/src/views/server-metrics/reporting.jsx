import { Button, Link, Typography } from '@mui/material'
import { IconDownload } from '@tabler/icons-react'
import PropTypes from 'prop-types'
import { tableCsv } from '@/utils/traceChips'
import { DetailTable, Panel, utc } from './visuals'

export function CsvButton({ name, columns, rows }) {
    const download = () => {
        const safeRows = rows.map((row) =>
            row.map((value) => (typeof value === 'string' && /^\s+[=+@-]/.test(value) ? "'" + value : value))
        )
        const url = URL.createObjectURL(new Blob([tableCsv({ columns, rows: safeRows })], { type: 'text/csv;charset=utf-8' }))
        const link = document.createElement('a')
        link.href = url
        link.download = name
        link.click()
        setTimeout(() => URL.revokeObjectURL(url), 0)
    }
    return (
        <Button size='small' startIcon={<IconDownload size={16} />} onClick={download}>
            Download CSV
        </Button>
    )
}
CsvButton.propTypes = { name: PropTypes.string.isRequired, columns: PropTypes.array.isRequired, rows: PropTypes.array.isRequired }

export function PricingSource({ source }) {
    if (!source) return null
    const detail =
        source.status === 'bundled'
            ? 'bundled copy'
            : (source.status === 'cached' ? 'last successful fetch ' : 'fetched ') + utc(source.fetchedAt)
    return (
        <Typography color='text.secondary' variant='caption' component='p' sx={{ mt: 1 }}>
            <Link href={source.url} target='_blank' rel='noreferrer'>
                Cuttlely model catalog
            </Link>
            {' · ' + detail}
        </Typography>
    )
}
PricingSource.propTypes = { source: PropTypes.object }

export function Comparison({ title, detail, items, comparable = true }) {
    return (
        <Panel title={title} detail={detail}>
            <DetailTable
                label={title}
                columns={[
                    { name: 'Metric' },
                    { name: 'Selected', align: 'right' },
                    { name: 'Previous', align: 'right' },
                    { name: 'Change', align: 'right' }
                ]}
                rows={items.map(({ name, current, previous, format, deltaFormat = format, comparable: reliable = true }) => {
                    const usable = comparable && reliable && current != null && previous != null
                    const difference = current - previous
                    const sign = difference < 0 ? '−' : difference > 0 ? '+' : ''
                    return {
                        id: name,
                        cells: [name, format(current), format(previous), usable ? sign + deltaFormat(Math.abs(difference)) : '—']
                    }
                })}
            />
        </Panel>
    )
}
Comparison.propTypes = {
    title: PropTypes.string.isRequired,
    detail: PropTypes.string,
    items: PropTypes.array.isRequired,
    comparable: PropTypes.bool
}
