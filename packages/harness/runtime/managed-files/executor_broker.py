"""Local deployment-owned broker for bounded, network-free Python and shell.

The serving process talks over a uid-restricted Unix socket. Model code never
executes in this process or its trusted supervisor. Every job has a private
chroot, a reserved uid, scrubbed environment and finite lifetime. No Docker
daemon, host mounts, application source or operator credentials enter a job.
"""

import ctypes
import fcntl
import json
import os
from pathlib import Path
import selectors
import secrets
import shutil
import signal
import socket
import stat
import struct
import subprocess
import sys
import time

MAX_JOBS = 4
MAX_FRAME = 7 * 1024 * 1024
MAX_STORAGE = 16 * 1024 * 1024
MAX_MEMORY = 384 * 1024 * 1024
PROGRAM = str(Path(__file__).resolve().with_name("executor_job.py"))
DEVICES = {"null": (1, 3, 0o666), "urandom": (1, 9, 0o444)}


def processes(uid):
    result = []
    for entry in Path("/proc").iterdir():
        if not entry.name.isdecimal():
            continue
        try:
            lines = (entry / "status").read_text().splitlines()
            fields = dict(line.split(":", 1) for line in lines if ":" in line)
            if int(fields["Uid"].split()[0]) == uid:
                result.append((int(entry.name), int(fields.get("VmRSS", "0").split()[0]) * 1024))
        except (OSError, KeyError, ValueError):
            continue
    return result


