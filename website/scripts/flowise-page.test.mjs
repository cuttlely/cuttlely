import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it } from 'node:test'

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function read(...parts) {
    return fs.readFileSync(path.join(SITE, ...parts), 'utf8')
}

describe('Flowise import page wiring', () => {
    it('is a site page, only the next steps link points at /flowise/, and the header and footer do not', () => {
        assert.equal(fs.existsSync(path.join(SITE, 'src/pages/flowise.astro')), true)
        assert.doesNotMatch(read('src/components/HeaderLinks.astro'), /flowise/i)
        assert.match(read('src/components/PageTitle.astro'), /pathname\.startsWith\('\/flowise\/'\)/)
        assert.doesNotMatch(read('src/components/SiteFooter.astro'), /flowise/i)
        const hero = read('src/components/Hero.astro')
        assert.doesNotMatch(hero, /flowise/i)
        assert.match(read('src/pages/index.astro'), /<nav aria-label="Next steps">[\s\S]*href="\/flowise\/">Import existing flows<\/a>/)
    })

    it('keeps the approved title, pillars, buttons, quickstart, paths, disclaimer, and issue link, and leaves waitlist, unchanged-flows, sequential-agent, and whole-install claims out', () => {
        const page = read('src/pages/flowise.astro')
        assert.match(page, /Bring your flows over: import, no rebuild \| Cuttlely/)
        assert.match(page, /\{platform.name\} · \{platform.identity\}/)
        assert.match(page, /cl-hero-title">Bring your flows over\.<\/h1>/)
        assert.doesNotMatch(page, /Bring your Flowise flows/)
        assert.match(page, /id="security-advisories"/)
        assert.match(page, /the six advisories on Flowise 3\.1\.4 that list no patched release/)
        assert.match(page, /GHSA-8vvx-qvq9-5948/)
        assert.match(page, /Drag-and-drop agents with real governance and lean context\. Open source, Apache-2\.0\./)
        assert.match(page, /Import Cuttlely JSON opens compatible Flowise chatflow and agentflow exports on the canvas, node for node\./)
        assert.doesNotMatch(page, /picks up where|next generation/i)
        assert.match(page, /Governance\./)
        assert.match(page, /Lean context\./)
        assert.match(page, /Build agent teams\./)
        assert.match(page, /Import a flow \(2-min guide\)/)
        assert.match(page, /href="\/docs\/bring-your-flows\/"/)
        assert.match(page, /Star on GitHub/)
        assert.match(page, /npx cuttlely start/)
        assert.match(page, /git clone https:\/\/github\.com\/cuttlely\/cuttlely && cd cuttlely && docker compose up -d/)
        assert.match(page, /id="cl-flowise-npx"/)
        assert.match(page, /id="cl-flowise-compose"/)
        assert.doesNotMatch(page, /id="cl-flowise-start"/)
        assert.match(page, /localhost:43117/)
        assert.match(page, /Import Cuttlely JSON/)
        assert.match(page, /data-clip-slot/)
        assert.match(page, /mediaUrl\('\/media\/flowise-import-poster\.webp'\)/)
        assert.doesNotMatch(page, /data-src-webm/)
        assert.doesNotMatch(page, /data-src-mp4/)
        assert.doesNotMatch(page, /<source/)
        assert.equal(fs.existsSync(path.join(SITE, 'public/media/flowise-import-poster.webp')), true)
        assert.match(page, /One flow at a time/)
        assert.match(page, /Just the API/)
        assert.match(page, /POST \/api\/v1\/prediction\/:id/)
        assert.match(page, /cf_bakery_helper_7a2c/)
        assert.match(page, /About 300 nodes/)
        assert.match(page, /FLOWISE_\*/)
        assert.match(page, /CUTTLELY_\*/)
        assert.match(page, /Not affiliated with FlowiseAI\. Flowise names and trademarks remain with their owners\./)
        assert.match(page, /Send me a flow that breaks\./)
        assert.match(page, /issues\/new\?template=bug_report\.yml/)
        assert.match(page, /href="\/docs\/flowise-migration-wizard\/"/)
        assert.match(page, /The first Save publishes the flow/)
        assert.doesNotMatch(page, /opens a draft/)
        assert.doesNotMatch(page, /waitlist/i)
        assert.doesNotMatch(page, /runs your flows unchanged/i)
        assert.doesNotMatch(page, /sequential/i)
        assert.doesNotMatch(page, /multi-agent/i)
        assert.doesNotMatch(page, /whole[- ]install/i)
        assert.doesNotMatch(page, /~\.?\/\.flowise/)
    })

    it('redirects /migrate and /migrate/ to /flowise/ in Astro and on Render, and keeps the whitepaper redirects', () => {
        const astro = read('astro.config.mjs')
        assert.match(astro, /'\/migrate\/': '\/flowise\/'/)
        assert.doesNotMatch(astro, /'\/migrate': '\/flowise\/'/)
        const blueprint = read('render.yaml')
        assert.match(blueprint, /source: \/migrate\n\s+destination: \/flowise\//)
        assert.match(blueprint, /source: \/migrate\/\n\s+destination: \/flowise\//)
        assert.match(blueprint, /source: \/whitepaper/)
        assert.match(blueprint, /source: \/whitepaper\/\*/)
        assert.match(blueprint, /buildFilter:/)
    })

    it('has the import guide at /flowise/import-guide/, linked from /flowise/, with its body and both screenshots', () => {
        const guide = read('src/pages/flowise/import-guide.astro')
        assert.match(guide, /How to import a Flowise export into Cuttlely/)
        assert.match(guide, /guides\/flowise-import\/guide\.md/)
        assert.ok(guide.includes("rel: 'canonical', href: canonical"), 'the DEV copy is the canonical URL')
        const body = read('src/guides/flowise-import/guide.md')
        assert.match(body, /^Already have flows\? Bring them over\./)
        for (const image of ['import-wizard-upload.png', 'import-result-needs-credentials.png']) {
            assert.ok(body.includes(`](${image})`), `guide.md links ${image}`)
            assert.equal(fs.existsSync(path.join(SITE, 'src/guides/flowise-import', image)), true)
        }
        assert.match(read('src/pages/flowise.astro'), /href="\/flowise\/import-guide\/"/)
    })
})
