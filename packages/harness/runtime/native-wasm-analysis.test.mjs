import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { openNativeNumericCode } from './native-numeric-code.mjs'

const packaged =
    fs.existsSync(new URL('./analysis-assets/analysis.cwasm', import.meta.url)) ||
    fs.existsSync('/opt/cuttlely-analysis-assets/analysis.cwasm') ||
    process.env.CUTTLELY_TEST_NATIVE_ANALYSIS_REQUIRED === '1'
const role = { codeExecution: true }
const first = [
    'from collections import Counter',
    'from statistics import median',
    'import csv',
    'rows = list(csv.DictReader(open("uploads/sales.csv")))',
    'groups = Counter()',
    'for row in rows:',
    '    groups[row["group"]] += int(row["units"])',
    'print(sorted(groups.items()))'
].join('\n')
const second = 'print(median([int(row["units"]) for row in rows]), groups.most_common(1))'
const call = async (tool, code, reset) => {
    const args = { code, ...(reset === undefined ? {} : { reset }) }
    await tool.validate('execute_code', args)
    return JSON.parse(await tool.execute('execute_code', args))
}
const noGrant = (error) => error?.code === 'native_unsupported'

test('standalone math and in-memory CSV cells use the offline component', { skip: !packaged }, async () => {
    const tool = openNativeNumericCode(role, 'on-demand')
    for (const [source, expected] of [
        ['from math import fsum\nprint(fsum([1e16, 1, -1e16]))', '1.0\n'],
        ['import math\nprint(math.sqrt(81))', '9.0\n'],
        ['from datetime import date\nprint(f"{date(2024, 2, 29):%Y-%m-%d}")', '2024-02-29\n'],
        ['import datetime\nprint(f"{datetime.date(2024, 2, 29):%Y-%j}")', '2024-060\n'],
        ['import csv, io\nrows = list(csv.reader(io.StringIO("name,units\\nNorth,9\\n")))\nprint(rows[1][1])', '9\n']
    ]) {
        assert.equal((await call(tool, source)).output, expected)
    }
    await assert.rejects(() => call(tool, 'from math import gamma\nprint(gamma(3))'), noGrant)
})

test('a continued Python open call reads only the upload admitted by the parser', { skip: !packaged }, async () => {
    const source = 'uploads/sales.csv'
    const reads = []
    const sampler = {
        csvRows(path, data) {
            assert.equal(path, source)
            reads.push(data)
            if (data) return { source, data: Buffer.from('units\n7\n').toString('base64') }
        },
        accepts: () => false
    }
    const tool = openNativeNumericCode(role, 'on-demand', sampler)
    const program = [
        'from statistics import median',
        'from csv import DictReader',
        'rows = list(DictReader(open' + '\\',
        '("uploads/sales.csv")))',
        'print(median([int(r["units"]) for r in rows]))'
    ].join('\n')
    assert.equal((await call(tool, program)).output, '7\n')
    assert.deepEqual(reads, [false, true, false])
})

