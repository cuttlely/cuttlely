"""Exercise the real bundled broker, including its unprivileged client.

Run as root inside the release image (or a task-owned local Linux fixture).
No daemon, host settings or installed application files are changed.
"""

import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time


def main():
    if os.getuid() != 0:
        raise RuntimeError("Run this physical sandbox check as root in the release image")
    checkout = Path(__file__).resolve().parent.parent
    rootfs = Path(sys.argv[1] if len(sys.argv) > 1 else "/opt/cuttlely-executor")
    node = shutil.which("node")
    uid = 1000
    with tempfile.TemporaryDirectory(prefix="cuttlely-executor-check-") as temporary:
        directory = Path(temporary)
        directory.chmod(0o755)
        state = directory / "broker"
        environment = {"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8"}
        broker = subprocess.Popen([sys.executable, "-I", "-B",
                                   str(checkout / "packages/harness/runtime/managed-files/executor_broker.py"),
                                   str(rootfs), str(state), str(uid), str(os.getpid())], env=environment)
        try:
            endpoint = state.with_suffix(".sock")
            for _ in range(100):
                if endpoint.exists():
                    break
                if broker.poll() is not None:
                    raise RuntimeError("Bundled executor did not start")
                time.sleep(0.05)
            else:
                raise RuntimeError("Bundled executor did not listen")
            environment = {**os.environ, "CUTTLELY_NATIVE_EXECUTOR_SOCKET": str(endpoint),
                           "CUTTLELY_TEST_BUNDLED_EXECUTOR_REQUIRED": "1"}
            for name in ("CUTTLELY_NATIVE_WORKER_IMAGE", "CUTTLELY_NATIVE_OFFLINE_PYTHON", "CUTTLELY_NATIVE_OFFLINE_TERMINALS"):
                environment.pop(name, None)

            def application_user():
                os.setgroups([])
                os.setgid(uid)
                os.setuid(uid)

            subprocess.run([node, "--test", "--test-concurrency=1", "packages/harness/runtime/native-bundled-executor.test.mjs",
                            "scripts/kraken-general-execution.test.mjs"],
                           cwd=checkout, env=environment, preexec_fn=application_user, check=True)
        finally:
            broker.terminate()
            broker.wait(timeout=10)


if __name__ == "__main__":
    main()
