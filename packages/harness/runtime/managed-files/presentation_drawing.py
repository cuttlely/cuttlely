"""Interpret saved editable-slide drawing methods using a closed python-pptx vocabulary.

Method bodies are data: no Python source is compiled or executed. Only the
drawing namespace can be reached. Persistence and images use server-owned bytes.
"""

import ast
import io
import math
import operator
import re
import textwrap
from types import SimpleNamespace


class DrawingError(ValueError):
    pass


def require(value):
    if not value:
        raise DrawingError("Unsupported editable presentation operation.")


ACCESS = set(
    "slide_width slide_height slides slide_layouts background fill fore_color rgb shapes shadow inherit adjustments line color width gradient_angle gradient_stops text_frame word_wrap vertical_anchor margin_left margin_right margin_top margin_bottom paragraphs alignment font size name bold text".split()
)
SETTABLE = set(
    "slide_width slide_height rgb inherit width gradient_angle word_wrap vertical_anchor margin_left margin_right margin_top margin_bottom alignment size name bold text".split()
)
SHAPE_CALLS = set(
    "add_shape add_textbox add_slide add_run add_picture gradient solid background".split()
)
PUBLIC = {"title", "section", "cards", "bullets", "two_col", "stats", "image"}
OPS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod,
}
ENUMS = {
    "MSO_SHAPE": {"OVAL", "RECTANGLE", "ROUNDED_RECTANGLE"},
    "MSO_ANCHOR": {"TOP", "MIDDLE"},
    "PP_ALIGN": {"LEFT", "RIGHT", "CENTER"},
}
SELF = {"prs", "theme", "t", "pal", "sec", "pages", "footer"}


class Returned(Exception):
    def __init__(self, value):
        self.value = value


