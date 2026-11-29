import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dataRows } from './native-data-rows.mjs'
import { openNativeNumericCode } from './native-numeric-code.mjs'

const role = { codeExecution: true }
const tool = openNativeNumericCode(role, 'on-demand')
const sum = (code) => JSON.parse(tool.execute('execute_code', { code }))
const reject = (fn) => assert.throws(fn, (e) => e.code === 'native_unsupported' && !e.message.includes('private-case'))

test('only an on-demand saved code role can use literal integer collections', () => {
    for (const [r, policy] of [
        [role, 'strict'],
        [{}, 'on-demand'],
        [{ ...role, browser: true }, 'on-demand'],
        [{ ...role, shell: true }, 'on-demand']
    ])
        assert.equal(openNativeNumericCode(r, policy), null)
    assert.equal(tool.tools.length, 1)
    assert.equal(tool.tools[0].function.name, 'execute_code')
    assert.deepEqual(tool.tools[0].function.parameters.required, ['code'])
    assert.match(tool.tools[0].function.description, /stateless/)
})

test('released integer stdout and accounting survive empty lists, signs, duplicates and integers above Number precision', () => {
    for (const [code, expected] of [
        ['print(sum([125, 250, 476]))', '851'],
        ['print(sum([]))', '0'],
        ['print(sum([-100, +4, -1, -1,]))', '-98'],
        ['print ( sum ( [9007199254740993, 2] ) )\n', '9007199254740995'],
        ['print(sum([' + ('9'.repeat(64) + ',').repeat(10) + ']))', (BigInt('9'.repeat(64)) * 10n).toString()],
        ['print(sum([' + Array(128).fill('1').join(',') + ']))', '128']
    ]) {
        tool.validate('execute_code', { code })
        const packet = sum(code)
        assert.equal(packet.output, expected + '\n')
        assert.equal(packet.status, 'success')
        assert.equal(packet.exit_code, 0)
        assert.equal(packet.kernel.mode, 'stateless')
        assert.equal(packet.tool_calls_made, 0)
        assert.equal(packet.stdout_bytes_total, Buffer.byteLength(packet.output))
        assert.equal(packet.stdout_bytes_captured, packet.stdout_bytes_total)
        assert.equal(packet.stdout_bytes_omitted, 0)
        assert.equal(packet.stdout_truncated, false)
    }
})

test('out-of-subset source and arguments fail at validation and at execution without disclosing content', async () => {
    for (const code of [
        'private-case',
        'print(abs([-2]))',
        'print(private_call("private-case"))',
        'print(sum([,]))',
        'print(sum([1,,]))',
        'print(sum([01]))',
        'print(sum([1]))\u2028',
        'print(sum([' + '0'.repeat(65) + ']))',
        'print(sum([' + '9'.repeat(65) + ']))',
        'print(sum([' + Array(129).fill('1').join(',') + ']))',
        'print(sum([' + ' '.repeat(8192) + ']))'
    ])
        for (const method of ['validate', 'execute'])
            await assert.rejects(
                async () => tool[method]('execute_code', { code }),
                (e) => e.code === 'native_unsupported' && !e.message.includes('private-case')
            )
    for (const args of [{}, null, [], { code: 1 }, { code: 'print(sum([]))', reset: true }, { code: 'print(sum([]))', arbitrary: 1 }])
        reject(() => tool.execute('execute_code', args))
    reject(() => tool.execute('unknown', { code: 'print(sum([]))' }))
    assert.equal(JSON.parse(tool.execute('execute_code', { code: 'print(sum([]))', reset: false })).output, '0\n')
})

test('ordinary and empty integer collections produce Python list and aggregate output', () => {
    for (const [op, nonempty, empty] of [
        ['sum', '1', '0'],
        ['len', '3', '0'],
        ['min', '-5'],
        ['max', '3'],
        ['sorted', '[-5, 3, 3]', '[]']
    ]) {
        assert.equal(sum('print(' + op + '([3,-5,3]))').output, nonempty + '\n')
        const result = sum('print(' + op + '([]))')
        if (empty !== undefined) assert.equal(result.output, empty + '\n')
        else {
            assert.deepEqual(Object.keys(result).slice(0, 2), ['status', 'output'])
            assert.equal(Object.keys(result).at(-1), 'error')
            assert.equal(result.status, 'error')
            assert.equal(result.exit_code, 1)
            assert.equal(result.error, 'ValueError: ' + op + '() iterable argument is empty')
            assert.equal(result.stdout_bytes_total, 0)
            assert.equal(result.output, '\n--- stderr ---\n' + result.error + '\n')
        }
    }
    assert.equal(sum('print(sorted([9007199254740993, 0, -9007199254740994]))').output, '[-9007199254740994, 0, 9007199254740993]\n')
})

test('ranked literal collection prefixes use Python ordering, signs and list formatting', () => {
    for (const [code, output] of [
        ['print(sorted([25,-7,23,0,24,25], reverse=True)[:5])', '[25, 25, 24, 23, 0]'],
        ['print(sorted([3,-5,3], reverse=True))', '[3, 3, -5]'],
        ['print(sorted([2,5,-9], reverse=False))', '[-9, 2, 5]'],
        ['print(sorted([4,-8,0,3])[:2])', '[-8, 0]'],
        ['print(sorted([4,-8], reverse=True)[:0])', '[]'],
        ['print(sorted([1,-1], reverse=True)[:128])', '[1, -1]'],
        [
            'print(sorted([-9007199254740995, 9007199254740993, 9007199254740992], reverse=True)[:2])',
            '[9007199254740993, 9007199254740992]'
        ],
        ['print(sorted([], reverse=True)[:5])', '[]'],
        ['print( sorted( [2, 1,] , reverse = True ) [ : 1 ] )', '[2]']
    ]) {
        tool.validate('execute_code', { code })
        const packet = sum(code)
        assert.equal(packet.output, output + '\n')
        assert.equal(packet.stdout_bytes_total, Buffer.byteLength(packet.output))
        assert.equal(packet.exit_code, 0)
    }
})

