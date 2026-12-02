"""Local deployment-owned broker for bounded, network-free Python and shell.

The serving process talks over a uid-restricted Unix socket. Model code never
executes in this process or its trusted supervisor. Every job has a private
chroot, a reserved uid, scrubbed environment and finite lifetime. No Docker
daemon, host mounts, application source or operator credentials enter a job.
"""

import ctypes
import errno
import fcntl
import importlib.util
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
STARTUP_TIMEOUT = 3.0
STARTUP_CHILD_TIMEOUT = 2.0
ASSET_SETUP_TIMEOUT = 30.0
ASSET_PHASES = frozenset(("asset_guard", "clone_validate", "clone_assets", "clone_devices", "clone_workdirs", "clone_ownership", "assets_ready"))
STARTUP_PHASES = frozenset((
    "startup_child", "startup_root", "clone_validate", "clone_assets", "clone_devices", "clone_workdirs", "clone_ownership",
    "confinement_import", "seccomp_library", "chroot", "setgroups", "setgid", "setuid",
    "no_new_privileges", "dump_protection", "landlock_abi", "landlock_ruleset", "landlock_rules",
    "landlock_enforce", "seccomp_init", "seccomp_rules", "seccomp_load", "resource_limits", "ready",
    "startup_protocol", "startup_cleanup", "startup_interrupted", "startup_retirement"
))

_signal_spec = importlib.util.spec_from_file_location("executor_signals", Path(__file__).with_name("executor_signals.py"))
_signals = importlib.util.module_from_spec(_signal_spec)
_signal_spec.loader.exec_module(_signals)


class SetupFailure(RuntimeError):
    def __init__(self, number):
        super().__init__("Bundled executor setup failed")
        self.errno = number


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
        _signals.retire_uid(uid)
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


def checked_device_directory(directory):
    metadata = directory.lstat()
    if not stat.S_ISDIR(metadata.st_mode) or metadata.st_uid != 0 or metadata.st_gid != 0 or metadata.st_mode & 0o022:
        raise RuntimeError("Bundled executor devices require a root-owned directory")


def source_device_layout(source):
    # Validate the entire source layout before either kind of private root is
    # created. Startup and real execution use exactly the same device rules.
    source_devices = source / "dev"
    checked_device_directory(source_devices)
    existing = list(source_devices.iterdir())
    # Device-bearing images can reuse validated real inodes without requiring
    # runtime CAP_MKNOD. Never chmod/chown a linked device: that would change
    # the image source too. Empty older templates retain the creation path.
    if existing and {entry.name for entry in existing} != set(DEVICES):
        raise RuntimeError("Unexpected bundled executor device entries")
    for entry in existing:
        metadata = entry.lstat()
        major, minor, mode = DEVICES[entry.name]
        if (not stat.S_ISCHR(metadata.st_mode) or metadata.st_rdev != os.makedev(major, minor)
                or metadata.st_uid != 0 or metadata.st_gid != 0 or stat.S_IMODE(metadata.st_mode) != mode):
            raise RuntimeError("Invalid bundled executor device")
    return source_devices, bool(existing)


def link_immutable(source_file, destination_file, *, follow_symlinks=True):
    try:
        os.link(source_file, destination_file, follow_symlinks=follow_symlinks)
    except OSError as error:
        # copytree otherwise converts the numeric errno into path-bearing text.
        raise SetupFailure(error.errno) from None


def provision_devices(source_devices, devices, existing):
    checked_device_directory(devices)
    devices.chmod(0o700)
    try:
        for name, (major, minor, mode) in DEVICES.items():
            device = devices / name
            if existing:
                link_immutable(source_devices / name, device, follow_symlinks=False)
                original = (source_devices / name).lstat()
                linked = device.lstat()
                if (not stat.S_ISCHR(linked.st_mode) or linked.st_rdev != os.makedev(major, minor)
                        or linked.st_uid != 0 or linked.st_gid != 0 or stat.S_IMODE(linked.st_mode) != mode
                        or (linked.st_dev, linked.st_ino) != (original.st_dev, original.st_ino)):
                    raise RuntimeError("Invalid linked bundled executor device")
            else:
                os.mknod(device, stat.S_IFCHR | mode, os.makedev(major, minor))
                os.chown(device, 0, 0)
                device.chmod(mode)
    finally:
        devices.chmod(0o555)


