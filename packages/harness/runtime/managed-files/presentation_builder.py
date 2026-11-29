"""Render an editable presentation from one saved drawing class and current, verified inputs."""

import ast
import base64
import io
import json
import mimetypes
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from fixed_report import ASSETS, confine, verify_office_document
from presentation_drawing import Drawing, DrawingError, PUBLIC, require

MAX_DOCUMENT = 10 * 1024**2


def literal(n):
    if isinstance(n, ast.Dict):
        require(len(n.keys) <= 64)
        return {literal(k): literal(v) for k, v in zip(n.keys, n.values)}
    if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id == "dict":
        require(not n.args and len(n.keywords) <= 40 and all(k.arg for k in n.keywords))
        return {k.arg: literal(k.value) for k in n.keywords}
    if isinstance(n, (ast.Tuple, ast.List)):
        require(len(n.elts) <= 64)
        return [literal(x) for x in n.elts]
    if isinstance(n, ast.UnaryOp) and isinstance(n.op, ast.USub):
        v = literal(n.operand)
        require(type(v) in (int, float))
        return -v
    require(
        isinstance(n, ast.Constant)
        and type(n.value) in (str, int, float, bool, type(None))
    )
    if isinstance(n.value, str):
        require(
            len(n.value) <= 2048
            and not any(ord(c) < 32 and c not in "\n\t" for c in n.value)
        )
    return n.value


def parse(code):
    require(isinstance(code, str) and len(code) <= 32000)
    module = ast.parse(code)
    require(sum(1 for _ in ast.walk(module)) <= 7500)
    return module.body


def constants(code):
    from pptx.util import Inches

    palette, font, dim = parse(code)
    require(
        all(
            isinstance(a, ast.Assign) and len(a.targets) == 1
            for a in (palette, font, dim)
        )
    )
    require(
        isinstance(palette.targets[0], ast.Name)
        and palette.targets[0].id == "THEMES"
        and font.targets[0].id == "FONT"
    )
    require([x.id for x in dim.targets[0].elts] == ["SW", "SH", "M"])
    theme = literal(palette.value)
    font = literal(font.value)
    require(
        isinstance(theme, dict)
        and 1 <= len(theme) <= 12
        and isinstance(font, str)
        and 1 <= len(font) <= 64
    )
    dimensions = {}
    for key, value in zip(("SW", "SH", "M"), dim.value.elts, strict=True):
        require(
            isinstance(value, ast.Call)
            and isinstance(value.func, ast.Name)
            and value.func.id == "Inches"
            and len(value.args) == 1
            and not value.keywords
        )
        v = literal(value.args[0])
        require(type(v) in (int, float) and 0 < v <= 40)
        dimensions[key] = Inches(v)
    return dict(THEMES=theme, FONT=font, **dimensions)


def direct_method(expr, name):
    value = (
        expr.func.value
        if isinstance(expr, ast.Call) and isinstance(expr.func, ast.Attribute)
        else None
    )
    return isinstance(value, ast.Name) and value.id == name


_IMPORTS = {
    "os": set(),
    "textwrap": set(),
    "pptx": {"Presentation"},
    "PIL": {"Image"},
    "pptx.util": {"Pt", "Emu", "Inches"},
    "pptx.dml.color": {"RGBColor"},
    "pptx.enum.shapes": {"MSO_SHAPE"},
    "pptx.enum.text": {"MSO_ANCHOR", "PP_ALIGN"},
}


def check_declaration(cls):
    from presentation_drawing import ENUMS

    require(
        isinstance(cls, ast.ClassDef)
        and not cls.bases
        and not cls.keywords
        and not cls.decorator_list
    )
    methods = set()
    for item in cls.body:
        if (
            isinstance(item, ast.Expr)
            and isinstance(item.value, ast.Constant)
            and isinstance(item.value.value, str)
        ):
            continue
        require(
            isinstance(item, ast.FunctionDef)
            and item.name not in methods
            and not item.decorator_list
            and item.returns is None
        )
        methods.add(item.name)
        a = item.args
        require(
            not a.posonlyargs
            and not a.vararg
            and not a.kwarg
            and not a.kwonlyargs
            and a.args
            and a.args[0].arg == "self"
        )
        require(all(x.annotation is None for x in a.args))
        for value in a.defaults:
            if isinstance(value, ast.Attribute):
                require(
                    isinstance(value.value, ast.Name)
                    and value.attr in ENUMS.get(value.value.id, set())
                )
            else:
                literal(value)
    require("__init__" in methods and bool(methods & PUBLIC) and len(methods) <= 32)


