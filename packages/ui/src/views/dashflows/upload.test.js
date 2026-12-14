import { reviewDesign, reviewScope, suggestedReview } from './fileReviews'
import { plainAmount, readDataset, defaultsFor, fileCards, inferData } from './upload'
import { utils, write } from 'xlsx'
const csv = (text) => readDataset({ name: 'data.csv', size: text.length, text: async () => text })
it('imports quoted CSV, preserving IDs, missing observations and exact amounts', async () => {
    const file = await csv(
        '\ufeffCode,Region,Annual Revenue,Date\r\n001,"North, east",20.01,2026-01-01\r\n002,"Multi\nline",0,2026-01-02\r\n003,"A ""test""",,2026-01-03'
    )
    const { columns, rows } = file.select()
    expect(rows[2]).toEqual(['003', 'A "test"', null, '2026-01-03'])
    expect(rows[1][2]).toEqual('0')
    const cfg = defaultsFor(columns)
    expect(cfg).toMatchObject({ operation: 'SUM', measure: 'annual_revenue', group: 'region', date: 'date' })
    const cards = fileCards(cfg, { key: 'file', hash: 'hash' })
    expect(cards.map((c) => c.kind)).toEqual(['metric', 'metric', 'bar', 'trend', 'table'])
    expect(cards[2].aggregateSql).toContain('GROUP BY region')
})
it('reads JSON with missing fields as null and rejects nested data', async () => {
    const read = (text) => readDataset({ name: 'input.json', size: text.length, text: async () => text })
    expect((await read('[{"code":"A"},{"code":"B","acv":4}]')).select().rows).toEqual([
        ['A', null],
        ['B', '4']
    ])
    await expect(read('[{"a":[1]}]')).rejects.toThrow(/flat/)
})
it('switches visible sheets and refuses formulas', async () => {
    const wb = utils.book_new()
    for (const name of ['Summary', 'Detail', 'Calculation'])
        utils.book_append_sheet(
            wb,
            utils.aoa_to_sheet([
                ['Category', 'Units'],
                [name, 2]
            ]),
            name
        )
    wb.Sheets.Calculation.B2.f = '1+1'
    const bytes = write(wb, { type: 'array', bookType: 'xlsx' })
    const file = await readDataset({ name: 'data.xlsx', size: bytes.byteLength, arrayBuffer: async () => bytes })
    expect(file.select('Detail').rows).toEqual([['Detail', '2']])
    expect(() => file.select('Calculation')).toThrow(/formulas/)
})
it('refuses silent truncation, malformed quotes and duplicate headings', async () => {
    await expect(csv('a,a\n1,2')).rejects.toThrow(/unique/)
    await expect(csv('a,b\n"broken,b')).rejects.toThrow(/quoted/)
    expect(() => inferData([['name'], ...Array(5001).fill(['test'])])).toThrow(/5,000/)
})

it('keeps forecast and realized churn separate and does not sum churn rates', () => {
    const { columns } = inferData([
        ['Churn rate', 'Forecast churn', 'Actual churn', 'Renewal date', 'Churn date', 'Churn reason', 'Region'],
        ['0.2', '12000', '500', '2026-06-01', '2026-06-04', 'Cost', 'West']
    ])
    expect(suggestedReview(columns)).toBe('forecast')
    expect(reviewDesign(columns, 'forecast')).toMatchObject({
        measure: 'forecast_churn',
        date: 'renewal_date',
        group: 'churn_reason',
        additional: ['region']
    })
    expect(reviewDesign(columns, 'actual')).toMatchObject({ measure: 'actual_churn', date: 'churn_date' })
    expect(suggestedReview(columns.slice(0, 1))).toBe('churn')
    expect(reviewDesign(columns.slice(0, 1), 'forecast').operation).toBe('COUNT')
})
it('selects pipeline stages explicitly without inflating or silently deduplicating results', () => {
    const data = inferData([
        ['Opportunity ID', 'Stage', 'ACV', 'Currency', 'Owner'],
        ['a', 'Proposal', '123', 'USD', 'Al'],
        ['a', 'Lost', '999', 'EUR', 'Jo']
    ])
    expect(suggestedReview(data.columns)).toBe('pipeline')
    expect(reviewDesign(data.columns, 'pipeline')).toMatchObject({ filter: 'stage', measure: 'acv', group: 'stage', additional: ['owner'] })
    expect(reviewScope(data, 'stage', null)).toMatchObject({ mixed: true, duplicates: true })
    expect(reviewScope(data, 'stage', ['Proposal'])).toMatchObject({ rows: [data.rows[0]], mixed: false, duplicates: false })
    expect(reviewScope(data, 'stage', []).rows).toEqual([])
})
it('builds independent editable cards with only deterministic expressions', () => {
    const specs = [
        { measure: 'forecast_churn', group: 'region', operation: 'SUM', chart: 'bar' },
        { measure: 'acv', group: 'stage', operation: 'MEDIAN', chart: 'bar' }
    ]
    const result = fileCards({ specs }, { key: 'fixture', hash: 'checked' })
    expect(result[0].aggregateSql).toBe('SELECT region, SUM(forecast_churn) AS result_forecast_churn FROM source GROUP BY region')
    expect(result[1].aggregateSql).toContain('MEDIAN(acv) AS result_acv FROM source GROUP BY stage')
    expect(result[2].kind).toBe('table')
})

it('reads dollar amounts without rounding or reformatting account IDs', () => {
    const table = inferData([
        ['ACV', 'Deal ID'],
        ['$4,520,020.95', '0005'],
        ['-$123.46', '0004']
    ])
    expect(table.columns.map((c) => c.type)).toEqual(['numeric', 'text'])
    expect(plainAmount(table.rows[0][0])).toBe('4520020.95')
    expect(plainAmount(table.rows[1][0])).toBe('-123.46')
    expect(plainAmount('5,12')).toBe('5,12')
    expect(plainAmount(null)).toBeNull()
})
