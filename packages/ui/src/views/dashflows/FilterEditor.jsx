import { useEffect, useState } from 'react'
import PropTypes from 'prop-types'
import isEqual from 'lodash/isEqual'
import FilterBar, { FilterControl } from './FilterBar'
import useFilteredView from './useFilteredView'
import { cardView, resolveCardSnapshot, selectionProblem, slotValues } from './filterSelections'
import { explain } from './useStudioDraft'

const none = []
export default function FilterEditor({ client, record, definition, dirty, saving, onChange, onSaved, onClose, Card }) {
    const [filters, setFilters] = useState(() =>
        (definition.filters || []).map((f) => ({
            ...f,
            targets: f.targets.map((t) => ({ ...t })),
            ...(f.options ? { options: [...f.options] } : {})
        }))
    )
    const [items, setItems] = useState([])
    const [error, fail] = useState('')
    const [problems, setProblems] = useState([])
    const [busy, setBusy] = useState(false)
    const [descriptors, describe] = useState(none)
    const [testing, test] = useState(false)
    const changed = !isEqual(filters, definition.filters || [])
    const blocked = dirty || saving || busy || changed || !record
    const controller = useFilteredView({
        client,
        id: record?.id,
        revision: record?.revision,
        snapshot: record?.snapshot?.id,
        descriptors,
        draft: true,
        enabled: !blocked && testing
    })
    useEffect(() => {
        const abort = new AbortController()
        client
            .get('/dashflows/sources/' + encodeURIComponent(definition.harness), { signal: abort.signal })
            .then(({ data }) => {
                if (!abort.signal.aborted) setItems(data.sources || [])
            })
            .catch((e) => {
                if (!abort.signal.aborted) fail(explain(e))
            })
        return () => abort.abort()
    }, [client, definition.harness])
    useEffect(() => {
        describe(none)
        test(false)
    }, [record?.revision, record?.snapshot?.id])
    const patch = (id, changes) => {
        setFilters((list) => list.map((f) => (f.id === id ? { ...f, ...changes } : f)))
        describe(none)
        test(false)
        fail('')
        setProblems([])
    }
    const available = (cardId) => items.find((i) => i.key === definition.cards.find((c) => c.id === cardId)?.source)?.params || []
    async function saveDefinitions() {
        if (dirty || saving || busy) return
        const next = { ...definition, filters }
        if (!record) {
            onChange(next)
            onClose()
            return
        }
        setBusy(true)
        fail('')
        setProblems([])
        try {
            const { data } = await client.put('/dashflows/' + encodeURIComponent(record.id), {
                revision: record.revision,
                definition: next
            })
            onSaved(data)
            setFilters(data.definition.filters || [])
        } catch (e) {
            fail(explain(e))
            setProblems(e.response?.data?.problems || [])
        } finally {
            setBusy(false)
        }
    }
    async function preview() {
        setBusy(true)
        fail('')
        try {
            const { data } = await client.post('/dashflows/' + encodeURIComponent(record.id) + '/draft-view', {
                revision: record.revision,
                snapshot: record.snapshot.id,
                describe: true
            })
            describe(data.filterDescriptors)
            test(true)
        } catch (e) {
            fail(explain(e))
            setProblems(e.response?.data?.problems || [])
        } finally {
            setBusy(false)
        }
    }
    function displayedValue(d) {
        const slots = slotValues(d, descriptors, controller.state)
        return d.kind === 'date-range' ? { start: slots.start.value, end: slots.end.value } : slots.value.value
    }
    async function saveDefault(d) {
        if (blocked) return
        const value = displayedValue(d)
        if (selectionProblem(d, value)) return
        setBusy(true)
        fail('')
        setProblems([])
        try {
            const body =
                d.scope === 'dashboard'
                    ? { selections: { [d.id]: value } }
                    : { cardOverrides: { [d.affectedCardIds[0]]: { [d.paramName]: value } } }
            const { data } = await client.post('/dashflows/' + encodeURIComponent(record.id) + '/filters/save-defaults', {
                revision: record.revision,
                ...body
            })
            onSaved(data)
            describe(none)
            test(false)
            fail('Defaults saved. Refresh and republish for readers to use them.')
        } catch (e) {
            fail(explain(e))
            setProblems(e.response?.data?.problems || [])
            if (e.response?.status === 409) {
                try {
                    const { data } = await client.get('/dashflows/' + encodeURIComponent(record.id))
                    onSaved(data)
                } catch {
                    /* Keep the server conflict visible. */
                }
            }
        } finally {
            setBusy(false)
        }
    }
    return (
        <section
            className='vs-panel df-filter-editor'
            aria-label='Edit dashboard filters'
            onKeyDownCapture={(e) => {
                if (e.key === 'Escape') {
                    e.stopPropagation()
                    e.preventDefault()
                    onClose()
                }
            }}
        >
            <header>
                <h2>Dashboard filters</h2>
                <button onClick={onClose} aria-label='Close filters'>
                    ×
                </button>
            </header>
            <p>Define up to 12 filters from tested source parameters. Both displayed range days are included.</p>
            <fieldset disabled={busy || saving}>
                {filters.map((f) => (
                    <fieldset key={f.id}>
                        <legend>{f.label || 'New filter'}</legend>
                        <label>
                            Label
                            <input maxLength={80} value={f.label} onChange={(e) => patch(f.id, { label: e.target.value })} />
                        </label>
                        <label>
                            Scope
                            <select
                                value={f.scope}
                                onChange={(e) =>
                                    patch(f.id, {
                                        scope: e.target.value,
                                        targets: e.target.value === 'card' ? f.targets.slice(0, 1) : f.targets
                                    })
                                }
                            >
                                <option value='dashboard'>Dashboard</option>
                                <option value='card'>Card</option>
                            </select>
                        </label>
                        <label>
                            Control
                            <select
                                value={f.control}
                                onChange={(e) =>
                                    patch(f.id, {
                                        control: e.target.value,
                                        targets: f.targets.map(({ cardId, param }) => ({
                                            cardId,
                                            param,
                                            ...(e.target.value === 'date-range' ? { endParam: '' } : {})
                                        })),
                                        options: undefined,
                                        timeZone: undefined,
                                        dependsOn: undefined
                                    })
                                }
                            >
                                <option value='value'>Typed value</option>
                                <option value='date-range'>Date range</option>
                            </select>
                        </label>
                        {f.targets.map((t, index) => {
                            const specs = available(t.cardId)
                            const end = specs.find((p) => p.name === t.endParam)
                            const targetPatch = (value) =>
                                patch(f.id, { targets: f.targets.map((old, i) => (i === index ? { ...old, ...value } : old)) })
                            return (
                                <fieldset key={index}>
                                    <legend>Target {index + 1}</legend>
                                    <label>
                                        Card
                                        <select
                                            value={t.cardId}
                                            onChange={(e) =>
                                                targetPatch({
                                                    cardId: e.target.value,
                                                    param: '',
                                                    ...(f.control === 'date-range' ? { endParam: '' } : {})
                                                })
                                            }
                                        >
                                            <option value=''>Choose a card</option>
                                            {definition.cards.map((c) => (
                                                <option key={c.id} value={c.id}>
                                                    {c.title}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                    <label>
                                        {f.control === 'date-range' ? 'Start parameter' : 'Parameter'}
                                        <select value={t.param} onChange={(e) => targetPatch({ param: e.target.value })}>
                                            <option value=''>Choose a parameter</option>
                                            {specs.map((p) => (
                                                <option key={p.name} value={p.name}>
                                                    {p.name} ({p.type})
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                    {f.control === 'date-range' && (
                                        <>
                                            <label>
                                                End parameter
                                                <select value={t.endParam} onChange={(e) => targetPatch({ endParam: e.target.value })}>
                                                    <option value=''>Choose a parameter</option>
                                                    {specs.map((p) => (
                                                        <option key={p.name} value={p.name}>
                                                            {p.name} ({p.type})
                                                        </option>
                                                    ))}
                                                </select>
                                            </label>
                                            {end?.comparison?.bound === 'upper-exclusive' && (
                                                <p>Ends before :{t.endParam} — the day after your end date is sent</p>
                                            )}
                                            {end?.comparison?.bound === 'upper-inclusive' &&
                                                end.type === 'date' &&
                                                end.comparison.dayOperand && <p>Includes :{t.endParam} — your end date is sent as it is</p>}
                                        </>
                                    )}
                                    <button onClick={() => patch(f.id, { targets: f.targets.filter((_, i) => i !== index) })}>
                                        Remove target
                                    </button>
                                </fieldset>
                            )
                        })}
                        <button
                            disabled={(f.scope === 'card' && f.targets.length > 0) || f.targets.length >= 72}
                            onClick={() =>
                                patch(f.id, {
                                    targets: [
                                        ...f.targets,
                                        { cardId: '', param: '', ...(f.control === 'date-range' ? { endParam: '' } : {}) }
                                    ]
                                })
                            }
                        >
                            Add target
                        </button>
                        {f.control === 'date-range' ? (
                            <label>
                                Time zone (timestamp ranges)
                                <input
                                    value={f.timeZone || ''}
                                    placeholder='UTC'
                                    onChange={(e) => patch(f.id, { timeZone: e.target.value || undefined })}
                                />
                            </label>
                        ) : (
                            <>
                                <label>
                                    Parent filter
                                    <select
                                        value={f.dependsOn || ''}
                                        onChange={(e) => patch(f.id, { dependsOn: e.target.value || undefined })}
                                    >
                                        <option value=''>None</option>
                                        {filters
                                            .filter((p) => p.id !== f.id && p.control === 'value')
                                            .map((p) => (
                                                <option key={p.id} value={p.id}>
                                                    {p.label}
                                                </option>
                                            ))}
                                    </select>
                                </label>
                                {!!available(f.targets[0]?.cardId).find((p) => p.name === f.targets[0]?.param)?.allowedValues?.length && (
                                    <>
                                        <label>
                                            <input
                                                type='checkbox'
                                                checked={f.options !== undefined}
                                                onChange={(e) =>
                                                    patch(f.id, {
                                                        options: e.target.checked
                                                            ? [
                                                                  ...available(f.targets[0]?.cardId).find(
                                                                      (p) => p.name === f.targets[0]?.param
                                                                  ).allowedValues
                                                              ]
                                                            : undefined
                                                    })
                                                }
                                            />
                                            Limit declared choices
                                        </label>
                                        {f.options !== undefined &&
                                            available(f.targets[0]?.cardId)
                                                .find((p) => p.name === f.targets[0]?.param)
                                                .allowedValues.map((value, i) => (
                                                    <label key={i}>
                                                        <input
                                                            type='checkbox'
                                                            checked={f.options.includes(value)}
                                                            onChange={(e) =>
                                                                patch(f.id, {
                                                                    options: e.target.checked
                                                                        ? [...f.options, value]
                                                                        : f.options.filter((v) => v !== value)
                                                                })
                                                            }
                                                        />
                                                        {String(value)}
                                                    </label>
                                                ))}
                                    </>
                                )}
                                <p>Choices come from declared source values. Dependent choices require a reviewed server relation.</p>
                            </>
                        )}
                        {problems
                            .filter((p) => p.filterId === f.id || p.filterIds?.includes(f.id))
                            .map((p, i) => (
                                <p role='alert' key={i}>
                                    {p.message}
                                </p>
                            ))}
                        <button onClick={() => setFilters((list) => list.filter((p) => p.id !== f.id && p.dependsOn !== f.id))}>
                            Remove filter
                        </button>
                    </fieldset>
                ))}
                <button
                    disabled={filters.length >= 12}
                    onClick={() =>
                        setFilters((list) => [
                            ...list,
                            { id: crypto.randomUUID(), label: 'New filter', scope: 'dashboard', control: 'value', targets: [] }
                        ])
                    }
                >
                    Add filter
                </button>
            </fieldset>
            <button
                onClick={() => void saveDefinitions()}
                disabled={
                    busy ||
                    saving ||
                    dirty ||
                    filters.some(
                        (f) =>
                            !f.label.trim() ||
                            !f.targets.length ||
                            f.targets.some((t) => !t.cardId || !t.param || (f.control === 'date-range' && !t.endParam))
                    )
                }
            >
                Apply filter definitions
            </button>
            <button onClick={onClose}>Cancel</button>
            <button onClick={preview} disabled={blocked || !record?.snapshot || !filters.length}>
                Test filters
            </button>
            {blocked && <p>Save your changes first</p>}
            {error && <p role='alert'>{error}</p>}
            {testing && (
                <>
                    <FilterBar controller={controller} cards={definition.cards} onReload={() => void preview()} />
                    {descriptors.map((d) => (
                        <div key={d.id}>
                            {d.scope === 'card' && <FilterControl descriptor={d} controller={controller} cards={definition.cards} />}
                            <button
                                disabled={blocked || !controller.valid || !!selectionProblem(d, displayedValue(d))}
                                onClick={() => void saveDefault(d)}
                            >
                                Save as default · {d.label}
                            </button>
                        </div>
                    ))}
                    {Card &&
                        definition.cards.map((card) => {
                            const snapshot = resolveCardSnapshot(
                                card,
                                record.snapshot?.cards.find((s) => s.cardId === card.id),
                                controller.state
                            )
                            return (
                                <Card
                                    key={card.id}
                                    data={{
                                        card,
                                        snapshot,
                                        view: cardView(card, controller.state),
                                        inspect: () => {},
                                        retryFilters: controller.retry
                                    }}
                                />
                            )
                        })}
                </>
            )}
        </section>
    )
}
FilterEditor.propTypes = {
    client: PropTypes.oneOfType([PropTypes.func, PropTypes.object]).isRequired,
    record: PropTypes.object,
    definition: PropTypes.object.isRequired,
    dirty: PropTypes.bool,
    saving: PropTypes.bool,
    onChange: PropTypes.func.isRequired,
    onSaved: PropTypes.func.isRequired,
    onClose: PropTypes.func.isRequired,
    Card: PropTypes.elementType
}
