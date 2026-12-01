import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const managed = fileURLToPath(new URL('../packages/harness/runtime/managed-files/', import.meta.url))
function python(source) {
    const result = spawnSync('python3', ['-I', '-B', '-c', source, managed], { encoding: 'utf8', timeout: 15000 })
    assert.equal(result.status, 0, result.stdout + result.stderr)
    return JSON.parse(result.stdout)
}

test('retirement anchors first and preserves the trusted real and saved root identities', () => {
    const result = python(`import errno,importlib.util,json,os,pathlib,signal,sys
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('signals',pathlib.Path(sys.argv[1])/'executor_signals.py')
s=importlib.util.module_from_spec(spec);spec.loader.exec_module(s)
uid=12345;ids=[0,0,0];events=[]
def effective(value):ids[1]=value;events.append(['euid',value])
def opened(pid,flags):events.append(['open',pid]);return 77
def status(pid):events.append(['status',pid]);return ((uid,)*4,'R',os.getpid())
def sent(fd,number,info,flags):
 assert tuple(ids)==(0,uid,0) and fd==77 and number==signal.SIGKILL
 events.append(['send',fd])
with patch.object(s.os,'getresuid',side_effect=lambda:tuple(ids)),patch.object(s.os,'seteuid',side_effect=effective),patch.object(s.os,'pidfd_open',side_effect=opened),patch.object(s.os,'close',side_effect=lambda fd:events.append(['close',fd])),patch.object(s,'_status',side_effect=status),patch.object(s,'_alive',return_value=True),patch.object(s,'_protected',side_effect=lambda:events.append(['protected',list(ids)])),patch.object(s.signal,'pidfd_send_signal',side_effect=sent):
 fd=s._anchor(8,uid)
 try:s._send([fd],uid)
 finally:s.os.close(fd)
assert events[:2]==[['open',8],['status',8]]
assert events[2:]==[['euid',uid],['protected',[0,uid,0]],['send',77],['euid',0],['protected',[0,0,0]],['close',77]]
assert ids==[0,0,0]
# A replacement root PID observed only after opening must never be signaled.
events=[]
with patch.object(s.os,'pidfd_open',side_effect=opened),patch.object(s.os,'close',side_effect=lambda fd:events.append(['close',fd])),patch.object(s,'_status',return_value=((0,)*4,'R',os.getpid())),patch.object(s,'_alive',return_value=True),patch.object(s.signal,'pidfd_send_signal',side_effect=AssertionError('replacement root was signaled')):
 assert s._anchor(8,uid) is None
assert events==[['open',8],['close',77]]
# The fixed bootstrap exception is restricted to an exact direct child.
with patch.object(s.os,'pidfd_open',return_value=77),patch.object(s.os,'close') as close,patch.object(s,'_status',return_value=((0,)*4,'R',os.getpid()+1)):
 try:s._anchor(8,uid,own_child=True)
 except PermissionError:pass
 else:raise AssertionError('unrelated root process accepted')
 close.assert_called_once_with(77)
print(json.dumps({'anchoredBeforeVerification':True,'replacementRootRefused':True,'trustedRootRestored':True}))`)
    assert.deepEqual(result, { anchoredBeforeVerification: true, replacementRootRefused: true, trustedRootRestored: true })
})