test('named data helpers keep their Python returns, immutable defaults and local delegation scope', { skip: !packaged }, async () => {
    const session = () => openNativeNumericCode(role, 'on-demand', undefined, undefined, undefined, undefined, true)
    const define = [
        'def section_total(values, factor=1):',
        '    total = sum(values) * factor',
        '    if total < 0:',
        '        return "adjustment"',
        '    return f"{total:,.2f}"'
    ].join('\n')
    const standalone = openNativeNumericCode(role, 'on-demand')
    const first = define + '\nprint("accepted", len([1250, 3005]), section_total([1250, 3005]))'
    assert.equal((await call(standalone, first)).output, 'accepted 2 4,255.00\n')
    const tool = session()
    assert.equal((await call(tool, first)).output, 'accepted 2 4,255.00\n')
    const wrapper = 'import textwrap\ndef wrap(value, width=70):\n    return "\\n".join(textwrap.wrap(str(value), width))'
    assert.equal((await call(tool, wrapper + '\nprint(wrap("cocoa pears", 5))')).output, 'cocoa\npears\n')
    assert.equal((await call(tool, 'print(wrap("one two"))')).output, 'one two\n')
    assert.match((await call(tool, 'print(wrap("sample", 0))')).output, /ValueError/)
    await assert.rejects(() => call(tool, 'print(wrap("sample", 4096))'), noGrant)
    const convert = [
        'def display(value):',
        '    if value is None or isinstance(value, (dict, list)):',
        '        return "missing"',
        '    try:',
        '        return int(value)',
        '    except (ValueError, TypeError):',
        '        return "invalid"'
    ].join('\n')
    assert.equal((await call(tool, convert + '\nprint(display(None), display("12"), display("bad"))')).output, 'missing 12 invalid\n')
    const resume = 'print("continued", section_total([20, 30], 2), section_total([-1]))'
    const second = await call(tool, resume)
    assert.equal(second.output, 'continued 100.00 adjustment\n')
    assert.equal(second.kernel.reused, true)
    assert.match((await call(tool, 'print(section_total())')).output, /TypeError/)
    const replace = 'def section_total(values):\n    return len(values)'
    assert.match((await call(tool, 'print(1 / 0)\n' + replace)).output, /ZeroDivisionError/)
    assert.equal((await call(tool, resume)).output, second.output)
    assert.match((await call(tool, replace + '\nprint(1 / 0)')).output, /ZeroDivisionError/)
    assert.equal((await call(tool, 'print(section_total([20, 30]))')).output, '2\n')
    for (const code of [
        'copy = section_total',
        'def recursive(x):\n    return recursive(x)',
        'def capture(x):\n    return x + outer_value',
        'def mutate(values):\n    values.append(1)',
        'def method(values):\n    return values.get',
        'def generated(fn):\n    return fn(1)',
        'def load():\n    return open("uploads/sales.csv")',
        'def cell(items=[]):\n    return items'
    ])
        await assert.rejects(() => call(tool, code), noGrant)
    await assert.rejects(() => call(session(), resume), noGrant)
    await call(tool, 'print(1)', true)
    await assert.rejects(() => call(tool, resume), noGrant)
})

test('authored data helpers traverse nested JSON and return the selected caller rows across cells', { skip: !packaged }, async () => {
    const session = () => openNativeNumericCode(role, 'on-demand', undefined, undefined, undefined, undefined, true)
    const tool = session()
    const helpers = [
        'import json',
        'def _documents(text):',
        '    decoder = json.JSONDecoder()',
        '    attempts = 0',
        '    for offset, character in enumerate(text):',
        '        if character != "{":',
        '            continue',
        '        attempts += 1',
        '        if attempts > 10:',
        '            break',
        '        try:',
        '            value, _ = decoder.raw_decode(text[offset:])',
        '        except ValueError:',
        '            continue',
        '        yield value',
        '        return',
        'def records(value):',
        '    pending = [value]',
        '    while pending:',
        '        item = pending.pop()',
        '        yield item',
        '        if isinstance(item, list):',
        '            pending.extend(reversed(item))',
        '        elif isinstance(item, dict):',
        '            pending.extend(reversed(list(item.values())))',
        '        elif isinstance(item, str):',
        '            pending.extend(_documents(item))',
        'def select(values, *, field):',
        '    required = {field}',
        '    return [v[field] for v in records(values) if isinstance(v, dict) and required.issubset(v) and v.get("hidden") is not True]'
    ].join('\n')
    assert.equal((await call(tool, helpers + '\nprint("ready")')).output, 'ready\n')
    const query = `print(select(["items: {bad}", 'value: {"count": 11}', {"count": 7}, {"count": 99, "hidden": True}], field="count"))`
    assert.equal((await call(tool, query)).output, '[11, 7]\n')
    await assert.rejects(() => call(session(), query), noGrant)
    for (const source of [
        'def loop(a):\n    return next_cell(a)\ndef next_cell(a):\n    return loop(a)',
        'def write(items):\n    items.pop()',
        'def write(items):\n    copy = items\n    copy.append(1)',
        'def write(items):\n    items += [1]',
        'def stale(value):\n    yield forgotten',
        'while True:\n    pass',
        'def __internal(value):\n    return value',
        'import json\nprint(json.JSONDecoder(object_hook=str))'
    ])
        await assert.rejects(() => call(tool, source), noGrant)
    await assert.rejects(() => call(tool, 'def flood():\n    while True:\n        yield 1\nprint(len(list(flood())))'), noGrant)
    assert.equal((await call(tool, query)).output, '[11, 7]\n')
})