def check_prelude(source, cls, settings):
    statements = parse(source)
    require(statements and ast.dump(statements[-1]) == ast.dump(cls))
    bindings = []
    for n in statements[:-1]:
        if isinstance(n, ast.Import):
            require(all(i.name in ("os", "textwrap") and not i.asname for i in n.names))
        elif isinstance(n, ast.ImportFrom):
            require(
                not n.level
                and n.module in _IMPORTS
                and all(i.name in _IMPORTS[n.module] and not i.asname for i in n.names)
            )
        else:
            require(isinstance(n, ast.Assign))
            bindings.append(n)
    if bindings:
        require(constants("\n".join(ast.unparse(x) for x in bindings)) == settings)


def caption_literals(data):
    for item in data:
        if isinstance(item, (list, tuple)):
            yield from caption_literals(item)
        else:
            require(type(item) in (str, int, float))
            yield str(item)


def pair_save(statement, binding):
    dest = None
    if isinstance(statement, ast.Assign):
        require(
            len(statement.targets) == 1 and isinstance(statement.targets[0], ast.Name)
        )
        dest = statement.targets[0].id
        require(re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{0,47}", dest) and dest != binding)
    else:
        require(isinstance(statement, ast.Expr))
    call = statement.value
    require(
        isinstance(call, ast.Call)
        and direct_method(call, binding)
        and call.func.attr == "save"
    )
    require(
        len(call.args) == 2 and not call.keywords and literal(call.args[1]) == "out"
    )
    stem = literal(call.args[0])
    require(
        isinstance(stem, str) and re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]{0,47}", stem)
    )
    return stem, dest


