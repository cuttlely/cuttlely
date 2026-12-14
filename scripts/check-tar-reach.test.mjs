import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
    checkIgnoredBuilds,
    loadBaseline,
    packageNameFromKey,
    parseIgnoredBuilds,
    parsePnpmLockfile,
    runTarReachChecks,
    ROOT
} from './check-tar-reach.mjs'

const roots = []
after(() => {
    for (const root of roots) fs.rmSync(root, { recursive: true, force: true })
})

const BASELINE = loadBaseline()

function write(root, rel, content) {
    const abs = path.join(root, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, typeof content === 'string' ? content : `${JSON.stringify(content, null, 4)}\n`)
}

function makeRoot(files = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tar-reach-'))
    roots.push(root)
    const baseline = structuredClone(BASELINE)
    write(root, 'scripts/tar-reach-baseline.json', baseline)
    write(root, 'package.json', {
        name: 'fixture',
        private: true,
        pnpm: {
            onlyBuiltDependencies: ['faiss-node', 'sqlite3'],
            overrides: { tar: '^7.5.24', canvas: '-' }
        }
    })
    write(root, 'pnpm-workspace.yaml', "packages:\n    - 'packages/*'\n")
    write(root, '.npmrc', 'engine-strict=true\n')
    write(root, 'pnpm-lock.yaml', lockfileV9())
    write(root, 'packages/components/src/utils.ts', "export const availableDependencies = ['lodash', 'moment']\n")
    write(root, 'docker/.env.example', '# TOOL_FUNCTION_EXTERNAL_DEP=moment,lodash\n')
    write(root, 'docker/worker/.env.example', '# TOOL_FUNCTION_BUILTIN_DEP=crypto,fs\n')
    write(root, 'Dockerfile', 'RUN pnpm -r rebuild sqlite3 faiss-node\n')
    write(root, 'docker/ci/sqlite3-source-build.Dockerfile', 'RUN npm_config_build_from_source=true pnpm -r rebuild sqlite3\n')
    write(root, 'src/ok.js', 'export const n = 1\n')
    for (const [rel, content] of Object.entries(files)) write(root, rel, content)
    return root
}

function lockfileV9({ version = '9.0', snapshots = null, importers = null } = {}) {
    const defaultSnapshots = {
        'sqlite3@6.0.1': { dependencies: { tar: '7.5.24' }, optionalDependencies: { 'node-gyp': '12.4.0' } },
        'node-gyp@12.4.0': { dependencies: { tar: '7.5.24' } },
        'cmake-js@7.3.0': { dependencies: { tar: '7.5.24' } },
        '@mapbox/node-pre-gyp@1.0.11(encoding@0.1.13)': { dependencies: { tar: '7.5.24' } },
        'grpc-tools@1.12.4(encoding@0.1.13)': { dependencies: { '@mapbox/node-pre-gyp': '1.0.11(encoding@0.1.13)' } },
        'couchbase@4.4.1': { dependencies: { 'cmake-js': '7.3.0' } },
        'faiss-node@0.5.1': { dependencies: { 'prebuild-install': '7.1.3' } }
    }
    const snap = snapshots || defaultSnapshots
    const imp = importers || {
        '.': { dependencies: { 'run-script-os': '1.1.6' }, devDependencies: {}, optionalDependencies: {} }
    }
    let out = `lockfileVersion: '${version}'\n\nimporters:\n`
    for (const [name, data] of Object.entries(imp)) {
        out += `  ${name}:\n`
        for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
            const deps = data[field] || {}
            if (!Object.keys(deps).length) continue
            out += `    ${field}:\n`
            for (const dep of Object.keys(deps)) {
                out += `      ${dep}:\n        specifier: ${deps[dep]}\n        version: ${deps[dep]}\n`
            }
        }
    }
    out += '\npackages:\n'
    for (const key of Object.keys(snap)) {
        out += `  ${key}:\n    resolution: {integrity: sha512-test}\n`
    }
    out += '\nsnapshots:\n'
    for (const [key, data] of Object.entries(snap)) {
        out += `  ${key}:\n`
        for (const field of ['dependencies', 'optionalDependencies']) {
            const deps = data[field] || {}
            if (!Object.keys(deps).length) continue
            out += `    ${field}:\n`
            for (const [dep, ver] of Object.entries(deps)) {
                const depKey = dep.includes('@') || dep.includes('/') ? `'${dep}'` : dep
                out += `      ${depKey}: ${ver}\n`
            }
        }
    }
    return out
}

function rules(failures) {
    return failures.map((f) => f.rule)
}

function tracked(root) {
    const out = []
    function walk(dir, prefix = '') {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const rel = prefix ? `${prefix}/${entry.name}` : entry.name
            const abs = path.join(dir, entry.name)
            if (entry.isDirectory()) walk(abs, rel)
            else out.push(rel.replace(/\\/g, '/'))
        }
    }
    walk(root)
    return out
}

