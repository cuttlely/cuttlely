import { createRequire } from 'node:module'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { redactPageText } from '../packages/harness/runtime/native-page-redaction.mjs'
import { flatHeadingSnapshots } from '../packages/harness/runtime/native-heading-outline.mjs'

const { load } = createRequire(new URL('../packages/components/package.json', import.meta.url))('cheerio')

test('a flat approved page has distinct compact and full accessibility snapshots', () => {
    const html = '<title>  Tea &amp; 茶 </title><main><p> Intro </p><h3>Café &amp; 茶</h3><p>On\n  sale</p><h1>Again</h1></main>'
    assert.deepEqual(flatHeadingSnapshots(load(html)), {
        title: 'Tea & 茶',
        compact: '- main\n  - heading "Café & 茶" [level=3, ref=e1]\n  - heading "Again" [level=1, ref=e2]',
        tree: '- main\n  - paragraph\n    - StaticText "Intro"\n  - heading "Café & 茶" [level=3, ref=e1]\n  - paragraph\n    - StaticText "On sale"\n  - heading "Again" [level=1, ref=e2]',
        elementCount: 2
    })
    const noHeading = flatHeadingSnapshots(load('<p>Notes</p>'))
    assert.equal(noHeading.compact, '(empty page)')
    assert.equal(noHeading.tree, '- paragraph\n  - StaticText "Notes"')
    assert.equal(noHeading.elementCount, 0)
})

test('compact snapshots retain key/value text and preceding less-indented lines within the block', () => {
    // The released scanner retains earlier paragraphs within the same top-level block.
    const page = flatHeadingSnapshots(load('<main><p>Previous</p><p>Quantity: 24</p></main>'))
    assert.equal(page.compact, '- main\n  - paragraph\n  - paragraph\n    - StaticText "Quantity: 24"')
    assert.equal(page.elementCount, 0)
    const printedRef = flatHeadingSnapshots(load('<p>Receipt [ref=e7]</p>'), { links: true })
    assert.match(printedRef.compact, /Receipt/)
    assert.equal(printedRef.refs.size, 0)
})

test('markup and text that need browser layout stay on the existing sandboxed path', () => {
    for (const html of [
        '<h1>Read <em>this</em></h1>',
        '<section><h1>Nested</h1></section>',
        '<h1>First</h1><a href="/follow">Link</a>',
        '<p></p><h2>Visible</h2>',
        '<h1>x&nbsp;y</h1>',
        '<h1>x\u200by</h1>',
        '<h2>読\n書</h2>',
        '<main>Stray text<h2>Title</h2></main>',
        '<h1>' + 'x'.repeat(21000) + '</h1>'
    ])
        assert.equal(flatHeadingSnapshots(load(html)), undefined)
})

test('page titles, URLs and both accessibility views are force-redacted without changing link references', async () => {
    const token = 'ghp_' + 'Q'.repeat(36)
    const bearer = 'eyJ' + 'A'.repeat(26) + '.BBBB.CCCC'
    const line = '- link "' + token + '" [ref=e2]'
    const page = { tree: line + '\n- paragraph "Bearer ' + bearer + '"', compact: line, title: 'Catalog ' + token }
    const url = 'https://catalog.example.invalid/' + token
    const result = await redactPageText(page, url)
    assert.deepEqual(result.compact, '- link "ghp_QQ...QQQQ" [ref=e2]')
    assert.equal(result.title, 'Catalog ghp_QQ...QQQQ')
    assert.equal(result.url, 'https://catalog.example.invalid/ghp_QQ...QQQQ')
    assert.ok(result.tree.startsWith(result.compact))
    assert.ok(!result.tree.includes(bearer))
    const stopped = AbortSignal.abort()
    await assert.rejects(redactPageText(page, url, stopped), (e) => e === stopped.reason)
})

test('an article and plain divs preserve the released snapshot order and landmark indentation', () => {
    const page = '<main><article><div><h2>One</h2></div><p>Body</p><div><div><h1>Two</h1></div></div></article></main>'
    const result = flatHeadingSnapshots(load(page))
    assert.equal(result.compact, '- main\n  - article\n    - heading "One" [level=2, ref=e1]\n    - heading "Two" [level=1, ref=e2]')
    assert.equal(
        result.tree,
        result.compact.replace('    - heading "Two"', '    - paragraph\n      - StaticText "Body"\n    - heading "Two"')
    )
    assert.equal(result.elementCount, 2)
    assert.equal(flatHeadingSnapshots(load('<article><div><p>Body</p></div></article>')).compact, '(empty page)')
    assert.equal(flatHeadingSnapshots(load('<article><div>Inline <h1>Title</h1></div></article>')), undefined)
})

test('scoped flat links reproduce the released references and authorize only the reviewed destination', () => {
    const render = (html) => flatHeadingSnapshots(load(html), { links: true })
    const page = render('<main><h1>Catalog</h1><a href="#reviewed">Shipping details</a><a href="#unreviewed">Other text</a></main>')
    const expected = '- main\n  - heading "Catalog" [level=1, ref=e1]\n  - link "Shipping details" [ref=e2]\n  - link "Other text" [ref=e3]'
    assert.equal(page.tree, expected)
    assert.equal(page.compact, expected)
    assert.equal(page.elementCount, 3)
    assert.deepEqual([...page.refs], ['e2'])
    const onlyLinks = render('<a href="#unreviewed">First</a><a href="#reviewed">Second</a>')
    assert.equal(onlyLinks.compact, '- generic\n  - link "First" [ref=e1]\n  - link "Second" [ref=e2]')
    assert.deepEqual([...onlyLinks.refs], ['e2'])
    assert.equal(render('<main><p>Detail</p></main>').refs.size, 0)
    for (const html of [
        '<a href="/other">Other</a>',
        '<a href="#reviewed" target="_blank">Link</a>',
        '<a href="#reviewed">Trailing </a>',
        '<div><a href="#reviewed">Nested</a></div><h1>Title</h1>',
        '<a href="#reviewed">L</a>'.repeat(17)
    ])
        assert.equal(render(html), undefined)
})

