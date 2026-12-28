import PropTypes from 'prop-types'
import ParamControls from './ParamControls'
import {
    dependentChoices,
    dependentParentValues,
    descriptorParamSpec,
    displaySelection,
    hasOverride,
    rangeBoundaryParamSpec,
    selectedValue,
    requiresApply,
    selectionProblem,
    slotValues,
    labelText
} from './filterSelections'

function handleEscape(e, controller) {
    if (e.key !== 'Escape') return
    e.stopPropagation()
    if (controller.hasUnapplied && e.target.matches('input, select, textarea')) {
        e.preventDefault()
        controller.discard()
    }
}

export function FilterControl({ descriptor: d, controller, cards = [] }) {
    const { state, change } = controller
    const descriptors = state.descriptors
    const slots = slotValues(d, descriptors, state)
    const choices = dependentChoices(d, descriptors, state)
    const value = selectedValue(d, state)
    const problem = selectionProblem(d, value, choices)
    const override = hasOverride(d, state)
    const shown = d.kind === 'date-range' ? { start: slots.start.value, end: slots.end.value } : slots.value.value
    const unknown = Object.values(slots).some((s) => s.followed && s.value === undefined)
    const follows = [
        ...new Set(
            Object.values(d.overrides || {})
                .map((id) => descriptors.find((p) => p.id === id)?.label)
                .filter(Boolean)
        )
    ]
    const specs =
        d.kind === 'date-range'
            ? ['start', 'end'].map((b) => ({
                  ...rangeBoundaryParamSpec(d, b),
                  default: undefined,
                  label: b === 'start' ? 'From' : 'Through',
                  help: d.help
              }))
            : [{ ...descriptorParamSpec(d), control: d.control, default: undefined, label: d.label, help: d.help, allowedValues: choices }]
    const params =
        d.kind === 'date-range' ? { start: slots.start.value ?? '', end: slots.end.value ?? '' } : { [d.id]: slots.value.value ?? '' }
    const manual = requiresApply(d, descriptors)
    const issues = state.problems.filter((p) => p.filterIds?.includes(d.id))
    return (
        <fieldset
            className='df-interactive-control nodrag nowheel'
            disabled={controller.disabled}
            onKeyDownCapture={(e) => handleEscape(e, controller)}
        >
            <legend>
                {d.label}
                {d.timezone ? ' · ' + d.timezone : ''}
            </legend>
            <span className='df-tag'>
                {d.label}: {unknown ? 'Following dashboard filters' : displaySelection(shown)}
            </span>
            <small>Affects {d.affectedCardIds.map((id) => cards.find((c) => c.id === id)?.title || id).join(', ')}</small>
            {override && follows.length > 0 && <p>Overrides {follows.join(' and ')}</p>}
            {!override &&
                Object.entries(slots).map(
                    ([slot, s]) =>
                        s.followed && (
                            <p key={slot}>
                                {d.kind === 'date-range' ? (slot === 'start' ? 'From: following ' : 'Through: following ') : 'Following '}
                                {s.followed.label}
                            </p>
                        )
                )}
            <ParamControls
                specs={specs}
                params={params}
                onChange={(next) =>
                    change(d, d.kind === 'date-range' ? { start: next.start ?? null, end: next.end ?? null } : next[d.id] ?? null)
                }
            />
            {d.dependsOn && choices?.length === 0 && (
                <p role='status'>No options for {dependentParentValues(d, descriptors, state).map(displaySelection).join(' and ')}</p>
            )}
            {state.cleared[d.id] && <p role='alert'>{state.cleared[d.id]}</p>}
            {problem && (manual || override || Object.hasOwn(state.selections, d.id)) && <p role='alert'>{problem}</p>}
            {issues.map((p, i) => (
                <p role='alert' key={i}>
                    {p.message}
                </p>
            ))}
            {d.scope === 'card' && !override && (
                <button type='button' disabled={unknown || !!selectionProblem(d, shown, choices)} onClick={() => change(d, shown)}>
                    Override with this value
                </button>
            )}
            {override && (
                <button type='button' onClick={() => change(d, undefined, true)}>
                    Use dashboard value
                </button>
            )}
            {manual && (
                <button type='button' disabled={!controller.valid || !!problem} onClick={controller.apply}>
                    Apply
                </button>
            )}
        </fieldset>
    )
}
FilterControl.propTypes = { descriptor: PropTypes.object.isRequired, controller: PropTypes.object.isRequired, cards: PropTypes.array }
export default function FilterBar({ controller, cards = [], cardId, onReload }) {
    const descriptors = controller.state.descriptors
    if (!descriptors?.length) return null
    const visible = descriptors.filter((d) => (cardId ? d.scope === 'card' && d.affectedCardIds[0] === cardId : d.scope === 'dashboard'))
    if (cardId && !visible.length) return null
    return (
        <section
            className={'df-interactive-filters nodrag nowheel' + (cardId ? '' : ' df-filter-bar')}
            aria-label={cardId ? 'Card filters' : 'Filters · updates data'}
            onKeyDownCapture={(e) => handleEscape(e, controller)}
        >
            {!cardId && (
                <>
                    <h2>Filters · updates data</h2>
                    <p>Selections are temporary for this visit.</p>
                </>
            )}
            <div className='df-interactive-controls'>
                {visible.map((d) => (
                    <FilterControl key={d.id} descriptor={d} controller={controller} cards={cards} />
                ))}
            </div>
            {!cardId && (
                <>
                    {controller.hasUnapplied && (
                        <button type='button' onClick={controller.discard}>
                            Cancel
                        </button>
                    )}
                    <button type='button' onClick={controller.reset} disabled={controller.disabled}>
                        Reset filters
                    </button>
                    <button type='button' onClick={controller.refresh} disabled={controller.disabled || !controller.valid}>
                        Refresh data
                    </button>
                    {controller.state.error && !controller.state.terminal && (
                        <p role='alert'>
                            {controller.state.error}{' '}
                            <button onClick={controller.retry} disabled={!controller.valid}>
                                Try again
                            </button>
                        </p>
                    )}
                    {controller.state.terminal && (
                        <p role='alert'>
                            {controller.state.terminal} <button onClick={onReload}>Reload</button>
                        </p>
                    )}
                </>
            )}
        </section>
    )
}
FilterBar.propTypes = {
    controller: PropTypes.object.isRequired,
    cards: PropTypes.array,
    cardId: PropTypes.string,
    onReload: PropTypes.func
}
export function FilterResultStatus({ view, retry }) {
    const old = labelText(view.labels),
        pending = labelText(view.pendingLabels)
    if (view.state === 'default') return null
    return (
        <div role='status' className='df-filter-result-status' data-state={view.state}>
            {view.state === 'loading' ? (
                <>
                    <p>Showing previous selection: {old}</p>
                    <p>Updating for {pending}</p>
                </>
            ) : view.state === 'failed' ? (
                <>
                    <p>Previous selection: {old}</p>
                    <p>Could not update for {pending}</p>
                    <button onClick={retry}>Try again</button>
                </>
            ) : view.state === 'unavailable' ? (
                <>
                    <p>This card cannot be filtered right now.</p>
                    <p>Published default</p>
                </>
            ) : (
                <>
                    <p>{old}</p>
                    {view.labels.map((entry, i) => (
                        <span key={i}>
                            {entry.label}: {entry.display} · {entry.origin}{' '}
                        </span>
                    ))}
                    <p>
                        {view.state === 'cached' ? 'Cached · queried ' : 'Queried '}
                        {view.queriedAt ? new Date(view.queriedAt).toLocaleString() : 'Unavailable'}
                    </p>
                    {view.sourceDataAt && <p>Source data through {view.sourceDataAt}</p>}
                </>
            )}
        </div>
    )
}
FilterResultStatus.propTypes = { view: PropTypes.object.isRequired, retry: PropTypes.func }