test('decimal report values retain statement rounding, units and trailing precision across cells', { skip: !packaged }, async () => {
    const tool = openNativeNumericCode(role, 'on-demand', undefined, undefined, undefined, undefined, true)
    const source = [
        'from decimal import Decimal, ROUND_HALF_UP',
        'def label(value):',
        '    amount = Decimal(str(value))',
        '    scale, suffix = next(((Decimal(10) ** n, suffix) for n, suffix in [(6, "M"), (3, "K")] if abs(amount) >= 10 ** n), (Decimal(1), ""))',
        '    rounded = (amount / scale).quantize(Decimal("0.1") if suffix else Decimal("0.01"), rounding=ROUND_HALF_UP)',
        '    return format(rounded, ",f") + suffix',
        'balance = Decimal("12.30")',
        'print([label(value) for value in ["12.345", "-12.345", "999.995", "1250", "-1250", "1000000"]])'
    ].join('\n')
    assert.equal((await call(tool, source)).output, "['12.35', '-12.35', '1,000.00', '1.3K', '-1.3K', '1.0M']\n")
    const continued = await call(tool, 'print(balance, format(balance, ",f"), label(balance))')
    assert.equal(continued.kernel.reused, true)
    assert.equal(continued.output, '12.30 12.30 12.30\n')
    assert.equal(
        (await call(tool, 'import decimal as dm\nprint(dm.Decimal("2.5").quantize(dm.Decimal("1"), rounding=dm.ROUND_HALF_EVEN))')).output,
        '2\n'
    )
    for (const code of [
        'print(Decimal("1e100000"))',
        'print(Decimal("Infinity"))',
        'print(10 ** 100000)',
        'print(format(balance, "50000f"))',
        'print(format(balance, str(9)))',
        'print(dm.getcontext())'
    ])
        await assert.rejects(() => call(tool, code), noGrant)
    const another = openNativeNumericCode(role, 'on-demand', undefined, undefined, undefined, undefined, true)
    await assert.rejects(() => call(another, 'print(label(1200))'), noGrant)
})

test('a recursive data generator honors its saved depth limit and validates every delegated call', { skip: !packaged }, async () => {
    const tool = openNativeNumericCode(role, 'on-demand', undefined, undefined, undefined, undefined, true)
    const source = [
        'def leaves(node, depth=0):',
        '    if depth >= 3:',
        '        return',
        '    if isinstance(node, list):',
        '        for value in node:',
        '            yield from leaves(value, depth + 1)',
        '    else:',
        '        yield node'
    ].join('\n')
    assert.equal((await call(tool, source + '\nprint(list(leaves([1, [2, [3]]])))')).output, '[1, 2]\n')
    const next = await call(tool, 'print(list(leaves([4, [5]])))')
    assert.equal(next.output, '[4, 5]\n')
    assert.equal(next.kernel.reused, true)
    for (const code of [
        source.replace('depth >= 3', 'depth >= 3000'),
        source.replace('depth + 1', '0'),
        source.replace('depth + 1', 'depth - 1'),
        source.replace('    if isinstance', '    depth = 0\n    if isinstance'),
        source.replace('yield from leaves', 'yield leaves'),
        'def flatten(items):\n    yield from flatten(items)',
        'def first(items):\n    yield from second(items)\ndef second(items):\n    yield from first(items)',
        'print(list(leaves([], -10)))',
        'print(list(leaves([], 0.0)))'
    ])
        await assert.rejects(() => call(tool, code), noGrant)
    assert.equal((await call(tool, 'print(list(leaves([7])))')).output, '[7]\n')
})

