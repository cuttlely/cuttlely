// Chromium walkthrough. All API traffic stays inside the synthetic fixture.
// Set GRASP_WALKTHROUGH to a local directory to record the same journey.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright'

const output = process.env.GRASP_WALKTHROUGH
if (output) await mkdir(output, { recursive: true })
const [width, height] = (process.env.DASHFLOW_VIEWPORT || '1440x900').split('x').map(Number)
if (!Number.isInteger(width) || !Number.isInteger(height) || width < 320 || height < 320) {
    console.error('DASHFLOW_VIEWPORT must be WIDTHxHEIGHT with integer dimensions of at least 320 pixels.')
    process.exit(1)
}
const size = { width, height }
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox'] })
const context = await browser.newContext({ viewport: size, ...(output ? { recordVideo: { dir: output, size } } : {}) })
const page = await context.newPage()
page.setDefaultTimeout(12000)
const timeline = []
const start = performance.now()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
const wait = async (ms) => {
    if (output) await page.waitForTimeout(ms)
}
async function beat(id, text, hold = 1900) {
    if (!output) return
    timeline.push({ id, text, time: (performance.now() - start) / 1000 })
    await wait(700)
    await page.screenshot({ path: output + '/' + id + '.png' })
    await wait(hold - 700)
}
async function click(locator) {
    if (output) {
        await locator.scrollIntoViewIfNeeded()
        await locator.hover()
        await wait(440)
    }
    await locator.click()
}
async function assertShapeFits(page) {
    const content = page.locator('.df-file .MuiDialogContent-root')
    const area = await content.evaluate((el) => ({
        bottom: el.getBoundingClientRect().bottom,
        scrollTop: el.scrollTop,
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth
    }))
    assert.equal(area.scrollTop, 0)
    assert.ok(area.scrollWidth <= area.clientWidth, 'Shape dialog scrolls sideways')
    const selects = page.getByTestId('df-file-layout').locator('select')
    assert.ok((await selects.count()) > 0)
    for (const box of await selects.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().bottom)))
        assert.ok(box <= area.bottom + 0.5, 'A Suggested layout control is below the fold')
    assert.ok(await page.getByText('Column type', { exact: true }).first().isVisible())
}
const button = (name) => page.getByRole('button', { name, exact: true })
await page.addInitScript(() => {
    localStorage.setItem('isAuthenticated', 'true')
    localStorage.setItem('isDarkMode', 'true')
    localStorage.setItem('isGlobal', 'true')
    localStorage.setItem('permissions', JSON.stringify(['chatflows:view', 'chatflows:update']))
    localStorage.setItem(
        'user',
        JSON.stringify({
            id: 'designer',
            name: 'Designer',
            activeWorkspaceId: 'team',
            activeOrganizationId: 'org',
            assignedWorkspaces: [{ id: 'team', name: 'Studio' }]
        })
    )
    document.addEventListener('pointerdown', (event) => {
        const ring = document.createElement('span')
        ring.style.cssText =
            'pointer-events:none;position:fixed;z-index:99999;width:30px;height:30px;border:3px solid #96ede0;border-radius:50%;left:' +
            (event.clientX - 15) +
            'px;top:' +
            (event.clientY - 15) +
            'px'
        document.body.append(ring)
        ring.animate([{ transform: 'scale(.5)' }, { transform: 'scale(2.5)', opacity: 0 }], { duration: 540 }).finished.then(() =>
            ring.remove()
        )
    })
})
const baseUrl = 'http://127.0.0.1:' + (process.env.DASHFLOW_UI_PORT || 4256) + '/dashflows'
const mod = await import('../../packages/harness/dashflows.mjs')
const math = await import('../../packages/harness/dashflow-aggregate.mjs')
const { parseFileData, fileSource, fileSnapshot, fileHash, previewFileCards } = await import(
    '../../packages/server/src/services/dashflows/uploadedData.ts'
)
const store = mod.openSqliteDashStore(':memory:')
let file, board
const writes = []
const workspace = 'team',
    owner = 'designer'
const sample =
    'Date,Region,Sales,Internal\n2026-01-01,Americas,1000.75,sample-key\n2026-01-01,Europe,630,sample-key\n2026-02-01,Europe,1900,sample-key\n2026-03-01,Asia Pacific,2500,sample-key\n2026-04-01,Americas,2400.25,sample-key\n2026-04-01,Europe,800,sample-key'
