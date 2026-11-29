"""Source-install publication and retry tests using independent processes and disposable bundles."""
import fcntl
import importlib.util
import json
import multiprocessing
import os
from pathlib import Path
import signal
import sys
import platform
import tempfile
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location("installer", Path(__file__).with_name("install-native-analysis-assets.py"))
installer = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(installer)


def build(target, value):
    (target / "runtime/wasmtime").mkdir(parents=True)
    (target / "pdf-verifier/pypdf").mkdir(parents=True)
    for relative in ("reportlab.cwasm", "LICENSE.reportlab", "LICENSE.pypdf", "pdf-verifier/pypdf/__init__.py", "analysis.cwasm", "runtime/wasmtime/__init__.py", "build.json", "LICENSE.cpython", "THIRD-PARTY-NOTICES"):
        (target / relative).write_text(value)


def publish(root, value, ready=None):
    def assemble(target):
        build(target, value)
        if ready is not None:
            ready.send(True)
            ready.close()
    with patch.object(installer, "build_bundle", assemble):
        installer.install_bundle(root)


def interrupt(root):
    def incomplete(target):
        (target / "runtime").mkdir()
        os.kill(os.getpid(), signal.SIGKILL)
    with patch.object(installer, "build_bundle", incomplete):
        installer.install_bundle(root)


