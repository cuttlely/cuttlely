"""Render a verified aggregate table. The payload cannot supply a path, template or executable."""

import ast
import base64
from datetime import date
from decimal import Decimal
import io
import json
import mimetypes
import os
import re
import sys
import zipfile
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
FORMATS = ("pdf", "docx", "xlsx", "pptx")
ASSETS = Path(os.environ.get("CUTTLELY_NATIVE_REPORT_ASSETS", "/opt/cuttlely-report-assets")).resolve()
sys.path[:0] = [str(HERE), str(HERE.parents[1] / "presets" / "assets"), str(ASSETS)]
from confine import confine


class ReportError(ValueError):
    """An operator-safe explanation without private input values."""


def checked(record):
    # A server-authorized SQL projection has its own two columns. It carries neither
    # a synthetic CSV aggregate nor a filename, caption, layout or arbitrary XML.
    if isinstance(record, dict) and set(record) == {"formats", "headers", "rows"}:
        formats, headers, rows = record["formats"], record["headers"], record["rows"]
        if (not isinstance(formats, list) or not 1 <= len(formats) <= len(FORMATS) or
                any(f not in FORMATS for f in formats) or len(set(formats)) != len(formats) or not isinstance(headers, list) or len(headers) != 2 or
                any(not isinstance(c, str) or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,62}", c) for c in headers) or
                headers[0] == headers[1] or not isinstance(rows, list) or not 1 <= len(rows) <= 100):
            raise ValueError
        for row in rows:
            if (not isinstance(row, list) or len(row) != 2 or not isinstance(row[0], str) or
                    not row[0].strip() or len(row[0]) > 200 or any(ord(c) < 32 or ord(c) == 127 for c in row[0]) or
                    not isinstance(row[1], str) or not re.fullmatch(r"0|[1-9][0-9]{0,18}", row[1])):
                raise ValueError
        return formats, [headers, *rows]
    if not isinstance(record, dict) or set(record) not in (
        {"formats", "metric", "rows"}, {"formats", "metric", "rows", "workbookLayout"},
        {"formats", "metric", "rows", "workbookCell"}, {"formats", "metric", "rows", "documentCell"},
        {"formats", "metric", "rows", "documentCell", "documentImage"}
    ):
        raise ValueError
    formats, metric, rows = record["formats"], record["metric"], record["rows"]
    if (not isinstance(formats, list) or not 1 <= len(formats) <= 3 or
            any(x not in FORMATS for x in formats) or len(set(formats)) != len(formats)):
        raise ValueError
    if "workbookLayout" in record and (record["workbookLayout"] != "groups" or "xlsx" not in formats):
        raise ValueError
    if "workbookCell" in record and (formats != ["xlsx"] or not isinstance(record["workbookCell"], str) or len(record["workbookCell"]) > 32000):
        raise ValueError
    if "documentCell" in record and (formats != ["docx"] or not isinstance(record["documentCell"], str) or len(record["documentCell"]) > 32000):
        raise ValueError
    if not isinstance(metric, str) or not 1 <= len(metric) <= 750 or not isinstance(rows, list) or not 1 <= len(rows) <= 250:
        raise ValueError
    table = [["Group", "Source rows", "Included", metric]]
    for row in rows:
        if not isinstance(row, list) or len(row) != 4:
            raise ValueError
        group, source, count, value = row
        if not isinstance(group, str) or len(group) > 750:
            raise ValueError
        if type(source) is not int or type(count) is not int or not 0 <= count <= source <= 50000:
            raise ValueError
        if value is not None and (not isinstance(value, str) or not re.fullmatch(r"-?\d{1,24}(?:\.\d{1,8})?", value, flags=re.ASCII)):
            raise ValueError
        table.append([group, source, count, "" if value is None else value])
    return formats, table


def pdf_layout(table):
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont

    fonts = ("ReportRegular", "ReportBold")
    font_dir = Path("/usr/share/fonts/truetype/dejavu")
    for name, filename in zip(fonts, ("DejaVuSans.ttf", "DejaVuSans-Bold.ttf")):
        font = TTFont(name, str(font_dir / filename))
        pdfmetrics.registerFont(font)
    # Return a clear failure if this fixed font cannot draw a supplied label.
    for index, row in enumerate(table):
        glyphs = pdfmetrics.getFont(fonts[1] if index == 0 else fonts[0]).face.charToGlyph
        if any(not glyphs.get(ord(char)) for value in row for char in str(value)):
            raise ReportError("The PDF font cannot display a label. Request the workbook or document format.")
    return {"font_pair": fonts, "table_widths": (300, 162) if len(table[0]) == 2 else (120, 63, 62, 217)}


