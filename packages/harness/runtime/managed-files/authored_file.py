"""Typed file authoring; fixed code only, with no network or host writes."""

import base64
import csv
import io
import json
import mimetypes
import os
from pathlib import Path
import re
import sys
import textwrap

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), os.environ.get("CUTTLELY_NATIVE_REPORT_ASSETS", "/opt/cuttlely-report-assets")]
from confine import confine


def text(value):
    return isinstance(value, str) and len(value) <= 4096 and not re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", value)


def checked(record):
    if not isinstance(record, dict) or set(record) != {"format", "title", "blocks"}:
        raise ValueError
    fmt, title, blocks = record["format"], record["title"], record["blocks"]
    if fmt not in ("docx", "xlsx", "pptx", "csv", "png") or not text(title) or not title.strip() or len(title) > 240:
        raise ValueError
    if not isinstance(blocks, list) or not 1 <= len(blocks) <= 128:
        raise ValueError
    cells = 0
    for block in blocks:
        if not isinstance(block, list) or len(block) != 2:
            raise ValueError
        kind, value = block
        if kind in ("h", "p", "bullet") and text(value):
            cells += 1
        elif kind == "table" and isinstance(value, list) and len(value) == 2:
            headers, rows = value
            if not isinstance(headers, list) or not 1 <= len(headers) <= 10 or not all(text(h) and len(h) <= 512 for h in headers):
                raise ValueError
            if not isinstance(rows, list) or len(rows) > 128:
                raise ValueError
            for row in rows:
                if not isinstance(row, list) or len(row) != len(headers):
                    raise ValueError
                for cell in row:
                    if not (cell is None or type(cell) in (int, float, bool) or text(cell) and len(cell) <= 512):
                        raise ValueError
            cells += len(headers) * (len(rows) + 1)
        else:
            raise ValueError
    if cells > 768 or fmt in ("xlsx", "csv") and any(b[0] not in ("h", "table") for b in blocks):
        raise ValueError
    if fmt == "csv" and (len(blocks) != 1 or blocks[0][0] != "table"):
        raise ValueError
    return fmt, title, blocks


def shown(value):
    return "" if value is None else str(value)


