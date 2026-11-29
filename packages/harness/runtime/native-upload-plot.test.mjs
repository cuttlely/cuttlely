import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { parseCsvChartRequest, selectedCsvChartIndex } from '../uploads.mjs'
import { openUploadPlot } from './native-upload-plot.mjs'

const require = createRequire(import.meta.url)
const source = 'uploads/sales.csv'
const mixed = { name: 'assets', fileAccess: true, codeExecution: true, shell: true, browser: true }
const code = { ...mixed, shell: false, browser: false }
const bar = 'Create a bar chart of "Net" by "Region" from the attached CSV.'
const line = '/plot_csv {"kind":"line","x":"Region","y":"Net"}'
const data = 'Region,Net\nA,-30\nB,53\nC,100\nD,0\n'
function turn(question, csv = data) {
    return {
        checkRole() {},
        managedFileOwner: 'test-owner',
        sampleInputs: new Set([source]),
        managedUploads: { [source]: Buffer.from(csv).toString('base64') },
        moduleOptions: { nativeSourceTurn: { question } },
        reportUpload: { source, proof: { length: question.length, hash: createHash('sha256').update(question).digest('hex') } },
        assertNativeAuthority() {}
    }
}
function args(tool) {
    return { code: tool.tool.function.description.split('code argument:\n')[1] }
}

test('the saved code role draws a requested CSV bar or line from ordered rows and returns a real PNG', async () => {
    const { loadImage, createCanvas } = require('@napi-rs/canvas')
    for (const [question, role] of [
        [bar, code],
        [line, mixed]
    ]) {
        const context = turn(question),
            tool = openUploadPlot(context, role),
            input = args(tool)
        assert.ok(input.code.includes(question === bar ? 'ax.bar(' : 'ax.plot('))
        const reply = JSON.parse(await tool.execute(input))
        assert.equal(reply.status, 'success')
        assert.equal(reply.output, '')
        assert.equal(reply.tool_calls_made, 0)
        assert.equal(JSON.parse(await tool.execute({ ...input, reset: false })).status, 'success')
        const { artifact, text } = tool.finish()
        assert.equal(artifact.name, 'chart.png')
        assert.equal(artifact.specialist, role.name)
        assert.match(text, /4 uploaded CSV rows/)
        const png = await loadImage(Buffer.from(artifact.base64, 'base64'))
        assert.equal(png.width, 1024)
        assert.equal(png.height, 480)
        const canvas = createCanvas(png.width, png.height),
            ctx = canvas.getContext('2d')
        ctx.drawImage(png, 0, 0)
        const colored = (x, y) => [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3).join(',') === '35,116,151'
        // The second plotted point is 53 on a scale from -30 to 100.
        assert.ok(colored(431, 160) || colored(431, 161))
        assert.equal(colored(431, 175), question === bar)
        if (question === line) assert.ok(colored(544, 103) || colored(544, 104))
    }
})

test('chart scope requires the original question, current single upload and complete saved grants', () => {
    for (const role of [
        { ...mixed, fileAccess: false },
        { ...mixed, codeExecution: false },
        { ...mixed, browser: false },
        { ...mixed, modules: [{}] },
        { ...mixed, trustedOutputs: [{}] }
    ])
        assert.equal(openUploadPlot(turn(bar), role), undefined)
    const modifications = [
        (c) => {
            delete c.reportUpload
        },
        (c) => {
            delete c.checkRole
        },
        (c) => {
            c.replay = true
        },
        (c) => {
            delete c.managedFileOwner
        },
        (c) => {
            c.sampleInputs.clear()
        },
        (c) => {
            c.moduleOptions.nativeSourceTurn.question = line
        }
    ]
    for (const modify of modifications) {
        const c = turn(bar)
        modify(c)
        assert.equal(openUploadPlot(c, code), undefined)
    }
    for (const question of [
        bar + ' Also browse the web.',
        '/plot_csv {"kind":"scatter","x":"Region","y":"Net"}',
        '/plot_csv {"kind":"line","x":"Region","y":"Region"}',
        '/plot_csv {"kind":"bar","x":"Region","y":"Net","file":"other.png"}'
    ])
        assert.equal(openUploadPlot(turn(question), mixed), undefined)
})

