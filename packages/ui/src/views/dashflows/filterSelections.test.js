import {
    descriptorParamSpec,
    rangeBoundaryParamSpec,
    pruneFilters,
    cardView,
    resolveCardSnapshot,
    setFilterValue
} from './filterSelections'

const region = {
    id: 'region',
    label: 'Region',
    scope: 'dashboard',
    kind: 'value',
    type: 'text',
    defaultValue: 'ALL',
    affectedCardIds: ['a']
}
const local = { ...region, id: 'local', scope: 'card', paramName: 'region', overrides: { value: 'region' } }
test('an explicit card default stays an override until following is requested', () => {
    const next = setFilterValue([region, local], { selections: { region: 'EMEA' }, cardOverrides: {} }, local, 'ALL')
    expect(next.cardOverrides).toEqual({ a: { region: 'ALL' } })
    expect(setFilterValue([region, local], next, local, undefined, true).cardOverrides).toEqual({})
})
test('descriptor specs copy typed values and independent day constraints', () => {
    expect(descriptorParamSpec({ ...region, type: 'bool', defaultValue: false, allowedValues: [true, false] })).toMatchObject({
        default: false,
        allowedValues: [true, false]
    })
    const d = {
        defaultValue: { start: '2026-01-01', end: '2026-12-31' },
        range: { start: { required: true, min: '2026-01-01' }, end: { max: '2026-12-31', allowedValues: ['2026-12-31'] } }
    }
    expect(rangeBoundaryParamSpec(d, 'start')).toMatchObject({ name: 'start', min: '2026-01-01', required: true })
    expect(rangeBoundaryParamSpec(d, 'end')).toMatchObject({ name: 'end', max: '2026-12-31', allowedValues: ['2026-12-31'] })
})
test('a pending result keeps the applied rows and labels; unaffected cards remain default', () => {
    const result = { cardId: 'a', rows: [{ total: 7 }] }
    const view = {
        descriptors: [region],
        selections: { region: 'APAC' },
        cardOverrides: {},
        cards: { a: { status: 'ok', result, effective: [{ label: 'Region', display: 'EMEA' }] } },
        pending: ['a'],
        pendingLabels: { a: [{ label: 'Region', display: 'APAC' }] }
    }
    expect(cardView({ id: 'a' }, view)).toMatchObject({ state: 'loading', labels: [{ label: 'Region', display: 'EMEA' }] })
    expect(resolveCardSnapshot({ id: 'a' }, { rows: [] }, view)).toBe(result)
    expect(cardView({ id: 'b' }, view).state).toBe('default')
})
test('removed and replaced sources remove dangling targets and dependent filters', () => {
    const previous = {
        cards: [{ id: 'a', source: 'old' }],
        filters: [
            { id: 'r', targets: [{ cardId: 'a', param: 'region' }] },
            { id: 'c', dependsOn: 'r', targets: [{ cardId: 'a', param: 'child' }] }
        ]
    }
    expect(pruneFilters({ ...previous, cards: [{ id: 'a', source: 'next' }] }, previous).filters).toEqual([])
})

test.each(['default', 'loading', 'ok', 'cached', 'empty', 'failed', 'unavailable'])(
    'cardView and displayed snapshot agree for %s',
    (kind) => {
        const base = { rows: [{ total: 'published' }] },
            result = { rows: [{ total: 'filtered' }] }
        const state = {
            descriptors: [region],
            selections: { region: 'APAC' },
            cardOverrides: {},
            cards:
                kind === 'default'
                    ? {}
                    : {
                          a: {
                              status: kind === 'cached' ? 'ok' : kind === 'loading' || kind === 'failed' ? 'ok' : kind,
                              cached: kind === 'cached',
                              result,
                              effective: [{ label: 'Region', display: 'APAC' }]
                          }
                      },
            pending: kind === 'loading' ? ['a'] : [],
            failed: kind === 'failed' ? { a: true } : {}
        }
        expect(cardView({ id: 'a' }, state).state).toBe(kind)
        expect(resolveCardSnapshot({ id: 'a' }, base, state)).toBe(kind === 'default' || kind === 'unavailable' ? base : result)
        expect(cardView({ id: 'unaffected' }, state).state).toBe('default')
    }
)

test('a retested source that keeps its name keeps its filters', () => {
    const previous = {
        cards: [{ id: 'a', source: 'sales', hash: 'old' }],
        filters: [{ id: 'r', targets: [{ cardId: 'a', param: 'region' }] }]
    }
    expect(pruneFilters({ ...previous, cards: [{ id: 'a', source: 'sales', hash: 'new' }] }, previous).filters).toEqual(previous.filters)
})