def stop_jobs(uid):
    # A shell child can setsid. Process groups alone cannot clean that up.
    for _ in range(100):
        remaining = processes(uid)
        if not remaining:
            return
        for pid, _ in remaining:
            try:
                os.kill(pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        while True:
            try:
                if os.waitpid(-1, os.WNOHANG)[0] == 0:
                    break
            except ChildProcessError:
                break
        time.sleep(0.01)
    raise RuntimeError("Bundled execution could not retire its job uid")


def storage_bytes(directory):
    total = 0
    entries = 0
    for parent, dirs, files in os.walk(directory, followlinks=False):
        entries += len(dirs) + len(files)
        if entries > 2048:
            return MAX_STORAGE + 1
        for name in files:
            try:
                total += os.lstat(os.path.join(parent, name)).st_size
            except FileNotFoundError:
                pass
        if total > MAX_STORAGE:
            break
    return total


def clone_tree(source, destination):
    # Immutable public files are hardlinked; all mutable directories are private.
    # The uid cannot write/chmod/chown the root-owned links or their directories.
    source_devices = source / "dev"

    def checked_directory(directory):
        metadata = directory.lstat()
        if not stat.S_ISDIR(metadata.st_mode) or metadata.st_uid != 0 or metadata.st_gid != 0 or metadata.st_mode & 0o022:
            raise RuntimeError("Bundled executor devices require a root-owned directory")

    checked_directory(source_devices)
    existing = list(source_devices.iterdir())
    # Old, trusted images included these devices. Validate them, but never link
    # their inodes into a mutable clone or change anything in the image itself.
    if existing and {entry.name for entry in existing} != set(DEVICES):
        raise RuntimeError("Unexpected bundled executor device entries")
    for entry in existing:
        metadata = entry.lstat()
        major, minor, mode = DEVICES[entry.name]
        if (not stat.S_ISCHR(metadata.st_mode) or metadata.st_rdev != os.makedev(major, minor)
                or metadata.st_uid != 0 or metadata.st_gid != 0 or stat.S_IMODE(metadata.st_mode) != mode):
            raise RuntimeError("Invalid bundled executor device")
    shutil.copytree(source, destination, copy_function=os.link, symlinks=True,
                    ignore=lambda directory, names: names if Path(directory) == source_devices else [])
    devices = destination / "dev"
    checked_directory(devices)
    devices.chmod(0o700)
    try:
        for name, (major, minor, mode) in DEVICES.items():
            device = devices / name
            os.mknod(device, stat.S_IFCHR | mode, os.makedev(major, minor))
            os.chown(device, 0, 0)
            device.chmod(mode)
    finally:
        devices.chmod(0o555)
    for name in ("work", "tmp"):
        (destination / name).chmod(0o700)


def handle(client, base, state, slot, uid):
    root = state / ("job-" + str(slot))
    child = None
    retired = False
    try:
        os.setsid()
        # Reparent grandchildren here, so cleanup can reap even detached jobs.
        if ctypes.CDLL(None).prctl(36, 1, 0, 0, 0):  # PR_SET_CHILD_SUBREAPER
            raise OSError("Cannot supervise bundled execution")

        def stopped(_signum, _frame):
            raise InterruptedError

        signal.signal(signal.SIGTERM, stopped)
        signal.signal(signal.SIGINT, stopped)
        if processes(uid) or root.exists():
            raise RuntimeError("Bundled execution slot is not clean")
        client.settimeout(5)
        header = bytearray()
        while not header.endswith(b"\n") and len(header) < 128:
            packet = client.recv(1)
            if not packet:
                return
            header.extend(packet)
        request = json.loads(header)
        if not isinstance(request, dict) or set(request) != {"mode"} or request["mode"] not in ("run", "python"):
            return
        clone_tree(base, root)
        for name in ("work", "tmp"):
            os.chown(root / name, uid, uid)
        environment = {"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
        child = subprocess.Popen([sys.executable, "-I", "-B", PROGRAM, request["mode"], str(root), str(uid)],
                                 stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                 env=environment, start_new_session=True, close_fds=True)
        # The supervisor is trusted, but transport and all guest output are bounded.
        client.setblocking(False)
        os.set_blocking(child.stdin.fileno(), False)
        os.set_blocking(child.stdout.fileno(), False)
        incoming = bytearray()
        outgoing = bytearray()
        frame_in = frame_out = 0
        started = last_input = time.monotonic()
        with selectors.DefaultSelector() as poll:
            poll.register(client, selectors.EVENT_READ)
            poll.register(child.stdout, selectors.EVENT_READ)
            while True:
                now = time.monotonic()
                if now - started > (190 if request["mode"] == "python" else 40) or now - last_input > 50:
                    return
                tasks = processes(uid)
                if len(tasks) > 16 or sum(memory for _, memory in tasks) > MAX_MEMORY:
                    return
                if storage_bytes(root / "work") + storage_bytes(root / "tmp") > MAX_STORAGE:
                    return
                if incoming:
                    try:
                        sent = os.write(child.stdin.fileno(), incoming)
                        del incoming[:sent]
                    except BlockingIOError:
                        pass
                if outgoing:
                    try:
                        sent = client.send(outgoing)
                        del outgoing[:sent]
                    except BlockingIOError:
                        pass
                if child.poll() is not None and not outgoing:
                    # Drain the final frame before closing the connection.
                    packet = os.read(child.stdout.fileno(), 65536)
                    if not packet:
                        return
                    outgoing.extend(packet)
                for key, _ in poll.select(0.02):
                    if key.fileobj == client:
                        packet = client.recv(65536)
                        if not packet:
                            return
                        last_input = now
                        frame_in += len(packet)
                        if frame_in > MAX_FRAME or len(incoming) + len(packet) > MAX_FRAME:
                            return
                        if b"\n" in packet:
                            frame_in = len(packet.rsplit(b"\n", 1)[1])
                        incoming.extend(packet)
                    else:
                        packet = os.read(child.stdout.fileno(), 65536)
                        if not packet:
                            poll.unregister(child.stdout)
                            if not outgoing:
                                return
                            continue
                        frame_out += len(packet)
                        if frame_out > MAX_FRAME or len(outgoing) + len(packet) > MAX_FRAME:
                            return
                        if b"\n" in packet:
                            frame_out = len(packet.rsplit(b"\n", 1)[1])
                        outgoing.extend(packet)
    except (OSError, ValueError, RuntimeError, InterruptedError):
        pass
    finally:
        if child is not None:
            child.kill()
            child.wait()
        try:
            stop_jobs(uid)
            retired = True
        finally:
            client.close()
            if retired and root.exists():
                # fd-based rmtree does not follow guest-created symlinks.
                if not shutil.rmtree.avoids_symlink_attacks:
                    os._exit(125)
                shutil.rmtree(root)
        os._exit(0 if retired else 125)


def serve(base, state, application_uid, parent_pid):
    if os.getuid() != 0 or base.stat().st_uid != 0 or base.stat().st_mode & 0o022:
        raise RuntimeError("Bundled execution requires an immutable root-owned image")
    if ctypes.CDLL(None).prctl(1, signal.SIGTERM, 0, 0, 0):  # PR_SET_PDEATHSIG
        raise RuntimeError("Cannot bind executor to the serving process")
    if os.getppid() != parent_pid:
        return
    if ctypes.CDLL(None).prctl(36, 1, 0, 0, 0):
        raise RuntimeError("Cannot reap bundled execution descendants")
    # Choose fresh mapped ids per deployment, avoiding shared real-uid process
    # limits between ordinary containers on the same host. Remapped Docker
    # installations use only ids available in their own user/group mappings.
    ranges = []
    uid_maps = [tuple(map(int, line.split())) for line in Path("/proc/self/uid_map").read_text().splitlines()]
    gid_maps = [tuple(map(int, line.split())) for line in Path("/proc/self/gid_map").read_text().splitlines()]
    for first, _, count in uid_maps:
        for group_first, _, group_count in gid_maps:
            lower = max(10000, first, group_first)
            upper = min(2147483646, first + count, group_first + group_count) - MAX_JOBS
            if upper >= lower:
                ranges.append((lower, upper))
    if not ranges:
        raise RuntimeError("Bundled execution requires four mapped unprivileged ids")
    lower, upper = ranges[0]
    uid_base = lower + secrets.randbelow(upper - lower + 1)
    parent = state.parent.stat()
    if parent.st_uid != 0 or parent.st_mode & 0o022:
        raise RuntimeError("Bundled execution requires a root-owned transport directory")
    lock = os.open(state.with_suffix(".lock"), os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    # A container restart can leave private scratch after SIGKILL. The lock is
    # inherited by every controller, so no old controller can still be active.
    if state.exists():
        if state.stat().st_uid != 0 or not shutil.rmtree.avoids_symlink_attacks:
            raise RuntimeError("Cannot retire stale bundled execution state")
        shutil.rmtree(state)
    state.mkdir(mode=0o700, parents=True, exist_ok=False)
    endpoint = state.with_suffix(".sock")
    if endpoint.exists():
        if not stat.S_ISSOCK(endpoint.lstat().st_mode):
            raise RuntimeError("Bundled execution socket path is occupied")
        endpoint.unlink()
    children = {}
    stopping = False

    def stop(_signum, _frame):
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    with socket.socket(socket.AF_UNIX) as server:
        server.bind(str(endpoint))
        os.chown(endpoint, application_uid, application_uid)
        os.chmod(endpoint, 0o600)
        server.listen(MAX_JOBS)
        server.settimeout(0.2)
        try:
            while not stopping:
                for pid, slot in list(children.items()):
                    if os.waitpid(pid, os.WNOHANG)[0]:
                        children.pop(pid)
                        # Never reuse a failed cleanup's uid or filesystem.
                        if (state / ("job-" + str(slot))).exists() or processes(uid_base + slot):
                            stopping = True
                if stopping:
                    break
                try:
                    client, _ = server.accept()
                except socket.timeout:
                    continue
                _, uid, _ = struct.unpack("3i", client.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
                slots = set(range(MAX_JOBS)) - set(children.values())
                if uid not in (0, application_uid) or not slots:
                    if uid in (0, application_uid):
                        try:
                            client.sendall(b'{"error":"native_worker_busy"}\n')
                        except OSError:
                            pass
                    client.close()
                    continue
                slot = min(slots)
                pid = os.fork()
                if pid == 0:
                    server.close()
                    try:
                        handle(client, base, state, slot, uid_base + slot)
                    finally:
                        os._exit(125)
                children[pid] = slot
                client.close()
        finally:
            for pid in children:
                try:
                    os.kill(pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
            for pid in children:
                os.waitpid(pid, 0)
            for slot in range(MAX_JOBS):
                stop_jobs(uid_base + slot)
            endpoint.unlink(missing_ok=True)
            if not any(state.iterdir()):
                state.rmdir()


if __name__ == "__main__":
    if len(sys.argv) != 5:
        sys.exit(125)
    # An empty environment prevents secrets surviving in the root broker itself.
    os.environ.clear()
    serve(Path(sys.argv[1]).resolve(strict=True), Path(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]))
