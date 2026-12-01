"""Drop a bundled job into its private root and a distinct unprivileged uid.

Only the root-owned broker calls this fixed function. Inputs are broker-owned
paths and reserved ids, never model-supplied paths or sandbox options.
"""

import ctypes
import errno
import os
import resource


class Argument(ctypes.Structure):
    _fields_ = [("arg", ctypes.c_uint), ("op", ctypes.c_uint), ("mask", ctypes.c_uint64), ("value", ctypes.c_uint64)]


def confine(root, uid, phase=None):
    note = phase or (lambda _name: None)
    note("seccomp_library")
    libc = ctypes.CDLL(None, use_errno=True)
    seccomp = ctypes.CDLL("libseccomp.so.2", use_errno=True)
    seccomp.seccomp_init.restype = ctypes.c_void_p
    seccomp.seccomp_rule_add.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_int, ctypes.c_uint]
    seccomp.seccomp_load.argtypes = [ctypes.c_void_p]
    seccomp.seccomp_release.argtypes = [ctypes.c_void_p]
    seccomp.seccomp_syscall_resolve_name.argtypes = [ctypes.c_char_p]

    def check(value):
        if value < 0:
            raise OSError(ctypes.get_errno(), "Bundled execution sandbox unavailable")
        return value

    def check_seccomp(value):
        if value < 0:
            raise OSError(-value, "Bundled execution sandbox unavailable")
        return value

    note("chroot")
    os.chroot(root)
    os.chdir("/work")
    note("setgroups")
    os.setgroups([])
    note("setgid")
    os.setresgid(uid, uid, uid)
    note("setuid")
    os.setresuid(uid, uid, uid)
    note("no_new_privileges")
    check(libc.prctl(38, 1, 0, 0, 0))  # PR_SET_NO_NEW_PRIVS
    note("dump_protection")
    check(libc.prctl(4, 0, 0, 0, 0))  # PR_SET_DUMPABLE
    # No execution from writable files, including libraries loaded by a child.
    note("landlock_abi")
    if check(libc.syscall(444, 0, 0, 1)) < 3:
        raise RuntimeError("Bundled execution requires Landlock ABI 3")
    all_fs = (1 << 15) - 1
    note("landlock_ruleset")
    ruleset = check(libc.syscall(444, ctypes.byref(ctypes.c_uint64(all_fs)), 8, 0))
    try:
        note("landlock_rules")
        for name, access in (("/", 4 | 8), ("/bin", 1 | 4 | 8), ("/usr/bin", 1 | 4 | 8),
                             ("/lib", 1 | 4 | 8), ("/lib64", 1 | 4 | 8),
                             ("/work", all_fs & ~1), ("/tmp", all_fs & ~1),
                             ("/dev/null", 2 | 4), ("/dev/urandom", 4)):
            if not os.path.exists(name):
                continue
            descriptor = os.open(name, os.O_PATH | os.O_CLOEXEC)
            try:
                rule = ctypes.create_string_buffer(12)
                ctypes.c_uint64.from_buffer(rule).value = access
                ctypes.c_int.from_buffer(rule, 8).value = descriptor
                check(libc.syscall(445, ruleset, 1, rule, 0))
            finally:
                os.close(descriptor)
        note("landlock_enforce")
        check(libc.syscall(446, ruleset, 0))
    finally:
        os.close(ruleset)
    note("seccomp_init")
    policy = seccomp.seccomp_init(0x7FFF0000)
    if not policy:
        raise MemoryError("Cannot create bundled execution policy")
    try:
        note("seccomp_rules")
        for name in ("socket", "socketpair", "connect", "bind", "listen", "accept", "accept4", "sendto", "sendmsg",
                     "ptrace", "process_vm_readv", "process_vm_writev", "pidfd_getfd", "pidfd_open", "pidfd_send_signal",
                     "bpf", "perf_event_open", "mount", "umount2", "pivot_root", "chroot", "unshare", "setns",
                     "fsopen", "fsconfig", "fsmount", "open_tree", "move_mount", "mount_setattr", "io_uring_setup",
                     "keyctl", "add_key", "request_key", "userfaultfd", "reboot", "kexec_load", "init_module",
                     "finit_module", "delete_module", "swapon", "swapoff", "mknod", "mknodat", "setuid", "setgid",
                     "setreuid", "setregid", "setresuid", "setresgid", "setgroups", "setfsuid", "setfsgid"):
            number = seccomp.seccomp_syscall_resolve_name(name.encode())
            if number >= 0:
                check_seccomp(seccomp.seccomp_rule_add(policy, 0x50000 | errno.EPERM, number, 0))
        # clone3 hides flags behind a pointer. ENOSYS makes libc use clone,
        # where namespace creation can be filtered without denying pipelines.
        number = seccomp.seccomp_syscall_resolve_name(b"clone3")
        if number >= 0:
            check_seccomp(seccomp.seccomp_rule_add(policy, 0x50000 | errno.ENOSYS, number, 0))
        number = seccomp.seccomp_syscall_resolve_name(b"clone")
        for flag in (0x80, 0x20000, 0x2000000, 0x4000000, 0x8000000, 0x10000000, 0x20000000, 0x40000000):
            check_seccomp(seccomp.seccomp_rule_add(policy, 0x50000 | errno.EPERM, number, 1, Argument(0, 7, flag, flag)))
        note("seccomp_load")
        check_seccomp(seccomp.seccomp_load(policy))
    finally:
        seccomp.seccomp_release(policy)
    note("resource_limits")
    for limit, maximum in ((resource.RLIMIT_CPU, 20), (resource.RLIMIT_AS, 256 * 1024**2),
                           (resource.RLIMIT_FSIZE, 262144), (resource.RLIMIT_NOFILE, 64),
                           (resource.RLIMIT_NPROC, 16), (resource.RLIMIT_CORE, 0)):
        resource.setrlimit(limit, (maximum, maximum))
