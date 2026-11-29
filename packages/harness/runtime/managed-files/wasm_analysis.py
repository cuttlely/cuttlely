"""Execute Cuttlely's installed component in an empty Wasmtime linker; no guest host calls."""
import json
import csv
import hashlib
import fcntl
import os
import platform
import re
import sys
from pathlib import Path

def engine_target():
    return {"x86_64": "x86_64-unknown-linux-gnu", "aarch64": "aarch64-unknown-linux-gnu"}[platform.machine()]


def engine(wasm, *, document=False):
    config = wasm.Config()
    config.target = engine_target()
    config.consume_fuel = True
    config.parallel_compilation = False
    if document:
        # The confined document process has a 1 GiB address-space limit.
        config.memory_reservation = 128 * 1024**2
        config.memory_guard_size = 65536
        config.memory_reservation_for_growth = 0
    return wasm.Engine(config)

def in_component(request):
    # The AOT image contains native instructions. Only use the installed package's trusted
    # executable directory or the immutable image location, never an environment or request path.
    bundled = Path(__file__).resolve().parent.parent / "analysis-assets"
    return first_complete(request, (bundled, Path("/opt/cuttlely-analysis-assets")))


def first_complete(request, candidates):
    for root in candidates:
        try:
            fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY)
        except (FileNotFoundError, NotADirectoryError):
            continue
        try:
            fcntl.flock(fd, fcntl.LOCK_SH)
            active = root / "current"
            assets = root
            if active.is_symlink():
                target = os.readlink(active)
                if target not in ("bundle-a", "bundle-b"):
                    raise RuntimeError("Invalid installed analysis generation")
                assets = root / target
            generation = installed_generation(assets)
            if generation is not None:
                # A failure in a complete, selected package is authoritative.
                return run_installed(request, assets, generation)
        finally:
            os.close(fd)
    return {"unsupported": True}


def file_identity(st):
    return st.st_dev, st.st_ino, st.st_ctime_ns

def installed_generation(assets):
    runtime = assets / "runtime"
    record = next(runtime.glob("wasmtime-*.dist-info/RECORD"), None)
    image = assets / "analysis.cwasm"
    if not record or not image.is_file():
        return None
    # pip can leave the metadata alongside an incomplete module tree. Inspect the
    # wheel's declared runtime files before importing anything into this process.
    required = {"wasmtime/__init__.py", "wasmtime/component/__init__.py",
                "wasmtime/linux-" + platform.machine() + "/_libwasmtime.so"}
    try:
        with record.open(newline="", encoding="utf-8") as stream:
            identity = [str(assets), file_identity(assets.stat()), file_identity(image.stat()), file_identity(os.fstat(stream.fileno()))]
            for relative, _, size in csv.reader(stream):
                if not relative.startswith("wasmtime/") or not relative.endswith((".py", ".so")):
                    continue
                if ".." in Path(relative).parts or not size.isdecimal():
                    return None
                st = (runtime / relative).stat()
                if st.st_size != int(size):
                    return None
                identity.append(file_identity(st))
                required.discard(relative)
    except (FileNotFoundError, NotADirectoryError, ValueError, csv.Error):
        return None
    return tuple(identity) if not required else None


def matching_syntax(assets):
    try:
        manifest = json.loads((assets / "build.json").read_bytes())
    except (FileNotFoundError, ValueError):
        return False
    inputs = manifest.get("inputSha256") if isinstance(manifest, dict) else None
    if not isinstance(inputs, dict):
        return False
    policy = Path(__file__).with_name("analysis_syntax.py")
    return inputs.get(policy.name) == hashlib.sha256(policy.read_bytes()).hexdigest()


class ReloadSdk(Exception):
    """An entirely new interpreter must import a replaced native SDK."""

_loaded = None

def prepared(assets, generation):
    global _loaded
    # The installed AOT and every declared runtime file were checked under the same
    # shared lock. Python's loaded native SDK cannot be switched in place.
    if _loaded:
        previous, wasm, eng, component = _loaded
        if previous != generation:
            raise ReloadSdk()
        return wasm, eng, component
    sys.path.insert(0, str(assets / "runtime"))
    import wasmtime as wasm
    from wasmtime.component import Component
    eng = engine(wasm)
    component = Component.deserialize_file(eng, str(assets / "analysis.cwasm"))
    if component.type.imports(eng):
        raise RuntimeError("Unexpected analysis component imports")
    _loaded = (generation, wasm, eng, component)
    return wasm, eng, component

def run_installed(request, assets, generation):
    # Older or independently upgraded bundles can have a different syntax policy.
    # In that case let the installed guest make its own admission decision.
    if request.get("action") == "validate" and matching_syntax(assets):
        from analysis_syntax import inspect, Unsupported
        try:
            _, source, _, _ = inspect(request["code"], request.get("checkpoint"))
        except (Unsupported, SyntaxError, UnicodeError, RecursionError):
            return {"unsupported": True}
        return {"valid": True, **({"source": source} if source else {})}
    wasm, eng, component = prepared(assets, generation)
    from wasmtime.component import Linker
    store = wasm.Store(eng)
    store.set_limits(memory_size=128 * 1024 * 1024)
    store.set_fuel(200_000_000)
    instance = Linker(eng).instantiate(store, component)
    out = instance.get_func(store, "execute")
    try:
        raw = out(store, json.dumps(request, ensure_ascii=False, allow_nan=False))
        out.post_return(store)
    except (wasm.Trap, wasm.WasmtimeError):
        return {"unsupported": True}
    if not isinstance(raw, str) or len(raw.encode()) > 196608:
        raise RuntimeError("Invalid analysis response")
    packet = json.loads(raw)
    if not isinstance(packet, dict):
        raise RuntimeError("Invalid analysis result")
    if packet == {"unsupported": True}:
        return packet
    if request["action"] == "validate":
        if set(packet) not in ({"valid"}, {"valid", "source"}) or packet.get("valid") is not True:
            raise RuntimeError("Invalid analysis admission")
        if "source" in packet:
            source = packet["source"]
            if (not isinstance(source, str) or len(source) > 256 or not source.startswith("uploads/")
                    or not source.lower().endswith((".csv", ".tsv")) or re.search(r"[\x00-\x1f\\]", source)
                    or any(part in ("", ".", "..") for part in source.split("/"))):
                raise RuntimeError("Invalid analysis source")
        return packet
    # A compromised guest cannot mint a file write, trusted SQL/input attestation, or tool result.
    allowed = {"output", "error"} | ({"checkpoint"} if "checkpoint" in request else set())
    if (set(packet) - allowed or not isinstance(packet.get("output"), str)
            or len(packet["output"].encode()) > 8192 or "error" in packet and not isinstance(packet["error"], str)):
        raise RuntimeError("Invalid analysis output")
    if "checkpoint" in request:
        state = packet.get("checkpoint")
        if state is not False and not (isinstance(state, str) and state.startswith("@analysis:") and len(state.encode()) <= 65536):
            raise RuntimeError("Invalid analysis state")
    return packet