test('the sort accepts only its fixed Boolean direction and bounded literal prefix', async () => {
    for (const code of [
        'print(max([1],reverse=True))',
        'print(len([1])[:1])',
        'print(sorted([1],reverse=1))',
        'print(sorted([1],reverse=true))',
        'print(sorted([1],reverse=True,reverse=True))',
        'print(sorted([1], key=abs))',
        'print(sorted([1], key=lambda v: v))',
        'print(sorted([1])[:-2])',
        'print(sorted([1])[:len([1])])',
        'print(sorted([1])[:129])',
        'print(sorted([1])[:1:1])',
        'print(sorted([1])[:01])'
    ])
        for (const method of ['validate', 'execute'])
            await assert.rejects(
                async () => tool[method]('execute_code', { code }),
                (e) => e.code === 'native_unsupported' && !e.message.includes('private-case')
            )
})

test('native code collects, projects and ranks bounded rows with released Python formatting', async () => {
    const cases = [
        [
            'rows = [{"item":"A", "amount":12}, {"item":"B", "amount":8}]\namounts = []\nfor row in rows:\n    amounts.append(row["amount"])\nprint(sum(amounts), len(rows))',
            '20 2\n'
        ],
        [
            'rows = [(" Beta ",3), ("Alpha",5)]\nreport = []\nfor label, count in rows:\n    report.append((label.strip().lower(), count * 2))\nprint(sorted(report))',
            "[('alpha', 10), ('beta', 6)]\n"
        ],
        [
            'cols = ["item","units"]\nrows = []\nfor pair in [("A", 3), ("B", 7)]:\n    rows.append(dict(zip(cols, pair)))\nprint(rows[1].get("units", 0))',
            '7\n'
        ],
        [
            'totals = {"a":3,"b":7}\nrows = []\nfor name, value in totals.items():\n    rows.extend([name, value])\nprint(rows)',
            "['a', 3, 'b', 7]\n"
        ],
        ['rows = []\nfor i, v in enumerate(["x","y"], 4):\n    rows.append([i,v])\nprint(rows)', "[[4, 'x'], [5, 'y']]\n"],
        ['rows = []\nprint(len(rows))\nprint(max(rows))', '0\n\n--- stderr ---\nValueError: max() iterable argument is empty\n']
    ]
    for (const [code, output] of cases) {
        await tool.validate('execute_code', { code })
        const packet = JSON.parse(await tool.execute('execute_code', { code }))
        assert.equal(packet.output, output)
        assert.equal(packet.status, output.includes('stderr') ? 'error' : 'success')
        assert.equal(packet.stdout_bytes_captured, Buffer.byteLength(output.split('\n--- stderr ---')[0]))
    }
})

test('row validation examines unused branches, enforces limits and isolates concurrent cells', async () => {
    const invalid = [
        'rows=[]\nfor x in rows:\n    import os\nprint(rows)',
        'rows=[]\nfor x in rows:\n    x.clear()\nprint(rows)',
        'rows=[]\nfor x in rows:\n    x = sum([1], [2])\nprint(rows)',
        'rows=[]\nfor x in rows:\n    x = x.items(4)\nprint(rows)',
        'rows=[]\nrows.append(open("private-case"))\nprint(rows)',
        'rows=[]\nprint(rows.__class__)',
        'rows=[]\nwhile rows:\n    rows.append(1)\nprint(rows)',
        'rows=[]\nprint(list(range(1000000000)))',
        'rows=[]\nprint(' + '"x"'.repeat(1025) + ')',
        'rows=[]\nprint(' + '2'.repeat(65) + ')',
        'rows=[]\nprint(enumerate(rows))'
    ]
    for (const code of invalid)
        for (const method of ['validate', 'execute']) {
            await assert.rejects(
                async () => tool[method]('execute_code', { code }),
                (e) => e.code === 'native_unsupported' && !e.message.includes('private-case')
            )
        }
    for (const code of [
        'rows=[]\nrows.append(rows)\nprint(rows)',
        'rows=[1,2]\nfor row in rows:\n    rows.append(1)\nprint(rows)',
        'rows=[1]\nprint(rows * 1000000000)'
    ])
        await assert.rejects(tool.execute('execute_code', { code }), { code: 'native_unsupported' })
    const packets = await Promise.all([3, 18, -5].map((n) => tool.execute('execute_code', { code: 'rows=[' + n + ']\nprint(sum(rows))' })))
    assert.deepEqual(
        packets.map((p) => JSON.parse(p).output),
        ['3\n', '18\n', '-5\n']
    )
    const independent = JSON.parse(await tool.execute('execute_code', { code: 'other=[]\nprint(rows)' }))
    assert.equal(independent.error, "NameError: name 'rows' is not defined")
})

test('concurrent row work is bounded and cancellation frees capacity before dispatch', async () => {
    const code = 'rows=[2, 3]\nprint(sum(rows))'
    const controllers = Array.from({ length: 68 }, () => new AbortController())
    const pending = controllers.map((controller) =>
        openNativeNumericCode(role, 'on-demand', undefined, controller.signal).execute('execute_code', { code })
    )
    const observed = Promise.allSettled(pending)
    const overflow = assert.rejects(tool.execute('execute_code', { code }), { code: 'busy' })
    controllers.forEach((c) => c.abort())
    await overflow
    assert.ok((await observed).every((r) => r.status === 'rejected' && r.reason.name === 'AbortError'))
    const results = await Promise.all(
        Array.from({ length: 16 }, (_, i) => tool.execute('execute_code', { code: 'rows=[' + i + ']\nprint(sum(rows))' }))
    )
    assert.deepEqual(
        results.map((p) => JSON.parse(p).output),
        Array.from({ length: 16 }, (_, i) => i + '\n')
    )
})

