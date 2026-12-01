import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const managed = fileURLToPath(new URL('../packages/harness/runtime/managed-files/', import.meta.url))
function python(source) {
    const result = spawnSync('python3', ['-I', '-B', '-c', source, managed], { encoding: 'utf8', timeout: 15000 })
    assert.equal(result.status, 0, result.stdout + result.stderr)
    assert.doesNotMatch(result.stdout + result.stderr, /NOT_FOR_OPERATOR_LOGS|Traceback/)
    return JSON.parse(result.stdout)
}

test('fixed startup diagnostics bound phases, errors, child lifetime and private cleanup', () => {
    const result = python(`import contextlib,errno,importlib.util,io,json,os,pathlib,signal,subprocess,sys,tempfile,time
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('broker',pathlib.Path(sys.argv[1])/'executor_broker.py')
broker=importlib.util.module_from_spec(spec);spec.loader.exec_module(broker)
secret='NOT_FOR_OPERATOR_LOGS'
keeper=subprocess.Popen([sys.executable,'-c','import time; time.sleep(30)'])
results=[]
try:
 for phase,number,behavior in [('ready',0,'ok'),('startup_root',errno.ENOSPC,'clone'),('clone_devices',errno.EPERM,'clone'),('chroot',errno.EPERM,'error'),('setuid',errno.EPERM,'error'),('landlock_abi',errno.ENOSYS,'error'),('seccomp_load',errno.EACCES,'error'),('chroot',errno.ETIMEDOUT,'timeout'),('chroot',0,'signal'),('startup_protocol',errno.EPROTO,'unknown'),('startup_protocol',errno.EPROTO,'oversized'),('startup_cleanup',errno.EACCES,'cleanup')]:
  with tempfile.TemporaryDirectory(prefix='executor-startup-') as temporary:
   state=pathlib.Path(temporary);sentinel=state/'unrelated';sentinel.write_text('preserve');pids=[]
   original_fork=os.fork;original_write=os.write
   def fork():
    pid=original_fork()
    if pid:pids.append(pid)
    return pid
   def clone(_base,root,phase=None):
    phase('clone_validate');root.mkdir()
    for name in ('work','tmp'):(root/name).mkdir()
    phase('startup_root')
    if behavior=='clone' and number==errno.ENOSPC:raise OSError(number,secret)
    phase('clone_devices')
    if behavior=='clone':raise OSError(number,secret)
   def confine(_root,_uid,note):
    note(phase if behavior not in ('unknown','oversized','cleanup','ok') else 'chroot')
    if behavior=='error':raise OSError(number,secret)
    if behavior=='timeout':time.sleep(10)
    if behavior=='signal':os.kill(os.getpid(),signal.SIGKILL)
   def write(fd,data):
    if b'"phase": "chroot"' in data and behavior=='unknown':data=b'{"phase":"NOT_FOR_OPERATOR_LOGS","errno":1,"signal":0}\\n'
    if b'"phase": "chroot"' in data and behavior=='oversized':data=secret.encode()*40
    return original_write(fd,data)
   output=io.StringIO();descriptors=len(os.listdir('/proc/self/fd'))
   with contextlib.ExitStack() as stack:
    stack.enter_context(patch.object(broker,'startup_tree',clone));stack.enter_context(patch.object(broker,'clone_tree',side_effect=AssertionError('full asset clone reached bootstrap')));stack.enter_context(patch.object(broker,'startup_confinement',confine))
    stack.enter_context(patch.object(broker,'processes',lambda _uid:[]));stack.enter_context(patch.object(broker,'STARTUP_TIMEOUT',0.08))
    stack.enter_context(patch.object(os,'chown',lambda *_args:None));stack.enter_context(patch.object(os,'fork',fork));stack.enter_context(patch.object(os,'write',write))
    stack.enter_context(patch.object(broker._signals,'retire_child',lambda pid,_uid,**_kwargs:(os.kill(pid,signal.SIGKILL),True)[1]))
    stack.enter_context(patch.object(broker.subprocess,'Popen',side_effect=AssertionError(secret+' guest execution forbidden')))
    if behavior=='cleanup':stack.enter_context(patch.object(broker.shutil,'rmtree',side_effect=PermissionError(number,secret)))
    started=time.monotonic()
    with contextlib.redirect_stderr(output):ok=broker.startup_self_test(state,state,os.getuid())
   assert time.monotonic()-started<2 and keeper.poll() is None
   assert len(os.listdir('/proc/self/fd'))==descriptors
   for pid in pids:
    try:os.waitpid(pid,os.WNOHANG)
    except ChildProcessError:pass
    else:raise AssertionError('bootstrap child was not reaped')
   assert sentinel.read_text()=='preserve' and secret not in output.getvalue()
   root=state/'startup-check'
   if behavior=='ok':assert ok and output.getvalue()==''
   else:
    assert not ok and len(output.getvalue())<256
    record=json.loads(output.getvalue().removeprefix('Bundled executor startup failure '))
    assert set(record)=={'phase','errno','signal'} and record['phase']==phase and record['errno']==number
    if behavior in ('timeout','signal'):assert record['signal']==signal.SIGKILL
   if behavior=='cleanup':broker.shutil.rmtree(root)
   assert not root.exists()
   results.append({'phase':phase,'behavior':behavior})
 with tempfile.TemporaryDirectory(prefix='executor-startup-existing-') as temporary:
  state=pathlib.Path(temporary);root=state/'startup-check';root.mkdir();(root/'preserve').write_text('owned elsewhere')
  with contextlib.redirect_stderr(io.StringIO()):assert not broker.startup_self_test(state,state,os.getuid())
  assert (root/'preserve').read_text()=='owned elsewhere'
finally:
 keeper.terminate();keeper.wait(timeout=5)
print(json.dumps({'cases':results,'unrelatedProcessPreserved':True,'existingRootPreserved':True}))`)
    assert.equal(result.cases.length, 12)
    assert.equal(result.unrelatedProcessPreserved, true)
    assert.equal(result.existingRootPreserved, true)
})

