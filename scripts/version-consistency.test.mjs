import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { RELEASE_DOC_FIXTURE as CONTENTS } from './fixtures/release-docs.mjs'
import { RELEASE_DOC_FILES, checkVersionConsistency, releaseDocText } from './version-consistency.mjs'

const SCRIPT = fileURLToPath(new URL('./version-consistency.mjs', import.meta.url))
const EXPECTED = '2.3.4'
const STALE = '2.3.3'

function fixture(t, changes = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'version-consistency-'))
    t.after(() => fs.rmSync(root, { recursive: true, force: true }))
    for (const [file, text] of Object.entries({ ...CONTENTS, ...changes })) {
        if (text === null) continue
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
        fs.writeFileSync(path.join(root, file), text)
    }
    return root
}

test('all designated release spots match the root package version', (t) => {
    const result = checkVersionConsistency(fixture(t))
    assert.equal(result.expected, EXPECTED)
    assert.equal(result.spots, 22)
    assert.deepEqual(result.errors, [])
})

for (const file of Object.keys(CONTENTS).filter((file) => file !== 'package.json')) {
    test(`a stale release in ${file} names its file, line, found version and expected version`, (t) => {
        const text = CONTENTS[file].replace(EXPECTED, STALE)
        const line = text.slice(0, text.indexOf(STALE)).split('\n').length
        const errors = checkVersionConsistency(fixture(t, { [file]: text })).errors
        assert.ok(errors.length > 0)
        assert.ok(
            errors.every((error) => error.includes(`${file}:${line} (`)),
            errors.join('\n')
        )
        assert.ok(
            errors.every((error) => error.includes(`found ${STALE}; expected ${EXPECTED}`)),
            errors.join('\n')
        )
    })

    test(`a missing designated file ${file} fails`, (t) => {
        const errors = checkVersionConsistency(fixture(t, { [file]: null })).errors
        assert.ok(
            errors.some((error) => error.includes(`${file}:1 `) && error.includes('<missing file>')),
            errors.join('\n')
        )
    })

    test(`missing release spots in ${file} fail`, (t) => {
        const errors = checkVersionConsistency(fixture(t, { [file]: '# Unrelated content\n' })).errors
        assert.ok(
            errors.some((error) => error.includes(`${file}:1 `) && error.includes('<missing spot>')),
            errors.join('\n')
        )
    })
}

test('each README headline and current-version line is required independently', (t) => {
    for (const file of ['README.md', 'README.ja.md', 'README.ko.md']) {
        for (const removed of ['release headline', 'current version and install pins']) {
            const text = CONTENTS[file]
                .split('\n')
                .filter((line) => (removed === 'release headline' ? !line.startsWith('**') : !line.includes('cuttlely@')))
                .join('\n')
            const errors = checkVersionConsistency(fixture(t, { [file]: text })).errors
            assert.equal(errors.length, 1)
            assert.ok(errors[0].includes(`(${removed}): found <missing spot>`), errors[0])
        }
    }
})

test('every version on a designated line is checked, including a second install pin', (t) => {
    const text = CONTENTS['README.md'].replace('cuttlely@2.3.4', 'cuttlely@2.3.3')
    const errors = checkVersionConsistency(fixture(t, { 'README.md': text })).errors
    assert.equal(errors.length, 1)
    assert.match(errors[0], /README\.md:5 .*found 2\.3\.3; expected 2\.3\.4/)
})

test('every concrete image or widget pin is checked', (t) => {
    for (const [file, pin] of [
        ['docs/how-to/docker.md', '`ghcr.io/cuttlely/cuttlely:2.3.3`'],
        ['docs/how-to/share-and-embed.md', '`@cuttlely/chat@2.3.3`'],
        ['docker-compose.yml', '    image: ghcr.io/cuttlely/cuttlely:2.3.3'],
        ['render.yaml', '      url: ghcr.io/cuttlely/cuttlely:2.3.3']
    ]) {
        const errors = checkVersionConsistency(fixture(t, { [file]: CONTENTS[file] + pin + '\n' })).errors
        assert.equal(errors.length, 1)
        assert.ok(errors[0].includes(file) && errors[0].includes(`found ${STALE}`), errors[0])
    }
})

