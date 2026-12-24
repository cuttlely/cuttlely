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