def png_image(title, blocks):
    from PIL import Image, ImageDraw, ImageFont
    regular = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 22)
    bold = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 26)
    measure = ImageDraw.Draw(Image.new("RGB", (1, 1)))
    width, margin, line_height, padding = 1200, 40, 38, 12
    jobs, line_count, y = [], 0, 35

    def wrapped(value, font, available):
        lines = []
        for paragraph in shown(value).replace("\r\n", "\n").replace("\r", "\n").expandtabs(4).split("\n"):
            if not paragraph:
                lines.append("")
            while paragraph:
                low, high = 0, len(paragraph)
                while low < high:
                    middle = (low + high + 1) // 2
                    box = measure.textbbox((0, 0), paragraph[:middle], font=font)
                    if box[2] - box[0] <= available:
                        low = middle
                    else:
                        high = middle - 1
                if not low:
                    raise ValueError
                cut = low
                if cut < len(paragraph):
                    space = paragraph.rfind(" ", 0, cut)
                    if space > 0:
                        cut = space + 1
                lines.append(paragraph[:cut])
                paragraph = paragraph[cut:]
                if len(lines) > 100:
                    raise ValueError
        return lines

    def add_text(value, font, x, top, available, color):
        nonlocal line_count
        lines = wrapped(value, font, available)
        line_count += len(lines)
        if line_count > 100:
            raise ValueError
        jobs.extend(("text", x, top + index * line_height, line, font, color) for index, line in enumerate(lines))
        return len(lines) * line_height

    y += add_text(title, bold, margin, y, width - 2 * margin, "#6A3DF2") + 16
    for kind, value in blocks:
        if kind == "table":
            headers, rows = value
            columns = len(headers)
            edges = [margin + index * (width - 2 * margin) // columns for index in range(columns + 1)]
            for index, row in enumerate([headers, *rows]):
                font = bold if index == 0 else regular
                cells = [wrapped(item, font, edges[column + 1] - edges[column] - 2 * padding) for column, item in enumerate(row)]
                row_height = max(len(lines) for lines in cells) * line_height + 2 * padding
                for column, lines in enumerate(cells):
                    line_count += len(lines)
                    if line_count > 100:
                        raise ValueError
                    jobs.append(("cell", edges[column], y, edges[column + 1], y + row_height, index == 0))
                    jobs.extend(("text", edges[column] + padding, y + padding + line * line_height, content, font, "#6A3DF2" if index == 0 else "#172033") for line, content in enumerate(lines))
                y += row_height
            y += 16
        else:
            y += add_text(("• " if kind == "bullet" else "") + value, bold if kind == "h" else regular, margin, y, width - 2 * margin, "#6A3DF2" if kind == "h" else "#172033") + 8
        if y + margin > 3880:
            raise ValueError
    image = Image.new("RGB", (width, max(200, y + margin)), "white")
    draw = ImageDraw.Draw(image)
    for job in jobs:
        if job[0] == "cell":
            _, left, top, right, bottom, header = job
            draw.rectangle((left, top, right, bottom), fill="#F5F3FF" if header else "white", outline="#CBD5E1", width=2)
        else:
            _, left, top, line, font, color = job
            box = draw.textbbox((0, 0), line, font=font)
            if box[3] - box[1] > line_height:
                raise ValueError
            draw.text((left - box[0], top - box[1]), line, font=font, fill=color)
    return image


def main():
    raw = sys.stdin.buffer.read(32769)
    if len(raw) > 32768:
        raise ValueError
    fmt, title, blocks = checked(json.loads(raw))
    confine(Path.cwd(), None, None)
    mimetypes.knownfiles = []
    mimetypes.init()
    destination = Path.cwd() / ("authored." + fmt)
    if fmt == "csv":
        with destination.open("w", encoding="utf-8", newline="") as stream:
            writer = csv.writer(stream)
            headers, rows = blocks[0][1]
            def safe(cell):
                if isinstance(cell, str) and re.match(r"^[\s]*[=+@-]", cell) and not re.fullmatch(r"[-+]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][-+]?[0-9]+)?", cell):
                    return "'" + cell
                return shown(cell)
            writer.writerows([[safe(c) for c in row] for row in [headers, *rows]])
    elif fmt == "xlsx":
        from openpyxl import Workbook, load_workbook
        from openpyxl.styles import Font, PatternFill
        from openpyxl.utils import get_column_letter
        book = Workbook()
        book.remove(book.active)
        name = "Results"
        for kind, value in blocks:
            if kind == "h":
                name = re.sub(r"[\\/*?:\[\]]", " ", value).strip()[:31] or "Results"
                continue
            sheet = book.create_sheet(name)
            headers, rows = value
            for row in [headers, *rows]:
                sheet.append(row)
                for cell in sheet[sheet.max_row]:
                    if isinstance(cell.value, str):
                        cell.data_type = "s"  # Caller data is literal text, never an external formula.
            for cell in sheet[1]:
                cell.font = Font(bold=True, color="FFFFFF")
                cell.fill = PatternFill("solid", fgColor="6A3DF2")
            sheet.freeze_panes = "A2"
            sheet.auto_filter.ref = sheet.dimensions
            for column in range(1, len(headers) + 1):
                sheet.column_dimensions[get_column_letter(column)].width = min(60, max(14, max(len(shown(r[column - 1])) for r in [headers, *rows]) + 2))
        if not book.worksheets:
            raise ValueError
        book.save(destination)
        load_workbook(destination).close()
    elif fmt == "docx":
        from docx import Document
        doc = Document()
        doc.core_properties.title = title
        doc.add_heading(title, 0)
        for kind, value in blocks:
            if kind == "table":
                headers, rows = value
                table = doc.add_table(rows=0, cols=len(headers))
                table.style = "Light Shading Accent 1"
                for row in [headers, *rows]:
                    for cell, item in zip(table.add_row().cells, row):
                        cell.text = shown(item)
            elif kind == "h":
                doc.add_heading(value, 1)
            else:
                doc.add_paragraph(value, style="List Bullet" if kind == "bullet" else None)
        doc.save(destination)
        Document(destination)
    elif fmt == "pptx":
        from pptx import Presentation
        from pptx.util import Inches, Pt
        from pptx.dml.color import RGBColor
        deck = Presentation()
        deck.slide_width, deck.slide_height = Inches(13.333), Inches(7.5)
        deck.core_properties.title = title
        sections = []
        for kind, value in blocks:
            if kind == "h":
                sections.append([value, []])
            else:
                if not sections:
                    sections.append([title, []])
                sections[-1][1].append((kind, value))
        if not 1 <= len(sections) <= 20:
            raise ValueError
        for heading, content in sections:
            slide = deck.slides.add_slide(deck.slide_layouts[5])
            slide.shapes.title.text = heading
            slide.shapes.title.text_frame.paragraphs[0].font.color.rgb = RGBColor.from_string("6A3DF2")
            top = 1.4
            for kind, value in content:
                if kind == "table":
                    headers, rows = value
                    if len(rows) > 12 or top + .38 * (len(rows) + 1) > 7:
                        raise ValueError
                    table = slide.shapes.add_table(len(rows) + 1, len(headers), Inches(.5), Inches(top), Inches(12.3), Inches(.38 * (len(rows) + 1))).table
                    for i, row in enumerate([headers, *rows]):
                        for j, item in enumerate(row):
                            if len(shown(item)) > max(18, 150 // len(headers)):
                                raise ValueError
                            table.cell(i, j).text = shown(item)
                    top += .38 * (len(rows) + 1) + .2
                else:
                    lines = max(1, len(textwrap.wrap(value, 95)))
                    height = .36 * lines + .15
                    if top + height > 7:
                        raise ValueError
                    frame = slide.shapes.add_textbox(Inches(.6), Inches(top), Inches(12), Inches(height)).text_frame
                    frame.word_wrap = True
                    frame.text = ("• " if kind == "bullet" else "") + value
                    frame.paragraphs[0].font.size = Pt(20)
                    top += height
        deck.save(destination)
        Presentation(destination)
    else:
        from PIL import Image
        image = png_image(title, blocks)
        image.save(destination, format="PNG")
        with Image.open(destination) as check:
            check.verify()
    body = destination.read_bytes()
    if not 0 < len(body) <= 10 * 1024**2:
        raise ValueError
    print(json.dumps({"base64": base64.b64encode(body).decode("ascii")}))


if __name__ == "__main__":
    try:
        main()
    except (ImportError, OSError):
        print(json.dumps({"error": "The bundled file renderer or fonts are unavailable."}))
    except (TypeError, ValueError, KeyError):
        print(json.dumps({"error": "The content exceeds this format's layout limits. Condense or split sections and retry."}))