def pptx_table(destination, table):
    from math import ceil
    from unicodedata import east_asian_width

    from cuttlely_assets import PALETTE
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.util import Inches, Pt

    deck = Presentation()
    deck.slide_width, deck.slide_height = Inches(13.33), Inches(7.5)
    widths = [8.0, 4.3] if len(table[0]) == 2 else [5.2, 1.6, 1.6, 3.9]

    # Reserve room for the widest glyphs and for ordinary word wrapping in PowerPoint.
    def row_height(row):
        lines = 1
        for value, width in zip(row, widths):
            units = sum(2 if east_asian_width(c) in ("W", "F") else 1 for c in str(value))
            lines = max(lines, ceil(units / int((width - 0.2) * 5.5)))
        return max(0.40, 0.11 + 0.24 * lines)

    header = table[0]
    header_height = row_height(header)
    available = 6.25
    pages = []
    remaining = 0
    for values in table[1:]:
        height = row_height(values)
        if height + header_height > available:
            raise ReportError("A table row is too long for a slide. Request the workbook or Word format.")
        if height > remaining:
            pages.append([(header, header_height)])
            remaining = available - header_height
        pages[-1].append((values, height))
        remaining -= height

    for page in pages:
        slide = deck.slides.add_slide(deck.slide_layouts[6])
        title = slide.shapes.add_textbox(Inches(0.5), Inches(0.18), Inches(12.3), Inches(0.52))
        title.text = "Verified database report" if len(table[0]) == 2 else "CSV analysis"
        title_font = title.text_frame.paragraphs[0].font
        title_font.size = Pt(26)
        title_font.color.rgb = RGBColor.from_string(PALETTE["ink"].lstrip("#"))
        grid = slide.shapes.add_table(len(page), len(widths), Inches(0.5), Inches(0.9),
                                      Inches(sum(widths)), Inches(sum(h for _, h in page))).table
        for col, size in zip(grid.columns, widths):
            col.width = Inches(size)
        for i, (values, height) in enumerate(page):
            grid.rows[i].height = Inches(height)
            for j, value in enumerate(values):
                cell = grid.cell(i, j)
                cell.text = str(value)
                cell.margin_left = cell.margin_right = Inches(0.08)
                cell.margin_top = cell.margin_bottom = Inches(0.03)
                cell.fill.solid()
                background = "accent" if i == 0 else ("surface" if i % 2 else "paper")
                cell.fill.fore_color.rgb = RGBColor.from_string(PALETTE[background].lstrip("#"))
                cell.text_frame.word_wrap = True
                for paragraph in cell.text_frame.paragraphs:
                    paragraph.font.name = "DejaVu Sans"
                    paragraph.font.size = Pt(13)
                    paragraph.font.bold = i == 0
                    color = PALETTE["paper"] if i == 0 else PALETTE["ink"]
                    paragraph.font.color.rgb = RGBColor.from_string(color.lstrip("#"))
    deck.save(destination)


def verified_pdf_pages(body):
    # Only the isolated report writer's own bytes reach this parser.
    from pypdf import PdfReader
    from pypdf.errors import PyPdfError

    try:
        reader = PdfReader(io.BytesIO(body), strict=True)
        if reader.is_encrypted or not 0 < len(reader.pages) <= 512:
            raise ValueError
        for page in reader.pages:
            contents = page.get_contents()
            if contents is None or not contents.get_data():
                raise ValueError
        return len(reader.pages)
    except (PyPdfError, KeyError, TypeError, ValueError, OSError, zlib.error) as error:
        raise ReportError("The generated PDF failed its integrity check.") from error


