import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { platform, towers } from '../src/data/brands.mjs'
import { releaseVersion } from './release-version.mjs'
import { demoLibrary, productContent } from '../src/data/product-content.mjs'
const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8')

test('the homepage offers Studio and CLI authoring and keeps the narrated lessons', () => {
    const hero = read('src/components/Hero.astro')
    assert.match(hero, /Start with Studio/)
    assert.match(hero, /Build with the CLI/)
    assert.match(hero, /Download CLI primer/)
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

test('the CLI demo leads into the platform story and the visual canvas walkthrough', () => {
    const hero = read('src/components/Hero.astro')
    const terminal = hero.indexOf('<CliDemo')
    assert.ok(terminal > 0 && terminal < hero.indexOf('<RenewalStory') && hero.indexOf('<RenewalStory') < hero.indexOf('<GuidedTour'))
    assert.match(read('src/components/GuidedTour.astro'), /lessons = \['visual-canvas'/)
    const story = read('src/components/RenewalStory.astro')
    for (const slug of ['studio', 'chromata', 'anchor', 'grasp']) assert.ok(story.includes('href="/' + slug + '/"'))
    assert.match(story, /<RenewalReview/)
    assert.equal(productContent.grasp.demos[0], 'visual-canvas')
    const demo = demoLibrary['visual-canvas']
    for (const path of [demo.file, demo.poster, demo.captions]) assert.ok(readFileSync(new URL('../public' + path, import.meta.url)).length)
    assert.match(read('public' + demo.captions), /Larkspur[\s\S]+Orchard[\s\S]+meeting brief/i)
})

test('the browser and website use the stable product series', () => {
    const series = releaseVersion().split('.').slice(0, 2).join('.')
    assert.equal(platform.edition, 'CUTTLELY ' + series)
    for (const product of [platform, ...towers]) assert.equal(product.release, series)
})
