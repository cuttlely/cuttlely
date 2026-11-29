"""Run an approved playbook's text-only PDF renderer, then verify its actual output."""
import base64
import fcntl
import io
import json
import os
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
from fixed_report import verified_pdf_pages
from confine import confine
from wasm_analysis import engine, installed_generation


def run(req):
    roots = (HERE.parent / "analysis-assets", Path("/opt/cuttlely-analysis-assets"))
    for root in roots:
        if not root.is_dir():
            continue
        fd = os.open(root, os.O_DIRECTORY | os.O_RDONLY)
        try:
            fcntl.flock(fd, fcntl.LOCK_SH)
            bundle = root
            if (root / "current").is_symlink():
                name = os.readlink(root / "current")
                if name not in ("bundle-a", "bundle-b"):
                    raise ValueError
                bundle = root / name
            image = bundle / "reportlab.cwasm"
            if not image.is_file() or not installed_generation(bundle):
                continue
            if not (bundle / "pdf-verifier/pypdf/__init__.py").is_file():
                raise ValueError
            sys.path[:0] = [str(bundle / "runtime"),str(bundle / "pdf-verifier")]
            import wasmtime
            from wasmtime.component import Component, Linker
            eng = engine(wasmtime, document=True)
            comp = Component.deserialize_file(eng,str(image))
            if comp.type.imports(eng):
                raise ValueError
            confine(Path.cwd(), None, None)
            store = wasmtime.Store(eng)
            store.set_limits(memory_size=128*1024**2)
            store.set_fuel(350_000_000)
            inst = Linker(eng).instantiate(store,comp)
            fn = inst.get_func(store,"execute")
            raw = fn(store,json.dumps(req,allow_nan=False))
            fn.post_return(store)
            if len(raw)>360000: raise ValueError
            record=json.loads(raw)
            if set(record)!={"pdf","pages"}:raise ValueError
            body=base64.b64decode(record["pdf"],validate=True)
            if len(body)>256*1024 or not body.startswith(b"%PDF-"): raise ValueError
            if type(record["pages"]) is not int or not 1<=record["pages"]<=20 or verified_pdf_pages(body)!=record["pages"]: raise ValueError
            from pypdf import PdfReader
            doc=PdfReader(io.BytesIO(body),strict=True)
            catalog=doc.root_object
            if any(k in catalog for k in ("/OpenAction","/AA","/AcroForm","/Names","/Collection")):raise ValueError
            allowed_urls=req["arguments"].get("references",[])
            for page in doc.pages:
                if "/AA" in page:raise ValueError
                for entry in page.get("/Annots",[]):
                    obj=entry.get_object()
                    action=obj.get("/A",{})
                    if (obj.get("/Subtype")!="/Link" or "/AA" in obj or set(action)!={"/S","/URI","/Type"} and set(action)!={"/S","/URI"}
                        or action.get("/S")!="/URI" or action.get("/URI") not in allowed_urls):
                        raise ValueError
            return record
        finally:
            os.close(fd)
    raise ValueError


if __name__=="__main__":
    try:
        raw=sys.stdin.buffer.read(98305)
        if len(raw)>98304: raise ValueError
        print(json.dumps(run(json.loads(raw))))
    except Exception:
        # Parser, fuel and runtime failures never include source, references, input, or partial bytes.
        print('{"error":"The approved playbook could not produce a verified PDF."}')
