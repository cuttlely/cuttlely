import isEqual from 'lodash/isEqual'
import { isSafeDashboardLinkUrl } from './presentation'

// Only author-owned design fields cross the file boundary. Never spread a record,
// a card snapshot, a source catalog entry, or the destination's sharing settings.
const position = ['id', 'kind', 'title', 'x', 'y', 'size', 'page', 'view', 'width', 'height']
const binding = ['id', 'source', 'scope', 'valueField', 'labelField', 'seriesField']
const advanced = [
    'sort',
    'unitHint',
    'target',
    'due',
    'note',
    'grain',
    'filterField',
    'aggregateSql',
    'rowsPath',
    'completePath',
    'selectionCountPath',
    'selectionTotalPath'
]
const format = 'cuttlely.dashflow-layout.v1'
const invalid = 'Use a dashboard definition or a template with bindings. Remove extra properties, private data and sharing settings.'
const sensitive =
    /^(?:__proto__|prototype|constructor|.*(?:password|secret|credential|token|api[_-]?key|private[_-]?key|authorization|cookie)|rows|snapshot|uploads?|audience)$/i
const embedded =
    /(?:^\s*(?:upload:|data:)|\b(?:bearer\s+\S+|(?:sk-|npm_|ghp_|github_pat_)[\w-]{12,}|-----BEGIN [^-]*PRIVATE KEY|(?:password|secret|token|api[_-]?key)\s*[:=]\s*\S+)|:\/\/[^\s/]+:[^\s/]+@)/i

function scalar(value) {
    if (typeof value === 'string' && embedded.test(value))
        throw new Error('Remove embedded files and credentials before transferring this design.')
    if (value !== null && !['number', 'string', 'boolean'].includes(typeof value)) throw new Error(invalid)
    return value
}
function pick(item, keys) {
    return Object.fromEntries(
        keys.filter((key) => Object.hasOwn(item, key) && item[key] !== undefined).map((key) => [key, scalar(item[key])])
    )
}
function fields(value, convert = scalar) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(invalid)
    return Object.fromEntries(
        Object.entries(value).map(([key, entry]) => {
            if (sensitive.test(key)) throw new Error('Remove private fields from source parameters and formats before continuing.')
            return [scalar(key), convert(entry)]
        })
    )
}
function bind(card) {
    const result = { ...pick(card, binding), params: fields(card.params) }
    if (card.columns) result.columns = card.columns.map(scalar)
    return result
}
function cardDesign(card) {
    const result = { ...pick(card, [...position, 'hash', ...advanced]), ...bind(card) }
    if (card.lookup)
        result.lookup = {
            ...pick(card.lookup, ['source', 'hash', 'leftKey', 'rightKey', 'field', 'alias']),
            params: fields(card.lookup.params)
        }
    if (card.comparison) result.comparison = pick(card.comparison, ['dateField', 'priorStart', 'priorEnd', 'currentStart', 'currentEnd'])
    if (card.priorityColumns) result.priorityColumns = card.priorityColumns.map(scalar)
    if (card.formats)
        result.formats = fields(card.formats, (entry) => pick(entry, ['type', 'currency', 'decimals', 'scale', 'accounting', 'dateStyle']))
    if (card.drilldown !== undefined) {
        if (!card.drilldown || typeof card.drilldown !== 'object' || Array.isArray(card.drilldown)) throw new Error(invalid)
        const dd = pick(card.drilldown, ['cardId', 'matchField', 'detailField', 'label'])
        if (card.drilldown.columns !== undefined) {
            if (!Array.isArray(card.drilldown.columns)) throw new Error(invalid)
            dd.columns = card.drilldown.columns.map(scalar)
        }
        if (card.drilldown.dateBuckets !== undefined) {
            const db = card.drilldown.dateBuckets
            if (!db || typeof db !== 'object' || Array.isArray(db) || !Array.isArray(db.buckets)) throw new Error(invalid)
            dd.dateBuckets = {
                asOf: scalar(db.asOf),
                buckets: db.buckets.map((b) => {
                    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Error(invalid)
                    return pick(b, ['value', 'minDays', 'maxDays', 'missing'])
                })
            }
        }
        if (card.drilldown.valueMap !== undefined) {
            const vm = card.drilldown.valueMap
            if (!vm || typeof vm !== 'object' || Array.isArray(vm)) throw new Error(invalid)
            dd.valueMap = Object.fromEntries(
                Object.entries(vm).map(([k, v]) => {
                    if (['__proto__', 'constructor', 'prototype'].includes(k))
                        throw new Error('Remove private fields from source parameters and formats before continuing.')
                    return [scalar(k), scalar(v)]
                })
            )
        }
        if (card.drilldown.where !== undefined) {
            if (!Array.isArray(card.drilldown.where)) throw new Error(invalid)
            dd.where = card.drilldown.where.map((cond) => {
                if (!cond || typeof cond !== 'object' || Array.isArray(cond) || !Array.isArray(cond.in)) throw new Error(invalid)
                return { field: scalar(cond.field), in: cond.in.map(scalar) }
            })
        }
        result.drilldown = dd
    }
    return result
}
function filterDesign(filter) {
    if (
        !filter ||
        typeof filter !== 'object' ||
        Array.isArray(filter) ||
        typeof filter.id !== 'string' ||
        typeof filter.label !== 'string' ||
        !['dashboard', 'card'].includes(filter.scope) ||
        !['value', 'date-range'].includes(filter.control) ||
        !Array.isArray(filter.targets) ||
        !filter.targets.length
    )
        throw new Error(invalid)
    const result = pick(filter, ['id', 'label', 'scope', 'control', 'timeZone', 'dependsOn'])
    result.targets = filter.targets.map((target) => {
        if (
            !target ||
            typeof target.cardId !== 'string' ||
            typeof target.param !== 'string' ||
            (target.endParam !== undefined && typeof target.endParam !== 'string')
        )
            throw new Error(invalid)
        return pick(target, ['cardId', 'param', 'endParam'])
    })
    if (filter.options !== undefined) {
        if (!Array.isArray(filter.options) || filter.options.some((v) => v === null)) throw new Error(invalid)
        result.options = filter.options.map(scalar)
    }
    if (filter.timeZone !== undefined && typeof filter.timeZone !== 'string') throw new Error(invalid)
    if (filter.dependsOn !== undefined && typeof filter.dependsOn !== 'string') throw new Error(invalid)
    return result
}
export function portableDefinition(value) {
    const result = {
        ...pick(value, ['title', 'theme', 'harness', 'layout', 'accent', 'briefStyle']),
        visibility: 'personal',
        intervalSeconds: 0,
        cards: value.cards.map(cardDesign)
    }
    if (value.filters !== undefined) {
        if (!Array.isArray(value.filters) || value.filters.length > 12) throw new Error(invalid)
        result.filters = value.filters.map(filterDesign)
        if (result.filters.some((f) => f.targets.some((t) => !result.cards.some((c) => c.id === t.cardId))))
            throw new Error('Remove filter targets that point to cards missing from this design.')
    }
    if (value.links) {
        if (!Array.isArray(value.links) || value.links.length > 8) throw new Error(invalid)
        result.links = value.links.map((item) => {
            const clean = pick(item, ['label', 'url', 'description'])
            if (typeof clean.label !== 'string' || !clean.label.trim() || !isSafeDashboardLinkUrl(clean.url))
                throw new Error('Remove invalid related dashboard links before transferring this design.')
            return clean
        })
    }
    if (value.blocks)
        result.blocks = value.blocks.map((block) => {
            if (block.kind === 'image') throw new Error('Remove uploaded images before using dashboard JSON.')
            return pick(block, ['id', 'kind', 'text', 'x', 'y', 'width', 'height', 'page'])
        })
    return result
}