test('row aggregation binds just the selected upload and rechecks ownership at validation, read and return', async () => {
    const original = ['item,units', '"Blue, A",5', 'Red,13', ''].join('\r\n')
    const source = 'uploads/units.csv'
    const seen = []
    let revokeAfterRead = false
    const csv = openNativeNumericCode(role, 'on-demand', {
        accepts: () => false,
        csvRows(path, withData) {
            seen.push([path, withData])
            if (path !== source) throw Object.assign(new Error('source unavailable'), { code: 'native_unsupported' })
            if (revokeAfterRead && !withData && seen.some(([, read]) => read))
                throw Object.assign(new Error('changed'), { code: 'harness_changed' })
            if (withData) return { source, data: Buffer.from(original).toString('base64') }
        }
    })
    for (const statement of [
        'rows = list(csv.DictReader(open("uploads/units.csv")))',
        'with open("uploads/units.csv", "r", newline="", encoding="utf-8") as f:\n    rows = list(csv.DictReader(f))'
    ]) {
        const args = {
            code:
                'import csv\n' +
                statement +
                '\ncounts=[]\nfor row in rows:\n    counts.append(int(row["units"]))\nprint(rows[0]["item"], sum(counts))'
        }
        seen.length = 0
        await csv.validate('execute_code', args)
        const result = JSON.parse(await csv.execute('execute_code', args))
        assert.equal(result.output, 'Blue, A 18\n')
        assert.deepEqual(seen, [
            [source, false],
            [source, true],
            [source, false]
        ])
    }
    const code = 'import csv\nrows=list(csv.DictReader(open("uploads/units.csv")))\nprint(len(rows))'
    for (const bad of [
        code.replace('uploads/units.csv', 'uploads/unverified.csv'),
        code.replace('open("uploads/units.csv")', 'open("uploads/units.csv","w")'),
        code.replace('list(csv.DictReader(open("uploads/units.csv")))', 'open("uploads/units.csv").read()'),
        code.replace('print(len(rows))', 'import pathlib\nprint(len(rows))')
    ]) {
        await assert.rejects(csv.validate('execute_code', { code: bad }), { code: 'native_unsupported' })
        await assert.rejects(csv.execute('execute_code', { code: bad }), { code: 'native_unsupported' })
    }
    await assert.rejects(tool.execute('execute_code', { code }), { code: 'native_unsupported' })
    seen.length = 0
    revokeAfterRead = true
    await assert.rejects(csv.execute('execute_code', { code }), { code: 'harness_changed' })
})

test('saved table idioms group rows, filter projected values and preserve local comprehension scope', async () => {
    const examples = [
        [
            'rows=[("North",7),("South",3),("North",12),("South",-1)]\ntotals={}\nfor key,amount in rows:\n    if amount > 0:\n        if key not in totals:\n            totals[key]=0\n        totals[key]+=amount\nprint(totals)',
            "{'North': 19, 'South': 3}\n"
        ],
        ['rows=[{"n":3},{"n":-2},{"n":17}]\nr="outer"\nchosen=[r["n"] for r in rows if 0 < r["n"] < 10]\nprint(chosen,r)', '[3] outer\n'],
        [
            'totals={"north":1,"south":2}\nfor k,v in totals.items():\n    print(k,v)\n    totals["south"]+=1\nprint(sum(totals.values()))',
            'north 1\nsouth 3\n5\n'
        ],
        ['totals={"north":1,"south":2}\nfor k,v in list(totals.items()):\n    print(k,v)\n    totals["south"]+=1', 'north 1\nsouth 2\n'],
        ['rows=[]\nfor i in range(5,0,-2):\n    rows.append("last" if i == 1 else i)\nprint(rows)', "[5, 3, 'last']\n"]
    ]
    for (const [code, result] of examples) {
        await tool.validate('execute_code', { code })
        assert.equal(JSON.parse(await tool.execute('execute_code', { code })).output, result)
    }
    for (const code of [
        'rows=[]\nif rows:\n    import os\nprint(rows)',
        'rows=[]\nprint([r.__class__ for r in rows])',
        'rows=[]\nprint([i for i in rows for j in rows])',
        'rows=[]\nprint([i for i in range(129)])',
        'rows=[]\nrows[0].v=5\nprint(rows)'
    ])
        await assert.rejects(tool.validate('execute_code', { code }), { code: 'native_unsupported' })
})

test('JSON row inputs and outputs preserve Python formatting and the same verified CSV binding', async () => {
    const decode = 'import json\nrows = json.loads(\'[{"q":4},{"q":-1}]\')\nprint(sum([row["q"] for row in rows]))'
    const encode =
        'import json\nrow = {"z":"café","a":[True,None]}\nprint(json.dumps(row, sort_keys=True, ensure_ascii=False, separators=(",",":")))'
    const jsonTool = openNativeNumericCode(role, 'on-demand')
    for (const [code, expected] of [
        [decode, '3\n'],
        [encode, '{"a":[true,null],"z":"café"}\n']
    ]) {
        await jsonTool.validate('execute_code', { code })
        const result = JSON.parse(await jsonTool.execute('execute_code', { code }))
        assert.equal(result.status, 'success')
        assert.equal(result.output, expected)
        assert.equal(result.stdout_bytes_captured, Buffer.byteLength(expected))
    }
    const csv = 'A,B\n3,4\n'
    const rowsRead = []
    const bound = openNativeNumericCode(role, 'on-demand', {
        accepts: () => false,
        csvRows: (source, read) => {
            assert.equal(source, 'managed/me.csv')
            rowsRead.push(read)
            return read ? { source, data: Buffer.from(csv).toString('base64') } : undefined
        }
    })
    for (const imports of ['import json, csv', 'import csv\nimport json']) {
        const args = { code: imports + '\nrows=list(csv.DictReader(open("managed/me.csv")))\nprint(json.dumps(rows, sort_keys=True))' }
        await bound.validate('execute_code', args)
        assert.equal(JSON.parse(await bound.execute('execute_code', args)).output, '[{"A": "3", "B": "4"}]\n')
    }
    assert.deepEqual(rowsRead, [false, true, false, false, true, false])
})

