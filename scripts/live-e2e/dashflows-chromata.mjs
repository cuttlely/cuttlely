// Chromium walkthrough. All API traffic stays inside the synthetic fixture.
// Set GRASP_WALKTHROUGH to a local directory to record the same journey.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { openSqliteDashStore, displayPublication } from '../../packages/harness/dashflows.mjs'
const store = process.env.GRASP_STUDIO ? openSqliteDashStore(':memory:') : null

const output = process.env.GRASP_WALKTHROUGH
if (output) await mkdir(output, { recursive: true })
const size = { width: 1440, height: 900 }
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
const button = (name) => page.getByRole('button', { name, exact: true })
const source = {
    key: 'renewals',
    name: 'Renewals',
    displayName: 'Renewals in the next 30 days',
    hash: 'a'.repeat(64),
    params: [],
    specialist: 'analyst',
    columns: [
        { name: 'acv', type: 'numeric' },
        { name: 'risk_acv', type: 'numeric' },
        { name: 'region', type: 'text' }
    ]
}
const monthly = {
    ...source,
    key: 'monthly',
    name: 'Exposure',
    displayName: 'Monthly exposure',
    hash: 'b'.repeat(64),
    columns: [
        { name: 'month', type: 'text' },
        { name: 'risk_acv', type: 'numeric' }
    ]
}
const base = { source: source.key, hash: source.hash, params: {}, x: 0, y: 0 }
const amount = {
    ...base,
    id: 'total',
    title: 'Renewal ACV',
    kind: 'metric',
    valueField: 'sum_acv',
    scope: 'Sum of renewals due in the next 30 days',
    aggregateSql: 'SELECT SUM(acv) AS sum_acv FROM source'
}
const count = {
    ...base,
    id: 'count',
    title: 'Upcoming renewals',
    kind: 'metric',
    valueField: 'row_count',
    scope: 'Contracts due in the next 30 days',
    aggregateSql: 'SELECT COUNT(*) AS row_count FROM source'
}
const trend = {
    ...base,
    source: monthly.key,
    hash: monthly.hash,
    id: 'trend',
    title: 'Exposure by month',
    kind: 'trend',
    valueField: 'sum_risk_acv',
    labelField: 'month',
    scope: 'Monthly ACV at risk',
    aggregateSql: 'SELECT month, SUM(risk_acv) AS sum_risk_acv FROM source GROUP BY month'
}
const donut = {
    ...base,
    id: 'split',
    title: 'Renewals by region',
    kind: 'donut',
    valueField: 'row_count',
    labelField: 'region',
    scope: 'Contract count by reporting region',
    aggregateSql: 'SELECT region, COUNT(*) AS row_count FROM source GROUP BY region'
}
const table = {
    ...base,
    id: 'actions',
    title: 'Next actions',
    kind: 'table',
    scope: 'Recorded risk and next action per renewal',
    valueField: ''
}
const grouped = {
    ...amount,
    id: 'grouped',
    title: 'Total ACV by region',
    kind: 'bar',
    labelField: 'region',
    filterField: 'region',
    scope: 'SUM(acv) by region over the selected dataset and parameters',
    aggregateSql: 'SELECT region, SUM(acv) AS sum_acv FROM source GROUP BY region'
}
const atRisk = {
    ...grouped,
    id: 'at-risk',
    kind: 'donut',
    title: 'Revenue at risk by region',
    scope: 'At-risk renewal ACV by region',
    valueField: 'sum_risk_acv',
    aggregateSql: 'SELECT region, SUM(risk_acv) AS sum_risk_acv FROM source GROUP BY region'
}
const accounts = ['Larkspur', 'Orchard', 'Northwind', 'Silverpine', 'Beacon', 'Wildwood']
const records = accounts.map((account, i) => ({
    account,
    region: ['Americas', 'Europe', 'Americas', 'Asia Pacific', 'Europe', 'Americas'][i],
    acv: [960000, 640000, 575000, 445000, 380000, 200000][i],
    risk_acv: [960000, 640000, 0, 0, 0, 0][i],
    risk_radar: ['High', 'Critical', 'Moderate', 'Low', 'Low', 'Low'][i],
    next_step: ['Confirm scope', 'Escalate review', 'Verify timeline', 'Prepare quote', 'Schedule call', 'Issue terms'][i],
    owner: ['Alex', 'Sam', 'Robin', 'Cameron', 'Jordan', 'Casey'][i]
}))
const series = [150000, 380000, 240000, 480000, 320000, 570000, 710000, 865000].map((sum_risk_acv, i) => ({
    month: '2026-' + String(i + 4).padStart(2, '0'),
    sum_risk_acv
}))
const cards = [amount, count, trend, donut, table]
const date = '2026-12-01T13:00:00Z'
function snapshot(card) {
    const input = card.source === monthly.key ? series.map(({ month, sum_risk_acv }) => ({ month, risk_acv: sum_risk_acv })) : records
    const rows =
        card.kind === 'table'
            ? records
            : card.kind === 'trend'
            ? series
            : [...new Set(input.map((r) => r[card.labelField]))].map((region) => {
                  const matching = input.filter((r) => r[card.labelField] === region)
                  return {
                      ...(region ? { region } : {}),
                      [card.valueField]:
                          card.valueField === 'row_count'
                              ? matching.length
                              : matching.reduce((a, r) => a + (card.valueField === 'sum_risk_acv' ? r.risk_acv : r.acv), 0)
                  }
              })
    return {
        rows,
        cardId: card.id,
        fetchedAt: date,
        evidenceRows: input,
        source: {
            groupBy: card.labelField || null,
            observation: { first: '2026-11-30', last: '2026-11-30', field: 'data_as_of' },
            scope: card.scope
        }
    }
}
const previews = (cards) =>
    cards.map((c) => {
        const { cardId, rows } = snapshot(c)
        return { cardId, rows: rows.slice(0, c.kind === 'table' ? 3 : 20), count: rows.length }
    })
