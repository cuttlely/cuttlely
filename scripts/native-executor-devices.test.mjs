import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const builder = fileURLToPath(new URL('./build-native-executor-devices.py', import.meta.url))
const shipped = fileURLToPath(new URL('./native-executor-devices.tar', import.meta.url))

function temporary(t) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cuttlely-device-archive-'))
    t.after(() => {
        fs.chmodSync(directory, 0o700)
        fs.rmSync(directory, { recursive: true, force: true })
    })
    return directory
}

test('an unprivileged writer produces only the two fixed character headers with no device syscalls', (t) => {
    const directory = temporary(t)
    const needsDrop = typeof process.getuid === 'function' && process.getuid() === 0
    if (needsDrop) fs.chownSync(directory, 10000, 10000)
    const result = spawnSync(
        'python3',
        [
            '-I',
            '-B',
            '-c',
            `import io,json,os,pathlib,stat,sys,tarfile
from unittest.mock import patch
source=sys.argv[1]
with patch('os.mknod',side_effect=PermissionError('device creation denied'),create=True) as mknod:
 for name,mask in [('first.tar',0o077),('second.tar',0o022)]:
  os.umask(mask)
  sys.argv=['build-native-executor-devices.py','--output',name]
  exec(compile(source,'build-native-executor-devices.py','exec'),{'__name__':'__main__','__file__':'build-native-executor-devices.py'})
 assert mknod.call_count==0
first=pathlib.Path('first.tar');second=pathlib.Path('second.tar')
assert stat.S_ISREG(first.lstat().st_mode) and first.read_bytes()==second.read_bytes()
assert all(not entry.is_char_device() for entry in pathlib.Path('.').iterdir())
with tarfile.open(fileobj=io.BytesIO(first.read_bytes()),mode='r:') as archive:
 members=[{'name':m.name,'type':m.type.decode('ascii'),'uid':m.uid,'gid':m.gid,'uname':m.uname,'gname':m.gname,'mode':m.mode,'mtime':m.mtime,'size':m.size,'major':m.devmajor,'minor':m.devminor,'pax':m.pax_headers} for m in archive.getmembers()]
print(json.dumps({'uid':os.getuid() if hasattr(os,'getuid') else None,'members':members,'bytes':len(first.read_bytes())}))`,
            fs.readFileSync(builder, 'utf8')
        ],
        { cwd: directory, encoding: 'utf8', timeout: 15000, ...(needsDrop ? { uid: 10000, gid: 10000 } : {}) }
    )
    assert.equal(result.status, 0, result.stdout + result.stderr)
    const proof = JSON.parse(result.stdout)
    if (typeof process.getuid === 'function') assert.notEqual(proof.uid, 0)
    assert.equal(proof.bytes, 10240)
    assert.deepEqual(proof.members, [
        { name: 'null', type: '3', uid: 0, gid: 0, uname: '', gname: '', mode: 0o666, mtime: 0, size: 0, major: 1, minor: 3, pax: {} },
        { name: 'urandom', type: '3', uid: 0, gid: 0, uname: '', gname: '', mode: 0o444, mtime: 0, size: 0, major: 1, minor: 9, pax: {} }
    ])
    const archive = fs.readFileSync(path.join(directory, 'first.tar'))
    assert.deepEqual(archive.subarray(257, 265), Buffer.from('ustar\0' + '00'))
    assert.deepEqual(archive, fs.readFileSync(shipped))
    t.diagnostic(`Fixed metadata archive generated as uid ${proof.uid}; no character devices created.`)
})

test('archive checking accepts immutable exact bytes and refuses corruption without rewriting it', (t) => {
    const directory = temporary(t)
    const target = path.join(directory, 'devices.tar')
    fs.copyFileSync(shipped, target)
    const check = () => spawnSync('python3', ['-I', '-B', builder, '--check', '--output', target], { encoding: 'utf8', timeout: 15000 })
    fs.chmodSync(target, 0o444)
    fs.chmodSync(directory, 0o500)
    const valid = check()
    assert.equal(valid.status, 0, valid.stdout + valid.stderr)
    assert.deepEqual(fs.readFileSync(target), fs.readFileSync(shipped))
    fs.chmodSync(directory, 0o700)
    fs.chmodSync(target, 0o600)
    fs.appendFileSync(target, Buffer.from('unexpected archive data'))
    const corrupted = fs.readFileSync(target)
    fs.chmodSync(target, 0o444)
    fs.chmodSync(directory, 0o500)
    const invalid = check()
    assert.notEqual(invalid.status, 0)
    assert.match(invalid.stderr, /does not match its fixed reproducible metadata/)
    assert.deepEqual(fs.readFileSync(target), corrupted)
})
