"""Offline, text-and-table ReportLab playbooks. This component has no host imports."""
import ast
import base64
import html
import io
import json
import re
from html.parser import HTMLParser
from pathlib import PurePosixPath
from types import SimpleNamespace
from urllib.parse import urlsplit

from reportlab import rl_config
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter, A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfgen.canvas import Canvas
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, KeepTogether, PageBreak
import wit_world

MAX_PDF = 256 * 1024
NAME = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9._ -]{0,87}\.pdf", re.I)
rl_config.invariant = 1


class Refused(ValueError):
    pass


def need(condition):
    if not condition:
        raise Refused()


class SafeText(HTMLParser):
    """Stored URLs from the report arguments are the only active PDF annotation."""
    def __init__(self, allowed):
        super().__init__()
        self.allowed = allowed

    def handle_starttag(self, tag, attrs):
        if tag in ("a", "link"):
            need(len(attrs) == 1 and attrs[0][0] == "href" and attrs[0][1] in self.allowed)
        else:
            need(tag in ("br", "b", "i", "strong", "em") and not attrs)

    def handle_endtag(self, tag):
        need(tag in ("a", "link", "br", "b", "i", "strong", "em"))

    def handle_decl(self, value):
        raise Refused()

    def handle_pi(self, value):
        raise Refused()


def checked_url(value):
    need(type(value) is str and 1 <= len(value) <= 1024 and not re.search(r'[\x00-\x20\x7f<>"\\]', value))
    url = urlsplit(value)
    need(url.scheme in ("http", "https") and url.hostname and not url.username and not url.password)
    return value


