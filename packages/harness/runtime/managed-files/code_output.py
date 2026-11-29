"""Clean only the model-facing text. A downloaded file keeps its original bytes."""

from ansi_strip import strip_ansi
from redact import redact_sensitive_text


def clean_code_text(text):
    return redact_sensitive_text(strip_ansi(text), code_file=True)


def stdout_result(text):
    # The released per-call executor counts captured UTF-8 bytes before filtering stdout.
    captured = text.encode("utf-8", errors="replace")
    return {"output": clean_code_text(captured.decode("utf-8")), "stdoutBytes": len(captured)}