def verify_office_document(body):
    # Inspect only bytes emitted by this turn's fixed renderer. Nothing is extracted.
    message = "The generated Office document failed its integrity check."
    try:
        with zipfile.ZipFile(io.BytesIO(body)) as archive:
            parts = archive.infolist()
            if (not parts or len(parts) > 10000 or sum(part.file_size for part in parts) > 32 * 1024**2
                    or len({part.filename for part in parts}) != len(parts)
                    or any(part.flag_bits & 1 or part.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
                           for part in parts)):
                raise ReportError(message)
            if archive.testzip() is not None:
                raise ReportError(message)
    except (zipfile.BadZipFile, EOFError, zlib.error) as error:
        raise ReportError(message) from error


def excel_value(text):
    """Store as a spreadsheet number only when it round-trips at Excel precision."""
    if not text:
        return None
    value = Decimal(text)
    number = float(value)
    if Decimal(format(number, ".15g")) == value:
        return int(value) if value == value.to_integral_value() else number
    return text


def write_workbook(path, header, sheets):
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    workbook = Workbook()
    workbook.remove(workbook.active)

    def write_sheet(title, content):
        sheet = workbook.create_sheet(title)
        for index, values in enumerate([header, *content], 1):
            sheet.append(values)
            for cell in sheet[index]:
                if isinstance(cell.value, str):
                    cell.data_type = "s"
                if index == 1:
                    cell.font = Font(bold=True, color="FFFFFF", name="Arial")
                    cell.fill = PatternFill("solid", fgColor="244363")
                    cell.alignment = Alignment(vertical="center")
                elif index % 2 == 0:
                    cell.fill = PatternFill("solid", fgColor="EBF1F7")
        for column in range(1, len(header) + 1):
            width = max(len(str(sheet.cell(row, column).value or "")) for row in range(1, sheet.max_row + 1))
            sheet.column_dimensions[get_column_letter(column)].width = min(60, width + 2)
        sheet.freeze_panes = "A2"
        sheet.auto_filter.ref = sheet.dimensions

    for title, content in sheets:
        write_sheet(title, content)
    try:
        workbook.save(path)
    finally:
        workbook.close()


def typed_rows(rows):
    return [[group, seen, included, excel_value(value)] for group, seen, included, value in rows]


def grouped_workbook(path, table):
    if len(table) > 33:
        raise ReportError("Use the single-sheet workbook for more than 32 groups.")
    used = {"analysis", "history"}
    header, *rows = table
    rows = typed_rows(rows)
    sheets = [("Analysis", rows)]
    for row in rows:
        stem = re.sub(r"[\\/*?:\[\]\x00-\x1f]", " ", row[0]).strip(" '")[:31].rstrip(" '") or "Group"
        title = stem
        index = 2
        while title.casefold() in used:
            suffix = " " + str(index)
            title = stem[:31 - len(suffix)].rstrip(" '") + suffix
            index += 1
        used.add(title.casefold())
        sheets.append((title, [row]))
    write_workbook(path, header, sheets)


def saved_office_arguments(code, helper, extension, count, deny):
    # Match data declarations and one exact call. The model never runs Python here.
    try:
        statements = ast.parse(code).body
        if len(statements) not in (1, 2, 3):
            raise deny
        bindings = {}
        filename = None
        data = None
        output_variable = None
        for node in statements:
            assignment = isinstance(node, ast.Assign)
            target = node.targets[0] if assignment and len(node.targets) == 1 else None
            if assignment and not isinstance(target, ast.Name):
                raise deny
            value = node.value if isinstance(node, (ast.Assign, ast.Expr)) else None
            if isinstance(value, ast.Call) and isinstance(value.func, ast.Name) and value.func.id == "print" and not assignment:
                if len(value.args) != 1 or value.keywords:
                    raise deny
                printed = value.args[0]
                if isinstance(printed, ast.Name) and filename and printed.id == output_variable:
                    continue
                value = printed
            if isinstance(value, ast.Call) and isinstance(value.func, ast.Name) and value.func.id == helper:
                if filename is not None or len(value.args) != count or value.keywords:
                    raise deny
                filename = ast.literal_eval(value.args[0])
                data = [bindings[arg.id] if isinstance(arg, ast.Name) else ast.literal_eval(arg) for arg in value.args[1:]]
                output_variable = target.id if target is not None else None
            elif filename is None and target is not None and not bindings:
                bindings[target.id] = ast.literal_eval(value)
            else:
                raise deny
    except (KeyError, RecursionError, SyntaxError, TypeError, ValueError) as error:
        raise deny from error

    if not isinstance(filename, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 _-]{0,59}\." + extension, filename, flags=re.I):
        raise deny
    return filename, data


