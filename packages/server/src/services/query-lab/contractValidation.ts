import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { QueryLabError } from './types'

export const CONTRACT_LIMITS = {
    maxBytes: 256 * 1024,
    maxTerms: 100,
    maxMetrics: 100,
    maxJoins: 100,
    maxSpecialistsPerItem: 100,
    maxTextBytes: 8 * 1024,
    maxNesting: 20
} as const

export const CONTRACT_SCHEMA_VERSION = 1
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/
// Join keys name catalog fields, unlike SQL identifiers in expressions.
const COLUMN_RE = /^(?:[A-Za-z_][A-Za-z0-9_]*|"[A-Za-z_][A-Za-z0-9_]*")$/
function hasJoinColumn(columns: string[], key: string): boolean {
    if (key.startsWith('"')) return columns.includes(key.slice(1, -1))
    return columns.includes(key) || visibleHasColumn(columns, key)
}
const DIALECTS = new Set(['postgres'])
const JOIN_TYPES = new Set(['inner', 'left', 'right', 'full'])
const CARDINALITY = new Set(['one-to-one', 'one-to-many', 'many-to-one', 'many-to-many'])
const SQL_NON_COLUMNS = new Set([
    'select',
    'from',
    'where',
    'and',
    'or',
    'not',
    'null',
    'true',
    'false',
    'as',
    'case',
    'when',
    'then',
    'else',
    'end',
    'in',
    'is',
    'like',
    'ilike',
    'between',
    'distinct',
    'cast',
    'exists',
    'any',
    'all',
    'some',
    'asc',
    'desc',
    'nulls',
    'first',
    'last',
    'over',
    'partition',
    'by',
    'order',
    'group',
    'having',
    'limit',
    'offset',
    'union',
    'except',
    'intersect',
    'join',
    'inner',
    'left',
    'right',
    'full',
    'outer',
    'on',
    'using',
    'cross',
    'natural',
    'with',
    'recursive',
    'filter',
    'within',
    'array',
    'row',
    'escape',
    'similar',
    'to',
    'collate',
    'at',
    'zone',
    'current_date',
    'current_time',
    'current_timestamp',
    'localtime',
    'localtimestamp'
])
const SQL_DATE_PARTS = new Set([
    'year',
    'month',
    'day',
    'hour',
    'minute',
    'second',
    'dow',
    'doy',
    'epoch',
    'isodow',
    'isoyear',
    'week',
    'quarter',
    'decade',
    'century',
    'millennium',
    'timezone',
    'timezone_hour',
    'timezone_minute',
    'microseconds',
    'milliseconds',
    'time'
])
const SQL_INTERVAL_FIELDS = new Set(['year', 'month', 'day', 'hour', 'minute', 'second'])
const SQL_TYPED_LITERALS = new Set(['date', 'time', 'timestamp', 'interval'])
const SQL_STRING_PREFIXES = new Set(['e', 'n', 'b', 'x'])
const SQL_DATE_FUNCTIONS = new Set(['extract', 'date_part', 'date_trunc'])
const UNSAFE = new Set(['__proto__', 'prototype', 'constructor'])
const APPROVAL_KEYS = new Set([
    'approved',
    'approval',
    'approverId',
    'approvedAt',
    'approvedRevision',
    'contentIdentity',
    'contractId',
    'revision',
    'schemaRevision'
])

export type RelationRef = { catalog: string | null; schema: string; name: string }
export type ContractTerm = {
    id: string
    label: string
    definition: string
    specialistIds: string[]
    metricIds?: string[]
}
export type ContractMetric = {
    id: string
    label: string
    definition: string
    ownerId?: string
    specialistIds: string[]
    dialect: string
    connectionAlias: string
    relations: RelationRef[]
    expression: string
    filters: string[]
    grain: { entityKeys: string[]; dimensions: string[]; timeZone: string }
    unit: string
    nullPolicy: string
    allowedJoinIds: string[]
}
export type ContractJoin = {
    id: string
    connectionAlias: string
    left: RelationRef
    right: RelationRef
    keys: Array<{ left: string; right: string }>
    joinTypes: string[]
    cardinality: string
    ownerId?: string
    specialistIds: string[]
}
export type ContractDocumentV1 = {
    schemaVersion: 1
    ownerId: string
    terms: ContractTerm[]
    metrics: ContractMetric[]
    joins: ContractJoin[]
}

export type ContractIssue = { path: string; code: string; message: string }

export type ContractGraphContext = {
    specialistIds: Set<string>
    connectionAliases: Set<string>
    ownerIds: Set<string>
}

export type CatalogColumnLookup = {
    columnsFor: (alias: string, relation: RelationRef) => string[] | null
}

const importEsm = new Function('specifier', 'return import(specifier)') as <T>(specifier: string) => Promise<T>
let readOnlyCheck: ((sql: string) => string) | null = null

function harnessRuntimeFile(name: string): string {
    let dir = __dirname
    for (let i = 0; i < 9; i += 1) {
        for (const candidate of [path.join(dir, 'packages/harness/runtime', name), path.join(dir, 'harness/runtime', name)]) {
            if (fs.existsSync(candidate)) return candidate
        }
        dir = path.dirname(dir)
    }
    throw new Error('Query Lab SQL checker is unavailable.')
}

function checkReadOnlySqlInChild(sql: string): string {
    const moduleUrl = pathToFileURL(harnessRuntimeFile('analyst-relations.mjs')).href
    const program = `import { checkReadOnlySql } from ${JSON.stringify(moduleUrl)}
checkReadOnlySql(process.argv[1])
process.stdout.write('ok')`
    execFileSync(process.execPath, ['--input-type=module', '-e', program, sql], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe']
    })
    return sql
}

