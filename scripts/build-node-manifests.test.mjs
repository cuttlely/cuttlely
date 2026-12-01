import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const root = fileURLToPath(new URL('../', import.meta.url))
const builder = new URL('./build-node-manifests.mjs', import.meta.url).href
const server = path.join(root, 'packages/server')
const names = ['components', 'node-pack-vector-stores', 'node-pack-tools-mcp', 'node-pack-caches-memory', 'node-pack-legacy-chains']

function fixture(t, { slim = false, broken = false, credentials = false } = {}) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cuttlely-manifest-test-'))
    const count = path.join(directory, 'constructors')
    const files = []
    t.after(() => {
        for (const file of files)
            for (const folder of [path.dirname(file), path.dirname(path.dirname(file))])
                if (fs.existsSync(folder)) fs.chmodSync(folder, 0o755)
        fs.rmSync(directory, { recursive: true, force: true })
    })
    const put = (file, text) => {
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, text)
    }
    for (const [index, name] of names.entries()) {
        const location = path.join(directory, 'packages', name)
        put(
            path.join(location, 'package.json'),
            JSON.stringify({
                name: '@cuttlely/' + name,
                cuttlely: { nodePack: { nodes: 'dist/nodes', ...(credentials ? { credentials: 'dist/credentials' } : {}) } }
            })
        )
        const file = path.join(location, 'dist/nodes/Example.js')
        files.push(file)
        put(
            file,
            broken && index === 0
                ? 'throw new Error("synthetic missing production dependency")'
                : `class Example { constructor() { require('node:fs').appendFileSync(${JSON.stringify(
                      count
                  )},'x'); this.name='example${index}'; this.label='Example'; this.inputs=[]; } init() { return 'ready'; } } module.exports={nodeClass:Example}`
        )
        fs.mkdirSync(path.join(location, 'dist/credentials'), { recursive: true })
        if (credentials) {
            const credential = path.join(location, 'dist/credentials/Example.credential.js')
            files.push(credential)
            put(
                credential,
                `class Example { constructor() { this.name='credential${index}'; this.label='Example'; } } module.exports={credClass:Example}`
            )
        }
    }
    const compiled = path.join(directory, 'packages/server/dist')
    put(path.join(directory, 'packages/server/package.json'), '{}')
    put(path.join(compiled, 'NodesPool.js'), `module.exports=require(${JSON.stringify(path.join(server, 'dist/NodesPool.js'))})`)
    put(path.join(compiled, 'utils/logger.js'), `module.exports=require(${JSON.stringify(path.join(server, 'dist/utils/logger.js'))})`)
    put(
        path.join(compiled, 'utils/index.js'),
        `exports.getNodeModulesPackagePath=name=>require('node:path').join(${JSON.stringify(
            directory
        )},'packages',name.replace('@cuttlely/',''))`
    )
    const marker = path.join(directory, 'no-node-packs')
    if (slim) fs.writeFileSync(marker, '')
    put(
        path.join(compiled, 'utils/nodePacks.js'),
        `const packs=require(${JSON.stringify(
            path.join(server, 'dist/utils/nodePacks.js')
        )}); module.exports={...packs,nodePackList:env=>packs.nodePackList(env,${JSON.stringify(marker)})}`
    )
    function run(check = false) {
        return spawnSync(
            process.execPath,
            [
                '--input-type=module',
                '-e',
                `import { buildNodeManifests } from ${JSON.stringify(
                    builder
                )}; try { console.log(JSON.stringify(await buildNodeManifests(${JSON.stringify(
                    directory
                )}, {check:${check}}))); process.exit(0); } catch(error) { console.error(error); process.exit(1); }`
            ],
            { encoding: 'utf8', env: { ...process.env, LOG_PATH: directory, CUTTLELY_DATA_DIR: directory }, timeout: 15000 }
        )
    }
    function useNode() {
        const location = path.join(directory, 'packages/components')
        const pack = {
            name: '',
            root: location,
            nodesDir: path.join(location, 'dist/nodes'),
            credentialsDir: path.join(location, 'dist/credentials'),
            manifestPath: path.join(location, 'dist/nodes-manifest.json')
        }
        return spawnSync(
            process.execPath,
            [
                '-e',
                `const {NodesPool}=require(${JSON.stringify(
                    path.join(server, 'dist/NodesPool.js')
                )}); const pool=new NodesPool(); pool.loadNodePack(${JSON.stringify(
                    pack
                )}).then(()=>{ console.log(pool.componentNodes.example0.init()); process.exit(0); },error=>{ console.error(error); process.exit(1); });`
            ],
            { encoding: 'utf8', env: { ...process.env, LOG_PATH: directory, CUTTLELY_DATA_DIR: directory }, timeout: 15000 }
        )
    }
    return { directory, files, count, run, useNode }
}