test('JSON data operations reject undeclared modules, callbacks, excessive data and custom file codecs', async () => {
    const rows = 'data = []\n'
    for (const code of [
        rows + 'print(json.dumps(data))',
        'import json\njson = {}\nprint(json.dumps(json))',
        'import json\n' + rows + 'print(json.dumps(data, default=print))',
        'import json\n' + rows + 'print(json.dumps(data, indent=20))',
        'import json\n' + rows + 'print(json.load("file.json"))',
        'import json\n' + rows + 'print(json.loads("1", parse_int=str))',
        'import json\n' + rows + 'print(json.dumps(data, separators=(";",":")))',
        'import json\n' + rows + 'if False:\n    json.dump(data,"out")'
    ]) {
        await assert.rejects(async () => tool.validate('execute_code', { code }), { code: 'native_unsupported' })
        await assert.rejects(async () => tool.execute('execute_code', { code }), { code: 'native_unsupported' })
    }
    const oversize = 'import json\nrows=json.loads("[' + Array(129).fill(1).join(',') + ']")\nprint(len(rows))'
    await assert.rejects(async () => tool.execute('execute_code', { code: oversize }), { code: 'native_unsupported' })
    const malformed = 'import json\nprint("start")\nrows=json.loads("{")'
    const packet = JSON.parse(await tool.execute('execute_code', { code: malformed }))
    assert.equal(packet.exit_code, 1)
    assert.equal(packet.stdout_bytes_captured, 6)
    assert.equal(packet.output, 'start\n\n--- stderr ---\n' + packet.error + '\n')
    assert.match(packet.error, /^json\.decoder\.JSONDecodeError:/)
})

test('a verified CSV can produce one byte-exact file with the current File Access grant', async () => {
    const path = 'uploads/orders.csv'
    let contents = 'SKU,Units\r\n"Blue, A",5\r\n"café ""X""",13\r\n'
    const checks = []
    const written = []
    const sampler = {
        accepts: () => false,
        csvRows(source, read) {
            if (source !== path) throw Object.assign(new Error('unverified input'), { code: 'native_unsupported' })
            checks.push(read)
            if (read) return { source, data: Buffer.from(contents).toString('base64') }
        }
    }
    const files = {
        async execute(name, args) {
            assert.equal(name, 'write_csv_output')
            written.push(args)
            return { error: false }
        }
    }
    const roleWithFiles = { ...role, fileAccess: true }
    const writer = openNativeNumericCode(roleWithFiles, 'on-demand', sampler, undefined, undefined, files)
    const read = 'import csv\nwith open("uploads/orders.csv", "r", newline="") as original:\n    rows = list(csv.DictReader(original))\n'
    const opening = 'with open("output/result.csv", "w", newline="", encoding="utf-8") as destination:\n'
    const dict =
        read +
        opening +
        '    writer = csv.DictWriter(destination, fieldnames=["SKU","Units"])\n    writer.writeheader()\n    writer.writerows(rows)'
    const simple =
        read +
        opening +
        '    writer = csv.writer(destination)\n    writer.writerow(["SKU","Units"])\n    writer.writerows([[row["SKU"], row["Units"]] for row in rows])'
    for (const code of [dict, simple]) {
        checks.length = 0
        const args = { code }
        await writer.validate('execute_code', args)
        const result = JSON.parse(await writer.execute('execute_code', args))
        assert.deepEqual(checks, [false, true, false, false])
        assert.equal(result.output, '')
        assert.equal(result.exit_code, 0)
        assert.deepEqual(written.at(-1), { path: 'output/result.csv', content: contents })
    }
    const token = 'ghp_' + 'QAFakeAbc123'.repeat(3)
    contents = 'SKU,Units\r\n' + token + ',2\r\n'
    const printed = JSON.parse(await writer.execute('execute_code', { code: dict + '\nprint(rows[0]["SKU"])' }))
    assert.equal(printed.output, 'ghp_QA...c123\n')
    assert.equal(printed.stdout_bytes_total, Buffer.byteLength(token + '\n'))
    assert.equal(written.at(-1).content, contents)
    contents = 'SKU,Units\r\n'
    assert.equal(JSON.parse(await writer.execute('execute_code', { code: dict })).exit_code, 0)
    assert.equal(written.at(-1).content, contents)
    contents = 'SKU,Units,Extra\r\nA,12,private\r\n'
    const previous = written.length
    const missingField = JSON.parse(await writer.execute('execute_code', { code: dict }))
    assert.equal(missingField.exit_code, 1)
    assert.match(missingField.error, /^ValueError:/)
    assert.equal(written.length, previous)
    for (const code of [
        dict.replace('uploads/orders.csv', 'uploads/other.csv'),
        dict.replace('output/result.csv', '../result.csv'),
        dict.replace(opening, 'csv = 0\n' + opening),
        dict.replace(opening, 'open = []\n' + opening),
        dict.replace('output/result.csv', 'output/sub/result.csv'),
        dict.replace('output/result.csv', 'output/result.txt'),
        dict.replace('"w"', '"a"'),
        dict.replace('    writer.writeheader()', '    destination.flush()'),
        dict + '\nprint(destination)',
        dict + '\n' + opening + '    other = csv.writer(destination)\n    other.writerow([])',
        'import csv\nrows=[]\n' + opening + '    writer = csv.writer(destination)\n    writer.writerows(rows)'
    ]) {
        await assert.rejects(async () => writer.validate('execute_code', { code }), { code: 'native_unsupported' })
        await assert.rejects(async () => writer.execute('execute_code', { code }), { code: 'native_unsupported' })
    }
    for (const unauthorized of [
        openNativeNumericCode(role, 'on-demand', sampler, undefined, undefined, files),
        openNativeNumericCode(roleWithFiles, 'on-demand', sampler),
        openNativeNumericCode(roleWithFiles, 'on-demand', undefined, undefined, undefined, files)
    ])
        await assert.rejects(async () => unauthorized.execute('execute_code', { code: dict }), { code: 'native_unsupported' })
    contents = 'SKU,Units\r\nA,1\r\n'
    const large =
        read +
        'text = "é".upper()\n' +
        opening +
        '    writer = csv.writer(destination)\n    writer.writerows([[text * 200] for row in range(24)])'
    await assert.rejects(writer.execute('execute_code', { code: large }), { code: 'native_unsupported' })
    assert.equal(written.length, previous)
    const revoked = openNativeNumericCode(
        roleWithFiles,
        'on-demand',
        {
            accepts: () => false,
            csvRows(source, read) {
                if (!read && checks.at(-1) === true) throw Object.assign(new Error('changed publication'), { code: 'harness_changed' })
                return sampler.csvRows(source, read)
            }
        },
        undefined,
        undefined,
        files
    )
    checks.length = 0
    await assert.rejects(revoked.execute('execute_code', { code: dict }), { code: 'harness_changed' })
    assert.equal(written.length, previous)
})

