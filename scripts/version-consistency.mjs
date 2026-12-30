// Release notices and example pins follow the prepared stable source version, or the latest dated stable release on prerelease checkouts.
// This deliberately does not scan changelogs, audit records, or arbitrary version mentions.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const VERSION = /\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?/g
const IMAGE_PIN = new RegExp(`\\bghcr\\.io/cuttlely/cuttlely:${VERSION.source}`, 'g')
const WIDGET_PIN = new RegExp(`@cuttlely/chat@${VERSION.source}`, 'g')

// Each row is required. `first` selects only the leading release notice, leaving
// older notices intact. Pins select only concrete image/widget versions, not
// :latest, :local, X.Y.Z, or unrelated dependency versions.
export const RELEASE_SPOTS = [
    {
        file: 'website/src/components/Hero.astro',
        label: 'hero badge',
        pattern: /\bNew in\b|\bdata-release-version\s*=/,
        values: /\bNew in\b[^:<\r\n]*|\bdata-release-version\s*=\s*(?:\{[^}\r\n]*\}|"[^"\r\n]*"|'[^'\r\n]*')/g,
        expression: true
    },
    { file: 'FAQ.md', label: 'FAQ title', pattern: /^# Cuttlely FAQ\b/ },
    { file: 'AGENTS.md', label: 'product introduction', pattern: /^Cuttlely\s+\d/ },
    ...['README.md', 'README.ja.md', 'README.ko.md'].map((file) => ({
        file,
        label: 'release headline',
        pattern: /^(?:\*\*|#{1,6}\s+)(?:New in\s+)?\d+\.\d+\.\d+/,
        // Only the lead version counts; the sentence may name a later release.
        values: /^(?:\*\*|#{1,6}\s+)(?:New in\s+)?\d+\.\d+\.\d+\S*/g,
        first: true,
        currentHeading: true
    })),
    ...[
        ['README.md', /^Release notes for\b/],
        ['README.ja.md', /^リリースノートの対象/],
        ['README.ko.md', /^이 릴리스 노트/],
        ['i18n/README-ZH.md', /^发行说明适用于/],
        ['i18n/README-TW.md', /^發行說明適用於/]
    ].map(([file, pattern]) => ({ file, label: 'current version and install pins', pattern, currentHeading: true })),
    { file: 'docs/how-to/README.md', label: 'New in heading', pattern: /^#{1,6}\s+New in\b/, first: true, currentHeading: true },
    {
        file: 'docs/releases.md',
        label: 'leading release notice',
        pattern: /^Version \*\*\d+\.\d+\.\d+\*\*/,
        first: true
    },
    {
        file: 'docs/upgrading.md',
        label: 'newest upgrading heading',
        pattern: /^## Upgrading to \d+\.\d+\.\d+/,
        first: true
    },
    {
        file: 'website/src/pages/index.astro',
        label: 'homepage next-steps label',
        pattern: /href=["']\/changelog\/["']/,
        first: true,
        expression: true,
        nextSteps: true
    },
    {
        file: 'docs/how-to/self-host.md',
        label: 'launcher pin',
        pattern: /\bnpx cuttlely@\d/,
        values: new RegExp(`\\bnpx cuttlely@${VERSION.source}`, 'g')
    },
    { file: 'docs/how-to/self-host.md', label: 'release image pin', pattern: /\bghcr\.io\/cuttlely\/cuttlely:\d/, values: IMAGE_PIN },
    { file: 'docs/how-to/docker.md', label: 'release image pin', pattern: /\bghcr\.io\/cuttlely\/cuttlely:\d/, values: IMAGE_PIN },
    { file: 'docs/how-to/share-and-embed.md', label: 'widget pin', pattern: /@cuttlely\/chat@\d/, values: WIDGET_PIN },
    {
        file: '.env.example',
        label: 'release image pin',
        pattern: /^\s*#?\s*CUTTLELY_IMAGE=ghcr\.io\/cuttlely\/cuttlely:\d/,
        values: IMAGE_PIN
    },
    { file: 'docker-compose.yml', label: 'release image pin', pattern: /\bghcr\.io\/cuttlely\/cuttlely:\d/, values: IMAGE_PIN },
    { file: 'render.yaml', label: 'release image pin', pattern: /^\s*url:\s*['"]?ghcr\.io\/cuttlely\/cuttlely:\d/, values: IMAGE_PIN }
]

// Omit past-release sections through their next sibling/parent heading. This
// also protects pins copied into historical sections of otherwise current guides.
function currentLines(text, currentHeading) {
    let historyDepth = null
    let keptNewIn = false
    return text.split(/\r?\n/).flatMap((text, index) => {
        const heading = /^\s{0,3}(#{1,6})\s+(.+)/.exec(text)
        if (heading) {
            const depth = heading[1].length
            if (historyDepth !== null && depth <= historyDepth) historyDepth = null
            const title = heading[2]
            const newIn = /^New in\b/i.test(title)
            const historical =
                /^(?:What changed in|What's new in|What was new in|New in|Past releases?|Previous releases?|Older releases?|Historical releases?|Release history|Audit history|Release\s+\d|Version\s+\d|\[?\d+\.\d+\.(?:\d+|x)\b)/i.test(
                    title
                )
            if (historical && !(currentHeading && newIn && !keptNewIn)) historyDepth ??= depth
            if (newIn) keptNewIn = true
        }
        return historyDepth === null ? [{ text, line: index + 1 }] : []
    })
}

// These examples ship in npm tarballs or accompany the checked install pins.
const COMPANION_PINS = {
    ...Object.fromEntries(['README.md', 'README.ja.md', 'README.ko.md'].map((file) => [file, /npx cuttlely@[\w.-]+/g])),
    'packages/cli/README.md': /The `[^ `]+` pin below selects the [^ ]+ maintenance release|--tag [^ ]+/g,
    'packages/chat-widget/README.md': /The [^ ]+ package matches a [^ ]+ server/g,
    'docs/how-to/docker.md': /selects the `[^`]+` maintenance release|--tag [^ `]+|version such as `[^`]+` pins one/g,
    'docs/how-to/share-and-embed.md': /for a [^ ]+ server/g,
    'docker-compose.yml': /pin the [^ ]+ release image/g
}
export const RELEASE_DOC_FILES = [
    ...new Set([
        ...RELEASE_SPOTS.map((spot) => spot.file),
        ...Object.keys(COMPANION_PINS),
        '.projects/cuttlely/README.md',
        'website/src/data/brands.mjs'
    ])
]

// The next-steps label may name the current release or point at the changelog
// with no version. A series such as 2.7, a stale patch, or platform.edition fails.
function nextStepsStaleVersion(value, expected) {
    const versions = [...new Set(value.match(VERSION) ?? [])]
    for (const version of versions) if (version !== expected) return version
    if (/platform\.edition/.test(value)) return 'platform.edition'
    const expectedSeries = expected.split('.').slice(0, 2).join('.')
    const series = [...value.matchAll(/(?<!\d\.)\b(\d+\.\d+)(?!\.\d)/g)].map((match) => match[1])
    for (const found of series) {
        if (found !== expectedSeries || !versions.includes(expected)) return found
    }
    return null
}

function upgradeAnchor(version) {
    return `upgrading-to-${String(version).replaceAll('.', '')}`
}

function firstMatchingLine(lines, pattern) {
    return lines.findIndex((line) => pattern.test(line))
}

// Insert the next release notice above the current one. The new notice links to
// the matching Upgrading to heading, including the dotless #upgrading-to-271 form.
function insertLeadingReleaseNotice(lines, version) {
    const index = firstMatchingLine(lines, /^Version \*\*\d+\.\d+\.\d+\*\*/)
    if (index < 0) return
    if (lines[index].startsWith(`Version **${version}**`)) {
        if (!lines[index].includes(`#${upgradeAnchor(version)}`)) {
            lines[index] = lines[index].replace(/#upgrading-to-\d+/, `#${upgradeAnchor(version)}`)
            if (!lines[index].includes(`#${upgradeAnchor(version)}`)) {
                lines[index] = `${lines[index].replace(/\s*$/, '')} [Upgrade checks](./upgrading.md#${upgradeAnchor(version)}).`
            }
        }
        return
    }
    lines.splice(index, 0, `Version **${version}**. [Upgrade checks](./upgrading.md#${upgradeAnchor(version)}).`, '')
}

function insertNewestUpgradeHeading(lines, version) {
    const index = firstMatchingLine(lines, /^## Upgrading to \d+\.\d+\.\d+/)
    if (index < 0) return
    if (lines[index] === `## Upgrading to ${version}`) return
    lines.splice(index, 0, `## Upgrading to ${version}`, '', 'Upgrade the server.', '')
}

export function latestStableVersion(changelog) {
    const match = /^## \[(\d+\.\d+\.\d+)\][ \t]+-[ \t]+\d{4}-\d{2}-\d{2}(?:[ \t]|$)/m.exec(changelog)
    if (!match) throw new Error('CHANGELOG.md has no dated stable release heading')
    return match[1]
}

// Prerelease artifacts have their own package instructions. The website and
// repository install instructions continue to describe the stable channel.
// Draft headlines sit above the current one with a visible "Upcoming" label. Promote
// only the requested version; earlier release descriptions and their links retain their dates.
export function releaseDocText(file, source, previous, version, previousStable = previous) {
    // Generated release PRs change manifests. Carry a handoff through the normal code gate.
    if (file === '.projects/cuttlely/README.md') {
        const marker = 'Source version for this checkout is ' + previous + '.'
        if (!source.split('\n').includes(marker)) throw new Error('Refresh the project handoff source version before preparing a release.')
        return source.replace(marker, 'Source version for this checkout is ' + version + '.')
    }

    const cli = file === 'packages/cli/README.md'
    const widget = file === 'packages/chat-widget/README.md'
    const prerelease = version.split('+', 1)[0].includes('-')
    const previousPrerelease = previous.split('+', 1)[0].includes('-')
    const packageDocs = cli || widget
    if (prerelease && !packageDocs) return source
    const sourceVersion = packageDocs ? previous : previousStable
    if (sourceVersion === version) return source
    if (file === 'website/src/data/brands.mjs') {
        const series = (v) => v.split('.').slice(0, 2).join('.')
        const marker = `const series = '${series(sourceVersion)}'`
        if (!source.split('\n').includes(marker)) throw new Error('Check the shared website series before preparing a release.')
        return source.replace(marker, `const series = '${series(version)}'`)
    }
    const replaceVersion = (value) => value.replace(VERSION, (found) => (found === sourceVersion ? version : found))
    const lines = source.split('\n')
    for (const spot of RELEASE_SPOTS.filter((spot) => spot.file === file)) {
        if (spot.label === 'release headline' || spot.label === 'New in heading') continue
        // Keep the previous notice and upgrade section. Preparation inserts the new leads above them.
        if (spot.label === 'leading release notice' || spot.label === 'newest upgrading heading') continue
        for (const { line, text } of currentLines(source, spot.currentHeading)) {
            if (!spot.pattern.test(text)) continue
            lines[line - 1] = spot.values ? lines[line - 1].replace(spot.values, replaceVersion) : replaceVersion(lines[line - 1])
            if (spot.first) break
        }
    }
    if (file === 'docs/releases.md') insertLeadingReleaseNotice(lines, version)
    if (file === 'docs/upgrading.md') insertNewestUpgradeHeading(lines, version)
    const companion = COMPANION_PINS[file]
    if (companion) {
        for (const { line } of currentLines(source, false)) lines[line - 1] = lines[line - 1].replace(companion, replaceVersion)
    }
    if (packageDocs && (prerelease || previousPrerelease)) {
        const suffix = prerelease ? `@${version}` : ''
        for (const { line } of currentLines(source, false)) {
            lines[line - 1] = cli
                ? lines[line - 1]
                      .replace(/\b(npx cuttlely|npm install -g cuttlely)(?:@[\w.-]+)?(?=[ `])/g, `$1${suffix}`)
                      .replace(/selects the [\w.-]+ (?:maintenance release|image)/, `selects the ${version} image`)
                      .replace(
                          'The full server needs the Python agent runtime that ships in the Docker image, so this package does not install the server.',
                          'This package starts the server from its Docker image.'
                      )
                : lines[line - 1].replace(/(npm install @cuttlely\/chat)(?:@[\w.-]+)?$/, `$1${suffix}`)
        }
    }
    if (path.basename(file).startsWith('README') && file !== 'docs/how-to/README.md') {
        const marker = /^(?:\*\*(?:Upcoming|次回|다음 릴리스|即将发布|即將發布)\*\* · )/
        for (const [i, line] of lines.entries()) {
            const promoted = line.replace(marker, '')
            if (promoted.startsWith(`**${version} `) || promoted.startsWith(`**${version}에서는`)) lines[i] = promoted
        }
    } else if (file === 'docs/how-to/README.md') {
        const i = lines.findIndex((line) => line.trimEnd() === `## Upcoming · New in ${version}`)
        if (i >= 0) lines[i] = lines[i].replace('Upcoming · ', '')
    }
    return lines.join('\n')
}

export function checkVersionConsistency(
    root = ROOT,
    expected = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version,
    files = new Map()
) {
    if (typeof expected !== 'string' || !expected) throw new Error('package.json:1: missing root version')
    const prerelease = expected.split('+', 1)[0].includes('-')
    const documentationVersion = prerelease ? latestStableVersion(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8')) : expected
    const versionSource = prerelease ? 'latest stable in CHANGELOG.md' : 'root package.json'
    const errors = []
    for (const spot of RELEASE_SPOTS) {
        if (!files.has(spot.file)) {
            try {
                files.set(spot.file, fs.readFileSync(path.join(root, spot.file), 'utf8'))
            } catch (error) {
                if (error.code !== 'ENOENT') throw error
                files.set(spot.file, null)
            }
        }
        const text = files.get(spot.file)
        const report = (line, found) =>
            errors.push(
                `VERSION-CONSISTENCY ${spot.file}:${line} (${spot.label}): found ${found}; expected ${documentationVersion} (${versionSource})`
            )
        if (text === null) {
            report(1, '<missing file>')
            continue
        }
        const candidates = currentLines(text, spot.currentHeading).filter(({ text }) => spot.pattern.test(text))
        const selected = spot.first ? candidates.slice(0, 1) : candidates
        if (!selected.length) {
            report(1, '<missing spot>')
            continue
        }
        for (const { text, line } of selected) {
            const value = spot.values ? (text.match(spot.values) ?? []).join('\n') : text
            const versions = new Set(value.match(VERSION) ?? [])
            if (spot.nextSteps) {
                const stale = nextStepsStaleVersion(value, documentationVersion)
                if (stale) report(line, stale)
                continue
            }
            if (!versions.size && !(spot.expression && /\{\s*version\s*\}/.test(value))) report(line, '<missing version>')
            for (const version of versions) if (version !== documentationVersion) report(line, version)
        }
    }
    return { expected: documentationVersion, spots: RELEASE_SPOTS.length, errors }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    try {
        const result = checkVersionConsistency(process.argv[2] ? path.resolve(process.argv[2]) : ROOT)
        if (result.errors.length) {
            process.stderr.write(result.errors.join('\n') + '\n')
            process.exitCode = 1
        } else process.stdout.write(`VERSION-CONSISTENCY: ${result.spots} release spots match ${result.expected}.\n`)
    } catch (error) {
        process.stderr.write(`VERSION-CONSISTENCY: ${error.message}\n`)
        process.exitCode = 1
    }
}