test('hero copy and pin examples may mention unrelated dependency versions', (t) => {
    const changes = {
        'website/src/components/Hero.astro': '<strong>New in 2.3.4:</strong> Supports dependency 1.0.0.\n',
        'docs/how-to/docker.md': CONTENTS['docs/how-to/docker.md'].replace('for example', 'with dependency 1.0.0, for example'),
        'docs/how-to/share-and-embed.md':
            CONTENTS['docs/how-to/share-and-embed.md'] + 'Install `@cuttlely/chat@2.3.4` with dependency 1.0.0.\n'
    }
    assert.deepEqual(checkVersionConsistency(fixture(t, changes)).errors, [])
})

test('history, older notices, changelog entries and unrelated versions are exempt', (t) => {
    const history =
        '\n## What changed in 1.7.8?\n\n**1.7.8 added older features.**\nLatest stable was 1.7.8.\nUse `ghcr.io/cuttlely/cuttlely:1.7.8` and `@cuttlely/chat@1.7.8`.\n\n### Details\nOlder pins stay here: `@cuttlely/chat@1.7.7`.\n'
    const changes = Object.fromEntries(
        Object.entries(CONTENTS)
            .filter(([file]) => file.endsWith('.md'))
            .map(([file, text]) => [file, text + history])
    )
    changes['README.md'] = CONTENTS['README.md'] + '\n**1.7.7 fixed earlier features.**\n' + history
    changes['docs/how-to/README.md'] += '\n## New in 1.7.7\n\nOlder features.\n'
    changes['docs/how-to/docker.md'] += '\n## Previous releases\n`ghcr.io/cuttlely/cuttlely:1.7.6`\n'
    changes['CHANGELOG.md'] = '# Changelog\n\n## [1.7.8]\n\nOld release; `@cuttlely/chat@1.7.8`.\n'
    changes['docs/how-to/share-and-embed.md'] += '\n## Dependencies\nUse unrelated-library@1.0.0.\n'
    assert.deepEqual(checkVersionConsistency(fixture(t, changes)).errors, [])
})

test('a current pin after a historical section is still checked', (t) => {
    const file = 'docs/how-to/docker.md'
    const text =
        CONTENTS[file] + '\n## What changed in 1.7.8\n`ghcr.io/cuttlely/cuttlely:1.7.8`\n\n## Install\n`ghcr.io/cuttlely/cuttlely:2.3.3`\n'
    const errors = checkVersionConsistency(fixture(t, { [file]: text })).errors
    assert.equal(errors.length, 1)
    assert.ok(errors[0].includes(`found ${STALE}; expected ${EXPECTED}`), errors[0])
})

test('a historical section cannot stand in for a missing current spot', (t) => {
    const file = 'docs/how-to/docker.md'
    const errors = checkVersionConsistency(
        fixture(t, { [file]: '# Docker\n\n## What changed in 1.7.8\n`ghcr.io/cuttlely/cuttlely:2.3.4`\n' })
    ).errors
    assert.equal(errors.length, 1)
    assert.ok(errors[0].includes(`${file}:1 `) && errors[0].includes('<missing spot>'), errors[0])
})

test('similar past-release and audit headings exempt their pins', (t) => {
    const file = 'docs/how-to/docker.md'
    for (const heading of ['New in 1.7.8', "What's new in 1.7.8?", '1.7.8 release', '[1.7.8]', 'Version 1.7.8', 'Audit history']) {
        const text = CONTENTS[file] + `\n## ${heading}\n\nUse ghcr.io/cuttlely/cuttlely:1.7.8.\n`
        assert.deepEqual(checkVersionConsistency(fixture(t, { [file]: text })).errors, [], heading)
    }
})