test('real clone failures retain their phase and numeric syscall error', () => {
    const result = python(`import errno,importlib.util,json,os,pathlib,stat,sys,tempfile
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('broker',pathlib.Path(sys.argv[1])/'executor_broker.py')
b=importlib.util.module_from_spec(spec);spec.loader.exec_module(b)
results=[]
for operation,number,expected in [('link',errno.EXDEV,'clone_assets'),('mknod',errno.EPERM,'clone_devices')]:
 with tempfile.TemporaryDirectory(prefix='executor-clone-fault-') as temporary:
  parent=pathlib.Path(temporary);source=parent/'base';source.mkdir();target=parent/'clone'
  for name in ('dev','work','tmp'):(source/name).mkdir()
  asset=source/'immutable';asset.write_text('public asset');asset.chmod(0o444)
  original=pathlib.Path.lstat;phases=[]
  def metadata(path,*args,**kwargs):
   value=original(path,*args,**kwargs)
   if path in (source/'dev',target/'dev'):
    values=list(value);values[4]=values[5]=0;return os.stat_result(values)
   return value
  with patch.object(pathlib.Path,'lstat',metadata),patch.object(os,operation,side_effect=OSError(number,'NOT_FOR_OPERATOR_LOGS')):
   try:b.clone_tree(source,target,phase=phases.append)
   except (OSError,RuntimeError) as error:assert phases[-1]==expected and error.errno==number
   else:raise AssertionError('clone ignored a failed syscall')
  assert asset.read_text()=='public asset' and stat.S_IMODE(asset.stat().st_mode)==0o444
  assert list((source/'dev').iterdir())==[]
  results.append({'phase':expected,'errno':number})
print(json.dumps(results))`)
    assert.deepEqual(result, [
        { phase: 'clone_assets', errno: 18 },
        { phase: 'clone_devices', errno: 1 }
    ])
})

