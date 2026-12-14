import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { demoLibrary, productContent } from '../src/data/product-content.mjs'
const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8')

test('the homepage leads with a renewal decision and the four narrated lessons', () => {
    const hero = read('src/components/Hero.astro')
    assert.match(hero, /Which renewals/)
    assert.match(hero, /href="#guided-tour"/)
    assert.doesNotMatch(hero + read('src/pages/index.astro'), /croissant|sourdough|pickup hours|bakery-run\.mjs/i)
    for (const key of ['renewal-review', 'investigate', 'file-dashboard', 'prompt-dashboard']) {
        const demo = demoLibrary[key]
        assert.ok(demo?.captions && demo.duration)
        assert.match(read('public' + demo.captions), /^WEBVTT/)
        assert.ok(productContent.grasp.demos.includes(key))
    }
    assert.ok(productContent.chromata.demos.includes('renewal-review'))
})

import { answer, dollars, renewals, sum, priority } from '../src/data/renewal-run.mjs'

test('the same six sample deals explain the dashboard, the priority list and the API answer', () => {
    assert.equal(renewals.length, 6)
    assert.equal(dollars(sum(renewals)), '$3.2m')
    assert.equal(sum(renewals.filter((row) => row.region === 'Americas')), 1735000)
    assert.equal(sum(priority), 1600000)
    const response = JSON.parse(answer)
    assert.match(response.text, /Orchard.*Sam.*Larkspur.*Alex/)
    assert.deepEqual(
        response.agents.map(({ name }) => name),
        ['pipeline', 'accounts']
    )
})
