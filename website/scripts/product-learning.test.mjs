import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { parse, TEXT_NODE, walkSync } from 'ultrahtml'
import { answer } from '../src/data/renewal-run.mjs'
import { anchor, towers } from '../src/data/brands.mjs'
import { demoLibrary, productContent } from '../src/data/product-content.mjs'
import { visibleText } from './check-site.mjs'
import { REPO_ONLY_DOCS } from './site-config.mjs'

const site = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const repo = path.resolve(site, '..')

test('home and platform titles use the 2.x series while the launch article keeps its release number', (t) => {
    if (!fs.existsSync(path.join(site, 'dist/index.html'))) return t.skip('build the website to check page titles')
    for (const route of ['', 'platform']) {
        const html = fs.readFileSync(path.join(site, 'dist', route, 'index.html'), 'utf8')
        assert.match(html, /<title>Cuttlely 2\.x \| Native Agentic Application Platform/)
        assert.match(html, /property="og:title" content="Cuttlely 2\.x \| Native Agentic Application Platform"/)
    }
    const launch = fs.readFileSync(path.join(site, 'dist/introducing-2-0/index.html'), 'utf8')
    assert.match(launch, /<title>Introducing Cuttlely 2\.0/)
})

test('the launch presentation uses Anchor and Grasp and retains the 2.0 feature scope', (t) => {
    assert.deepEqual(
        towers.map(({ name }) => name),
        ['STUDIO', 'CHROMATA', 'ANCHOR', 'GRASP', 'SQWD']
    )
    assert.ok(towers.filter(({ slug }) => slug !== 'sqwd').every(({ status }) => status === 'Included'))
    assert.match(towers.find(({ slug }) => slug === 'grasp').availability, /available by default/i)
    for (const route of ['/', '/platform/', '/learn/', '/introducing-2-0/', '/enterprise/', anchor.docs, ...towers.map(({ url }) => url)]) {
        const file = path.join(site, `dist${route}index.html`)
        if (!fs.existsSync(file)) return t.skip('build the website to check rendered launch copy')
        const copy = visibleText(fs.readFileSync(file, 'utf8'))
        // Only SQWD managed hosting and its maturity tier are future-facing. SQWD also supports self-hosting now.
        assert.doesNotMatch(
            copy
                .replace(/\s+/g, ' ')
                .replace(/(?:Planned\s+)?Managed hosting through SQWD is planned(?: and not yet available)?\./g, '')
                .replace(/SQWD \(Planned\)/g, 'SQWD'),
            /\b(?:PRISM|IRIDIA)\b|iridophores?|\bin development\b|\bPlanned\b/i
        )
    }
})

test('Anchor uses its full product name, taglines and shared icon', (t) => {
    assert.equal(anchor.fullName, 'Cuttlely Anchor')
    assert.equal(anchor.identity, 'Trusted Intelligence Engine')
    assert.equal(anchor.action, 'Verify')
    assert.equal(anchor.tagline, 'Intelligence anchored in evidence.')
    assert.equal(anchor.positioning, "Don't let intelligence drift.")
    const asset = fs.readFileSync(path.join(repo, 'assets/brand/logo/cuttlely-anchor-mark.svg'), 'utf8')
    for (const d of anchor.icon.paths) assert.ok(asset.includes(`d="${d}"`))
    const file = path.join(site, `dist${anchor.url}index.html`)
    if (!fs.existsSync(file)) return t.skip('build the website to check rendered Anchor product page')
    const html = fs.readFileSync(file, 'utf8')
    assert.match(html, /<h1[^>]*>Cuttlely Anchor<\/h1>/)
    for (const d of anchor.icon.paths) assert.ok(html.includes(`d="${d}"`))
})

test('legacy product and maintainer documentation URLs redirect to customer pages', (t) => {
    for (const [legacy, canonical] of [
        ['/iridia/', '/anchor/'],
        ['/products/iridia/', '/anchor/'],
        ['/docs/products/iridia/', '/docs/products/anchor/'],
        ['/products/prism/', '/grasp/'],
        ['/docs/products/prism/', '/docs/products/grasp/'],
        ['/docs/reference/brand-architecture/', '/platform/'],
        ['/docs/how-to/orchestrate-demo/', '/docs/how-to/orchestrate/']
    ]) {
        const file = path.join(site, `dist${legacy}index.html`)
        if (!fs.existsSync(path.join(site, 'dist/index.html'))) return t.skip('build the website to check redirects')
        const html = fs.readFileSync(file, 'utf8')
        assert.ok(html.includes(`url=${canonical}`), legacy)
    }
})

