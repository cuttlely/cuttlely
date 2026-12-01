import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

test('the complete executor image installer works when device creation is forbidden', { timeout: 120000 }, (t) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cuttlely-executor-provisioning-'))
    t.after(() => {
        const writable = (folder) => {
            fs.chmodSync(folder, 0o755)
            for (const name of fs.readdirSync(folder)) {
                const file = path.join(folder, name)
                if (fs.lstatSync(file).isDirectory()) writable(file)
            }
        }
        writable(directory)
        fs.rmSync(directory, { recursive: true, force: true })
    })
    const installer = fileURLToPath(new URL('./install-native-executor.py', import.meta.url))
    const result = spawnSync(
        'python3',
        [
            '-I',
            '-B',
            '-c',
            `import importlib.util,json,os,pathlib,stat,sys
from unittest.mock import patch
directory=pathlib.Path(sys.argv[2]); assets=directory/'report-assets'; assets.mkdir()
(assets/'fixture.json').write_text('{"packaged":true}')
spec=importlib.util.spec_from_file_location('executor_installer',sys.argv[1])
installer=importlib.util.module_from_spec(spec);spec.loader.exec_module(installer)
root=directory/'executor'
with patch('os.mknod',side_effect=PermissionError('device creation denied by image builder')) as mknod:
    installer.install(root,assets)
    assert mknod.call_count==0
assert (root/'usr/bin/python3').is_file() and (root/'bin/bash').is_file()
assert json.loads((root/'opt/python/fixture.json').read_text())=={'packaged':True}
assert json.loads((root/'executor.json').read_text())=={'version':1,'network':False}
assert (root/'dev').is_dir() and list((root/'dev').iterdir())==[]
assert stat.S_IMODE(root.stat().st_mode)==0o555
assert all(not entry.is_char_device() for entry in root.rglob('*'))
print(json.dumps({'uid':os.getuid(),'devices':[],'immutableAssets':True}))`,
            installer,
            directory
        ],
        { encoding: 'utf8', timeout: 110000 }
    )
    assert.equal(result.status, 0, result.stdout + result.stderr)
    const proof = JSON.parse(result.stdout)
    assert.deepEqual(proof.devices, [])
    assert.equal(proof.immutableAssets, true)
    t.diagnostic(`Full installer completed as uid ${proof.uid} with device creation denied.`)
})
