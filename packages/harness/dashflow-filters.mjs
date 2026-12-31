import { collectParamProblems, compareParamValues } from './runtime/pinned-query.mjs'
import { paramControl } from './dashflow-card-contract.mjs'
import { parameterRelation } from './dashflow-source-contracts.mjs'
import { DashFlowError, PARAM_TYPE_WORDS } from './dashflows.mjs'

const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const safe = (v, max = 80) =>
    typeof v === 'string' && v.trim().length > 0 && v.length <= max && !['__proto__', 'constructor', 'prototype'].includes(v)
const invalid = (message, code, filterId) => {
    const error = new DashFlowError(message, 422)
    if (code) error.problems = [{ code, filterId, filterIds: [filterId], message }]
    throw error
}
const scalar = (v) => typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= 2000)

export function validateFilterShape(value, cards, harness) {
    const fail = (message) => {
        throw new DashFlowError(message)
    }
    if (value === undefined) return undefined
    if (harness.startsWith('upload:')) fail('Filters need a tested harness source.')
    if (!Array.isArray(value) || value.length > 12) fail('Use up to 12 filters.')
    const ids = new Set(),
        covered = new Set(),
        cardIds = new Set(cards.map((c) => c.id))
    for (const f of value) {
        if (
            !object(f) ||
            Object.keys(f).some((k) => !['id', 'label', 'scope', 'control', 'targets', 'options', 'timeZone', 'dependsOn'].includes(k)) ||
            !safe(f.id) ||
            typeof f.label !== 'string' ||
            !f.label.trim() ||
            f.label.length > 80 ||
            ids.has(f.id) ||
            !['dashboard', 'card'].includes(f.scope) ||
            !['value', 'date-range'].includes(f.control) ||
            !Array.isArray(f.targets) ||
            !f.targets.length ||
            f.targets.length > 72 ||
            (f.scope === 'card' && f.targets.length !== 1)
        )
            fail('Check the filter id, label, scope and targets.')
        ids.add(f.id)
        if (
            f.options !== undefined &&
            (f.control !== 'value' || !Array.isArray(f.options) || f.options.length > 100 || !f.options.every(scalar))
        )
            fail('Choose up to 100 scalar options for a value filter.')
        if (f.timeZone !== undefined) {
            if (typeof f.timeZone !== 'string' || f.control !== 'date-range') fail('Choose a valid filter time zone.')
            try {
                new Intl.DateTimeFormat('en', { timeZone: f.timeZone })
            } catch {
                fail('Choose a valid filter time zone.')
            }
        }
        if (f.dependsOn !== undefined && !safe(f.dependsOn)) fail('Choose an existing parent filter.')
        for (const t of f.targets) {
            if (
                !object(t) ||
                Object.keys(t).some((k) => !['cardId', 'param', 'endParam'].includes(k)) ||
                !cardIds.has(t.cardId) ||
                !safe(t.param, 160) ||
                (f.control === 'date-range' ? !safe(t.endParam, 160) || t.param === t.endParam : t.endParam !== undefined)
            )
                fail('Choose existing cards and distinct declared filter parameters.')
            for (const p of [t.param, t.endParam].filter(Boolean)) {
                const key = JSON.stringify([f.scope, t.cardId, p])
                if (covered.has(key)) fail('Only one filter per scope may cover a card parameter.')
                covered.add(key)
            }
        }
    }
    for (const f of value) {
        const seen = new Set([f.id])
        let parent = f.dependsOn
        while (parent !== undefined) {
            if (!ids.has(parent) || seen.has(parent)) fail('Filter dependencies need existing parents without a cycle.')
            seen.add(parent)
            parent = value.find((entry) => entry.id === parent).dependsOn
        }
    }
    return structuredClone(value)
}

