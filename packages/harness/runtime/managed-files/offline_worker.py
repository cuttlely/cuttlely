"""Run one offline task in a disposable container and return confined artifacts."""

import base64
from contextlib import nullcontext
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
    if not isinstance(files, dict) or len(files) > MAX_FILES:
        raise ValueError
    os.mkdir("uploads")
    os.mkdir("output")
    for name, data in files.items():
        section, base = name.split("/", 1)
        if section not in ("uploads", "output") or not BASENAME.fullmatch(base):
            raise ValueError
        body = base64.b64decode(data, validate=True)
        if len(body) > MAX_FILE:
            raise ValueError
        with open(name, "xb") as handle:
            handle.write(body)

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

def run(request, workspace="/work", child_setup=child_limits, python=sys.executable, prepare=None, libraries=None, retire=None):
    os.chdir(workspace)
    save_inputs(request["files"])
    if prepare:
        prepare()
    source = request["source"]
    if request["language"] == "python" and libraries:
        source = "import sys; sys.path.insert(0, " + repr(libraries) + "); exec(compile(" + repr(source) + ", '<cell>', 'exec'))"
    command = (
        ["/bin/bash", "--noprofile", "--norc", "-c", source]
        if request["language"] == "shell"
        else [python, "-I", "-S", "-B", "-c", source]
    )
    environment = {"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": "/work", "TMPDIR": "/tmp",
                   "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
    with tempfile.TemporaryFile() as stdout, tempfile.TemporaryFile() as stderr:
        child = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=stdout, stderr=stderr,
                                 env=environment, preexec_fn=child_setup, start_new_session=True)
        # A failed bundled retirement must propagate to the outer broker rather
        # than blocking in Popen.__exit__ while an unretired guest is still live.
        with (nullcontext(child) if retire else child):
            timed_out = False
            try:
                exit_code = child.wait(timeout=request["timeoutMs"] / 1000)
            except subprocess.TimeoutExpired:
                timed_out = True
                exit_code = 124
            finally:
                if retire:
                    retire()
                else:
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

def main(**options):
    signal.alarm(38)
    packet = sys.stdin.buffer.readline(MAX_INPUT + 2)
    if len(packet) > MAX_INPUT + 1 or not packet.endswith(b"\n"):
        raise ValueError
    request = json.loads(packet)
    if (not isinstance(request, dict) or set(request) != {"language", "source", "files", "timeoutMs"}
            or request["language"] not in ("python", "shell") or not isinstance(request["source"], str)
            or not request["source"].strip() or "\0" in request["source"] or len(request["source"].encode()) > 32768
            or type(request["timeoutMs"]) is not int or not 100 <= request["timeoutMs"] <= 30000):
        raise ValueError
    print(json.dumps(run(request, **options), ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, TypeError, OSError, KeyError):
        sys.exit(125)
