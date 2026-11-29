"""Read-only syntax and upload declaration checks, shared by the host and the isolated guest."""
import ast
import csv
import decimal
from collections import defaultdict
import hashlib
import io
import json
import math
import re
import statistics
import textwrap
from collections import Counter
from datetime import date, datetime
from data_rows import Unsupported

LIMIT = 8192
MODULES = {
    "decimal": {"Decimal": decimal.Decimal, "ROUND_HALF_UP": decimal.ROUND_HALF_UP,
                "ROUND_HALF_DOWN": decimal.ROUND_HALF_DOWN, "ROUND_HALF_EVEN": decimal.ROUND_HALF_EVEN},
    "textwrap": {"wrap": textwrap.wrap},
    "datetime": {"date": date, "datetime": datetime},
    "collections": {"Counter": Counter},
    "statistics": {name: getattr(statistics, name) for name in
                   ("mean", "median", "median_low", "median_high", "mode", "multimode", "pstdev", "pvariance", "stdev", "variance")},
    "csv": {"DictReader": csv.DictReader, "reader": csv.reader},
    "hashlib": {"sha256": hashlib.sha256},
    "io": {"StringIO": io.StringIO},
    "json": {"loads": json.loads, "dumps": json.dumps, "JSONDecoder": json.JSONDecoder},
    "math": {name: getattr(math, name) for name in ("ceil", "floor", "fsum", "isclose", "isfinite", "isnan", "sqrt")},
}
SAFE = {fn.__name__: fn for fn in (abs, all, any, bool, dict, enumerate, float, int, isinstance, len, list, max, min, next, reversed, round, sorted, str, sum, tuple, zip)}
METHODS = {"append", "extend", "get", "items", "keys", "lower", "most_common", "split", "startswith", "strip", "upper", "values"}
DATA_ERRORS = {error.__name__: error for error in
               (ValueError, TypeError, KeyError, IndexError, NameError, ArithmeticError, AttributeError,
                ZeroDivisionError, OverflowError)}
DIRECT = set(SAFE) | {"print", "open", "range", "set", "frozenset", "format"} | {key for module, api in MODULES.items() if module not in ("textwrap", "decimal") for key in api}
RESERVED = (DIRECT | set(MODULES) | set(DATA_ERRORS) | {"Exception"}) - {"date", "datetime", "set", "frozenset", "textwrap", "reversed", "JSONDecoder", "decimal", "next", "format"}
NODES = (ast.Module, ast.Expr, ast.Import, ast.ImportFrom, ast.alias, ast.Assign, ast.AugAssign, ast.Name, ast.Load, ast.Store,
         ast.Constant, ast.Set, ast.SetComp, ast.JoinedStr, ast.FormattedValue, ast.List, ast.Tuple, ast.Dict, ast.BinOp, ast.UnaryOp, ast.BoolOp, ast.Compare, ast.If, ast.IfExp,
         ast.Break, ast.Continue, ast.Try, ast.ExceptHandler, ast.Raise, ast.Pass, ast.For, ast.ListComp, ast.DictComp, ast.GeneratorExp, ast.comprehension, ast.Subscript, ast.Slice,
         ast.Call, ast.keyword, ast.With, ast.withitem, ast.Attribute, ast.Lambda, ast.arguments, ast.arg,
         ast.Add, ast.Sub, ast.Mult, ast.Pow, ast.Div, ast.FloorDiv, ast.Mod, ast.USub, ast.UAdd, ast.Not, ast.And, ast.Or,
         ast.Eq, ast.NotEq, ast.Lt, ast.LtE, ast.Gt, ast.GtE, ast.In, ast.NotIn, ast.Is, ast.IsNot)

def require(value):
    if not value:
        raise Unsupported()

def name(value):
    return isinstance(value, str) and re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{0,47}", value)

def helper_name(value):
    return name(value) or (isinstance(value, str) and value.startswith("_") and name(value[1:]) and len(value) <= 48)


