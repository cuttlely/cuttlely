import importlib.util
import json
import io
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

assets, source_file = sys.argv[1:]
sys.path.insert(0, assets)
sys.path.insert(0, str(Path(source_file).parent))
os.environ["CUTTLELY_NATIVE_REPORT_ASSETS"] = assets
from PIL import Image, ImageDraw

# These bytes came from the real isolated renderer, not the layout observer below.
physical = Image.open(io.BytesIO(sys.stdin.buffer.read()))
physical.load()
assert physical.format == "PNG" and physical.width == 1200
assert len(physical.getcolors(5000000)) > 2

TABLE = [['Boundary', 'Meaning'], [
    ['Root namespace', 'The root namespace contains shared administration and creates child namespaces. Teams receive scoped access rather than a shared root token.'],
    ['Child namespace', 'A child namespace isolates its own policies, authentication methods, secrets engines and identities. Delegated administrators operate within that namespace.'],
    ['Policy boundary', 'Policies grant capabilities on explicitly named paths within the namespace. A namespace boundary and a policy are complementary controls, not automatic permission grants.'],
]]
URL = 'https://example.invalid/docs/' + 'namespace-boundary-details/' * 12


def rendered(title, blocks):
    rectangles, texts = [], []
    original = ImageDraw.Draw
    class Capture:
        def __init__(self, *args, **kwargs):
            self.draw = original(*args, **kwargs)
        def __getattr__(self, key):
            return getattr(self.draw, key)
        def rectangle(self, xy, *args, **kwargs):
            rectangles.append(tuple(xy))
            return self.draw.rectangle(xy, *args, **kwargs)
        def text(self, xy, content, *args, **kwargs):
            font = kwargs['font']
            texts.append({'text': content, 'bbox': self.draw.textbbox(xy, content, font=font), 'fontSize': font.size})
            return self.draw.text(xy, content, *args, **kwargs)
    with patch.object(ImageDraw, 'Draw', Capture):
        image = renderer.png_image(title, blocks)
    return image, rectangles, texts


def longest_vertical_ink(image, x):
    longest = current = 0
    for y in range(image.height):
        current = current + 1 if image.getpixel((x, y)) != (255, 255, 255) else 0
        longest = max(longest, current)
    return longest


class PNGTableTests(unittest.TestCase):
    def test_real_three_row_table_preserves_cells(self):
        blocks = [['table', TABLE]]
        image, cells, texts = rendered('Namespace boundaries', blocks)
        self.assertGreater(longest_vertical_ink(image, 600), 150)
        self.assertEqual(len(cells), 8)
        self.assertEqual(image.width, 1200)
        self.assertLessEqual(image.height, 3880)
        expected = [row for row in [TABLE[0], *TABLE[1]]]
        for index, box in enumerate(cells):
            left, top, right, bottom = box
            inside = [t for t in texts if left + 12 <= t['bbox'][0] and t['bbox'][2] <= right - 12 and top + 12 <= t['bbox'][1] and t['bbox'][3] <= bottom - 12]
            self.assertEqual(''.join(t['text'] for t in inside), expected[index // 2][index % 2])
            self.assertTrue(all(t['fontSize'] == (26 if index < 2 else 22) for t in inside))
            self.assertTrue(all(image.getpixel((x, top)) != (255, 255, 255) for x in range(left, right + 1)))

    def test_long_url_and_multiple_blocks_preserve_every_character(self):
        table = [['Field', 'Source'], [['Reference', URL], ['Recorded amount', 137.25]]]
        blocks = [['p', 'Introductory content'], ['table', table], ['p', 'Between tables'], ['table', [['Item'], [['Second table']]]], ['p', 'Footer content']]
        image, cells, texts = rendered('Complete source references', blocks)
        self.assertEqual(len(cells), 8)
        url_box = cells[3]
        url_text = ''.join(t['text'] for t in texts if url_box[0] < t['bbox'][0] < url_box[2] and url_box[1] < t['bbox'][1] < url_box[3])
        self.assertEqual(url_text, URL)
        second_top = cells[6][1]
        between = next(t for t in texts if t['text'] == 'Between tables')
        footer = next(t for t in texts if t['text'] == 'Footer content')
        self.assertLess(between['bbox'][3], second_top)
        self.assertGreater(footer['bbox'][1], cells[-1][3])
        self.assertLessEqual(image.height, 3880)

    def test_empty_and_typed_cells_keep_columns_and_rows(self):
        image, cells, texts = rendered('Typed values', [['table', [['Blank', 'Number', 'Flag'], [[None, 10.5, True], ['', 20, False]]]]])
        self.assertEqual(len(cells), 9)
        self.assertEqual([t['text'] for t in texts if t['text'] in ['10.5', '20', 'True', 'False']], ['10.5', 'True', '20', 'False'])
        self.assertGreater(longest_vertical_ink(image, 413), 100)

    def test_height_overflow_fails_before_image_allocation(self):
        real_new = Image.new
        allocations = []
        def observed(*args, **kwargs):
            allocations.append(args[1])
            return real_new(*args, **kwargs)
        with patch.object(Image, 'new', observed), self.assertRaises(ValueError):
            renderer.png_image('Too tall', [['table', [['Header'], [[str(i)] for i in range(80)]]]])
        self.assertEqual(allocations, [(1, 1)])

    def test_text_line_budget_and_too_tall_glyph_fail_closed(self):
        with self.assertRaises(ValueError):
            renderer.png_image('Line budget', [['p', '\n'.join('line' for _ in range(101))]])
        with self.assertRaises(ValueError):
            renderer.png_image('Glyph budget', [['p', 'A' + '\u0301' * 150]])

    def test_existing_input_limits_remain_enforced(self):
        with self.assertRaises(ValueError):
            renderer.checked({'format': 'png', 'title': 'Limit', 'blocks': [['table', [['H'] * 11, []]]]})
        with self.assertRaises(ValueError):
            renderer.checked({'format': 'png', 'title': 'Limit', 'blocks': [['table', [['H'], [['x'] for _ in range(129)]]]]})


# A flattened prose image has no continuous column or full-width row grid.
vertical = longest_vertical_ink(physical, physical.width // 2)
assert vertical >= 100, "physical PNG lost its table columns"
row_bands = []
for y in range(physical.height):
    edge = physical.getpixel((40, y))
    if edge != (255, 255, 255) and all(physical.getpixel((x, y)) == edge for x in range(40, 1161)):
        if not row_bands or y > row_bands[-1][-1] + 1:
            row_bands.append([y])
        else:
            row_bands[-1].append(y)
assert len(row_bands) >= 3, "physical PNG lost header/body row boundaries"

spec = importlib.util.spec_from_file_location("tested_png_renderer", source_file)
renderer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(renderer)
log = io.StringIO()
result = unittest.TextTestRunner(stream=log).run(unittest.defaultTestLoader.loadTestsFromTestCase(PNGTableTests))
assert result.wasSuccessful(), log.getvalue()
print(json.dumps({"physicalFormat": physical.format, "physicalColumnGridPixels": vertical,
                  "physicalRowGridBands": len(row_bands), "cellAndBoundsTests": result.testsRun}))