test('other code, axes, files, output types and styling fail before a receipt or chart is available', () => {
    const tool = openUploadPlot(turn(bar), mixed),
        approved = args(tool)
    for (const c of [
        approved.code + '\nprint(1)',
        approved.code.replace('sales.csv', 'other.csv'),
        approved.code.replace('ax.bar', 'ax.barh'),
        approved.code.replace('chart.png', 'other.png'),
        approved.code.replace('ax.set_xlabel', 'ax.set_title')
    ])
        assert.throws(() => tool.validate({ code: c }), { code: 'native_unsupported' })
    assert.throws(() => tool.validate({ ...approved, reset: true }), { code: 'native_unsupported' })
    assert.throws(() => tool.finish(), { code: 'empty_output' })
})
test('malformed or over-limit chart data cannot deliver partial graphics', async () => {
    for (const bad of [
        data.replace('C,100', 'C,NaN'),
        data.replace('B,53', 'A,53'),
        data.replace('Net', 'Other'),
        data.replace('D,0', 'D,0,extra'),
        'Region,Net\nA,2\n',
        'Region,Net\n' + Array.from({ length: 33 }, (_, i) => i + ',' + i).join('\n')
    ]) {
        const tool = openUploadPlot(turn(line, bad), code)
        await assert.rejects(tool.execute(args(tool)), { code: 'invalid_report' })
        assert.throws(() => tool.finish(), { code: 'empty_output' })
    }
})
test('cancelled and revoked publication refuse completed staged bytes', async () => {
    for (const change of [
        (c) => {
            c.workSignal = AbortSignal.abort()
        },
        (c) => {
            c.assertNativeAuthority = () => {
                throw new Error('publication changed')
            }
        }
    ]) {
        const c = turn(bar),
            tool = openUploadPlot(c, mixed)
        await tool.execute(args(tool))
        change(c)
        assert.throws(() => tool.finish())
    }
})

test('the original signed title and fitted label margins affect the rendered PNG', async () => {
    const { loadImage, createCanvas } = require('@napi-rs/canvas')
    const title = 'November forecast "A"'
    const request = (extra = {}) => '/plot_csv ' + JSON.stringify({ kind: 'bar', x: 'Region', y: 'Net', ...extra })
    const c = turn(request({ layout: 'tight', title }))
    const tool = openUploadPlot(c, mixed),
        input = args(tool)
    assert.ok(input.code.includes('fig.tight_layout()'))
    assert.ok(input.code.includes('fontsize=14, fontweight="bold", loc="left"'))
    assert.throws(() => tool.validate({ code: input.code.replace('November forecast', 'Other title') }), { code: 'native_unsupported' })
    assert.throws(() => tool.validate({ code: input.code.replace('fig.tight_layout()', 'fig.tight_layout(pad=20)') }), {
        code: 'native_unsupported'
    })
    await tool.execute(input)
    const result = await loadImage(Buffer.from(tool.finish().artifact.base64, 'base64'))
    const canvas = createCanvas(1024, 480),
        ctx = canvas.getContext('2d')
    ctx.drawImage(result, 0, 0)
    const expected = createCanvas(1024, 480).getContext('2d')
    expected.fillStyle = 'white'
    expected.fillRect(0, 0, 1024, 480)
    expected.font = '14px sans-serif'
    const margin = Math.ceil(Math.max(...['-30', '100'].map((x) => expected.measureText(x).width))) + 24
    expected.font = 'bold 19px sans-serif'
    expected.fillStyle = '#27374a'
    expected.fillText(title, margin, 25)
    const actualTitle = ctx.getImageData(0, 0, 1024, 31).data,
        want = expected.getImageData(0, 0, 1024, 31).data
    assert.ok(want.some((v) => v < 200))
    assert.deepEqual(actualTitle, want)
    const styled = openUploadPlot(turn(request({ title })), mixed)
    await styled.execute(args(styled))
    assert.notEqual(styled.finish().artifact.base64, tool.finish().artifact.base64)
    for (const bad of [
        { title: '' },
        { title: 'x'.repeat(81) },
        { title: ['x'] },
        { layout: 'outside' },
        { title: 'hidden\u202Etitle' },
        { format: 'svg' }
    ])
        assert.equal(openUploadPlot(turn(request(bad)), mixed), undefined)
})