async function loadReadOnlyCheck(): Promise<(sql: string) => string> {
    if (readOnlyCheck) return readOnlyCheck
    try {
        const mod = await importEsm<{ checkReadOnlySql: (sql: string) => string }>(
            pathToFileURL(harnessRuntimeFile('analyst-relations.mjs')).href
        )
        readOnlyCheck = mod.checkReadOnlySql
    } catch {
        // Jest cannot import the ESM checker without --experimental-vm-modules.
        readOnlyCheck = (sql: string) => {
            try {
                return checkReadOnlySqlInChild(sql)
            } catch (error: any) {
                const message = String(error?.stderr || error?.message || 'The SQL fragment is not a read-only expression.')
                throw new Error(message)
            }
        }
    }
    return readOnlyCheck
}

function fail(status: number, code: string, message: string, fields?: Array<{ path: string; code: string }>): never {
    throw new QueryLabError(status, code, message, fields ? { fields } : {})
}

function plain(value: unknown): value is Record<string, unknown> {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype)
}

function nestingDepth(value: unknown, depth = 1): number {
    if (depth > CONTRACT_LIMITS.maxNesting) return depth
    if (Array.isArray(value)) return value.reduce<number>((max, item) => Math.max(max, nestingDepth(item, depth + 1)), depth)
    if (plain(value)) return Object.values(value).reduce<number>((max, item) => Math.max(max, nestingDepth(item, depth + 1)), depth)
    return depth
}

function utf8Bytes(value: string): number {
    return Buffer.byteLength(value, 'utf8')
}

function textField(value: unknown, path: string, issues: ContractIssue[], required = true): string {
    if (typeof value !== 'string') {
        issues.push({ path, code: 'invalid', message: `${path} must be text.` })
        return ''
    }
    const trimmed = value.trim()
    if (required && !trimmed) issues.push({ path, code: 'required', message: `${path} is required.` })
    if (utf8Bytes(value) > CONTRACT_LIMITS.maxTextBytes) {
        issues.push({ path, code: 'too_large', message: `${path} exceeds the 8 KiB text limit.` })
    }
    return value
}

function exactKeys(value: Record<string, unknown>, allowed: readonly string[], path: string, issues: ContractIssue[]): void {
    const ok = new Set(allowed)
    for (const key of Object.keys(value)) {
        if (UNSAFE.has(key) || APPROVAL_KEYS.has(key) || !ok.has(key)) {
            issues.push({ path: path ? `${path}.${key}` : key, code: 'unsupported', message: `Unsupported field ${key}.` })
        }
    }
}

function idField(value: unknown, path: string, issues: ContractIssue[]): string {
    if (typeof value !== 'string' || !ID_RE.test(value)) {
        issues.push({ path, code: 'invalid', message: `${path} must be a bounded identifier.` })
        return ''
    }
    return value
}

function specialistList(value: unknown, path: string, issues: ContractIssue[]): string[] {
    if (!Array.isArray(value) || value.length === 0) {
        issues.push({ path, code: 'required', message: `${path} must list at least one specialist.` })
        return []
    }
    if (value.length > CONTRACT_LIMITS.maxSpecialistsPerItem) {
        issues.push({ path, code: 'too_large', message: `${path} exceeds the specialist limit.` })
    }
    const seen = new Set<string>()
    const ids: string[] = []
    value.forEach((item, index) => {
        const id = idField(item, `${path}[${index}]`, issues)
        if (!id) return
        if (seen.has(id)) issues.push({ path: `${path}[${index}]`, code: 'duplicate', message: 'Specialist IDs must be unique.' })
        seen.add(id)
        ids.push(id)
    })
    return ids
}

function relationRef(value: unknown, path: string, issues: ContractIssue[]): RelationRef {
    if (!plain(value)) {
        issues.push({ path, code: 'invalid', message: `${path} must be a structured relation identifier.` })
        return { catalog: null, schema: '', name: '' }
    }
    exactKeys(value, ['catalog', 'schema', 'name'], path, issues)
    const catalog = value.catalog === null || value.catalog === undefined ? null : textField(value.catalog, `${path}.catalog`, issues)
    const schema = textField(value.schema, `${path}.schema`, issues)
    const name = textField(value.name, `${path}.name`, issues)
    return { catalog: catalog || null, schema, name }
}

export function canonicalContractJson(document: ContractDocumentV1): string {
    const sort = (value: unknown): unknown => {
        if (Array.isArray(value)) return value.map(sort)
        if (plain(value)) {
            return Object.keys(value)
                .sort()
                .reduce<Record<string, unknown>>((acc, key) => {
                    acc[key] = sort(value[key])
                    return acc
                }, {})
        }
        return value
    }
    return JSON.stringify(sort(document))
}

export function contentIdentity(document: ContractDocumentV1): string {
    return createHash('sha256').update(canonicalContractJson(document), 'utf8').digest('hex')
}