test('a report can fingerprint its UTF-8 text without accessing files or loading codecs', { skip: !packaged }, async () => {
    const tool = openNativeNumericCode(role, 'on-demand')
    const source = 'import hashlib\nlabel = \'Résumé 📈\\n\'\nprint(hashlib.sha256(label.encode("utf-8")).hexdigest())'
    assert.equal((await call(tool, source)).output, 'ce930af4da391e6312af7f49ae913dda57426032e287b67c77e83b9c821b9263\n')
    for (const code of [
        'import hashlib\nprint(hashlib.sha256("test".encode("utf-16")).hexdigest())',
        'import hashlib\nprint(hashlib.sha256(open("/etc/hosts").read()).hexdigest())'
    ]) {
        await assert.rejects(() => call(tool, code), noGrant)
    }
})

test('offline analysis retains only the admitted delegation and rechecks its verified input every turn', { skip: !packaged }, async () => {
    let allowed = true
    let reads = 0
    const source = 'uploads/sales.csv'
    const sampler = {
        accepts: () => false,
        csvRows(path, data) {
            assert.equal(path, source)
            if (!allowed) throw Error('Revoked source')
            if (data) {
                reads++
                return { source, data: Buffer.from('group,units\r\n"A, Inc",3\r\nB,11\r\n"A, Inc",9\r\n').toString('base64') }
            }
        }
    }
    assert.equal(openNativeNumericCode(role, 'strict', sampler), null)
    assert.equal(openNativeNumericCode({ codeExecution: false }, 'on-demand', sampler), null)
    const tool = openNativeNumericCode(role, 'on-demand', sampler, undefined, undefined, undefined, true)
    assert.equal((await call(tool, first)).output, "[('A, Inc', 12), ('B', 11)]\n")
    const continued = await call(tool, second)
    assert.equal(continued.output, "9 [('A, Inc', 12)]\n")
    assert.equal(continued.kernel.reused, true)
    assert.equal(reads, 1)
    allowed = false
    await assert.rejects(() => call(tool, second), /Revoked source/)
    assert.equal(reads, 1)
    const unrelated = openNativeNumericCode(role, 'on-demand', undefined, undefined, undefined, undefined, true)
    const absent = await call(unrelated, 'from statistics import median\nprint(median(units))')
    assert.equal(absent.status, 'error')
    assert.match(absent.output, /NameError/)
    await assert.rejects(() => call(unrelated, first), noGrant)
    allowed = true
    const fresh = await call(tool, 'from statistics import median\nprint(groups)', true)
    assert.equal(fresh.status, 'error')
    assert.equal(fresh.kernel.state_reset, true)
})

test('offline analysis rejects unsupported operations before dispatch and observes cancellation', { skip: !packaged }, async () => {
    let reads = 0
    const controller = new AbortController()
    const tool = openNativeNumericCode(
        role,
        'on-demand',
        {
            accepts: () => false,
            csvRows() {
                reads++
                throw Error('unexpected source read')
            }
        },
        controller.signal,
        undefined,
        undefined,
        true
    )
    for (const source of [
        'from statistics import median\nimport os\nprint(median([1, 3]))',
        'from statistics import median\nprint(open("host.csv"))',
        'from statistics import median\nprint(open("uploads/sales.csv", "w"))',
        'from statistics import median\nwhile True:\n    print(1)',
        'from statistics import median\nprint(unknown([1, 2]))'
    ]) {
        await assert.rejects(() => tool.validate('execute_code', { code: source }), noGrant)
    }
    assert.equal(reads, 0)
    const pending = call(tool, 'from statistics import median\nprint(median([3,9]))')
    controller.abort()
    await assert.rejects(() => pending, { name: 'AbortError' })
    const protectedRole = openNativeNumericCode(role, 'on-demand', undefined, undefined, { field: 'units', values: [3, 9] })
    await assert.rejects(() => call(protectedRole, 'from statistics import median\nprint(median([3, 9]))'), noGrant)
})

