"""Install Cuttlely's pinned native workbook and document libraries."""

import subprocess
import sys
from pathlib import Path


def install(destination):
    lock = Path(__file__).parent / "native-report-assets" / "requirements.txt"
    subprocess.run(
        [sys.executable, "-Im", "pip", "--isolated", "install", "--disable-pip-version-check", "--no-input",
         "--no-cache-dir", "--no-compile", "--require-hashes", "--only-binary=:all:", "--ignore-installed",
         "--target", str(destination), "-r", str(lock)],
        check=True,
    )


if __name__ == "__main__":
    install(Path(sys.argv[1]))