test('the hero accepts a build-time version expression with the release marker', (t) => {
    const hero =
        '---\nimport { version } from "../../../package.json"\n---\n<strong data-release-version={version}>New in {version}:</strong>\n'
    assert.deepEqual(checkVersionConsistency(fixture(t, { 'website/src/components/Hero.astro': hero })).errors, [])
})

test('a boolean release marker on its own line is accepted with the build-time badge', (t) => {
    const hero = '<p data-release-version>\n    <strong>New in {version}:</strong> Current features.\n</p>\n'
    assert.deepEqual(checkVersionConsistency(fixture(t, { 'website/src/components/Hero.astro': hero })).errors, [])
})

test('a README may use a New in heading for its leading release notice', (t) => {
    const text = CONTENTS['README.md'].replace('**2.3.4 adds current features.**', '## New in 2.3.4')
    assert.deepEqual(checkVersionConsistency(fixture(t, { 'README.md': text })).errors, [])
})

test('a README headline may name a later release in its sentence; only the lead version counts', (t) => {
    const ok = CONTENTS['README.md'].replace(
        '**2.3.4 adds current features.**',
        '**2.3.4 adds current features.** The rest is tracked for 2.3.5.'
    )
    assert.deepEqual(checkVersionConsistency(fixture(t, { 'README.md': ok })).errors, [])
    const stale = ok.replace('**2.3.4 adds', '**2.3.3 adds')
    const errors = checkVersionConsistency(fixture(t, { 'README.md': stale })).errors
    assert.equal(errors.length, 1)
    assert.match(errors[0], /README\.md:3 .*found 2\.3\.3; expected 2\.3\.4/)
})

test('the release marker does not hide a stale literal hero badge or attribute', (t) => {
    for (const hero of [
        '<strong data-release-version={version}>New in 2.3.3:</strong>\n',
        '<strong data-release-version="2.3.3">New in {version}:</strong>\n'
    ]) {
        const errors = checkVersionConsistency(fixture(t, { 'website/src/components/Hero.astro': hero })).errors
        assert.equal(errors.length, 1)
        assert.match(errors[0], /Hero\.astro:1 .*found 2\.3\.3; expected 2\.3\.4/)
    }
})

test('a hero notice with no literal version or version expression fails', (t) => {
    const errors = checkVersionConsistency(
        fixture(t, { 'website/src/components/Hero.astro': '<strong>New in this release:</strong>\n' })
    ).errors
    assert.equal(errors.length, 1)
    assert.match(errors[0], /Hero\.astro:1 .*found <missing version>; expected 2\.3\.4/)
})

test('prerelease versions keep the stable notices and reject leaked preview pins', (t) => {
    const next = '2.4.0-rc.1+prep.2'
    const changes = {
        'package.json': CONTENTS['package.json'].replace(EXPECTED, next),
        'CHANGELOG.md': `## [2.4.0] - Unreleased\n\n## [2.4.0-rc.1] - 2026-11-28\n\n## [${EXPECTED}] - 2026-11-27\n`
    }
    const result = checkVersionConsistency(fixture(t, changes))
    assert.equal(result.expected, EXPECTED)
    assert.deepEqual(result.errors, [])
    changes['FAQ.md'] = `# Cuttlely FAQ (${next})\n`
    const { errors } = checkVersionConsistency(fixture(t, changes))
    assert.equal(errors.length, 1)
    assert.ok(errors[0].includes(`found ${next}; expected ${EXPECTED} (latest stable in CHANGELOG.md)`), errors[0])
})

