"""Supervise one confined Python interpreter for one signed delegation."""

import base64
from contextlib import nullcontext
import ctypes
import json
import os
import re
import signal
import stat
import struct
import subprocess
import sys

MAX_REQUEST = 6 * 1024 * 1024
MAX_FILE = 256 * 1024
MAX_FILES = 16
MAX_CELLS = 32
BASENAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9 ._-]{0,119}")

# User cells never execute inside the supervisor. The kernel cannot inherit the
# supervisor's host-facing pipes. Its own private transport is untrusted.
KERNEL = r'''
import io
import json
import os
import resource
import sys
import sysconfig
import tempfile
import traceback
import types
import subprocess
import signal

resource.setrlimit(resource.RLIMIT_FSIZE, (262144, 262144))
resource.setrlimit(resource.RLIMIT_CORE, (0, 0))

# Load packages from the trusted read-only image without executing .pth startup hooks.
for kind in ("purelib", "platlib"):
    directory = sysconfig.get_path(kind)
    if directory and directory not in sys.path:
        sys.path.append(directory)
if os.path.isdir("/opt/python"):
    sys.path.append("/opt/python")

control_in = os.fdopen(os.dup(0), "rb")
control_out = os.fdopen(os.dup(1), "w", encoding="utf-8")
with open(os.devnull, "r+") as device:
    os.dup2(device.fileno(), 0)
    os.dup2(device.fileno(), 1)
    os.dup2(device.fileno(), 2)
workspace = types.ModuleType("__main__")
sys.modules["__main__"] = workspace

while True:
    line = control_in.readline(262144)
    if not line.endswith(b"\n"):
        break
    request = json.loads(line)
    with tempfile.TemporaryFile() as stdout, tempfile.TemporaryFile() as stderr:
        saved_stdout, saved_stderr = sys.stdout, sys.stderr
        os.dup2(stdout.fileno(), 1)
        os.dup2(stderr.fileno(), 2)
        try:
            with (io.TextIOWrapper(os.fdopen(os.dup(1), "wb"), encoding="utf-8") as text_out,
                  io.TextIOWrapper(os.fdopen(os.dup(2), "wb"), encoding="utf-8") as text_err):
                sys.stdout, sys.stderr = text_out, text_err
                code = 0
                try:
                    if request.get("language") == "shell":
                        with subprocess.Popen(["/bin/bash", "--noprofile", "--norc", "-c", request["source"]],
                                              stdin=subprocess.DEVNULL, stdout=1, stderr=2, start_new_session=True) as shell:
                            try:
                                status = shell.wait(timeout=request["timeoutMs"] / 1000)
                                code = status if status >= 0 else 128 - status
                            except subprocess.TimeoutExpired:
                                code = 124
                            finally:
                                try:
                                    os.killpg(shell.pid, signal.SIGKILL)
                                except ProcessLookupError:
                                    pass
                                shell.wait()
                    else:
                        exec(compile(request["source"], "<cell>", "exec"), workspace.__dict__)
                except Exception:
                    code = 1
                    traceback.print_exc(limit=20, file=text_err)
        finally:
            sys.stdout, sys.stderr = saved_stdout, saved_stderr
            with open(os.devnull, "w") as device:
                os.dup2(device.fileno(), 1)
                os.dup2(device.fileno(), 2)
        stdout.seek(0)
        stderr.seek(0)
        print(json.dumps({
            "id": request["id"],
            "exitCode": code,
            "stdout": stdout.read(32768).decode("utf-8", errors="replace"),
            "stdoutBytesTotal": os.fstat(stdout.fileno()).st_size,
            "stderr": stderr.read(32768).decode("utf-8", errors="replace")
        }, ensure_ascii=False), file=control_out, flush=True)
'''


def read_frame(stream, limit):
    line = stream.readline(limit + 2)
    if not line:
        return None
    if len(line) > limit + 1 or not line.endswith(b"\n"):
        raise ValueError
    packet = json.loads(line)
    if not isinstance(packet, dict):
        raise ValueError
    return packet


