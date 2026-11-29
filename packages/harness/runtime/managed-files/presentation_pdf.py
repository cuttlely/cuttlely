"""Paint validated slide primitives on a memory-only canvas using the assigned page layout."""

import ast
import io
import re

from presentation_drawing import Drawing, require


def body(method):
    statements = method.body
    if (
        statements
        and isinstance(statements[0], ast.Expr)
        and isinstance(statements[0].value, ast.Constant)
    ):
        require(isinstance(statements[0].value.value, str))
        statements = statements[1:]
    return statements


def matches(node, template):
    return ast.dump(node) == ast.dump(ast.parse(template).body[0])


def binding(statement):
    require(isinstance(statement, ast.Assign) and len(statement.targets) == 1)
    target = statement.targets[0]
    require(
        isinstance(target, ast.Name)
        and target.id.isascii()
        and not target.id.startswith("_")
    )
    return target.id


def pair_helper(drawing):
    method = drawing.method["save"]
    require(len(method.args.args) == 3 and not method.args.defaults)
    stem, directory = [arg.arg for arg in method.args.args[1:]]
    nodes = [node for node in body(method) if not isinstance(node, ast.Pass)]
    require(len(nodes) == 5)
    path = binding(nodes[1])
    expected = [
        f"os.makedirs({directory}, exist_ok=True)",
        f"{path} = os.path.join({directory}, os.path.splitext({stem})[0])",
        f"self.prs.save({path} + '.pptx')",
        f"self.pdf({path} + '.pdf')",
        f"return ({path} + '.pptx', {path} + '.pdf')",
    ]
    require(all(matches(node, spec) for node, spec in zip(nodes, expected)))


class PageLayout(Drawing):
    """Only local variables, scalar arithmetic and in-memory page graphics are available."""

    def __init__(self, drawing, canvas):
        self.types = drawing.types
        self.globals = {}
        self.state = {"pages": drawing.state["pages"]}
        self.images = drawing.images
        self.canvas = canvas
        self.paths = set()
        self.pages_left = drawing.slides
        self.paints = 0
        self.ops = 0
        self.scalars = {}

    def bind(self, target, value, env):
        require(isinstance(target, (ast.Name, ast.Tuple)))
        if isinstance(target, ast.Name) and target.id == "_":
            return
        super().bind(target, value, env)

    def call(self, node, env):
        from reportlab.lib.utils import ImageReader, simpleSplit
        from reportlab.lib.colors import Color, HexColor

        self.paints += 1
        require(self.paints <= 16000)
        args, kw = self.arguments(node, env)

        def geometry(values):
            return all(
                isinstance(x, (int, float))
                and not isinstance(x, bool)
                and abs(x) <= 40960
                for x in values
            )

        fn = node.func
        if isinstance(fn, ast.Name):
            require(not kw)
            name = fn.id
            if name == self.scalars["points"]:
                require(len(args) == 1 and isinstance(args[0], (int, float)))
                return self.bounded(args[0] / 12700)
            if name == self.scalars["color"]:
                require(
                    len(args) == 1 and re.fullmatch(r"[0-9a-fA-F]{6}", str(args[0]))
                )
                return HexColor("#" + str(args[0]))
            if name == "enumerate":
                require(
                    len(args) == 1 and isinstance(args[0], list) and len(args[0]) <= 64
                )
                return list(enumerate(args[0]))
            if name == "simpleSplit":
                require(
                    len(args) == 4
                    and type(args[0]) is str
                    and args[1] in ("Helvetica", "Helvetica-Bold")
                    and geometry(args[2:])
                    and 0 < args[2] <= 400
                    and args[3] > 0
                )
                return self.bounded(simpleSplit(*args))
            require(name in ("len", "bool", "min"))
            return self.bounded({"len": len, "bool": bool, "min": min}[name](*args))
        require(isinstance(fn, ast.Attribute))
        obj = self.expr(fn.value, env)
        name = fn.attr
        if obj is self.canvas:
            if name == "beginPath":
                require(not args and not kw and len(self.paths) < 320)
                path = obj.beginPath()
                self.paths.add(path)
                return path
            if name == "drawImage":
                require(
                    len(args) == 5
                    and isinstance(args[0], str)
                    and args[0] in self.images
                    and geometry(args[1:])
                    and kw == {"mask": "auto"}
                )
                args[0] = ImageReader(io.BytesIO(self.images[args[0]]))
            elif name == "setFont":
                require(
                    len(args) == 2
                    and args[0] in ("Helvetica", "Helvetica-Bold")
                    and 0 < args[1] <= 400
                    and not kw
                )
            elif name in ("drawPath", "clipPath"):
                require(
                    len(args) == 1
                    and args[0] in self.paths
                    and set(kw) <= {"stroke", "fill"}
                    and all(v in (0, 1) for v in kw.values())
                )
            elif name in ("setFillColor", "setStrokeColor"):
                require(len(args) == 1 and isinstance(args[0], Color) and not kw)
            elif name == "linearGradient":
                require(
                    len(args) == 5
                    and geometry(args[:4])
                    and len(args[4]) == 2
                    and all(isinstance(c, Color) for c in args[4])
                    and (not kw or kw == {"extend": False} or kw == {"extend": True})
                )
            elif name in ("drawString", "drawCentredString", "drawRightString"):
                require(
                    len(args) == 3
                    and geometry(args[:2])
                    and isinstance(args[2], str)
                    and not kw
                )
            else:
                arities = {
                    "saveState": 0,
                    "restoreState": 0,
                    "rect": 4,
                    "setLineWidth": 1,
                    "showPage": 0,
                }
                require(
                    name in arities and len(args) == arities[name] and geometry(args)
                )
                require(
                    not kw
                    or name == "rect"
                    and set(kw) <= {"stroke", "fill"}
                    and all(v in (0, 1) for v in kw.values())
                )
                if name == "showPage":
                    self.pages_left -= 1
                    require(self.pages_left >= 0)
        else:
            require(
                obj in self.paths
                and name in {"rect", "roundRect", "ellipse"}
                and geometry(args)
                and len(args) == (5 if name == "roundRect" else 4)
                and not kw
            )
        getattr(obj, name)(*args, **kw)


