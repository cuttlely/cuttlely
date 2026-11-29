"""CPython guest for data analysis. Wasmtime links this component with zero host imports."""
import ast
import decimal
import base64
import hashlib
import io
import json
import re
import sys
import textwrap
from collections import Counter
from datetime import date, datetime
from types import MappingProxyType, SimpleNamespace

import wit_world
from analysis_syntax import DATA_ERRORS, DATE_FIELDS, DATE_FORMAT, DATE_INPUT_FORMATS, LIMIT, MODULES, SAFE, inspect, require, state_parts
from data_rows import decimal_value, load_locals, store_locals, Unsupported

PREFIX = "@analysis:"


def bounded_range(*args):
    value = range(*args)
    require(len(value) <= 128)
    return value

def bounded_set(values=()):
    result = set()
    for count, value in enumerate(values, start=1):
        result.add(value)
        require(count <= 4096 and len(result) <= 128)
    return result

def bounded_frozen(values=()):
    return frozenset(bounded_set(values))

def format_scalar(value, conversion, spec):
    if type(value) is decimal.Decimal:
        decimal_value(value)  # Fixed-point formatting must not expand an unbounded exponent.
    else:
        require(type(value) in (int, float, str, bool, date, type(None)))
    if conversion != -1:
        value = {ord("a"): ascii, ord("r"): repr, ord("s"): str}[conversion](value)
    if type(value) is date and spec:
        require(DATE_FORMAT.fullmatch(spec))
        fields = {"Y": str(value.year), "y": f"{value.year % 100:02d}", "m": f"{value.month:02d}",
                  "d": f"{value.day:02d}", "j": f"{(value - date(value.year, 1, 1)).days + 1:03d}", "%": "%"}
        return re.sub(r"%([Yymdj%])", lambda match: fields[match[1]], spec)
    return format(value, spec)

def date_field(value, field):
    require(type(value) is date and field in DATE_FIELDS)
    return getattr(value, field)

def date_method(value, method, spec=None):
    require(type(value) is date)
    return value.isoformat() if method == "isoformat" else format_scalar(value, -1, spec)

def parse_date(constructor, value, spec):
    require((constructor is date or constructor is datetime) and spec in DATE_INPUT_FORMATS)
    if type(value) is not str:
        raise TypeError("date input must be text")
    # Match only the admitted numeric layouts. CPython's strptime relies on locale
    # and time initialization that the offline guest does not have.
    pattern = (re.escape(spec).replace("%Y", "(?P<year>[0-9]{4})")
               .replace("%m", "(?P<month>[0-9]{1,2})").replace("%d", "(?P<day>[0-9]{1,2})"))
    match = re.fullmatch(pattern, value) if len(value) <= 10 else None
    if match is None:
        raise ValueError("date does not match " + spec)
    return date(**{key: int(value) for key, value in match.groupdict().items()})

def data_power(base, exponent):
    require(type(exponent) is int and 0 <= exponent <= 32)
    if type(base) is decimal.Decimal:
        return decimal_value(decimal_value(base) ** exponent)
    require(type(base) is int and base.bit_length() <= 256)
    value = base ** exponent
    require(value.bit_length() <= 1024)
    return value


def quantize_amount(value, quantum, *, rounding=None):
    require(type(value) is decimal.Decimal and type(quantum) is decimal.Decimal and
            rounding in (None, decimal.ROUND_HALF_UP, decimal.ROUND_HALF_DOWN, decimal.ROUND_HALF_EVEN))
    return decimal_value(decimal_value(value).quantize(decimal_value(quantum), rounding=rounding))


def wrap_text(text, width=70):
    require(type(text) is str and len(text) <= LIMIT and type(width) is int and width <= 1024)
    return textwrap.wrap(text, width)


def join_text(separator, values):
    require(type(separator) is str and type(values) in (list, tuple))
    require(len(values) <= LIMIT and all(type(value) is str for value in values))
    require(sum(map(len, values)) + max(0, len(values)-1) * len(separator) <= 65536)
    return separator.join(values)