test('validated image devices are hardlinked without source inode metadata writes', () => {
    const result = python(`import importlib.util,json,os,pathlib,shutil,stat,sys,tempfile,types
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('broker',pathlib.Path(sys.argv[1])/'executor_broker.py')
b=importlib.util.module_from_spec(spec);spec.loader.exec_module(b)
with tempfile.TemporaryDirectory(prefix='executor-device-links-') as temporary:
 parent=pathlib.Path(temporary);source=parent/'image';source.mkdir();target=parent/'clone'
 for name in ('dev','work','tmp'):(source/name).mkdir()
 modes={'null':0o666,'urandom':0o444};minors={'null':3,'urandom':9}
 for name,mode in modes.items():(source/'dev'/name).write_text('public '+name);(source/'dev'/name).chmod(mode)
 original_lstat=pathlib.Path.lstat;original_chmod=os.chmod
 device_paths={folder/'dev'/name for folder in (source,target) for name in modes}
 before={name:original_lstat(source/'dev'/name) for name in modes}
 def metadata(path,*args,**kwargs):
  value=original_lstat(path,*args,**kwargs)
  if path not in device_paths and path not in (source/'dev',target/'dev'):return value
  fields={key:getattr(value,key) for key in ['st_mode','st_uid','st_gid','st_rdev','st_dev','st_ino','st_nlink']};fields['st_uid']=fields['st_gid']=0
  if path in device_paths:fields['st_mode']=stat.S_IFCHR|stat.S_IMODE(value.st_mode);fields['st_rdev']=os.makedev(1,minors[path.name])
  return types.SimpleNamespace(**fields)
 def chmod(path,*args,**kwargs):
  assert pathlib.Path(path) not in device_paths,'linked device chmod attempted'
  return original_chmod(path,*args,**kwargs)
 phases=[]
 try:
  # Model character metadata without needing privileged device creation in this
  # portable unit fixture; the actual image suite checks real character I/O.
  with patch.object(pathlib.Path,'lstat',metadata),patch.object(os,'mknod',side_effect=AssertionError('runtime mknod attempted')),patch.object(os,'chown',side_effect=AssertionError('linked device chown attempted')),patch.object(os,'chmod',side_effect=chmod):b.clone_tree(source,target,phase=phases.append)
  assert phases[-1]=='clone_workdirs'
  for name,mode in modes.items():
   original=original_lstat(source/'dev'/name);linked=original_lstat(target/'dev'/name)
   assert (original.st_dev,original.st_ino)==(linked.st_dev,linked.st_ino)
   assert stat.S_IMODE(original.st_mode)==mode and original.st_uid==before[name].st_uid and original.st_gid==before[name].st_gid
   assert (source/'dev'/name).read_text()=='public '+name
  assert stat.S_IMODE(original_lstat(target/'dev').st_mode)==0o555
 finally:
  if target.exists():(target/'dev').chmod(0o700);shutil.rmtree(target)
 for name,mode in modes.items():
  current=original_lstat(source/'dev'/name)
  assert current.st_nlink==before[name].st_nlink and stat.S_IMODE(current.st_mode)==mode
  assert (current.st_dev,current.st_ino,current.st_uid,current.st_gid)==(before[name].st_dev,before[name].st_ino,before[name].st_uid,before[name].st_gid)
print(json.dumps({'runtimeMknodUnused':True,'sourcePermissionsAndBytesUnchanged':True,'sourceLinkCountsRestored':True,'ctimeMayChange':True}))`)
    assert.deepEqual(result, {
        runtimeMknodUnused: true,
        sourcePermissionsAndBytesUnchanged: true,
        sourceLinkCountsRestored: true,
        ctimeMayChange: true
    })
})