test('the caller can request y guides, an upper-left series legend and round line markers', async () => {
    const { loadImage, createCanvas } = require('@napi-rs/canvas')
    const request = (extra) => '/plot_csv ' + JSON.stringify({ kind: 'line', x: 'Region', y: 'Net', ...extra })
    const chart = async (extra) => {
        const tool = openUploadPlot(turn(request(extra)), mixed)
        await tool.execute(args(tool))
        const image = await loadImage(Buffer.from(tool.finish().artifact.base64, 'base64'))
        const ctx = createCanvas(1024, 480).getContext('2d')
        ctx.drawImage(image, 0, 0)
        return ctx
    }
    const lineOptions = { marker: 'o', grid: 'y', legend: 'upper left' }
    const enabled = await chart(lineOptions),
        none = await chart({})
    const pixel = (ctx, x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data)
    const ref = createCanvas(1024, 480).getContext('2d')
    ref.fillStyle = 'white'
    ref.fillRect(0, 0, 1024, 480)
    ref.strokeStyle = 'rgba(176,176,176,.25)'
    ref.beginPath()
    ref.moveTo(92, 125.5)
    ref.lineTo(996, 125.5)
    ref.stroke()
    assert.deepEqual(pixel(enabled, 96, 125), pixel(ref, 96, 125))
    assert.deepEqual(pixel(none, 96, 125), [255, 255, 255, 255])
    // An ordinary line passes through the datum. Only a circular marker colors this off-line pixel.
    const pointY = Math.round(362 - ((53 + 30) / 130) * 316)
    assert.deepEqual(pixel(enabled, 431, pointY + 3), [35, 116, 151, 255])
    assert.deepEqual(pixel(none, 431, pointY + 3), [255, 255, 255, 255])
    ref.fillStyle = '#27374a'
    ref.font = '14px sans-serif'
    ref.fillText('Net', 134, 64)
    const expectedLabel = ref.getImageData(134, 49, 70, 19).data
    assert(expectedLabel.some((n) => n < 150))
    assert.deepEqual(enabled.getImageData(134, 49, 70, 19).data, expectedLabel)
    assert.notDeepEqual(none.getImageData(134, 49, 70, 19).data, expectedLabel)
    const bars = await chart({ kind: 'bar', grid: 'y', legend: 'upper left' })
    assert.deepEqual(pixel(bars, 104, 56), [35, 116, 151, 255])
    assert.deepEqual(bars.getImageData(134, 49, 70, 19).data, expectedLabel)
    const tool = openUploadPlot(turn(request(lineOptions)), mixed),
        { code: recipe } = args(tool)
    for (const fragment of [
        'ax.grid(axis="y", alpha=0.25)',
        'marker="o", linewidth=2.5',
        'label="Net"',
        'ax.legend(frameon=False, loc="upper left")'
    ])
        assert(recipe.includes(fragment))
    for (const [old, change] of [
        ['axis="y"', 'axis="x"'],
        ['marker="o"', 'marker="*"'],
        ['label="Net"', 'label="Profit"'],
        ['frameon=False', 'frameon=True']
    ]) {
        assert.throws(() => tool.validate({ code: recipe.replace(old, change) }), { code: 'native_unsupported' })
    }
    for (const invalid of [
        { grid: 'both' },
        { marker: 's' },
        { kind: 'bar', marker: 'o' },
        { legend: true },
        { legend: 'upper left', y: '_hidden' },
        { legend: 'upper left', y: { toString: 0, valueOf: 0 } }
    ]) {
        assert.equal(openUploadPlot(turn(request(invalid)), mixed), undefined)
    }
})

