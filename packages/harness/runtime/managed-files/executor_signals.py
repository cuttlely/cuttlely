"""Retire reserved guests without granting them authority over a supervisor.

Only single-threaded trusted root controllers import this module. Guests drop
all their user identities and never receive this module, its pidfds or a root
identity. Numeric PIDs are never used to send a signal.
"""

import ctypes
import errno
import os
from pathlib import Path
import select
import signal
import time


def _protected():
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.prctl(4, 0, 0, 0, 0):  # PR_SET_DUMPABLE
        raise OSError(ctypes.get_errno(), "Cannot protect bundled execution retirement")


def _get_parent_signal():
    libc = ctypes.CDLL(None, use_errno=True)
    number = ctypes.c_int()
    if libc.prctl(2, ctypes.byref(number), 0, 0, 0):  # PR_GET_PDEATHSIG
        raise OSError(ctypes.get_errno(), "Cannot read the execution parent binding")
    if not 0 <= number.value < signal.NSIG:
        raise OSError(errno.EPROTO, "Invalid execution parent binding")
    return number.value


def _set_parent_signal(number):
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.prctl(1, number, 0, 0, 0):  # PR_SET_PDEATHSIG
        raise OSError(ctypes.get_errno(), "Cannot restore the execution parent binding")


def _parent_binding():
    parent = os.getppid()
    number = _get_parent_signal()
    if os.getppid() != parent:
        raise OSError(errno.ECHILD, "Execution parent changed during retirement")
    return parent, number


def _restore_parent(binding):
    parent, number = binding
    # seteuid clears PDEATHSIG. Re-arm before comparing the parent so a death
    # after this point is covered by the binding, rather than a check-then-arm
    # race. A death during the cleared window must fail the operation closed.
    _set_parent_signal(number)
    if _get_parent_signal() != number:
        raise OSError(errno.EPROTO, "Cannot verify the execution parent binding")
    if os.getppid() != parent:
        raise OSError(errno.ECHILD, "Execution parent changed during retirement")


def _trusted(uid):
    if type(uid) is not int or not 10000 <= uid <= 2147483646:
        raise ValueError("Invalid bundled execution identity")
    if os.getresuid() != (0, 0, 0) or _thread_count() != 1:
        raise PermissionError(errno.EPERM, "Bundled execution retirement requires one trusted root controller")
    if not hasattr(os, "pidfd_open") or not hasattr(signal, "pidfd_send_signal"):
        raise OSError(errno.ENOSYS, "Bundled execution retirement requires pidfds")
    _protected()


def _thread_count():
    return len(list(Path("/proc/self/task").iterdir()))


def _process_ids():
    return (int(entry.name) for entry in Path("/proc").iterdir() if entry.name.isdecimal())


def _status(pid):
    lines = (Path("/proc") / str(pid) / "status").read_text().splitlines()
    fields = {}
    for name in ("Uid", "State", "PPid"):
        values = [line.split(":", 1)[1].strip() for line in lines if line.startswith(name + ":")]
        if len(values) != 1:
            raise OSError(errno.EPROTO, "Cannot verify bundled execution process")
        fields[name] = values[0]
    identities = tuple(map(int, fields["Uid"].split()))
    if len(identities) != 4 or any(number < 0 for number in identities):
        raise OSError(errno.EPROTO, "Cannot verify bundled execution process")
    states = fields["State"].split()
    if not states or states[0] not in {"R", "S", "D", "Z", "T", "t", "X", "x", "K", "W", "P", "I"}:
        raise OSError(errno.EPROTO, "Cannot verify bundled execution process")
    return identities, states[0], int(fields["PPid"])


def _alive(descriptor):
    poll = select.poll()
    poll.register(descriptor, select.POLLIN)
    events = poll.poll(0)
    if any(flags & ~(select.POLLIN | select.POLLHUP) for _, flags in events):
        raise OSError(errno.EIO, "Cannot verify bundled execution pidfd")
    return not events


def _anchor(pid, uid, own_child=False, confined=False):
    """Open first, then validate; a reused numeric PID cannot redirect a send."""
    descriptor = None
    try:
        descriptor = os.pidfd_open(pid, 0)
        identities, state, parent = _status(pid)
        if own_child:
            allowed = ((uid, uid, uid, uid),) if confined else ((0, 0, 0, 0), (uid, uid, uid, uid))
            if parent != os.getpid() or identities not in allowed:
                raise PermissionError(errno.EPERM, "Cannot verify the owned bootstrap child")
        elif identities != (uid, uid, uid, uid):
            return None
        if state in ("Z", "X", "x") or not _alive(descriptor):
            return None
        result, descriptor = descriptor, None
        return result
    except (FileNotFoundError, ProcessLookupError):
        return None
    finally:
        if descriptor is not None:
            os.close(descriptor)


def _send(descriptors, uid):
    if not descriptors:
        return 0
    sent = 0
    binding = _parent_binding()
    try:
        # A sender's effective UID may match the target's real/saved UID.
        # Keeping real/saved root ONLY here prevents the guest signaling back.
        os.seteuid(uid)
        if os.getresuid() != (0, uid, 0):
            raise PermissionError(errno.EPERM, "Cannot verify the trusted signaling identity")
        _protected()
        for descriptor in descriptors:
            try:
                signal.pidfd_send_signal(descriptor, signal.SIGKILL, None, 0)
                sent += 1
            except ProcessLookupError:
                pass
    finally:
        os.seteuid(0)
        if os.getresuid() != (0, 0, 0):
            raise PermissionError(errno.EPERM, "Cannot restore the trusted execution controller")
        _protected()
        _restore_parent(binding)
    return sent


def retire_uid(uid):
    """Confirm no live guest remains; its owning subreaper reaps zombies."""
    _trusted(uid)
    deadline = time.monotonic() + 1.0
    while True:
        descriptors = []
        try:
            for pid in _process_ids():
                descriptor = _anchor(pid, uid)
                if descriptor is not None:
                    descriptors.append(descriptor)
            if not descriptors:
                return
            _send(descriptors, uid)
        finally:
            for descriptor in descriptors:
                os.close(descriptor)
        if time.monotonic() >= deadline:
            raise OSError(errno.ETIMEDOUT, "Bundled execution guests could not be retired")
        time.sleep(0.01)


def retire_child(pid, uid, *, confined=False):
    """Signal only the exact unreaped direct child used by fixed bootstrap."""
    _trusted(uid)
    descriptor = _anchor(pid, uid, own_child=True, confined=confined)
    if descriptor is None:
        return False
    try:
        return _send([descriptor], uid) == 1
    finally:
        os.close(descriptor)