let draft
const writes = []
const requests = []
let interruptFirstPreview = !output
let clarifyDrop = !output && !!process.env.GRASP_STUDIO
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
await page.route('**/api/v1/**', async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname.split('/api/v1')[1]
    let json = {}
    if (path === '/settings') json = { PLATFORM_TYPE: 'open-source', DASH_FLOWS: true }
    if (path === '/authentication-settings') json = { recovery: { available: true } }
    if (path === '/dashflows/readers') json = [{ id: 'viewer', name: 'Sample reader' }]
    if (path === '/dashflows/sources') json = [{ name: 'Analyst' }, { name: 'Unassigned', orphaned: true }]
    if (path === '/dashflows/sources/Analyst') json = { sources: [source, monthly] }
    if (store && path === '/dashflows' && req.method() === 'POST') {
        draft = await store.save(null, 'team', 'designer', req.postDataJSON().definition)
        writes.push(path)
        return route.fulfill({ json: draft })
    }
    if (store && path.startsWith('/public-dashflows/')) {
        const { publication } = await store.publicView(path.split('/').at(-1))
        return route.fulfill({ json: displayPublication(publication) })
    }
    if (store && draft && path.startsWith('/dashflows/' + draft.id)) {
        const id = draft.id
        if (req.method() !== 'GET') writes.push(path)
        if (req.method() === 'PUT') {
            const body = req.postDataJSON()
            draft = await store.save(id, 'team', 'designer', body.definition, body.revision)
        } else if (path.endsWith('/refresh')) {
            const claim = await store.claim(id, 'team')
            draft = await store.settle(
                id,
                'team',
                claim,
                { id: 'example', refreshedAt: date, cards: draft.definition.cards.map(snapshot) },
                null
            )
        } else if (path.endsWith('/publish')) {
            const body = req.postDataJSON()
            return route.fulfill({
                json: await store.publish(id, 'team', body.revision, body.public, {
                    owner: 'designer',
                    audience: body.audience,
                    replaceAudience: body.replaceAudience
                })
            })
        }
        return route.fulfill({ json: await store.get(id, 'team') })
    }
    if (path === '/dashflows/proposal') {
        if (interruptFirstPreview) {
            interruptFirstPreview = false
            return route.fulfill({ status: 503, json: { message: 'Synthetic temporary outage' } })
        }
        const body = req.postDataJSON()
        if (clarifyDrop && body.mode === 'card') {
            clarifyDrop = false
            return route.fulfill({ json: { clarification: 'Should I use the past or next 30 days?' } })
        }
        requests.push(body)
        const breakdown = body.mode === 'breakdown'
        const adding = body.mode === 'card'
        const chosen = adding ? [atRisk] : breakdown ? [grouped] : cards
        await wait(breakdown ? 900 : 1750)
        json = {
            definition: {
                title: breakdown ? 'Explore a measure' : requests.length === 1 ? 'Weekly GTM review' : 'Renewal briefing',
                theme: 'cuttlely',
                harness: 'Analyst',
                cards: chosen
            },
            previews: previews(chosen),
            schemas: [source, monthly],
            ...(!breakdown && !adding
                ? {
                      assistedBy: 'exploratory_analyst',
                      unavailable: ['Legacy risk feed'],
                      review: { reads: 3, recovered: 1, uncovered: [] }
                  }
                : {})
        }
    } else if (path.startsWith('/dashflows') && req.method() !== 'GET') {
        writes.push(path)
        if (path === '/dashflows' || path === '/dashflows/review') {
            const { definition } = req.postDataJSON()
            draft = { id: 'review', definition, revision: (draft?.revision || 0) + 1 }
        } else if (path === '/dashflows/review/refresh') {
            draft.snapshot = { id: 'example', refreshedAt: date, cards: draft.definition.cards.map(snapshot) }
        }
        json = draft
    } else if (path === '/dashflows') json = draft ? [draft] : []
    else if (path === '/dashflows/review') json = draft
    return route.fulfill({ json })
})
const baseUrl = 'http://127.0.0.1:' + (process.env.DASHFLOW_UI_PORT || 4256) + '/dashflows'
async function checkCanvasEvidence() {
    const panel = page.locator('.df-evidence-panel')
    await page.locator('.df-card .df-evidence').click({ timeout: 5000 })
    // A drawer behind the full-screen canvas can still pass a visibility assertion.
    await panel.getByText('Calculation and inputs').click({ timeout: 5000 })
    await panel.getByText('6 input rows for this selection').waitFor()
    // The panel owns its width. A second, narrower drawer can hide Close
    // even when Playwright can auto-scroll to click it.
    const paper = page.locator('.MuiDrawer-paper').filter({ has: panel })
    assert.equal(await paper.evaluate((el) => el.scrollWidth > el.clientWidth + 1), false, 'Evidence must fit the drawer')
    await panel.getByRole('button', { name: 'Close' }).click({ timeout: 5000 })
    await panel.waitFor({ state: 'hidden' })
}
async function visualJourney() {
    page.setDefaultTimeout(45000)
    await page.goto(baseUrl)
    const prompt = page.getByLabel('Ask Grasp')
    await prompt.waitFor()
    assert.equal(await button('Analyst ▾').count(), 1)
    await beat('canvas', 'Start with your workspace source already selected. Choose a chart or describe the whole dashboard.')
    await wait(2300)
    if (!output) {
        await button('Start Renewal risk').click()
        assert.match(await prompt.inputValue(), /20 highest-risk/)
        await button('Clear starter').click()
        await button('Use a spreadsheet or try sample data').click()
        await button('Close import').click()
        await prompt.fill('Revenue at risk by region')
        const search = page.getByLabel('Find a component')
        await search.fill('pie')
        assert.equal(await button('Donut chart').count(), 1)
        await search.fill('zzzz')
        await button('Clear search').click({ timeout: 3000 })
    }
    await button('Donut chart').dragTo(page.locator('.vs-work'), { targetPosition: { x: 240, y: 120 } })
    await page.locator('.vs-ask b').waitFor()
    await wait(900)
    if (output) await prompt.fill('Revenue at risk by region')
    else assert.equal(await prompt.inputValue(), 'Revenue at risk by region')
    await wait(900)
    await prompt.press('Enter')
    if (!output) {
        await page.locator('.vs-message[role=alert]').waitFor()
        assert.equal(writes.length, 0)
        await button('Retry preview').click()
        const reply = page.getByLabel('Your answer')
        await reply.waitFor()
        assert.equal(await prompt.inputValue(), 'Revenue at risk by region')
        assert.equal(writes.length, 0)
        await button('Next 30 days').click()
        assert.equal(await reply.inputValue(), 'Next 30 days')
        await reply.press('Enter')
    }
    await page.getByText('Private draft saved').waitFor()
    assert.equal(requests[0].mode, 'card')
    assert.equal(requests[0].cardKind, 'donut')
    if (!output) assert.match(requests[0].question, /Revenue at risk by region.*\nAdditional detail: Next 30 days/)
    assert.equal(draft.definition.visibility, 'personal')
    assert.equal(draft.definition.cards[0].kind, 'donut')
    assert.ok(draft.definition.cards[0].x > 0)
    assert.deepEqual(writes, ['/dashflows', '/dashflows/' + draft.id + '/refresh'])
    await page.locator('.df-card .df-evidence').waitFor()
    if (!output) await checkCanvasEvidence()
    await beat('donut', 'The answer is saved privately. Check the numbers by opening evidence.')
    await wait(3600)
    await page.locator('.vs-top button[aria-label=Undo]').click()
    assert.equal(await page.locator('.df-card').count(), 0)
    await button('Redo').click()
    await page.locator('.df-card').waitFor()
    await button('Preview').click()
    if (!output) await checkCanvasEvidence()
    await button('Edit dashboard').click()
    await wait(900)
    await button('Publish').click()
    await page.getByLabel('Audience').selectOption('selected')
    await page.getByLabel('Sample reader').check()
    await page.getByText(/visible rows/).waitFor()
    if (!output) {
        await button('Publish snapshot').click()
        await page.getByText(/Published this snapshot/).waitFor()
        assert.equal((await store.listPublications('team', 'viewer')).length, 1)
        assert.equal((await store.listPublications('team', 'somebody-else')).length, 0)
    }
    await wait(1100)
    await page.getByLabel('Audience').selectOption('public')
    await page.getByText(/Public visitors see/).waitFor()
    await wait(2200)
    await button('Publish snapshot').click()
    await page.getByText(/Published this snapshot/).waitFor()
    await beat(
        'audience',
        'Publish only when you are ready. Public links show the visible chart, without underlying records or live actions.'
    )
    await wait(4400)
    const link = await page.getByLabel('Current public link').inputValue()
    await button('Close sharing').click()
    await page.waitForTimeout(2200)
    await page.reload()
    await page.locator('.df-card .df-evidence').waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.locator('.vs-stack .df-card').waitFor()
    if (!output) await checkCanvasEvidence()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false)
    await page.goto(link)
    await page.locator('.df-card').waitFor()
    assert.equal(await page.locator('.df-evidence,.vs-ask').count(), 0)
    assert.equal(await button('Meeting brief').count(), 0)
    await page.setViewportSize(size)
    await page.goto(baseUrl)
    await prompt.fill('Upcoming renewals, risks and next actions')
    await wait(1200)
    await prompt.press('Enter')
    await page.getByText('Private draft saved').waitFor()
    await page.locator('.vs-pages small', { hasText: /^Snapshot/ }).waitFor()
    assert.equal(requests.at(-1).discover, true)
    assert.equal(draft.definition.cards.length, 5)
    assert.equal(await page.locator('.df-card').count(), 5)
    await beat('board', 'One question can also build a dashboard. Review the sources and the last refresh before sharing.')
    await wait(5600)
    if (!output) {
        await button('Preview').click()
        const before = [requests.length, writes.length]
        await button('Meeting brief').click()
        const brief = page.locator('.vs-brief')
        await brief.getByText('Two monthly increases').waitFor()
        await brief.getByText(/marked high or worse/).waitFor()
        assert.match(await brief.innerText(), /Source through 2026-11-30/)
        await button('Inspect Renewal ACV').click()
        await page.locator('.df-evidence-panel').getByRole('button', { name: 'Close' }).click()
        assert.deepEqual([requests.length, writes.length], before)
        await button('Reading view').click()
        if (process.env.GRASP_READING_CAPTURE) {
            await page.mouse.move(0, 0)
            await page.waitForTimeout(750)
            await page.screenshot({ path: process.env.GRASP_READING_CAPTURE })
        }
        assert.equal(await page.locator('.vs-reading .df-card').count(), 5)
        assert.equal(await page.locator('.vs-reading .df-remove').count(), 0)
        assert.equal(await page.locator('.vs-reading').evaluate((el) => el.scrollWidth > el.clientWidth), false)
        await button('Canvas view').click()
        await button('Edit dashboard').click()
        assert.equal(await page.locator('.react-flow .df-card').count(), 5)
    }
    assert.deepEqual(errors, [])
    process.stdout.write(
        'Passed canvas drop, evidence controls in edit, preview and mobile, fallback retry, private autosave, undo, redo, preview, audiences, public display projection, reload, narrow view and five-card discovery.'
    )
}
try {
    if (process.env.GRASP_STUDIO) await visualJourney()
    else {
        await page.goto(baseUrl + '?advanced=1')
        await page.getByRole('option', { name: 'Analyst' }).waitFor({ state: 'attached' })
        assert.equal(await page.getByRole('option', { name: 'Unassigned' }).count(), 0)
        await beat('start', 'Start with a decision. Choose a team harness or use a guided example.', 2600)
        await click(page.getByRole('button', { name: /Weekly GTM review/ }))
        await beat('prompt', 'Select Weekly GTM review. Edit the question to fit your meeting.', 3100)
        const questionBeforePreview = await page.getByLabel('Dashboard request').inputValue()
        await click(button('Preview dashboard'))
        if (!output) {
            await button('Retry preview').waitFor()
            assert.equal(await page.getByLabel('Dashboard request').inputValue(), questionBeforePreview)
            assert.equal(writes.length, 0)
            await click(button('Retry preview'))
        }
        await beat('discovery', 'Preview checks approved sources before you save anything.', 1200)
        await button('Save personal draft & load').waitFor()
        assert.equal(requests[0].discover, true)
        assert.equal(requests[0].harness, 'Analyst')
        assert.deepEqual(requests[0].sources, [])
        assert.match(requests[0].question, /renewals/)
        await page.getByText('3 source checks').waitFor()
        await beat('review', 'One source failed. The specialist added a card and kept the verified work.', 3800)
        await page
            .getByText('Exposure by month', { exact: true })
            .first()
            .evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'smooth' }))
        await beat('charts', 'Check the proposed charts. Deselect any card you don’t need.', 3100)
        const refine = page.getByLabel('Refine this preview')
        await refine.fill('Call it Renewal briefing.')
        await click(button('Update preview'))
        await page.getByRole('heading', { name: 'Renewal briefing' }).waitFor()
        await beat('revise', 'Refine the preview in plain language. You can step back one version.', 2800)
        await click(button('Restore previous preview'))
        await page.getByRole('heading', { name: 'Weekly GTM review' }).waitFor()
        assert.deepEqual(writes, [])
        await click(button('Save personal draft & load'))
        await page.getByRole('heading', { name: 'Worth a look' }).waitFor()
        assert.deepEqual(writes, ['/dashflows', '/dashflows/review/refresh'])
        assert.equal(draft.definition.visibility, 'personal')
        assert.equal(draft.definition.cards.length, 5)
        assert.doesNotMatch(JSON.stringify(draft.definition), /Larkspur|previews|evidenceRows/)
        await beat('draft', 'Save a personal draft to load the dashboard. Nothing is published.', 3100)
        await page.getByRole('heading', { name: 'Worth a look' }).evaluate((e) => e.scrollIntoView({ block: 'start', behavior: 'smooth' }))
        await beat('signals', 'Worth a look flags consecutive increases and recorded high risk.', 3400)
        await click(button('Inspect signal for Next actions'))
        await page.getByText('Behind the numbers', { exact: false }).first().waitFor()
        await page.getByText('Escalate review', { exact: true }).last().waitFor()
        assert.match(await page.locator('.df-drawer').innerText(), /Escalate review/)
        await beat('risk', 'Open a signal to see which renewals need attention and who owns them.', 3500)
        await click(page.locator('.df-drawer').getByRole('button', { name: 'Close' }))
        await click(button('View evidence for Renewal ACV'))
        await click(page.getByText('Calculation and inputs'))
        await page.getByText('6 input rows for this selection').waitFor()
        await beat('inputs', 'Trace the total to its formula, source date and six input records.', 3400)
        await click(page.locator('.df-drawer').getByRole('button', { name: 'Close' }))
        await page.locator('.df-chart-grid').evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'smooth' }))
        await beat('overview', 'Follow the trend and compare the share of renewals by region.', 3200)
        await click(button('Break down Renewal ACV'))
        const question = page.getByLabel('How should I group this measure?')
        await question.pressSequentially('Break that down by region', { delay: output ? 48 : 0 })
        await beat('explore', 'Select Explore on a measure and ask for a regional breakdown.', 2700)
        await click(button('Preview breakdown'))
        await button('Add alongside original').waitFor()
        const query = requests.at(-1)
        assert.equal(query.mode, 'breakdown')
        assert.deepEqual(query.card, draft.definition.cards[0])
        assert.equal(writes.length, 2)
        await page.mouse.move(40, 60)
        await beat('breakdown', 'The grouping changes. The source, filters and calculation stay fixed.', 3200)
        await click(button('Add alongside original'))
        await button('Save & load data').waitFor()
        await beat('canvas', 'Keep both views. The new chart is editable on your canvas.', 2600)
        const loaded = page.waitForResponse((r) => r.url().endsWith('/review/refresh'))
        await click(button('Save & load data'))
        await loaded
        await click(button('View dashboard'))
        await page.getByRole('heading', { name: 'Total ACV by region' }).waitFor()
        assert.equal(draft.definition.cards.length, 6)
        assert.equal(draft.definition.cards[0].aggregateSql, amount.aggregateSql)
        assert.deepEqual(writes, ['/dashflows', '/dashflows/review/refresh', '/dashflows/review', '/dashflows/review/refresh'])
        await page
            .getByRole('heading', { name: 'Total ACV by region' })
            .evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'smooth' }))
        await beat('finish', 'Compare the regional totals and inspect any bar to verify its inputs.', 3800)
        if (!output) {
            await click(button('Add card'))
            const prompt = 'Add a donut graph of revenue at risk by region'
            await page.getByLabel('What should this card show?').fill(prompt)
            await click(button('Preview card'))
            const donutChart = page.getByRole('group', { name: atRisk.title })
            await donutChart.waitFor()
            assert.equal(requests.at(-1).question, prompt)
            assert.equal(requests.at(-1).page.cards.length, 6)
            assert.doesNotMatch(JSON.stringify(requests.at(-1)), /Larkspur|evidenceRows/)
            await page.getByRole('dialog').locator('.df-chart-legend button').last().hover()
            const tip = page.getByRole('tooltip').filter({ hasText: 'Asia Pacific' })
            await tip.waitFor()
            assert.equal(await tip.evaluate((el) => getComputedStyle(el).pointerEvents), 'none')
            await click(button('Add to dashboard'))
            await page.getByText(/Draft preview · Save/).waitFor()
            assert.equal(writes.length, 4)
            assert.match(await donutChart.textContent(), /\$1\.6m/)
            const refreshed = page.waitForResponse((r) => r.url().endsWith('/review/refresh'))
            await click(button('Save & load data'))
            await refreshed
            await page.reload()
            await donutChart.waitFor()
            assert.equal(draft.definition.cards.length, 7)
            assert.equal(draft.definition.cards.at(-1).aggregateSql, atRisk.aggregateSql)
            assert.doesNotMatch(JSON.stringify(draft.definition), /Larkspur|previews|evidenceRows/)
            assert.deepEqual(writes.slice(4), ['/dashflows/review', '/dashflows/review/refresh'])
        }
        assert.deepEqual(errors, [])
        process.stdout.write(
            'Passed discovery, specialist review, revision, restore, personal save, evidence, alerts and pinned breakdown.\n'
        )
    }
} catch (e) {
    if (process.env.GRASP_DEBUG) process.stderr.write((await page.locator('body').innerText()).slice(0, 900))
    throw e
} finally {
    if (output)
        await writeFile(output + '/timeline.json', JSON.stringify([...timeline, { id: 'end', time: (performance.now() - start) / 1000 }]))
    if (errors.length) console.error(errors)
    store?.close()
    await browser.close()
}
