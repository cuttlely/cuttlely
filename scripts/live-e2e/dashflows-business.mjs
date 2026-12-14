// Run against a local UI build. Every API response comes from a synthetic fixture.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    headless: true,
    args: ['--no-sandbox']
})
const page = await browser.newPage({ viewport: { width: 1480, height: 1024 } })
const errors = []
const proposals = []
page.setDefaultTimeout(12000)
page.on('pageerror', (e) => errors.push(e.message))
const source = {
    key: 'totals',
    name: 'Totals',
    specialist: 'sales',
    params: [],
    hash: 'a'.repeat(64),
    columns: [
        { name: 'amount', type: 'numeric' },
        { name: 'region', type: 'text' }
    ]
}
const views = [
    'waterfall',
    'treemap',
    'pareto',
    'calendar',
    'heatmap',
    'cohort',
    'small',
    'sankey',
    'bubble',
    'correlation',
    'distribution',
    'map'
]
const cards = views.map((view, i) => ({
    id: 'viz-' + i,
    x: 0,
    y: 0,
    source: source.key,
    hash: source.hash,
    params: {},
    kind: i === 3 ? 'trend' : i >= 4 && i <= 7 ? 'stacked' : i === 8 || i === 9 ? 'scatter' : 'bar',
    title: view,
    view,
    labelField: i === 3 ? 'date' : i === 8 || i === 9 ? 'units' : 'region',
    seriesField: i >= 4 && i <= 7 ? 'segment' : undefined,
    valueField: 'amount',
    scope: 'Synthetic totals'
}))
const rows = ['Canada', 'Italy', 'Japan'].map((region, i) => ({
    region,
    segment: ['One', 'Two', 'One'][i],
    amount: [120, 55, 100][i],
    units: i + 1,
    date: '2026-01-0' + (i + 1)
}))
const demo = {
    id: 'demo',
    revision: 1,
    definition: { title: 'Revenue review', theme: 'cuttlely', intervalSeconds: 0, harness: 'Analyst', cards },
    snapshot: { id: 'snapshot', cards: cards.map((c) => ({ cardId: c.id, rows, source: {} })) }
}
await page.addInitScript(() => {
    localStorage.setItem('isAuthenticated', 'true')
    localStorage.setItem('isGlobal', 'true')
    localStorage.setItem(
        'user',
        JSON.stringify({
            id: 'synthetic',
            name: 'Designer',
            activeWorkspaceId: 'team',
            activeOrganizationId: 'org',
            assignedWorkspaces: [{ id: 'team', name: 'Demo' }]
        })
    )
    localStorage.setItem('permissions', JSON.stringify(['chatflows:view', 'chatflows:update']))
})
await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url()).pathname
    let json = {}
    if (url.endsWith('/settings')) json = { PLATFORM_TYPE: 'open-source', DASH_FLOWS: true }
    if (url.endsWith('/authentication-settings')) json = { recovery: { available: true } }
    if (url.endsWith('/dashflows/demo')) json = demo
    if (url.endsWith('/dashflows')) json = [demo]
    if (url.endsWith('/dashflows/sources')) json = [{ name: 'Analyst' }]
    if (url.endsWith('/dashflows/sources/Analyst')) json = { sources: [source] }
    if (url.endsWith('/proposal')) {
        const body = route.request().postDataJSON()
        proposals.push(body)
        if (body.mode === 'brief') json = { indices: [0, 1] }
        else
            json = {
                definition: { ...demo.definition, cards: [{ ...cards[0], view: undefined }] },
                schemas: [],
                previews: [{ cardId: cards[0].id, count: 3, rows }]
            }
    }
    return route.fulfill({ json })
})
const button = (name) => page.getByRole('button', { name, exact: true })
try {
    await page.goto('http://127.0.0.1:' + (process.env.DASHFLOW_UI_PORT || 4256) + '/dashflows/demo')
    await page.locator('[role=img] svg').nth(11).waitFor()
    assert.equal(await page.locator('.df-card [role=alert]').count(), 0)
    await button('Review insights').click()
    await page.getByText('Data checks · 12 of 12 cards need review').click()
    await page.getByText('Source date unavailable.', { exact: false }).first().waitFor()
    await button('Find insights').click()
    await button('Show all').waitFor()
    assert.equal(await page.locator('.df-brief section').count(), 2)
    const download = page.waitForEvent('download')
    await button('PowerPoint').click()
    assert.equal((await download).suggestedFilename(), 'Dashboard-brief.pptx')
    await button('Close').click()
    await button('Present').click()
    await button('Exit presentation').click()
    await button('+ Page').click()
    await page.getByLabel('Page name').fill('Details')
    await button('Create page').click()
    await button('Reuse cards').click()
    await page.getByRole('combobox', { name: 'Dashboard template' }).click()
    await page.getByRole('option', { name: /Revenue review/ }).click()
    await page.getByRole('checkbox', { name: 'waterfall' }).check()
    await button('Copy 1 cards').click()
    await button('Undo').click()
    await button('+ Page').click()
    await page.getByLabel('Page name').fill('Details')
    await button('Create page').click()
    await button('Guide me').click()
    await page.getByText('Start from a spreadsheet, PDF or screenshot').click()
    await page.locator('[role=dialog] input[type=file]').setInputFiles({
        name: 'review.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('region,amount\nPrivateExample,345\n')
    })
    await page.getByText(/amount \(numeric\)/).waitFor()
    await button('Weekly business review').click()
    await page.getByLabel('What should we measure?').fill('Regional sales')
    await button('Review my request').click()
    await button('Suggest dashboard').click()
    await button('Use editable draft').click()
    assert.match(proposals.at(-1).question, /Regional sales/)
    assert.match(proposals.at(-1).question, /region, amount/)
    assert.doesNotMatch(JSON.stringify(proposals), /PrivateExample|345/)
    await button('View dashboard').click()
    await button('Details').waitFor()
    await button('Undo').click()
    await button('Redo').click()
    await button('Details').waitFor()
    await page.reload()
    await button('Recover draft').click()
    await button('Details').waitFor()
    assert.deepEqual(errors, [])
    process.stdout.write(
        'Passed 12 business charts, brief, PowerPoint, presentation, page creation, guided AI preview, card reuse, local CSV reference, undo/redo and recovery.\n'
    )
} catch (e) {
    process.stderr.write(JSON.stringify(errors))
    throw e
} finally {
    await browser.close()
}
