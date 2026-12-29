import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
    docOutPath,
    docRoute,
    filterChangelogForSite,
    plainText,
    readmeSection,
    rewriteLinks,
    rewriteTarget,
    sidebarFromIndex,
    SIDEBAR_OMIT,
    splitPage,
    sync
} from './sync-docs.mjs'

const REPO = 'https://github.com/cuttlely/cuttlely'

describe('sync-docs', () => {
    it('maps docs files to site routes and output paths', () => {
        assert.equal(docRoute('docs/README.md'), '/docs/')
        assert.equal(docRoute('docs/how-to/docker.md'), '/docs/how-to/docker/')
        assert.equal(docOutPath('docs/README.md'), 'docs/index.md')
        assert.equal(docOutPath('docs/api.md'), 'docs/api.md')
        assert.equal(docRoute('docs/how-to/README.md'), '/docs/how-to/')
        assert.equal(docOutPath('docs/how-to/README.md'), 'docs/how-to/index.md')
        assert.equal(rewriteTarget('./how-to/README.md', 'docs/README.md').url, '/docs/how-to/')
        assert.equal(rewriteTarget('./README.md#new-in-150', 'docs/how-to/auth-sso.md').url, '/docs/how-to/#new-in-150')
    })

    it('rewrites repository links to site routes or GitHub', () => {
        const from = 'docs/how-to/render.md'
        assert.equal(rewriteTarget('./docker.md#volumes', from).url, '/docs/how-to/docker/#volumes')
        assert.equal(rewriteTarget('../api.md', from).url, '/docs/api/')
        assert.equal(rewriteTarget('../../README.md#your-first-10-minutes', from).url, '/quickstart/')
        assert.equal(rewriteTarget('../../README.md#use-a-team-from-your-app', from).url, '/#use-a-team-from-your-app')
        assert.equal(rewriteTarget('../../SECURITY.md#report-a-vulnerability', from).url, '/security/#report-a-vulnerability')
        assert.equal(rewriteTarget('../../FAQ.md', from).url, '/faq/')
        assert.equal(rewriteTarget('../../NOTICE', from).url, '/credits/#notice')
        assert.equal(rewriteTarget('../../render.yaml', from, () => 'file').url, `${REPO}/blob/main/render.yaml`)
        assert.equal(rewriteTarget('../../examples/web-app', from, () => 'dir').url, `${REPO}/tree/main/examples/web-app`)
        assert.equal(rewriteTarget('https://render.com', from), null)
        assert.equal(rewriteTarget('https://cuttlely.com/media/products/testing.mp4?v=d1873063', from), null)
        assert.equal(rewriteTarget('#database', from), null)
    })

    it('keeps maintainer references out of site docs and directs readers to customer resources', () => {
        const { docs, sidebar } = sync({ write: false })
        const sidebarLinks = new Set(sidebar.flatMap(({ items }) => items.map(({ link }) => link)))
        for (const file of ['docs/reference/brand-architecture.md', 'docs/how-to/orchestrate-demo.md']) {
            assert.ok(!docs.includes(file))
            assert.ok(!sidebarLinks.has(docRoute(file)))
        }
        assert.equal(rewriteTarget('../reference/brand-architecture.md', 'docs/products/studio.md').url, '/platform/')
        assert.equal(rewriteTarget('./orchestrate-demo.md', 'docs/how-to/orchestrate.md').url, '/docs/how-to/orchestrate/')
    })

    it('leaves a poster image link and an absolute media link unchanged', () => {
        const md = [
            '[![Poster](../images/evaluations/testing-video-poster.png)](https://cuttlely.com/media/products/testing.mp4?v=d1873063)',
            '',
            '[Watch the testing run (56 seconds, sound on)](https://cuttlely.com/media/products/testing.mp4?v=d1873063)'
        ].join('\n')
        assert.equal(rewriteLinks(md, 'docs/how-to/tests-from-answers.md'), md)
    })

    it('leaves images, code blocks and inline code alone, and handles code in link text', () => {
        const md = [
            '![Shot](../images/a.png) and [Docker](./docker.md)',
            '[`examples/web-app`](../../examples/web-app)',
            'Run `[x](./y.md)` literally.',
            '```md',
            '[Docker](./docker.md)',
            '```'
        ].join('\n')
        const out = rewriteLinks(md, 'docs/how-to/render.md', () => 'dir').split('\n')
        assert.equal(out[0], '![Shot](../images/a.png) and [Docker](/docs/how-to/docker/)')
        assert.equal(out[1], `[\`examples/web-app\`](${REPO}/tree/main/examples/web-app)`)
        assert.equal(out[2], 'Run `[x](./y.md)` literally.')
        assert.equal(out[4], '[Docker](./docker.md)')
    })

    it('reports links to files that do not exist', () => {
        const problems = []
        rewriteLinks('[Gone](./gone.md)', 'docs/api.md', () => false, problems)
        assert.deepEqual(problems, ['docs/api.md: link to missing docs/gone.md'])
    })

    it('takes the title and description and drops the logo banner', () => {
        const page = splitPage('<p align="center">\n<img src="x.svg">\n</p>\n\n# Docs\n\nFirst **line** of [text](./a.md).\n\n## Next\n')
        assert.equal(page.title, 'Docs')
        assert.equal(page.description, 'First line of text.')
        assert.ok(!page.body.includes('<img'))
        assert.ok(page.body.startsWith('First'))
    })

    it('leaves no tag in a description, nested or not', () => {
        assert.equal(plainText('A <b>bold</b> <<script>script>x</script> word'), 'A bold script>x word')
        assert.equal(plainText('Keep a < b and c > d'), 'Keep a d')
    })

    it('cuts one README section', () => {
        const md = '# T\n\n## A\n\none\n\n```sh\n## not a heading\n```\n\n## B\n\ntwo\n'
        assert.equal(readmeSection(md, 'A'), 'one\n\n```sh\n## not a heading\n```')
        assert.throws(() => readmeSection(md, 'C'))
    })

    it('builds the sidebar from the docs index groups', () => {
        const index =
            '# Docs\n\n## Build\n\n-   [Harnesses](./how-to/harnesses.md). Teams.\n-   [Analyst](./how-to/analyst.md), see [this](./how-to/render.md#analyst-database).\n\n## Reference\n\n-   [Changelog](../CHANGELOG.md)\n'
        assert.deepEqual(sidebarFromIndex(index, {}), [
            {
                label: 'Build',
                items: [
                    { label: 'Harnesses', link: '/docs/how-to/harnesses/' },
                    { label: 'Analyst', link: '/docs/how-to/analyst/' }
                ]
            },
            { label: 'Reference', items: [{ label: 'Changelog', link: '/changelog/' }] }
        ])
    })

    it('keeps the Langflow import page off the generated sidebar', () => {
        assert.equal(SIDEBAR_OMIT.has('/docs/langflow-import/'), true)
    })

    it('drops the whitepaper changelog line for the site copy', () => {
        const md = [
            '## [1.3.0] - 2026-10-18',
            '',
            '### Added',
            '',
            '-   Keep this.',
            '-   The benchmark whitepaper is on the website at `/whitepaper/`, as a web page and a PDF.',
            '-   Also keep this.'
        ].join('\n')
        const out = filterChangelogForSite(md)
        assert.equal(out.includes('whitepaper'), false)
        assert.ok(out.includes('-   Keep this.'))
        assert.ok(out.includes('-   Also keep this.'))
    })
})