export function parseContractDocument(value: unknown): { document: ContractDocumentV1; issues: ContractIssue[] } {
    const issues: ContractIssue[] = []
    if (!plain(value)) fail(400, 'QL_BAD_REQUEST', 'The contract document is invalid.')
    const serialized = JSON.stringify(value)
    if (utf8Bytes(serialized) > CONTRACT_LIMITS.maxBytes) {
        fail(422, 'QL_CONTRACT_INVALID', 'The contract document exceeds the 256 KiB limit.', [{ path: '', code: 'too_large' }])
    }
    if (nestingDepth(value) > CONTRACT_LIMITS.maxNesting) {
        fail(422, 'QL_CONTRACT_INVALID', 'The contract document exceeds the nesting limit.', [{ path: '', code: 'too_deep' }])
    }
    exactKeys(value, ['schemaVersion', 'ownerId', 'terms', 'metrics', 'joins'], '', issues)
    if (value.schemaVersion !== CONTRACT_SCHEMA_VERSION) {
        fail(422, 'QL_CONTRACT_INVALID', 'Unknown contract schema versions are rejected without changing the current document.', [
            { path: 'schemaVersion', code: 'unknown_version' }
        ])
    }
    const ownerId = idField(value.ownerId, 'ownerId', issues)
    const termsIn = Array.isArray(value.terms)
        ? value.terms
        : (issues.push({ path: 'terms', code: 'invalid', message: 'terms must be an array.' }), [])
    const metricsIn = Array.isArray(value.metrics)
        ? value.metrics
        : (issues.push({ path: 'metrics', code: 'invalid', message: 'metrics must be an array.' }), [])
    const joinsIn = Array.isArray(value.joins)
        ? value.joins
        : (issues.push({ path: 'joins', code: 'invalid', message: 'joins must be an array.' }), [])
    if (termsIn.length > CONTRACT_LIMITS.maxTerms)
        issues.push({ path: 'terms', code: 'too_large', message: 'At most 100 terms are allowed.' })
    if (metricsIn.length > CONTRACT_LIMITS.maxMetrics)
        issues.push({ path: 'metrics', code: 'too_large', message: 'At most 100 metrics are allowed.' })
    if (joinsIn.length > CONTRACT_LIMITS.maxJoins)
        issues.push({ path: 'joins', code: 'too_large', message: 'At most 100 joins are allowed.' })

    const terms: ContractTerm[] = termsIn.map((item, index) => {
        const path = `terms[${index}]`
        if (!plain(item)) {
            issues.push({ path, code: 'invalid', message: 'Each term must be an object.' })
            return { id: '', label: '', definition: '', specialistIds: [] }
        }
        exactKeys(item, ['id', 'label', 'definition', 'specialistIds', 'metricIds'], path, issues)
        const metricIds = Array.isArray(item.metricIds)
            ? item.metricIds.map((id, metricIndex) => idField(id, `${path}.metricIds[${metricIndex}]`, issues))
            : item.metricIds === undefined
            ? undefined
            : (issues.push({ path: `${path}.metricIds`, code: 'invalid', message: 'metricIds must be an array.' }), [])
        return {
            id: idField(item.id, `${path}.id`, issues),
            label: textField(item.label, `${path}.label`, issues),
            definition: textField(item.definition, `${path}.definition`, issues),
            specialistIds: specialistList(item.specialistIds, `${path}.specialistIds`, issues),
            ...(metricIds ? { metricIds } : {})
        }
    })

    const metrics: ContractMetric[] = metricsIn.map((item, index) => {
        const path = `metrics[${index}]`
        if (!plain(item)) {
            issues.push({ path, code: 'invalid', message: 'Each metric must be an object.' })
            return {
                id: '',
                label: '',
                definition: '',
                specialistIds: [],
                dialect: '',
                connectionAlias: '',
                relations: [],
                expression: '',
                filters: [],
                grain: { entityKeys: [], dimensions: [], timeZone: '' },
                unit: '',
                nullPolicy: '',
                allowedJoinIds: []
            }
        }
        exactKeys(
            item,
            [
                'id',
                'label',
                'definition',
                'ownerId',
                'specialistIds',
                'dialect',
                'connectionAlias',
                'relations',
                'expression',
                'filters',
                'grain',
                'unit',
                'nullPolicy',
                'allowedJoinIds'
            ],
            path,
            issues
        )
        const dialect = typeof item.dialect === 'string' ? item.dialect : ''
        if (!DIALECTS.has(dialect))
            issues.push({ path: `${path}.dialect`, code: 'invalid', message: 'Only the postgres dialect is supported.' })
        const relations = Array.isArray(item.relations)
            ? item.relations.map((relation, relationIndex) => relationRef(relation, `${path}.relations[${relationIndex}]`, issues))
            : (issues.push({ path: `${path}.relations`, code: 'required', message: 'Metric relations are required.' }), [])
        if (relations.length === 0) issues.push({ path: `${path}.relations`, code: 'required', message: 'Metric relations are required.' })
        const filters = Array.isArray(item.filters)
            ? item.filters.map((filter, filterIndex) => textField(filter, `${path}.filters[${filterIndex}]`, issues, false))
            : (issues.push({ path: `${path}.filters`, code: 'required', message: 'filters must be an array; use [] for no filter.' }), [])
        if (!plain(item.grain)) {
            issues.push({ path: `${path}.grain`, code: 'required', message: 'Metric grain is required.' })
        } else {
            exactKeys(item.grain, ['entityKeys', 'dimensions', 'timeZone'], `${path}.grain`, issues)
        }
        const grain = plain(item.grain) ? item.grain : {}
        const entityKeys = Array.isArray(grain.entityKeys)
            ? grain.entityKeys.map((key, keyIndex) => textField(key, `${path}.grain.entityKeys[${keyIndex}]`, issues))
            : (issues.push({ path: `${path}.grain.entityKeys`, code: 'required', message: 'Metric grain entity keys are required.' }), [])
        if (entityKeys.length === 0)
            issues.push({ path: `${path}.grain.entityKeys`, code: 'required', message: 'Metric grain entity keys are required.' })
        const dimensions = Array.isArray(grain.dimensions)
            ? grain.dimensions.map((key, keyIndex) => textField(key, `${path}.grain.dimensions[${keyIndex}]`, issues, false))
            : (issues.push({ path: `${path}.grain.dimensions`, code: 'required', message: 'Metric dimensions must be an array.' }), [])
        const allowedJoinIds = Array.isArray(item.allowedJoinIds)
            ? item.allowedJoinIds.map((id, joinIndex) => idField(id, `${path}.allowedJoinIds[${joinIndex}]`, issues))
            : (issues.push({ path: `${path}.allowedJoinIds`, code: 'required', message: 'allowedJoinIds must be an array.' }), [])
        return {
            id: idField(item.id, `${path}.id`, issues),
            label: textField(item.label, `${path}.label`, issues),
            definition: textField(item.definition, `${path}.definition`, issues),
            ...(item.ownerId === undefined ? {} : { ownerId: idField(item.ownerId, `${path}.ownerId`, issues) }),
            specialistIds: specialistList(item.specialistIds, `${path}.specialistIds`, issues),
            dialect,
            connectionAlias: idField(item.connectionAlias, `${path}.connectionAlias`, issues),
            relations,
            expression: textField(item.expression, `${path}.expression`, issues),
            filters,
            grain: {
                entityKeys,
                dimensions,
                timeZone: textField(grain.timeZone, `${path}.grain.timeZone`, issues)
            },
            unit: textField(item.unit, `${path}.unit`, issues),
            nullPolicy: textField(item.nullPolicy, `${path}.nullPolicy`, issues),
            allowedJoinIds
        }
    })

    const joins: ContractJoin[] = joinsIn.map((item, index) => {
        const path = `joins[${index}]`
        if (!plain(item)) {
            issues.push({ path, code: 'invalid', message: 'Each join must be an object.' })
            return {
                id: '',
                connectionAlias: '',
                left: { catalog: null, schema: '', name: '' },
                right: { catalog: null, schema: '', name: '' },
                keys: [],
                joinTypes: [],
                cardinality: '',
                specialistIds: []
            }
        }
        exactKeys(
            item,
            ['id', 'connectionAlias', 'left', 'right', 'keys', 'joinTypes', 'cardinality', 'ownerId', 'specialistIds'],
            path,
            issues
        )
        const keys = Array.isArray(item.keys)
            ? item.keys.map((pair, pairIndex) => {
                  const pairPath = `${path}.keys[${pairIndex}]`
                  if (!plain(pair)) {
                      issues.push({ path: pairPath, code: 'invalid', message: 'Each join key must be a pair.' })
                      return { left: '', right: '' }
                  }
                  exactKeys(pair, ['left', 'right'], pairPath, issues)
                  const left = textField(pair.left, `${pairPath}.left`, issues)
                  const right = textField(pair.right, `${pairPath}.right`, issues)
                  if (left && !COLUMN_RE.test(left))
                      issues.push({ path: `${pairPath}.left`, code: 'invalid', message: 'Join keys must be column names.' })
                  if (right && !COLUMN_RE.test(right))
                      issues.push({ path: `${pairPath}.right`, code: 'invalid', message: 'Join keys must be column names.' })
                  return { left, right }
              })
            : (issues.push({ path: `${path}.keys`, code: 'required', message: 'Join keys are required.' }), [])
        if (keys.length === 0)
            issues.push({ path: `${path}.keys`, code: 'required', message: 'Composite joins must include every key pair.' })
        const joinTypes = Array.isArray(item.joinTypes)
            ? item.joinTypes.map((joinType, typeIndex) => {
                  if (typeof joinType !== 'string' || !JOIN_TYPES.has(joinType)) {
                      issues.push({ path: `${path}.joinTypes[${typeIndex}]`, code: 'invalid', message: 'Unknown join type.' })
                      return ''
                  }
                  return joinType
              })
            : (issues.push({ path: `${path}.joinTypes`, code: 'required', message: 'joinTypes is required.' }), [])
        if (joinTypes.length === 0) issues.push({ path: `${path}.joinTypes`, code: 'required', message: 'joinTypes is required.' })
        const cardinality = typeof item.cardinality === 'string' ? item.cardinality : ''
        if (!CARDINALITY.has(cardinality))
            issues.push({ path: `${path}.cardinality`, code: 'invalid', message: 'Unknown join cardinality.' })
        return {
            id: idField(item.id, `${path}.id`, issues),
            connectionAlias: idField(item.connectionAlias, `${path}.connectionAlias`, issues),
            left: relationRef(item.left, `${path}.left`, issues),
            right: relationRef(item.right, `${path}.right`, issues),
            keys,
            joinTypes,
            cardinality,
            ...(item.ownerId === undefined ? {} : { ownerId: idField(item.ownerId, `${path}.ownerId`, issues) }),
            specialistIds: specialistList(item.specialistIds, `${path}.specialistIds`, issues)
        }
    })

    const ids = new Set<string>()
    for (const [kind, items] of [
        ['terms', terms],
        ['metrics', metrics],
        ['joins', joins]
    ] as const) {
        items.forEach((item, index) => {
            if (!item.id) return
            if (ids.has(item.id)) issues.push({ path: `${kind}[${index}].id`, code: 'duplicate', message: 'Item IDs must be unique.' })
            ids.add(item.id)
        })
    }

    const metricIds = new Set(metrics.map((metric) => metric.id).filter(Boolean))
    const joinIds = new Set(joins.map((join) => join.id).filter(Boolean))
    terms.forEach((term, index) => {
        for (const metricId of term.metricIds || []) {
            if (metricId && !metricIds.has(metricId)) {
                issues.push({
                    path: `terms[${index}].metricIds`,
                    code: 'unresolved',
                    message: `Term references unknown metric ${metricId}.`
                })
            }
        }
    })
    metrics.forEach((metric, index) => {
        for (const joinId of metric.allowedJoinIds) {
            if (joinId && !joinIds.has(joinId)) {
                issues.push({
                    path: `metrics[${index}].allowedJoinIds`,
                    code: 'unresolved',
                    message: `Metric references unknown join ${joinId}.`
                })
            }
        }
        const join = joins.find((item) => metric.allowedJoinIds.includes(item.id))
        if (join && join.connectionAlias && metric.connectionAlias && join.connectionAlias !== metric.connectionAlias) {
            issues.push({
                path: `metrics[${index}].allowedJoinIds`,
                code: 'cross_connection',
                message: 'Version 1 does not allow joins across connections.'
            })
        }
    })

    return {
        document: { schemaVersion: 1, ownerId, terms, metrics, joins },
        issues
    }
}

