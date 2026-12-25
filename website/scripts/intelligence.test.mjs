import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { parse, TEXT_NODE, walkSync } from 'ultrahtml'
import { sum, priority } from '../src/data/renewal-run.mjs'
import * as brands from '../src/data/brands.mjs'
const source = (file) => readFileSync(new URL('../src/' + file, import.meta.url), 'utf8')
const text = (markup) => {
    const nodes = []
    walkSync(parse(markup), (node) => {
        if (node.type === TEXT_NODE) nodes.push(node.value)
    })
    return nodes.join('').replaceAll('&amp;', '&').replace(/\s+/g, ' ').trim()
}

test('the hero explains the promise and places three proof steps directly after the stage', () => {
    const hero = source('components/Hero.astro')
    assert.match(
        hero,
        /<\/h1>\s*<p>Build agents that understand your business definitions, respect your data boundaries, and produce answers you can verify\.<\/p>/
    )
    const proof = hero.match(/<ol class="home-proof"[^>]*>([\s\S]*?)<\/ol>/)?.[1]
    assert.ok(proof, 'an ordered proof list is present')
    assert.equal((proof.match(/<li>/g) || []).length, 3)
    assert.match(proof, /href="#query-lab">1\. Connect &amp; define<\/a>/)
    assert.match(proof, /href="\/chromata\/">2\. Ask<\/a>/)
    assert.match(proof, /href="\/enterprise\/#evaluation">3\. Inspect &amp; verify<\/a>/)
    assert.match(text(proof), /Connect a database, scope each specialist's tables, and approve a business metric\./)
    assert.match(text(proof), /Run a business question through a scoped specialist team on Chromata\./)
    assert.match(text(proof), /Check the calculation, source records, advisory contract status, and release evaluation result\./)
    const elements = new Map()
    walkSync(parse(hero), (node) => {
        if (node.attributes?.class) elements.set(node.attributes.class, node)
    })
    const stage = elements.get('home-stage')
    const list = elements.get('home-proof')
    const pitch = elements.get('home-pitch')
    const intro = elements.get('home-intro not-content')
    assert.ok(stage.parent === intro)
    assert.ok(list.parent === intro, 'the proof is a direct child of the intro, outside the pitch and stage')
    assert.equal(list.attributes.role, 'list')
    assert.equal(list.attributes['aria-label'], 'Three-step proof')
    const siblings = intro.children.filter((node) => node.name)
    assert.ok(siblings[siblings.indexOf(stage) + 1] === list, 'the proof immediately follows the closed stage')
    assert.ok(siblings[siblings.indexOf(list) + 1] === elements.get('home-contents'))
    assert.deepEqual(
        pitch.children.filter((node) => node.name).map((node) => node.attributes.class),
        ['home-message', 'home-start']
    )
    assert.ok(
        elements
            .get('home-message')
            .children.filter((node) => node.name)
            .at(-1) === elements.get('home-actions')
    )
    const proofIndex = hero.indexOf('<ol class="home-proof"')
    for (const before of ['class="home-actions"', 'class="home-setup"', 'id="cl-hero-npx"', 'class="home-renewals"', '<ReleaseReview']) {
        assert.ok(hero.includes(before), before + ' is present')
        assert.ok(hero.indexOf(before) < proofIndex, before + ' precedes the proof')
    }
    assert.ok(proofIndex < hero.indexOf('class="home-contents"'))
    assert.ok(proofIndex < hero.indexOf('<QueryLabExample'))
    const css = source('styles/home.css').replace(/\/\*[\s\S]*?\*\//g, '')
    assert.doesNotMatch(css, /\bgrid-template-areas\s*:/i)
    assert.doesNotMatch(css, /\bdisplay\s*:\s*contents\b/i)
    for (const [, selector, declarations] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (/\.home-(?:intro|stage|pitch|message|actions|start|setup|install|news|renewals|proof|contents)\b/.test(selector))
            assert.doesNotMatch(declarations, /(?:^|;)\s*(?:grid-area|order)\s*:/i, selector.trim())
    }
})

test('the lifecycle and platform menu separate four active pillars from planned infrastructure', () => {
    assert.deepEqual(
        brands.activeTowers?.map(({ slug }) => slug),
        ['studio', 'chromata', 'anchor', 'grasp']
    )
    assert.equal(brands.towers.length, 5)
    const lifecycle = source('components/Lifecycle.astro')
    assert.match(
        lifecycle,
        /<p class="mission">Chromata executes\. Query Lab constrains\. Anchor verifies\. Grasp exposes the result\.<\/p>/
    )
    assert.match(lifecycle, /<div class="trail">\s*\{activeTowers\.map/)
    assert.doesNotMatch(lifecycle, /\.trail a:last-child/)
    assert.match(lifecycle, /<\/figure>\s*<p class="infrastructure">/)
    assert.match(text(lifecycle), /Self-host today with Docker or Render\. Managed hosting through SQWD is planned and not yet available\./)
    for (const href of ['/docs/how-to/docker/', '/docs/how-to/render/', '/sqwd/']) assert.ok(lifecycle.includes('href="' + href + '"'))
    for (const id of ['five-towers', 'tools-your-teams-use']) assert.ok(lifecycle.includes('id="' + id + '"'))
    const header = source('components/HeaderLinks.astro')
    assert.match(header, /<ul class="cl-menu-towers"[^>]*>\s*\{activeTowers\.map/)
    assert.match(
        header,
        /<ul class="cl-menu-footer">[\s\S]*href="\/sqwd\/"[\s\S]*aria-current=\{path === '\/sqwd\/' \? 'page' : undefined\}>SQWD \(Planned\)<\/a>/
    )
})

test('assurance boundaries distinguish runtime controls from advisory checks and limits', () => {
    const enterprise = source('pages/enterprise.astro')
    const governance = enterprise.match(/<section id="governance">([\s\S]*?)<\/section>/)?.[1]
    const boundaries = governance?.match(/<table[^>]*>([\s\S]*?)<\/table>/)?.[1]
    assert.ok(boundaries, 'governance includes an assurance table')
    assert.match(governance, /id="assurance-boundaries"/)
    const rows = [...boundaries.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(([, row]) => text(row))
    const runtime = rows.find((row) => row.includes('Enforced at runtime'))
    assert.ok(runtime)
    for (const claim of [
        /read-only database credentials/i,
        /relation allowlists/,
        /50 fields/,
        /100 rows/,
        /8 MB/,
        /BigQuery scan-byte budget/,
        /scoped access-key policy/i,
        /off by default/,
        /trustedOutputPolicy: "strict"/,
        /without model-regenerated SQL/
    ])
        assert.match(runtime, claim)
    const advisory = rows.find((row) => row.includes('Advisory or pre-release checks'))
    for (const claim of [
        /saved PostgreSQL queries/,
        /synthetic row checks/,
        /PostgreSQL-only/,
        /Live-vs-Draft A\/B diff/,
        /thresholds on supported publish paths/
    ])
        assert.match(advisory, claim)
    const limits = rows.find((row) => row.includes('Explicit limits'))
    assert.match(limits, /Contract warnings do not rewrite arbitrary model SQL at runtime/)
    assert.match(limits, /BigQuery and Databricks live-environment checks remain outstanding/)
    for (const file of ['components/QueryLabExample.astro', 'components/DataJourney.astro'])
        assert.match(source(file), /href="\/enterprise\/#assurance-boundaries"/)
})

test('the built homepage renders four primary pillars and a separate planned SQWD menu link', (t) => {
    const file = new URL('../dist/index.html', import.meta.url)
    if (!existsSync(file)) return t.skip('build the site first')
    const html = readFileSync(file, 'utf8')
    const trail = html.match(/<div class="trail(?: [^"]*)?"[^>]*>([\s\S]*?)<\/div>/)?.[1]
    const menu = html.match(/<ul class="cl-menu-towers(?: [^"]*)?"[^>]*>([\s\S]*?)<\/ul>/)?.[1]
    for (const group of [trail, menu]) {
        assert.ok(group)
        assert.deepEqual(
            [...group.matchAll(/<a href="([^"]+)"/g)].map(([, href]) => href),
            ['/studio/', '/chromata/', '/anchor/', '/grasp/']
        )
    }
    assert.match(html, /<ul class="cl-menu-footer(?: [^"]*)?"[^>]*>[\s\S]*?href="\/sqwd\/"[^>]*>SQWD \(Planned\)<\/a>/)
    const sqwd = brands.towers.find(({ slug }) => slug === 'sqwd')
    for (const line of [sqwd.name, sqwd.identity, sqwd.tagline]) assert.ok(text(html).includes(line), line)
})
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
    assert.match(text(source('components/Lifecycle.astro')), /managed hosting through SQWD is planned/i)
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
        assert.match(text, /Live BigQuery and Databricks checks are outstanding\./)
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