def source_path(call):
    require(len(call.args) in (1, 2) and isinstance(call.args[0], ast.Constant))
    path = call.args[0].value
    require(isinstance(path, str) and path.startswith("uploads/") and len(path) <= 256 and
            path.lower().endswith((".csv", ".tsv")) and all(part not in ("", ".", "..") for part in path.split("/")) and
            not any(ord(ch) < 32 or ch == "\\" for ch in path))
    if len(call.args) == 2:
        require(isinstance(call.args[1], ast.Constant) and call.args[1].value in ("r", "rt"))
    for kw in call.keywords:
        require(isinstance(kw.value, ast.Constant))
        if kw.arg == "encoding":
            require(kw.value.value in ("utf-8", "utf-8-sig"))
        elif kw.arg == "newline":
            require(kw.value.value in (None, ""))
        else:
            raise Unsupported()
    return path

# Fixed widths and precision bound allocation before CPython formats a value. Date
# directives are deliberately numeric, independent of host locale or wall clock.
NUMBER_FORMAT = re.compile(r"(?:[ ._*-]?[<>=^])?[+ -]?#?0?([0-9]{0,3})[,_]?(?:\.([0-9]{1,2}))?[bcdoxXeEfFgGs%]?")
DATE_FORMAT = re.compile(r"(?:%[Yymdj%]|[ /.,:-])+")

def literal_format(node):
    if node is None:
        return ""
    require(isinstance(node, ast.JoinedStr) and all(isinstance(x, ast.Constant) and type(x.value) is str for x in node.values))
    spec = "".join(x.value for x in node.values)
    require(len(spec) <= 48)
    if "%" in spec and DATE_FORMAT.fullmatch(spec):
        return spec
    match = NUMBER_FORMAT.fullmatch(spec)
    require(match and int(match[1] or 0) <= 128 and int(match[2] or 0) <= 32)
    return spec

DATE_FIELDS = {"year", "month", "day"}
DATE_INPUT_FORMATS = frozenset(("%Y-%m-%d", "%Y/%m/%d", "%d-%m-%Y", "%d/%m/%Y", "%m-%d-%Y", "%m/%d/%Y"))

class BoundedExpressions(ast.NodeTransformer):
    def visit_FunctionDef(self, node):
        self.generic_visit(node)
        depth = getattr(node, "_bounded_depth", None)
        if depth:
            node.body.insert(0, ast.Expr(ast.Call(ast.Name("__enter_depth", ast.Load()), [ast.Name(depth, ast.Load())], [])))
        return node

    def visit_BinOp(self, node):
        self.generic_visit(node)
        if isinstance(node.op, ast.Pow):
            return ast.copy_location(ast.Call(ast.Name("__power", ast.Load()), [node.left, node.right], []), node)
        return node

    def visit_Yield(self, node):
        self.generic_visit(node)
        node.value = ast.Call(ast.Name("__emit", ast.Load()), [node.value or ast.Constant(None)], [])
        return node

    def visit_While(self, node):
        self.generic_visit(node)
        # Charge each entered iteration to this request's shared traversal budget.
        node.body.insert(0, ast.Expr(ast.Call(ast.Name("__step", ast.Load()), [], [])))
        return node


    def visit_ExceptHandler(self, node):
        self.generic_visit(node)
        # User handlers can catch ordinary Python data errors. Guest limits and
        # access checks use a separate exception which must always leave the cell.
        if node.type is None or isinstance(node.type, ast.Name) and node.type.id == "Exception":
            node.type = ast.Tuple([ast.Name(key, ast.Load()) for key in DATA_ERRORS], ast.Load())
        return node

    def visit_Attribute(self, node):
        self.generic_visit(node)
        if node.attr in DATE_FIELDS:
            return ast.copy_location(ast.Call(ast.Name("__date_field", ast.Load()), [node.value, ast.Constant(node.attr)], []), node)
        return node

    def visit_Call(self, node):
        parse = getattr(node, "_date_parse", None)
        if parse is not None:
            return ast.copy_location(ast.Call(ast.Name("__parse_date", ast.Load()),
                                     [self.visit(arg) for arg in parse], []), node)
        self.generic_visit(node)
        if isinstance(node.func, ast.Attribute) and node.func.attr == "quantize":
            return ast.copy_location(ast.Call(ast.Name("__quantize", ast.Load()), [node.func.value, *node.args], node.keywords), node)
        if isinstance(node.func, ast.Attribute) and node.func.attr == "join":
            return ast.copy_location(ast.Call(ast.Name("__join_text", ast.Load()), [node.func.value, *node.args], []), node)
        if isinstance(node.func, ast.Attribute) and node.func.attr in ("isoformat", "strftime"):
            args = [node.func.value, ast.Constant(node.func.attr), *node.args]
            return ast.copy_location(ast.Call(ast.Name("__date_method", ast.Load()), args, []), node)
        return node

    def visit_FormattedValue(self, node):
        value = self.visit(node.value)
        fn = ast.Call(ast.Name("__format_scalar", ast.Load()),
                      [value, ast.Constant(node.conversion), ast.Constant(literal_format(node.format_spec))], [])
        return ast.copy_location(ast.FormattedValue(fn, -1, None), node)

    def visit_SetComp(self, node):
        self.generic_visit(node)
        generator = ast.GeneratorExp(node.elt, node.generators)
        return ast.copy_location(ast.Call(ast.Name("__bounded_set", ast.Load()), [generator], []), node)

