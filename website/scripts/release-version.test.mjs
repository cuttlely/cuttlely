import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import { changelogLatestVersion, findRepoRoot, releaseVersion, repoRoot } from './release-version.mjs'

const tmpDirs = new Set()
after(() => {
    for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true })
})

describe('releaseVersion', () => {
    it('reads the stable release version from the package or changelog', () => {
        const version = releaseVersion()
        const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot(), 'package.json'), 'utf8'))
        assert.equal(version, pkg.version.includes('-') ? changelogLatestVersion() : pkg.version)
        assert.match(version, /^\d+\.\d+\.\d+$/)
    })

    it('matches the latest dated or planned stable CHANGELOG heading', () => {
        const changelog = fs.readFileSync(path.join(repoRoot(), 'CHANGELOG.md'), 'utf8')
        const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot(), 'package.json'), 'utf8'))
        const latest = pkg.version.includes('-')
            ? changelogLatestVersion()
            : /^## \[(\d+\.\d+\.\d+)\] - (?:Unreleased|\d{4}-\d{2}-\d{2})$/m.exec(changelog)?.[1]
        assert.equal(releaseVersion(), latest)
    })

    it('keeps prepared source and the latest dated release separate', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-version-'))
        tmpDirs.add(dir)
        fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'cuttlely-workspace', version: '10.0.0' }))
        fs.writeFileSync(path.join(dir, 'CHANGELOG.md'), '## [Unreleased]\n\n## [10.0.0] - Unreleased\n\n## [9.9.9] - 2026-11-27\n')
        assert.equal(releaseVersion(dir), '10.0.0')
        assert.equal(changelogLatestVersion(dir), '9.9.9')
    })

    it('keeps the latest stable release on a prerelease checkout', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-version-'))
        tmpDirs.add(dir)
        fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'cuttlely-workspace', version: '10.0.0-rc.1' }))
        fs.writeFileSync(path.join(dir, 'CHANGELOG.md'), '## [10.0.0] - Unreleased\n## [10.0.0-rc.1] - 2026-11-28\n## [9.9.9] - 2026-11-27\n')
        assert.equal(releaseVersion(dir), '9.9.9')
    })

    it('throws when package.json has no release version', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-version-'))
        tmpDirs.add(dir)
        fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'x', version: 'main' }))
        assert.throws(() => releaseVersion(dir), /not a release/)
    })

    it('finds the repo root from a nested website dist path', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-version-'))
        tmpDirs.add(dir)
        fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'cuttlely-workspace', version: '9.9.9' }))
        fs.writeFileSync(path.join(dir, 'CHANGELOG.md'), '## [9.9.9] - 2026-01-01\n')
        const websitePkg = path.join(dir, 'website')
        fs.mkdirSync(websitePkg)
        fs.writeFileSync(path.join(websitePkg, 'package.json'), JSON.stringify({ name: 'cuttlely-website', version: '1.0.0' }))
        const nested = path.join(dir, 'website', 'dist', '.prerender', 'chunks')
        fs.mkdirSync(nested, { recursive: true })
        assert.equal(findRepoRoot(nested), dir)
        assert.equal(releaseVersion(findRepoRoot(nested)), '9.9.9')
    })
})

describe('hero source', () => {
    it('does not hardcode a release version and reads releaseVersion()', () => {
        const hero = fs.readFileSync(new URL('../src/components/Hero.astro', import.meta.url), 'utf8')
        assert.match(hero, /releaseVersion\s*\(/)
        assert.match(hero, /from '\.\.\/\.\.\/scripts\/release-version\.mjs'/)
        assert.doesNotMatch(hero, /New in \d+\.\d+\.\d+/)
        assert.doesNotMatch(hero, /data-release-version="\d+\.\d+\.\d+"/)
    })
})