test('renders uploaded grouped integer labels on every bar and only the final line point', async () => {
    const { createCanvas, loadImage } = require('@napi-rs/canvas')
    for (const kind of ['bar', 'line']) {
        const csv = 'Region,Net\nNorth,-1234.5\nWest,2567.5\nSouth,3250.5\n'
        const request = (dataLabels) => '/plot_csv ' + JSON.stringify({ kind, x: 'Region', y: 'Net', dataLabels })
        const tool = openUploadPlot(turn(request({ format: ',.0f', unit: '%' }), csv), mixed)
        const input = args(tool)
        assert.ok(input.code.includes(kind === 'bar' ? 'ax.bar_label(bars' : 'ax.annotate('))
        assert.throws(() => tool.validate({ code: input.code.replace(',.0f', '.1f') }), { code: 'native_unsupported' })
        await tool.execute(input)
        const image = await loadImage(Buffer.from(tool.finish().artifact.base64, 'base64'))
        const received = createCanvas(image.width, image.height).getContext('2d')
        received.drawImage(image, 0, 0)
        const expected = createCanvas(image.width, image.height).getContext('2d')
        expected.fillStyle = 'white'
        expected.fillRect(0, 0, image.width, image.height)
        expected.fillStyle = '#27374a'
        expected.font = '14px sans-serif'
        const endpoint = 'Net  3,250%'
        const right = 996 - (kind === 'line' ? Math.ceil(expected.measureText(endpoint).width) + 14 : 0)
        const step = (right - 92) / 3
        const check = (i, y, label, negative) => {
            const x = 92 + (i + 0.5) * step + (kind === 'line' ? 13 : 0)
            expected.textAlign = kind === 'line' ? 'left' : 'center'
            expected.font = kind === 'line' ? '14px sans-serif' : '600 13px sans-serif'
            expected.textBaseline = kind === 'line' ? 'alphabetic' : negative ? 'top' : 'bottom'
            expected.fillText(label, x, y)
            const box = [Math.floor(x) + (kind === 'line' ? 0 : -40), Math.floor(y) + (negative ? 0 : -14), kind === 'line' ? 92 : 80, 16]
            const glyphs = expected.getImageData(...box).data
            assert.ok(glyphs.some((v) => v < 150))
            assert.deepEqual(received.getImageData(...box).data, glyphs)
        }
        if (kind === 'line') {
            check(2, 46, endpoint, false)
            for (const [i, value] of [-1234.5, 2567.5].entries()) {
                const earlier = received.getImageData(92 + (i + 0.5) * step + 13, 362 - ((value + 1234.5) / 4485) * 316 - 14, 92, 16).data
                for (let j = 0; j < earlier.length; j += 4)
                    assert.ok(!(earlier[j] === 39 && earlier[j + 1] === 55 && earlier[j + 2] === 74))
            }
        } else {
            check(0, 349, '-1,234%', true)
            check(1, 344 - ((2567.5 + 1234.5) / 4485) * 280 - 5, '2,568%', false)
            check(2, 59, '3,250%', false)
        }
        for (const bad of [true, null, { format: '.2f' }, { format: ',.0f', unit: '\n' }, { format: ',.0f', arbitrary: true }])
            assert.equal(openUploadPlot(turn(request(bad), csv), mixed), undefined)
    }
})

