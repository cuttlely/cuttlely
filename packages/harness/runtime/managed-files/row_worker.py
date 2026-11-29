"""Process private JSON-lines requests. Caller state is carried only in the request."""
import io
import signal
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from data_rows import row_result
from reply_pipe import open_reply_pipe
from wasm_analysis import ReloadSdk

if __name__ == "__main__":
    with open_reply_pipe() as wire:
        for line in sys.stdin.buffer:
            # Also bound the child if the parent dies while a lock or native call is stalled.
            signal.setitimer(signal.ITIMER_REAL, 3)
            try:
                reply = row_result(io.BytesIO(line))
            except ReloadSdk:
                wire.write('"reload-sdk"\n')
                break
            wire.write(reply + "\n")
            signal.setitimer(signal.ITIMER_REAL, 0)
            del line, reply