test('bounded row output strips display escapes and masks synthetic credentials while retaining captured byte counts', async () => {
    const token = 'ghp_' + 'QAFakeAbc123'.repeat(3)
    const painted = '\x1b[31m红\x1b[0m'
    const values = [token, painted, 'safe-label', 'amount=17']
    const stdout = values.join('\n') + '\n'
    const cell = (code) => tool.execute('execute_code', { code }).then(JSON.parse)
    const result = await cell('rows = ' + JSON.stringify(values) + '\nfor value in rows:\n    print(value)')
    assert.equal(result.output, 'ghp_QA...c123\n红\nsafe-label\namount=17\n')
    assert.equal(result.exit_code, 0)
    assert.equal(result.stdout_bytes_total, Buffer.byteLength(stdout))
    assert.equal(result.stdout_bytes_captured, result.stdout_bytes_total)
    assert.equal(result.stdout_bytes_omitted, 0)
    const failed = await cell('rows = {}\nprint("progress")\nprint(rows[' + JSON.stringify(token + 'Absent') + '])')
    assert.equal(failed.exit_code, 1)
    assert.equal(failed.error, "KeyError: 'ghp_QA...sent'")
    assert.equal(failed.output, 'progress\n\n--- stderr ---\n' + failed.error + '\n')
    assert.equal(failed.stdout_bytes_total, Buffer.byteLength('progress\n'))
})

test('sums bounded row projections without exposing an iterator or its local bindings', async () => {
    for (const [code, expected] of [
        ['rows = [["egg", 1], ["café", 4], ["🍎", -2]]\nprint(sum(len(row[0]) for row in rows))', '8'],
        ['rows = [{"n": 5}, {"n": 0}, {"n": 9}]\nprint(sum(row["n"] > 0 for row in rows))', '2'],
        ['groups = {"north": [2, 4], "south": [], "east": [9]}\nprint(sum(len(group) for group in groups.values()))', '3'],
        ['row = [33]\nrows = [3, 4]\nprint(sum(row for row in rows if row > 3), row[0])', '4 33'],
        ['rows = []\nprint(sum(x for x in rows))', '0'],
        ['rows = []\nprint(sum(i for i in range(128)))', '8128']
    ]) {
        const args = { code }
        await tool.validate('execute_code', args)
        const packet = JSON.parse(await tool.execute('execute_code', args))
        assert.equal(packet.output, expected + '\n')
        assert.equal(packet.exit_code, 0)
    }
    const bad = { code: 'rows = [{"n":"bad"}, {}]\nprint(sum(row["n"] for row in rows))' }
    const failure = JSON.parse(await tool.execute('execute_code', bad))
    assert.match(failure.error, /^TypeError:/)
    for (const source of [
        'g = (x for x in rows)\nprint(g)',
        'print(list(x for x in rows))',
        'print(sum(a for a in rows for b in rows))',
        'print(sum(i for i in range(129)))',
        'print(sum(unknown(x) for x in rows))'
    ]) {
        const args = { code: 'rows = []\n' + source }
        await assert.rejects(tool.validate('execute_code', args), { code: 'native_unsupported' })
        await assert.rejects(tool.execute('execute_code', args), { code: 'native_unsupported' })
    }
})

test('named header and ID sequences can be counted for distinctness with Python equality and bounded work', async () => {
    assert.match(tool.tools[0].function.description, /len\(set\(ids\)\)/)
    for (const [code, output] of [
        ['headers = ["Day", "Note", "Day"]\nids = (3, 7, 3, 8, 7)\nprint(len(set(headers)) == len(headers), len(set(ids)))', 'False 3\n'],
        ['values = [1, 1.0, True, False, 0, None, "1"]\nprint(len(set(values)))', '4\n'],
        ['empty = []\nprint(len(set(empty)))', '0\n'],
        ['ids = list(range(128))\nprint(len(set(ids)))', '128\n'],
        ['set = ["ordinary data"]\nprint(len(set))', '1\n']
    ]) {
        await tool.validate('execute_code', { code })
        const packet = JSON.parse(await tool.execute('execute_code', { code }))
        assert.equal(packet.status, 'success')
        assert.equal(packet.output, output)
    }
    const unhashable = { code: 'ids = [[3], [7]]\nprint("checking")\nprint(len(set(ids)))' }
    await tool.validate('execute_code', unhashable)
    const error = JSON.parse(await tool.execute('execute_code', unhashable))
    assert.equal(error.status, 'error')
    // CPython versions use different wording for the same unhashable list.
    assert.match(error.output, /^checking\n\n--- stderr ---\nTypeError: [^\n]*unhashable type: 'list'[^\n]*\n$/)
    for (const expression of ['len(set(rows, rows))', 'len(set(vals=rows))']) {
        const code = 'rows = []\nfor row in rows:\n    print(' + expression + ')'
        for (const method of ['validate', 'execute'])
            await assert.rejects(async () => tool[method]('execute_code', { code }), { code: 'native_unsupported' })
    }
    for (const code of ['rows=[]\nfor set in rows:\n    print(len(set(rows)))', 'set=[]\nprint(len(set(set)))'])
        for (const method of ['validate', 'execute'])
            await assert.rejects(async () => tool[method]('execute_code', { code }), { code: 'native_unsupported' })
    for (const code of [
        'ids = list(range(129))\nprint(len(set(ids)))',
        'ids = list(range(128))\nfor value in ids:\n    n = len(set(ids))\nprint(n)'
    ])
        await assert.rejects(tool.execute('execute_code', { code }), { code: 'native_unsupported' })
})