type SqlToken = { kind: 'ident' | 'quoted' | 'punct' | 'number'; value: string }

function tokenizeSql(sql: string): SqlToken[] {
    const text = String(sql || '')
    const tokens: SqlToken[] = []
    let index = 0
    const readQuoted = (quote: string) => {
        index += 1
        let value = ''
        while (index < text.length) {
            if (text[index] === quote) {
                if (text[index + 1] === quote) {
                    value += quote
                    index += 2
                    continue
                }
                index += 1
                break
            }
            value += text[index]
            index += 1
        }
        return value
    }
    while (index < text.length) {
        const ch = text[index]
        if (/\s/.test(ch)) {
            index += 1
            continue
        }
        if (ch === '-' && text[index + 1] === '-') {
            index += 2
            while (index < text.length && text[index] !== '\n') index += 1
            continue
        }
        // PostgreSQL permits nested block comments between tokens.
        if (ch === '/' && text[index + 1] === '*') {
            let depth = 1
            index += 2
            while (index < text.length && depth) {
                if (text.startsWith('/*', index)) {
                    depth++
                    index += 2
                } else if (text.startsWith('*/', index)) {
                    depth--
                    index += 2
                } else index++
            }
            continue
        }
        if (ch === "'") {
            readQuoted("'")
            tokens.push({ kind: 'punct', value: "''" })
            continue
        }
        if (ch === '"') {
            tokens.push({ kind: 'quoted', value: readQuoted('"') })
            continue
        }
        if (/[A-Za-z_]/.test(ch)) {
            const start = index
            index += 1
            while (index < text.length && /[A-Za-z0-9_]/.test(text[index])) index += 1
            tokens.push({ kind: 'ident', value: text.slice(start, index) })
            continue
        }
        if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(text[index + 1] || ''))) {
            const start = index
            while (index < text.length && /[0-9]/.test(text[index])) index++
            if (text[index] === '.') {
                index++
                while (index < text.length && /[0-9]/.test(text[index])) index++
            }
            if (text[index] === 'e' || text[index] === 'E') {
                let exponent = index + 1
                if (text[exponent] === '+' || text[exponent] === '-') exponent++
                if (/[0-9]/.test(text[exponent] || '')) {
                    index = exponent
                    while (index < text.length && /[0-9]/.test(text[index])) index++
                }
            }
            tokens.push({ kind: 'number', value: text.slice(start, index) })
            continue
        }
        if (ch === ':' && text[index + 1] === ':') {
            tokens.push({ kind: 'punct', value: '::' })
            index += 2
            continue
        }
        tokens.push({ kind: 'punct', value: ch })
        index += 1
    }
    return tokens
}