class Drawing:
    def __init__(self, cls, constants, images):
        from pptx import Presentation
        from pptx.util import Emu, Inches, Pt
        from pptx.dml.color import RGBColor
        from pptx.enum.shapes import MSO_SHAPE
        from pptx.enum.text import MSO_ANCHOR, PP_ALIGN

        self.types = {
            "MSO_SHAPE": MSO_SHAPE,
            "MSO_ANCHOR": MSO_ANCHOR,
            "PP_ALIGN": PP_ALIGN,
        }
        self.rgb = RGBColor
        self.blank = Presentation
        self.globals = constants
        self.pure = {
            "Emu": Emu,
            "Inches": Inches,
            "Pt": Pt,
            "int": int,
            "str": str,
            "len": len,
            "max": max,
            "min": min,
            "RGBColor": RGBColor,
        }
        self.method = {f.name: f for f in cls.body if isinstance(f, ast.FunctionDef)}
        require(
            len(self.method) <= 32
            and not cls.bases
            and not cls.keywords
            and not cls.decorator_list
        )
        self.state = {}
        self.images = images
        self.ops = 0
        self.depth = 0
        self.slides = 0
        self.shapes = 0
        self.constructed = False

    def tick(self):
        self.ops += 1
        require(self.ops <= 150000)

    def bounded(self, value):
        if type(value) is str:
            require(len(value) <= 2048)
        elif type(value) in (int, float):
            require(math.isfinite(value) and abs(value) <= 10**14)
        elif isinstance(value, (tuple, list, dict, range)):
            require(len(value) <= 256)
        return value

    def bind(self, target, value, env):
        if isinstance(target, ast.Name):
            require(target.id != "self" and not target.id.startswith("_"))
            env[target.id] = value
        elif isinstance(target, ast.Tuple):
            require(isinstance(value, (list, tuple)) and len(target.elts) == len(value))
            for a, b in zip(target.elts, value):
                self.bind(a, b, env)
        elif isinstance(target, ast.Attribute):
            obj = self.expr(target.value, env)
            if obj is self:
                require(target.attr in SELF)
                self.state[target.attr] = value
            else:
                require(
                    target.attr in SETTABLE and type(obj).__module__.startswith("pptx.")
                )
                setattr(obj, target.attr, value)
        elif isinstance(target, ast.Subscript):
            obj = self.expr(target.value, env)
            require(type(obj).__name__ == "AdjustmentCollection")
            idx = self.expr(target.slice, env)
            require(type(idx) is int and 0 <= idx < 10 and type(value) in (int, float))
            obj[idx] = value
        else:
            raise DrawingError()

    def arguments(self, n, env):
        require(
            len(n.args) + len(n.keywords) <= 20
            and all(k.arg and not k.arg.startswith("_") for k in n.keywords)
        )
        return [self.expr(x, env) for x in n.args], {
            k.arg: self.expr(k.value, env) for k in n.keywords
        }

    def invoke(self, name, args, kw):
        require(name in self.method and self.depth < 12)
        self.depth += 1
        try:
            f = self.method[name]
            a = f.args
            require(
                not (
                    f.decorator_list
                    or a.vararg
                    or a.kwarg
                    or a.posonlyargs
                    or a.kwonlyargs
                )
            )
            names = [x.arg for x in a.args[1:]]
            require(
                a.args[0].arg == "self"
                and len(args) <= len(names)
                and set(kw) <= set(names[len(args) :])
            )
            env = {"self": self}
            for k, v in zip(names[-len(a.defaults) :], a.defaults):
                env[k] = self.expr(v, env)
            env.update(zip(names, args))
            env.update(kw)
            require(all(k in env for k in names))
            try:
                self.statements(f.body, env)
            except Returned as stop:
                return stop.value
        finally:
            self.depth -= 1

    def call(self, n, env):
        args, kw = self.arguments(n, env)
        fn = n.func
        if isinstance(fn, ast.Name):
            name = fn.id
            if name == "Presentation":
                require(not args and not kw and not self.constructed)
                self.constructed = True
                return self.blank()
            if name == "isinstance":
                require(len(args) == 2 and args[1] is str and not kw)
                return isinstance(args[0], str)
            if name in ("range", "enumerate"):
                seq = range(*args) if name == "range" else enumerate(*args)
                if name == "range":
                    return self.bounded(seq)
                return self.bounded(list(seq))
            require(name in self.pure and not kw)
            if name in ("str", "int"):
                require(len(args) == 1 and isinstance(args[0], (str, int, float)))
            return self.bounded(self.pure[name](*args))
        require(isinstance(fn, ast.Attribute))
        name = fn.attr
        if isinstance(fn.value, ast.Name):
            base = fn.value.id
            if base == "RGBColor" and name == "from_string":
                require(
                    len(args) == 1
                    and not kw
                    and re.fullmatch(r"[A-Fa-f0-9]{6}", args[0])
                )
                return self.rgb.from_string(args[0])
            if base == "textwrap" and name == "shorten":
                require(1 <= len(args) <= 2 and set(kw) <= {"width", "placeholder"})
                return textwrap.shorten(*args, **kw)
            if base == "Image" and name == "open":
                from PIL import Image

                require(len(args) == 1 and not kw and args[0] in self.images)
                with Image.open(io.BytesIO(self.images[args[0]])) as picture:
                    require(picture.format == "PNG")
                    return SimpleNamespace(size=picture.size)
        obj = self.expr(fn.value, env)
        if obj is self:
            require(name in {"_shape", "_text", "_slide", "_chrome"})
            return self.invoke(name, args, kw)
        if isinstance(obj, str) and name == "upper" and not args and not kw:
            return obj.upper()
        if isinstance(obj, dict) and name == "items" and not args and not kw:
            return list(obj.items())
        if isinstance(obj, list) and name == "append":
            require(len(obj) < 256 and len(args) == 1 and not kw)
            obj.append(args[0])
            return
        require(type(obj).__module__.startswith("pptx.") and name in SHAPE_CALLS)
        if name == "add_picture":
            require(args and args[0] in self.images)
            name_in_doc = args[0]
            args[0] = io.BytesIO(self.images[name_in_doc])
        if name in {"add_shape", "add_textbox", "add_picture"}:
            self.shapes += 1
            require(self.shapes <= 320)
        if name == "add_slide":
            self.slides += 1
            require(self.slides <= 18)
        value = getattr(obj, name)(*args, **kw)
        if name == "add_picture":
            # python-pptx normally takes this description from an input filename.
            value._element.nvPicPr.cNvPr.set("descr", name_in_doc)
        return value

    def expr(self, n, env):
        self.tick()
        if isinstance(n, ast.Constant):
            require(type(n.value) in (str, bool, int, float, type(None)))
            return self.bounded(n.value)
        if isinstance(n, ast.Name):
            if n.id == "str":
                return str
            return env[n.id] if n.id in env else self.globals[n.id]
        if isinstance(n, ast.Attribute):
            if isinstance(n.value, ast.Name) and n.value.id in ENUMS:
                require(n.attr in ENUMS[n.value.id])
                return getattr(self.types[n.value.id], n.attr)
            obj = self.expr(n.value, env)
            if obj is self:
                require(n.attr in SELF)
                return self.state[n.attr]
            require(
                n.attr in ACCESS
                and (
                    type(obj).__module__.startswith("pptx.")
                    or type(obj) is SimpleNamespace
                    and n.attr == "size"
                )
            )
            return getattr(obj, n.attr)
        if isinstance(n, ast.Call):
            return self.call(n, env)
        if isinstance(n, (ast.List, ast.Tuple)):
            require(len(n.elts) <= 80)
            return [self.expr(x, env) for x in n.elts]
        if isinstance(n, ast.Slice):
            return slice(
                *(self.expr(x, env) if x else None for x in [n.lower, n.upper, n.step])
            )
        if isinstance(n, ast.Subscript):
            obj = self.expr(n.value, env)
            require(
                isinstance(obj, (str, dict, list, tuple, range))
                or type(obj).__module__.startswith("pptx.")
            )
            return obj[self.expr(n.slice, env)]
        if isinstance(n, ast.UnaryOp) and isinstance(n.op, ast.USub):
            return -self.expr(n.operand, env)
        if isinstance(n, ast.IfExp):
            return self.expr(n.body if self.expr(n.test, env) else n.orelse, env)
        if isinstance(n, ast.BoolOp):
            for item in n.values:
                v = self.expr(item, env)
                if bool(v) == isinstance(n.op, ast.Or):
                    break
            return v
        if isinstance(n, ast.Compare):
            require(len(n.ops) == 1 and type(n.ops[0]) in (ast.Eq, ast.Gt))
            l, r = self.expr(n.left, env), self.expr(n.comparators[0], env)
            return l == r if isinstance(n.ops[0], ast.Eq) else l > r
        if isinstance(n, ast.BinOp):
            l, r = self.expr(n.left, env), self.expr(n.right, env)
            if isinstance(n.op, ast.Add) and isinstance(l, str) and isinstance(r, str):
                return self.bounded(l + r)
            require(
                isinstance(l, (int, float))
                and isinstance(r, (int, float))
                and type(n.op) in OPS
            )
            return self.bounded(OPS[type(n.op)](l, r))
        if isinstance(n, (ast.DictComp, ast.ListComp)):
            require(len(n.generators) == 1)
            g = n.generators[0]
            require(not g.ifs and not g.is_async)
            items = self.expr(g.iter, env)
            require(isinstance(items, (list, tuple)) and len(items) <= 32)
            local = dict(env)
            value = {} if isinstance(n, ast.DictComp) else []
            for x in items:
                self.bind(g.target, x, local)
                if isinstance(value, dict):
                    value[self.expr(n.key, local)] = self.expr(n.value, local)
                else:
                    value.append(self.expr(n.elt, local))
            return value
        if isinstance(n, ast.JoinedStr):
            return self.bounded("".join(str(self.expr(x, env)) for x in n.values))
        if isinstance(n, ast.FormattedValue):
            spec = self.expr(n.format_spec, env) if n.format_spec else ""
            require(n.conversion == -1 and spec in ("", "02d"))
            return format(self.expr(n.value, env), spec)
        raise DrawingError()

    def statements(self, stmts, env):
        for n in stmts:
            self.tick()
            if isinstance(n, ast.Assign):
                v = self.expr(n.value, env)
                for t in n.targets:
                    self.bind(t, v, env)
            elif isinstance(n, ast.AugAssign) and isinstance(n.op, ast.Add):
                l, r = self.expr(n.target, env), self.expr(n.value, env)
                require(type(l) is int and type(r) is int)
                self.bind(n.target, self.bounded(l + r), env)
            elif isinstance(n, ast.Expr):
                self.expr(n.value, env)
            elif isinstance(n, ast.If):
                self.statements(n.body if self.expr(n.test, env) else n.orelse, env)
            elif isinstance(n, ast.For):
                items = self.expr(n.iter, env)
                require(
                    isinstance(items, (range, list, tuple))
                    and len(items) <= 64
                    and not n.orelse
                )
                for v in items:
                    self.bind(n.target, v, env)
                    self.statements(n.body, env)
            elif isinstance(n, ast.Return):
                raise Returned(self.expr(n.value, env) if n.value else None)
            else:
                raise DrawingError()
