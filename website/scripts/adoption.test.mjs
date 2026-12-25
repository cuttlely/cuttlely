import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { releaseVersion } from './release-version.mjs'

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8')

test('enterprise keeps the renewal sample separate from product captures and gives evaluators a working contact', () => {
    const page = read('src/pages/enterprise.astro')
    assert.match(page, /<ReleaseReview/)
    assert.doesNotMatch(page, /compare\.image/)
    assert.match(page, /mailto:info@cuttlely\.com/)
    assert.match(page, /id="evaluation"/)
})

test('capability maturity records operational proof, preview limits and evidence honesty', () => {
    const path = '../docs/reference/capability-maturity.md'
    assert.ok(existsSync(new URL('../' + path, import.meta.url)), 'canonical maturity reference exists')
    const doc = read(path)
    const tiers = doc.split('## Capability maturity tiers')[1]?.split('## Automated verification')[0]
    assert.ok(tiers, 'maturity tiers have their own section')
    const rows = tiers.split('\n').filter((line) => /^\| \*\*/.test(line))
    assert.equal(rows.length, 3, 'exactly three maturity tiers')
    for (const tier of ['Production-verified', 'Preview', 'Planned']) assert.ok(tiers.includes(tier))
    assert.match(rows[1], /BigQuery.*mocked HTTP tests pass; live GCP check outstanding/)
    assert.match(rows[1], /Databricks.*mocked HTTP tests pass; live workspace check outstanding/)
    assert.match(doc, /Public demos and examples use synthetic datasets\./)
    assert.match(doc, /Cuttlely does not publish unverified customer adoption or performance claims\./)
    assert.match(read('src/pages/enterprise.astro'), /id="maturity"/)
    for (const page of ['src/pages/enterprise.astro', 'src/pages/platform.astro']) {
        assert.ok(read(page).includes('href="/docs/reference/capability-maturity/"'))
    }
    for (const page of ['../docs/releases.md', '../docs/README.md']) {
        assert.ok(read(page).includes('./reference/capability-maturity.md'))
    }
})

test('developers can start locally, build or integrate and find the coding agent guide', () => {
    const page = read('src/pages/developers.astro')
    for (const id of ['practice', 'build', 'integrate', 'coding-agents']) assert.ok(page.includes('id="' + id + '"'))
    assert.match(page, /inspect examples\/chatflow.json/)
    assert.match(page, /"streaming":true/)
    assert.match(page, /harness:read/)
    assert.match(page, /llms\.txt/)
})

test('the published machine guide points at real schemas and built pages', (t) => {
    if (!existsSync(new URL('../dist/index.html', import.meta.url))) return t.skip('build the site first')
    const guide = read('dist/llms.txt')
    assert.match(guide, /^# Cuttlely [^\n]+\n\n> Build and review/)
    assert.match(guide, /^## Authorized workspace work$/m)
    for (const name of ['AGENTS.md', ...['harness', 'chatflow', 'dashflow'].map((kind) => 'schemas/' + kind + '.schema.json')]) {
        assert.ok(guide.includes('/v' + releaseVersion() + '/packages/cli/' + name))
        assert.ok(read('../packages/cli/' + name).length)
    }
    for (const [, path] of guide.matchAll(/https:\/\/cuttlely\.com\/([^\s)]+)/g)) {
        assert.ok(read('dist/' + path + (path.endsWith('/') ? 'index.html' : '')).length)
    }
})

test('the data path reaches all four recorded guides and keeps advisory limits visible', () => {
    const demo = read('src/components/DataJourney.astro')
    for (const key of ['beta-and-catalog', 'mapping-and-scope', 'suggestions-and-qa', 'dashflows-from-scope']) {
        assert.ok(demo.includes(key))
        for (const ext of ['mp4', 'webp', 'vtt'])
            assert.ok(existsSync(new URL('../public/media/query-lab/' + key + '.' + ext, import.meta.url)))
    }
    assert.match(demo, /advisory/)
    assert.match(demo, /preload="none"/)
})