test('a new process uses every built manifest without requiring constructors or writing the read-only package tree', (t) => {
    const f = fixture(t)
    const build = f.run()
    assert.equal(build.status, 0, build.stdout + build.stderr)
    assert.equal(fs.readFileSync(f.count, 'utf8'), 'xxxxx')
    const manifests = f.files.map((file) => path.join(path.dirname(path.dirname(file)), 'nodes-manifest.json'))
    const before = manifests.map((file) => fs.readFileSync(file, 'utf8'))
    for (const file of [...f.files, ...manifests]) fs.chmodSync(file, 0o444)
    for (const file of f.files) fs.chmodSync(path.dirname(file), 0o555)
    for (const manifest of manifests) fs.chmodSync(path.dirname(manifest), 0o555)
    for (let start = 0; start < 2; start++) {
        const checked = f.run(true)
        assert.equal(checked.status, 0, checked.stdout + checked.stderr)
        assert.ok(JSON.parse(checked.stdout.trim()).every((pack) => pack.required === 0 && pack.cached === 1))
    }
    assert.equal(fs.readFileSync(f.count, 'utf8'), 'xxxxx', 'cached startup must leave constructors lazy')
    assert.deepEqual(
        manifests.map((file) => fs.readFileSync(file, 'utf8')),
        before
    )
    const used = f.useNode()
    assert.equal(used.status, 0, used.stdout + used.stderr)
    assert.equal(used.stdout.trim(), 'ready')
    assert.equal(fs.readFileSync(f.count, 'utf8'), 'xxxxxx', 'first use must instantiate the cached class from its actual file')
})

test('an omitted node pack image only needs the core manifest', (t) => {
    const f = fixture(t, { slim: true })
    for (const name of names.slice(1)) fs.rmSync(path.join(f.directory, 'packages', name), { recursive: true })
    const build = f.run()
    assert.equal(build.status, 0, build.stdout + build.stderr)
    assert.equal(JSON.parse(build.stdout.trim()).length, 1)
    const checked = f.run(true)
    assert.equal(checked.status, 0, checked.stdout + checked.stderr)
})

test('node and credential manifests survive an OCI whole-second timestamp round trip without refresh', (t) => {
    const f = fixture(t, { credentials: true })
    for (const file of f.files) fs.utimesSync(file, 1700000000.875, 1700000000.875)
    const build = f.run()
    assert.equal(build.status, 0, build.stdout + build.stderr)
    for (const file of f.files) {
        const stat = fs.statSync(file)
        assert.equal(stat.mtimeMs, 1700000000000, 'the builder must normalize node and credential source timestamps')
    }
    // Image-layer export can use tar headers with whole-second mtimes. Round-trip the actual
    // generated manifests and source tree, retaining their absolute destination paths.
    const archive = path.join(f.directory, 'layer.tar')
    for (const args of [
        ['--format=ustar', '-cf', archive, '-C', f.directory, 'packages'],
        ['-xf', archive, '-C', f.directory]
    ]) {
        const tar = spawnSync('tar', args, { encoding: 'utf8', timeout: 15000 })
        assert.equal(tar.status, 0, tar.stdout + tar.stderr)
    }
    const before = f.files.map((file) => fs.statSync(file).mtimeMs)
    const checked = f.run(true)
    assert.equal(checked.status, 0, checked.stdout + checked.stderr)
    assert.ok(JSON.parse(checked.stdout.trim()).every((pack) => pack.required === 0 && pack.cached === 2 && pack.moved === 0))
    assert.deepEqual(
        f.files.map((file) => fs.statSync(file).mtimeMs),
        before,
        '--check must not change source timestamps'
    )
    fs.utimesSync(f.files[0], 1700000001.875, 1700000001.875)
    const stale = f.run(true)
    assert.notEqual(stale.status, 0, 'a later source timestamp must still fail the immutable image check')
    assert.equal(fs.statSync(f.files[0]).mtimeMs, 1700000001875, '--check must not repair stale source timestamps')
})

