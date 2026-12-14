import { readDataset, defaultsFor, fileCards, inferData } from './upload'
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