test('an analysis session keeps the existing managed CSV writer and output grant', { skip: !packaged }, async () => {
    const source = 'uploads/orders.csv'
    const content = Buffer.from('item,units\nNorth,4\n').toString('base64')
    const sampler = {
        accepts: () => false,
        csvRows(path, read) {
            assert.equal(path, source)
            return read ? { source, data: content } : undefined
        }
    }
    const writes = []
    const files = {
        async execute(name, args) {
            writes.push({ name, ...args })
            return { success: true }
        }
    }
    const api = openNativeNumericCode({ ...role, fileAccess: true }, 'on-demand', sampler, undefined, undefined, files, true)
    assert.equal(
        (
            await call(
                api,
                'from statistics import median\ndef midpoint(values):\n    return median(values)\nx = [1, 2, 8]\nprint(midpoint(x))'
            )
        ).output,
        '2\n'
    )
    const writer =
        'import csv\nrows = list(csv.DictReader(open("uploads/orders.csv")))\nwith open("output/out.csv","w",newline="") as f:\n    writer = csv.writer(f)\n    writer.writerow(["North",4])'
    assert.equal((await call(api, writer)).status, 'success')
    assert.deepEqual(writes, [{ name: 'write_csv_output', path: 'output/out.csv', content: 'North,4\r\n' }])
    assert.equal((await call(api, 'print(midpoint(x))')).output, '2\n')
})

test('bounded sets and fixed-width formats preserve ordinary numeric and date results over a delegation', { skip: !packaged }, async () => {
    const session = () => openNativeNumericCode(role, 'on-demand', undefined, undefined, undefined, undefined, true)
    const tool = session()
    const source = [
        'values = [1200, 2500, 1200]',
        'labels = {v for v in values}',
        'periods = frozenset(labels)',
        'print(f"distinct={len(labels):03d}; units={sum(values):,.2f}")'
    ].join('\n')
    assert.equal((await call(tool, source)).output, 'distinct=002; units=4,900.00\n')
    const second =
        'from datetime import date\nstamp = date(2024, 2, 29)\nprint(f"{stamp:%Y-%m-%d}: {len(periods):02d} unique", sorted(labels))'
    const result = await call(tool, second)
    assert.equal(result.kernel.reused, true)
    assert.equal(result.output, '2024-02-29: 02 unique [1200, 2500]\n')
    assert.equal((await call(tool, 'print(f"{stamp:%m/%d/%Y} {len(set([7, 7, 5])):02d} {1256.5:,.1f}")')).output, '02/29/2024 02 1,256.5\n')
    assert.equal((await call(tool, 'print(len({2, 2, 3}), len(set()), len(frozenset()))')).output, '2 0 0\n')
    for (const other of [session(), tool]) {
        const missing = await call(other, 'print(f"{len(periods):02d}")', other === tool)
        assert.equal(missing.status, 'error')
        assert.match(missing.output, /NameError/)
    }
    const protectedRole = openNativeNumericCode(role, 'on-demand', undefined, undefined, { field: 'units', values: [3, 9] })
    await assert.rejects(() => call(protectedRole, 'print(f"{sum({3, 9})}")'), noGrant)
})

test('format widths, dynamic specs, locale, date clock and set cardinality remain bounded', { skip: !packaged }, async () => {
    const tool = openNativeNumericCode(role, 'on-demand')
    for (const code of [
        'print(f"{2:129d}")',
        'print(f"{2:.33f}")',
        'width = 7\nprint(f"{2:{width}d}")',
        'from datetime import date\nprint(f"{date(2024, 2, 29):%c}")',
        'from datetime import date\nprint(date.today())',
        'print(len({x + y * 128 for x in range(128) for y in range(2)}))',
        'print(f"{1:0128d}" * 65)'
    ]) {
        await assert.rejects(() => call(tool, code), noGrant)
    }
})