test('the fixed startup root installs every policy path without traversing or linking the asset tree', () => {
    const result = python(`import importlib.util,json,os,pathlib,shutil,stat,sys,tempfile,types
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('broker',pathlib.Path(sys.argv[1])/'executor_broker.py')
b=importlib.util.module_from_spec(spec);spec.loader.exec_module(b)
with tempfile.TemporaryDirectory(prefix='executor-minimal-startup-') as temporary:
 parent=pathlib.Path(temporary);source=parent/'image';source.mkdir();target=parent/'startup'
 for name in ('dev','usr','usr/lib','work','tmp'):(source/name).mkdir()
 asset=source/'usr/lib/immutable';asset.write_text('full Python template stays outside the fixed bootstrap');asset.chmod(0o444)
 modes={'null':0o666,'urandom':0o444};minors={'null':3,'urandom':9}
 for name,mode in modes.items():(source/'dev'/name).write_text('public '+name);(source/'dev'/name).chmod(mode)
 original_lstat=pathlib.Path.lstat;original_chmod=os.chmod;original_link=os.link;original_iterdir=pathlib.Path.iterdir
 device_paths={folder/'dev'/name for folder in (source,target) for name in modes};before={name:original_lstat(source/'dev'/name) for name in modes};asset_before=original_lstat(asset);links=[];phases=[]
 def metadata(path,*args,**kwargs):
  value=original_lstat(path,*args,**kwargs)
  if path not in device_paths and path not in (source/'dev',target/'dev'):return value
  fields={key:getattr(value,key) for key in ['st_mode','st_uid','st_gid','st_rdev','st_dev','st_ino','st_nlink']};fields['st_uid']=fields['st_gid']=0
  if path in device_paths:fields['st_mode']=stat.S_IFCHR|stat.S_IMODE(value.st_mode);fields['st_rdev']=os.makedev(1,minors[path.name])
  return types.SimpleNamespace(**fields)
 def link(start,end,**kwargs):
  assert pathlib.Path(start) in {source/'dev'/name for name in modes} and kwargs=={'follow_symlinks':False}
  links.append(pathlib.Path(start).name);return original_link(start,end,**kwargs)
 def chmod(path,*args,**kwargs):
  assert pathlib.Path(path) not in device_paths,'linked device chmod attempted'
  return original_chmod(path,*args,**kwargs)
 def iterdir(path):
  assert path!=source,'full template traversal reached fixed bootstrap'
  return original_iterdir(path)
 try:
  with patch.object(pathlib.Path,'lstat',metadata),patch.object(pathlib.Path,'iterdir',iterdir),patch.object(os,'link',side_effect=link),patch.object(os,'mknod',side_effect=AssertionError('runtime mknod attempted')),patch.object(os,'chown',side_effect=AssertionError('linked device chown attempted')),patch.object(os,'chmod',side_effect=chmod),patch.object(b.shutil,'copytree',side_effect=AssertionError('full asset copy reached fixed bootstrap')):b.startup_tree(source,target,phase=phases.append)
  assert sorted(links)==['null','urandom']
  assert phases==['clone_validate','startup_root','clone_devices','clone_workdirs']
  assert sorted(str(path.relative_to(target)) for path in target.rglob('*'))==['bin','dev','dev/null','dev/urandom','lib','lib64','tmp','usr','usr/bin','work']
  for name in ('','bin','usr','usr/bin','lib','lib64','dev'):assert stat.S_IMODE(original_lstat(target/name).st_mode)==0o555
  for name in ('work','tmp'):assert stat.S_IMODE(original_lstat(target/name).st_mode)==0o700
  for name,mode in modes.items():
   old=original_lstat(source/'dev'/name);new=original_lstat(target/'dev'/name)
   assert (old.st_dev,old.st_ino)==(new.st_dev,new.st_ino) and stat.S_IMODE(old.st_mode)==mode
  assert original_lstat(asset)==asset_before
 finally:
  if target.exists():
   for path in target.rglob('*'):
    if path.is_dir():path.chmod(0o700)
   target.chmod(0o700);shutil.rmtree(target)
 for name in modes:assert original_lstat(source/'dev'/name).st_nlink==before[name].st_nlink
print(json.dumps({'onlyTwoDeviceLinks':True,'assetTreeUntouched':True,'completePolicyPaths':True,'privateCleanup':True}))`)
    assert.deepEqual(result, { onlyTwoDeviceLinks: true, assetTreeUntouched: true, completePolicyPaths: true, privateCleanup: true })
})

