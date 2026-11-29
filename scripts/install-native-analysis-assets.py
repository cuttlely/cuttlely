"""Build the zero-import offline analysis component from Cuttlely source and hash-locked Linux wheels."""
import os
import fcntl
import hashlib
import json
import platform
import shutil
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
SOURCES = ROOT / "scripts/native-analysis-assets"
WORKER = ROOT / "packages/harness/runtime/managed-files"

def install(lock, path, *, dependencies=True):
    subprocess.run([sys.executable, "-Im", "pip", "--isolated", "install", "--no-input", "--disable-pip-version-check",
                    "--no-cache-dir", "--no-compile", "--ignore-installed", "--require-hashes", "--only-binary=:all:",
                    *([] if dependencies else ["--no-deps"]), "--target", str(path), "-r", str(SOURCES / lock)], check=True)

def hash_file(path):
    with path.open("rb") as stream:
        digest = hashlib.sha256()
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
        return digest.hexdigest()


def build_inputs():
    files = [SOURCES / name for name in ("analysis_guest.py", "analysis.wit", "build-requirements.txt",
                                         "runtime-requirements.txt", "pdf_guest.py", "pdf-requirements.txt", "LICENSE.cpython", "THIRD-PARTY-NOTICES")]
    files += [WORKER / "data_rows.py", WORKER / "analysis_syntax.py", WORKER / "wasm_analysis.py", Path(__file__)]
    return {path.name: hash_file(path) for path in files}


def copy_image_bundle(root, destination):
    try:
        fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY)
    except FileNotFoundError:
        return False
    try:
        fcntl.flock(fd, fcntl.LOCK_SH)
        active = root / "current"
        if not active.is_symlink() or os.readlink(active) not in ("bundle-a", "bundle-b"):
            return False
        try:
            manifest = json.loads((active / "build.json").read_text())
            if (not isinstance(manifest, dict) or manifest.get("platform") != platform.machine() or manifest.get("inputSha256") != build_inputs()
                    or manifest.get("aotSha256") != hash_file(active / "analysis.cwasm")
                    or manifest.get("pdfAotSha256") != hash_file(active / "reportlab.cwasm")):
                return False
        except (FileNotFoundError, ValueError):
            return False
        shutil.copytree(active, destination, dirs_exist_ok=True)
        return True
    finally:
        os.close(fd)


def compile_asset(destination, build_tools, runtime):
    sys.path.insert(0, str(runtime))
    sys.path.insert(0, str(WORKER))
    import wasmtime
    from wasmtime.component import Component
    from wasm_analysis import engine, engine_target
    with tempfile.TemporaryDirectory() as scratch:
        portable = Path(scratch) / "analysis.wasm"
        # Embed the same admission rules used by the installed worker and the bounded checkpoint codec.
        guest_lib = Path(scratch) / "lib"
        guest_lib.mkdir()
        for helper in ("analysis_syntax.py", "data_rows.py"):
            shutil.copyfile(WORKER / helper, guest_lib / helper)
        subprocess.run([sys.executable, "-I", "-c",
                        "import sys; sys.path.insert(0, sys.argv.pop(1)); import componentize_py; componentize_py.script()",
                        str(build_tools), "-d", str(SOURCES / "analysis.wit"), "-w", "analysis", "componentize",
                        "--stub-wasi", "-p", str(SOURCES), "-p", str(guest_lib), "analysis_guest", "-o", str(portable)], check=True)
        for metadata in Path(build_tools).glob("componentize_py-*.dist-info"):
            for kind in ("licenses", "sboms"):
                if (metadata / kind).is_dir():
                    shutil.copytree(metadata / kind, destination / "componentize-py" / kind, dirs_exist_ok=True)
        for notice in ("LICENSE.cpython", "THIRD-PARTY-NOTICES"):
            shutil.copyfile(SOURCES / notice, destination / notice)
        eng = engine(wasmtime)
        component = Component.from_file(eng, portable)
        if component.type.imports(eng):
            raise RuntimeError("Refusing analysis component with host imports")
        fd, tmp = tempfile.mkstemp(dir=destination)
        try:
            with os.fdopen(fd, "wb") as target:
                target.write(component.serialize())
            os.chmod(tmp, 0o444)
            os.replace(tmp, destination / "analysis.cwasm")
            # Hashes describe this build. The componentizer pre-initializes CPython with a
            # fresh seed, so identical version-locked rebuilds can have different bytes.
            manifest = {"platform": platform.machine(), "target": engine_target(),
                        "inputSha256": build_inputs(),
                        "componentSha256": hash_file(portable),
                        "aotSha256": hash_file(destination / "analysis.cwasm")}
            (destination / "build.json").write_text(json.dumps(manifest, sort_keys=True) + "\n")
        finally:
            Path(tmp).unlink(missing_ok=True)