function filesUnder(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const file = path.join(dir, entry.name)
        return entry.isDirectory() ? filesUnder(file) : [file]
    })
}

test('the learning library retains every full narrated MP4 recording in the repository media library', () => {
    const recorded = filesUnder(path.join(site, 'public/media'))
        .filter((file) => file.endsWith('.mp4') && !file.endsWith('-loop.mp4'))
        .map((file) => `/${path.relative(path.join(site, 'public'), file).split(path.sep).join('/')}`)
        .sort()
    assert.deepEqual(
        Object.values(demoLibrary)
            .map(({ file }) => file)
            .sort(),
        recorded
    )
    const associated = new Set(Object.values(productContent).flatMap(({ demos }) => demos))
    assert.deepEqual([...associated].sort(), Object.keys(demoLibrary).sort(), 'every recording has a tower context')
    for (const demo of Object.values(demoLibrary)) {
        for (const resource of [demo.file, demo.poster, demo.captions].filter(Boolean)) {
            assert.ok(fs.existsSync(path.join(site, 'public', resource)), resource)
        }
    }
})

test('the built learning page exposes every customer task guide and recorded demonstration', (t) => {
    const file = path.join(site, 'dist/learn/index.html')
    if (!fs.existsSync(file)) return t.skip('build the website to check rendered inventory coverage')
    const html = fs.readFileSync(file, 'utf8')
    const index = html.match(/<section id="all-guides"[\s\S]*?<\/section>/)?.[0]
    assert.ok(index, 'complete guide index is rendered')
    for (const name of fs.readdirSync(path.join(repo, 'docs/how-to')).filter((name) => name.endsWith('.md') && name !== 'README.md')) {
        assert.equal(index.includes(`href="/docs/how-to/${name.replace(/\.md$/, '')}/"`), !REPO_ONLY_DOCS.has(`docs/how-to/${name}`), name)
    }
    for (const id of Object.keys(demoLibrary)) assert.ok(html.includes(`data-demo-id="${id}"`), id)
})

test('each built product page retains capabilities, assigned demos and actionable tutorials', (t) => {
    for (const tower of towers) {
        const file = path.join(site, `dist${tower.url}index.html`)
        if (!fs.existsSync(file)) return t.skip('build the website to check product content')
        const html = fs.readFileSync(file, 'utf8')
        const content = productContent[tower.slug]
        for (const section of ['capabilities', 'in-practice', 'demos', 'tutorials'])
            assert.ok(html.includes(`id="${section}"`), `${tower.name}: ${section}`)
        for (const demo of content.demos) assert.ok(html.includes(`data-demo-id="${demo}"`), `${tower.name}: ${demo}`)
        for (const tutorial of content.tutorials) assert.ok(html.includes(`href="${tutorial.href}"`), `${tower.name}: ${tutorial.title}`)
        assert.ok(html.includes(`href="${content.walkthrough.href}"`), `${tower.name}: starting tutorial`)
    }
})