// A bound template resolves fresh hashes. Never silently discard advanced settings.
export function portableBindings(value) {
    const native = portableDefinition(value)
    if (
        native.filters?.length ||
        native.layout ||
        native.blocks ||
        native.accent ||
        native.briefStyle ||
        native.links ||
        native.cards.some((card) =>
            [...advanced, 'lookup', 'comparison', 'formats', 'priorityColumns', 'drilldown'].some((key) => Object.hasOwn(card, key))
        )
    )
        return null
    return {
        template: { format, ...pick(native, ['title', 'theme']), cards: native.cards.map((card) => pick(card, position)) },
        harness: native.harness,
        bindings: native.cards.map((card) => {
            const item = bind(card)
            for (const key of ['valueField', 'labelField', 'seriesField']) if (!item[key]) delete item[key]
            return item
        })
    }
}

export function parseDashboard(text) {
    let value
    try {
        value = JSON.parse(text)
    } catch {
        throw new Error('Check the JSON syntax. Use double quotes and remove trailing commas.')
    }
    if (value?.format === format) throw new Error('This file contains only a layout. Choose Import layout to connect its cards.')
    try {
        if (!value?.harness || typeof value.harness !== 'string') throw new Error('Choose a harness from this workspace.')
        if (value.template) {
            const template = {
                format,
                ...pick(value.template, ['title', 'theme']),
                cards: value.template.cards.map((card) => pick(card, position))
            }
            if (isEqual(value, { template, harness: scalar(value.harness), bindings: value.bindings.map(bind) })) return value
        } else {
            const portable = portableDefinition(value)
            if (value.refreshOnOpenSeconds === 0) portable.refreshOnOpenSeconds = 0
            if (isEqual({ ...value, visibility: value.visibility ?? 'personal' }, portable)) return portable
        }
    } catch (error) {
        if (!(error instanceof TypeError)) throw error
    }
    throw new Error(invalid)
}

export function stageDefinition(checked, current, existing) {
    const design = portableDefinition(checked)
    if (current.audience && design.cards.some((card) => card.kind === 'table' && !card.columns?.length))
        throw new Error('Name the visible columns of each table to keep this dashboard’s reader restrictions.')
    if (existing || current.visibility) {
        if (current.visibility === undefined) delete design.visibility
        else design.visibility = current.visibility
    }
    for (const key of ['intervalSeconds', 'refreshOnOpenSeconds', 'delivery', 'audience'])
        if (current[key] !== undefined) design[key] = current[key]
    // The public CSV export opt-in is a sharing setting owned by the destination dashboard, not the JSON design.
    if (current.allowPublicCsvExport === true) design.allowPublicCsvExport = true
    else delete design.allowPublicCsvExport
    for (const card of design.cards) {
        const original = current.cards.find((prior) => prior.id === card.id && prior.source === card.source)
        if (original?.review && current.harness === design.harness) card.review = original.review
    }
    return design
}