test('invalid image device layouts fail before creating the private clone', () => {
    const result = python(`import importlib.util,json,os,pathlib,stat,sys,tempfile,types
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('broker',pathlib.Path(sys.argv[1])/'executor_broker.py')
b=importlib.util.module_from_spec(spec);spec.loader.exec_module(b)
results=[]
for fault in ['partial','extra','regular','symlink','owner','mode','number','directory_mode','directory_owner']:
 with tempfile.TemporaryDirectory(prefix='executor-device-layout-') as temporary:
  parent=pathlib.Path(temporary);source=parent/'image';source.mkdir();target=parent/'clone'
  for name in ('dev','work','tmp'):(source/name).mkdir()
  for name,mode in [('null',0o666),('urandom',0o444)]:
   (source/'dev'/name).write_text('public');(source/'dev'/name).chmod(mode)
  if fault=='partial':(source/'dev'/'urandom').unlink()
  if fault=='extra':(source/'dev'/'unexpected').write_text('public')
  if fault=='symlink':(source/'dev'/'null').unlink();(source/'dev'/'null').symlink_to('urandom')
  original=pathlib.Path.lstat
  def metadata(path,*args,**kwargs):
   value=original(path,*args,**kwargs)
   if path!=source/'dev' and path.parent!=source/'dev':return value
   fields={key:getattr(value,key) for key in ['st_mode','st_uid','st_gid','st_rdev','st_dev','st_ino','st_nlink']};fields['st_uid']=fields['st_gid']=0
   if path==source/'dev':
    if fault=='directory_mode':fields['st_mode']=stat.S_IFDIR|0o777
    if fault=='directory_owner':fields['st_uid']=1000
   elif stat.S_ISREG(value.st_mode):
    fields['st_mode']=stat.S_IFCHR|stat.S_IMODE(value.st_mode);fields['st_rdev']=os.makedev(1,3 if path.name=='null' else 9)
    if path.name=='null':
     if fault=='regular':fields['st_mode']=stat.S_IFREG|0o666
     if fault=='owner':fields['st_uid']=1000
     if fault=='mode':fields['st_mode']=stat.S_IFCHR|0o600
     if fault=='number':fields['st_rdev']=os.makedev(1,5)
   return types.SimpleNamespace(**fields)
  for prepare in (b.clone_tree,b.startup_tree):
   target=parent/prepare.__name__
   with patch.object(pathlib.Path,'lstat',metadata),patch.object(os,'mknod',side_effect=AssertionError('mknod reached invalid input')):
    try:prepare(source,target)
    except RuntimeError:pass
    else:raise AssertionError('invalid device layout accepted: '+fault)
   assert not target.exists()
   results.append(prepare.__name__+':'+fault)
print(json.dumps(results))`)
    assert.equal(result.length, 18)
})