test('retirement handles live descendants and zombies without stealing child exit statuses', () => {
    const result = python(`import errno,importlib.util,json,os,pathlib,signal,sys
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('signals',pathlib.Path(sys.argv[1])/'executor_signals.py')
s=importlib.util.module_from_spec(spec);spec.loader.exec_module(s)
uid=12345;results=[]
for fault in ['none','signal_denied','pidfd_unavailable','proc_denied','vanished','restore','timeout']:
 ids=[0,0,0];state=['R'];closed=[];sent=[];protected=[]
 def effective(value):
  if value==0 and fault=='restore':return
  ids[1]=value
 def opened(pid,flags):
  if fault=='pidfd_unavailable':raise OSError(errno.ENOSYS,'unavailable')
  if fault=='vanished':raise ProcessLookupError(errno.ESRCH,'gone')
  return pid+100
 def status(pid):
  if fault=='proc_denied':raise PermissionError(errno.EACCES,'unavailable')
  return ((uid,)*4,state[0],os.getpid()) if pid==8 else ((0,)*4,'R',os.getpid())
 def send(fd,*_args):
  assert ids==[0,uid,0] and fd==108
  sent.append(fd)
  if fault=='signal_denied':raise PermissionError(errno.EPERM,'unavailable')
  if fault!='timeout':state[0]='Z'
 ticks=iter([0,2]) if fault=='timeout' else None
 with patch.object(s.os,'getresuid',side_effect=lambda:tuple(ids)),patch.object(s.os,'seteuid',side_effect=effective),patch.object(s.os,'pidfd_open',side_effect=opened),patch.object(s.os,'close',side_effect=closed.append),patch.object(s.os,'waitpid',side_effect=AssertionError('retirement stole another owner exit status')),patch.object(s,'_thread_count',return_value=1),patch.object(s,'_process_ids',return_value=[8,9]),patch.object(s,'_status',side_effect=status),patch.object(s,'_alive',return_value=True),patch.object(s,'_protected',side_effect=lambda:protected.append(tuple(ids))),patch.object(s.signal,'pidfd_send_signal',side_effect=send),patch.object(s.time,'sleep',return_value=None):
  extra=patch.object(s.time,'monotonic',side_effect=lambda:next(ticks)) if ticks else patch.object(s.time,'monotonic',side_effect=__import__('time').monotonic)
  with extra:
   try:s.retire_uid(uid)
   except OSError as error:
    expected={'signal_denied':errno.EPERM,'pidfd_unavailable':errno.ENOSYS,'proc_denied':errno.EACCES,'restore':errno.EPERM,'timeout':errno.ETIMEDOUT}
    assert fault in expected and error.errno==expected[fault]
   else:assert fault in ['none','vanished']
 if fault=='none':assert sent==[108] and state==['Z'] and len(closed)==4
 if fault=='vanished':assert not sent and not closed
 if fault not in ['restore']:assert ids==[0,0,0]
 if sent:assert (0,uid,0) in protected
 results.append(fault)
print(json.dumps({'cases':results,'zombiesLeftToOwningSubreaper':True}))`)
    assert.equal(result.cases.length, 7)
    assert.equal(result.zombiesLeftToOwningSubreaper, true)
})

test('retirement rejects unsafe callers, ambiguous identities and invalid pidfd readiness', () => {
    const result = python(`import errno,importlib.util,json,os,pathlib,select,sys,types
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('signals',pathlib.Path(sys.argv[1])/'executor_signals.py')
s=importlib.util.module_from_spec(spec);spec.loader.exec_module(s)
for uid in [0,1,1000,9999,True,2147483647]:
 try:s._trusted(uid)
 except ValueError:pass
 else:raise AssertionError('non-reserved uid accepted')
for identities,threads in [((0,10000,0),1),((10000,)*3,1),((0,)*3,2)]:
 with patch.object(s.os,'getresuid',return_value=identities),patch.object(s,'_thread_count',return_value=threads):
  try:s._trusted(10000)
  except PermissionError:pass
  else:raise AssertionError('unsafe controller accepted')
with patch.object(s,'os',types.SimpleNamespace(getresuid=lambda:(0,0,0))),patch.object(s,'_thread_count',return_value=1):
 try:s._trusted(10000)
 except OSError as error:assert error.errno==errno.ENOSYS
 else:raise AssertionError('missing pidfds accepted')
for text in ['Uid: 10000 10000 10000\\nState: R\\nPPid: 8\\n','Uid: 10000 10000 10000 10000\\nUid: 0 0 0 0\\nState: R\\nPPid: 8\\n','Uid: 10000 10000 10000 10000\\nState: ?\\nPPid: 8\\n']:
 with patch.object(s.Path,'read_text',return_value=text):
  try:s._status(9)
  except OSError as error:assert error.errno==errno.EPROTO
  else:raise AssertionError('ambiguous process identity accepted')
class Poll:
 def register(self,*_args):pass
 def poll(self,*_args):return [(77,select.POLLNVAL)]
with patch.object(s.select,'poll',return_value=Poll()):
 try:s._alive(77)
 except OSError as error:assert error.errno==errno.EIO
 else:raise AssertionError('invalid pidfd accepted as successful retirement')
print(json.dumps({'unsafeCallersRefused':True,'ambiguousIdentityRefused':True,'invalidPidfdRefused':True}))`)
    assert.deepEqual(result, { unsafeCallersRefused: true, ambiguousIdentityRefused: true, invalidPidfdRefused: true })
})