def clone_tree(source, destination, phase=None):
    # Immutable public files are hardlinked; all mutable directories are private.
    # The uid cannot write/chmod/chown the root-owned links or their directories.
    note = phase or (lambda _name: None)
    note("clone_validate")
    source_devices, existing = source_device_layout(source)
    note("clone_assets")
    shutil.copytree(source, destination, copy_function=link_immutable, symlinks=True,
                    ignore=lambda directory, names: names if Path(directory) == source_devices else [])
    note("clone_devices")
    provision_devices(source_devices, destination / "dev", existing)
    note("clone_workdirs")
    for name in ("work", "tmp"):
        (destination / name).chmod(0o700)


def startup_tree(source, destination, phase=None):
    # This fixed child never executes a guest program. Empty directories still
    # install every filesystem rule; the following real Python probe exercises
    # the full immutable template through the unchanged real-job clone path.
    note = phase or (lambda _name: None)
    note("clone_validate")
    source_devices, existing = source_device_layout(source)
    note("startup_root")
    destination.mkdir(mode=0o700)
    readonly = ("bin", "usr", "usr/bin", "lib", "lib64")
    for name in readonly:
        (destination / name).mkdir(mode=0o700)
    note("clone_devices")
    (destination / "dev").mkdir(mode=0o700)
    provision_devices(source_devices, destination / "dev", existing)
    note("clone_workdirs")
    for name in ("work", "tmp"):
        (destination / name).mkdir(mode=0o700)
    for name in readonly:
        (destination / name).chmod(0o555)
    destination.chmod(0o555)


def prepare_job_root(base, root, uid, phase=None):
    note = phase or (lambda _name: None)
    clone_tree(base, root, phase=note)
    note("clone_ownership")
    for name in ("work", "tmp"):
        os.chown(root / name, uid, uid)


def prepare_startup_assets(base, root, uid):
    # One fixed engineering ceiling for trusted filesystem preparation, not a
    # guest execution allowance or a measured hosting-latency guarantee. The
    # clock starts before the full clone and never resets on phase progress.
    started = time.monotonic()
    deadline = started + ASSET_SETUP_TIMEOUT
    current = "asset_guard"
    previous_handler = signal.getsignal(signal.SIGALRM)
    previous_timer = signal.getitimer(signal.ITIMER_REAL)
    previous_mask = signal.pthread_sigmask(signal.SIG_BLOCK, set())
    handler_owned = False
    restoring = False
    guard_expired = False

    def elapsed():
        return min(2147483647, max(0, int((time.monotonic() - started) * 1000)))

    def diagnostic(number=0):
        number = number if type(number) is int and 0 <= number <= 4095 else 0
        print("Bundled executor asset preparation " + json.dumps({"phase": current, "errno": number, "elapsedMs": elapsed()}, sort_keys=True),
              file=sys.stderr, flush=True)

    def note(name):
        nonlocal current
        if name not in ASSET_PHASES:
            raise ValueError
        if time.monotonic() >= deadline:
            raise SetupFailure(errno.ETIMEDOUT)
        current = name
        diagnostic()

    def expired(_number, _frame):
        nonlocal guard_expired
        guard_expired = True
        # A delivered expiration at the disarm boundary must not interrupt
        # restoration. It still prevents ACK/supervisor creation afterward.
        if not restoring:
            raise SetupFailure(errno.ETIMEDOUT)

    try:
        try:
            # Controllers are fresh forked children. Never replace another
            # active timer if that invariant changes.
            if previous_timer != (0.0, 0.0) or signal.SIGALRM in signal.sigpending():
                raise SetupFailure(errno.EBUSY)
            signal.signal(signal.SIGALRM, expired)
            handler_owned = True
            # Capture the prior mask separately above: unblocking a pending
            # signal can invoke its handler before this call returns.
            signal.pthread_sigmask(signal.SIG_UNBLOCK, {signal.SIGALRM})
            signal.setitimer(signal.ITIMER_REAL, ASSET_SETUP_TIMEOUT)
            prepare_job_root(base, root, uid, phase=note)
        finally:
            if handler_owned:
                try:
                    restoring = True
                    signal.setitimer(signal.ITIMER_REAL, 0)
                    # Reconcile any delivered owned expiration while the
                    # non-throwing restoration handler is still installed.
                    signal.pthread_sigmask(signal.SIG_UNBLOCK, {signal.SIGALRM})
                    signal.signal(signal.SIGALRM, previous_handler)
                    signal.pthread_sigmask(signal.SIG_SETMASK, previous_mask)
                    signal.setitimer(signal.ITIMER_REAL, *previous_timer)
                except BaseException:
                    current = "asset_guard"
                    raise
        # This means only assets and ownership are ready. Confinement and real
        # execution still have to pass the unchanged supervisor and guest path.
        if guard_expired:
            raise SetupFailure(errno.ETIMEDOUT)
        note("assets_ready")
        elapsed_ms = elapsed()
        if time.monotonic() >= deadline:
            raise SetupFailure(errno.ETIMEDOUT)
        return elapsed_ms
    except BaseException as error:
        diagnostic(errno.EINTR if isinstance(error, InterruptedError) else getattr(error, "errno", 0))
        raise


