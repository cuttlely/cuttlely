"""Build the public, immutable filesystem used by the bundled offline executor.

Run while building the image, never in response to model input. No application
tree, host configuration, credentials, procfs or network tools enter this tree.
"""

import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import sysconfig


def install(destination, report_assets):
    root = Path(destination)
    root.mkdir(parents=True, exist_ok=False)

    def copy_file(source, target=None):
        source = Path(source)
        target = root / str(target or source).lstrip("/")
        target.parent.mkdir(parents=True, exist_ok=True)
        # Dependencies can repeat after their first immutable copy. Recreate the
        # owned destination instead of requiring root to overwrite a read-only file.
        try:
            previous = target.lstat()
        except FileNotFoundError:
            pass
        else:
            if not stat.S_ISREG(previous.st_mode) or previous.st_uid != os.geteuid() or previous.st_nlink != 1:
                raise RuntimeError("Unexpected executor asset destination")
            target.unlink()
        shutil.copyfile(source.resolve(strict=True), target)
        target.chmod(0o555 if os.access(source, os.X_OK) else 0o444)

    def executable(source, target=None):
        copy_file(source, target)
        result = subprocess.run(["ldd", str(source)], capture_output=True, text=True, check=False)
        if result.returncode and "not a dynamic executable" not in result.stderr + result.stdout:
            raise RuntimeError("Cannot inspect executor dependencies")
        for word in result.stdout.split():
            if word.startswith("/") and Path(word).is_file() and not Path(word).resolve().is_relative_to(root.resolve()):
                copy_file(word)

    executable(sys.executable, "/usr/bin/python3")
    executable(shutil.which("bash"), "/bin/bash")
    for name in ("cat", "sort", "uniq", "head", "tail", "cut", "tr", "wc", "grep", "sed", "awk", "find",
                 "mkdir", "rmdir", "rm", "cp", "mv", "ln", "touch", "printf", "sleep", "date", "basename",
                 "dirname", "realpath", "readlink", "ls", "tee", "xargs", "env", "true", "false", "timeout",
                 "sha256sum", "base64", "od", "dd", "expr", "seq", "tar", "gzip", "gunzip"):
        source = shutil.which(name)
        if not source:
            raise RuntimeError("Missing bundled shell utility: " + name)
        executable(source, "/usr/bin/" + name)
    (root / "bin/sh").symlink_to("bash")
    library = Path(sysconfig.get_path("stdlib"))
    shutil.copytree(library, root / str(library).lstrip("/"),
                    ignore=shutil.ignore_patterns("__pycache__", "test", "tests", "site-packages", "dist-packages", "ensurepip"))
    shutil.copytree(report_assets, root / "opt/python", ignore=shutil.ignore_patterns("__pycache__"))
    (root / str(library).lstrip("/") / "sitecustomize.py").write_text(
        'import sys\nsys.path.insert(0, "/opt/python")\n'
    )
    # Extension modules can have dependencies beyond the interpreter's own ldd.
    for extension in list((root / "usr").rglob("*.so")) + list((root / "opt").rglob("*.so")):
        result = subprocess.run(["ldd", str(extension)], capture_output=True, text=True, check=False)
        for word in result.stdout.split():
            if word.startswith("/") and Path(word).is_file() and not Path(word).resolve().is_relative_to(root.resolve()):
                copy_file(word)
    for location in ("usr/share/fonts/truetype/dejavu", "etc/fonts", "usr/share/fontconfig", "usr/lib/locale/C.utf8"):
        source = Path("/") / location
        if source.exists():
            shutil.copytree(source, root / location, symlinks=False, dirs_exist_ok=True)
    for name in ("work", "tmp", "dev"):
        (root / name).mkdir()
    # Ordinary provisioning never creates devices. Docker ADD restores the
    # fixed archive here. Empty source-install templates retain the runtime
    # compatibility path on hosts that permit device creation.
    (root / "executor.json").write_text('{"version":1,"network":false}\n')
    for entry in root.rglob("*"):
        if not entry.is_symlink() and not entry.is_char_device():
            entry.chmod(0o555 if entry.is_dir() or os.access(entry, os.X_OK) else 0o444)
    root.chmod(0o555)


if __name__ == "__main__":
    install(sys.argv[1], sys.argv[2])