test('a report can parse ISO dates through its saved module alias across cells', { skip: !packaged }, async () => {
    const tool = openNativeNumericCode(role, 'on-demand', undefined, undefined, undefined, undefined, true)
    assert.equal((await call(tool, 'import datetime as dt\nday = dt.date.fromisoformat("2024-02-29")\nprint(day)')).output, '2024-02-29\n')
    const reused = await call(tool, 'print(dt.date.fromisoformat("2024-03-01") > day)')
    assert.equal(reused.output, 'True\n')
    assert.equal(reused.kernel.reused, true)
    assert.equal(
        (await call(tool, 'from datetime import date as CalendarDate\nprint(CalendarDate.fromisoformat("2020-01-31"))')).output,
        '2020-01-31\n'
    )
    const fields = await call(tool, 'print(day.year, day.month, day.day, day.isoformat(), day.strftime("%Y/%m/%d"))')
    assert.equal(fields.output, '2024 2 29 2024-02-29 2024/02/29\n')
    const invalid = await call(tool, 'print(dt.date.fromisoformat("2023-02-29"))')
    assert.equal(invalid.status, 'error')
    assert.match(invalid.output, /ValueError/)
    for (const code of ['print(dt.date.today())', 'print(day.strftime("%c"))', 'import datetime as open', 'import os as dt']) {
        await assert.rejects(() => call(tool, code), noGrant)
    }
})

test('a saved data cell normalizes numeric dates and keeps its parsed value across cells', { skip: !packaged }, async () => {
    const session = openNativeNumericCode(role, 'on-demand', undefined, undefined, undefined, undefined, true)
    const source = [
        'from datetime import datetime as CalendarStamp',
        'from datetime import date as CalendarDate',
        'start = CalendarStamp.strptime("02/29/2024", "%m/%d/%Y").date()',
        'end = CalendarDate.strptime("1-3-2024", "%d-%m-%Y")',
        'print(start.isoformat(), end.isoformat(), start < end)'
    ].join('\n')
    assert.equal((await call(session, source)).output, '2024-02-29 2024-03-01 True\n')
    const continued = await call(session, 'print(f"{start:%Y/%m/%d}", end.year)')
    assert.equal(continued.output, '2024/02/29 2024\n')
    assert.equal(continued.kernel.reused, true)
    const actual = await call(
        openNativeNumericCode(role, 'on-demand'),
        'import datetime as dt\nprint(dt.datetime.strptime("2024/3/1", "%Y/%m/%d").date())'
    )
    assert.equal(actual.output, '2024-03-01\n')
})

test('bounded date parsing rejects unsupported forms and treats bad rows as ordinary data errors', { skip: !packaged }, async () => {
    const tool = openNativeNumericCode(role, 'on-demand')
    const errors = [
        'from datetime import date',
        'for value in ["02/29/2023", "02/29/2024", None, "0002/0009/2024"]:',
        '    try:',
        '        print(date.strptime(value, "%m/%d/%Y"))',
        '    except ValueError:',
        '        print("invalid date")',
        '    except TypeError:',
        '        print("invalid type")'
    ].join('\n')
    assert.equal((await call(tool, errors)).output, 'invalid date\n2024-02-29\ninvalid type\ninvalid date\n')
    for (const code of [
        'from datetime import datetime\nprint(datetime.strptime("February 29, 2024", "%B %d, %Y").date())',
        'from datetime import datetime\npattern = "%m/%d/%Y"\nprint(datetime.strptime("02/29/2024", pattern).date())',
        'from datetime import datetime\nprint(datetime.strptime("02/29/2024", "%m/%d/%Y"))',
        'from datetime import datetime\nprint(datetime.strptime("02/29/2024", "%m/%d/%Y").date(1))',
        'from datetime import datetime\nprint(datetime.now())',
        'import datetime\nprint(datetime.datetime(2024, 2, 29))',
        'from datetime import date\nprint(date.strptime("2024-02", "%Y-%m"))'
    ]) {
        await assert.rejects(() => call(tool, code), noGrant)
    }
})