def state_parts(checkpoint):
    if not (isinstance(checkpoint, str) and checkpoint.startswith("@analysis:")):
        return [], checkpoint or "", {}
    state = json.loads(checkpoint[len("@analysis:"):])
    require(isinstance(state, list) and len(state) in (2, 3))
    helpers = state[2] if len(state) == 3 else {}
    require(isinstance(helpers, dict) and len(helpers) <= 8 and
            all(helper_name(k) and type(v) is str for k, v in helpers.items()) and
            sum(len(src) for src in helpers.values()) <= LIMIT)
    return state[0], state[1], helpers


def local_mutations(nodes, params):
    # A writable list is created by this invocation, assigned exactly once and never supplied by the caller.
    # The only in-place scalar change admitted here is a literal integer counter increment.
    stores = defaultdict(list)
    parents = {c: n for n in nodes for c in ast.iter_child_nodes(n)}
    for n in nodes:
        if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store):
            stores[n.id].append(parents[n])
    def initialized_by(assignment, kind):
        return isinstance(assignment, ast.Assign) and len(assignment.targets) == 1 and isinstance(assignment.targets[0], ast.Name) and isinstance(assignment.value, kind)
    lists = {key for key, assigned in stores.items() if key not in params and len(assigned) == 1 and initialized_by(assigned[0], (ast.List, ast.ListComp))}
    counters = set()
    for key, assigned in stores.items():
        if key in params:
            continue
        initial = [n for n in assigned if initialized_by(n, ast.Constant) and type(n.value.value) is int]
        if len(initial) == 1 and all(n is initial[0] or isinstance(n, ast.AugAssign) and isinstance(n.op, ast.Add) and
                                    isinstance(n.value, ast.Constant) and type(n.value.value) is int for n in assigned):
            counters.add(key)
    return lists, counters


def limited_delegation(fn, calls, nodes):
    # A depth guard must dominate every recursive path. The original helper owns its terminal behavior.
    body = fn.body
    if isinstance(body[0], ast.Expr) and isinstance(body[0].value, ast.Constant) and type(body[0].value.value) is str:
        body = body[1:]
    require(body and isinstance(body[0], ast.If))
    guard = body[0]
    require(len(guard.body) == 1 and isinstance(guard.body[0], ast.Return) and guard.body[0].value is None and not guard.orelse)
    test = guard.test
    require(isinstance(test, ast.Compare) and isinstance(test.left, ast.Name) and len(test.ops) == 1 and
            isinstance(test.ops[0], (ast.Gt, ast.GtE)) and isinstance(test.comparators[0], ast.Constant) and
            type(test.comparators[0].value) is int and 0 <= test.comparators[0].value <= 32)
    depth = test.left.id
    positional = [arg.arg for arg in fn.args.args]
    require(depth in positional or any(arg.arg == depth for arg in fn.args.kwonlyargs))
    require(not any(isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store) and n.id == depth or
                    isinstance(n, ast.ExceptHandler) and n.name == depth for n in nodes))
    delegates = {n.value: n for n in nodes if isinstance(n, ast.YieldFrom)}
    require(set(calls) == set(delegates))
    for call in calls:
        index = positional.index(depth) if depth in positional else len(positional)
        values = ([call.args[index]] if depth in positional and index < len(call.args) else []) + [k.value for k in call.keywords if k.arg == depth]
        require(len(values) == 1)
        step = values[0]
        require(isinstance(step, ast.BinOp) and isinstance(step.op, ast.Add) and
                isinstance(step.left, ast.Name) and step.left.id == depth and isinstance(step.right, ast.Constant) and
                type(step.right.value) is int and 1 <= step.right.value <= 32)
    fn._bounded_depth = depth
    return set(delegates.values())


