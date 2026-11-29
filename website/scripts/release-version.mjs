// The website presents the stable release even on a prerelease checkout.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { latestStableVersion } from '../../scripts/version-consistency.mjs'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))

function packageName(dir) {
    const pkgPath = join(dir, 'package.json')
    if (!existsSync(pkgPath)) return null
    try {
        return JSON.parse(readFileSync(pkgPath, 'utf8')).name
    } catch {
        return null
    }
}

/** Walk up from start until the repo root (cuttlely-workspace + CHANGELOG.md). */
export function findRepoRoot(start = SCRIPT_DIR) {
    let dir = start
    while (true) {
        if (packageName(dir) === 'cuttlely-workspace' && existsSync(join(dir, 'CHANGELOG.md'))) {
            return dir
        }
        const parent = dirname(dir)
        if (parent === dir) {
            throw new Error(`cannot find the cuttlely-workspace root from ${start}`)
        }
        dir = parent
    }
}

export function repoRoot() {
    return findRepoRoot()
}

export function releaseVersion(root = findRepoRoot()) {
    const pkgPath = join(root, 'package.json')
    const version = JSON.parse(readFileSync(pkgPath, 'utf8')).version
    if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.test(version)) {
        throw new Error(`root package.json version is not a release: ${JSON.stringify(version)}`)
    }
    return version.includes('-') ? changelogLatestVersion(root) : version
}

// Use the published README headline so the homepage and its badge change on the same release commit.
export function releaseHeadline(version, root = findRepoRoot()) {
    const prefix = `**${version} `
    const line = readFileSync(join(root, 'README.md'), 'utf8')
        .split(/\r?\n/)
        .find((entry) => entry.startsWith(prefix))
    const end = line?.indexOf('**', prefix.length) ?? -1
    if (end < 0) throw new Error(`README.md has no release headline for ${version}`)
    return `Cuttlely ${line.slice(prefix.length, end)}`
}

/** The latest dated stable heading in CHANGELOG.md, skipping ## [Unreleased]. */
export function changelogLatestVersion(root = findRepoRoot()) {
    return latestStableVersion(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'))
}