test('row prefix filters short-circuit and return operands as Python does', async () => {
    for (const [code, output] of [
        [
            'lines = ["", "- one", "ignore", "- two"]\nprint([line for line in lines if line and line.startswith("- ")])',
            "['- one', '- two']\n"
        ],
        [
            'rows = [{"code":"AB-1"}, {}, {"code":"CC-2"}, {"code":"YZ-3"}]\nprint([row["code"] for row in rows if row.get("code") and not row["code"].startswith(("CC", "ZZ"))])',
            "['AB-1', 'YZ-3']\n"
        ],
        [
            'data = {"first":"", "second":5}\nprint(data["first"] or data["second"] or data["missing"], 0 and data["missing"], not [])',
            '5 0 True\n'
        ],
        ['words = ["Café"]\nprint(words[0].startswith("fé", 2), words[0].startswith("fé", 0, 3))', 'True False\n']
    ]) {
        const args = { code }
        await tool.validate('execute_code', args)
        const packet = JSON.parse(await tool.execute('execute_code', args))
        assert.equal(packet.output, output)
        assert.equal(packet.status, 'success')
    }
    const invalidPrefix = JSON.parse(await tool.execute('execute_code', { code: 'rows = ["tea"]\nprint(rows[0].startswith(1))' }))
    assert.match(invalidPrefix.error, /^TypeError:/)
    for (const expr of ['True or unknown()', 'False and unknown()', 'not unknown()', '"x".startswith("x", 0, 1, 2)']) {
        const args = { code: 'rows = []\nprint(' + expr + ')' }
        await assert.rejects(tool.validate('execute_code', args), { code: 'native_unsupported' })
    }
})

test('scalar initialization and printed data expressions use the existing bounded cell and released stdout', async () => {
    for (const [code, output] of [
        ['# adjust selected rows\ntotal = 0\nfor amount in [4, -2, 7]:\n    total += amount\nprint(total)', '9\n'],
        ['threshold = 2 * 3\nprint(sum(n for n in [4, 8, 7] if n >= threshold))', '15\n'],
        ['label = "west"\nprint(label.upper())', 'WEST\n'],
        ['print(sum([1.25, 2.5]))', '3.75\n'],
        ['print(sum([2 * 3]))', '6\n'],
        ['print(sum([4 - 9, --2, 1 + 7]))', '5\n'],
        ['print(sum([1]) + 3)', '4\n'],
        ['print(2 + 3 * 4)', '14\n'],
        ['print(sorted([3, 1])[0])', '1\n'],
        ['print(sum([1]))\nprint(2)', '1\n2\n']
    ]) {
        const args = { code }
        await tool.validate('execute_code', args)
        const packet = JSON.parse(await tool.execute('execute_code', args))
        assert.equal(packet.status, 'success')
        assert.equal(packet.output, output)
        assert.equal(packet.stdout_bytes_total, Buffer.byteLength(output))
    }
    for (const code of [
        'total = 0\nif total:\n    unknown()\nprint(total)',
        'total = sum(range(129))\nprint(total)',
        'print(True or unknown())'
    ])
        for (const phase of ['validate', 'execute'])
            await assert.rejects(async () => tool[phase]('execute_code', { code }), { code: 'native_unsupported' })
})

test('printing a scalar result cannot establish source-backed sum and count evidence', async () => {
    const claim = { field: 'units', values: [7, 3], output: '10 2\n', summary: '10 units in 2 rows' }
    for (const code of ['print(10, 2)', 'total = 10\nprint(total, 2)']) {
        const api = openNativeNumericCode(role, 'on-demand', undefined, undefined, claim)
        const packet = JSON.parse(await api.execute('execute_code', { code }))
        assert.equal(packet.output, claim.output)
        assert.equal(api.confirmedInlineTotal(), undefined)
    }
})

test('bounded Python round preserves ties, precision, types and integer limits', async () => {
    for (const [code, expected] of [
        ['print(round(3.75), round(2.5), round(3.5), round(-2.5))', '4 2 4 -2'],
        ['print(round(2.675, 2), round(3.5, 0), round(-0.001, 2))', '2.67 4.0 -0.0'],
        ['places = -2\nprint(round(1250, places), round(1350, places), round(-1350, places))', '1200 1400 -1400'],
        ['print(round(90071992547409925, -1), round(90071992547409915, -1))', '90071992547409920 90071992547409920'],
        ['print(round(3.5, None), round(True), round(1.25, True))', '4 1 1.2'],
        ['precision = ' + '9'.repeat(64) + '\nprint(round(9, -precision), round(9, precision), round(-0.5, -precision))', '0 9 -0.0'],
        ['round = 4\nprint(round)', '4'],
        ['print(round(ndigits=2, number=2.675), round(1.25, ndigits=1))', '2.67 1.2']
    ]) {
        const args = { code }
        await tool.validate('execute_code', args)
        const packet = JSON.parse(await tool.execute('execute_code', args))
        assert.equal(packet.status, 'success')
        assert.equal(packet.output, expected + '\n')
        assert.equal(packet.stdout_bytes_captured, Buffer.byteLength(packet.output))
    }
    for (const [code, error] of [
        ['round = 4\nprint(round(2.5))', "TypeError: 'int' object is not callable"],
        ['print(round("text"))', "TypeError: type str doesn't define __round__ method"],
        ['print(round(2, 0.5))', "TypeError: 'float' object cannot be interpreted as an integer"]
    ]) {
        const packet = JSON.parse(await tool.execute('execute_code', { code }))
        assert.equal(packet.status, 'error')
        assert.equal(packet.error, error)
    }
    for (const code of [
        'print(round())',
        'print(round(3, number=3))',
        'print(round(2, steps=1))',
        'print(round(ndigits=1))',
        'x = 0\nif x:\n    print(round(1, 2, 3))\nprint(x)'
    ])
        for (const phase of ['validate', 'execute'])
            await assert.rejects(async () => tool[phase]('execute_code', { code }), { code: 'native_unsupported' })
    for (const code of ['print(round(1e200))', 'print(round(' + '9'.repeat(64) + ', -1))'])
        await assert.rejects(tool.execute('execute_code', { code }), { code: 'native_unsupported' })
})

