"""Run one offline task in a disposable container and return confined artifacts."""

import base64
import json
import os
import re
import resource
import signal
import stat
import subprocess
import sys
import tempfile

MAX_INPUT = 6 * 1024 * 1024
MAX_FILE = 256 * 1024
MAX_FILES = 16
BASENAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9 ._-]{0,119}")

def save_inputs(files):
    os.mkdir("uploads")
    os.mkdir("output")
    for name, data in files.items():
        section, base = name.split("/", 1)
        if section not in ("uploads", "output") or not BASENAME.fullmatch(base):
            raise ValueError
        with open(name, "xb") as handle:
            handle.write(base64.b64decode(data, validate=True))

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
            with os.fdopen(fd, "rb") as handle:
                info = os.fstat(handle.fileno())
                if stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and 0 < info.st_size <= MAX_FILE:
                    contents = handle.read(MAX_FILE + 1)
                    if 0 < len(contents) <= MAX_FILE:
                        files["output/" + name] = base64.b64encode(contents).decode("ascii")
    finally:
        os.close(directory)
    return files

def child_limits():
    resource.setrlimit(resource.RLIMIT_FSIZE, (MAX_FILE, MAX_FILE))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))

def run(request):
    os.chdir("/work")
    save_inputs(request["files"])
    source = request["source"]
    command = (
        ["/bin/bash", "--noprofile", "--norc", "-c", source]
        if request["language"] == "shell"
        else [sys.executable, "-I", "-S", "-B", "-c", source]
    )
    environment = {"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": "/work", "TMPDIR": "/tmp",
                   "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
    with tempfile.TemporaryFile() as stdout, tempfile.TemporaryFile() as stderr:
        with subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=stdout, stderr=stderr,
                              env=environment, preexec_fn=child_limits, start_new_session=True) as child:
            timed_out = False
            try:
                exit_code = child.wait(timeout=request["timeoutMs"] / 1000)
            except subprocess.TimeoutExpired:
                timed_out = True
                exit_code = 124
            finally:
                try:
                    os.killpg(child.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                child.wait()
        stdout.seek(0)
        stderr.seek(0)
        return {"exitCode": exit_code if exit_code >= 0 else 128 - exit_code,
                "stdout": stdout.read(32768).decode("utf-8", errors="replace"),
                "stdoutBytesTotal": os.fstat(stdout.fileno()).st_size,
                "stderr": stderr.read(32768).decode("utf-8", errors="replace"),
                "files": {} if exit_code else output_files(), "timedOut": timed_out}

try:
    signal.alarm(38)
    packet = sys.stdin.buffer.readline(MAX_INPUT + 2)
    if len(packet) > MAX_INPUT + 1 or not packet.endswith(b"\n"):
        raise ValueError
    print(json.dumps(run(json.loads(packet)), ensure_ascii=False))
except (ValueError, TypeError, OSError, KeyError):
    sys.exit(125)