test('semantic tables retain released cell references, explicit row headers and compact omission of empty cells', () => {
    const body = '<tr><th scope="row">Tea</th><td>12</td></tr><tr><th scope="row">Juice</th><td></td></tr>'
    const table = '<table><thead><tr><th scope="col">Drink</th><th scope="col">Qty</th></tr></thead><tbody>' + body + '</tbody></table>'
    const page = flatHeadingSnapshots(load('<main>' + table + '<h1>Stock</h1></main>'), { links: true })
    assert.equal(page.elementCount, 6)
    assert.equal(page.refs.size, 0)
    assert.match(page.tree, /columnheader "Drink" \[ref=e5\]/)
    assert.match(page.tree, /rowheader "Tea" \[ref=e2\]/)
    assert.match(page.tree, /cell "12" \[ref=e3\]/)
    assert.match(page.tree, /heading "Stock" \[level=1, ref=e1\]$/)
    assert.equal(page.compact, page.tree.replace('\n      - cell\n', '\n'))
    for (const content of [
        '<table><tr><td>Layout</td></tr></table>',
        '<table><tr><th>A</th><th>B</th></tr><tr><td>C</td></tr></table>',
        '<table><tr><th>A</th></tr><tr><td><a href="#reviewed">Link</a></td></tr></table>'
    ])
        assert.equal(flatHeadingSnapshots(load(content), { links: true }), undefined)
})

test('identified table bodies expose a rowgroup and retain compact cell references', () => {
    const render = (value) =>
        flatHeadingSnapshots(
            load('<table><thead><tr><th>Column</th></tr></thead><tbody id="group"><tr><td>' + value + '</td></tr></tbody></table>'),
            { links: true }
        )
    const named = render('Value')
    assert.equal(named.tree, named.compact)
    assert.match(named.tree, /columnheader "Column" \[ref=e1\]/)
    assert.match(named.tree, /cell "Value" \[ref=e2\]/)
    const empty = render('')
    assert.equal(empty.tree, empty.compact + '\n  - rowgroup\n    - row\n      - cell')
})

test('duplicate inline link names retain individual grants and inter-link spaces appear only in full output', () => {
    const html = '<main><div><a href="#unreviewed"><span>Open</span></a>\n  <a href="#reviewed"><b>Open</b></a></div></main>'
    const result = flatHeadingSnapshots(load(html), { links: true })
    assert.deepEqual([...result.refs], ['e2'])
    assert.equal(result.elementCount, 2)
    const start = '- main\n  - generic\n    - link "Open" [ref=e1]'
    const end = '\n    - link "Open" [ref=e2]'
    assert.equal(result.compact, start + end)
    assert.equal(result.tree, start + '\n    - StaticText " "' + end)
    assert.equal(flatHeadingSnapshots(load(html.replaceAll('Open', '案内')), { links: true }), undefined)
})

test('a reviewed link can have an accessible name distinct from the visible text or icon', () => {
    const page = flatHeadingSnapshots(
        load(
            '<main><a aria-label="Track" href="#unreviewed">View</a> <a title="Details" aria-label="Track" href="#reviewed"><img alt="Map"></a></main>'
        ),
        { links: true }
    )
    assert.equal(page.compact, '- main\n  - link "Track" [ref=e1]\n  - link "Track" [ref=e2]')
    assert.equal(
        page.tree,
        '- main\n  - link "Track" [ref=e1]\n    - StaticText "View"\n  - StaticText " "\n  - link "Track" [ref=e2]\n    - image "Map"'
    )
    assert.deepEqual([...page.refs], ['e2'])
})

test('image descriptions and unnamed links retain the released full and compact snapshots', () => {
    const render = (html) => flatHeadingSnapshots(load(html), { links: true })
    const page = render(
        '<main><h1>Depots</h1><img alt=""><a href="#unreviewed"><img></a> <a href="#reviewed"><img alt="North   depot"></a></main>'
    )
    assert.deepEqual([...page.refs], ['e3'])
    assert.equal(page.elementCount, 3)
    assert.equal(page.compact, '- main\n  - heading "Depots" [level=1, ref=e1]\n  - link [ref=e2]\n  - link "North depot" [ref=e3]')
    assert.equal(
        page.tree,
        page.compact.replace('\n  - link "North depot"', '\n    - image\n  - StaticText " "\n  - link "North depot"') +
            '\n    - image "North depot"'
    )
    assert.equal(render('<img alt="">').tree, '(empty page)')
    assert.equal(render('<img>').tree, '- image')
    assert.equal(render('<img title="North">').tree, '- image "North"')
    assert.equal(render('<img alt="" title="North">').tree, '- image')
    assert.equal(render('<img alt="South" title="North">').tree, '- image "South"')
    assert.equal(render('<img alt="North">').compact, '(empty page)')
})
