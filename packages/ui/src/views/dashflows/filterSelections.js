import { paramProblem } from './paramControls'

const owns = (value, key) => Object.prototype.hasOwnProperty.call(value || {}, key)
export const EXPORT_SNAPSHOT_HELP = 'Export reflects the published snapshot. Reset filters to export.'
export function descriptorParamSpec(d) {
    return {
        name: d.id,
        type: d.type,
        required: d.required,
        min: d.min,
        max: d.max,
        allowedValues: d.allowedValues,
        default: d.defaultValue
    }
}
export function rangeBoundaryParamSpec(d, boundary) {
    const c = d.range[boundary]
    return {
        name: boundary,
        type: 'date',
        required: c.required,
        min: c.min,
        max: c.max,
        allowedValues: c.allowedValues,
        default: d.defaultValue[boundary] ?? undefined
    }
}
export const hasOverride = (d, state) => d.scope === 'card' && owns(state.cardOverrides?.[d.affectedCardIds[0]], d.paramName)
export function selectedValue(d, state) {
    return d.scope === 'card'
        ? hasOverride(d, state)
            ? state.cardOverrides[d.affectedCardIds[0]][d.paramName]
            : d.defaultValue
        : owns(state.selections, d.id)
        ? state.selections[d.id]
        : d.defaultValue
}
export const displaySelection = (value) =>
    value == null || value === ''
        ? 'Not set'
        : typeof value === 'boolean'
        ? value
            ? 'Yes'
            : 'No'
        : typeof value === 'object'
        ? `${value.start || 'Not set'} through ${value.end || 'Not set'}`
        : String(value)