test('a standalone JSON import alias survives continuation and stays local to its delegation', { skip: !packaged }, async () => {
    const session = () => openNativeNumericCode(role, 'on-demand', undefined, undefined, undefined, undefined, true)
    const tool = session()
    assert.equal((await call(tool, 'import json as codec\nprint(codec.dumps([1, 2]))')).output, '[1, 2]\n')
    assert.equal((await call(tool, 'print(codec.loads("[3, 4]")[1])')).output, '4\n')
    assert.equal((await call(tool, 'from json import dumps as serialize\nprint(serialize({"x": 1}))')).output, '{"x": 1}\n')
    await assert.rejects(() => call(session(), 'print(codec.loads("[5]"))'), noGrant)
    await assert.rejects(() => call(tool, 'print(codec.loads("[5]"))', true), noGrant)
})

test('ordinary Python data errors can be handled without catching upload or resource refusals', { skip: !packaged }, async () => {
    const tool = openNativeNumericCode(role, 'on-demand')
    const program = [
        'import datetime as dt',
        'good = []',
        'bad = []',
        'for text in ["2024-02-29", "2023-02-29", None]:',
        '    try:',
        '        day = dt.date.fromisoformat(text)',
        '    except (ValueError, TypeError) as problem:',
        '        bad.append(text)',
        '    else:',
        '        good.append(day.isoformat())',
        'print(good, len(bad))'
    ].join('\n')
    assert.equal((await call(tool, program)).output, "['2024-02-29'] 2\n")
    const raised = 'try:\n    raise ValueError("unusable date")\nexcept Exception as error:\n    print(str(error))'
    assert.equal((await call(tool, raised)).output, 'unusable date\n')
    const unresolved = await call(tool, 'raise TypeError("invalid row")')
    assert.equal(unresolved.status, 'error')
    assert.match(unresolved.output, /TypeError: invalid row/)
    for (const handler of ['except Exception:', 'except:']) {
        await assert.rejects(() => call(tool, 'try:\n    print(len(range(129)))\n' + handler + '\n    print("accepted")'), noGrant)
        await assert.rejects(() => call(tool, 'try:\n    open("uploads/private.csv")\n' + handler + '\n    pass'), noGrant)
    }
    await assert.rejects(() => call(tool, 'try:\n    pass\nexcept BaseException:\n    pass'), noGrant)
})

test('data filters preserve null, Python numeric types, finite values and loop exits', { skip: !packaged }, async () => {
    const tool = openNativeNumericCode(role, 'on-demand', undefined, undefined, undefined, undefined, true)
    const source = [
        'import math',
        'kept = []',
        'for value in [None, "4", False, -2, float("nan"), float("inf"), 7, 0, 99]:',
        '    if value is None or not isinstance(value, (int, float)) or isinstance(value, bool):',
        '        continue',
        '    if not math.isfinite(value):',
        '        continue',
        '    if value == 0:',
        '        break',
        '    kept.append(value)',
        'print(kept)'
    ].join('\n')
    assert.equal((await call(tool, source)).output, '[-2, 7]\n')
    assert.equal((await call(tool, 'print(kept is not None, isinstance(True, int), math.isnan(float("nan")))')).output, 'True True True\n')
    for (const code of [
        'print(kept is kept)',
        'print(isinstance(kept, type(kept)))',
        'break',
        'for item in [1]:\n    pass\nelse:\n    continue'
    ]) {
        await assert.rejects(() => call(tool, code), noGrant)
    }
})