test('delegation-local cells share data aliases and count executions, including Python errors and resets', async () => {
    const open = () => openNativeNumericCode(role, 'on-demand', undefined, undefined, undefined, undefined, true)
    const a = open()
    const b = open()
    const cell = async (owner, code, reset) => {
        const args = reset === undefined ? { code } : { code, reset }
        await owner.validate('execute_code', args)
        return JSON.parse(await owner.execute('execute_code', args))
    }
    const first = await cell(a, 'items = [9007199254740993]\nother = items\ntupled = (items,)')
    assert.equal(first.output, '')
    assert.deepEqual(first.kernel, { mode: 'session', reused: false, execution_count: 1, state_reset: false })
    const second = await cell(a, 'other.append(4)\nprint(sum(tupled[0]))')
    assert.equal(second.output, '9007199254740997\n')
    assert.equal(second.kernel.execution_count, 2)
    assert.equal(second.kernel.reused, true)
    assert.match((await cell(b, 'print(items)')).error, /^NameError:/)
    await cell(b, 'set = [1]\nitems = [2]')
    await assert.rejects(cell(b, 'print(len(set(items)))'), { code: 'native_unsupported' })
    assert.equal((await cell(b, 'print(set)')).output, '[1]\n')
    await cell(a, 'extra = 2\nprint(missing)')
    assert.equal((await cell(a, 'print(extra)')).output, '2\n')
    const reset = await cell(a, 'print(items)', true)
    assert.match(reset.error, /^NameError:/)
    assert.deepEqual(reset.kernel, { mode: 'session', reused: false, execution_count: 1, state_reset: true })
    const queued = await Promise.all([
        a.execute('execute_code', { code: 'n = 0' }),
        a.execute('execute_code', { code: 'n += 7' }),
        a.execute('execute_code', { code: 'print(n)' })
    ])
    assert.equal(JSON.parse(queued[2]).output, '7\n')
    assert.equal((await cell(open(), 'print(sum([6]))', true)).kernel.state_reset, false)
    assert.equal(Object.hasOwn(reset, 'checkpoint'), false)
})

test('retained data from a verified upload requires its original grant on the next cell', async () => {
    const source = 'uploads/receipts.csv'
    let allowed = true
    const sampler = {
        accepts: () => false,
        csvRows(path, data) {
            assert.equal(path, source)
            if (!allowed) throw Object.assign(new Error('This upload is no longer assigned.'), { code: 'harness_changed' })
            if (data) return { source, data: Buffer.from('units\n9\n').toString('base64') }
        }
    }
    const api = openNativeNumericCode({ ...role, fileAccess: true }, 'on-demand', sampler, undefined, undefined, undefined, true)
    await api.execute('execute_code', {
        code: 'import csv\nrows = list(csv.DictReader(open("uploads/receipts.csv")))\ncount = int(rows[0]["units"])'
    })
    assert.equal(JSON.parse(await api.execute('execute_code', { code: 'print(count)' })).output, '9\n')
    allowed = false
    await assert.rejects(api.execute('execute_code', { code: 'print(count)' }), { code: 'harness_changed' })
    const reset = JSON.parse(await api.execute('execute_code', { code: 'print(count)', reset: true }))
    assert.match(reset.error, /^NameError:/)
})

test('an oversized checkpoint preserves the first output and requires reset before reusing data', async () => {
    const api = openNativeNumericCode(role, 'on-demand', undefined, undefined, undefined, undefined, true)
    const src =
        'value = "' +
        'x'.repeat(510) +
        '"\n' +
        Array.from({ length: 20 }, (_, k) => 'items' + k + ' = [value for i in range(8)]').join('\n') +
        '\nprint(123)'
    assert.equal(JSON.parse(await api.execute('execute_code', { code: src })).output, '123\n')
    await assert.rejects(api.execute('execute_code', { code: 'print(items1)' }), { code: 'native_unsupported' })
    assert.equal(JSON.parse(await api.execute('execute_code', { code: 'print(456)', reset: true })).output, '456\n')
})

test('rejected cycles and protected builtin assignments leave the last successful data cell intact', async () => {
    const api = openNativeNumericCode(role, 'on-demand', undefined, undefined, undefined, undefined, true)
    await api.execute('execute_code', { code: 'a = []\nd = {}' })
    for (const code of ['a.append(a)', 'd["self"] = d', 'a.append(d)\nd["link"] = a'])
        await assert.rejects(api.execute('execute_code', { code }), { code: 'native_unsupported' })
    for (const name of ['sum', 'max', 'min', 'sorted', 'len']) {
        for (const code of [name + ' = 0', 'for ' + name + ' in []:\n    print(1)'])
            for (const phase of ['validate', 'execute'])
                await assert.rejects(async () => api[phase]('execute_code', { code }), { code: 'native_unsupported' })
    }
    assert.equal(JSON.parse(await api.execute('execute_code', { code: 'print(a, d)' })).output, '[] {}\n')
    assert.equal(JSON.parse(await api.execute('execute_code', { code: 'print(sum([1]))' })).output, '1\n')
})

