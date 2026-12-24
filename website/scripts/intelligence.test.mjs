import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { sum, priority } from '../src/data/renewal-run.mjs'
const source = (file) => readFileSync(new URL('../src/' + file, import.meta.url), 'utf8')
test('lead with the trust question and give both audiences a direct path', () => {
    const hero = source('components/Hero.astro')
    assert.match(hero, /Build AI agents/)
    assert.match(hero, /Start Building/)
    assert.match(hero, /Explore Enterprise/)
    assert.ok(hero.indexOf('<QueryLabExample') < hero.indexOf('<RenewalStory'))
    assert.match(source('components/HeaderLinks.astro').split('const start')[0], /Enterprise/)
})
test('the renewal review reconciles the two examples without assuming a customer result', () => {
    const critical = priority.filter((deal) => deal.risk === 'Critical')
    assert.equal(sum(priority) - sum(critical), 960000)
    const review = source('components/ReleaseReview.astro')
    assert.match(review, /Sample data/)
    assert.match(review, /sum\(priority\)/)
})
test('present optional PostgreSQL checks and infrastructure limits next to the examples', () => {
    assert.match(source('components/QueryLabExample.astro'), /advisory/i)
    assert.match(source('components/Lifecycle.astro'), /managed hosting through SQWD is planned/i)
    assert.match(source('pages/index.astro'), /Calculator path that makes zero model calls/)
    assert.match(source('pages/developers.astro'), /MCP token/)
    assert.match(source('pages/enterprise.astro'), /credential/i)
})

test('Query Lab source lists include BigQuery and Databricks with their verification limits', () => {
    for (const file of ['components/Lifecycle.astro', 'components/DataJourney.astro']) {
        const text = source(file)
        assert.match(text, /PostgreSQL/)
        assert.match(text, /Snowflake/)
        assert.match(text, /Salesforce/)
        assert.match(text, /BigQuery/)
        assert.match(text, /Databricks/)
        assert.match(text, /BigQuery and Databricks are unreleased, with live checks outstanding/)
    }
    const journey = source('components/DataJourney.astro')
    assert.match(journey, /\/docs\/how-to\/query-lab\/#connect-snowflake-salesforce-bigquery-or-databricks/)
    assert.match(journey, /up to 50 fields and 100 rows/)
    assert.match(journey, /Result checks remain PostgreSQL-only/)
})

test('the rendered demonstrations agree with the tutorial and the sample renewal calculation', (t) => {
    const file = new URL('../dist/index.html', import.meta.url)
    if (!existsSync(file)) return t.skip('build the site first')
    const html = readFileSync(file, 'utf8')
    for (const [method, sql, total] of [
        ['wrong', 'SUM(DISTINCT net)', '$23'],
        ['right', 'SUM(net)', '$35']
    ]) {
        const panel = html.split('class="ql-' + method)[1]?.split('</div>')[0]
        assert.ok(panel?.includes(sql) && panel.includes(total), sql)
    }
    assert.match(html, /40% of risk/)
    assert.match(html, /60% of risk/)
    assert.match(html, /project patch examples\/chatflow.json --patch clarify.json --out planner.json/)
    assert.match(html, /project diff examples\/chatflow.json planner.json/)
})