export function descriptorValue(type, canonical) {
    return canonical == null ? null : type === 'bool' ? canonical === 'true' : canonical
}
const canonical = (spec, value) => {
    const checked = collectParamProblems([{ name: spec.name, type: spec.type }], { [spec.name]: value })
    if (checked.problems.length) invalid('A filter value cannot be represented by its source.')
    return checked.values.get(spec.name)
}
const effectiveDefault = (card, item, name) => collectParamProblems(item.params, card.params).values.get(name) ?? null
const typedDefault = (card, item, spec) => descriptorValue(spec.type, effectiveDefault(card, item, spec.name))
const targetSpecs = (f, definition, items) =>
    f.targets.map((target) => {
        const card = definition.cards.find((c) => c.id === target.cardId)
        const item = items.find((i) => i.key === card?.source)
        return {
            target,
            card,
            item,
            start: item?.params.find((p) => p.name === target.param),
            end: item?.params.find((p) => p.name === target.endParam)
        }
    })

const inclusiveMessage =
    'This source includes its end date with `<=` or `BETWEEN`, but the compared column is not proven to hold whole days, so rows after midnight on the last day would be left out. Compare with `column::date >= :start AND column::date < :end`, or `column::date BETWEEN :start AND :end`, and re-test it.'
const operandMessage =
    "This source compares the date range with a column whose type the SQL does not state, or with a different timestamp type, so the range could shift with the database time zone. Cast the column to the parameter's type (for example `column::timestamptz >= :start AND column::timestamptz < :end`) and re-test it."
const semanticsMessage =
    "This source's date comparison cannot be used for a date range. Compare with `column::date >= :start AND column::date < :end`, or `column::date BETWEEN :start AND :end`, and re-test it."
export function rangeSemanticsProblem(start, end) {
    if (!start || !end || !['date', 'timestamp', 'timestamptz'].includes(start.type) || start.type !== end.type) return semanticsMessage
    const a = start.comparison,
        b = end.comparison
    if (b?.bound === 'upper-inclusive' && (end.type !== 'date' || b.operandType !== 'date' || b.dayOperand !== true))
        return inclusiveMessage
    if (a?.bound !== 'lower-inclusive' || !['upper-exclusive', 'upper-inclusive'].includes(b?.bound)) return semanticsMessage
    const accepts = (p) =>
        p.type === 'date' ? ['date', 'timestamp'].includes(p.comparison?.operandType) : p.type === p.comparison?.operandType
    if (!accepts(start) || !accepts(end)) return operandMessage
    return null
}

function dayPlus(day, n) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) invalid('Choose a complete calendar day.')
    const date = new Date(`${day}T00:00:00Z`)
    if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== day) invalid('Choose a complete calendar day.')
    date.setUTCDate(date.getUTCDate() + n)
    const result = date.toISOString().slice(0, 10)
    return /^\d{4}-\d{2}-\d{2}$/.test(result) && result >= '0001-01-01' ? result : null
}
function localParts(instant, timeZone) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23'
    }).formatToParts(instant)
    const p = Object.fromEntries(parts.map((part) => [part.type, part.value]))
    return `${p.year.padStart(4, '0')}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`
}
function midnight(day, type, timeZone) {
    if (!day) invalid('This calendar boundary cannot be represented.')
    dayPlus(day, 0)
    if (type === 'date') return day
    if (type === 'timestamp') return `${day}T00:00:00`
    const naive = Date.parse(`${day}T00:00:00Z`)
    let instant = naive
    for (let i = 0; i < 4; i++) {
        const delta = Date.parse(localParts(new Date(instant), timeZone) + 'Z') - naive
        if (delta === 0) break
        instant -= delta
    }
    if (localParts(new Date(instant), timeZone) !== `${day}T00:00:00`) invalid('This day has no midnight in the selected time zone.')
    const offset = Math.round((naive - instant) / 60000)
    const sign = offset < 0 ? '-' : '+'
    const abs = Math.abs(offset)
    return `${day}T00:00:00${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`
}