test('the fixed bootstrap retires itself when cross-uid signals are unavailable', () => {
    const result = python(`import contextlib,errno,importlib.util,io,json,os,pathlib,signal,sys,tempfile,time
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('broker',pathlib.Path(sys.argv[1])/'executor_broker.py')
broker=importlib.util.module_from_spec(spec);spec.loader.exec_module(broker)
pids=[];original_fork=os.fork
def fork():
 pid=original_fork()
 if pid:pids.append(pid)
 return pid
def clone(_base,root,phase=None):
 root.mkdir()
 for name in ('work','tmp'):(root/name).mkdir()
def confine(_root,_uid,note):
 note('setuid')
 time.sleep(10)
with tempfile.TemporaryDirectory(prefix='executor-startup-alarm-') as temporary:
 state=pathlib.Path(temporary);sentinel=state/'unrelated';sentinel.write_text('preserve')
 output=io.StringIO();descriptors=len(os.listdir('/proc/self/fd'))
 with patch.object(broker,'startup_tree',clone),patch.object(broker,'clone_tree',side_effect=AssertionError('full asset clone reached bootstrap')),patch.object(broker,'startup_confinement',confine),patch.object(broker,'processes',lambda _uid:[]),patch.object(broker,'STARTUP_TIMEOUT',0.5),patch.object(broker,'STARTUP_CHILD_TIMEOUT',0.08),patch.object(os,'chown',lambda *_args:None),patch.object(os,'fork',fork),patch.object(os,'kill',side_effect=PermissionError(errno.EPERM,'NOT_FOR_OPERATOR_LOGS')) as kill:
  started=time.monotonic()
  with contextlib.redirect_stderr(output):assert not broker.startup_self_test(state,state,os.getuid())
  assert time.monotonic()-started<1
  assert kill.call_count==0
 record=json.loads(output.getvalue().removeprefix('Bundled executor startup failure '))
 assert record=={'phase':'setuid','errno':errno.ETIMEDOUT,'signal':signal.SIGALRM}
 assert sentinel.read_text()=='preserve' and not (state/'startup-check').exists()
 assert len(os.listdir('/proc/self/fd'))==descriptors
 assert len(pids)==1
 for pid in pids:
  try:os.waitpid(pid,os.WNOHANG)
  except ChildProcessError:pass
  else:raise AssertionError('fixed bootstrap was not reaped')
print(json.dumps({'selfAlarm':True,'noParentSignalNeeded':True,'ownedChildReaped':True}))`)
    assert.deepEqual(result, { selfAlarm: true, noParentSignalNeeded: true, ownedChildReaped: true })
})

test('startup requires actual retirement of its fixed confined child before readiness', () => {
    const result = python(`import contextlib,errno,importlib.util,io,json,os,pathlib,signal,sys,tempfile
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('broker',pathlib.Path(sys.argv[1])/'executor_broker.py')
b=importlib.util.module_from_spec(spec);spec.loader.exec_module(b)
results=[]
for behavior,number in [('sent',0),('gone',errno.ESRCH),('denied',errno.EPERM),('unavailable',errno.ENOSYS)]:
 pids=[];calls=[];original_fork=os.fork
 def fork():
  pid=original_fork()
  if pid:pids.append(pid)
  return pid
 def clone(_base,root,phase=None):
  root.mkdir()
  for name in ('work','tmp'):(root/name).mkdir()
 def confine(_root,_uid,note):
  assert os.getsid(0)==os.getpid()
  note('setuid')
 def retire(pid,_uid,**kwargs):
  calls.append(kwargs.get('confined',False))
  if behavior=='sent':os.kill(pid,signal.SIGKILL);return True
  if behavior=='gone':return False
  raise OSError(number,'NOT_FOR_OPERATOR_LOGS')
 with tempfile.TemporaryDirectory(prefix='executor-startup-retirement-') as temporary:
  state=pathlib.Path(temporary);output=io.StringIO()
  with patch.object(b,'startup_tree',clone),patch.object(b,'clone_tree',side_effect=AssertionError('full asset clone reached bootstrap')),patch.object(b,'startup_confinement',confine),patch.object(b,'processes',return_value=[]),patch.object(b,'STARTUP_TIMEOUT',0.3),patch.object(b,'STARTUP_CHILD_TIMEOUT',0.05),patch.object(os,'chown',lambda *_args:None),patch.object(os,'fork',fork),patch.object(b._signals,'retire_child',side_effect=retire),contextlib.redirect_stderr(output):ok=b.startup_self_test(state,state,os.getuid())
  assert calls[0] is True and not (state/'startup-check').exists()
  assert ok==(behavior=='sent')
  if not ok:
   record=json.loads(output.getvalue().removeprefix('Bundled executor startup failure '))
   assert record['phase']=='startup_retirement' and record['errno']==number
  else:assert output.getvalue()==''
  for pid in pids:
   try:os.waitpid(pid,os.WNOHANG)
   except ChildProcessError:pass
   else:raise AssertionError('bootstrap retirement left a child')
 results.append(behavior)
print(json.dumps(results))`)
    assert.deepEqual(result, ['sent', 'gone', 'denied', 'unavailable'])
})