function foldSqlIdent(token: SqlToken): string {
    return token.kind === 'quoted' ? token.value : token.value.toLowerCase()
}

function identWord(token: SqlToken | undefined): string {
    return token?.kind === 'ident' ? token.value.toLowerCase() : ''
}

function isStringToken(token: SqlToken | undefined): boolean {
    return token?.kind === 'punct' && token.value === "''"
}

function skipBalanced(tokens: SqlToken[], index: number, open: string, close: string): number {
    if (tokens[index]?.value !== open) return index
    let cursor = index
    let depth = 0
    while (cursor < tokens.length) {
        if (tokens[cursor].value === open) depth += 1
        if (tokens[cursor].value === close) {
            depth -= 1
            cursor += 1
            if (depth === 0) break
            continue
        }
        cursor += 1
    }
    return cursor
}

function skipSqlType(tokens: SqlToken[], index: number): number {
    let cursor = index
    if (tokens[cursor]?.kind !== 'ident' && tokens[cursor]?.kind !== 'quoted') return cursor
    let first = identWord(tokens[cursor])
    if (
        (tokens[cursor].kind === 'ident' || tokens[cursor].kind === 'quoted') &&
        tokens[cursor + 1]?.value === '.' &&
        (tokens[cursor + 2]?.kind === 'ident' || tokens[cursor + 2]?.kind === 'quoted')
    ) {
        first = identWord(tokens[cursor + 2]) || first
        cursor += 3
    } else {
        cursor += 1
        if (first === 'double' && identWord(tokens[cursor]) === 'precision') cursor += 1
        else if (
            (first === 'character' || first === 'char' || first === 'bit' || first === 'nchar') &&
            identWord(tokens[cursor]) === 'varying'
        ) {
            cursor += 1
        } else if (first === 'national' && (identWord(tokens[cursor]) === 'character' || identWord(tokens[cursor]) === 'char')) {
            cursor += 1
            if (identWord(tokens[cursor]) === 'varying') cursor += 1
        }
    }
    cursor = skipBalanced(tokens, cursor, '(', ')')
    if ((first === 'timestamp' || first === 'time') && (identWord(tokens[cursor]) === 'with' || identWord(tokens[cursor]) === 'without')) {
        if (identWord(tokens[cursor + 1]) === 'time' && identWord(tokens[cursor + 2]) === 'zone') cursor += 3
    }
    if (first === 'interval' && SQL_INTERVAL_FIELDS.has(identWord(tokens[cursor]))) {
        cursor += 1
        if (identWord(tokens[cursor]) === 'to' && SQL_INTERVAL_FIELDS.has(identWord(tokens[cursor + 1]))) cursor += 2
    }
    if (identWord(tokens[cursor]) === 'array') cursor += 1
    while (tokens[cursor]?.value === '[') {
        cursor += 1
        if (tokens[cursor]?.value === ']') cursor += 1
    }
    return cursor
}

