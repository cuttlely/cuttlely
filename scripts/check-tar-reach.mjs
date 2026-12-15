// Fail CI when the facts that keep tar / node-pre-gyp / cmake-js unreachable change.
// Re-run the tar reachability review (issues #709 and #711), then update
// scripts/tar-reach-baseline.json in the same PR.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = path.resolve(HERE, '..')
export const BASELINE_PATH = path.join(HERE, 'tar-reach-baseline.json')

const REVIEW = 'Re-run the tar reachability review (issues #709 and #711), then update scripts/tar-reach-baseline.json in the same PR.'

const WATCHED = new Set(['tar', '@mapbox/node-pre-gyp', 'cmake-js'])
const DEP_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']

const SOURCE_EXT = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.sh', '.yml', '.yaml'])
const G2_EXCLUDE_PREFIXES = [
    'pnpm-lock.yaml',
    'CHANGELOG.md',
    '.projects/',
    'docs/',
    'website/',
    'i18n/',
    'patches/',
    'scripts/check-tar-reach.mjs',
    'scripts/check-tar-reach.test.mjs',
    'scripts/tar-reach-baseline.json'
]

const SPECIFIER_RE = /(require\(|from |import\()\s*['"](tar|@mapbox\/node-pre-gyp|cmake-js)(\/[^'"]*)?['"]/
const CLI_RE = /(npx|pnpm (dlx|exec)|\bnode_modules\/\.bin\/)\s*(node-pre-gyp|cmake-js)\b/
const G4_FORBIDDEN_RE = /pnpm\s+approve-builds\b|--build-from-source\b|NODEJS_ORG_MIRROR\b|--dist-url\b|--disturl\b/
const G4_REBUILD_RE = /\bpnpm(?:\s+-r)?\s+rebuild\b([^\n]*)/g
const NPM_CONFIG_BUILD_FROM_SOURCE_RE = /\bnpm_config_build_from_source\b/

export function loadBaseline(file = BASELINE_PATH) {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
}

export function equalSorted(a, b) {
    const left = [...a].map(String).sort()
    const right = [...b].map(String).sort()
    return left.length === right.length && left.every((value, i) => value === right[i])
}

export function packageNameFromKey(key) {
    const base = String(key || '')
        .trim()
        .replace(/^['"]|['"]$/g, '')
        .split('(')[0]
    if (!base) return ''
    if (base.startsWith('@')) {
        const at = base.indexOf('@', 1)
        return at === -1 ? base : base.slice(0, at)
    }
    const at = base.lastIndexOf('@')
    return at === -1 ? base : base.slice(0, at)
}

export function majorFromDepVersion(value) {
    const text = String(value || '').trim()
    const match = text.match(/^(\d+)/)
    return match ? Number(match[1]) : null
}

/** Minimal pnpm-lock.yaml v9 reader (no YAML library). */
export function parsePnpmLockfile(text) {
    const lines = String(text || '').split(/\r?\n/)
    let lockfileVersion = null
    const importers = {}
    const snapshots = {}
    let section = null
    let importer = null
    let snapshot = null
    let depField = null
    let importerDepField = null

    const startImporter = (name) => {
        importer = name
        importers[name] = {
            dependencies: {},
            devDependencies: {},
            optionalDependencies: {}
        }
        importerDepField = null
        snapshot = null
        depField = null
    }

    const startSnapshot = (key) => {
        snapshot = key
        snapshots[key] = { dependencies: {}, optionalDependencies: {} }
        depField = null
        importer = null
        importerDepField = null
    }

    for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i]
        const versionMatch = line.match(/^lockfileVersion:\s*['"]?([^'"]+)['"]?\s*$/)
        if (versionMatch) {
            lockfileVersion = versionMatch[1]
            continue
        }
        if (line === 'importers:') {
            section = 'importers'
            continue
        }
        if (line === 'packages:') {
            section = 'packages'
            importer = null
            snapshot = null
            continue
        }
        if (line === 'snapshots:') {
            section = 'snapshots'
            importer = null
            snapshot = null
            continue
        }
        if (section === 'importers') {
            const importerMatch = line.match(/^  (\.[^:]*|[^:].*):$/)
            if (importerMatch) {
                startImporter(importerMatch[1])
                continue
            }
            if (!importer) continue
            if (/^    (dependencies|devDependencies|optionalDependencies):$/.test(line)) {
                importerDepField = line.trim().replace(':', '')
                continue
            }
            if (importerDepField && /^      [^ :]+:$/.test(line)) {
                const name = line
                    .trim()
                    .replace(/:$/, '')
                    .replace(/^['"]|['"]$/g, '')
                // Look ahead for version: line; record the dependency name either way.
                importers[importer][importerDepField][name] = true
                continue
            }
            if (/^    [a-zA-Z]/.test(line) && !line.startsWith('      ')) {
                importerDepField = null
            }
            continue
        }
        if (section === 'snapshots') {
            const snapMatch = line.match(/^  (.+):$/)
            if (snapMatch && !line.startsWith('    ')) {
                startSnapshot(snapMatch[1].replace(/^['"]|['"]$/g, ''))
                continue
            }
            if (!snapshot) continue
            if (/^    (dependencies|optionalDependencies):$/.test(line)) {
                depField = line.trim().replace(':', '')
                continue
            }
            if (depField && /^      (\S+):\s*(.+)\s*$/.test(line)) {
                const m = line.match(/^      (\S+):\s*(.+)\s*$/)
                const rawName = m[1].replace(/^['"]|['"]$/g, '')
                snapshots[snapshot][depField][rawName] = m[2].trim()
                continue
            }
            if (/^    [a-zA-Z]/.test(line) && !line.startsWith('      ')) {
                depField = null
            }
        }
    }

    return { lockfileVersion, importers, snapshots }
}

function fail(failures, rule, file, line, detail) {
    const loc = line ? `${file}:${line}` : file
    failures.push({ rule, file: loc, detail })
}

function readJson(file) {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function gitLsFiles(root) {
    const result = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    if (result.status !== 0) throw new Error(`git ls-files failed: ${result.stderr}`)
    return result.stdout.split('\0').filter(Boolean)
}

function isG2Excluded(file) {
    const normalized = file.replace(/\\/g, '/')
    return G2_EXCLUDE_PREFIXES.some((prefix) => {
        if (prefix.endsWith('/')) return normalized === prefix.slice(0, -1) || normalized.startsWith(prefix)
        return normalized === prefix
    })
}

function isSourcePath(file) {
    const normalized = file.replace(/\\/g, '/')
    const base = path.basename(normalized)
    if (base === 'Dockerfile' || base.startsWith('Dockerfile.')) return true
    const ext = path.extname(base)
    return SOURCE_EXT.has(ext)
}

function listPackageJsonFiles(root) {
    const files = [path.join(root, 'package.json')]
    const packagesDir = path.join(root, 'packages')
    if (!fs.existsSync(packagesDir)) return files
    for (const entry of fs.readdirSync(packagesDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue
        const pkg = path.join(packagesDir, entry.name, 'package.json')
        if (fs.existsSync(pkg)) files.push(pkg)
    }
    return files
}

function scanTextForSpecifiers(content) {
    const hits = []
    const lines = String(content || '').split(/\r?\n/)
    for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i]
        if (SPECIFIER_RE.test(line) || CLI_RE.test(line)) hits.push(i + 1)
        SPECIFIER_RE.lastIndex = 0
        CLI_RE.lastIndex = 0
    }
    return hits
}

function depsOfSnapshot(snap) {
    return { ...(snap.dependencies || {}), ...(snap.optionalDependencies || {}) }
}

function collectTarConsumers(snapshots) {
    const consumers = new Set()
    for (const [key, snap] of Object.entries(snapshots)) {
        const deps = depsOfSnapshot(snap)
        if (Object.prototype.hasOwnProperty.call(deps, 'tar')) consumers.add(packageNameFromKey(key))
    }
    return consumers
}

function collectParents(snapshots, target) {
    const parents = new Set()
    for (const [key, snap] of Object.entries(snapshots)) {
        const deps = depsOfSnapshot(snap)
        if (Object.prototype.hasOwnProperty.call(deps, target)) parents.add(packageNameFromKey(key))
    }
    return parents
}

function checkNodeGypTarMajors(snapshots, failures) {
    for (const [key, snap] of Object.entries(snapshots)) {
        const name = packageNameFromKey(key)
        if (name !== 'node-gyp') continue
        const base = key.split('(')[0]
        const version = base.slice('node-gyp@'.length)
        const major = Number(String(version).split('.')[0])
        const tarValue = depsOfSnapshot(snap).tar
        const tarMajor = majorFromDepVersion(tarValue)
        if (major === 12) {
            if (tarMajor !== 7) {
                fail(
                    failures,
                    'G7',
                    'pnpm-lock.yaml',
                    null,
                    `node-gyp@${version} resolves tar ${tarValue || '(missing)'}; node-gyp and tar majors must move together`
                )
            }
        } else if (major === 13) {
            if (tarMajor !== 8) {
                fail(
                    failures,
                    'G7',
                    'pnpm-lock.yaml',
                    null,
                    `node-gyp@${version} resolves tar ${tarValue || '(missing)'}; node-gyp and tar majors must move together`
                )
            }
        } else {
            fail(
                failures,
                'G7',
                'pnpm-lock.yaml',
                null,
                `unknown node-gyp major ${major} in ${key}; node-gyp and tar majors must move together`
            )
        }
    }
}

function checkBuilderInstallScripts(root, baseline, failures) {
    const scripts = baseline.allowedBuilderInstallScripts || {}
    const allowed = new Set(baseline.onlyBuiltDependencies || [])
    for (const key of Object.keys(scripts)) {
        const name = packageNameFromKey(key.includes('@') ? key : `${key}@0`)
        // keys are name@version
        const pkgName = key.startsWith('@') ? key.replace(/@[^@]+$/, '') : key.split('@')[0]
        if (!allowed.has(pkgName)) {
            fail(failures, 'G1', 'scripts/tar-reach-baseline.json', null, `allowedBuilderInstallScripts has unexpected builder ${key}`)
        }
    }
    for (const name of allowed) {
        const keys = Object.keys(scripts).filter((key) => key === name || key.startsWith(`${name}@`))
        if (keys.length === 0) {
            fail(failures, 'G1', 'scripts/tar-reach-baseline.json', null, `allowedBuilderInstallScripts missing entry for ${name}`)
            continue
        }
        for (const key of keys) {
            const version = key.slice(name.length + 1)
            const candidates = [path.join(root, 'node_modules', name, 'package.json'), ...globInstalledPackageJson(root, name, version)]
            for (const candidate of candidates) {
                if (!fs.existsSync(candidate)) continue
                const pkg = readJson(candidate)
                const install = pkg.scripts?.install || ''
                if (install !== scripts[key]) {
                    fail(
                        failures,
                        'G1',
                        path.relative(root, candidate).replace(/\\/g, '/'),
                        null,
                        `install script for ${key} changed (baseline must stay in sync)`
                    )
                }
                break
            }
        }
    }
}

function globInstalledPackageJson(root, name, version) {
    const pnpm = path.join(root, 'node_modules', '.pnpm')
    if (!fs.existsSync(pnpm)) return []
    const prefix = `${name}@${version}`
    const out = []
    for (const entry of fs.readdirSync(pnpm)) {
        if (!entry.startsWith(prefix) && !entry.startsWith(prefix.replace('/', '+'))) continue
        const candidate = path.join(pnpm, entry, 'node_modules', name, 'package.json')
        if (fs.existsSync(candidate)) out.push(candidate)
    }
    return out
}

function checkG1(root, baseline, failures) {
    const pkg = readJson(path.join(root, 'package.json'))
    const list = [...(pkg.pnpm?.onlyBuiltDependencies || [])].sort()
    const expected = [...(baseline.onlyBuiltDependencies || [])].sort()
    if (!equalSorted(list, expected)) {
        fail(
            failures,
            'G1',
            'package.json',
            null,
            `pnpm.onlyBuiltDependencies is [${list.join(', ')}]; baseline expects [${expected.join(', ')}]`
        )
    }
    if (pkg.pnpm?.dangerouslyAllowAllBuilds) {
        fail(failures, 'G1', 'package.json', null, 'dangerouslyAllowAllBuilds must not appear')
    }

    const scanFiles = [path.join(root, 'pnpm-workspace.yaml'), path.join(root, '.npmrc'), ...listPackageJsonFiles(root).slice(1)]
    for (const abs of scanFiles) {
        if (!fs.existsSync(abs)) continue
        const rel = path.relative(root, abs).replace(/\\/g, '/')
        const text = fs.readFileSync(abs, 'utf8')
        if (/dangerouslyAllowAllBuilds/.test(text) || /onlyBuiltDependencies/.test(text)) {
            fail(failures, 'G1', rel, null, 'build-allow setting must stay only in root package.json pnpm.onlyBuiltDependencies')
        }
    }
    const npmrc = path.join(root, '.npmrc')
    if (fs.existsSync(npmrc)) {
        const text = fs.readFileSync(npmrc, 'utf8')
        if (/onlyBuiltDependencies|dangerouslyAllowAllBuilds|neverBuiltDependencies|ignoredBuiltDependencies/.test(text)) {
            fail(failures, 'G1', '.npmrc', null, 'build-allow setting must not appear in .npmrc')
        }
    }

    checkBuilderInstallScripts(root, baseline, failures)
}

function checkG2(root, baseline, failures, files) {
    void baseline
    for (const file of files) {
        if (isG2Excluded(file) || !isSourcePath(file)) continue
        const abs = path.join(root, file)
        if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) continue
        let text
        try {
            text = fs.readFileSync(abs, 'utf8')
        } catch {
            continue
        }
        for (const line of scanTextForSpecifiers(text)) {
            fail(failures, 'G2', file, line, 'new use of tar, @mapbox/node-pre-gyp, or cmake-js in source')
        }
    }

    for (const abs of listPackageJsonFiles(root)) {
        const rel = path.relative(root, abs).replace(/\\/g, '/')
        const pkg = readJson(abs)
        const isRoot = rel === 'package.json'
        for (const field of DEP_FIELDS) {
            const deps = pkg[field] || {}
            for (const name of Object.keys(deps)) {
                if (!WATCHED.has(name)) continue
                fail(failures, 'G2', rel, null, `${field} lists ${name}`)
            }
        }
        if (isRoot) {
            const overrides = pkg.pnpm?.overrides || {}
            for (const name of Object.keys(overrides)) {
                if (name === 'tar') continue
                if (WATCHED.has(name) || name.startsWith('tar@') || name.includes('>tar')) {
                    // canvas-style exclusions are fine; only tar is the allowed watched override.
                    if (name === '@mapbox/node-pre-gyp' || name === 'cmake-js') {
                        fail(failures, 'G2', rel, null, `pnpm.overrides lists ${name}`)
                    }
                }
            }
        } else if (pkg.pnpm?.overrides) {
            for (const name of Object.keys(pkg.pnpm.overrides)) {
                if (WATCHED.has(name) || name === 'tar') {
                    fail(failures, 'G2', rel, null, `pnpm.overrides lists ${name}`)
                }
            }
        }
    }
}

function checkG3(root, baseline, failures, lock) {
    if (!String(lock.lockfileVersion || '').startsWith('9.')) {
        fail(failures, 'G3', 'pnpm-lock.yaml', null, `unknown lockfileVersion ${lock.lockfileVersion}; parser supports 9.x only`)
        return
    }

    const consumers = collectTarConsumers(lock.snapshots)
    const allowedConsumers = new Set(baseline.tarConsumers || [])
    for (const name of consumers) {
        if (!allowedConsumers.has(name)) {
            fail(failures, 'G3', 'pnpm-lock.yaml', null, `snapshot depends on tar via unexpected package ${name}`)
        }
    }

    for (const target of ['@mapbox/node-pre-gyp', 'cmake-js']) {
        const parents = collectParents(lock.snapshots, target)
        const allowed = new Set((baseline.allowedParents && baseline.allowedParents[target]) || [])
        for (const parent of parents) {
            if (!allowed.has(parent)) {
                fail(failures, 'G3', 'pnpm-lock.yaml', null, `parent of ${target} outside allow list: ${parent}`)
            }
        }
    }

    for (const [importer, data] of Object.entries(lock.importers || {})) {
        for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
            for (const name of Object.keys(data[field] || {})) {
                if (WATCHED.has(name)) {
                    fail(failures, 'G3', 'pnpm-lock.yaml', null, `importer ${importer} lists ${name} in ${field}`)
                }
            }
        }
    }

    checkNodeGypTarMajors(lock.snapshots, failures)
}

function rebuildNames(fragment) {
    const cleaned = String(fragment || '')
        .replace(/\\/g, ' ')
        .replace(/[|&;].*$/, '')
        .replace(/2>&1.*/, '')
        .trim()
    if (!cleaned) return []
    return cleaned
        .split(/\s+/)
        .map((part) => part.trim())
        .filter(Boolean)
        .filter((part) => !part.startsWith('-') && part !== '\\')
}

function joinContinuedLines(text) {
    const raw = String(text || '').split(/\r?\n/)
    const lines = []
    for (let i = 0; i < raw.length; i += 1) {
        let line = raw[i]
        const start = i + 1
        while (/\\$/.test(line) && i + 1 < raw.length) {
            line = `${line.replace(/\\$/, '')} ${raw[i + 1].trim()}`
            i += 1
        }
        lines.push({ text: line, line: start })
    }
    return lines
}

function checkG4Content(rel, text, baseline, failures) {
    const exemptions = baseline.g4Exemptions || {}
    const exempt = Object.prototype.hasOwnProperty.call(exemptions, rel)
    const allowed = new Set(baseline.rebuildAllowed || [])
    for (const { text: line, line: lineNo } of joinContinuedLines(text)) {
        if (!exempt) {
            if (G4_FORBIDDEN_RE.test(line) || NPM_CONFIG_BUILD_FROM_SOURCE_RE.test(line)) {
                fail(failures, 'G4', rel, lineNo, 'forbidden build invocation or mirror flag')
            }
            G4_FORBIDDEN_RE.lastIndex = 0
        }
        G4_REBUILD_RE.lastIndex = 0
        let match
        while ((match = G4_REBUILD_RE.exec(line))) {
            if (exempt) continue
            const names = rebuildNames(match[1])
            if (names.length === 0) {
                fail(failures, 'G4', rel, lineNo, 'bare pnpm rebuild is not allowed')
                continue
            }
            for (const name of names) {
                if (!allowed.has(name)) {
                    fail(failures, 'G4', rel, lineNo, `pnpm rebuild names ${name}, outside rebuildAllowed`)
                }
            }
        }
    }
}

function checkG4(root, baseline, failures, files) {
    const targets = []
    for (const file of files) {
        const normalized = file.replace(/\\/g, '/')
        const base = path.basename(normalized)
        if (base === 'Dockerfile' || base.startsWith('Dockerfile')) targets.push(normalized)
        else if (normalized.startsWith('docker/') && /Dockerfile/.test(base)) targets.push(normalized)
        else if (normalized.startsWith('.github/workflows/') && /\.ya?ml$/.test(normalized)) targets.push(normalized)
        else if (normalized.startsWith('scripts/') && normalized.endsWith('.sh')) targets.push(normalized)
    }
    // Also include docker/ci dockerfiles that may match Dockerfile* naming.
    for (const file of files) {
        const normalized = file.replace(/\\/g, '/')
        if (normalized.startsWith('docker/') && /Dockerfile/i.test(normalized) && !targets.includes(normalized)) {
            targets.push(normalized)
        }
    }

    for (const rel of targets) {
        const abs = path.join(root, rel)
        if (!fs.existsSync(abs)) continue
        checkG4Content(rel, fs.readFileSync(abs, 'utf8'), baseline, failures)
    }

    for (const abs of listPackageJsonFiles(root)) {
        const rel = path.relative(root, abs).replace(/\\/g, '/')
        const pkg = readJson(abs)
        const scripts = pkg.scripts || {}
        for (const [name, body] of Object.entries(scripts)) {
            checkG4Content(`${rel}#scripts.${name}`, String(body), baseline, failures)
        }
    }
}

function parseAvailableDependencies(utilsSource) {
    const match = String(utilsSource || '').match(/export const availableDependencies\s*=\s*\[([\s\S]*?)\]/)
    if (!match) return null
    const names = []
    const re = /['"]([^'"]+)['"]/g
    let m
    while ((m = re.exec(match[1]))) names.push(m[1])
    return names
}

function checkG5(root, baseline, failures) {
    void baseline
    const utils = path.join(root, 'packages/components/src/utils.ts')
    if (fs.existsSync(utils)) {
        const names = parseAvailableDependencies(fs.readFileSync(utils, 'utf8'))
        if (!names) {
            fail(failures, 'G5', 'packages/components/src/utils.ts', null, 'could not parse availableDependencies')
        } else {
            for (const name of names) {
                if (WATCHED.has(name)) {
                    fail(failures, 'G5', 'packages/components/src/utils.ts', null, `availableDependencies includes ${name}`)
                }
            }
        }
    }

    for (const rel of ['docker/.env.example', 'docker/worker/.env.example']) {
        const abs = path.join(root, rel)
        if (!fs.existsSync(abs)) continue
        const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/)
        for (let i = 0; i < lines.length; i += 1) {
            const line = lines[i]
            if (!/TOOL_FUNCTION_(EXTERNAL|BUILTIN)_DEP/.test(line)) continue
            for (const name of WATCHED) {
                if (line.includes(name)) {
                    fail(failures, 'G5', rel, i + 1, `example lists ${name}`)
                }
            }
        }
    }
}

export function parseIgnoredBuilds(output) {
    const text = String(output || '')
    const names = new Set()
    // pnpm 10.33.4: "Automatically ignored builds during installation:" then indented names,
    // or the warning box list "Ignored build scripts: a@1, b@2".
    const warningMatch = text.match(/Ignored build scripts:\s*([\s\S]*?)(?:\n\s*Run "pnpm approve-builds"|╰|hint:|$)/i)
    if (warningMatch) {
        for (const part of warningMatch[1].split(/[,\n]/)) {
            const cleaned = part.replace(/^\s*│\s*/, '').trim()
            if (!cleaned) continue
            const name = packageNameFromKey(cleaned.replace(/,$/, '').trim())
            if (name) names.add(name)
        }
    }
    const autoIdx = text.indexOf('Automatically ignored builds during installation:')
    if (autoIdx !== -1) {
        const rest = text.slice(autoIdx).split(/\r?\n/).slice(1)
        for (const line of rest) {
            if (/^\s*hint:/i.test(line) || (/^[A-Za-z]/.test(line.trim()) && !/^\s/.test(line))) break
            const cleaned = line.trim()
            if (!cleaned) continue
            if (cleaned.startsWith('hint:')) break
            names.add(packageNameFromKey(cleaned))
        }
    }
    return names
}

export function checkIgnoredBuilds(baseline, ignoredOutput, rootPkg = null) {
    const failures = []
    let names
    try {
        names = parseIgnoredBuilds(ignoredOutput)
    } catch (error) {
        fail(failures, 'G6', 'pnpm ignored-builds', null, `could not parse ignored-builds output: ${error.message}`)
        return failures
    }
    if (names.size === 0 && String(ignoredOutput || '').trim()) {
        // Non-empty output that yielded no names is a parser failure.
        if (!/ignored/i.test(ignoredOutput)) {
            fail(failures, 'G6', 'pnpm ignored-builds', null, 'could not parse ignored-builds output')
            return failures
        }
    }
    const overrides = rootPkg?.pnpm?.overrides || {}
    for (const name of baseline.mustStayIgnoredBuilds || []) {
        if (overrides[name] === '-') continue
        if (!names.has(name)) {
            fail(failures, 'G6', 'pnpm ignored-builds', null, `mustStayIgnoredBuilds package missing from ignored builds: ${name}`)
        }
    }
    return failures
}

export function runTarReachChecks(root = ROOT, options = {}) {
    const baseline = options.baseline || loadBaseline(options.baselinePath || path.join(root, 'scripts/tar-reach-baseline.json'))
    const failures = []
    const files = options.files || gitLsFiles(root)
    checkG1(root, baseline, failures)
    checkG2(root, baseline, failures, files)

    const lockPath = path.join(root, 'pnpm-lock.yaml')
    if (!fs.existsSync(lockPath)) {
        fail(failures, 'G3', 'pnpm-lock.yaml', null, 'pnpm-lock.yaml is missing')
    } else {
        const lock = options.lock || parsePnpmLockfile(fs.readFileSync(lockPath, 'utf8'))
        checkG3(root, baseline, failures, lock)
    }

    checkG4(root, baseline, failures, files)
    checkG5(root, baseline, failures)
    return failures
}

function formatFailures(failures) {
    return failures.map((item) => `${item.rule} ${item.file}: ${item.detail}. ${REVIEW}`).join('\n')
}

function runIgnoredBuildsMode(root = ROOT) {
    const baseline = loadBaseline(path.join(root, 'scripts/tar-reach-baseline.json'))
    const rootPkg = readJson(path.join(root, 'package.json'))
    const result = spawnSync('pnpm', ['ignored-builds'], { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
    const output = `${result.stdout || ''}\n${result.stderr || ''}`
    if (result.status !== 0 && !/ignored/i.test(output)) {
        console.error(`G6 pnpm ignored-builds: command failed with status ${result.status}. ${REVIEW}`)
        console.error(output.trim())
        process.exit(1)
    }
    const failures = checkIgnoredBuilds(baseline, output, rootPkg)
    if (failures.length) {
        console.error(formatFailures(failures))
        process.exit(1)
    }
    console.log('tar-reach G6: ignored builds match baseline')
}

function main(argv = process.argv.slice(2)) {
    if (argv.includes('--ignored-builds')) {
        runIgnoredBuildsMode(ROOT)
        return
    }
    const failures = runTarReachChecks(ROOT)
    if (failures.length) {
        console.error(formatFailures(failures))
        process.exit(1)
    }
    console.log('tar-reach: G1-G5 and G7 passed')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
    main()
}