def process(req):
    tree, source, bindings, (restored, prior_helpers, new_helpers) = inspect(req["code"], req.get("checkpoint"))
    if req["action"] == "validate":
        return {"valid": True, **({"source": source} if source else {})}
    require(req["action"] == "run" and not req.get("inlineTotal") and source == req.get("source"))
    _, checkpoint, _ = state_parts(req.get("checkpoint"))
    scope = load_locals(checkpoint)
    imports = {}
    declarations = []
    for key, (module, symbol) in bindings.items():
        if module == "decimal":
            api = {**MODULES[module], "Decimal": decimal_value}
            imports[key] = SimpleNamespace(**api) if symbol is None else api[symbol]
        elif module == "textwrap":
            imports[key] = SimpleNamespace(wrap=wrap_text) if symbol is None else wrap_text
        else:
            imports[key] = sys.modules[module] if symbol is None else MODULES[module][symbol]
        entry = [module, symbol]
        if key != (symbol or module):
            entry.append(key)
        declarations.append(entry)
    parts = []
    nbytes = 0
    def capture(*values, sep=" ", end="\n"):
        nonlocal nbytes
        require(type(sep) is str and type(end) is str)
        line = sep.join(str(v) for v in values) + end
        nbytes += len(line.encode())
        require(nbytes <= LIMIT)
        parts.append(line)
    def input_stream(path, mode="r", *, encoding="utf-8", newline=None):
        require(source is not None and path == source and mode in ("r", "rt"))
        data = base64.b64decode(req["data"], validate=True)
        require(len(data) <= 65536)
        return io.StringIO(data.decode(encoding), newline=newline)
    remaining = LIMIT
    def step():
        nonlocal remaining
        remaining -= 1
        require(remaining >= 0)
    def enter_depth(value):
        require(type(value) is int and value >= 0)
        step()
    def emit(value):
        step()
        return value
    helpers = {**SAFE, "__power": data_power, "__quantize": quantize_amount, "format": lambda value, spec="": format_scalar(value, -1, spec),
               "__step": step, "__enter_depth": enter_depth, "__emit": emit, **DATA_ERRORS, "print": capture, "open": input_stream, "range": bounded_range,
               "set": bounded_set, "__bounded_set": bounded_set, "frozenset": bounded_frozen, "__format_scalar": format_scalar,
               "__join_text": join_text, "__date_field": date_field, "__date_method": date_method, "__parse_date": parse_date}
    # Data from the original row evaluator may have been named like a newly
    # introduced builtin. Refuse a shadowed constructor only if this cell calls it.
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in ("set", "frozenset"):
            require(node.func.id not in scope)
    scope.update(imports)
    scope["__builtins__"] = MappingProxyType(helpers)
    # Recreate declared functions only in this guest, with its current verified imports.
    # A throw before a redefinition must keep the previous definition, as in Python.
    if restored.body:
        exec(compile(restored, "<analysis-helpers>", "exec"), scope)
    previous_objects = {key: scope[key] for key in prior_helpers}
    error = None
    try:
        # Only the inspected tree reaches CPython, inside the component with no linked host functions.
        exec(compile(tree, "<analysis>", "exec"), scope)
    except tuple(DATA_ERRORS.values()) as ex:
        error = f"{type(ex).__name__}: {ex}"
    result = {"output":"".join(parts)}
    if error:
        result["error"] = error
    if "checkpoint" in req:
        definitions = {}
        for key in prior_helpers.keys() | new_helpers.keys():
            value = scope.get(key)
            if key in previous_objects and value is previous_objects[key]:
                definitions[key] = prior_helpers[key]
            elif key in new_helpers and type(value) is type(process):
                definitions[key] = new_helpers[key]
        values = {k:v for k,v in scope.items() if k != "__builtins__" and k not in imports and k not in definitions}
        stored = store_locals(values)
        packed = PREFIX + json.dumps([declarations, stored] + ([definitions] if definitions else []),separators=(",",":")) if isinstance(stored,str) else ""
        result["checkpoint"] = packed if packed and len(packed.encode()) <= 65536 else False
    return result

class WitWorld(wit_world.WitWorld):
    def execute(self, request):
        try:
            require(len(request) <= 196608)
            return json.dumps(process(json.loads(request)), allow_nan=False, separators=(",",":"))
        except (Unsupported, SyntaxError, UnicodeError, RecursionError):
            return '{"unsupported":true}'

# Initialize CPython's deferred codecs/AST/JSON dependencies only while assembling the component.
hashlib.sha256("analysis".encode("utf-8")).hexdigest()
Counter({"first": 3, "second": 2}).most_common(1)
WitWorld().execute(json.dumps({"action":"run","code":"from statistics import median\nprint(median([1, 3]))","checkpoint":""}))
