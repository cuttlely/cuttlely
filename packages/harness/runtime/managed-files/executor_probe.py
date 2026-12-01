"""Check actual execution before advertising the local worker to Cuttlely."""

import errno
import json
import socket
import sys

request = {
    "language": "python", "files": {}, "timeoutMs": 2000,
    "source": "import os, socket, stat\nassert os.getuid() not in (0, 1000)\nassert not os.path.exists('/proc')\n"
              "for name, minor, mode in [('null', 3, 0o666), ('urandom', 9, 0o444)]:\n"
              "    device = os.lstat('/dev/' + name)\n"
              "    assert stat.S_ISCHR(device.st_mode) and device.st_rdev == os.makedev(1, minor)\n"
              "    assert device.st_uid == 0 and device.st_gid == 0 and stat.S_IMODE(device.st_mode) == mode\n"
              "with open('/dev/null', 'wb') as sink: assert sink.write(b'probe') == 5\n"
              "with open('/dev/null', 'rb') as empty: assert empty.read(1) == b''\n"
              "with open('/dev/urandom', 'rb') as entropy:\n"
              "    first, second = entropy.read(32), entropy.read(32)\n"
              "    assert len(first) == len(second) == 32 and first != second\n"
              "try: socket.socket()\nexcept PermissionError: pass\nelse: raise AssertionError('network')\nprint('executor-ready')"
}
def fail(phase, number=0):
    number = number if type(number) is int and 0 <= number <= 4095 else 0
    print("Bundled executor startup failure " + json.dumps({"phase": phase, "errno": number, "signal": 0}, sort_keys=True), file=sys.stderr)
    return 125


def main():
    try:
        with socket.socket(socket.AF_UNIX) as client:
            client.settimeout(10)
            client.connect(sys.argv[1])
            client.sendall((json.dumps({"mode": "run"}) + "\n" + json.dumps(request) + "\n").encode())
            packet = bytearray()
            while not packet.endswith(b"\n"):
                block = client.recv(min(4096, 65537 - len(packet)))
                if not block:
                    break
                packet.extend(block)
                if len(packet) > 65536:
                    raise ValueError
            reply = json.loads(packet)
    except OSError as error:
        return fail("probe_transport", errno.ETIMEDOUT if isinstance(error, TimeoutError) else error.errno)
    except (ValueError, TypeError):
        return fail("probe_protocol")
    if not isinstance(reply, dict) or reply.get("exitCode") != 0 or reply.get("stdout") != "executor-ready\n":
        return fail("probe_execution")
    return 0


if __name__ == "__main__":
    sys.exit(main())
