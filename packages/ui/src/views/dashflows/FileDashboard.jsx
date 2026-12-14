import { useEffect, useState, useRef } from 'react'
import PropTypes from 'prop-types'
import { Dialog, DialogActions, DialogContent, DialogTitle, Button, Alert } from '@mui/material'
import { IconUpload, IconTable, IconX, IconArrowRight, IconCheck } from '@tabler/icons-react'
import { defaultsFor, fileCards, readDataset } from './upload'
import { CardSample } from './AssistedDashboard'
import FileDesignAI from './FileDesignAI'
import AiProposalProgress from './AiProposalProgress'
import './fileDashboard.css'

const example =
    'Date,Region,Sales,Internal\n2026-01-01,Americas,1000.75,sample-key\n2026-01-01,Europe,630,sample-key\n2026-02-01,Europe,1900,sample-key\n2026-03-01,Asia Pacific,2500,sample-key\n2026-04-01,Americas,2400.25,sample-key\n2026-04-01,Europe,800,sample-key'
const options = { SUM: 'Total', MEDIAN: 'Median', MIN: 'Lowest', MAX: 'Highest', COUNT: 'Count records' }
const themes = { cuttlely: 'Cuttlely', midnight: 'Midnight', executive: 'Executive', paper: 'Paper', 'high-visibility': 'High visibility' }
const display = (c) => c.label || c.name.replace(/_/g, ' ')
export default function FileDashboard({ client, harnesses, onClose, onSave }) {
    const [source, setSource] = useState(null)
    const [book, setBook] = useState(null)
    const [sheet, setSheet] = useState('')
    const [data, setData] = useState()
    const [title, setTitle] = useState('')
    const [config, setConfig] = useState({})
    const [theme, setTheme] = useState('cuttlely')
    const [busy, setBusy] = useState('')
    const [error, setError] = useState('')
    const [files, setFiles] = useState([])
    const [preview, setPreview] = useState(null)
    const [hover, setHover] = useState(false)
    const [omit, setOmit] = useState([])
    const input = useRef(null)
    const scroller = useRef(null)
    useEffect(() => {
        let active = true
        client
            .get('/dashflows/uploads')
            .then(({ data }) => {
                if (active && Array.isArray(data)) setFiles(data)
            })
            .catch(() => {
                if (active) setError('Could not load saved datasets. Check your workspace connection.')
            })
        return () => {
            active = false
        }
    }, [client])
    function reset() {
        setError('')
        setSource(null)
        setBook(null)
        setData(null)
        setPreview(null)
        setOmit([])
    }
    async function run(message, fn) {
        if (busy) return
        setBusy(message)
        setError('')
        try {
            await fn()
        } catch (e) {
            setError(e.response?.data?.message || e.message || 'Please try again.')
        } finally {
            setBusy('')
        }
    }
    function choose(table) {
        setData(table)
        setConfig(defaultsFor(table.columns.filter((c) => c.type !== 'skip')))
        setOmit([])
        setPreview(null)
        setError('')
    }
    function select(workbook, name) {
        setSheet(name)
        setData(null)
        choose(workbook.select(name))
    }
    const load = (file) =>
        file &&
        run('Reading this file in your browser', async () => {
            const workbook = await readDataset(file)
            setBook(workbook)
            setTitle(
                file.name
                    .replace(/\.[^.]+$/, '')
                    .replace(/[_-]+/g, ' ')
                    .trim()
                    .slice(0, 120)
            )
            select(workbook, workbook.sheets[0])
        })
    const active = data?.columns.filter((c) => c.type !== 'skip') || []
    const columns = active.map(({ name, type }) => ({ name, type }))
    const categories = active.filter((c) => c.type === 'text')
    const dates = active.filter((c) => c.type === 'date')
    const measures = active.filter((c) => c.type === 'numeric')
    const selected = () => ({ columns, rows: data.rows.map((row) => row.filter((_, i) => data.columns[i].type !== 'skip')) })
    const cards = data ? fileCards(config, source || { key: 'preview', hash: '' }) : []
    const disabled = !!busy || !columns.length || !title.trim()
    const deliver = () =>
        run('Saving your personal dashboard', async () => {
            let item = source
            if (!item) {
                const { data } = await client.post('/dashflows/uploads', { ...selected(), title })
                item = data
                setSource(item)
                setBook(null)
            }
            await onSave({
                title,
                theme,
                harness: item.key,
                visibility: 'personal',
                intervalSeconds: 0,
                cards: fileCards(config, item).filter((c) => !omit.includes(c.id))
            })
        })
    const fields = (label, name, list) => (
        <label>
            {label}
            <select disabled={!!busy} value={config[name] || ''} onChange={(e) => setConfig({ ...config, [name]: e.target.value })}>
                <option value=''>None</option>
                {list.map((c) => (
                    <option key={c.name} value={c.name}>
                        {display(c)}
                    </option>
                ))}
            </select>
        </label>
    )
    return (
        <Dialog open maxWidth='md' fullWidth onClose={busy ? undefined : onClose} PaperProps={{ className: 'df-file' }}>
            <DialogTitle>
                <small>GRASP &nbsp; / &nbsp; PRIVATE DATA</small>
                <div>
                    {preview ? 'Choose your cards' : data ? 'Shape your dashboard' : 'Start with your data'}
                    <button type='button' aria-label='Close import' disabled={!!busy} onClick={onClose}>
                        <IconX size={18} />
                    </button>
                </div>
            </DialogTitle>
            <DialogContent ref={scroller}>
                {!book && !data && (
                    <>
                        <input
                            ref={input}
                            hidden
                            type='file'
                            aria-label='Data file'
                            accept='.csv,.tsv,.xlsx,.json'
                            onChange={(e) => {
                                load(e.target.files[0])
                                e.target.value = ''
                            }}
                        />
                        <button
                            type='button'
                            disabled={!!busy}
                            className='df-drop-file'
                            data-over={hover}
                            onClick={() => input.current.click()}
                            onDragOver={(e) => {
                                e.preventDefault()
                                setHover(true)
                            }}
                            onDragLeave={() => setHover(false)}
                            onDrop={(e) => {
                                e.preventDefault()
                                setHover(false)
                                load(e.dataTransfer.files[0])
                            }}
                        >
                            <IconUpload size={32} />
                            <strong>Drop a file or browse</strong>
                            <span>CSV · TSV · Excel (.xlsx) · JSON records</span>
                            <small>Up to 5 MB · 5,000 rows · 40 columns</small>
                        </button>
                        <p>
                            Start with one row of headings. Pick a sheet, review the columns and choose a chart. No harness or model
                            required.
                        </p>
                        <Button
                            disabled={!!busy}
                            startIcon={<IconTable size={18} />}
                            onClick={() => load(new File([example], 'Quarterly sales.csv', { type: 'text/csv' }))}
                        >
                            Try sample sales data
                        </Button>
                        {files.length > 0 && (
                            <>
                                <h3>Your saved datasets</h3>
                                {files.map((f) => (
                                    <div key={f.id} className='df-file-row'>
                                        <button
                                            type='button'
                                            disabled={!!busy}
                                            onClick={() =>
                                                run('Opening your dataset', async () => {
                                                    const {
                                                        data: { item, rows }
                                                    } = await client.get('/dashflows/uploads/' + f.id)
                                                    setSource(item)
                                                    setTitle(f.title)
                                                    choose({
                                                        columns: item.columns,
                                                        rows: rows.map((row) => item.columns.map((c) => row[c.name]))
                                                    })
                                                })
                                            }
                                        >
                                            <IconTable size={18} />
                                            {f.title}
                                            <small>
                                                {f.rowCount} rows · {f.importedAt.slice(0, 10)}
                                            </small>
                                        </button>
                                        <button
                                            type='button'
                                            disabled={!!busy}
                                            onClick={() =>
                                                window.confirm('Delete this private dataset?') &&
                                                run('Deleting the dataset', async () => {
                                                    await client.delete('/dashflows/uploads/' + f.id)
                                                    setFiles(files.filter((x) => x.id !== f.id))
                                                })
                                            }
                                        >
                                            Delete
                                        </button>
                                    </div>
                                ))}
                            </>
                        )}
                    </>
                )}
                {book && !preview && book.sheets.length > 1 && !source && (
                    <label>
                        Worksheet
                        <select disabled={!!busy} value={sheet} onChange={(e) => run('Reading sheet', () => select(book, e.target.value))}>
                            {book.sheets.map((s) => (
                                <option key={s}>{s}</option>
                            ))}
                        </select>
                    </label>
                )}
                {data && !preview && (
                    <>
                        <div className='df-file-fields'>
                            <label>
                                Dashboard name
                                <input maxLength={120} value={title} disabled={!!busy} onChange={(e) => setTitle(e.target.value)} />
                            </label>
                            <label>
                                Theme
                                <select value={theme} disabled={!!busy} onChange={(e) => setTheme(e.target.value)}>
                                    {Object.entries(themes).map(([k, t]) => (
                                        <option key={k} value={k}>
                                            {t}
                                        </option>
                                    ))}
                                </select>
                            </label>
                        </div>
                        <h3>
                            {data.rows.length.toLocaleString()} rows · {active.length} columns selected
                        </h3>
                        <div className='df-file-table'>
                            <table>
                                <thead>
                                    <tr>
                                        {data.columns.map((c, i) => (
                                            <th key={c.name}>
                                                {display(c)}
                                                <select
                                                    aria-label={'Type for ' + display(c)}
                                                    value={c.type}
                                                    disabled={!!busy || !!source}
                                                    onChange={(e) =>
                                                        choose({
                                                            ...data,
                                                            columns: data.columns.map((col, j) =>
                                                                i === j ? { ...col, type: e.target.value } : col
                                                            )
                                                        })
                                                    }
                                                >
                                                    <option value='numeric'>Number</option>
                                                    <option value='text'>Category</option>
                                                    <option value='date'>Date</option>
                                                    <option value='skip'>Exclude</option>
                                                </select>
                                            </th>
                                        ))}
                                    </tr>
                                </thead>
                                <tbody>
                                    {data.rows.slice(0, 4).map((row, i) => (
                                        <tr key={i}>
                                            {row.map((v, j) => (
                                                <td key={j} data-excluded={data.columns[j].type === 'skip'}>
                                                    {v ?? '—'}
                                                </td>
                                            ))}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        <FileDesignAI
                            client={client}
                            harnesses={harnesses}
                            columns={columns}
                            run={run}
                            busy={!!busy}
                            onApply={(plan) => {
                                setTitle(plan.title)
                                setConfig({ ...plan, date: plan.date || '', group: plan.group || '' })
                            }}
                        />
                        <h3>Suggested layout</h3>
                        <div className='df-file-fields'>
                            <label>
                                Measure
                                <select
                                    disabled={!!busy}
                                    value={config.measure}
                                    onChange={(e) =>
                                        setConfig({
                                            ...config,
                                            measure: e.target.value,
                                            operation: e.target.value === '*' ? 'COUNT' : 'SUM'
                                        })
                                    }
                                >
                                    <option value='*'>Record count</option>
                                    {measures.map((c) => (
                                        <option key={c.name} value={c.name}>
                                            {display(c)}
                                        </option>
                                    ))}
                                </select>
                            </label>
                            {config.measure !== '*' && (
                                <label>
                                    Calculation
                                    <select
                                        value={config.operation}
                                        disabled={!!busy}
                                        onChange={(e) => setConfig({ ...config, operation: e.target.value })}
                                    >
                                        {Object.entries(options)
                                            .filter(([v]) => v !== 'COUNT')
                                            .map(([k, t]) => (
                                                <option key={k} value={k}>
                                                    {t}
                                                </option>
                                            ))}
                                    </select>
                                </label>
                            )}
                            {fields('Break down by', 'group', categories)}
                            {config.group && (
                                <label>
                                    Compare with
                                    <select
                                        value={config.chart}
                                        disabled={!!busy}
                                        onChange={(e) => setConfig({ ...config, chart: e.target.value })}
                                    >
                                        <option value='bar'>Bar chart</option>
                                        <option value='donut'>Donut chart</option>
                                    </select>
                                </label>
                            )}
                            {fields('Trend by', 'date', dates)}
                        </div>
                        <p>
                            {source
                                ? 'Using your saved private dataset.'
                                : 'Preview sends the selected columns to the server for calculation. Only saving creates a private dataset.'}{' '}
                            Up to 500 KB of selected data.
                        </p>
                    </>
                )}
                {preview && (
                    <>
                        <h3>
                            {title} · {cards.length - omit.length} cards
                        </h3>
                        <div className='df-file-gallery'>
                            {cards.map((card, i) => (
                                <article key={card.id}>
                                    <label>
                                        <input
                                            type='checkbox'
                                            checked={!omit.includes(card.id)}
                                            disabled={!!busy}
                                            onChange={(e) =>
                                                setOmit(e.target.checked ? omit.filter((id) => id !== card.id) : [...omit, card.id])
                                            }
                                        />
                                        {card.title}
                                    </label>
                                    <small>{card.scope}</small>
                                    <CardSample card={card} preview={preview[i]} />
                                </article>
                            ))}
                        </div>
                        <p>
                            Only you can open this dataset in this workspace. The source is a fixed copy. Changes on your computer will not
                            update it.
                        </p>
                    </>
                )}
            </DialogContent>
            {error && <Alert severity='error'>{error}</Alert>}
            <DialogActions>
                {busy ? (
                    <AiProposalProgress label={busy} />
                ) : (
                    <>
                        <Button onClick={preview ? () => setPreview(null) : book || data ? reset : onClose}>
                            {preview ? 'Adjust fields' : book || data ? 'Choose another' : 'Cancel'}
                        </Button>
                        {data && (
                            <Button
                                variant='contained'
                                endIcon={preview ? <IconCheck size={17} /> : <IconArrowRight size={17} />}
                                disabled={disabled || (!!preview && omit.length === cards.length)}
                                onClick={
                                    preview
                                        ? deliver
                                        : () =>
                                              run('Calculating your charts', async () => {
                                                  const { data } = await client.post('/dashflows/uploads/preview', { ...selected(), cards })
                                                  setOmit([])
                                                  setPreview(data)
                                                  scroller.current.scrollTop = 0
                                              })
                                }
                            >
                                {preview ? 'Save personal dashboard' : 'Preview charts'}
                            </Button>
                        )}
                    </>
                )}
            </DialogActions>
        </Dialog>
    )
}
FileDashboard.propTypes = { client: PropTypes.any, harnesses: PropTypes.array, onClose: PropTypes.func, onSave: PropTypes.func }