def report_key(row, deny):
    if type(row) not in (list, tuple) or len(row) != 4 or type(row[0]) is not str or type(row[1]) is not int or type(row[2]) is not int:
        raise deny
    value = row[3]
    if value in (None, ""):
        value = None
    elif type(value) in (int, float, str) and re.fullmatch(r"-?\d{1,24}(?:\.\d{1,8})?", str(value), flags=re.ASCII):
        value = Decimal(str(value))
    else:
        raise deny
    return (*row[:3], value)


def saved_workbook_call(code, table):
    deny = ReportError("Use only the requested workbook and its verified report rows.")
    filename, (data,) = saved_office_arguments(code, "make_xlsx", "xlsx", 2, deny)
    if type(data) is not dict or not 1 <= len(data) <= 32:
        raise deny
    header, *rows = table
    canonical = {(g, s, c, Decimal(v) if v else None): parsed for (g, s, c, v), parsed in zip(rows, typed_rows(rows))}
    coverage = set()
    taken = {"history"}
    result = []
    remaining = 500
    for name, sheet in data.items():
        if not isinstance(name, str) or not 1 <= len(name) <= 31 or name != name.strip(" '") or re.search(r"[\\/*?:\[\]\x00-\x1f]", name) or name.casefold() in taken:
            raise deny
        taken.add(name.casefold())
        if type(sheet) not in (list, tuple) or len(sheet) != 2 or type(sheet[0]) not in (list, tuple) or list(sheet[0]) != header:
            raise deny
        content = sheet[1]
        if type(content) not in (list, tuple) or not 1 <= len(content) <= remaining:
            raise deny
        remaining -= len(content)
        current = []
        seen = set()
        for row in content:
            key = report_key(row, deny)
            if key not in canonical or key in seen:
                raise deny
            seen.add(key)
            current.append(canonical[key])
        coverage.update(seen)
        result.append((name, current))
    if coverage != set(canonical):
        raise deny
    return filename, result