function skipTypedLiteral(tokens: SqlToken[], index: number): number {
    const word = identWord(tokens[index])
    if (!SQL_TYPED_LITERALS.has(word)) return index
    let cursor = skipSqlType(tokens, index)
    if (isStringToken(tokens[cursor])) cursor += 1
    else return index
    if (word === 'interval' && SQL_INTERVAL_FIELDS.has(identWord(tokens[cursor]))) {
        cursor += 1
        if (identWord(tokens[cursor]) === 'to' && SQL_INTERVAL_FIELDS.has(identWord(tokens[cursor + 1]))) cursor += 2
    }
    return cursor
}

export type SqlColumnRef = { relation: string; column: string; quoted: boolean; relationQuoted: boolean }

export function extractSqlColumnRefs(sql: string): SqlColumnRef[] {
    const refs: SqlColumnRef[] = []
    const tokens = tokenizeSql(sql)
    let index = 0
    let castDepth = 0
    let extractDepth = 0
    let dateFnDepth = 0
    const parenStack: Array<'cast' | 'extract' | 'datefn' | 'other'> = []
    while (index < tokens.length) {
        const token = tokens[index]
        if (token.value === '::') {
            index = skipSqlType(tokens, index + 1)
            continue
        }
        if (token.value === '(') {
            const prev = tokens[index - 1]
            const name = prev && prev.kind === 'ident' ? prev.value.toLowerCase() : ''
            if (name === 'cast') {
                parenStack.push('cast')
                castDepth += 1
            } else if (name === 'extract') {
                parenStack.push('extract')
                extractDepth += 1
            } else if (SQL_DATE_FUNCTIONS.has(name) && name !== 'extract') {
                parenStack.push('datefn')
                dateFnDepth += 1
            } else {
                parenStack.push('other')
            }
            index += 1
            continue
        }
        if (token.value === ')') {
            const kind = parenStack.pop()
            if (kind === 'cast') castDepth = Math.max(0, castDepth - 1)
            if (kind === 'extract') extractDepth = Math.max(0, extractDepth - 1)
            if (kind === 'datefn') dateFnDepth = Math.max(0, dateFnDepth - 1)
            index += 1
            continue
        }
        if (token.kind !== 'ident' && token.kind !== 'quoted') {
            index += 1
            continue
        }
        if (token.kind === 'ident' && SQL_STRING_PREFIXES.has(token.value.toLowerCase()) && isStringToken(tokens[index + 1])) {
            index += 2
            continue
        }
        const typedLiteral = skipTypedLiteral(tokens, index)
        if (typedLiteral > index) {
            index = typedLiteral
            continue
        }
        const parts = [token]
        let cursor = index + 1
        while (tokens[cursor]?.value === '.' && (tokens[cursor + 1]?.kind === 'ident' || tokens[cursor + 1]?.kind === 'quoted')) {
            parts.push(tokens[cursor + 1])
            cursor += 2
        }
        const next = tokens[cursor]
        const folded = parts.map(foldSqlIdent)
        const column = folded[folded.length - 1] || ''
        const columnToken = parts[parts.length - 1]
        const relationToken = parts.length > 1 ? parts[parts.length - 2] : undefined
        const bare = parts.length === 1 && parts[0].kind === 'ident' ? parts[0].value.toLowerCase() : ''
        if (next?.value === '(') {
            index = cursor
            continue
        }
        if (bare === 'as') {
            index = cursor
            if (castDepth > 0) index = skipSqlType(tokens, index)
            else if (tokens[index]?.kind === 'ident' || tokens[index]?.kind === 'quoted') index += 1
            continue
        }
        if (bare === 'at' && identWord(tokens[cursor]) === 'time' && identWord(tokens[cursor + 1]) === 'zone') {
            index = cursor + 2
            continue
        }
        if (
            extractDepth > 0 &&
            bare &&
            SQL_DATE_PARTS.has(bare) &&
            tokens[cursor]?.kind === 'ident' &&
            tokens[cursor].value.toLowerCase() === 'from'
        ) {
            index = cursor
            continue
        }
        if (dateFnDepth > 0 && bare && SQL_DATE_PARTS.has(bare) && tokens[cursor]?.value === ',') {
            index = cursor
            continue
        }
        if (!column || column === '*') {
            index = cursor
            continue
        }
        if (parts.length === 1 && parts[0].kind === 'ident' && SQL_NON_COLUMNS.has(bare)) {
            index = cursor
            continue
        }
        refs.push({
            relation: folded.length > 1 ? folded[folded.length - 2] : '',
            column,
            quoted: columnToken?.kind === 'quoted',
            relationQuoted: relationToken?.kind === 'quoted'
        })
        index = cursor
    }
    return refs
}

