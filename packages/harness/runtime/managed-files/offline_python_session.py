"""Supervise one confined Python interpreter for one signed delegation."""

import base64
from contextlib import nullcontext
import ctypes
import json
import os
import re
import signal
import stat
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


def output_files():
    files = {}
    try:
        directory = os.open("output", os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    except OSError:
        return files
    try:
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
    finally:
        os.close(directory)
    return files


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
                before = output_files()
                kernel.stdin.write((json.dumps(request, ensure_ascii=False) + "\n").encode())
                kernel.stdin.flush()
                result = read_frame(kernel.stdout, 512 * 1024)
                if (result is None or set(result) != {"id", "exitCode", "stdout", "stdoutBytesTotal", "stderr"}
                        or result["id"] != cell or type(result["exitCode"]) is not int or not 0 <= result["exitCode"] <= 255):
                    raise ValueError
                after = output_files()
                # A later successful no-op cannot publish files left by a failed
                # cell. Keep prior approved bytes or newly written successful bytes.
                published = {
                    name: data for name, data in after.items()
                    if published.get(name) == data or (result["exitCode"] == 0 and before.get(name) != data)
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