def process(record):
    from pptx import Presentation

    (cls,) = parse(record["definition"])
    check_declaration(cls)
    settings = constants(record["constants"])
    if "declaration" in record:
        check_prelude(record["declaration"], cls, settings)
        return {"declared": True}
    imgs = {}
    if record.get("image"):
        entry = record["image"]
        raw = base64.b64decode(entry["base64"], validate=True)
        require(0 < len(raw) <= 8 * 1024**2 and raw.startswith(b"\x89PNG\r\n\x1a\n"))
        imgs[entry["name"]] = raw
        imgs["chart.png"] = raw
    drawing = Drawing(cls, settings, imgs)
    caller_values = None
    expected = set()
    if "callerValues" in record:
        require(
            "values" not in record
            and not imgs
            and isinstance(record["callerValues"], list)
            and 1 <= len(record["callerValues"]) <= 48
            and all(
                type(v) is str and 0 < len(v) <= 300 for v in record["callerValues"]
            )
        )
        caller_values = set(record["callerValues"])
    else:
        expected = {tuple(row) for row in record["values"]}
        require(
            0 < len(expected) <= 250
            and all(
                len(r) == 2 and all(isinstance(v, str) for v in r) for r in expected
            )
        )
    layout = record.get("callerLayout")
    layout_seen = False
    observed = set()
    raw = parse(record["cell"])
    require(3 <= len(raw) <= 26)
    init = raw[0]
    require(
        isinstance(init, ast.Assign)
        and len(init.targets) == 1
        and isinstance(init.targets[0], ast.Name)
    )
    binding = init.targets[0].id
    require(
        re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{0,47}", binding)
        and isinstance(init.value, ast.Call)
        and isinstance(init.value.func, ast.Name)
        and init.value.func.id == cls.name
    )

    def args(call):
        require(
            len(call.args) + len(call.keywords) <= 12
            and all(k.arg for k in call.keywords)
        )
        return [literal(x) for x in call.args], {
            x.arg: literal(x.value) for x in call.keywords
        }

    parameters, options = args(init.value)
    if caller_values is not None:
        require(not parameters and not options)
    drawing.invoke("__init__", parameters, options)
    save = None
    printed = False
    pair = None
    for st in raw[1:]:
        if isinstance(st, ast.Assign) or (
            isinstance(st, ast.Expr)
            and isinstance(st.value, ast.Call)
            and direct_method(st.value, binding)
            and st.value.func.attr == "save"
        ):
            require(not save and record.get("allowPair") is True)
            pair = pair_save(st, binding)
            save = pair[0] + ".pptx"
            continue
        require(isinstance(st, ast.Expr) and isinstance(st.value, ast.Call))
        call = st.value
        if isinstance(call.func, ast.Name):
            require(
                save
                and not printed
                and ast.dump(call)
                == ast.dump(
                    ast.parse(
                        "print(len("
                        + (pair[1] if pair and pair[1] else binding + ".prs.slides")
                        + "))",
                        mode="eval",
                    ).body
                )
            )
            printed = True
            continue
        if direct_method(call, binding):
            name = call.func.attr
            require(not save and name in PUBLIC)
            a, k = args(call)
            if caller_values is not None:
                require(
                    name != "image"
                    and all(
                        value in caller_values
                        for value in caption_literals(a + list(k.values()))
                    )
                )
                if layout:
                    require(
                        not layout_seen
                        and name == layout["method"]
                        and not k
                        and a == layout["args"]
                    )
                    layout_seen = True
            elif name == "stats":
                data = a[1] if len(a) > 1 else k.get("kpis")
                require(isinstance(data, list) and 1 <= len(data) <= 4)
                for row in data:
                    require(isinstance(row, list) and len(row) == 2)
                    value, label = map(str, row)
                    require((label, value) in expected)
                    observed.add((label, value))
            if caller_values is None and name == "cards":
                cards = a[1] if len(a) > 1 else k.get("items")
                require(isinstance(cards, list))
                for item in cards:
                    require(isinstance(item, list) and len(item) == 2)
                    label, body = map(str, item)
                    if re.fullmatch(r"-?\d+(?:\.\d+)?", body):
                        require((label, body) in expected)
            drawing.invoke(name, a, k)
        else:
            require(
                not save
                and isinstance(call.func, ast.Attribute)
                and call.func.attr == "save"
                and isinstance(call.func.value, ast.Attribute)
                and call.func.value.attr == "prs"
                and isinstance(call.func.value.value, ast.Name)
                and call.func.value.value.id == binding
                and not call.keywords
                and len(call.args) == 1
            )
            save = literal(call.args[0])
            require(
                (
                    save == record["filename"]
                    or (record.get("destination") and save == record["destination"])
                )
                if caller_values is not None
                else save in (record["filename"], "report.pptx")
            )
    require(not layout or layout_seen)
    require(save and 0 < drawing.slides <= 18 and observed == expected)
    if "followup" in record:
        require(record.get("allowPair") is True)
        more = parse(record["followup"])
        require(1 <= len(more) <= 2)
        pair = pair_save(more[0], binding)
        require(pair is not None)
        save = pair[0] + ".pptx"
        printed = len(more) == 2
        if printed:
            target = pair[1] or binding + ".prs.slides"
            require(
                ast.dump(more[1])
                == ast.dump(ast.parse("print(len(" + target + "))").body[0])
            )

    stream = io.BytesIO()
    drawing.state["prs"].save(stream)
    body = stream.getvalue()
    require(0 < len(body) <= MAX_DOCUMENT)
    verify_office_document(body)
    check = Presentation(io.BytesIO(body))
    require(len(check.slides) == drawing.slides)
    # Confirm the edited native text actually carries the calculation on delivery.
    texts = {
        r.text
        for slide in check.slides
        for shape in slide.shapes
        if shape.has_text_frame
        for p in shape.text_frame.paragraphs
        for r in p.runs
    }
    if caller_values is not None:
        if layout and layout["method"] == "two_col":
            # The assigned two-column playbook renders row cells with this visible list prefix.
            # Invocation already checked the complete, ordered pair of columns.
            for _, column in layout["args"][1:]:
                require(
                    all(value in texts or "—  " + value in texts for value in column)
                )
            require(
                all(
                    heading in texts
                    for heading in [layout["args"][0]]
                    + [part[0] for part in layout["args"][1:]]
                )
            )
        else:
            require(caller_values <= texts)
    require(all(label in texts and value in texts for label, value in expected))
    paired = {}
    if pair:
        require("callerValues" not in record)
        from presentation_pdf import render_pdf

        pdf = render_pdf(drawing, pair[0], expected)
        paired = {"pdf": base64.b64encode(pdf).decode("ascii"), "stem": pair[0]}
    return {
        **paired,
        "filename": record["filename"] if caller_values is not None else save,
        "slides": drawing.slides,
        "shapes": drawing.shapes,
        "output": str(2 if pair and pair[1] else drawing.slides) + "\n"
        if printed
        else "",
        "base64": base64.b64encode(body).decode("ascii"),
    }


if __name__ == "__main__":
    try:
        payload = sys.stdin.buffer.read(12 * 1024**2 + 1)
        require(len(payload) <= 12 * 1024**2)
        confine(Path.cwd(), None, None)
        mimetypes.knownfiles = []
        mimetypes.init()
        print(json.dumps(process(json.loads(payload))))
    except (
        AttributeError,
        ImportError,
        KeyError,
        TypeError,
        IndexError,
        ArithmeticError,
        OSError,
        SyntaxError,
        ValueError,
        RecursionError,
    ):
        print(
            json.dumps(
                {
                    "error": "This saved presentation cell could not produce a verified editable report."
                }
            )
        )