class InstallerTest(unittest.TestCase):
    def test_packaging_reuses_only_a_matching_build_and_unchanged_binary(self):
        with tempfile.TemporaryDirectory() as raw:
            root = Path(raw) / "assets"
            publish(root, "first")
            bundle = root / "current"
            digest = installer.hash_file(bundle / "analysis.cwasm")
            inputs = installer.build_inputs()
            def record(source):
                (bundle / "build.json").write_text(json.dumps({"platform": platform.machine(),
                    "aotSha256": digest, "pdfAotSha256": digest, "inputSha256": source}))
            dest = Path(raw) / "standalone"
            record({})
            self.assertFalse(installer.copy_image_bundle(root, dest))
            record(inputs)
            self.assertTrue(installer.copy_image_bundle(root, dest))
            self.assertEqual((dest / "analysis.cwasm").read_bytes(), b"first")
            (bundle / "analysis.cwasm").chmod(0o644)
            (bundle / "analysis.cwasm").write_bytes(b"changed")
            self.assertFalse(installer.copy_image_bundle(root, dest))
            self.assertEqual((dest / "analysis.cwasm").read_bytes(), b"first")

    def test_incomplete_or_interrupted_dependency_install_recovers_without_replacing_a_working_pair(self):
        with tempfile.TemporaryDirectory() as raw:
            root = Path(raw) / "assets"
            publish(root, "first")
            child = multiprocessing.get_context("fork").Process(target=interrupt, args=(root,))
            child.start()
            child.join(4)
            self.assertEqual(child.exitcode, -signal.SIGKILL)
            self.assertEqual((root / "current/runtime/wasmtime/__init__.py").read_text(), "first")
            self.assertEqual((root / "analysis.cwasm").read_text(), "first")
            self.assertTrue((root / ".cuttlely-analysis-pending/runtime").is_dir())
            publish(root, "second")
            self.assertEqual((root / "current/runtime/wasmtime/__init__.py").read_text(), "second")
            self.assertEqual((root / "analysis.cwasm").read_text(), "second")
            self.assertFalse((root / ".cuttlely-analysis-pending").exists())
            self.assertEqual(len(list(root.glob("bundle-*"))), 1)

    def test_reading_worker_keeps_one_engine_and_aot_until_publication(self):
        with tempfile.TemporaryDirectory() as raw:
            root = Path(raw) / "assets"
            publish(root, "first")
            ctx = multiprocessing.get_context("spawn")
            recv, send = ctx.Pipe(duplex=False)
            fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY)
            worker = ctx.Process(target=publish, args=(root, "second", send))
            try:
                fcntl.flock(fd, fcntl.LOCK_SH)
                worker.start()
                send.close()
                self.assertTrue(recv.poll(8))
                self.assertTrue(recv.recv())
                self.assertEqual((root / "analysis.cwasm").read_text(), "first")
                self.assertEqual((root / "runtime/wasmtime/__init__.py").read_text(), "first")
            finally:
                os.close(fd)
                recv.close()
                worker.join(8)
                if worker.is_alive():
                    worker.kill()
                    worker.join()
            self.assertEqual(worker.exitcode, 0)
            self.assertEqual((root / "analysis.cwasm").read_text(), "second")
            self.assertEqual((root / "runtime/wasmtime/__init__.py").read_text(), "second")

    def test_only_matching_installed_policy_admits_sources_without_starting_an_engine(self):
        with tempfile.TemporaryDirectory() as raw, patch.object(sys, "path", [str(installer.WORKER), *sys.path]):
            from wasm_analysis import matching_syntax, run_installed
            assets = Path(raw)
            policy = installer.WORKER / "analysis_syntax.py"
            manifest = assets / "build.json"
            for metadata in (None, [], {}, {"inputSha256": {policy.name: "older"}}):
                if metadata is not None:
                    manifest.write_text(json.dumps(metadata))
                self.assertFalse(matching_syntax(assets))
            manifest.write_text(json.dumps({"inputSha256": {policy.name: installer.hash_file(policy)}}))
            self.assertTrue(matching_syntax(assets))
            # This process has no engine. The calculation and file reference are inspected only.
            with patch.dict(sys.modules, {"wasmtime": None}):
                def validate(program):
                    return run_installed({"action": "validate", "code": program}, assets, ())
                self.assertEqual(validate('from statistics import mean\nprint(1 / 0)'), {"valid": True})
                self.assertEqual(validate('import csv\nrows = csv.reader(open("uploads/sales.csv"))'),
                                 {"valid": True, "source": "uploads/sales.csv"})
                self.assertEqual(validate('import csv\nrows = csv.reader(open("local.csv"))'), {"unsupported": True})
                self.assertEqual(validate('import decimal'), {"valid": True})
                self.assertEqual(validate('import socket'), {"unsupported": True})
                with self.assertRaises(ImportError):
                    run_installed({"action": "run", "code": "print(2 + 2)"}, assets, ())
                manifest.unlink()
                with self.assertRaises(ImportError):
                    validate("print(2 + 2)")

    def test_complete_package_has_priority_and_partial_package_falls_back_before_dispatch(self):
        sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "packages/harness/runtime/managed-files"))
        try:
            import wasm_analysis
        finally:
            sys.path.pop(0)
        with tempfile.TemporaryDirectory() as raw:
            root = Path(raw)
            package, system = root / "local", root / "system"
            paths = ("wasmtime/__init__.py", "wasmtime/component/__init__.py", "wasmtime/component/_linker.py",
                     "wasmtime/linux-" + platform.machine() + "/_libwasmtime.so")
            for location in (package, system):
                build(location, "test")
                runtime = location / "runtime"
                for relative in paths:
                    (runtime / relative).parent.mkdir(parents=True, exist_ok=True)
                    (runtime / relative).write_bytes(b"x")
                meta = runtime / "wasmtime-test.dist-info"
                meta.mkdir()
                (meta / "RECORD").write_text("".join(f"{name},,1\n" for name in paths))
            with patch.object(wasm_analysis, "run_installed", side_effect=lambda _req, picked, _generation: picked):
                self.assertEqual(wasm_analysis.first_complete({}, (package, system)), package)
                (package / "runtime/wasmtime/component/_linker.py").unlink()
                self.assertEqual(wasm_analysis.first_complete({}, (package, system)), system)
                self.assertEqual(wasm_analysis.first_complete({}, (root / "missing", system)), system)
            (package / "runtime/wasmtime/component/_linker.py").write_bytes(b"x")
            # Same name and byte length still identify a different SDK after an atomic replacement.
            generation = wasm_analysis.installed_generation(package)
            module = package / "runtime/wasmtime/component/_linker.py"
            new_module = module.with_suffix(".next")
            new_module.write_bytes(module.read_bytes())
            new_module.replace(module)
            replaced = wasm_analysis.installed_generation(package)
            self.assertNotEqual(generation, replaced)
            with patch.object(wasm_analysis, "_loaded", (generation, None, None, None)):
                with self.assertRaises(wasm_analysis.ReloadSdk):
                    wasm_analysis.prepared(package, replaced)
            with patch.object(wasm_analysis, "run_installed", side_effect=RuntimeError("selected failure")) as run:
                with self.assertRaisesRegex(RuntimeError, "selected failure"):
                    wasm_analysis.first_complete({}, (package, system))
                self.assertEqual(run.call_count, 1)
                self.assertEqual(run.call_args.args[:2], ({}, package))

    def test_failed_first_build_keeps_no_ready_artifact(self):
        with tempfile.TemporaryDirectory() as raw:
            root = Path(raw) / "assets"
            with patch.object(installer, "build_bundle", lambda incomplete: (incomplete / "analysis.cwasm").write_bytes(b"partial")):
                with self.assertRaisesRegex(RuntimeError, "Incomplete"):
                    installer.install_bundle(root)
            self.assertFalse((root / "analysis.cwasm").exists())
            self.assertFalse((root / "current").exists())


if __name__ == "__main__":
    unittest.main()