def startup_confinement(root, uid, phase):
    # Load only the immutable adjacent supervisor, never anything in the clone.
    phase("confinement_import")
    spec = importlib.util.spec_from_file_location("executor_startup_confinement", Path(PROGRAM).with_name("executor_confinement.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.confine(str(root), uid, phase=phase)


def startup_self_test(base, state, uid):
    """Fixed bootstrap only: no request, interpreter or guest source is executed."""
    root = state / "startup-check"
    read_fd = write_fd = None
    pid = None
    status = None
    failure = None
    last = {"phase": "startup_child", "errno": 0, "signal": 0}
    interrupted = 0
    previous = {}
    cleanup_owned = False
    retirement_sent = False
    forked_at = None

    def stop(number, _frame):
        nonlocal interrupted
        interrupted = number

    try:
        if root.exists() or processes(uid):
            raise SetupFailure(errno.EBUSY)
        cleanup_owned = True
        read_fd, write_fd = os.pipe2(os.O_CLOEXEC | os.O_NONBLOCK)
        for number in (signal.SIGTERM, signal.SIGINT):
            previous[number] = signal.signal(number, stop)
        forked_at = time.monotonic()
        pid = os.fork()
        if pid == 0:
            os.close(read_fd)
            current = "startup_child"

            def note(name, number=0):
                nonlocal current
                if name not in STARTUP_PHASES:
                    raise ValueError
                current = name
                number = number if type(number) is int and 0 <= number <= 4095 else 0
                os.write(write_fd, (json.dumps({"phase": name, "errno": number, "signal": 0}) + "\n").encode())

            try:
                os.setsid()
                # Only this fixed trusted bootstrap runs here. Its own timer
                # retires it even when the host denies cross-uid signals after
                # confine() drops every guest identity. No request or model
                # code can replace this handler or disarm the timer.
                signal.signal(signal.SIGALRM, signal.SIG_DFL)
                signal.pthread_sigmask(signal.SIG_UNBLOCK, {signal.SIGALRM})
                signal.setitimer(signal.ITIMER_REAL, STARTUP_CHILD_TIMEOUT)
                note("startup_child")
                startup_tree(base, root, phase=note)
                note("clone_ownership")
                for name in ("work", "tmp"):
                    os.chown(root / name, uid, uid)
                startup_confinement(root, uid, note)
                note("ready")
                # The trusted parent must prove it can retire this fully
                # dropped identity before the broker accepts any request.
                while True:
                    signal.pause()
            except BaseException as error:
                number = getattr(error, "errno", None)
                if isinstance(error, MemoryError):
                    number = errno.ENOMEM
                elif isinstance(error, RuntimeError) and current == "landlock_abi" and number is None:
                    number = errno.EOPNOTSUPP
                try:
                    note(current, number)
                except BaseException:
                    pass
                os._exit(125)
            os._exit(0)
        os.close(write_fd)
        write_fd = None
        pending = bytearray()
        total = 0
        eof = False
        deadline = time.monotonic() + STARTUP_TIMEOUT
        with selectors.DefaultSelector() as poll:
            poll.register(read_fd, selectors.EVENT_READ)
            while status is None or not eof:
                if interrupted:
                    failure = {"phase": "startup_interrupted", "errno": errno.EINTR, "signal": interrupted}
                    break
                if time.monotonic() >= deadline:
                    failure = {**last, "errno": errno.ETIMEDOUT}
                    break
                if status is None:
                    finished, value = os.waitpid(pid, os.WNOHANG)
                    if finished:
                        status = value
                for _key, _events in poll.select(0.02):
                    packet = os.read(read_fd, min(256, 4097 - total))
                    if not packet:
                        eof = True
                        poll.unregister(read_fd)
                        continue
                    total += len(packet)
                    if total > 4096:
                        raise ValueError
                    pending.extend(packet)
                    while b"\n" in pending:
                        line, _, rest = pending.partition(b"\n")
                        if len(line) > 128:
                            raise ValueError
                        value = json.loads(line)
                        if (not isinstance(value, dict) or set(value) != {"phase", "errno", "signal"}
                                or value["phase"] not in STARTUP_PHASES
                                or type(value["errno"]) is not int or not 0 <= value["errno"] <= 4095
                                or type(value["signal"]) is not int or not 0 <= value["signal"] <= 64):
                            raise ValueError
                        last = value
                        pending = bytearray(rest)
                        if value["phase"] == "ready":
                            if value["errno"] or value["signal"] or retirement_sent:
                                raise ValueError
                            last = {"phase": "startup_retirement", "errno": 0, "signal": 0}
                            if not _signals.retire_child(pid, uid, confined=True):
                                raise SetupFailure(errno.ESRCH)
                            retirement_sent = True
                    if len(pending) > 128:
                        raise ValueError
        if failure is None:
            if retirement_sent and status is not None and os.WIFSIGNALED(status) and os.WTERMSIG(status) == signal.SIGKILL:
                pass
            elif status is not None and os.WIFSIGNALED(status):
                number = os.WTERMSIG(status)
                failure = {**last, "signal": number}
                if number == signal.SIGALRM:
                    failure["errno"] = errno.ETIMEDOUT
            elif status != 0 or not retirement_sent or pending:
                failure = last
    except (OSError, RuntimeError) as error:
        number = getattr(error, "errno", 0)
        failure = {**last, "errno": number if type(number) is int and 0 <= number <= 4095 else 0}
    except (ValueError, TypeError, KeyError):
        failure = {"phase": "startup_protocol", "errno": errno.EPROTO, "signal": 0}
    finally:
        if pid and status is None:
            try:
                finished, value = os.waitpid(pid, os.WNOHANG)
                if finished:
                    status = value
                else:
                    try:
                        sent = _signals.retire_child(pid, uid)
                        if sent and failure is not None and not failure["signal"]:
                            failure = {**failure, "signal": signal.SIGKILL}
                    except OSError:
                        pass
                    # If the host refuses signaling, the fixed child's own
                    # timer still expires before the normal startup deadline.
                    deadline = max(time.monotonic() + 0.5, forked_at + STARTUP_CHILD_TIMEOUT + 0.5)
                    while time.monotonic() < deadline:
                        finished, value = os.waitpid(pid, os.WNOHANG)
                        if finished:
                            status = value
                            break
                        time.sleep(0.01)
            except (OSError, ChildProcessError):
                pass
        for descriptor in (read_fd, write_fd):
            if descriptor is not None:
                os.close(descriptor)
        try:
            if pid and status is None:
                raise SetupFailure(errno.EBUSY)
            if cleanup_owned and root.exists():
                if not shutil.rmtree.avoids_symlink_attacks:
                    raise SetupFailure(errno.EOPNOTSUPP)
                shutil.rmtree(root)
        except (OSError, RuntimeError) as error:
            number = getattr(error, "errno", 0)
            failure = {"phase": "startup_cleanup", "errno": number if type(number) is int and 0 <= number <= 4095 else 0, "signal": 0}
        for number, handler in previous.items():
            signal.signal(number, handler)
    if failure is not None:
        print("Bundled executor startup failure " + json.dumps(failure, sort_keys=True), file=sys.stderr, flush=True)
        return False
    return True


def handle(client, base, state, slot, uid, *, allow_startup_probe=False):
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
        if not isinstance(request, dict) or set(request) != {"mode"} or request["mode"] not in ("run", "python", "startup_probe"):
            return
        startup_probe = request["mode"] == "startup_probe"
        if startup_probe and allow_startup_probe is not True:
            return
        worker_mode = "run" if startup_probe else request["mode"]
        if startup_probe:
            elapsed_ms = prepare_startup_assets(base, root, uid)
            client.sendall((json.dumps({"type": "assets_ready", "elapsedMs": elapsed_ms}, separators=(",", ":")) + "\n").encode())
        else:
            prepare_job_root(base, root, uid)
        environment = {"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
        child = subprocess.Popen([sys.executable, "-I", "-B", PROGRAM, worker_mode, str(root), str(uid)],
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
                if now - started > (190 if worker_mode == "python" else 40) or now - last_input > 50:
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
    if not startup_self_test(base, state, uid_base):
        try:
            state.rmdir()
        except OSError:
            pass
        raise SystemExit(125)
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
                _, peer_uid, _ = struct.unpack("3i", client.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
                slots = set(range(MAX_JOBS)) - set(children.values())
                if peer_uid not in (0, application_uid) or not slots:
                    if peer_uid in (0, application_uid):
                        try:
                            client.sendall(b'{"error":"native_worker_busy"}\n')
                        except OSError:
                            pass
                    client.close()
                    continue
                slot = min(slots)
                # Captured from the kernel before fork, never from a header or
                # caller-supplied boolean. The serving uid gets ordinary modes.
                allow_startup_probe = peer_uid == 0
                pid = os.fork()
                if pid == 0:
                    server.close()
                    try:
                        handle(client, base, state, slot, uid_base + slot, allow_startup_probe=allow_startup_probe)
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
