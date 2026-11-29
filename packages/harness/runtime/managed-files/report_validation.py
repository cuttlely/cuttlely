"""Run read-only file checks on generated report bytes in a confined worker."""
import ast
import base64
import io
import json
import os
import re
import sys
import zipfile
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parent))
from confine import confine


def require(condition):
    if not condition:
        raise ValueError("unsupported report validation")


def identifier(value):
    require(isinstance(value, str) and re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{0,31}", value))
    return value


def dotted(node):
    if isinstance(node, ast.Name):
        return identifier(node.id)
    if isinstance(node, ast.Attribute):
        return dotted(node.value) + "." + identifier(node.attr)
    return ""


def validate(program, files):
    require(isinstance(program, str) and len(program) <= 4096 and type(files) is dict and 1 <= len(files) <= 4)
    tree = ast.parse(program)
    require(len(list(ast.walk(tree))) <= 220)
    imports = set()
    while tree.body and isinstance(tree.body[0], ast.Import):
        for module in tree.body.pop(0).names:
            require(module.name in ("os", "zipfile") and not module.asname)
            imports.add(module.name)
    require(len(tree.body) == 2)
    helper, invocation = tree.body
    require(isinstance(helper, ast.FunctionDef) and not helper.decorator_list and not helper.returns and not getattr(helper, "type_params", ()))
    args = helper.args
    require(len(args.args) == 1 and not args.args[0].annotation and not (args.posonlyargs or args.kwonlyargs or args.defaults or args.vararg or args.kwarg))
    reserved = {"os", "zipfile", "print", "open"}
    fn_name, param = identifier(helper.name), identifier(args.args[0].arg)
    require(fn_name != param and fn_name not in reserved and param not in reserved)
    require(len(helper.body) == 1 and isinstance(helper.body[0], ast.For))
    loop = helper.body[0]
    require(isinstance(loop.iter, ast.Name) and loop.iter.id == param and isinstance(loop.target, ast.Name) and not loop.orelse)
    var = identifier(loop.target.id)
    require(var not in reserved | {fn_name, param} and 1 <= len(loop.body) <= 8)
    require(isinstance(invocation, ast.Expr) and isinstance(invocation.value, ast.Call))
    call = invocation.value
    require(isinstance(call.func, ast.Name) and call.func.id == fn_name and not call.keywords and len(call.args) == 1 and isinstance(call.args[0], ast.List))
    require([node.value for node in call.args[0].elts if isinstance(node, ast.Constant)] == list(files) and len(call.args[0].elts) == len(files))
    locals_ = {var}

    def expression(node, receiver=False):
        if isinstance(node, ast.Call):
            require(not node.keywords and len(node.args) <= 4)
            func = node.func
            if isinstance(func, ast.Attribute) and func.attr in ("testzip", "read"):
                require(isinstance(func.value, ast.Call) and dotted(func.value.func) == {"testzip": "zipfile.ZipFile", "read": "open"}[func.attr])
                require(not node.args if func.attr == "testzip" else len(node.args) == 1 and isinstance(node.args[0], ast.Constant) and type(node.args[0].value) is int and 0 <= node.args[0].value <= 16)
                expression(func.value, receiver=True)
            elif isinstance(func, ast.Attribute) and func.attr == "rsplit":
                require(isinstance(func.value, ast.Name) and func.value.id == var and len(node.args) == 2)
                require(isinstance(node.args[1], ast.Constant) and type(node.args[1].value) is int and 0 <= node.args[1].value <= 8)
            else:
                target = dotted(func)
                require(target in ("os.path.basename", "os.path.getsize", "zipfile.is_zipfile", "zipfile.ZipFile", "open"))
                require(target not in ("open", "zipfile.ZipFile") or receiver)
                require(target == "open" or target.split(".")[0] in imports)
                require(node.args and isinstance(node.args[0], ast.Name) and node.args[0].id == var)
                require(len(node.args) == 1 if target != "open" else len(node.args) == 2 and isinstance(node.args[1], ast.Constant) and node.args[1].value == "rb")
            for item in node.args:
                expression(item)
            return
        if isinstance(node, ast.Name):
            require(node.id in locals_)
        elif isinstance(node, ast.Constant):
            val = node.value
            require(val is None or type(val) in (str, bytes) and len(val) <= 128 or type(val) in (int, bool) and abs(val) <= 1000000)
        elif isinstance(node, ast.FormattedValue):
            require(node.format_spec is None and node.conversion == -1)
        else:
            require(isinstance(node, (ast.BinOp, ast.Add, ast.FloorDiv, ast.UnaryOp, ast.USub, ast.Tuple, ast.Subscript,
                                      ast.IfExp, ast.Compare, ast.Is, ast.Eq, ast.Gt, ast.In, ast.BoolOp, ast.And, ast.Or,
                                      ast.JoinedStr, ast.Load)))
        for child in ast.iter_child_nodes(node):
            expression(child)

    for stmt in loop.body:
        if isinstance(stmt, ast.Assign):
            require(len(stmt.targets) == 1 and isinstance(stmt.targets[0], ast.Name))
            key = identifier(stmt.targets[0].id)
            require(key not in reserved | locals_ | {param, fn_name})
            expression(stmt.value)
            locals_.add(key)
        else:
            require(isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Call))
            output = stmt.value
            require(isinstance(output.func, ast.Name) and output.func.id == "print" and not output.keywords and 1 <= len(output.args) <= 4)
            for item in output.args:
                expression(item)

    data = {}
    for name, encoded in files.items():
        require(re.fullmatch(r"chart\.png|report-[0-9a-f]{16}\.(?:png|csv|xlsx|pptx|docx|pdf)", name))
        data[name] = base64.b64decode(encoded, validate=True)
    verified = {}
    def archive(name):
        if name in verified:
            return verified[name]
        with zipfile.ZipFile(io.BytesIO(data[name])) as book:
            parts = book.infolist()
            require(len(parts) <= 10000 and sum(p.file_size for p in parts) <= 32 * 1024**2)
            bad = book.testzip()
        verified[name] = SimpleNamespace(testzip=lambda: bad)
        return verified[name]
    out = io.StringIO()
    def display(*values):
        require(all(type(v) in (int, str, bool, bytes, type(None)) for v in values))
        print(*values, file=out)
        require(out.tell() <= 8192)
    # Every call and attribute access has been checked above. Only these in-memory
    # adapters enter the program. The confined worker never opens a caller's path.
    env = {"__builtins__": {}, "print": display, "open": lambda name, mode: io.BytesIO(data[name]),
           "os": SimpleNamespace(path=SimpleNamespace(basename=os.path.basename, getsize=lambda name: len(data[name]))),
           "zipfile": SimpleNamespace(is_zipfile=lambda name: zipfile.is_zipfile(io.BytesIO(data[name])), ZipFile=archive)}
    class BoundText(ast.NodeTransformer):
        def visit_JoinedStr(self, node):
            self.generic_visit(node)
            return ast.copy_location(ast.Call(ast.Name("__text", ast.Load()), [node], []), node)

        def visit_BinOp(self, node):
            self.generic_visit(node)
            if isinstance(node.op, ast.Add):
                return ast.copy_location(ast.Call(ast.Name("__add", ast.Load()), [node.left, node.right], []), node)
            return node
    def add(left, right):
        require(type(left) is str and type(right) is str and len(left) + len(right) <= 512)
        return left + right
    def bounded_text(value):
        require(len(value) <= 512)
        return value
    env["__text"] = bounded_text
    env["__add"] = add
    tree = ast.fix_missing_locations(BoundText().visit(tree))
    exec(compile(tree, "<report check>", "exec"), env)
    return out.getvalue()


if __name__ == "__main__":
    try:
        confine(Path.cwd(), None, None)
        record = json.load(sys.stdin)
        print(json.dumps({"output": validate(record["code"], record["files"])}))
    except (ArithmeticError, AttributeError, KeyError, TypeError, SyntaxError, ValueError, IndexError, zipfile.BadZipFile):
        print(json.dumps({"unsupported": True}))