test('sorts a bounded saved sequence in either direction with Python ordering and without mutating its input', async () => {
    for (const [code, expected] of [
        ['values = [4, -1, 12, 4]\nprint(sorted(values, reverse=True), values)', '[12, 4, 4, -1] [4, -1, 12, 4]'],
        ['labels = ["z", "a", "z", "A"]\nprint(sorted(labels, reverse=False))', "['A', 'a', 'z', 'z']"],
        ['rows = [(7, "b"), (9, "c"), (7, "a")]\nprint(sorted(rows, reverse=True))', "[(9, 'c'), (7, 'b'), (7, 'a')]"],
        ['print(sorted([1],reverse=True))\nprint(2)', '[1]\n2'],
        ['values = []\nprint(sorted(values, reverse=True))', '[]']
    ]) {
        const args = { code }
        await tool.validate('execute_code', args)
        assert.equal(JSON.parse(await tool.execute('execute_code', args)).output, expected + '\n')
    }
    const args = { code: 'values=[3, "two"]\nprint(sorted(values, reverse=True))' }
    assert.match(JSON.parse(await tool.execute('execute_code', args)).error, /^TypeError:/)
    for (const option of ['key=lambda v: v', 'reverse=2', 'reverse=True, reverse=False', 'reverse=unapproved()', 'key=int'])
        for (const phase of ['validate', 'execute'])
            await assert.rejects(
                async () =>
                    tool[phase]('execute_code', { code: 'values=[]\nif values:\n    print(sorted(values, ' + option + '))\nprint(1)' }),
                { code: 'native_unsupported' }
            )
})

test('public numeric failure details redact complete URLs before truncating by Unicode code point', async () => {
    const secret = 'synthetic-query-value-for-redaction'
    const text =
        'START ' +
        '📦'.repeat(260) +
        ' https://example.invalid/?access_token=' +
        secret +
        ' ' +
        'word '.repeat(400) +
        ' https://user:' +
        secret +
        '@example.invalid/end FINAL'
    const { preview } = await dataRows('failure_preview', text)
    assert.equal([...preview].length, 1200)
    assert.ok(preview.startsWith('START ') && preview.endsWith('FINAL'))
    assert.equal([...preview].slice(300, 305).join(''), ' ... ')
    assert.ok(!preview.includes(secret) && !preview.includes('synthetic-query'))
})

test('a code-only delegation can replace its own CSV and cannot read or publish paths from another workspace', async () => {
    const open = (allowed) => openNativeNumericCode(role, 'on-demand', undefined, undefined, undefined, undefined, true, allowed)
    const owner = open(true)
    const separate = open(true)
    const code = (name, value) =>
        'import csv\nwith open(' +
        JSON.stringify(name) +
        ', "w", newline="") as out:\n' +
        '    writer = csv.writer(out)\n    writer.writerow(["units", ' +
        JSON.stringify(value) +
        '])'
    const run = (api, source) => api.execute('execute_code', { code: source })
    const content = () => Buffer.from(owner.generatedFiles()[0].base64, 'base64').toString('utf8')
    await run(owner, code('inventory.csv', 'piñata, blue'))
    assert.equal(content(), 'units,"piñata, blue"\r\n')
    await run(owner, code('inventory.csv', 'a"b'))
    assert.equal(owner.generatedFiles().length, 1)
    assert.equal(content(), 'units,"a""b"\r\n')
    assert.deepEqual(separate.generatedFiles(), [])

    const issued = owner.tools[0].function.description.match(/\/turn-artifacts\/[a-f0-9-]{36}/)[0]
    const fullName = issued + '/Year End.CSV'
    await run(owner, code(fullName, 'final'))
    assert.equal(owner.generatedFiles()[1].name, 'Year End.CSV')
    assert.equal(Buffer.from(owner.generatedFiles()[1].base64, 'base64').toString(), 'units,final\r\n')
    for (const path of [fullName, issued + '/../Year End.CSV'])
        await assert.rejects(run(separate, code(path, 'bad')), { code: 'native_unsupported' })
    await assert.rejects(run(owner, code(issued + '/../Year End.CSV', 'bad')), { code: 'native_unsupported' })
    const variableCell = (setup) => code('unused.csv', 'named').replace('with open("unused.csv"', setup + '\nwith open(output_file')
    await run(owner, variableCell('root = ' + JSON.stringify(issued) + '\noutput_file = root + "/Totals.CsV"'))
    assert.equal(owner.generatedFiles().at(-1).name, 'Totals.CsV')
    const destination = 'import csv\nwith open(output_file'
    const remembered = code('unused.csv', 'retained').replace('import csv\nwith open("unused.csv"', destination)
    await run(owner, 'output_file = "next.CSV"')
    await run(owner, remembered)
    assert.equal(owner.generatedFiles().at(-1).name, 'next.CSV')
    await assert.rejects(run(separate, remembered), { code: 'native_unsupported' })
    await assert.rejects(owner.execute('execute_code', { code: remembered, reset: true }), { code: 'native_unsupported' })

    for (const setup of [
        'output_file = "ok.csv"\nif True:\n    output_file = "../wrong.csv"',
        'output_file = ' + JSON.stringify(issued) + ' + "/../wrong.csv"',
        'output_file = missing_path'
    ])
        await assert.rejects(run(owner, variableCell(setup)), { code: 'native_unsupported' })

    for (const name of ['../inventory.csv', '/inventory.csv', 'output/inventory.csv', 'uploads/input.csv', 'inventory.txt'])
        await assert.rejects(run(owner, code(name, 'bad')), { code: 'native_unsupported' })
    await assert.rejects(run(open(false), code('inventory.csv', 'bad')), { code: 'native_unsupported' })
    await assert.rejects(run(owner, 'with open("inventory.csv", "r") as source:\n    print(source.read())'), { code: 'native_unsupported' })
    const failure = JSON.parse(await run(owner, code('inventory.csv', 'failed') + '\nprint(undefined_name)'))
    assert.match(failure.error, /NameError/)
    assert.equal(content(), 'units,"a""b"\r\n')
})