def saved_word_call(path, code, table, image):
    from docx import Document
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Inches, Pt, RGBColor

    deny = ReportError("Use the assigned Word helper with the verified report rows.")
    filename, (title, subtitle, sections) = saved_office_arguments(code, "make_docx", "docx", 4, deny)

    def text(value, size):
        if type(value) is not str or len(value) > size or any(ord(c) < 32 and c not in "\t\n" for c in value):
            raise deny
        return value

    if type(sections) not in (list, tuple) or not 1 <= len(sections) <= 32 or not text(title, 250).strip():
        raise deny
    text(subtitle, 250)
    header, *rows = table
    canonical = {report_key(row, deny): row for row in rows}
    prepared, coverage = [], set()
    pictured = False
    remaining = 500
    for section in sections:
        if type(section) not in (list, tuple) or len(section) != 2:
            raise deny
        kind, entry = section
        if kind in ("h", "p"):
            prepared.append((kind, text(entry, 2000)))
            continue
        if kind == "img":
            if pictured or type(image) is not dict or set(image) != {"name", "base64"} or entry not in (image["name"], "chart.png"):
                raise deny
            encoded = image["base64"]
            if type(encoded) is not str or len(encoded) > 4 * ((256 * 1024 + 2) // 3):
                raise deny
            try:
                pixels = base64.b64decode(encoded, validate=True)
            except ValueError as error:
                raise deny from error
            if not pixels.startswith(b"\x89PNG\r\n\x1a\n") or len(pixels) > 256 * 1024:
                raise deny
            prepared.append((kind, pixels))
            pictured = True
            continue
        if kind != "table" or type(entry) not in (list, tuple) or len(entry) != 2:
            raise deny
        columns, content = entry
        if type(columns) not in (list, tuple) or list(columns) != header or type(content) not in (list, tuple) or not 1 <= len(content) <= remaining:
            raise deny
        remaining -= len(content)
        keys = [report_key(row, deny) for row in content]
        if any(key not in canonical for key in keys) or len(set(keys)) != len(keys):
            raise deny
        coverage.update(keys)
        prepared.append((kind, [header, *(canonical[key] for key in keys)]))
    if coverage != set(canonical):
        raise deny

    def cover_line(value, style, size, color):
        p = document.add_paragraph(value, style=style)
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        for run in p.runs:
            run.font.size = Pt(size)
            run.font.color.rgb = RGBColor.from_string(color)

    def fill(cell, color):
        shd = OxmlElement("w:shd")
        shd.set(qn("w:fill"), color)
        cell._tc.get_or_add_tcPr().append(shd)

    document = Document()
    for _ in range(8):
        document.add_paragraph()
    cover_line(title, "Title", 34, "1D3048")
    cover_line(subtitle, None, 15, "244363")
    today = date.today()
    cover_line(f"{today:%B} {today.day}, {today.year}", None, 11, "475569")
    document.add_page_break()
    for kind, content in prepared:
        if kind == "h":
            document.add_heading(content, level=1)
        elif kind == "p":
            document.add_paragraph(content)
        elif kind == "img":
            document.add_picture(io.BytesIO(content), width=Inches(6.3))
        else:
            grid = document.add_table(rows=0, cols=len(header))
            grid.style = "Table Grid"
            for index, values in enumerate(content):
                for cell, value in zip(grid.add_row().cells, values):
                    cell.text = str(value)
                    if index == 0:
                        fill(cell, "244363")
                        for run in cell.paragraphs[0].runs:
                            run.bold = True
                            run.font.color.rgb = RGBColor.from_string("FFFFFF")
                    elif index % 2 == 0:
                        fill(cell, "EBF1F7")
            document.add_paragraph()
    document.save(path)
    return filename


def main():
    record = sys.stdin.buffer.read(512 * 1024 + 1)
    if len(record) > 512 * 1024:
        raise ValueError
    record = json.loads(record)
    formats, table = checked(record)
    title = "Verified query results" if "headers" in record else "CSV analysis"
    if not ASSETS.is_dir():
        raise ImportError
    confine(Path.cwd(), None, None)
    # The workbook writer uses MIME defaults; keep the system MIME registry outside the worker.
    mimetypes.knownfiles = []
    mimetypes.init()
    import cuttlely_assets as kit

    results = {}
    pdf_pages = None
    workbook_name = None
    document_name = None
    for fmt in formats:
        destination = Path.cwd() / ("report." + fmt)
        if fmt == "pdf":
            kit.pdf_report(destination, title, [kit.Table(table)], **pdf_layout(table))
        elif fmt == "docx" and "documentCell" in record:
            document_name = saved_word_call(destination, record["documentCell"], table, record.get("documentImage"))
        elif fmt == "docx":
            kit.docx_report(destination, title, [kit.Table(table)])
        elif fmt == "pptx":
            pptx_table(destination, table)
        elif "workbookCell" in record:
            workbook_name, sheets = saved_workbook_call(record["workbookCell"], table)
            write_workbook(destination, table[0], sheets)
        elif record.get("workbookLayout") == "groups":
            grouped_workbook(destination, table)
        else:
            kit.xlsx_table(destination, table, sheet="Analysis", literal_text=True, auto_filter=True)
        if not 0 < destination.stat().st_size <= 10 * 1024**2:
            raise ReportError("The document exceeds the attachment limit.")
        body = destination.read_bytes()
        if fmt == "pdf":
            pdf_pages = verified_pdf_pages(body)
        else:
            verify_office_document(body)
        results[fmt] = base64.b64encode(body).decode("ascii")
    packet = {"documents": results}
    if document_name is not None:
        packet["documentName"] = document_name
    if workbook_name is not None:
        packet["workbookName"] = workbook_name
    if pdf_pages is not None:
        packet["pdfPages"] = pdf_pages
    print(json.dumps(packet))


if __name__ == "__main__":
    try:
        main()
    except (ImportError, OSError):
        print(json.dumps({"error": "The restricted report renderer or its fonts are unavailable on this deployment."}))
    except ReportError as error:
        print(json.dumps({"error": str(error)}))
    except (TypeError, ValueError):
        print(json.dumps({"error": "The aggregate table could not be rendered."}))