test('prerelease package commands select that version without changing stable release docs', () => {
    const preview = '2.4.0-rc.1'
    for (const file of ['README.md', 'docs/how-to/docker.md', 'docker-compose.yml', 'render.yaml']) {
        assert.equal(releaseDocText(file, CONTENTS[file], EXPECTED, preview), CONTENTS[file])
    }
    const cli = 'npx cuttlely start\nThe `2.3.4` pin below selects the 2.3.4 maintenance release.\n'
    const widget = 'The 2.3.4 package matches a 2.3.4 server.\nnpm install @cuttlely/chat\n'
    const cliPreview = releaseDocText('packages/cli/README.md', cli, EXPECTED, preview)
    assert.equal(cliPreview, `npx cuttlely@${preview} start\nThe \`${preview}\` pin below selects the ${preview} image.\n`)
    assert.equal(
        releaseDocText('packages/chat-widget/README.md', widget, EXPECTED, preview),
        `The ${preview} package matches a ${preview} server.\nnpm install @cuttlely/chat@${preview}\n`
    )
    assert.match(releaseDocText('packages/cli/README.md', cliPreview, preview, '2.4.0', EXPECTED), /^npx cuttlely start/)
    const readme = '**Upcoming** · **2.4.0 adds a feature.**\n**2.3.4 previous feature.**\nRelease notes for **2.3.4**.\n'
    assert.equal(
        releaseDocText('README.md', readme, preview, '2.4.0', EXPECTED),
        '**2.4.0 adds a feature.**\n**2.3.4 previous feature.**\nRelease notes for **2.4.0**.\n'
    )
})

test('selectors follow moved lines rather than fixed line numbers', (t) => {
    const file = 'AGENTS.md'
    const text = '\n\n<!-- introduction -->\n' + CONTENTS[file].replace(EXPECTED, STALE)
    const errors = checkVersionConsistency(fixture(t, { [file]: text })).errors
    assert.equal(errors.length, 1)
    assert.match(errors[0], /AGENTS\.md:6 .*found 2\.3\.3; expected 2\.3\.4/)
})

test('the command exits successfully for a matching tree and nonzero with actionable diagnostics for stale or missing spots', (t) => {
    const env = { ...process.env }
    delete env.NODE_TEST_CONTEXT
    for (const [changes, status, diagnostic] of [
        [{}, 0, /VERSION-CONSISTENCY: 22 release spots match 2\.3\.4/],
        [{ 'FAQ.md': '# Cuttlely FAQ (2.3.3)\n' }, 1, /FAQ\.md:1 .*found 2\.3\.3; expected 2\.3\.4/],
        [{ 'FAQ.md': '# Missing title\n' }, 1, /FAQ\.md:1 .*found <missing spot>; expected 2\.3\.4/]
    ]) {
        const root = fixture(t, changes)
        const output = path.join(root, 'output.log')
        const fd = fs.openSync(output, 'w')
        let result
        try {
            result = spawnSync(process.execPath, [SCRIPT, root], { stdio: ['ignore', fd, fd], env })
        } finally {
            fs.closeSync(fd)
        }
        assert.ifError(result.error)
        const text = fs.readFileSync(output, 'utf8')
        assert.equal(result.status, status, text)
        assert.match(text, diagnostic)
    }
})

test('a release promotes only its own headline and leaves prior release history intact', () => {
    const source = '**Upcoming** · **2.3.5 adds a feature.**\n**2.3.4 previous feature.**\nRelease notes for **2.3.4**.\n'
    assert.equal(
        releaseDocText('README.md', source, '2.3.4', '2.3.5'),
        '**2.3.5 adds a feature.**\n**2.3.4 previous feature.**\nRelease notes for **2.3.5**.\n'
    )
    const pins = 'Use ghcr.io/cuttlely/cuttlely:2.3.4 with dependency 2.3.4.\n## Release history\nUse ghcr.io/cuttlely/cuttlely:2.3.4.\n'
    assert.equal(
        releaseDocText('docs/how-to/docker.md', pins, '2.3.4', '2.3.5'),
        'Use ghcr.io/cuttlely/cuttlely:2.3.5 with dependency 2.3.4.\n## Release history\nUse ghcr.io/cuttlely/cuttlely:2.3.4.\n'
    )
})