test('trusted UID transitions preserve parent-death bindings and reject a parent race', () => {
    const result = python(`import errno,importlib.util,json,pathlib,signal,sys
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('signals',pathlib.Path(sys.argv[1])/'executor_signals.py')
s=importlib.util.module_from_spec(spec);spec.loader.exec_module(s)
results=[]
for fault,original in [('zero',0),('term',signal.SIGTERM),('send',signal.SIGTERM),('rearm',signal.SIGTERM),('verify',signal.SIGTERM),('parent',signal.SIGTERM),('get',signal.SIGTERM)]:
 uid=12345;ids=[0,0,0];binding=[original];parent=[90];events=[]
 def effective(value):ids[1]=value;binding[0]=0;events.append(['euid',value])
 def get():
  events.append(['get',list(ids)])
  if fault=='get':raise OSError(errno.ENOSYS,'unavailable')
  return binding[0]
 def set_binding(number):
  assert ids==[0,0,0];events.append(['set_binding',number])
  if fault=='rearm':raise OSError(errno.EPERM,'unavailable')
  if fault!='verify':binding[0]=number
 def send(*_args):
  if fault=='parent':parent[0]=91
  if fault=='send':raise PermissionError(errno.EPERM,'unavailable')
 with patch.object(s.os,'getresuid',side_effect=lambda:tuple(ids)),patch.object(s.os,'seteuid',side_effect=effective),patch.object(s.os,'getppid',side_effect=lambda:parent[0]),patch.object(s,'_get_parent_signal',side_effect=get),patch.object(s,'_set_parent_signal',side_effect=set_binding),patch.object(s,'_protected',return_value=None),patch.object(s.signal,'pidfd_send_signal',side_effect=send):
  try:s._send([77],uid)
  except OSError as error:
   assert fault in ['send','rearm','verify','parent','get']
   assert error.errno=={'send':errno.EPERM,'rearm':errno.EPERM,'verify':errno.EPROTO,'parent':errno.ECHILD,'get':errno.ENOSYS}[fault]
  else:assert fault in ['zero','term']
 assert ids==[0,0,0]
 if fault not in ['rearm','verify']:assert binding[0]==original
 if fault=='get':assert events==[['get',[0,0,0]]]
 else:
  assert events[0]==['get',[0,0,0]] and events[1]==['euid',uid]
  restored=events.index(['euid',0]);armed=events.index(['set_binding',original]);assert armed>restored
  if fault!='rearm':assert events[-1]==['get',[0,0,0]]
 results.append(fault)
print(json.dumps({'cases':results,'parentBindingRestoredBeforeCheck':True}))`)
    assert.equal(result.cases.length, 7)
    assert.equal(result.parentBindingRestoredBeforeCheck, true)
})