def render_pdf(drawing, stem, expected):
    from pypdf import PdfReader
    from fixed_report import verified_pdf_pages
    from reportlab.pdfgen.canvas import Canvas

    pair_helper(drawing)
    method = drawing.method["pdf"]
    require(len(method.args.args) == 2 and not method.args.defaults)
    arg = method.args.args[1].arg
    nodes = body(method)
    imports = {}
    while nodes and isinstance(nodes[0], ast.ImportFrom):
        imp, *nodes = nodes
        require(not imp.level)
        for alias in imp.names:
            imports[(imp.module, alias.name)] = alias.asname or alias.name
    expected_imports = {
        ("reportlab.lib.colors", "HexColor"),
        ("reportlab.lib.utils", "simpleSplit"),
        ("reportlab.pdfgen", "canvas"),
        ("reportlab.pdfbase", "pdfmetrics"),
        ("reportlab.pdfbase.ttfonts", "TTFont"),
    }
    require(
        set(imports) == expected_imports
        and all(
            name == alias for (_, name), alias in imports.items() if name != "canvas"
        )
    )
    fonts = binding(nodes[0])
    require(
        matches(nodes[0], f"{fonts} = {{False:'Helvetica', True:'Helvetica-Bold'}}")
    )
    nodes = nodes[1:]
    if nodes and isinstance(nodes[0], ast.Try):
        optional, *nodes = nodes
        require(
            not optional.orelse
            and not optional.finalbody
            and len(optional.handlers) == 1
        )
        handler = optional.handlers[0]
        require(
            isinstance(handler.type, ast.Name)
            and handler.type.id == "Exception"
            and not handler.name
            and len(handler.body) == 1
            and isinstance(handler.body[0], ast.Pass)
        )
        # The optional host font chooser is absent in a standalone report. Its first call
        # raises before any other statement, leaving the declared standard fonts active.
        require(
            optional.body
            and matches(
                optional.body[0], f"{binding(optional.body[0])} = static_inter()"
            )
        )
    require(len(nodes) == 8)
    points, color, canvas_name = map(binding, (nodes[0], nodes[2], nodes[3]))
    for statement in (nodes[0], nodes[2]):
        require(
            isinstance(statement.value, ast.Lambda)
            and len(statement.value.args.args) == 1
        )
    x, c = [s.value.args.args[0].arg for s in (nodes[0], nodes[2])]
    require(matches(nodes[0], f"{points}=lambda {x}: {x}/12700"))
    require(matches(nodes[2], f"{color}=lambda {c}: HexColor('#'+str({c}))"))
    require(
        isinstance(nodes[1], ast.Assign)
        and isinstance(nodes[1].targets[0], ast.Tuple)
        and len(nodes[1].targets[0].elts) == 2
    )
    width, height = [local.id for local in nodes[1].targets[0].elts]
    require(matches(nodes[1], f"{width},{height}={points}(SW),{points}(SH)"))
    rc = imports[("reportlab.pdfgen", "canvas")]
    require(
        matches(
            nodes[3], f"{canvas_name}={rc}.Canvas({arg}, pagesize=({width},{height}))"
        )
    )
    require(
        matches(
            nodes[4],
            f"{canvas_name}.setTitle(os.path.splitext(os.path.basename({arg}))[0])",
        )
    )
    loop = nodes[5]
    require(
        isinstance(loop, ast.For)
        and ast.dump(loop.iter) == ast.dump(ast.parse("self.pages", mode="eval").body)
    )
    require(
        matches(nodes[6], f"{canvas_name}.save()")
        and matches(nodes[7], f"return {arg}")
    )
    dims = (
        drawing.state["prs"].slide_width / 12700,
        drawing.state["prs"].slide_height / 12700,
    )
    require(all(0 < v <= 4096 for v in dims))
    buffer = io.BytesIO()
    canvas = Canvas(buffer, pagesize=dims)
    canvas.setTitle(stem)
    layout = PageLayout(drawing, canvas)
    layout.scalars = {"points": points, "color": color}
    layout.statements(
        [loop],
        {
            "self": layout,
            canvas_name: canvas,
            width: dims[0],
            height: dims[1],
            fonts: {False: "Helvetica", True: "Helvetica-Bold"},
        },
    )
    canvas.save()
    body_bytes = buffer.getvalue()
    require(
        len(body_bytes) <= 10 * 1024**2
        and verified_pdf_pages(body_bytes) == drawing.slides
    )
    # Substituting a diagram or a placeholder for the authorized figures must not
    # turn an otherwise valid PDF into the verified numeric report.
    actual = {
        line.strip()
        for page in PdfReader(io.BytesIO(body_bytes), strict=True).pages
        for line in page.extract_text().splitlines()
    }
    require(all(label in actual and value in actual for label, value in expected))
    return body_bytes