test('the caller-selected chart uses only its attested CSV, including spreadsheet quoting and blank lines', async () => {
    const files = ['other.csv', 'sales.csv', 'note.txt']
    const named = bar.replace('CSV.', 'CSV "sales.csv".')
    const context = turn(named, '\uFEFF"Region","Net"\r\n"North, rural",9\r\n\r\n"A ""quoted"" label",43\r\n')
    const { proof } = context.reportUpload
    delete context.reportUpload
    context.chartUpload = { names: files, index: 1, source, proof }
    assert.equal(selectedCsvChartIndex(parseCsvChartRequest(bar), files), -1)
    assert.equal(selectedCsvChartIndex(parseCsvChartRequest(bar), ['note.txt', 'sales.csv']), 1)
    assert.equal(selectedCsvChartIndex(parseCsvChartRequest(named), files), 1)
    assert.equal(selectedCsvChartIndex(parseCsvChartRequest(named), ['sales.csv', 'sales.csv']), -1)
    for (const file of ['missing.csv', '../sales.csv', '/sales.csv', false]) {
        assert.equal(selectedCsvChartIndex({ kind: 'bar', x: 'Region', y: 'Net', file }, files), -1)
    }
    const chart = openUploadPlot(context, code)
    const input = args(chart)
    assert.ok(input.code.includes('encoding="utf-8-sig"'))
    assert.equal(JSON.parse(await chart.execute(input)).status, 'success')
    assert.match(chart.finish().text, /2 uploaded CSV rows/)
    const releasedCall = { code: input.code.replace(', encoding="utf-8-sig"', '') }
    assert.equal(JSON.parse(await chart.execute(releasedCall)).status, 'success')
    assert.throws(() => chart.validate({ code: input.code.replace('utf-8-sig', 'utf-16') }), { code: 'native_unsupported' })
    for (const changed of [
        { ...context, chartUpload: { ...context.chartUpload, index: 0 } },
        { ...context, chartUpload: { ...context.chartUpload, names: ['sales.csv', 'sales.csv'] } },
        { ...context, moduleOptions: { nativeSourceTurn: { question: bar } } }
    ])
        assert.equal(openUploadPlot(changed, code), undefined)
    const quotedEmpty = openUploadPlot(turn(bar, 'Region,Net\nA,3\n""\n'), code)
    await assert.rejects(quotedEmpty.execute(args(quotedEmpty)), { code: 'invalid_report' })
})

test('horizontal charts retain category order and draw signed values on opposite sides of zero', async () => {
    const { createCanvas, loadImage } = require('@napi-rs/canvas')
    const spec = { kind: 'barh', x: 'Region', y: 'Net', grid: 'x', layout: 'tight', legend: 'upper left', dataLabels: { format: ',.0f' } }
    assert.deepEqual(parseCsvChartRequest(bar.replace('a bar', 'a horizontal bar')), { kind: 'barh', x: 'Region', y: 'Net' })
    const chart = openUploadPlot(turn('/plot_csv ' + JSON.stringify(spec)), mixed)
    const input = args(chart)
    for (const operation of ['ax.barh(labels, values', 'ax.bar_label(bars', 'ax.set_xlabel("Net")', 'ax.set_ylabel("Region")', 'axis="x"'])
        assert.ok(input.code.includes(operation))
    assert.throws(() => chart.validate({ code: input.code.replace('ax.barh(', 'ax.bar(') }), { code: 'native_unsupported' })
    await chart.execute(input)
    const image = await loadImage(Buffer.from(chart.finish().artifact.base64, 'base64'))
    const ctx = createCanvas(image.width, image.height).getContext('2d')
    ctx.drawImage(image, 0, 0)
    const extent = (y) => {
        const { data } = ctx.getImageData(0, y, image.width, 1)
        return Array.from({ length: image.width }, (_, x) => x).filter(
            (x) => data[x * 4] === 35 && data[x * 4 + 1] === 116 && data[x * 4 + 2] === 151
        )
    }
    const [negative, positive, largest, zero] = [371, 280, 190, 99].map(extent)
    assert.ok(Math.abs(negative.at(-1) - positive[0]) <= 3)
    assert.equal(largest[0], positive[0])
    assert.ok(Math.abs(positive.length / largest.length - 0.53) < 0.01)
    assert.ok(Math.abs(negative.length / largest.length - 0.3) < 0.01)
    assert.equal(zero.length, 0)
})
