"""Write reproducible device metadata for Docker ADD, without creating devices.

Only the image builder extracts this fixed archive. No runtime or caller input
selects its members, device numbers, ownership or permissions.
"""

import argparse
import io
import os
from pathlib import Path
import stat
import tarfile
import tempfile


def archive_bytes():
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode="w", format=tarfile.USTAR_FORMAT) as archive:
        for name, minor, mode in (("null", 3, 0o666), ("urandom", 9, 0o444)):
            member = tarfile.TarInfo(name)
            member.type = tarfile.CHRTYPE
            member.uid = member.gid = 0
            member.uname = member.gname = ""
            member.mode = mode
            member.mtime = member.size = 0
            member.devmajor = 1
            member.devminor = minor
            archive.addfile(member)
    return output.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path(__file__).with_name("native-executor-devices.tar"))
    parser.add_argument("--check", action="store_true", help="Check the exact archive bytes without writing.")
    args = parser.parse_args()
    expected = archive_bytes()
    try:
        try:
            metadata = args.output.lstat()
        except FileNotFoundError:
            metadata = None
        if metadata is not None and not stat.S_ISREG(metadata.st_mode):
            raise ValueError("The device archive must be an ordinary regular file.")
        if args.check:
            if metadata is None or args.output.read_bytes() != expected:
                raise ValueError("The device archive does not match its fixed reproducible metadata.")
            return
        temporary = None
        try:
            with tempfile.NamedTemporaryFile(dir=args.output.parent, prefix=".native-executor-devices-", delete=False) as stream:
                temporary = Path(stream.name)
                stream.write(expected)
            temporary.chmod(0o644)
            os.replace(temporary, args.output)
        finally:
            if temporary is not None:
                temporary.unlink(missing_ok=True)
    except (OSError, ValueError) as error:
        parser.exit(1, str(error) + "\n")


if __name__ == "__main__":
    main()