test('confinement diagnostics name actual failed primitives without changing enforcement', () => {
    const result = python(`import ctypes,errno,importlib.util,json,pathlib,sys
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('confinement',pathlib.Path(sys.argv[1])/'executor_confinement.py')
c=importlib.util.module_from_spec(spec);spec.loader.exec_module(c)
results=[]
class Call:
 def __init__(self,fn):self.fn=fn
 def __call__(self,*args):return self.fn(*args)
for fault,expected in [('chroot',errno.EPERM),('setgroups',errno.EPERM),('setgid',errno.EPERM),('setuid',errno.EPERM),('landlock_abi',errno.ENOSYS),('seccomp_load',errno.EACCES),('resource_limits',errno.EPERM)]:
 phases=[]
 def action(name):
  def run(*_args):
   if fault==name:raise PermissionError(errno.EPERM,'NOT_FOR_OPERATOR_LOGS')
  return run
 class Libc:
  prctl=Call(lambda *_args:0)
  def syscall(self,number,*args):
   if number==444 and args== (0,0,1):
    if fault=='landlock_abi':ctypes.set_errno(errno.ENOSYS);return -1
    return 3
   return 10 if number==444 else 0
 class Seccomp:
  seccomp_init=Call(lambda *_args:1)
  seccomp_rule_add=Call(lambda *_args:0)
  seccomp_load=Call(lambda *_args:-errno.EACCES if fault=='seccomp_load' else 0)
  seccomp_release=Call(lambda *_args:None)
  seccomp_syscall_resolve_name=Call(lambda *_args:1)
 with patch.object(c.ctypes,'CDLL',side_effect=lambda name,**_kwargs:Libc() if name is None else Seccomp()),patch.object(c.os,'chroot',action('chroot')),patch.object(c.os,'chdir',lambda *_args:None),patch.object(c.os,'setgroups',action('setgroups')),patch.object(c.os,'setresgid',action('setgid')),patch.object(c.os,'setresuid',action('setuid')),patch.object(c.os,'open',lambda *_args:10),patch.object(c.os,'close',lambda *_args:None),patch.object(c.resource,'setrlimit',action('resource_limits')):
  try:c.confine('/synthetic',12345,phase=phases.append)
  except OSError as error:assert phases[-1]==fault and error.errno==expected
  else:raise AssertionError('confinement accepted a failed primitive')
 results.append({'phase':fault,'errno':expected})
print(json.dumps(results))`)
    assert.equal(result.length, 7)
})

test('startup probe reports only bounded transport, protocol or execution failures', () => {
    const result = python(`import contextlib,importlib.util,io,json,pathlib,sys
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('probe',pathlib.Path(sys.argv[1])/'executor_probe.py')
p=importlib.util.module_from_spec(spec);spec.loader.exec_module(p)
results=[]
for phase in ['probe_transport','probe_protocol','probe_execution']:
 class Client:
  def __enter__(self):return self
  def __exit__(self,*_args):pass
  def settimeout(self,*_args):pass
  def connect(self,*_args):pass
  def sendall(self,*_args):pass
  def recv(self,*_args):
   if phase=='probe_transport':raise ConnectionResetError(104,'NOT_FOR_OPERATOR_LOGS')
   if phase=='probe_protocol':return b'NOT_FOR_OPERATOR_LOGS\\n'
   return b'{"exitCode":1,"stdout":"NOT_FOR_OPERATOR_LOGS","stderr":"NOT_FOR_OPERATOR_LOGS"}\\n'
 output=io.StringIO()
 with patch.object(p.socket,'socket',return_value=Client()),patch.object(sys,'argv',['probe','/synthetic']),contextlib.redirect_stderr(output):assert p.main()==125
 assert 'NOT_FOR_OPERATOR_LOGS' not in output.getvalue() and 'Traceback' not in output.getvalue()
 record=json.loads(output.getvalue().removeprefix('Bundled executor startup failure '))
 assert record=={'phase':phase,'errno':104 if phase=='probe_transport' else 0,'signal':0}
 results.append(record)
print(json.dumps(results))`)
    assert.equal(result.length, 3)
})