test('the actual CLI initializes storage without a home or writes outside its temporary directory', (t) => {
    const f = fixture(t)
    const build = f.run()
    assert.equal(build.status, 0, build.stdout + build.stderr)
    const command = path.join(f.directory, 'scripts/build-node-manifests.mjs')
    fs.mkdirSync(path.dirname(command), { recursive: true })
    fs.copyFileSync(fileURLToPath(builder), command)
    const temporary = path.join(f.directory, 'tmp')
    fs.mkdirSync(temporary)
    const env = { ...process.env, TMPDIR: temporary, STORAGE_TYPE: 's3' }
    delete env.HOME
    delete env.BLOB_STORAGE_PATH
    const checked = spawnSync(
        process.execPath,
        [
            '--input-type=module',
            '-e',
            `import fs from 'node:fs'; import path from 'node:path'; import Module from 'node:module'; import {pathToFileURL} from 'node:url';
            const load=Module._load;
            Module._load=function(request,...args) {
                if (request.includes('S3StorageProvider')) throw new Error('The CLI selected application cloud storage');
                return load.call(this,request,...args);
            };
            const mkdir=fs.mkdirSync;
            fs.mkdirSync=function(file,...args) {
                if (!path.resolve(String(file)).startsWith(${JSON.stringify(temporary + path.sep)}))
                    throw new Error('Read-only installation: attempted mkdir '+file);
                return mkdir.call(this,file,...args);
            };
            process.argv=[process.execPath,${JSON.stringify(command)},'--check'];
            await import(pathToFileURL(${JSON.stringify(command)}));`
        ],
        { encoding: 'utf8', env, cwd: f.directory, timeout: 15000 }
    )
    assert.equal(checked.status, 0, checked.stdout + checked.stderr)
    assert.ok(JSON.parse(checked.stdout.trim()).every((pack) => pack.required === 0 && pack.cached === 1))
    assert.equal(fs.readFileSync(f.count, 'utf8'), 'xxxxx', 'the CLI check must leave constructors lazy')
    assert.deepEqual(fs.readdirSync(temporary), [], 'the CLI must remove its owned logger/storage scratch directory')
    assert.equal(fs.existsSync(path.join(f.directory, '.cuttlely')), false)
})

test('a missing or changed manifest fails the image check and rebuilding refreshes it', (t) => {
    const f = fixture(t)
    assert.notEqual(f.run(true).status, 0, 'a missing manifest cannot pass by being generated during the check')
    assert.equal(f.run().status, 0)
    fs.appendFileSync(f.files[0], '\n// source changed\n')
    const stale = f.run(true)
    assert.notEqual(stale.status, 0, 'changed source cannot silently reuse the old cache')
    assert.equal(f.run().status, 0)
    assert.equal(f.run(true).status, 0)
})

test('a missing production dependency cannot be frozen into a successful image manifest', (t) => {
    const f = fixture(t, { broken: true })
    const build = f.run()
    assert.notEqual(build.status, 0)
    assert.match(build.stdout + build.stderr, /synthetic missing production dependency/)
})