export function rangeParamValues(startSpec, endSpec, { start, end }, timeZone = 'UTC') {
    const problem = rangeSemanticsProblem(startSpec, endSpec)
    if (problem) invalid(problem)
    return {
        [startSpec.name]: start == null ? null : midnight(start, startSpec.type, timeZone),
        [endSpec.name]:
            end == null ? null : midnight(endSpec.comparison.bound === 'upper-exclusive' ? dayPlus(end, 1) : end, endSpec.type, timeZone)
    }
}

export function rangeDisplayDays(startSpec, endSpec, params, timeZone = 'UTC') {
    const problem = rangeSemanticsProblem(startSpec, endSpec)
    if (problem) invalid(problem)
    const day = (spec) => {
        const value = params[spec.name]
        if (value == null) return null
        const normalized = canonical(spec, value)
        const d = spec.type === 'timestamptz' ? localParts(new Date(normalized), timeZone).slice(0, 10) : normalized.slice(0, 10)
        if (spec.type !== 'date' && compareParamValues(spec.type, midnight(d, spec.type, timeZone), value) !== 0)
            invalid('A date range default must be midnight in its time zone.')
        return d
    }
    const start = day(startSpec),
        e = day(endSpec)
    const end = e == null ? null : endSpec.comparison.bound === 'upper-exclusive' ? dayPlus(e, -1) : e
    if (e != null && end == null) invalid('The saved end boundary has no displayed calendar day.')
    return { start, end }
}

export function rangeBoundaryConstraints(filter, definition, items) {
    const specs = targetSpecs(filter, definition, items)
    const converted = (row, boundary) => {
        const spec = boundary === 'start' ? row.start : row.end
        const shift = boundary === 'end' && spec.comparison.bound === 'upper-exclusive' ? -1 : 0
        const sent = (day) => midnight(day, spec.type, filter.timeZone || 'UTC')
        const out = { required: spec.required === true }
        for (const key of ['min', 'max']) {
            if (spec[key] === undefined) continue
            let d = canonical(spec, spec[key]).slice(0, 10)
            if (spec.type !== 'date') {
                const p = { name: spec.name, type: spec.type, [key]: spec[key] }
                if (collectParamProblems([p], { [spec.name]: sent(d) }).problems.length) d = dayPlus(d, key === 'min' ? 1 : -1)
            }
            const moved = d && dayPlus(d, shift)
            if (moved) out[key] = moved
            else if (key === 'max') out.max = ''
        }
        if (spec.allowedValues)
            out.allowedValues = spec.allowedValues.flatMap((v) => {
                const value = canonical(spec, v),
                    d = value.slice(0, 10)
                if (canonical(spec, sent(d)) !== value) return []
                const moved = dayPlus(d, shift)
                return moved ? [moved] : []
            })
        return out
    }
    return Object.fromEntries(
        ['start', 'end'].map((boundary) => {
            const constraints = specs.map((row) => converted(row, boundary))
            return [boundary, mergeConstraints(constraints, 'date')]
        })
    )
}