function check(root, baseline = BASELINE) {
    return runTarReachChecks(root, {
        baseline,
        baselinePath: path.join(root, 'scripts/tar-reach-baseline.json'),
        files: tracked(root),
        lock: parsePnpmLockfile(fs.readFileSync(path.join(root, 'pnpm-lock.yaml'), 'utf8'))
    })
}

describe('tar reach helpers', () => {
    it('parses package names from lockfile keys', () => {
        assert.equal(packageNameFromKey('sqlite3@6.0.1'), 'sqlite3')
        assert.equal(packageNameFromKey('@mapbox/node-pre-gyp@1.0.11(encoding@0.1.13)'), '@mapbox/node-pre-gyp')
        assert.equal(packageNameFromKey('node-gyp@12.4.0'), 'node-gyp')
    })

    it('parses ignored-builds output from pnpm 10.33.4', () => {
        const names = parseIgnoredBuilds(`Automatically ignored builds during installation:
  esbuild
  grpc-tools
  couchbase
hint: To allow the execution of build scripts for a package, add its name to "pnpm.onlyBuiltDependencies"`)
        assert.equal(names.has('grpc-tools'), true)
        assert.equal(names.has('couchbase'), true)
        assert.equal(names.has('esbuild'), true)
    })
})

describe('tar reach checks', () => {
    it('passes a fixture that mirrors the approved baseline facts', () => {
        const root = makeRoot()
        assert.deepEqual(check(root), [])
    })

    it('G1 fails when onlyBuiltDependencies changes', () => {
        const root = makeRoot({
            'package.json': {
                name: 'fixture',
                private: true,
                pnpm: { onlyBuiltDependencies: ['faiss-node', 'sqlite3', 'esbuild'], overrides: { tar: '^7.5.24', canvas: '-' } }
            }
        })
        const failures = check(root)
        assert.equal(rules(failures).includes('G1'), true)
    })

    it('G2 fails on a new require("tar") in source', () => {
        const root = makeRoot({ 'src/bad.js': 'const tar = require("tar")\n' })
        const failures = check(root)
        assert.equal(rules(failures).includes('G2'), true)
        assert.equal(
            failures.some((f) => f.file.startsWith('src/bad.js')),
            true
        )
    })

    it('G3 fails when an unexpected package depends on tar', () => {
        const root = makeRoot({
            'pnpm-lock.yaml': lockfileV9({
                snapshots: {
                    'sqlite3@6.0.1': { dependencies: { tar: '7.5.24' } },
                    'node-gyp@12.4.0': { dependencies: { tar: '7.5.24' } },
                    'cmake-js@7.3.0': { dependencies: { tar: '7.5.24' } },
                    '@mapbox/node-pre-gyp@1.0.11': { dependencies: { tar: '7.5.24' } },
                    'left-pad@1.0.0': { dependencies: { tar: '7.5.24' } },
                    'grpc-tools@1.12.4': { dependencies: { '@mapbox/node-pre-gyp': '1.0.11' } },
                    'couchbase@4.4.1': { dependencies: { 'cmake-js': '7.3.0' } }
                }
            })
        })
        const failures = check(root)
        assert.equal(rules(failures).includes('G3'), true)
    })

    it('G3 fails loudly on an unknown lockfileVersion', () => {
        const root = makeRoot({ 'pnpm-lock.yaml': lockfileV9({ version: '8.0' }) })
        const failures = check(root)
        assert.equal(rules(failures).includes('G3'), true)
        assert.equal(
            failures.some((f) => /unknown lockfileVersion/.test(f.detail)),
            true
        )
    })

    it('G4 fails on a bare pnpm rebuild', () => {
        const root = makeRoot({ 'scripts/rebuild-all.sh': '#!/bin/sh\npnpm rebuild\n' })
        const failures = check(root)
        assert.equal(rules(failures).includes('G4'), true)
    })

    it('G5 fails when availableDependencies lists tar', () => {
        const root = makeRoot({
            'packages/components/src/utils.ts': "export const availableDependencies = ['lodash', 'tar']\n"
        })
        const failures = check(root)
        assert.equal(rules(failures).includes('G5'), true)
    })

    it('X3a: tar-neutral #708 shape (patch, node-gyp 12 on tar 7) passes', () => {
        const root = makeRoot({
            'package.json': {
                name: 'fixture',
                private: true,
                pnpm: {
                    onlyBuiltDependencies: ['faiss-node', 'sqlite3'],
                    overrides: { tar: '^7.5.24', canvas: '-' },
                    patchedDependencies: { 'sqlite3@6.0.1': 'patches/sqlite3@6.0.1.patch' }
                }
            },
            'patches/sqlite3@6.0.1.patch':
                'diff --git a/deps/extract.js b/deps/extract.js\n+if (typeof tar.extractSync === "function") {\n+    tar.extractSync({ file: tarball, cwd: dirname });\n+}}\n const tar = require("tar");\n',
            'pnpm-lock.yaml': lockfileV9({
                snapshots: {
                    'sqlite3@6.0.1(patch_hash=abc)': {
                        dependencies: { tar: '7.5.24' },
                        optionalDependencies: { 'node-gyp': '12.4.0' }
                    },
                    'node-gyp@12.4.0': { dependencies: { tar: '7.5.24' } },
                    'cmake-js@7.3.0': { dependencies: { tar: '7.5.24' } },
                    '@mapbox/node-pre-gyp@1.0.11': { dependencies: { tar: '7.5.24' } },
                    'grpc-tools@1.12.4': { dependencies: { '@mapbox/node-pre-gyp': '1.0.11' } },
                    'couchbase@4.4.1': { dependencies: { 'cmake-js': '7.3.0' } }
                }
            })
        })
        assert.deepEqual(check(root), [])
    })

    it('X3b: future tar 8 + node-gyp 13 shape passes', () => {
        const root = makeRoot({
            'package.json': {
                name: 'fixture',
                private: true,
                pnpm: {
                    onlyBuiltDependencies: ['faiss-node', 'sqlite3'],
                    overrides: { tar: '^8.0.0', canvas: '-' },
                    patchedDependencies: { 'sqlite3@6.0.1': 'patches/sqlite3@6.0.1.patch' }
                }
            },
            'patches/sqlite3@6.0.1.patch': '+typeof tar.extractSync\n',
            'pnpm-lock.yaml': lockfileV9({
                snapshots: {
                    'sqlite3@6.0.1': { dependencies: { tar: '8.0.2' }, optionalDependencies: { 'node-gyp': '13.2.0' } },
                    'node-gyp@13.2.0': { dependencies: { tar: '8.0.2' } },
                    'cmake-js@7.3.0': { dependencies: { tar: '8.0.2' } },
                    '@mapbox/node-pre-gyp@1.0.11': { dependencies: { tar: '8.0.2' } },
                    'grpc-tools@1.12.4': { dependencies: { '@mapbox/node-pre-gyp': '1.0.11' } },
                    'couchbase@4.4.1': { dependencies: { 'cmake-js': '7.3.0' } }
                }
            })
        })
        assert.deepEqual(check(root), [])
    })

    it('X3c: node-gyp 13 resolving tar 7 fails G7', () => {
        const root = makeRoot({
            'pnpm-lock.yaml': lockfileV9({
                snapshots: {
                    'sqlite3@6.0.1': { dependencies: { tar: '7.5.24' } },
                    'node-gyp@13.2.0': { dependencies: { tar: '7.5.24' } },
                    'cmake-js@7.3.0': { dependencies: { tar: '7.5.24' } },
                    '@mapbox/node-pre-gyp@1.0.11': { dependencies: { tar: '7.5.24' } },
                    'grpc-tools@1.12.4': { dependencies: { '@mapbox/node-pre-gyp': '1.0.11' } },
                    'couchbase@4.4.1': { dependencies: { 'cmake-js': '7.3.0' } }
                }
            })
        })
        const failures = check(root)
        assert.equal(rules(failures).includes('G7'), true)
        assert.equal(
            failures.some((f) => /majors must move together/.test(f.detail)),
            true
        )
    })

    it('X3d: node-gyp 12 resolving tar 8 fails G7', () => {
        const root = makeRoot({
            'pnpm-lock.yaml': lockfileV9({
                snapshots: {
                    'sqlite3@6.0.1': { dependencies: { tar: '8.0.2' } },
                    'node-gyp@12.4.0': { dependencies: { tar: '8.0.2' } },
                    'cmake-js@7.3.0': { dependencies: { tar: '8.0.2' } },
                    '@mapbox/node-pre-gyp@1.0.11': { dependencies: { tar: '8.0.2' } },
                    'grpc-tools@1.12.4': { dependencies: { '@mapbox/node-pre-gyp': '1.0.11' } },
                    'couchbase@4.4.1': { dependencies: { 'cmake-js': '7.3.0' } }
                }
            })
        })
        const failures = check(root)
        assert.equal(rules(failures).includes('G7'), true)
    })

    it('G6 skips canvas when overrides pin it to "-" and still requires grpc-tools', () => {
        const baseline = structuredClone(BASELINE)
        const pkg = { pnpm: { overrides: { canvas: '-' } } }
        const missing = checkIgnoredBuilds(baseline, 'Automatically ignored builds during installation:\n  esbuild\n', pkg)
        assert.equal(
            missing.some((f) => /grpc-tools/.test(f.detail)),
            true
        )
        const ok = checkIgnoredBuilds(baseline, 'Automatically ignored builds during installation:\n  grpc-tools\n  couchbase\n', pkg)
        assert.deepEqual(ok, [])
    })

    it('real repository checkout passes G1-G5 and G7', () => {
        const failures = runTarReachChecks(ROOT)
        assert.deepEqual(failures, [], failures.map((f) => `${f.rule} ${f.file}: ${f.detail}`).join('\n'))
    })
})
