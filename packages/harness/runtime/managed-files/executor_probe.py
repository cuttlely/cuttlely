"""Check actual execution before advertising the local worker to Cuttlely."""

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
with socket.socket(socket.AF_UNIX) as client:
    client.settimeout(10)
    client.connect(sys.argv[1])
    client.sendall((json.dumps({"mode": "run"}) + "\n" + json.dumps(request) + "\n").encode())
    packet = bytearray()
    while not packet.endswith(b"\n") and len(packet) <= 65536:
        block = client.recv(65536)
        if not block:
            break
        packet.extend(block)
    reply = json.loads(packet)
    if reply.get("exitCode") != 0 or reply.get("stdout") != "executor-ready\n":
        sys.exit(125)
