"""Open the private response pipe supplied by the parent process."""

import os
import stat


def open_reply_pipe():
    fd = 3
    mode = os.fstat(fd).st_mode
    if not (stat.S_ISFIFO(mode) or stat.S_ISSOCK(mode)):
        raise OSError("Worker requires a private reply pipe.")
    os.set_inheritable(fd, False)
    return os.fdopen(fd, "w", buffering=1, encoding="utf-8")
