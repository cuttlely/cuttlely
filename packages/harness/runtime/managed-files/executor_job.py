"""Trusted supervisor entry point, separate from every untrusted job process."""

import sys
import os
from pathlib import Path

# Isolated Python does not search the script directory. Only this immutable
# package directory supplies the fixed supervisors, never the job filesystem.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from executor_confinement import confine
from executor_signals import retire_uid

mode, root, uid = sys.argv[1:]
setup = lambda: confine(root, int(uid))
retire = lambda: retire_uid(int(uid))
workspace = str(Path(root) / "work")


def prepare():
    for directory in ("uploads", "output"):
        os.chown(Path(workspace) / directory, int(uid), int(uid))
        for entry in (Path(workspace) / directory).iterdir():
            os.chown(entry, int(uid), int(uid))


if mode == "run":
    import offline_worker
    offline_worker.main(workspace=workspace, child_setup=setup, python="/usr/bin/python3", prepare=prepare, libraries="/opt/python", retire=retire)
elif mode == "python":
    import offline_python_session
    offline_python_session.main(workspace=workspace, child_setup=setup, python="/usr/bin/python3", prepare=prepare, retire=retire)
else:
    raise ValueError("Unknown bundled worker mode")