it('the quickstart ends with the Docker help the hero links to, then the star line', async () => {
    const { QUICKSTART_END } = await import('./sync-docs.mjs')
    assert.match(QUICKSTART_END, /\n## Docker not running\?\n/)
    assert.match(
        QUICKSTART_END,
        /- Install Docker Desktop, or Docker Engine on Linux\.\n- Start it\.\n- Check it with `docker info`, then run `npx cuttlely start` again\./
    )
    assert.ok(
        QUICKSTART_END.trimEnd().endsWith(
            '[Running? A star helps other developers find Cuttlely.](https://github.com/cuttlely/cuttlely?ref=quickstart-end)'
        )
    )
})

it('puts Start here first and lists the task guides and their references in the sidebar', () => {
    const { sidebar } = sync({ write: false })
    assert.deepEqual(sidebar[0].items[0], { label: 'Start here', link: '/docs/how-to/' })
    const build = sidebar.find(({ label }) => label === 'Build').items
    const reference = sidebar.find(({ label }) => label === 'Reference').items
    for (const topic of ['harnesses', 'analyst', 'query-lab', 'dashflows']) {
        assert.ok(
            build.some(({ link }) => link === `/docs/how-to/${topic}/`),
            `missing ${topic} task guide`
        )
        assert.ok(
            reference.some(({ link }) => link === `/docs/reference/${topic}/`),
            `missing ${topic} reference`
        )
    }
    assert.ok(sidebar.some(({ items }) => items.some(({ link }) => link === '/docs/release-highlights/')))
})