function lookupVisibleColumns(visibleColumns: Map<string, string[]>, relation: string, quoted = false): string[] | undefined {
    if (quoted) return visibleColumns.get(relation)
    if (visibleColumns.has(relation)) return visibleColumns.get(relation)
    const folded = relation.toLowerCase()
    for (const [name, columns] of visibleColumns) {
        if (name.toLowerCase() === folded) return columns
    }
    return undefined
}

function visibleHasColumn(columns: string[], column: string, quoted = false): boolean {
    if (quoted) return columns.includes(column)
    return columns.includes(column.toLowerCase())
}

function foldGrainPart(part: string): { value: string; quoted: boolean } {
    const trimmed = part.trim()
    if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
        return { value: trimmed.slice(1, -1).replace(/""/g, '"'), quoted: true }
    }
    return { value: trimmed.toLowerCase(), quoted: false }
}

export async function validateSqlFragments(document: ContractDocumentV1): Promise<ContractIssue[]> {
    const issues: ContractIssue[] = []
    const check = await loadReadOnlyCheck()
    const tryFragment = (sql: string, path: string) => {
        try {
            check(sql)
        } catch (error: any) {
            issues.push({
                path,
                code: 'sql',
                message: typeof error?.message === 'string' ? error.message : 'The SQL fragment is not a read-only expression.'
            })
        }
    }
    document.metrics.forEach((metric, index) => {
        if (metric.expression) tryFragment(`SELECT (${metric.expression}) AS v LIMIT 1`, `metrics[${index}].expression`)
        metric.filters.forEach((filter, filterIndex) => {
            if (filter) tryFragment(`SELECT 1 AS v WHERE (${filter}) LIMIT 1`, `metrics[${index}].filters[${filterIndex}]`)
        })
    })
    return issues
}

export function validateContractReferences(
    document: ContractDocumentV1,
    context: ContractGraphContext,
    catalog?: CatalogColumnLookup | null
): { issues: ContractIssue[]; unresolved: ContractIssue[] } {
    const issues: ContractIssue[] = []
    const unresolved: ContractIssue[] = []
    if (document.ownerId && !context.ownerIds.has(document.ownerId)) {
        issues.push({
            path: 'ownerId',
            code: 'unknown_owner',
            message: 'The contract owner is not an authorized person in this workspace.'
        })
    }
    const checkSpecialists = (ids: string[], path: string) => {
        ids.forEach((id, index) => {
            if (!context.specialistIds.has(id)) {
                issues.push({ path: `${path}[${index}]`, code: 'unknown_specialist', message: `Specialist ${id} is not on this harness.` })
            }
        })
    }
    document.terms.forEach((term, index) => checkSpecialists(term.specialistIds, `terms[${index}].specialistIds`))
    document.metrics.forEach((metric, index) => {
        checkSpecialists(metric.specialistIds, `metrics[${index}].specialistIds`)
        if (metric.ownerId && !context.ownerIds.has(metric.ownerId)) {
            issues.push({
                path: `metrics[${index}].ownerId`,
                code: 'unknown_owner',
                message: 'The metric owner is not an authorized person in this workspace.'
            })
        }
        if (metric.connectionAlias && !context.connectionAliases.has(metric.connectionAlias)) {
            issues.push({
                path: `metrics[${index}].connectionAlias`,
                code: 'unknown_connection',
                message: 'The connection alias does not match a harness binding.'
            })
        }
        const visibleColumns = new Map<string, string[]>()
        metric.relations.forEach((relation, relationIndex) => {
            const columns = catalog?.columnsFor(metric.connectionAlias, relation) ?? null
            if (!columns) {
                unresolved.push({
                    path: `metrics[${index}].relations[${relationIndex}]`,
                    code: 'unverified',
                    message: 'Catalog metadata cannot verify this relation yet.'
                })
                return
            }
            visibleColumns.set(relation.name, columns)
        })
        const checkGrainKey = (key: string, path: string) => {
            if (!key || visibleColumns.size === 0) return
            const separator = key.lastIndexOf('.')
            const relationName =
                separator > 0 ? foldGrainPart(key.slice(0, separator).split('.').pop() || '') : { value: '', quoted: false }
            const column = foldGrainPart(separator > 0 ? key.slice(separator + 1) : key)
            if (relationName.value) {
                const columns = lookupVisibleColumns(visibleColumns, relationName.value, relationName.quoted)
                if (!columns) {
                    issues.push({
                        path,
                        code: 'unknown_column',
                        message: `Relation ${relationName.value} is not a declared catalog relation.`
                    })
                    return
                }
                if (column.value && !visibleHasColumn(columns, column.value, column.quoted)) {
                    issues.push({
                        path,
                        code: 'unknown_column',
                        message: `Column ${column.value} is not visible on the catalog relation.`
                    })
                }
                return
            }
            const matches = [...visibleColumns.values()].some((columns) => visibleHasColumn(columns, column.value, column.quoted))
            if (!matches) {
                issues.push({
                    path,
                    code: 'unknown_column',
                    message: `Column ${column.value} is not visible on the catalog relation.`
                })
            }
        }
        metric.grain.entityKeys.forEach((key, keyIndex) => checkGrainKey(key, `metrics[${index}].grain.entityKeys[${keyIndex}]`))
        metric.grain.dimensions.forEach((key, keyIndex) => checkGrainKey(key, `metrics[${index}].grain.dimensions[${keyIndex}]`))
        const checkSqlColumns = (sql: string, path: string) => {
            if (!sql) return
            for (const ref of extractSqlColumnRefs(sql)) {
                if (ref.relation) {
                    const columns = lookupVisibleColumns(visibleColumns, ref.relation, ref.relationQuoted)
                    if (!columns) {
                        const named = metric.relations.some((relation) =>
                            ref.relationQuoted ? relation.name === ref.relation : relation.name.toLowerCase() === ref.relation.toLowerCase()
                        )
                        if (named || visibleColumns.size === 0) {
                            unresolved.push({
                                path,
                                code: 'unverified',
                                message: 'Catalog metadata cannot verify this column yet.'
                            })
                        } else {
                            issues.push({
                                path,
                                code: 'unknown_column',
                                message: `Column ${ref.relation}.${ref.column} is not visible on the catalog relation.`
                            })
                        }
                        continue
                    }
                    if (!visibleHasColumn(columns, ref.column, ref.quoted)) {
                        issues.push({
                            path,
                            code: 'unknown_column',
                            message: `Column ${ref.column} is not visible on the catalog relation.`
                        })
                    }
                    continue
                }
                if (visibleColumns.size === 0) {
                    unresolved.push({
                        path,
                        code: 'unverified',
                        message: 'Catalog metadata cannot verify this column yet.'
                    })
                    continue
                }
                const matches = [...visibleColumns.values()].some((columns) => visibleHasColumn(columns, ref.column, ref.quoted))
                if (!matches) {
                    issues.push({
                        path,
                        code: 'unknown_column',
                        message: `Column ${ref.column} is not visible on the catalog relation.`
                    })
                }
            }
        }
        checkSqlColumns(metric.expression, `metrics[${index}].expression`)
        metric.filters.forEach((filter, filterIndex) => checkSqlColumns(filter, `metrics[${index}].filters[${filterIndex}]`))
    })
    document.joins.forEach((join, index) => {
        checkSpecialists(join.specialistIds, `joins[${index}].specialistIds`)
        if (join.ownerId && !context.ownerIds.has(join.ownerId)) {
            issues.push({
                path: `joins[${index}].ownerId`,
                code: 'unknown_owner',
                message: 'The join owner is not an authorized person in this workspace.'
            })
        }
        if (join.connectionAlias && !context.connectionAliases.has(join.connectionAlias)) {
            issues.push({
                path: `joins[${index}].connectionAlias`,
                code: 'unknown_connection',
                message: 'The connection alias does not match a harness binding.'
            })
        }
        for (const side of ['left', 'right'] as const) {
            const columns = catalog?.columnsFor(join.connectionAlias, join[side]) ?? null
            if (!columns) {
                unresolved.push({
                    path: `joins[${index}].${side}`,
                    code: 'unverified',
                    message: 'Catalog metadata cannot verify this relation yet.'
                })
                continue
            }
            join.keys.forEach((pair, pairIndex) => {
                const column = pair[side]
                if (column && !hasJoinColumn(columns, column)) {
                    issues.push({
                        path: `joins[${index}].keys[${pairIndex}].${side}`,
                        code: 'unknown_column',
                        message: `Column ${column} is not visible on the catalog relation.`
                    })
                }
            })
        }
    })
    return { issues, unresolved }
}