test('canonical release files promote the Render image pin without changing its settings', () => {
    assert.ok(RELEASE_DOC_FILES.includes('render.yaml'))
    const source = CONTENTS['render.yaml'].replace('2.3.4', '2.0.1')
    assert.equal(releaseDocText('render.yaml', source, '2.0.1', '2.0.2'), source.replace('2.0.1', '2.0.2'))
    assert.equal(releaseDocText('render.yaml', source, '2.0.1', '2.0.2-rc.1'), source)
    assert.equal(releaseDocText('render.yaml', source, '2.0.2-rc.1', '2.0.2', '2.0.1'), source.replace('2.0.1', '2.0.2'))
})

for (const reference of ['ghcr.io/cuttlely/cuttlely:latest', 'ghcr.io/other/cuttlely:2.3.4', 'ghcr.io/cuttlely/cuttlely:2.4.0-rc.1']) {
    test(`the Render release surface refuses ${reference}`, (t) => {
        const text = CONTENTS['render.yaml'].replace('ghcr.io/cuttlely/cuttlely:2.3.4', reference)
        const { errors } = checkVersionConsistency(fixture(t, { 'render.yaml': text }))
        assert.equal(errors.length, 1)
        assert.match(errors[0], /render\.yaml:/)
    })
}

test('release PRs carry the source version through RC and stable handoffs without rewriting receipts', () => {
    const file = '.projects/cuttlely/README.md'
    assert.ok(RELEASE_DOC_FILES.includes(file))
    const note = (v) => 'Source version for this checkout is ' + v + '.\n\nPublished 2.3.4.\n'
    const preview = '2.4.0-rc.1'
    assert.equal(releaseDocText(file, note(EXPECTED), EXPECTED, preview), note(preview))
    assert.equal(releaseDocText(file, note(preview), preview, '2.4.0', EXPECTED), note('2.4.0'))
    assert.throws(() => releaseDocText(file, note(STALE), EXPECTED, preview), /handoff/)
})

test('the release updates quick-start CLI commands without rewriting older release notes', () => {
    for (const file of ['README.md', 'README.ja.md', 'README.ko.md']) {
        const commands = ['start', 'logs', 'stop'].map((action) => 'npx cuttlely@2.3.4 ' + action).join('\n')
        const sample = commands + '\n## New in 2.3.3\nnpx cuttlely@2.3.3 start'
        assert.equal(releaseDocText(file, sample, '2.3.4', '2.3.5'), sample.replaceAll('@2.3.4', '@2.3.5'))
    }
})

test('the shared browser and website series follows stable minor releases only', () => {
    const file = 'website/src/data/brands.mjs'
    const before = "const series = '2.2'\n// Historical 2.2"
    assert.ok(RELEASE_DOC_FILES.includes(file))
    assert.equal(releaseDocText(file, before, '2.2.1', '2.3.0-rc.1'), before)
    assert.equal(releaseDocText(file, before, '2.3.0-rc.1', '2.3.0', '2.2.1'), "const series = '2.3'\n// Historical 2.2")
    assert.equal(releaseDocText(file, before, '2.2.1', '2.2.2'), before)
})

test('older release notices and upgrading headings stay when the lead matches', (t) => {
    assert.deepEqual(checkVersionConsistency(fixture(t)).errors, [])
    const staleLead = CONTENTS['docs/releases.md'].replace('Version **2.3.4**', 'Version **2.3.3**')
    const leadErrors = checkVersionConsistency(fixture(t, { 'docs/releases.md': staleLead })).errors
    assert.equal(leadErrors.length, 1)
    assert.match(leadErrors[0], /docs\/releases\.md:3 .*found 2\.3\.3; expected 2\.3\.4/)
    const staleUpgrade = CONTENTS['docs/upgrading.md'].replace('## Upgrading to 2.3.4', '## Upgrading to 2.3.3')
    const upgradeErrors = checkVersionConsistency(fixture(t, { 'docs/upgrading.md': staleUpgrade })).errors
    assert.equal(upgradeErrors.length, 1)
    assert.match(upgradeErrors[0], /docs\/upgrading\.md:3 .*found 2\.3\.3; expected 2\.3\.4/)
})

