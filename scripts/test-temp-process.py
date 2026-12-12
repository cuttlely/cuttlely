"""Test-only Linux child supervision, including detached server descendants.

The private subreaper adopts only this command's orphaned descendants. On
kernels without the children file, only waitable children can be signalled.
"""

import ctypes
import os
from pathlib import Path
import signal
import subprocess
import sys
import time


def is_child(pid):
    try:
        os.waitid(os.P_PID, pid, os.WEXITED | os.WNOHANG | os.WNOWAIT)
        return True
    except (ChildProcessError, ProcessLookupError):
        return False


def children():
    path = Path('/proc/self/task') / str(os.getpid()) / 'children'
    try:
        return [int(value) for value in path.read_text().split()]
    except FileNotFoundError:
        # Some Linux kernels omit CONFIG_CHECKPOINT_RESTORE. Ask the kernel for
        # proof of parentage, without reading other processes' command lines.
        # WNOWAIT keeps exited children reserved until the next reap pass.
        return [int(entry) for entry in os.listdir('/proc') if entry.isdecimal() and is_child(int(entry))]


def identity(pid):
    try:
        return Path('/proc', str(pid), 'stat').read_text().rsplit(') ', 1)[1].split()[19]
    except (OSError, IndexError):
        return None


def retire():
    graceful = time.monotonic() + 2
    deadline = graceful + 3
    sent = set()
    while True:
        while True:
            try:
                if os.waitpid(-1, os.WNOHANG)[0] == 0:
                    break
            except ChildProcessError:
                # Only ECHILD proves that no detached descendants remain.
                return
        owned = children()
        now = time.monotonic()
        if now > deadline:
            raise RuntimeError('Test descendants did not stop; preserving their temporary root.')
        for pid in owned:
            start = identity(pid)
            if start is None or not is_child(pid) or identity(pid) != start:
                continue
            token = (pid, start)
            if now >= graceful or token not in sent:
                try:
                    os.kill(pid, signal.SIGKILL if now >= graceful else signal.SIGTERM)
                except ProcessLookupError:
                    pass
                sent.add(token)
        time.sleep(0.01)


def main():
    # PR_SET_CHILD_SUBREAPER is unprivileged and applies only to this process.
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.prctl(36, 1, 0, 0, 0):
        raise RuntimeError('Cannot supervise detached test descendants.')
    interrupted = None
    process = None
    leader_start = None

    def stop(signum, _frame):
        nonlocal interrupted
        interrupted = interrupted or signum
        if (process is not None and leader_start is not None and process.poll() is None
                and is_child(process.pid) and identity(process.pid) == leader_start):
            try:
                os.kill(process.pid, signum)
            except ProcessLookupError:
                pass

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    process = subprocess.Popen(sys.argv[1:], start_new_session=True)
    leader_start = identity(process.pid)
    while process.poll() is None and interrupted is None:
        time.sleep(0.01)
    status = process.returncode
    if interrupted is not None:
        return 128 + interrupted
    return status if status >= 0 else 128 - status


if __name__ == '__main__':
    status = 125
    try:
        status = main()
    except Exception as error:
        print('Test process supervisor failed: ' + str(error), file=sys.stderr)
    finally:
        try:
            retire()
            # Only the supervisor owns this inherited private acknowledgement
            # pipe. Command descendants do not inherit it.
            os.write(3, b'clean\n')
        except Exception as error:
            print('Test descendant cleanup failed: ' + str(error), file=sys.stderr)
            status = 126
    sys.exit(status)