export function assertNoIssues(issues: ContractIssue[], status = 422): void {
    if (!issues.length) return
    fail(
        status,
        'QL_CONTRACT_INVALID',
        issues[0].message,
        issues.map((issue) => ({ path: issue.path, code: issue.code }))
    )
}

export function emptyContract(ownerId: string): ContractDocumentV1 {
    return { schemaVersion: 1, ownerId, terms: [], metrics: [], joins: [] }
}

export function diffContracts(before: ContractDocumentV1 | null, after: ContractDocumentV1 | null) {
    const changes: Array<{ kind: string; id: string; field: string; before: unknown; after: unknown }> = []
    const left = before || emptyContract('')
    const right = after || emptyContract('')
    if (left.ownerId !== right.ownerId)
        changes.push({ kind: 'document', id: '', field: 'ownerId', before: left.ownerId, after: right.ownerId })
    const compareItems = (kind: 'terms' | 'metrics' | 'joins', fields: string[]) => {
        const prev = new Map((left[kind] as Array<Record<string, unknown>>).map((item) => [String(item.id), item]))
        const next = new Map((right[kind] as Array<Record<string, unknown>>).map((item) => [String(item.id), item]))
        for (const id of new Set([...prev.keys(), ...next.keys()])) {
            const a = prev.get(id)
            const b = next.get(id)
            if (!a) {
                changes.push({ kind, id, field: '*', before: null, after: b })
                continue
            }
            if (!b) {
                changes.push({ kind, id, field: '*', before: a, after: null })
                continue
            }
            for (const field of fields) {
                if (JSON.stringify(a[field]) !== JSON.stringify(b[field])) {
                    changes.push({ kind, id, field, before: a[field], after: b[field] })
                }
            }
        }
    }
    compareItems('terms', ['label', 'definition', 'specialistIds', 'metricIds'])
    compareItems('metrics', [
        'label',
        'definition',
        'ownerId',
        'specialistIds',
        'dialect',
        'connectionAlias',
        'relations',
        'expression',
        'filters',
        'grain',
        'unit',
        'nullPolicy',
        'allowedJoinIds'
    ])
    compareItems('joins', ['connectionAlias', 'specialistIds', 'keys', 'joinTypes', 'cardinality', 'left', 'right', 'ownerId'])
    return changes
}
