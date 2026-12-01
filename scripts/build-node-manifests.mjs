/* eslint-disable no-console -- image build/check command */
// Run in the final image tree: cached file names, icons and mtimes belong to that tree.
// --check is safe on a read-only installation and refuses any attempted manifest write.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

export async function buildNodeManifests(root, { check = false } = {}) {
    const require = createRequire(path.join(root, 'packages/server/package.json'))
    const { NodesPool } = require('./dist/NodesPool.js')
    const { getNodeModulesPackagePath } = require('./dist/utils/index.js')
    const { nodePackList, resolveNodePacks } = require('./dist/utils/nodePacks.js')
    const logger = require('./dist/utils/logger.js').default
    const packagePath = getNodeModulesPackagePath('@cuttlely/components')
    assert.ok(path.isAbsolute(packagePath), 'The core components package must resolve inside the installation')
    const { packs, skipped } = resolveNodePacks(nodePackList({}), { resolvePackage: getNodeModulesPackagePath })
    assert.deepEqual(skipped, [], 'Every included shipped node pack must resolve')
    const locations = [
        {
            name: '',
            root: packagePath,
            nodesDir: path.join(packagePath, 'dist/nodes'),
            credentialsDir: path.join(packagePath, 'dist/credentials'),
            manifestPath: path.join(packagePath, 'dist/nodes-manifest.json')
        },
        ...packs
    ]
    const manifests = new Set(locations.map((pack) => pack.manifestPath))
    const writes = []
    const errors = []
    const originalWrite = fs.writeFileSync
    const originalRename = fs.renameSync
    const originalError = logger.error
    const originalWarn = logger.warn
    const isManifest = (file) =>
        typeof file === 'string' && [...manifests].some((manifest) => file === manifest || file.startsWith(manifest + '.'))
    function refuseWrite(file) {
        if (isManifest(file)) {
            writes.push(file)
            throw new Error('The image manifest check attempted a write')
        }
    }
    if (check) {
        fs.writeFileSync = function (file, ...args) {
            refuseWrite(file)
            return originalWrite.call(this, file, ...args)
        }
        fs.renameSync = function (from, to) {
            refuseWrite(from)
            refuseWrite(to)
            return originalRename.call(this, from, to)
        }
    }
    logger.error = function (...args) {
        errors.push(String(args[0]))
        return originalError.apply(this, args)
    }
    logger.warn = function (...args) {
        if (String(args[0]).includes('Could not write the nodes manifest')) errors.push(String(args[0]))
        return originalWarn.apply(this, args)
    }
    try {
        if (!check)
            for (const pack of locations) {
                // Image-layer export can truncate file mtimes to whole seconds. Normalize the
                // exact manifest inputs before describing them, so unpacking keeps the cache valid.
                normalizeManifestTimestamps(pack.nodesDir, '.js')
                if (pack.credentialsDir && fs.existsSync(pack.credentialsDir))
                    normalizeManifestTimestamps(pack.credentialsDir, '.credential.js')
                fs.rmSync(pack.manifestPath, { force: true })
            }
        const pool = new NodesPool()
        const results = []
        for (const pack of locations) {
            if (check) assert.ok(fs.statSync(pack.manifestPath).isFile(), 'An included package has no built node manifest')
            const stats = await pool.loadNodePack(pack)
            const manifest = JSON.parse(fs.readFileSync(pack.manifestPath, 'utf8'))
            assert.equal(manifest.version, 1)
            const entries = [...Object.entries(manifest.nodes), ...Object.entries(manifest.credentials)]
            assert.ok(entries.length > 0, 'An included package has an empty node manifest')
            if (check) {
                assert.equal(stats.moved, 0, 'A built manifest refers to different file timestamps')
                assert.equal(stats.required, entries.filter(([, entry]) => entry.eager).length, 'An included package was not cached')
                assert.ok(stats.cached > 0, 'An included package did not load from its manifest')
            }
            results.push({ package: pack.name || '@cuttlely/components', ...stats })
        }
        assert.deepEqual(errors, [], 'Node manifest generation/loading reported an error')
        assert.deepEqual(writes, [], 'Cached image loading must not write manifests')
        return results
    } finally {
        fs.writeFileSync = originalWrite
        fs.renameSync = originalRename
        logger.error = originalError
        logger.warn = originalWarn
    }
}

function normalizeManifestTimestamps(directory, suffix) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name)
        if (entry.isDirectory()) normalizeManifestTimestamps(file, suffix)
        else if (file.endsWith(suffix)) {
            const stat = fs.statSync(file)
            fs.utimesSync(file, stat.atimeMs / 1000, Math.floor(stat.mtimeMs / 1000))
        }
    }
}

async function main() {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'cuttlely-node-manifests-'))
    // Constructors receive no application data or settings; no server or database is started.
    process.env.LOG_PATH = temporary
    process.env.CUTTLELY_DATA_DIR = temporary
    // Logger initialization creates its storage provider before any nodes are loaded.
    // Keep that provider inside this command's scratch space, even without a writable home.
    process.env.STORAGE_TYPE = 'local'
    process.env.BLOB_STORAGE_PATH = temporary
    try {
        console.log(JSON.stringify(await buildNodeManifests(root, { check: process.argv.includes('--check') })))
    } finally {
        const require = createRequire(path.join(root, 'packages/server/package.json'))
        require('./dist/utils/logger.js').default.close()
        fs.rmSync(temporary, { recursive: true, force: true })
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    // Some optional SDKs retain their own timers after constructors are described.
    main().then(
        () => process.exit(0),
        (error) => {
            console.error(error)
            process.exit(1)
        }
    )
}
