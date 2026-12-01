"""Check actual execution before advertising the local worker to Cuttlely."""

import json
import socket
import sys

request = {
    "language": "python", "files": {}, "timeoutMs": 2000,
    "source": "import os, socket\nassert os.getuid() not in (0, 1000)\nassert not os.path.exists('/proc')\n"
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