def inspect_helper(fn, functions, bindings, dependencies):
    # No closures, nonlocal state, I/O, callable arguments or implicit code at definition time.
    args = fn.args
    require(helper_name(fn.name) and fn.name not in DIRECT | set(MODULES) | set(bindings) | set(DATA_ERRORS) | {"Exception"} and
            not fn.decorator_list and not fn.returns and not fn.type_comment and not getattr(fn, "type_params", []) and
            not args.vararg and not args.kwarg and not args.posonlyargs and len(args.args) + len(args.kwonlyargs) <= 12)
    parameters = args.args + args.kwonlyargs
    params = {a.arg for a in parameters}
    require(len(params) == len(parameters) and not params.intersection(functions | DIRECT | set(MODULES) | set(bindings)) and
            all(a.annotation is None for a in parameters))
    for value in [*args.defaults, *(v for v in args.kw_defaults if v is not None)]:
        scalar = value.operand if isinstance(value, ast.UnaryOp) and isinstance(value.op, (ast.USub, ast.UAdd)) else value
        require(isinstance(scalar, ast.Constant) and
                (scalar is value or type(scalar.value) in (int, float)))
    nodes = list(ast.walk(fn))
    local = params | {n.id for n in nodes if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store)}
    local.update(n.name for n in nodes if isinstance(n, ast.ExceptHandler) and n.name)
    require(not local.intersection(functions | DIRECT | set(MODULES) | set(bindings)))
    known = DIRECT | set(MODULES) | set(bindings)
    callees = {n.func for n in nodes if isinstance(n, ast.Call)}
    receivers = {n.value for n in nodes if isinstance(n, ast.Attribute)}
    exception_types = {item for n in nodes if isinstance(n, ast.ExceptHandler) and n.type for item in ast.walk(n.type)}
    type_tests = {kind for n in nodes if isinstance(n, ast.Call) and isinstance(n.func, ast.Name)
                  and n.func.id == "isinstance" and len(n.args) == 2 for kind in ast.walk(n.args[1])}
    constructors = {n.exc.func for n in nodes if isinstance(n, ast.Raise) and isinstance(n.exc, ast.Call)}
    lists, counters = local_mutations(nodes, params)
    keys = {kw.value for n in nodes if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and
            n.func.id in ("min", "max", "sorted") for kw in n.keywords if kw.arg == "key" and
            isinstance(kw.value, ast.Name) and kw.value.id == "len"}
    calls = [n for n in nodes if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id == fn.name]
    local_operations = limited_delegation(fn, calls, nodes) if calls else set()
    for node in nodes:
        if isinstance(node, (ast.FunctionDef, ast.Import, ast.ImportFrom, ast.With, ast.Lambda)):
            require(node is fn)
        elif isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load) and node.id not in local:
            if node.id in functions and node in callees:
                if node.id != fn.name:
                    dependencies.add(node.id)
                continue
            rounding = bindings.get(node.id, (None, None))
            require(rounding[0] == "decimal" and (rounding[1] or "").startswith("ROUND_") or
                    node in keys or node in type_tests or node in exception_types or node in constructors or
                    node.id in known and node.id not in ("open", "print") and (node in callees or node in receivers))
        elif isinstance(node, ast.Subscript):
            require(not isinstance(node.ctx, ast.Store))
        elif isinstance(node, ast.AugAssign):
            require(isinstance(node.target, ast.Name) and node.target.id in counters)
        elif isinstance(node, ast.Attribute):
            if node.attr in ("append", "extend", "pop"):
                require(node in callees and isinstance(node.value, ast.Name) and node.value.id in lists)
                local_operations.add(node)
            require(node in callees or node in receivers or node.attr in DATE_FIELDS)
    # Python conventionally binds ignored unpacked data to "_". It is local to this function.
    local_operations.update(n for n in nodes if isinstance(n, ast.Name) and n.id == "_" and n.id in local)
    return local_operations | {n for n in nodes if isinstance(n, (ast.Return, ast.Yield, ast.While))}