def install_uploads(files):
    if not isinstance(files, dict) or len(files) > MAX_FILES:
        raise ValueError
    os.mkdir("uploads")
    os.mkdir("output")
    for name, data in files.items():
        section, _, basename = name.partition("/")
        if section != "uploads" or not BASENAME.fullmatch(basename):
            raise ValueError
        body = base64.b64decode(data, validate=True)
        if len(body) > MAX_FILE:
            raise ValueError
        with open(name, "xb") as target:
            target.write(body)


def output_files(identities=None):
    files = {}
    try:
        directory = os.open("output", os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    except OSError:
        return files
    try:
        if identities is not None:
            info = os.fstat(directory)
            identities[""] = (info.st_dev, info.st_ino)
        for name in sorted(os.listdir(directory)):
            if len(files) >= MAX_FILES:
                break
            if not BASENAME.fullmatch(name):
                continue
            try:
                fd = os.open(name, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW, dir_fd=directory)
            except OSError:
                continue
            with os.fdopen(fd, "rb") as source:
                info = os.fstat(source.fileno())
                if stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and 0 < info.st_size <= MAX_FILE:
                    body = source.read(MAX_FILE + 1)
                    if 0 < len(body) <= MAX_FILE:
                        files["output/" + name] = base64.b64encode(body).decode("ascii")
                        if identities is not None:
                            identities["output/" + name] = (info.st_dev, info.st_ino)
    finally:
        os.close(directory)
    return files


class OutputWrites:
    """Observe same-inode rewrites, never metadata changes or atomic replacements.

    This optional proof extends byte-change approval only. An unavailable or
    uncertain observer disables that extension without approving failed bytes.
    Each cell owns a fresh queue, so failed-cell events cannot bless a no-op.
    """

    MODIFY = 0x00000002
    WATCH_MASK = MODIFY | 0x00000400 | 0x00000800  # DELETE_SELF, MOVE_SELF
    EVENT = struct.Struct("iIII")
    MAX_EVENTS = 1024
    MAX_EVENT_BYTES = 65536

    def __init__(self, identities):
        self.fd = -1
        self.handles = []
        self.watches = {}
        self.identities = identities
        self.healthy = False
        try:
            if "" not in identities:
                return
            directory = os.open("output", os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            self.handles.append(directory)
            info = os.fstat(directory)
            if (info.st_dev, info.st_ino) != identities[""]:
                return
            library = ctypes.CDLL(None, use_errno=True)
            library.inotify_init1.argtypes = [ctypes.c_int]
            library.inotify_init1.restype = ctypes.c_int
            library.inotify_add_watch.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_uint32]
            library.inotify_add_watch.restype = ctypes.c_int
            self.fd = library.inotify_init1(os.O_NONBLOCK | os.O_CLOEXEC)
            if self.fd < 0:
                raise OSError
            # Watching the held FD binds the inode, even if the guest swaps its
            # path before the watch is installed. Directory names alone cannot.
            for name, identity in identities.items():
                if name:
                    handle = os.open(name.removeprefix("output/"), os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW,
                                     dir_fd=directory)
                    self.handles.append(handle)
                    info = os.fstat(handle)
                    if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1
                            or (info.st_dev, info.st_ino) != identity):
                        return
                else:
                    handle = directory
                mask = self.WATCH_MASK if name else self.WATCH_MASK & ~self.MODIFY
                watch = library.inotify_add_watch(self.fd, ("/proc/self/fd/" + str(handle)).encode(), mask)
                if watch < 0 or watch in self.watches:
                    raise OSError
                self.watches[watch] = name
            self.healthy = True
        except (OSError, AttributeError, ValueError):
            pass

    def rewritten(self, identities):
        if not self.healthy or identities.get("") != self.identities.get(""):
            return set()
        modified = set()
        total = events = 0
        try:
            while total < self.MAX_EVENT_BYTES:
                try:
                    packet = os.read(self.fd, min(4096, self.MAX_EVENT_BYTES - total))
                except BlockingIOError:
                    return {name for name in modified if name in identities
                            and identities[name] == self.identities[name]}
                if not packet:
                    return set()
                total += len(packet)
                offset = 0
                while offset < len(packet):
                    if len(packet) - offset < self.EVENT.size:
                        return set()
                    watch, mask, cookie, size = self.EVENT.unpack_from(packet, offset)
                    offset += self.EVENT.size
                    events += 1
                    # Per-inode events carry no basename. Overflow, unknown
                    # descriptors, self-moves/deletes and all other flags fail
                    # closed; writable open/close and attributes never qualify.
                    if (events > self.MAX_EVENTS or size or cookie or watch not in self.watches
                            or mask != self.MODIFY or not self.watches[watch]):
                        return set()
                    modified.add(self.watches[watch])
            return set()
        except (OSError, ValueError, struct.error):
            return set()

    def __enter__(self):
        return self

    def __exit__(self, *_):
        for descriptor in ([self.fd] if self.fd >= 0 else []) + self.handles:
            os.close(descriptor)