def compile_pdf(destination, tools, pdf_packages):
    # Text/paragraph/table rendering uses the standard built-in fonts. No image decoding
    # enters this component. ReportLab imports Pillow at startup even for text-only PDFs.
    import wasmtime
    from wasmtime.component import Component
    from wasm_analysis import engine
    with tempfile.TemporaryDirectory() as tmp:
        scratch = Path(tmp)
        shim = scratch / "PIL"
        shim.mkdir()
        (shim / "__init__.py").write_text("")
        (shim / "Image.py").write_text("class Image: pass\ndef open(*args, **kwargs): raise ValueError('Image files unavailable')\n")
        portable = scratch / "reportlab.wasm"
        subprocess.run([sys.executable, "-I", "-c",
                        "import sys; sys.path.insert(0, sys.argv.pop(1)); import componentize_py; componentize_py.script()",
                        str(tools), "-d", str(SOURCES / "analysis.wit"), "-w", "analysis", "componentize", "--stub-wasi",
                        "-p", str(SOURCES), "-p", str(pdf_packages), "-p", str(scratch), "pdf_guest", "-o", str(portable)], check=True)
        eng = engine(wasmtime, document=True)
        component = Component.from_file(eng, portable)
        if component.type.imports(eng):
            raise RuntimeError("Refusing document component with host imports")
        output = destination / "reportlab.cwasm"
        output.write_bytes(component.serialize())
        manifest_file = destination / "build.json"
        manifest = json.loads(manifest_file.read_text())
        manifest["pdfAotSha256"] = hash_file(output)
        manifest["pdfComponentSha256"] = hash_file(portable)
        manifest_file.write_text(json.dumps(manifest, sort_keys=True) + "\n")
        verifier = destination / "pdf-verifier"
        shutil.copytree(Path(pdf_packages) / "pypdf", verifier / "pypdf", dirs_exist_ok=True)
        license, = Path(pdf_packages).glob("pypdf-*.dist-info/licenses/LICENSE*")
        shutil.copyfile(license, destination / "LICENSE.pypdf")
        license, = Path(pdf_packages).glob("reportlab-*.dist-info/licenses/LICENSE")
        shutil.copyfile(license, destination / "LICENSE.reportlab")
        for license in (Path(pdf_packages) / "reportlab/fonts").glob("*[Ll]icense*"):
            shutil.copyfile(license, destination / ("reportlab-" + license.name))
        for license in (Path(pdf_packages) / "reportlab/fonts").glob("*copying*"):
            shutil.copyfile(license, destination / ("reportlab-" + license.name))


def build_bundle(target):
    with tempfile.TemporaryDirectory() as temp:
        install("build-requirements.txt", Path(temp))
        install("runtime-requirements.txt", target / "runtime")
        compile_asset(target, temp, target / "runtime")
        packages = Path(temp) / "pdf"
        install("pdf-requirements.txt", packages, dependencies=False)
        compile_pdf(target, temp, packages)


def install_bundle(destination, image=None):
    if not destination.exists():
        destination.mkdir(parents=True, exist_ok=True)
        destination.chmod(0o755)
    # Independent installers serialize. A running worker continues to use its current
    # bundle throughout a lengthy pip install or compilation.
    with (destination / ".install.lock").open("a") as writer:
        fcntl.flock(writer, fcntl.LOCK_EX)
        pending = destination / ".cuttlely-analysis-pending"
        if pending.exists():
            shutil.rmtree(pending)
        pending.mkdir()
        try:
            if image is None or not copy_image_bundle(image, pending):
                build_bundle(pending)
            required = ("reportlab.cwasm", "LICENSE.reportlab", "LICENSE.pypdf", "pdf-verifier/pypdf/__init__.py", "analysis.cwasm", "runtime/wasmtime/__init__.py", "build.json", "LICENSE.cpython", "THIRD-PARTY-NOTICES")
            if not all((pending / path).is_file() for path in required):
                raise RuntimeError("Incomplete native analysis bundle")
            # Runtime UIDs only need to traverse the staged directory and read the assets.
            for path in [pending, *pending.rglob("*")]:
                if path.is_symlink():
                    raise RuntimeError("Unexpected analysis package symlink")
                mode = path.stat().st_mode
                path.chmod((0o755 if path.is_dir() else 0o644 | (mode & 0o111)) if path.suffix != ".cwasm" else 0o444)
            active = destination / "current"
            marker = destination / ".cuttlely-analysis-next"
            fd = os.open(destination, os.O_RDONLY | os.O_DIRECTORY)
            try:
                # Readers hold this same lock only while using their engine and AOT.
                fcntl.flock(fd, fcntl.LOCK_EX)
                previous = os.readlink(active) if active.is_symlink() else None
                if (active.exists() and not previous) or previous not in (None, "bundle-a", "bundle-b"):
                    raise RuntimeError("Invalid native analysis installation pointer")
                version = "bundle-b" if previous == "bundle-a" else "bundle-a"
                replacement = destination / version
                if replacement.exists():
                    shutil.rmtree(replacement)
                marker.unlink(missing_ok=True)
                for alias in ("analysis.cwasm", "runtime"):
                    entry = destination / alias
                    if not entry.exists() and not entry.is_symlink():
                        entry.symlink_to(Path("current") / alias)
                pending.rename(destination / version)
                marker.symlink_to(version)
                os.replace(marker, active)
                if previous:
                    shutil.rmtree(destination / previous)
            finally:
                os.close(fd)
        finally:
            if pending.is_dir():
                shutil.rmtree(pending)


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--reuse-image", action="store_true")
    args = parser.parse_args()
    install_bundle(args.destination.resolve(), Path("/opt/cuttlely-analysis-assets") if args.reuse_image else None)