def text(value, maximum):
    need(type(value) is str and len(value) <= maximum and not re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", value))
    return value


def request_arguments(args):
    need(type(args) is dict and {"name","title","blocks"} <= args.keys() <= {"name","title","blocks","pageLimit","subtitle","references"})
    name = args["name"]
    need(type(name) is str and NAME.fullmatch(name) and ".." not in name)
    title = text(args["title"], 240)
    subtitle = text(args.get("subtitle",""), 600)
    pages = args.get("pageLimit")
    need(title.strip() and (pages is None or type(pages) is int and 1 <= pages <= 20))
    refs = args.get("references", [])
    need(type(refs) is list and len(refs) <= 16)
    refs = [checked_url(v) for v in refs]
    blocks = args["blocks"]
    need(type(blocks) is list and 1 <= len(blocks) <= 128)
    nodes = 0
    sections = []
    for row in blocks:
        need(type(row) is list and len(row) == 2 and type(row[0]) is str)
        kind, value = row
        if kind == "table":
            need(type(value) is list and len(value) == 2)
            headers, body = value
            need(type(headers) is list and 1 <= len(headers) <= 10 and type(body) is list and len(body) <= 128)
            for cells in [headers, *body]:
                need(type(cells) is list and len(cells) == len(headers))
                for val in cells: text(val, 512)
            nodes += len(headers) * (len(body)+1)
        else:
            need(kind in ("h","p","bullet"))
            text(value, 4096)
            nodes += 1
        sections.append((kind, value))
    need(nodes <= 768 and len(json.dumps(args,ensure_ascii=False).encode()) <= 32768)
    return name,title,sections,pages,subtitle,refs


class Output:
    """One virtual directory, one anonymous writer and one destination, all in RAM."""
    def __init__(self,name):
        self.name = name
        self.draft = None
        self.final = None
        self.rendered = None
        sink = self

        class VirtualPath(PurePosixPath):
            def is_dir(self): return str(self) == "/output"
            def exists(self):
                return self.is_dir() or (str(self) == "/output/.pending" and sink.draft is not None)
            def unlink(self):
                need(str(self) == "/output/.pending")
                sink.draft = None

        self.path = VirtualPath

    def tempfile(self, *, dir, prefix="", suffix="", delete=False):
        need(str(dir) == "/output" and delete is False and self.draft is None)
        sink = self

        class Draft:
            name = "/output/.pending"
            def __enter__(self): return self
            def __exit__(self, *args): return False
            def write(self, value):
                need(type(value) is bytes and 0 < len(value) <= MAX_PDF and sink.draft is None and value == sink.rendered)
                sink.draft = value
                return len(value)
        return Draft()

    def replace(self, old, new):
        need(str(old) == "/output/.pending" and str(new) == "/output/"+self.name and self.draft is not None and self.final is None)
        self.final, self.draft = self.draft, None


ATTRS = set("BytesIO NamedTemporaryFile replace name is_absolute is_dir exists unlink fromkeys lower upper endswith startswith scheme netloc username password HexColor showPage append extend setStyle saveState setFillColor setStrokeColor setFont rect line drawString drawRightString drawCentredString restoreState page build getvalue write".split())
ALLOWED_NODES = set("Module Import ImportFrom alias FunctionDef arguments arg ClassDef Expr Constant Name Load Store Assign AugAssign Return Raise With withitem If Try For Continue Compare Is IsNot Eq NotEq Gt GtE Lt LtE In NotIn Call keyword Attribute Tuple List Dict ListComp GeneratorExp comprehension Subscript Slice UnaryOp USub UAdd Not BoolOp And Or BinOp Mult Add Sub Div IfExp".split())
BASIC = {v.__name__:v for v in (list,dict,tuple,len,max,min,str,int,float,type,chr,super,any,all,isinstance,enumerate,zip,ValueError)}
PUBLIC = {"html":{"escape":html.escape},"urllib.parse":{"urlsplit":urlsplit},"reportlab.pdfgen.canvas":{"Canvas":Canvas},
          "reportlab.lib":{"colors":SimpleNamespace(HexColor=colors.HexColor)},"reportlab.lib.styles":{"ParagraphStyle":ParagraphStyle},
          "reportlab.lib.pagesizes":{"letter":letter,"A4":A4}}


def admit(source, output, refs):
    need(type(source) is str and len(source.encode()) <= 24576)
    tree=ast.parse(source)
    nodes=list(ast.walk(tree))
    need(len(nodes) <= 2700 and all(type(n).__name__ in ALLOWED_NODES for n in nodes))
    tops=[n for n in tree.body if isinstance(n,ast.FunctionDef)]
    need(len(tops)==1 and all(isinstance(n,(ast.FunctionDef,ast.Import,ast.ImportFrom)) or
         isinstance(n,ast.Expr) and isinstance(n.value,ast.Constant) and type(n.value.value) is str for n in tree.body))
    entry=tops[0]
    need(len(entry.args.args)==7 and len(entry.args.defaults)==3)
    def paragraph(value, style):
        need(type(value) is str and len(value)<=8192)
        guard=SafeText(refs);guard.feed(value);guard.close()
        return Paragraph(value,style)
    def document(stream, **style):
        need(type(stream) is io.BytesIO)
        doc = SimpleDocTemplate(stream, **style)
        def build(story, **options):
            need(type(story) is list and len(story) <= 300)
            doc.build(story, **options)
            payload = stream.getvalue()
            need(0 < len(payload) <= MAX_PDF)
            output.rendered = payload
        return SimpleNamespace(build=build)
    scope={"__name__":"report_playbook","__builtins__":{**BASIC,"__build_class__":__build_class__}}
    imports={**PUBLIC,"pathlib":{"Path":output.path},"reportlab.platypus":{"SimpleDocTemplate":document,
             "Paragraph":paragraph,"Spacer":Spacer,"Table":Table,"TableStyle":TableStyle,"KeepTogether":KeepTogether,"PageBreak":PageBreak}}
    modules={"io":SimpleNamespace(BytesIO=io.BytesIO),"os":SimpleNamespace(replace=output.replace),
             "tempfile":SimpleNamespace(NamedTemporaryFile=output.tempfile)}
    seen = set()
    for node in tree.body:
        if isinstance(node,ast.Import):
            for a in node.names:
                need(a.name in modules); scope[a.asname or a.name]=modules[a.name]
        if isinstance(node,ast.ImportFrom):
            need(node.level==0 and node.module in imports)
            for a in node.names:
                need(a.name in imports[node.module]);scope[a.asname or a.name]=imports[node.module][a.name];seen.add((node.module,a.name))
    need(("reportlab.platypus","SimpleDocTemplate") in seen and ("reportlab.platypus","Paragraph") in seen)
    functions={n.name for n in nodes if isinstance(n,ast.FunctionDef)}
    for n in nodes:
        if isinstance(n,(ast.Import,ast.ImportFrom)):need(n in tree.body)
        if isinstance(n,ast.Name):need(not n.id.startswith("__"))
        if isinstance(n,ast.arg):need(not n.arg.startswith("__"))
        if isinstance(n,ast.Attribute):need(n.attr in ATTRS and isinstance(n.ctx,ast.Load))
        if isinstance(n,ast.keyword):need(n.arg and not n.arg.startswith("_"))
        if isinstance(n,(ast.FunctionDef,ast.ClassDef)):need(not n.decorator_list and not n.name.startswith("_"))
        if isinstance(n,ast.FunctionDef):need(not n.args.vararg and not n.args.kwarg and not n.returns)
        if isinstance(n,ast.ClassDef):
            need(len(n.bases)==1 and isinstance(n.bases[0],ast.Name) and scope.get(n.bases[0].id) is Canvas and
                 not n.keywords and len(n.body)==1 and isinstance(n.body[0],ast.FunctionDef) and n.body[0].name=="showPage")
        if isinstance(n,ast.Call):
            need(isinstance(n.func,(ast.Name,ast.Attribute)))
            if isinstance(n.func,ast.Name):
                need(n.func.id in set(BASIC)|set(scope)|functions)
                if n.func.id=="type":need(len(n.args)==1 and not n.keywords)
                if n.func.id=="super":need(not n.args and not n.keywords)
    tree.body=[entry]
    # This code is executed only inside a fuel-metered component with no linked host imports.
    exec(compile(tree,"<published-pdf-playbook>","exec"),scope)
    return scope[entry.name]


def process(req):
    args=request_arguments(req["arguments"])
    name,title,blocks,limit,subtitle,refs=args
    out=Output(name)
    build=admit(req["source"],out,refs)
    info=build("/output",name,title,blocks,limit,subtitle,refs)
    body=out.final
    need(type(info) is dict and info.get("name")==name and body and body.startswith(b"%PDF-") and
         b"%%EOF" in body[-1024:] and info.get("bytes")==len(body))
    pages=info.get("pages")
    need(type(pages) is int and 1 <= pages <= (limit or 20))
    return {"pdf":base64.b64encode(body).decode("ascii"),"pages":pages}


class WitWorld(wit_world.WitWorld):
    def execute(self, request: str) -> str:
        try:
            need(len(request)<=98304)
            return json.dumps(process(json.loads(request)),separators=(",",":"))
        except Exception:
            return '{"unsupported":true}'


# Populate the pure-Python renderer's deferred imports/font metrics at component build time.
# The text-only profile never loads images, custom fonts, external resources or system entropy.
def preinitialize():
    # Prime standard Symbol fallback glyphs before the component loses runtime host imports.
    pdf=SimpleDocTemplate(io.BytesIO(),pagesize=letter,invariant=1)
    pdf.build([Paragraph("Ready → ≥",ParagraphStyle("normal")),Table([["Key","Value"],["A","1"]])])
    from html import unescape
    unescape("A &amp; B")
    urlsplit("https://example.org/")
preinitialize()