export const labelText = (labels = []) => (labels.length ? labels.map((e) => `${e.label}: ${e.display}`).join(' · ') : 'Published default')
export function slotValues(d, descriptors, state) {
    const value = selectedValue(d, state)
    return Object.fromEntries(
        (d.kind === 'date-range' ? ['start', 'end'] : ['value']).map((slot) => {
            const followed = !hasOverride(d, state) && descriptors.find((p) => p.id === d.overrides?.[slot])
            let shown = d.kind === 'date-range' ? value?.[slot] : value
            if (followed) {
                const parentValue = selectedValue(followed, state)
                if (d.kind === 'value' && followed.kind === 'value') shown = parentValue
                else if (
                    d.kind === 'date-range' &&
                    followed.kind === 'date-range' &&
                    d.overrides.start === d.overrides.end &&
                    d.timezone === followed.timezone
                )
                    shown = parentValue?.[slot]
                else shown = undefined
            }
            return [slot, { value: shown, origin: hasOverride(d, state) ? 'card' : followed ? 'dashboard' : 'default', followed }]
        })
    )
}
function effectiveParent(parent, cardId, descriptors, state) {
    const local =
        parent.scope === 'card'
            ? parent
            : descriptors.find((d) => d.scope === 'card' && d.affectedCardIds[0] === cardId && d.overrides?.value === parent.id)
    return local && hasOverride(local, state) ? selectedValue(local, state) : selectedValue(parent, state)
}
export function dependentParentValues(d, descriptors, state) {
    const parent = descriptors.find((p) => p.id === d.dependsOn)
    return parent ? [...new Set(d.affectedCardIds.map((id) => effectiveParent(parent, id, descriptors, state)))] : []
}
export function dependentChoices(d, descriptors, state) {
    if (!d.dependsOn) return d.allowedValues
    const parent = descriptors.find((p) => p.id === d.dependsOn)
    if (!parent) return []
    return (d.allowedValues || []).filter((choice) =>
        d.affectedCardIds.every((id) => {
            const value = effectiveParent(parent, id, descriptors, state)
            return value == null || (d.choicesByParent?.[String(value)] || []).includes(choice)
        })
    )
}
export function requiresApply(d, descriptors) {
    return (
        d.kind === 'date-range' ||
        !!d.dependsOn ||
        descriptors.some(
            (child) => child.dependsOn === d.id || (d.scope === 'card' && child.dependsOn && child.dependsOn === d.overrides?.value)
        )
    )
}
export function selectionProblem(d, value, choices = d.allowedValues) {
    if (d.kind === 'date-range') {
        if (!value?.start || !value?.end) return 'Choose both From and Through.'
        for (const boundary of ['start', 'end']) {
            const problem = paramProblem(rangeBoundaryParamSpec(d, boundary), value[boundary])
            if (problem) return `${boundary === 'start' ? 'From' : 'Through'}: ${problem}`
        }
        return value.start > value.end ? 'From must not be after Through.' : ''
    }
    if (value == null || value === '') return 'Choose a value.'
    if (choices && !choices.includes(value)) return 'Choose a declared value.'
    return paramProblem({ ...descriptorParamSpec(d), allowedValues: choices }, value)
}
export function setFilterValue(descriptors, state, d, value, follow = false) {
    const next = {
        selections: { ...state.selections },
        cardOverrides: Object.fromEntries(Object.entries(state.cardOverrides || {}).map(([id, entries]) => [id, { ...entries }])),
        cleared: { ...state.cleared }
    }
    if (d.scope === 'card') {
        const id = d.affectedCardIds[0]
        if (follow) {
            delete next.cardOverrides[id]?.[d.paramName]
            if (!Object.keys(next.cardOverrides[id] || {}).length) delete next.cardOverrides[id]
        } else next.cardOverrides[id] = { ...next.cardOverrides[id], [d.paramName]: value ?? null }
    } else {
        const equal =
            d.kind === 'date-range'
                ? value?.start === d.defaultValue?.start && value?.end === d.defaultValue?.end
                : value === d.defaultValue
        if (equal) delete next.selections[d.id]
        else next.selections[d.id] = value ?? null
    }
    delete next.cleared[d.id]
    // Revisit descendants until a changed parent can no longer invalidate another child.
    for (let pass = 0; pass < descriptors.length; pass++)
        for (const child of descriptors.filter((c) => c.dependsOn)) {
            const choices = dependentChoices(child, descriptors, next)
            const current = selectedValue(child, next)
            if (current != null && !choices.includes(current)) {
                if (child.scope === 'card')
                    next.cardOverrides[child.affectedCardIds[0]] = {
                        ...next.cardOverrides[child.affectedCardIds[0]],
                        [child.paramName]: null
                    }
                else next.selections[child.id] = null
                next.cleared[child.id] =
                    'Cleared: not available for ' + dependentParentValues(child, descriptors, next).map(displaySelection).join(' and ')
            }
        }
    return next
}
export function activeCardIds(descriptors, state) {
    return [
        ...new Set(
            descriptors
                .filter((d) => (d.scope === 'card' ? hasOverride(d, state) : owns(state.selections, d.id)))
                .flatMap((d) => d.affectedCardIds)
        )
    ]
}
export function selectionLabels(cardId, descriptors, state) {
    return descriptors
        .filter((d) => d.affectedCardIds.includes(cardId))
        .map((d) => {
            const slots = slotValues(d, descriptors, state)
            const values = Object.values(slots)
            const value = d.kind === 'date-range' ? { start: slots.start.value, end: slots.end.value } : slots.value.value
            const unknown = values.some((v) => v.followed && v.value === undefined)
            return {
                filterId: d.id,
                label: d.label,
                display: unknown
                    ? values
                          .filter((v) => v.followed)
                          .map((v) => 'Following ' + v.followed.label)
                          .join(' · ')
                    : displaySelection(value),
                origin: hasOverride(d, state)
                    ? 'card'
                    : values.some((v) => v.followed) || owns(state.selections, d.id)
                    ? 'dashboard'
                    : 'default'
            }
        })
}
export function cardView(card, state) {
    if (!state) return { state: 'default', labels: [], pendingLabels: [] }
    const row = state.cards?.[card.id]
    const pending = state.pending?.includes(card.id)
    const failed = state.failed?.[card.id]
    const kind = pending ? 'loading' : failed ? 'failed' : row?.status === 'ok' ? (row.cached ? 'cached' : 'ok') : row?.status || 'default'
    return {
        state: kind,
        labels:
            kind === 'unavailable' || kind === 'default'
                ? []
                : (row?.result && row.effective) ||
                  selectionLabels(card.id, state.descriptors || [], { selections: {}, cardOverrides: {} }),
        pendingLabels: state.pendingLabels?.[card.id] || [],
        queriedAt: row?.queriedAt,
        sourceDataAt: row?.sourceDataAt
    }
}
export function resolveCardSnapshot(card, baseSnapshot, state) {
    const view = cardView(card, state)
    return ['default', 'unavailable'].includes(view.state) ? baseSnapshot : state.cards?.[card.id]?.result || baseSnapshot
}
export function pruneFilters(definition, previous) {
    if (!definition.filters) return definition
    const cards = new Map(definition.cards.map((c) => [c.id, c]))
    const changed = new Set(
        (previous?.cards || [])
            .filter(
                (c) =>
                    cards.has(c.id) &&
                    (cards.get(c.id).source !== c.source || (cards.get(c.id).lookup?.source || null) !== (c.lookup?.source || null))
            )
            .map((c) => c.id)
    )
    let filters = definition.filters
        .map((f) => ({ ...f, targets: f.targets.filter((t) => cards.has(t.cardId) && !changed.has(t.cardId)) }))
        .filter((f) => f.targets.length)
    for (;;) {
        const next = filters.filter((f) => !f.dependsOn || filters.some((p) => p.id === f.dependsOn))
        if (next.length === filters.length) break
        filters = next
    }
    return { ...definition, filters }
}