def main(workspace="/work", child_setup=None, python=sys.executable, prepare=None, retire=None):
    # The kernel has the same unprivileged uid inside the container. Keep the
    # supervisor's descriptors inaccessible via procfs even to that uid.
    if ctypes.CDLL(None).prctl(4, 0, 0, 0, 0) != 0:  # PR_SET_DUMPABLE
        raise OSError("Could not protect the session supervisor")
    signal.alarm(28)
    os.chdir(workspace)
    first = read_frame(sys.stdin.buffer, MAX_REQUEST)
    if first is None or "files" not in first:
        raise ValueError
    install_uploads(first.pop("files"))
    if prepare:
        prepare()
    signal.alarm(180)
    published = {}
    environment = {"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": "/work", "TMPDIR": "/tmp",
                   "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}

    kernel = subprocess.Popen([python, "-I", "-S", "-B", "-c", KERNEL], stdin=subprocess.PIPE,
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=environment,
                              preexec_fn=child_setup, start_new_session=True)
    with (nullcontext(kernel) if retire else kernel):
        try:
            for cell in range(1, MAX_CELLS + 1):
                request = first if cell == 1 else read_frame(sys.stdin.buffer, 256 * 1024)
                if request is None:
                    return
                if (set(request) not in ({"id", "source"}, {"id", "source", "language", "timeoutMs"})
                        or request["id"] != cell):
                    raise ValueError
                if "language" in request and (request["language"] != "shell"
                        or type(request["timeoutMs"]) is not int or not 100 <= request["timeoutMs"] <= 30000):
                    raise ValueError
                source = request["source"]
                if not isinstance(source, str) or not source.strip() or "\0" in source or len(source.encode()) > 32768:
                    raise ValueError
                before_ids = {}
                before = output_files(before_ids)
                with OutputWrites(before_ids) as writes:
                    kernel.stdin.write((json.dumps(request, ensure_ascii=False) + "\n").encode())
                    kernel.stdin.flush()
                    result = read_frame(kernel.stdout, 512 * 1024)
                    if (result is None or set(result) != {"id", "exitCode", "stdout", "stdoutBytesTotal", "stderr"}
                            or result["id"] != cell or type(result["exitCode"]) is not int or not 0 <= result["exitCode"] <= 255):
                        raise ValueError
                    after_ids = {}
                    after = output_files(after_ids)
                    rewritten = writes.rewritten(after_ids) if result["exitCode"] == 0 else set()
                # A later successful no-op cannot publish files left by a failed
                # cell. Same-byte retry requires observed writes to the same inode.
                published = {
                    name: data for name, data in after.items()
                    if published.get(name) == data or (result["exitCode"] == 0
                                                       and (before.get(name) != data or name in rewritten))
                }
                print(json.dumps({**result, "files": published}, ensure_ascii=False), flush=True)
        finally:
            try:
                if retire:
                    retire()
                    kernel.wait()
                else:
                    try:
                        os.killpg(kernel.pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
            finally:
                if retire:
                    kernel.stdin.close()
                    kernel.stdout.close()


if __name__ == "__main__":
    try:
        main()
    except (ValueError, TypeError, OSError, KeyError):
        sys.exit(125)