test('the homepage next-steps label must name the package version or omit a stale version', (t) => {
    const file = 'website/src/pages/index.astro'
    assert.deepEqual(
        checkVersionConsistency(fixture(t, { [file]: '<a href="/changelog/">Introducing CUTTLELY {version}</a>\n' })).errors,
        []
    )
    assert.deepEqual(checkVersionConsistency(fixture(t, { [file]: '<a href="/changelog/">Changelog</a>\n' })).errors, [])
    for (const label of ['Introducing CUTTLELY 2.3', 'Introducing CUTTLELY 2.3.3', 'Introducing {platform.edition}']) {
        const errors = checkVersionConsistency(fixture(t, { [file]: `<a href="/changelog/">${label}</a>\n` })).errors
        assert.equal(errors.length, 1, label)
        assert.ok(errors[0].includes(file) && errors[0].includes('homepage next-steps label'), errors[0])
    }
})

test('release preparation updates only the current release leads and leaves older notices', () => {
    const releases = CONTENTS['docs/releases.md']
    const preparedReleases = releaseDocText('docs/releases.md', releases, EXPECTED, '2.3.5')
    assert.match(preparedReleases, /^Version \*\*2\.3\.5\*\*.*#upgrading-to-235/m)
    assert.match(preparedReleases, /^Version \*\*2\.3\.4\*\*/m)
    assert.match(preparedReleases, /^Version \*\*2\.3\.3\*\*/m)
    const upgrading = CONTENTS['docs/upgrading.md']
    const preparedUpgrading = releaseDocText('docs/upgrading.md', upgrading, EXPECTED, '2.3.5')
    assert.match(preparedUpgrading, /^## Upgrading to 2\.3\.5$/m)
    assert.match(preparedUpgrading, /^## Upgrading to 2\.3\.4$/m)
    assert.match(preparedUpgrading, /^## Upgrading to 2\.3\.3$/m)
    const home = CONTENTS['website/src/pages/index.astro']
    assert.equal(releaseDocText('website/src/pages/index.astro', home, EXPECTED, '2.3.5'), home.replace('2.3.4', '2.3.5'))
})

test('preparing the next release keeps the previous upgrading heading and links the new notice to the new heading', () => {
    const next = '2.3.5'
    const releases = releaseDocText('docs/releases.md', CONTENTS['docs/releases.md'], EXPECTED, next)
    const upgrading = releaseDocText('docs/upgrading.md', CONTENTS['docs/upgrading.md'], EXPECTED, next)
    const lead = releases.split('\n').find((line) => line.startsWith('Version **'))
    const heading = upgrading.split('\n').find((line) => line.startsWith('## Upgrading to '))
    assert.equal(heading, `## Upgrading to ${next}`)
    assert.match(upgrading, /^## Upgrading to 2\.3\.4$/m)
    assert.match(lead, new RegExp(`Version \\*\\*${next}\\*\\*`))
    assert.match(lead, /\.\/upgrading\.md#upgrading-to-235/)
    assert.doesNotMatch(lead, /#upgrading-to-234/)
    assert.match(releases, /Version \*\*2\.3\.4\*\*.*#upgrading-to-234/)
})

test('the self-host launcher and image advance together without promoting prereleases', (t) => {
    const file = 'docs/how-to/self-host.md'
    const sample = CONTENTS[file] + 'Also supports Node 24.15.0.\n'
    assert.equal(releaseDocText(file, sample, EXPECTED, '2.4.0-rc.1'), sample)
    assert.equal(releaseDocText(file, sample, EXPECTED, '2.4.0'), sample.replaceAll(EXPECTED, '2.4.0'))
    for (const pin of ['cuttlely@2.3.4 start', 'ghcr.io/cuttlely/cuttlely:2.3.4']) {
        const stale = sample.replace(pin, pin.replace(EXPECTED, STALE))
        const errors = checkVersionConsistency(fixture(t, { [file]: stale })).errors
        assert.equal(errors.length, 1)
        assert.ok(errors[0].includes(file))
    }
})