test('the built homepage has four labeled previews, lazy screenshots and a full-size fallback per view', (t) => {
    const file = path.join(site, 'dist/index.html')
    if (!fs.existsSync(file)) return t.skip('build the website to check the product previews')
    const html = fs.readFileSync(file, 'utf8')
    const gallery = html.match(/<fieldset class="preview[^"]*"[^>]*>([\s\S]*?)<\/fieldset>/)?.[1]
    assert.ok(gallery)
    const views = [...gallery.matchAll(/<input\b[^>]*id="screen-([^"]+)"[^>]*>([\s\S]*?)<\/figure>/g)]
    assert.deepEqual(
        views.map(([, name]) => name),
        ['team', 'canvas', 'evidence', 'dashboard']
    )
    for (const [index, [markup, name, figure]] of views.entries()) {
        assert.ok(figure.includes(`for="screen-${name}"`))
        assert.equal(/<input[^>]*\bchecked\b/.test(markup), index === 0)
        assert.match(figure, /<a[^>]+href="\/_astro\/[^"]+"[^>]*>\s*<img/)
        assert.ok(figure.includes('loading="lazy"'))
        assert.match(figure, /href="\/docs\/how-to\//)
    }
    assert.doesNotMatch(visibleText(html), /flowise/i)
})

test('the regional example reconciles to the tutorial and retains the zero-value deal', (t) => {
    const file = path.join(site, 'dist/index.html')
    if (!fs.existsSync(file)) return t.skip('build the website to check the sales example')
    const demo = fs.readFileSync(file, 'utf8').match(/<section id="business-intelligence"[\s\S]*?<\/section>/)?.[0]
    assert.ok(demo)
    const totals = [...demo.matchAll(/<summary\b[^>]*>([\s\S]*?)<\/summary>/g)].map(([, value]) =>
        visibleText(value).trim().replace(/\s+/g, ' ')
    )
    assert.deepEqual(totals, ['AMER $32.75', 'EMEA $15.00', 'APJ $0.00', 'Unassigned $1.75'])
    assert.match(visibleText(demo), /Deal d04\s+\$0\.00/)
    assert.equal((demo.match(/<li\b/g) || []).length, 5)
})

test('the hero keeps setup and release links below Get Started, and example code retains its copy targets', (t) => {
    const file = path.join(site, 'dist/index.html')
    if (!fs.existsSync(file)) return t.skip('build the website to check the homepage')
    const html = fs.readFileSync(file, 'utf8')
    const pitch = html.match(/class="home-pitch"([\s\S]*?)class="home-renewals"/)?.[1]
    assert.ok(pitch)
    const start = pitch.indexOf('href="/quickstart/?ref=home-hero"')
    const install = pitch.indexOf('id="cl-hero-npx"')
    const release = pitch.indexOf('data-release-version=')
    assert.ok(start >= 0 && start < install && install < release)
    assert.ok(pitch.includes('data-copy-target="cl-hero-npx"'))
    assert.ok(pitch.includes('href="/changelog/"'))
    assert.ok(pitch.includes('href="/docs/upgrading/"'))
    assert.equal(html.match(/id="cl-hero-npx"/g)?.length, 1)
    for (const label of ['Request', 'Response']) {
        assert.ok(html.includes(`data-copy-target="code-${label}"`))
        assert.ok(html.includes(`id="code-${label}"`))
    }
})

test('the live example agrees with the renewal API example', (t) => {
    const file = path.join(site, 'dist/index.html')
    if (!fs.existsSync(file)) return t.skip('build the website to check the homepage')
    const html = fs.readFileSync(file, 'utf8')
    assert.match(JSON.parse(answer).text, /2 renewals worth \$1\.6m/)
    const comparison = html.match(/<figure class="release-review[^"]*"[^>]*>([\s\S]*?)<\/figure>/)?.[1]
    assert.match(comparison, /Live[\s\S]+\$1\.60M[\s\S]+Draft[\s\S]+\$640K[\s\S]+\$960K missing/)
    assert.match(comparison, /Larkspur[\s\S]+High[\s\S]+\$960K[\s\S]+Omitted/)
    const tickets = html.match(/<figure class="home-compare">([\s\S]*?)<\/figure>/)?.[1]
    assert.match(tickets, /Live[\s\S]+<mark>A12, B08<\/mark>[\s\S]+Draft[\s\S]+<mark>A12<\/mark>/)
})

test('the first interactive example connects the Grasp chart, illustrative agent trace and tutorial SQL', (t) => {
    const file = path.join(site, 'dist/index.html')
    if (!fs.existsSync(file)) return t.skip('build the website to check the sales example')
    const html = fs.readFileSync(file, 'utf8')
    const demo = html.match(/<section id="business-intelligence"[\s\S]*?<\/section>/)?.[0]
    assert.ok(demo && html.indexOf(demo) < html.indexOf('name="product-screen"'))
    assert.deepEqual(
        [...demo.matchAll(/<input[^>]*name="sales-view"[^>]*value="(.*?)"/g)].map((match) => match[1]),
        ['dashboard', 'trace', 'sql']
    )
    const content = visibleText(demo).replace(/\s+/g, ' ')
    assert.match(content, /\$49\.50/)
    assert.match(content, /Illustrative agent trace/)
    assert.ok(demo.includes('id="ask-your-database-in-plain-english"'))
    assert.match(content, /66\.2% of the total/)
    assert.match(content, /A recorded zero/)
    const tutorial = fs.readFileSync(path.join(repo, 'docs/how-to/dashflows-tutorials.md'), 'utf8')
    const sql = tutorial.match(/SELECT id AS opportunity_name[\s\S]*?LIMIT 100/)[0]
    const code = demo.match(/<pre[^>]*id="sales-query"[^>]*>([\s\S]*?)<\/pre>/)?.[1]
    assert.ok(code)
    let queryText = ''
    walkSync(parse(code), (node) => {
        if (node.type === TEXT_NODE) queryText += node.value
    })
    assert.equal(
        queryText
            .replaceAll('&gt;', '>')
            .replaceAll(/&(?:lt|#x3C);/gi, '<')
            .replaceAll('&#39;', "'"),
        sql
    )
})

test('the cover leads to the working examples and every chapter has a unique destination', (t) => {
    const file = path.join(site, 'dist/index.html')
    if (!fs.existsSync(file)) return t.skip('build the website to check chapter navigation')
    const html = fs.readFileSync(file, 'utf8')
    const chapters = html.match(/<nav aria-label="Explore Cuttlely"[^>]*>([\s\S]*?)<\/nav>/)?.[1]
    assert.ok(chapters)
    const ids = [...chapters.matchAll(/href="#([^"]+)"/g)].map(([, id]) => id)
    assert.deepEqual(ids, ['query-lab', 'anatomy-of-intelligence', 'native-execution', 'renewal-story', 'build-with-code'])
    for (const id of ids) assert.equal(html.split(`id="${id}"`).length, 2, id)
    const hero = html.match(/<div class="home-stage"[^>]*>([\s\S]*?)<\/h1>/)?.[1]
    // Astro serializes the empty decorative alt attribute as a bare HTML attribute.
    assert.match(hero, /<img[^>]*\salt(?:="")?(?=\s|>)[^>]*>/)
    assert.match(hero, /fetchpriority="high"/)
    assert.match(hero, /srcset=/)
    const cover = html.match(/<div class="home-stage"[^>]*>([\s\S]*?)<nav aria-label="Explore Cuttlely"/)?.[1]
    assert.match(cover, /<img[^>]*cuttlefish-engraving[^>]*>/)
    assert.match(cover, /<img[^>]*cuttlely-mascot-laptop[^>]*>/)
})

test('the CLI primer, replay and docs refer to the same three project examples', () => {
    const { version, results } = JSON.parse(fs.readFileSync(path.join(site, 'src/data/cli-primer.json'), 'utf8'))
    const download = `/downloads/cuttlely-cli-primer-${version}.zip`
    assert.ok(fs.statSync(path.join(site, 'public', download)).size > 0)
    const guide = fs.readFileSync(path.join(repo, 'docs/how-to/cli-primer.md'), 'utf8')
    assert.ok(guide.includes(download))
    assert.deepEqual(
        results.map((result) => result.kind),
        ['HARNESS', 'CHATFLOW', 'DASHFLOW']
    )
    for (const result of results) assert.ok(guide.includes(`project validate examples/${result.kind.toLowerCase()}.json`))
    for (const file of ['docs/README.md', 'docs/how-to/README.md']) {
        assert.match(fs.readFileSync(path.join(repo, file), 'utf8'), /## Cuttlely CLI[\s\S]*cli-primer\.md/)
    }
    const file = path.join(site, 'dist/index.html')
    if (!fs.existsSync(file)) return
    const html = fs.readFileSync(file, 'utf8')
    assert.ok(html.includes(`href="${download}"`))
    for (const result of results) assert.ok(html.includes(`cuttlely project validate ${result.kind.toLowerCase()}.json`))
    assert.match(html, /href="\/docs\/how-to\/cli-primer\/"/)
})

test('the CLI replay shows the validated structure for every primer file', (t) => {
    const file = path.join(site, 'dist/index.html')
    if (!fs.existsSync(file)) return t.skip('build the website to check the CLI replay')
    const html = fs.readFileSync(file, 'utf8')
    const { results } = JSON.parse(fs.readFileSync(path.join(site, 'src/data/cli-primer.json'), 'utf8'))
    const diagrams = [...html.matchAll(/<svg [^>]*class="project-map"[^>]*>(.*?)<\/svg>/gs)]
    assert.equal(diagrams.length, results.length)
    for (const [index, result] of results.entries()) {
        const diagram = diagrams[index][1]
        assert.equal((diagram.match(/<rect /g) || []).length, result.nodes ?? result.cards)
        assert.equal((diagram.match(/<path /g) || []).length, result.edges ?? 0)
    }
    assert.match(html, /<progress[^>]*aria-label="Example playback"/)
})