def import_table(tree, previous):
    # Old checkpoints contain [module, symbol]. A third item names an explicit alias.
    entries = list(previous)
    for node in tree.body:
        if isinstance(node, ast.Import):
            entries.extend([a.name, None, a.asname] for a in node.names)
        elif isinstance(node, ast.ImportFrom):
            require(node.level == 0)
            entries.extend([node.module, a.name, a.asname] for a in node.names)
    bindings = {}
    for entry in entries:
        require(isinstance(entry, list) and len(entry) in (2, 3))
        module, symbol = entry[:2]
        alias = entry[2] if len(entry) == 3 else None
        require(module in MODULES and (symbol is None or symbol in MODULES[module]))
        key = alias or symbol or module
        if alias:
            require(name(alias) and (alias == (symbol or module) or alias not in DIRECT | set(MODULES) | set(DATA_ERRORS) | {"Exception"}))
        bindings[key] = (module, symbol)
    require(len(bindings) <= 48)
    return bindings


def inspect(program, checkpoint=None):
    require(type(program) is str and len(program) <= LIMIT)
    tree = ast.parse(program)
    imports, _, stored = state_parts(checkpoint)
    previous = []
    for key, text in stored.items():
        definitions = ast.parse(text).body
        require(len(definitions) == 1 and isinstance(definitions[0], ast.FunctionDef) and definitions[0].name == key)
        previous.extend(definitions)
    declarations = [fn for fn in tree.body if isinstance(fn, ast.FunctionDef)]
    require(len(declarations) <= 8)
    current = {fn.name: ast.get_source_segment(program, fn) for fn in declarations}
    require(len(current) == len(declarations))
    functions = set(current) | set(stored)
    require(len(functions) <= 8 and sum(len(src) for src in (stored | current).values()) <= LIMIT)
    tree.body = previous + tree.body
    nodes = list(ast.walk(tree))
    require(len(nodes) <= 768)
    bindings = import_table(tree, imports)
    aliases = {key for key, (module, symbol) in bindings.items() if key != (symbol or module)}
    def module_name(node):
        if isinstance(node, ast.Name):
            module, symbol = bindings.get(node.id, (node.id, None))
            if symbol is None:
                return module
        return None
    def date_class(node, symbol="date"):
        if isinstance(node, ast.Name):
            return bindings.get(node.id) == ("datetime", symbol)
        return isinstance(node, ast.Attribute) and node.attr == symbol and module_name(node.value) == "datetime"
    def datetime_parse(node):
        return (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "strptime"
                and date_class(node.func.value, "datetime"))
    def date_conversion(node):
        call = parents.get(node)
        require(isinstance(call, ast.Call) and call.func is node and not call.args and not call.keywords)
        return call
    source = None
    parents = {child: parent for parent in nodes for child in ast.iter_child_nodes(parent)}
    helper_operations = set()
    dependencies = {k: set() for k in functions}
    function_calls = {n.func for n in nodes if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id in functions}
    for fn in tree.body:
        if isinstance(fn, ast.FunctionDef):
            helper_operations.update(inspect_helper(fn, functions, bindings, dependencies[fn.name]))
    # All possible definitions (including an earlier definition in this cell's checkpoint) must have an acyclic call graph.
    pending = set(functions)
    while pending:
        leaves = {key for key in pending if not dependencies[key].intersection(pending)}
        require(leaves)
        pending -= leaves
    for node in nodes:
        if isinstance(node, ast.FunctionDef):
            require(node in tree.body)
            continue
        if isinstance(node, (ast.Return, ast.Yield, ast.YieldFrom, ast.While)):
            require(node in helper_operations)
            continue
        if isinstance(node, ast.Name) and node.id in functions:
            require(node in function_calls)
        if isinstance(node, ast.arg):
            require(node.arg not in functions)
        require(isinstance(node, NODES))
        if isinstance(node, (ast.ImportFrom, ast.Import)):
            require(node in tree.body)
        elif isinstance(node, (ast.Break, ast.Continue)):
            child = node
            while (parent := parents.get(child)) is not None:
                if isinstance(parent, (ast.For, ast.While)) and child in parent.body:
                    break
                if isinstance(parent, (ast.FunctionDef, ast.Lambda)):
                    raise Unsupported()
                child = parent
            require(parent is not None)
        elif isinstance(node, ast.Compare):
            operands = [node.left, *node.comparators]
            for index, operator in enumerate(node.ops):
                if isinstance(operator, (ast.Is, ast.IsNot)):
                    require(any(isinstance(value, ast.Constant) and (value.value is None or type(value.value) is bool) for value in operands[index:index + 2]))
        elif isinstance(node, ast.Try):
            require(node.handlers and not node.finalbody)
        elif isinstance(node, ast.ExceptHandler):
            if node.name is not None:
                require(name(node.name) and node.name not in RESERVED and node.name not in aliases and node.name not in functions)
            if node.type is not None:
                types = node.type.elts if isinstance(node.type, ast.Tuple) else [node.type]
                require(types and all(isinstance(t, ast.Name) and t.id in DATA_ERRORS for t in types)
                        or isinstance(node.type, ast.Name) and node.type.id == "Exception")
        elif isinstance(node, ast.Raise):
            require(node.cause is None and isinstance(node.exc, ast.Call) and isinstance(node.exc.func, ast.Name)
                    and node.exc.func.id in DATA_ERRORS and len(node.exc.args) <= 1 and not node.exc.keywords)
        elif isinstance(node, ast.FormattedValue):
            require(node.conversion in (-1, ord("a"), ord("r"), ord("s")))
            literal_format(node.format_spec)
        elif isinstance(node, ast.Set):
            require(len(node.elts) <= 128)
        elif isinstance(node, ast.Constant):
            require(type(node.value) in (float, str, int, bool, type(None)) and
                    (type(node.value) is not int or node.value.bit_length() <= 220))
        elif isinstance(node, ast.Name):
            if date_class(node, "datetime"):
                parent = parents.get(node)
                require(isinstance(node.ctx, ast.Load) and isinstance(parent, ast.Attribute) and parent.value is node and parent.attr == "strptime")
            require((name(node.id) or node in function_calls or node.id == "_" and node in helper_operations) and not (isinstance(node.ctx, ast.Store) and (node.id in RESERVED or node.id in aliases)))
        elif isinstance(node, ast.arg):
            require(name(node.arg) and node.arg not in RESERVED and node.arg not in aliases)
        elif isinstance(node, ast.Attribute) and date_class(node, "datetime"):
            parent = parents.get(node)
            require(isinstance(parent, ast.Attribute) and parent.value is node and parent.attr == "strptime")
        elif isinstance(node, ast.Attribute) and node.attr == "strptime":
            call = parents.get(node)
            require(isinstance(call, ast.Call) and call.func is node and len(call.args) == 2 and not call.keywords)
            text_format = call.args[1]
            require(isinstance(text_format, ast.Constant) and type(text_format.value) is str and text_format.value in DATE_INPUT_FORMATS)
            if date_class(node.value):
                call._date_parse = (node.value, *call.args)
            else:
                conversion = parents.get(call)
                require(datetime_parse(call) and isinstance(conversion, ast.Attribute) and conversion.attr == "date")
                date_conversion(conversion)._date_parse = (node.value, *call.args)
        elif isinstance(node, ast.Attribute) and node.attr == "date" and isinstance(node.value, ast.Call):
            require(datetime_parse(node.value))
            date_conversion(node)
        elif isinstance(node, ast.Attribute) and node.attr == "quantize":
            call = parents.get(node)
            require(isinstance(call, ast.Call) and call.func is node and len(call.args) == 1 and
                    all(kw.arg == "rounding" for kw in call.keywords) and len(call.keywords) <= 1)
        elif isinstance(node, ast.Attribute) and node.attr == "pop":
            require(node in helper_operations and isinstance(parents.get(node), ast.Call) and not parents[node].args and not parents[node].keywords)
        elif isinstance(node, ast.Attribute) and node.attr in ("raw_decode", "issubset", "JSONDecoder"):
            call = parents.get(node)
            require(isinstance(call, ast.Call) and call.func is node and not call.keywords)
            require(len(call.args) == (0 if node.attr == "JSONDecoder" else 1))
            if node.attr == "JSONDecoder":
                require(module_name(node.value) == "json")
        elif isinstance(node, ast.Attribute) and node.attr == "join":
            call = next((item for item in nodes if isinstance(item, ast.Call) and item.func is node), None)
            require(call is not None and len(call.args) == 1 and not call.keywords)
        elif isinstance(node, ast.Attribute) and node.attr in ("encode", "hexdigest"):
            # Admit only direct UTF-8 encoding and hexadecimal digest calls.
            call = next((item for item in nodes if isinstance(item, ast.Call) and item.func is node), None)
            require(call is not None and not call.keywords)
            require(not call.args or (node.attr == "encode" and len(call.args) == 1 and
                    isinstance(call.args[0], ast.Constant) and call.args[0].value == "utf-8"))
        elif isinstance(node, ast.Attribute) and node.attr in ("isoformat", "strftime"):
            call = next((item for item in nodes if isinstance(item, ast.Call) and item.func is node), None)
            require(call is not None and not call.keywords)
            if node.attr == "isoformat":
                require(not call.args)
            else:
                require(len(call.args) == 1 and isinstance(call.args[0], ast.Constant) and
                        type(call.args[0].value) is str and len(call.args[0].value) <= 48 and DATE_FORMAT.fullmatch(call.args[0].value))
        elif isinstance(node, ast.Attribute):
            require(isinstance(node.ctx, ast.Load) and (node.attr in METHODS or node.attr in DATE_FIELDS or
                    node.attr in MODULES.get(module_name(node.value), {}) or
                    node.attr == "fromisoformat" and date_class(node.value)))
        elif isinstance(node, ast.Call):
            fn = node.func
            if isinstance(fn, ast.Name) and fn.id == "next":
                require(len(node.args) == 2 and not node.keywords and isinstance(node.args[0], ast.GeneratorExp))
            if isinstance(fn, ast.Name) and fn.id == "format":
                require(1 <= len(node.args) <= 2 and not node.keywords)
                if len(node.args) == 2:
                    spec = node.args[1]
                    require(isinstance(spec, ast.Constant) and type(spec.value) is str)
                    literal_format(ast.JoinedStr([spec]))
            if isinstance(fn, ast.Name) and bindings.get(fn.id) == ("json", "JSONDecoder"):
                require(not node.args and not node.keywords)
            if isinstance(fn, ast.Name) and fn.id == "isinstance":
                require(len(node.args) == 2 and not node.keywords)
                kinds = node.args[1].elts if isinstance(node.args[1], ast.Tuple) else [node.args[1]]
                require(kinds and all(isinstance(kind, ast.Name) and kind.id in
                                      ("bool", "int", "float", "str", "list", "tuple", "dict") for kind in kinds))
            if isinstance(fn, ast.Name) and fn.id in ("set", "frozenset"):
                require(not node.keywords and len(node.args) <= 1)
                require(not any(isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store) and n.id == fn.id or
                                isinstance(n, ast.arg) and n.arg == fn.id for n in nodes))
            if (isinstance(fn, ast.Name) and fn.id == "date") or (isinstance(fn, ast.Attribute) and fn.attr == "date"):
                require(not any(isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store) and n.id in ("date", "datetime") or
                                isinstance(n, ast.arg) and n.arg in ("date", "datetime") for n in nodes))
            constructor = isinstance(fn, ast.Name) and fn.id in DATA_ERRORS and any(
                isinstance(parent, ast.Raise) and parent.exc is node for parent in nodes)
            require(isinstance(fn, ast.Name) and (constructor or fn.id in functions or fn.id in DIRECT or bindings.get(fn.id, (None, None))[1] is not None) or isinstance(fn, ast.Attribute))
            require(all(name(kw.arg) for kw in node.keywords))
            if isinstance(fn, ast.Name) and fn.id == "open":
                path = source_path(node)
                require(source is None or source == path)
                source = path
        elif isinstance(node, ast.comprehension):
            require(not node.is_async)
        elif isinstance(node, ast.Lambda):
            require(len(node.args.args) == 1 and not any((node.args.vararg,node.args.kwarg,node.args.kwonlyargs,
                        node.args.defaults,node.args.posonlyargs)) and
                    any(isinstance(item, ast.keyword) and item.arg == "key" and item.value is node for item in nodes))
    tree.body = [entry for entry in tree.body if not isinstance(entry, (ast.Import, ast.ImportFrom))]
    tree = ast.fix_missing_locations(BoundedExpressions().visit(tree))
    restored = ast.Module(body=tree.body[:len(previous)], type_ignores=[])
    tree.body = tree.body[len(previous):]
    return tree, source, bindings, (restored, stored, current)
