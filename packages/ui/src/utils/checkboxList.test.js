import {
    filterChoices,
    missingNames,
    reconcileNames,
    relationChoices,
    relationNameKey,
    savedValue,
    selectedNames,
    selectionSummary,
    splitOptions,
    toggleName
} from './checkboxList'

const choices = [
    { name: 'public.monthly_sales', label: 'public.monthly_sales', description: 'materialized view · 6 columns · Shop sales per month' },
    { name: 'public.account_balances', label: 'public.account_balances', description: 'view · 6 columns · What each account owes' },
    { name: 'public.stores', label: 'public.stores', description: 'table · 4 columns · Bakery shops' }
]

describe('checkbox list', () => {
    it('reads the saved JSON array and treats anything else as no selection', () => {
        expect(selectedNames('["public.stores"]')).toEqual(['public.stores'])
        expect(selectedNames('')).toEqual([])
        expect(selectedNames('choose an option')).toEqual([])
        expect(selectedNames('not json')).toEqual([])
        expect(selectedNames(['public.stores', 3])).toEqual(['public.stores'])
    })

    it('saves an empty selection as an empty string', () => {
        expect(savedValue([])).toBe('')
        expect(savedValue(['public.stores'])).toBe('["public.stores"]')
    })

    it('keeps load method messages apart from choices', () => {
        const { choices: picked, messages } = splitOptions([...choices, { name: 'error', label: 'Could not list tables and views' }])
        expect(picked).toHaveLength(3)
        expect(messages).toEqual([{ name: 'error', label: 'Could not list tables and views' }])
    })

    it('toggles in list order and keeps a saved name the list no longer has', () => {
        expect(toggleName([], choices, 'public.stores')).toEqual(['public.stores'])
        expect(toggleName(['public.stores'], choices, 'public.monthly_sales')).toEqual(['public.monthly_sales', 'public.stores'])
        expect(toggleName(['public.stores', 'public.gone'], choices, 'public.stores')).toEqual(['public.gone'])
        expect(missingNames(['public.gone', 'public.stores'], choices)).toEqual(['public.gone'])
    })

    it('filters on the name, the kind and the comment', () => {
        expect(filterChoices(choices, 'view').map((option) => option.name)).toEqual(['public.monthly_sales', 'public.account_balances'])
        expect(filterChoices(choices, 'SHOPS').map((option) => option.name)).toEqual(['public.stores'])
        expect(filterChoices(choices, ' ')).toBe(choices)
    })

    it('says what an empty selection means', () => {
        expect(selectionSummary([], choices)).toMatch(/every table/)
        expect(selectionSummary(['public.stores'], choices)).toBe('1 of 3 ticked. Queries that read anything else are refused.')
    })

    it('matches PostgreSQL quoted spellings without a false missing entry or duplicate selection', () => {
        const listed = [{ name: 'external_source__gainsight."user"' }, { name: 'public.stores' }]
        const saved = ['external_source__gainsight.user', '"external_source__gainsight"."user"']
        expect(missingNames(saved, listed)).toEqual([])
        expect(reconcileNames(saved, listed)).toEqual(['external_source__gainsight."user"'])
        expect(toggleName(saved, listed, listed[0].name)).toEqual([])
        expect(toggleName([], listed, 'external_source__gainsight.user')).toEqual([listed[0].name])
        expect(selectionSummary(saved, listed)).toBe('1 of 2 ticked. Queries that read anything else are refused.')
        const refreshed = reconcileNames(selectedNames(savedValue(reconcileNames(saved, listed))), [
            { name: '"external_source__gainsight".user' }
        ])
        expect(refreshed).toEqual(['"external_source__gainsight".user'])
    })

    it('preserves meaningful case, quoted dots, embedded quotes and identifier boundaries', () => {
        for (const [first, second] of [
            ['PUBLIC.USER', '"public"."user"'],
            ['PUBLIC.Ä', '"public"."Ä"'],
            ['"Schema.With.Dot"."say""hi"', '"Schema.With.Dot"."say""hi"']
        ]) {
            expect(relationNameKey(first)).toBe(relationNameKey(second))
        }
        for (const [first, second] of [
            ['public.user', 'public."User"'],
            ['"Public".user', 'public.user'],
            ['"a.b".c', 'a."b.c"'],
            ['"a,b".c', 'a."b,c"'],
            ['public."say""hi"', 'public."sayhi"'],
            ['public."Ä"', 'public."ä"'],
            ['public.Ä', 'public.ä']
        ]) {
            expect(relationNameKey(first)).not.toBe(relationNameKey(second))
        }
    })

    it('reconciles SQL whitespace outside identifiers while retaining whitespace inside quotes', () => {
        const listed = [{ name: 'public."user"' }, { name: '" public "." user "' }, { name: '"a . b"."say ""hi"" "' }]
        const saved = [
            ' public.user ',
            'public . user',
            '\t"public"\r\n.\f"user"\v',
            ' " public " . " user " ',
            ' "a . b" . "say ""hi"" " '
        ]
        expect(reconcileNames(saved, listed)).toEqual(listed.map((choice) => choice.name))
        expect(missingNames(saved, listed)).toEqual([])
        expect(selectionSummary(saved, listed)).toBe('3 of 3 ticked. Queries that read anything else are refused.')
        expect(relationNameKey(' public . "User" ')).not.toBe(relationNameKey('public.user'))
        const malformed = ['public .', 'pub lic.user', 'public..user', 'public . "unfinished']
        expect(reconcileNames(malformed, listed)).toEqual(malformed)
        expect(missingNames(malformed, listed)).toEqual(malformed)
    })

    it('retains genuinely missing and unrecognized selections, including an empty discovery', () => {
        const saved = ['public."User"', 'public.gone', 'unrecognized saved selection']
        expect(reconcileNames(saved, [{ name: 'public."user"' }])).toEqual(saved)
        expect(missingNames(saved, [{ name: 'public."user"' }])).toEqual(saved)
        expect(reconcileNames(saved, [])).toEqual(saved)
        expect(toggleName(saved, [], 'public.gone')).toEqual(['public."User"', 'unrecognized saved selection'])
        expect(selectionSummary(saved, [])).toBe(
            '0 of 0 ticked. 3 saved selections not listed; kept until unticked. Queries that read anything else are refused.'
        )
    })

    it('deduplicates PostgreSQL choices separately from generic dropdown options', () => {
        const listed = [{ name: 'public.user' }, { name: '"public"."user"' }, { name: 'public."User"' }]
        expect(splitOptions(listed).choices).toEqual(listed)
        expect(relationChoices(listed)).toEqual([listed[0], listed[2]])
        expect(reconcileNames([...listed.map((option) => option.name), 'public.gone'], listed)).toEqual([
            'public.user',
            'public."User"',
            'public.gone'
        ])
        expect(
            selectionSummary(
                listed.map((option) => option.name),
                listed
            )
        ).toBe('2 of 2 ticked. Queries that read anything else are refused.')
    })
})
