"""Check actual execution before advertising the local worker to Cuttlely."""

import errno
import json
import socket
import sys
import time

# Independent finite startup preparation allowance, including five seconds
# beyond the broker's 30-second ceiling for failure/cleanup/transport. These are
# fixed engineering budgets, not measured cold-host latency or caller knobs.
ASSET_ACK_TIMEOUT = 35.0
POST_ASSET_TIMEOUT = 10.0
CONNECT_WAIT = 5.0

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


def unique_object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError
    return result


def frame(client, deadline, maximum):
    packet = bytearray()
    while b"\n" not in packet:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError
        client.settimeout(remaining)
        block = client.recv(min(4096, maximum + 1 - len(packet)))
        if not block:
            raise ValueError
        packet.extend(block)
        if len(packet) > maximum:
            raise ValueError
        if time.monotonic() >= deadline:
            raise TimeoutError
    line, _, trailing = packet.partition(b"\n")
    if trailing:
        raise ValueError
    return json.loads(line, object_pairs_hook=unique_object)


def connect(endpoint):
    # The broker binds, then listens. A connect between the two, or before the
    # bind, is refused or finds no file; nothing reached the broker, so retry.
    deadline = time.monotonic() + CONNECT_WAIT
    while True:
        client = socket.socket(socket.AF_UNIX)
        try:
            client.settimeout(POST_ASSET_TIMEOUT)
            client.connect(endpoint)
            return client
        except (ConnectionRefusedError, FileNotFoundError):
            client.close()
            if time.monotonic() >= deadline:
                raise
            time.sleep(0.05)
        except BaseException:
            client.close()
            raise


def main():
    phase = "probe_transport"
    try:
        with connect(sys.argv[1]) as client:
            client.sendall((json.dumps({"mode": "startup_probe"}) + "\n").encode())
            phase = "probe_assets"
            ready = frame(client, time.monotonic() + ASSET_ACK_TIMEOUT, 256)
            if (not isinstance(ready, dict) or set(ready) != {"type", "elapsedMs"}
                    or ready["type"] != "assets_ready" or type(ready["elapsedMs"]) is not int
                    or not 0 <= ready["elapsedMs"] <= 30000):
                raise ValueError
            # No source is sent until full template/device/ownership setup is
            # acknowledged. This receipt makes no confinement/execution claim.
            phase = "probe_transport"
            client.settimeout(POST_ASSET_TIMEOUT)
            client.sendall((json.dumps(request) + "\n").encode())
            reply = frame(client, time.monotonic() + POST_ASSET_TIMEOUT, 65536)
    except OSError as error:
        return fail(phase, errno.ETIMEDOUT if isinstance(error, TimeoutError) else error.errno)
    except (ValueError, TypeError):
        return fail("probe_protocol")
    if not isinstance(reply, dict) or reply.get("exitCode") != 0 or reply.get("stdout") != "executor-ready\n":
        return fail("probe_execution")
    return 0


if __name__ == "__main__":
    sys.exit(main())
