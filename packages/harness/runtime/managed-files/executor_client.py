"""Unprivileged byte transport to the local bundled executor; no host commands."""

import json
import ctypes
import os
import selectors
import socket
import signal
import sys

if len(sys.argv) != 3 or sys.argv[2] not in ("run", "python"):
    sys.exit(125)
parent = os.getppid()
if ctypes.CDLL(None).prctl(1, signal.SIGTERM, 0, 0, 0) or os.getppid() != parent:
    sys.exit(125)
with socket.socket(socket.AF_UNIX) as client:
    client.connect(sys.argv[1])
    client.sendall((json.dumps({"mode": sys.argv[2]}) + "\n").encode())
    with selectors.DefaultSelector() as poll:
        poll.register(sys.stdin.fileno(), selectors.EVENT_READ)
        poll.register(client, selectors.EVENT_READ)
        while True:
            for key, _ in poll.select():
                if key.fileobj == client:
                    packet = client.recv(65536)
                    if not packet:
                        sys.exit(0)
                    sys.stdout.buffer.write(packet)
                    sys.stdout.buffer.flush()
                else:
                    packet = os.read(sys.stdin.fileno(), 65536)
                    if not packet:
                        if sys.argv[2] == "python":
                            sys.exit(0)
                        poll.unregister(sys.stdin.fileno())
                    else:
                        client.sendall(packet)