// Bounds use the same canonical comparisons as collectParamProblems, including
// its text comparison for date-time constraints.
function within(type, value, bounds) {
    return !collectParamProblems([{ name: 'value', type, ...bounds }], { value }).problems.length
}
function boundCompare(type, a, b) {
    if (canonical({ name: 'value', type }, a) === canonical({ name: 'value', type }, b)) return 0
    return within(type, a, { min: b }) ? 1 : -1
}
function mergeConstraints(specs, type, options) {
    const out = { required: specs.some((p) => p.required === true) }
    for (const key of ['min', 'max']) {
        const values = specs
            .filter((p) => p[key] !== undefined)
            .map((p) => (p[key] === '' && type === 'date' ? '' : canonical({ name: 'value', type }, p[key])))
        if (values.length)
            out[key] =
                key === 'max' && values.includes('')
                    ? ''
                    : values.reduce((a, b) => (boundCompare(type, a, b) === (key === 'min' ? -1 : 1) ? b : a))
    }
    const sets = specs
        .filter((p) => p.allowedValues !== undefined)
        .map((p) => p.allowedValues.map((v) => canonical({ name: 'value', type }, v)))
    if (sets.length)
        out.allowedValues = [...new Set(sets[0])].filter((v) => sets.every((s) => s.includes(v))).map((v) => descriptorValue(type, v))
    if (options !== undefined) {
        if (!sets.length) invalid('Filter options must come from declared source choices.', 'filter_options_undeclared')
        const opts = options.map((v) => canonical({ name: 'value', type }, v))
        if (out.allowedValues && opts.some((v) => !out.allowedValues.some((a) => canonical({ name: 'value', type }, a) === v)))
            invalid('Filter options must be declared by every constrained target.', 'filter_options_undeclared')
        out.allowedValues = [...new Set(opts)].map((v) => descriptorValue(type, v))
    }
    const bounds = Object.fromEntries(
        ['min', 'max'].filter((key) => out[key] !== undefined).map((key) => [key, descriptorValue(type, out[key])])
    )
    if (out.allowedValues) out.allowedValues = out.allowedValues.filter((v) => within(type, v, bounds))
    if (type === 'date' && out.allowedValues) out.allowedValues.sort()
    if (type === 'bool') {
        if (out.min !== undefined || out.max !== undefined)
            out.allowedValues = (out.allowedValues || [true, false]).filter((v) => within(type, v, bounds))
        delete out.min
        delete out.max
    }
    return out
}
const help = (spec) =>
    [
        PARAM_TYPE_WORDS[spec.type],
        spec.required ? 'required' : 'optional',
        ...(spec.min !== undefined ? [`at least ${spec.min}`] : []),
        ...(spec.max !== undefined ? [`at most ${spec.max}`] : [])
    ].join('; ')