await page.route('**/api/v1/**', async (route) => {
    try {
        const request = route.request()
        const endpoint = new URL(request.url()).pathname.split('/api/v1')[1]
        let json = {}
        if (endpoint === '/assistants/components/chatmodels')
            json = [
                {
                    category: 'Chat Models',
                    name: 'fixtureChat',
                    label: 'Sample provider',
                    credential: { credentialNames: ['localKey'] },
                    inputs: [{ name: 'modelName', default: 'model-one' }]
                }
            ]
        if (endpoint === '/credentials') json = [{ id: 'example', name: 'Demo access', credentialName: 'localKey' }]
        if (endpoint === '/settings') json = { PLATFORM_TYPE: 'open-source', DASH_FLOWS: true }
        if (endpoint === '/authentication-settings') json = { recovery: { available: true } }
        if (endpoint === '/dashflows/sources') json = []
        if (endpoint === '/dashflows/uploads')
            json = file ? [{ id: file.id, title: file.title, importedAt: file.importedAt, rowCount: 6 }] : []
        if (endpoint === '/dashflows') json = await store.list(workspace, owner)
        if (endpoint.startsWith('/dashflows/sources/')) json = { sources: [fileSource(file).item] }
        if (endpoint === '/dashflows/' + board?.id && board) json = await store.get(board.id, workspace)
        if (request.method() === 'POST') {
            assert.doesNotMatch(request.postData() || '', /sample-key/)
            writes.push(endpoint)
            const data = request.postDataJSON()
            if (endpoint === '/dashflows/uploads/design') {
                assert.deepEqual(data.model, { nodeName: 'fixtureChat', credential: 'example', modelName: 'model-one' })
                assert.deepEqual(Object.keys(data).sort(), ['columns', 'model', 'question'])
                assert.doesNotMatch(request.postData(), /Americas|Europe|internal|1900/i)
                json = {
                    title: 'Median sales',
                    cards: [
                        { measure: 'sales', group: 'region', operation: 'MEDIAN', chart: 'bar' },
                        { measure: 'sales', group: null, operation: 'SUM', chart: 'metric' }
                    ]
                }
            } else if (endpoint === '/dashflows/uploads/preview') {
                json = previewFileCards(data, mod, math)
            } else if (endpoint === '/dashflows/uploads') {
                const content = JSON.stringify(parseFileData(data))
                const next = {
                    id: '12345678-1234-1234-1234-123456789abc',
                    title: data.title || 'Review',
                    content,
                    hash: fileHash(content),
                    importedAt: new Date().toISOString()
                }
                file = next
                json = fileSource(next).item
            } else if (endpoint === '/dashflows') {
                board = json = await store.save(null, workspace, owner, data.definition)
            } else if (endpoint === '/dashflows/' + board?.id + '/refresh') {
                const claim = await store.claim(board.id, workspace)
                const snapshot = fileSnapshot(claim.definition, fileSource(file), mod, math)
                await store.settle(board.id, workspace, claim, snapshot, null)
                json = { refreshing: false }
            } else throw new Error('Unexpected write: ' + endpoint)
        }
        await route.fulfill({ json })
    } catch (e) {
        errors.push(e.message)
        await route.fulfill({ status: 422, json: { message: e.message } })
    }
})
try {
    await page.goto(baseUrl + '?advanced=1')
    await button('Use my data').waitFor()
    await beat('launch', 'Choose Use my data to get started without a harness.', 2500)
    await click(button('Use my data'))
    await beat('drop', 'Drop a file or browse your computer. CSV, Excel and JSON work here.', 3100)
    await page.getByLabel('Data file').setInputFiles({ name: 'Quarterly sales.csv', mimeType: 'text/csv', buffer: Buffer.from(sample) })
    await page.getByLabel('Type for Internal').waitFor()
    await assertShapeFits(page)
    await beat('fields', 'Check the suggested types. Dates, categories and numbers have different roles.', 3100)
    await page.getByLabel('Type for Internal').selectOption('skip')
    assert.equal(await page.getByRole('combobox', { name: 'Measure' }).inputValue(), 'sales')
    await beat('exclude', 'Exclude columns you want to keep on your device. Only selected fields travel.', 2900)
    await page.getByLabel('Compare with').selectOption('donut')
    await beat('choice', 'Choose how to compare regions. A donut shows their shares of the total.', 3200)
    assert.deepEqual(writes, [])
    await click(button('Preview charts'))
    await button('Save personal dashboard').waitFor()
    await beat('preview', 'Inspect the calculations and charts before saving. Remove any cards you don’t need.', 3200)
    assert.equal(writes.length, 1)
    await click(button('Save personal dashboard'))
    await page.getByRole('heading', { name: 'Quarterly sales' }).waitFor()
    await button('View evidence for Total sales').waitFor()
    assert.equal(board.definition.visibility, 'personal')
    assert.equal(board.definition.cards.length, 5)
    await assert.rejects(store.assertVisible(board.id, workspace, 'different-owner'))
    await assert.rejects(store.publish(board.id, workspace, board.revision))
    const row = await store.get(board.id, workspace)
    assert.equal(Number(row.snapshot.cards[0].rows[0].result_sales), 9231)
    assert.doesNotMatch(JSON.stringify(row), /sample-key/)
    assert.deepEqual(writes, ['/dashflows/uploads/preview', '/dashflows/uploads', '/dashflows', '/dashflows/' + board.id + '/refresh'])
    await beat('private', 'Save a personal dashboard. It uses a fixed copy of your selected data.', 3000)
    await page.locator('.df-chart-grid').evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await beat('charts', 'Compare regional shares with the trend. Select a segment to see the records.', 3600)
    await click(
        page
            .locator('.df-chart-legend')
            .getByRole('button', { name: /Europe/ })
            .first()
    )
    await page.getByText('3 input rows for this selection').waitFor({ state: 'attached' })
    await page.getByText('Source verification & exact data', { exact: true }).waitFor()
    await beat('verify', 'Trace the Europe segment back to three contributing rows.', 3200)
    await page.reload()
    await button('View evidence for Total sales').waitFor()
    await page.getByText('Personal dashboard · only you can view it').waitFor()
    await click(button('Add card with wizard'))
    await page.getByRole('dialog').waitFor()
    if (!output) {
        await page.goto(baseUrl + '?advanced=1')
        await click(button('Use my data'))
        const sales = [
            'Deal ID,Region,Stage,ACV,Close Date,Forecast Churn,Realized Churn,Renewal Date,Churn Date,Currency',
            'A,West,Negotiating,11000,2026-05-01,200,0,2026-08-01,,USD',
            'B,East,Discovery,12000,2026-06-01,100,0,2026-08-01,,USD',
            'B,East,Closed,1000,2026-03-01,0,500,2026-02-01,2026-02-03,EUR'
        ].join('\n')
        await page.getByLabel('Data file').setInputFiles({ name: 'Opportunities.csv', mimeType: 'text/csv', buffer: Buffer.from(sales) })
        const combo = (name) => page.getByRole('combobox', { name, exact: true })
        assert.equal(await combo('Measure').inputValue(), 'forecast_churn')
        assert.equal(await combo('Trend by').inputValue(), 'renewal_date')
        assert.equal(await button('Preview charts').isDisabled(), true)
        await combo('Dashboard style').selectOption('actual')
        assert.equal(await combo('Measure').inputValue(), 'realized_churn')
        assert.equal(await combo('Trend by').inputValue(), 'churn_date')
        await combo('Dashboard style').selectOption('pipeline')
        await page.getByText(/Repeated opportunity IDs/).waitFor()
        assert.equal(await combo('Measure').inputValue(), 'acv')
        assert.equal(await combo('Trend by').inputValue(), 'close_date')
        await click(button('Negotiating'))
        await click(button('Discovery'))
        const upload = page.waitForRequest((r) => r.url().endsWith('/uploads/preview'))
        await click(button('Preview charts'))
        const posted = (await upload).postDataJSON()
        assert.equal(posted.rows.length, 2)
        assert.ok(posted.cards.every((c) => c.scope.includes('2 of 3 rows')))
        await button('Save personal dashboard').waitFor()
        await page.getByText('$23k', { exact: true }).first().waitFor()
        process.stdout.write('Passed churn distinction, duplicate warning, multi-currency restriction, pipeline scope and exact preview.\n')
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto(baseUrl + '?advanced=1')
        await page.getByLabel('Dashboard request').fill('Show median sales by region and total sales')
        await click(button('Choose data for this request'))
        await click(button('Try sample sales data'))
        await page.getByLabel('Type for Internal').selectOption('skip')
        assert.equal(await page.getByLabel('What should this dashboard show?').inputValue(), 'Show median sales by region and total sales')
        await click(button('Suggest charts'))
        await page.waitForFunction(() => Array.from(document.querySelectorAll('input')).some((el) => el.value === 'Median sales'))
        assert.equal(await page.getByRole('dialog').evaluate((e) => e.scrollWidth <= e.clientWidth + 1), true)
        await click(button('Add another card'))
        await click(button('Remove card 3'))
        await click(button('Preview charts'))
        await button('Save personal dashboard').waitFor()
        assert.deepEqual(writes.slice(-2), ['/dashflows/uploads/design', '/dashflows/uploads/preview'])
        process.stdout.write('Passed narrow-screen sample and schema-only model suggestion without a harness.\n')
    }
    assert.deepEqual(errors, [])
    process.stdout.write('Passed model-free import, exclusions, preview, Native aggregates, private SQLite save, evidence and reload.\n')
} catch (error) {
    if (process.env.GRASP_DEBUG) await page.screenshot({ path: process.env.GRASP_DEBUG })
    throw error
} finally {
    if (output)
        await writeFile(output + '/timeline.json', JSON.stringify([...timeline, { id: 'end', time: (performance.now() - start) / 1000 }]))
    if (errors.length) console.error(errors)
    await browser.close()
    await store.close()
}