test('stateless retirement precedes artifacts and failures do not block on Popen exit', () => {
    const result = python(`import errno,importlib.util,json,os,pathlib,signal,subprocess,sys,tempfile,time
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('worker',pathlib.Path(sys.argv[1])/'offline_worker.py')
w=importlib.util.module_from_spec(spec);spec.loader.exec_module(w)
events=[];original_files=w.output_files
request={'language':'python','source':'from pathlib import Path; Path("output/value.csv").write_text("value,2"+chr(10))','files':{},'timeoutMs':1000}
with tempfile.TemporaryDirectory(prefix='executor-retire-output-') as temporary:
 def retire():events.append('retire')
 def files():assert events==['retire'];events.append('files');return original_files()
 with patch.object(w,'output_files',side_effect=files):reply=w.run(request,workspace=temporary,child_setup=None,retire=retire)
 assert reply['exitCode']==0 and reply['files']['output/value.csv'] and events==['retire','files']
with tempfile.TemporaryDirectory(prefix='executor-retire-failure-') as temporary:
 child=[];original_popen=w.subprocess.Popen
 def popen(*args,**kwargs):
  process=original_popen(*args,**kwargs);child.append(process);return process
 def fail():raise PermissionError(errno.EPERM,'retirement unavailable')
 started=time.monotonic()
 try:
  with patch.object(w.subprocess,'Popen',side_effect=popen),patch.object(w,'output_files',side_effect=AssertionError('published after failed retirement')):
   try:w.run({**request,'source':'import time;time.sleep(5)','timeoutMs':100},workspace=temporary,child_setup=None,retire=fail)
   except PermissionError:pass
   else:raise AssertionError('retirement failure ignored')
  assert time.monotonic()-started<1
 finally:
  for process in child:
   os.killpg(process.pid,signal.SIGKILL);process.wait(timeout=2)
print(json.dumps({'retiredBeforeArtifacts':True,'failurePrompt':True,'failedArtifactsRefused':True}))`)
    assert.deepEqual(result, { retiredBeforeArtifacts: true, failurePrompt: true, failedArtifactsRefused: true })
})

test('stateful retirement runs only at teardown and preserves prior cell state', () => {
    const result = python(`import importlib.util,io,json,os,pathlib,signal,subprocess,sys,tempfile
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('session',pathlib.Path(sys.argv[1])/'offline_python_session.py')
s=importlib.util.module_from_spec(spec);spec.loader.exec_module(s)
requests=[{'id':1,'source':'saved=40;print(saved)','files':{}},{'id':2,'source':'print(saved+2)'}]
source=io.TextIOWrapper(io.BytesIO((''.join(json.dumps(item)+'\\n' for item in requests)).encode()))
output=io.StringIO();kernels=[];retirements=[];original_popen=s.subprocess.Popen
def popen(*args,**kwargs):
 process=original_popen(*args,**kwargs);kernels.append(process);return process
def retire():
 records=[json.loads(line) for line in output.getvalue().splitlines()]
 assert len(records)==2 and records[1]['stdout']=='42\\n' and kernels[0].poll() is None
 retirements.append(True);os.killpg(kernels[0].pid,signal.SIGKILL)
with tempfile.TemporaryDirectory(prefix='executor-retire-session-') as temporary:
 try:
  with patch.object(sys,'stdin',source),patch.object(sys,'stdout',output),patch.object(s.subprocess,'Popen',side_effect=popen):s.main(workspace=temporary,retire=retire)
 finally:
  signal.alarm(0)
  for kernel in kernels:
   if kernel.poll() is None:os.killpg(kernel.pid,signal.SIGKILL)
   kernel.wait(timeout=2)
assert len(kernels)==1 and retirements==[True]
assert [json.loads(line)['stdout'] for line in output.getvalue().splitlines()]==['40\\n','42\\n']
assert kernels[0].stdin.closed and kernels[0].stdout.closed
print(json.dumps({'statePreserved':True,'retiredOnlyAtTeardown':True,'transportsClosed':True}))`)
    assert.deepEqual(result, { statePreserved: true, retiredOnlyAtTeardown: true, transportsClosed: true })
})