export function descriptorParamSpec(d) {
    if (d.kind !== 'value') invalid('Choose a value filter.')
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

function basicDescriptor(f, definition, items) {
    const rows = targetSpecs(f, definition, items),
        first = rows[0],
        type = first.start.type
    const uniqueName = (key) => (new Set(rows.map((r) => r.target[key])).size === 1 ? first.target[key] : null)
    const base = {
        id: f.id,
        label: f.label,
        scope: f.scope,
        type,
        paramName: uniqueName('param'),
        affectedCardIds: [...new Set(f.targets.map((t) => t.cardId))]
    }
    if (f.control === 'date-range') {
        const range = rangeBoundaryConstraints(f, definition, items)
        const params = Object.fromEntries(first.item.params.map((p) => [p.name, typedDefault(first.card, first.item, p)]))
        return {
            ...base,
            kind: 'date-range',
            control: paramControl({ type }),
            endParamName: uniqueName('endParam'),
            range,
            defaultValue: rangeDisplayDays(first.start, first.end, params, f.timeZone),
            ...(type === 'date' ? {} : { timezone: f.timeZone || 'UTC' }),
            help: `From: ${help({ ...range.start, type: 'date' })}; Through: ${help({ ...range.end, type: 'date' })}`
        }
    }
    const constraints = mergeConstraints(
        rows.map((r) => r.start),
        type,
        f.options
    )
    return {
        ...base,
        kind: 'value',
        ...constraints,
        control: paramControl({ type, ...constraints }),
        defaultValue: typedDefault(first.card, first.item, first.start),
        help: help({ type, ...constraints })
    }
}

export function filterCardPairs(definition, cardId, ids = definition.filters?.map((f) => f.id) || []) {
    return (definition.filters || [])
        .filter((f) => ids.includes(f.id) && f.control === 'date-range')
        .flatMap((f) =>
            f.targets.filter((t) => t.cardId === cardId).map((t) => ({ param: t.param, endParam: t.endParam, filterIds: [f.id] }))
        )
}
export function filterCardRelations(definition, cardId, items, lookup = parameterRelation) {
    const card = definition.cards.find((c) => c.id === cardId),
        item = items.find((i) => i.key === card?.source)
    if (!item) return []
    return (definition.filters || [])
        .filter((f) => f.dependsOn)
        .flatMap((f) => {
            const child = f.targets.find((t) => t.cardId === cardId),
                parent = definition.filters.find((p) => p.id === f.dependsOn)?.targets.find((t) => t.cardId === cardId)
            if (!child || !parent) return []
            const choices = lookup(item.name, item.hash, parent.param, child.param)
            return choices ? [{ parentParam: parent.param, childParam: child.param, choices, filterIds: [f.dependsOn, f.id] }] : []
        })
}

export function effectiveCardProblems({ card, item, params, pairs = [], relations = [] }) {
    const problems = [],
        { values, problems: invalidParams } = collectParamProblems(item.params, params)
    const filterIds = [...new Set([...pairs, ...relations].flatMap((p) => p.filterIds || []))]
    const problem = (code, ids, message) =>
        problems.push({ cardId: card.id, code, filterIds: ids, message: `Card "${card.title}": ${message}` })
    if (invalidParams.length) problem('effective_param_invalid', filterIds, 'The combined filter values are not valid for this card.')
    for (const pair of pairs) {
        const a = values.get(pair.param),
            b = values.get(pair.endParam)
        if (a == null || b == null) continue
        const start = item.params.find((p) => p.name === pair.param),
            end = item.params.find((p) => p.name === pair.endParam)
        if (!start || !end || start.type !== end.type) continue
        const order = compareParamValues(start.type, descriptorValue(start.type, a), descriptorValue(end.type, b))
        if (order > 0 || (order === 0 && end.comparison?.bound === 'upper-exclusive'))
            problem('effective_range_inverted', pair.filterIds, 'The combined filters put the start after the displayed end day.')
    }
    for (const relation of relations) {
        const a = values.get(relation.parentParam),
            b = values.get(relation.childParam)
        if (a == null || b == null) continue
        const spec = item.params.find((p) => p.name === relation.childParam)
        if (!(relation.choices[a] || []).some((v) => canonical(spec, v) === b))
            problem('effective_relation_invalid', relation.filterIds, 'The combined filters are not an allowed combination.')
    }
    return problems
}

export function validateFilters(definition, items, relations = parameterRelation) {
    const problems = [],
        filters = definition.filters || []
    const descriptors = new Map()
    const add = (f, code, message) => problems.push({ filterId: f.id, filterIds: [f.id], code, message: `${f.label}: ${message}` })
    for (const f of filters) {
        const rows = targetSpecs(f, definition, items)
        if (rows.some((r) => !r.start || (f.control === 'date-range' && !r.end))) {
            add(f, 'filter_param_undeclared', 'Choose parameters declared on every target source.')
            if (
                rows.some(
                    (r) =>
                        r.card?.lookup &&
                        items
                            .find((i) => i.key === r.card.lookup.source)
                            ?.params.some((p) => [r.target.param, r.target.endParam].includes(p.name))
                )
            )
                add(f, 'filter_target_unsupported', 'Lookup parameters cannot be filter targets.')
            continue
        }
        const type = rows[0].start.type
        if (
            rows.some(
                (r) =>
                    r.start.type !== type ||
                    (f.control === 'date-range' && (r.end.type !== type || !['date', 'timestamp', 'timestamptz'].includes(type)))
            )
        ) {
            add(f, 'filter_type_mismatch', 'Every target must use the same supported parameter type.')
            continue
        }
        if (f.timeZone !== undefined && (f.control !== 'date-range' || type === 'date'))
            add(f, 'filter_type_mismatch', 'Time zones apply to timestamp ranges only.')
        if (rows.some((r) => r.card.comparison || r.card.source.endsWith(':pq_pipeline_window')))
            add(f, 'filter_target_unsupported', 'This card cannot be a filter target.')
        if (f.control === 'date-range') {
            const message = rows.map((r) => rangeSemanticsProblem(r.start, r.end)).find(Boolean)
            if (message) {
                add(f, 'filter_range_semantics', message)
                continue
            }
        }
        let descriptor
        try {
            descriptor = basicDescriptor(f, definition, items)
        } catch (error) {
            add(f, error.problems?.[0]?.code || 'filter_default_unrepresentable', error.message)
            continue
        }
        descriptors.set(f.id, descriptor)
        const constraints =
            descriptor.kind === 'value'
                ? [['Value', descriptor]]
                : [
                      ['From', descriptor.range.start],
                      ['Through', descriptor.range.end]
                  ]
        for (const [label, c] of constraints) {
            const t = descriptor.kind === 'value' ? type : 'date'
            if (c.max === '' || (c.min !== undefined && c.max !== undefined && boundCompare(t, c.min, c.max) > 0))
                add(f, 'filter_bounds_empty', `${label} bounds leave no selectable value.`)
            if (c.allowedValues && !c.allowedValues.length)
                add(f, 'filter_options_undeclared', `${label} choices leave no selectable value.`)
        }
        if (descriptor.kind === 'date-range') {
            const a = descriptor.range.start,
                b = descriptor.range.end
            const earliest = a.allowedValues?.[0] ?? a.min,
                latest = b.allowedValues?.at(-1) ?? b.max
            if (earliest && latest && earliest > latest) add(f, 'filter_bounds_empty', 'From and Through admit no ordered pair.')
        }
        const defaults = rows.map((r) => {
            if (descriptor.kind === 'value') return effectiveDefault(r.card, r.item, r.start.name)
            try {
                return JSON.stringify(
                    rangeDisplayDays(
                        r.start,
                        r.end,
                        { [r.start.name]: typedDefault(r.card, r.item, r.start), [r.end.name]: typedDefault(r.card, r.item, r.end) },
                        f.timeZone
                    )
                )
            } catch {
                return undefined
            }
        })
        if (defaults.some((v) => v !== defaults[0]))
            add(f, 'filter_default_mismatch', 'Every target must have the same effective saved default.')
        const d = descriptor.defaultValue
        const defaultProblems =
            descriptor.kind === 'value'
                ? d == null
                    ? []
                    : collectParamProblems([descriptorParamSpec(descriptor)], { [f.id]: d }).problems
                : collectParamProblems(
                      ['start', 'end'].map((b) => ({ ...rangeBoundaryParamSpec(descriptor, b), required: false })),
                      d
                  ).problems
        if (
            defaultProblems.length ||
            defaults.includes(undefined) ||
            (descriptor.kind === 'date-range' && d.start && d.end && d.start > d.end)
        )
            add(f, 'filter_default_unrepresentable', 'The saved default cannot be represented by this filter.')
    }
    for (const f of filters.filter((f) => f.dependsOn)) {
        const parent = filters.find((p) => p.id === f.dependsOn),
            pd = descriptors.get(parent?.id),
            cd = descriptors.get(f.id)
        const rows = targetSpecs(f, definition, items)
        const allowed =
            f.control === 'value' &&
            parent?.control === 'value' &&
            pd?.allowedValues?.length &&
            cd?.allowedValues?.length &&
            rows.every((r) => {
                const pt = parent.targets.find((t) => t.cardId === r.card.id)
                return (
                    pt &&
                    relations(r.item.name, r.item.hash, pt.param, r.target.param) &&
                    !filters.some(
                        (x) =>
                            x.control === 'date-range' &&
                            x.targets.some(
                                (t) => t.cardId === r.card.id && [t.param, t.endParam].some((p) => [pt.param, r.target.param].includes(p))
                            )
                    ) &&
                    !filters.some(
                        (x) =>
                            x.id !== f.id &&
                            x.targets.some((t) => t.cardId === r.card.id && t.param === r.target.param) &&
                            x.dependsOn !== f.dependsOn
                    )
                )
            })
        if (!allowed) add(f, 'filter_dependency_undeclared', 'Choose declared parent and child relations on every target.')
        if (pd?.allowedValues?.length > 100 || cd?.allowedValues?.length > 100)
            add(f, 'filter_dependency_too_large', 'Dependent filters allow at most 100 parent and child choices.')
    }
    const affected = new Set(filters.flatMap((f) => f.targets.map((t) => t.cardId)))
    for (const card of definition.cards.filter((c) => affected.has(c.id))) {
        const item = items.find((i) => i.key === card.source)
        if (!item) continue
        const ids = filters.filter((f) => f.targets.some((t) => t.cardId === card.id)).map((f) => f.id)
        for (const problem of effectiveCardProblems({
            card,
            item,
            params: card.params,
            pairs: filterCardPairs(definition, card.id),
            relations: filterCardRelations(definition, card.id, items, relations)
        }))
            problems.push({ ...problem, code: 'filter_default_unrepresentable', filterIds: ids })
    }
    return problems
}

export function resolveFilterDescriptors(definition, filterIds, items, relations = parameterRelation) {
    if (
        !Array.isArray(filterIds) ||
        !filterIds.length ||
        new Set(filterIds).size !== filterIds.length ||
        filterIds.some((id) => !definition.filters?.some((f) => f.id === id))
    )
        invalid('Choose existing filters.')
    for (const card of definition.cards)
        for (const ref of [card, card.lookup].filter(Boolean)) {
            if (items.find((i) => i.key === ref.source)?.hash !== ref.hash)
                throw new DashFlowError(
                    'A tested source changed since this dashboard was refreshed. Select the source again, refresh, then publish.',
                    409
                )
        }
    const selected = definition.filters.filter((f) => filterIds.includes(f.id))
    const descriptors = selected.map((f) => basicDescriptor(f, definition, items))
    for (const [index, f] of selected.entries()) {
        const d = descriptors[index]
        if (f.scope === 'card') {
            const target = f.targets[0],
                overrides = {}
            for (const [slot, p] of f.control === 'value'
                ? [['value', target.param]]
                : [
                      ['start', target.param],
                      ['end', target.endParam]
                  ]) {
                const parent = selected.find(
                    (x) => x.scope === 'dashboard' && x.targets.some((t) => t.cardId === target.cardId && [t.param, t.endParam].includes(p))
                )
                if (parent) overrides[slot] = parent.id
            }
            if (Object.keys(overrides).length) d.overrides = overrides
        }
        if (!f.dependsOn) continue
        const parent = definition.filters.find((p) => p.id === f.dependsOn),
            pd = descriptors.find((p) => p.id === f.dependsOn)
        const rows = targetSpecs(f, definition, items)
        const choices = (value) =>
            d.allowedValues.filter((v) =>
                rows.every((r) => {
                    const pt = parent.targets.find((t) => t.cardId === r.card.id)
                    const relation = relations(r.item.name, r.item.hash, pt.param, r.target.param)
                    return (relation?.[String(value)] || []).some((a) => canonical(r.start, a) === canonical(r.start, v))
                })
            )
        if (pd) {
            if (!pd.allowedValues?.length || pd.allowedValues.length > 100 || !d.allowedValues || d.allowedValues.length > 100)
                invalid('Dependent filters allow at most 100 choices.', 'filter_dependency_too_large', f.id)
            d.dependsOn = parent.id
            d.choicesByParent = Object.fromEntries(pd.allowedValues.map((v) => [String(v), choices(v)]))
        } else {
            const fixed = rows.map((r) => {
                const pt = parent.targets.find((t) => t.cardId === r.card.id)
                if (selected.some((x) => x.targets.some((t) => t.cardId === r.card.id && [t.param, t.endParam].includes(pt.param))))
                    return null
                return effectiveDefault(r.card, r.item, pt.param)
            })
            const permitted = fixed[0] == null || fixed.some((v) => v !== fixed[0]) ? [] : choices(fixed[0])
            if (!permitted.length)
                invalid('Dependent filter requires its parent filter or a single fixed parent value', 'filter_parent_required', f.id)
            d.allowedValues = permitted
        }
    }
    return descriptors
}
