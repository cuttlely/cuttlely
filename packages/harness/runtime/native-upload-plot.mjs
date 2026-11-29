import { createRequire } from 'node:module'
import { HarnessError } from '../errors.mjs'
import { resultPacket } from './native-numeric-code.mjs'
import { TURN_IMAGE_LIMITS } from '../images.mjs'
import { parseCsvChartRequest, selectedCsvChartIndex } from '../uploads.mjs'
import { csvRecords, originalUploadQuestion, visibleLabel } from './native-tabular-report.mjs'

const require = createRequire(import.meta.url)
const column = /^[^"\\\x00-\x1f\x7f]{1,80}$/u
const maxRows = 32
const pngName = 'chart.png'
const imageWidth = 1024
const imageHeight = 480

// The saved examples append the unit after rounding. A percent suffix does not rescale the CSV values.
const groupedInteger = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0, roundingMode: 'halfEven' })
function validDataLabels(option) {
    return (
        option !== null &&
        typeof option === 'object' &&
        option.format === ',.0f' &&
        Object.keys(option).every((key) => key === 'format' || key === 'unit') &&
        (!Object.hasOwn(option, 'unit') || (typeof option.unit === 'string' && /^[ A-Za-z%$€£°]{0,12}$/u.test(option.unit)))
    )
}

export function requestedUploadPlot(context, role) {
    if (
        !context.checkRole ||
        context.replay ||
        !context.managedFileOwner ||
        role.fileAccess !== true ||
        role.codeExecution !== true ||
        !((!role.browser && !role.shell) || (role.browser === true && role.shell === true)) ||
        role.pinFirst ||
        role.trustedOutputs?.length ||
        role.modules?.length ||
        role.mcpServers?.length
    )
        return
    const upload = context.chartUpload || context.reportUpload
    const source = upload?.source
    if (!source || !context.sampleInputs?.has(source) || !/^uploads\/[a-zA-Z0-9][\w .()-]{0,100}\.csv$/i.test(source)) return
    const text = originalUploadQuestion(upload.proof, context.moduleOptions.nativeSourceTurn?.question)
    const spec = parseCsvChartRequest(text)
    if (context.chartUpload && selectedCsvChartIndex(spec, upload.names) !== upload.index) return
    if (spec && Object.hasOwn(spec, 'file') && spec.file !== source.slice('uploads/'.length)) return
    if (
        !spec ||
        typeof spec !== 'object' ||
        Object.keys(spec).some(
            (k) => !['kind', 'x', 'y', 'title', 'layout', 'grid', 'legend', 'marker', 'dataLabels', 'file'].includes(k)
        ) ||
        (Object.hasOwn(spec, 'dataLabels') && !validDataLabels(spec.dataLabels)) ||
        (Object.hasOwn(spec, 'grid') && spec.grid !== (spec.kind === 'barh' ? 'x' : 'y')) ||
        (Object.hasOwn(spec, 'legend') && (spec.legend !== 'upper left' || typeof spec.y !== 'string' || spec.y.startsWith('_'))) ||
        (Object.hasOwn(spec, 'marker') && (spec.kind !== 'line' || spec.marker !== 'o')) ||
        (Object.hasOwn(spec, 'layout') && spec.layout !== 'tight') ||
        (Object.hasOwn(spec, 'title') &&
            (typeof spec.title !== 'string' ||
                !spec.title.trim() ||
                spec.title.length > 80 ||
                /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(spec.title))) ||
        !['bar', 'barh', 'line'].includes(spec.kind) ||
        !['x', 'y'].every((k) => typeof spec[k] === 'string' && column.test(spec[k]) && spec[k].trim()) ||
        spec.x === spec.y
    )
        return
    return {
        source,
        kind: spec.kind,
        x: spec.x,
        y: spec.y,
        ...(spec.grid && { grid: spec.grid }),
        ...(spec.legend && { legend: spec.legend }),
        ...(spec.marker && { marker: spec.marker }),
        ...(spec.dataLabels && { dataLabels: spec.dataLabels }),
        ...(spec.title && { title: spec.title }),
        ...(spec.layout && { layout: spec.layout })
    }
}

function dataLabelProgram(kind, series, options) {
    if (!options) return []
    const unit = JSON.stringify(options.unit || '')
    if (kind !== 'line')
        return [
            'ax.bar_label(bars, labels=[format(v, ",.0f") + ' +
                unit +
                ' for v in values], padding=4, fontsize=10, color="#27374a", fontweight="semibold")'
        ]
    return [
        'ax.annotate(' +
            JSON.stringify(visibleLabel(series) + '  ') +
            ' + format(values[-1], ",.0f") + ' +
            unit +
            ', (labels[-1], values[-1]), xytext=(10, 0), textcoords="offset points")'
    ]
}

// This template describes the approved data operation to a released execute_code caller.
// The source is compared as data. No part of it is evaluated or sent to an interpreter.
function program({ source, kind, x, y, title, layout, grid, legend, marker, dataLabels }) {
    const quote = JSON.stringify
    return [
        'import csv',
        'import matplotlib.pyplot as plt',
        'with open(' + quote(source) + ', encoding="utf-8-sig", newline="") as f:',
        '    rows = list(csv.DictReader(f))',
        'labels = [r[' + quote(x) + '] for r in rows]',
        'values = [float(r[' + quote(y) + ']) for r in rows]',
        'fig, ax = plt.subplots()',
        ...(grid ? ['ax.grid(axis=' + quote(grid) + ', alpha=0.25)'] : []),
        (dataLabels && kind !== 'line' ? 'bars = ax.' : 'ax.') +
            (kind === 'line' ? 'plot' : kind) +
            '(labels, values' +
            (marker ? ', marker="o", linewidth=2.5' : '') +
            (legend ? ', label=' + quote(y) : '') +
            (grid && kind !== 'line' ? ', zorder=3' : '') +
            ')',
        ...dataLabelProgram(kind, y, dataLabels),
        ...(legend ? ['ax.legend(frameon=False, loc="upper left")'] : []),
        'ax.set_xlabel(' + quote(kind === 'barh' ? y : x) + ')',
        'ax.set_ylabel(' + quote(kind === 'barh' ? x : y) + ')',
        ...(title ? ['ax.set_title(' + quote(title) + ', color="#27374a", fontsize=14, fontweight="bold", loc="left")'] : []),
        ...(layout === 'tight' ? ['fig.tight_layout()'] : []),
        'fig.savefig("chart.png", format="png")',
        'plt.close(fig)'
    ].join('\n')
}

function invalid() {
    throw new HarnessError(
        'invalid_report',
        'Choose distinct existing CSV columns with 1–32 unique category labels and finite numeric values. Line charts need at least two rows.'
    )
}

function points(bytes, spec) {
    const records = csvRecords(bytes, { skipBlankLines: true })
    const headers = records.next().value
    if (
        !headers?.length ||
        headers.length > 128 ||
        new Set(headers).size !== headers.length ||
        headers.some((h) => !h.trim() || h.length > 120)
    )
        invalid()
    const x = headers.indexOf(spec.x),
        y = headers.indexOf(spec.y)
    if (x < 0 || y < 0) invalid()
    const seen = new Set(),
        rows = []
    for (const row of records) {
        if (rows.length >= maxRows || row.length !== headers.length) invalid()
        const label = row[x],
            cell = row[y].trim()
        if (!label.trim() || label.length > 80 || seen.has(label) || !/^[+-]?(?:\d{1,12}(?:\.\d{1,8})?|\.\d{1,8})$/.test(cell)) invalid()
        seen.add(label)
        rows.push({ label, value: Number(cell) })
    }
    if (rows.length < (spec.kind === 'line' ? 2 : 1)) invalid()
    return rows
}

async function draw(rows, spec) {
    const { createCanvas } = require('@napi-rs/canvas')
    const canvas = createCanvas(imageWidth, imageHeight),
        ctx = canvas.getContext('2d')
    const values = rows.map((r) => r.value)
    const low = Math.min(0, ...values),
        high = Math.max(0, ...values) || (low === 0 ? 1 : 0)
    ctx.font = '14px sans-serif'
    if (spec.kind === 'barh') {
        drawHorizontalBars(ctx, rows, spec, low, high)
        return canvas.encode('png')
    }
    const tight = spec.layout === 'tight'
    const left = tight ? Math.ceil(Math.max(ctx.measureText(String(low)).width, ctx.measureText(String(high)).width)) + 24 : 92
    const numberLabel = (value) => groupedInteger.format(value) + (spec.dataLabels?.unit || '')
    const lastLabel = spec.dataLabels && spec.kind === 'line' ? visibleLabel(spec.y) + '  ' + numberLabel(values.at(-1)) : ''
    const right = imageWidth - (tight ? 20 : 28) - (lastLabel ? Math.min(220, Math.ceil(ctx.measureText(lastLabel).width) + 14) : 0)
    const labeledBars = spec.kind === 'bar' && Boolean(spec.dataLabels)
    const top = (tight ? 40 : 46) + (spec.title ? 30 : 0) + (labeledBars ? 18 : 0)
    // Rotate category labels. Allocate the longest measured width vertically with a cap
    // that leaves enough pixels to distinguish the actual series.
    const labelRoom = tight ? Math.ceil(Math.min(140, Math.max(22, ...rows.map((r) => ctx.measureText(visibleLabel(r.label)).width)))) : 78
    const bottom = (tight ? imageHeight - 48 - labelRoom : 362) - (labeledBars ? 18 : 0)
    const y = (value) => bottom - ((value - low) / (high - low)) * (bottom - top)
    const step = (right - left) / rows.length
    const x = (index) => left + (index + 0.5) * step
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, imageWidth, imageHeight)
    if (spec.grid) {
        ctx.strokeStyle = 'rgba(176,176,176,0.25)'
        ctx.beginPath()
        for (let i = 0; i <= 4; i++) {
            const tick = Math.round(top + ((bottom - top) * i) / 4) + 0.5
            ctx.moveTo(left, tick)
            ctx.lineTo(right, tick)
        }
        ctx.stroke()
    }
    ctx.strokeStyle = '#657183'
    ctx.beginPath()
    ctx.moveTo(left, top)
    ctx.lineTo(left, bottom)
    ctx.moveTo(left, y(0))
    ctx.lineTo(right, y(0))
    ctx.stroke()
    ctx.font = '14px sans-serif'
    ctx.fillStyle = '#27374a'
    ctx.textAlign = 'right'
    ctx.fillText(String(high), left - 8, top + 5, left - 12)
    ctx.fillText(String(low), left - 8, bottom + 5, left - 12)
    if (spec.title) {
        ctx.font = 'bold 19px sans-serif'
        ctx.textAlign = 'left'
        ctx.fillText(spec.title, left, 25, right - left)
        ctx.font = '14px sans-serif'
    }
    ctx.textAlign = 'center'
    ctx.fillText(visibleLabel(spec.y), imageWidth / 2, spec.title ? 54 : 26, imageWidth - 32)
    ctx.fillText(visibleLabel(spec.x), imageWidth / 2, imageHeight - 8, imageWidth - 32)
    rows.forEach(({ label }, i) => {
        ctx.save()
        ctx.translate(x(i), bottom + (labeledBars ? 30 : 12))
        ctx.rotate(-Math.PI / 2)
        ctx.textAlign = 'right'
        ctx.fillText(visibleLabel(label), 0, 4, labelRoom)
        ctx.restore()
    })
    ctx.fillStyle = ctx.strokeStyle = '#237497'
    ctx.lineWidth = spec.marker ? 2.5 : 3
    if (spec.kind === 'bar') {
        rows.forEach(({ value }, i) => ctx.fillRect(x(i) - step * 0.36, Math.min(y(value), y(0)), step * 0.72, Math.abs(y(value) - y(0))))
    } else {
        ctx.beginPath()
        rows.forEach(({ value }, i) => {
            if (i) ctx.lineTo(x(i), y(value))
            else ctx.moveTo(x(i), y(value))
        })
        ctx.stroke()
        if (spec.marker) rows.forEach(({ value }, i) => circle(ctx, x(i), y(value)))
    }
    if (spec.legend) {
        const swatchX = left + 10,
            swatchY = top + 13
        if (spec.kind === 'bar') ctx.fillRect(swatchX, swatchY - 4, 24, 8)
        else {
            ctx.beginPath()
            ctx.moveTo(swatchX, swatchY)
            ctx.lineTo(swatchX + 24, swatchY)
            ctx.stroke()
            if (spec.marker) circle(ctx, swatchX + 12, swatchY)
        }
        ctx.fillStyle = '#27374a'
        ctx.textAlign = 'left'
        ctx.fillText(visibleLabel(spec.y), swatchX + 32, swatchY + 5, right - swatchX - 42)
    }
    if (labeledBars) {
        ctx.font = '600 13px sans-serif'
        ctx.fillStyle = '#27374a'
        ctx.textAlign = 'center'
        rows.forEach(({ value }, i) => {
            ctx.textBaseline = value < 0 ? 'top' : 'bottom'
            ctx.fillText(numberLabel(value), x(i), y(value) + (value < 0 ? 5 : -5), step - 2)
        })
    } else if (lastLabel) {
        ctx.fillStyle = '#27374a'
        ctx.textAlign = 'left'
        ctx.fillText(lastLabel, x(rows.length - 1) + 13, y(values.at(-1)), Math.min(220, imageWidth - x(rows.length - 1) - 17))
    }
    return canvas.encode('png')
}

function drawHorizontalBars(ctx, rows, spec, low, high) {
    const numberLabel = (value) => groupedInteger.format(value) + (spec.dataLabels?.unit || '')
    const labelWidth = Math.min(200, Math.max(40, ...rows.map(({ label }) => ctx.measureText(visibleLabel(label)).width)))
    const numberRoom = spec.dataLabels ? Math.ceil(Math.max(...rows.map(({ value }) => ctx.measureText(numberLabel(value)).width))) + 10 : 0
    const margin = spec.layout === 'tight' ? 14 : 28
    const left = margin + labelWidth + 12 + numberRoom
    const right = imageWidth - margin - numberRoom
    const top = (spec.title ? 58 : 32) + (spec.legend ? 22 : 0)
    const bottom = imageHeight - 62
    const step = (bottom - top) / rows.length
    const at = (value) => left + ((value - low) / (high - low)) * (right - left)
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, imageWidth, imageHeight)
    ctx.fillStyle = '#27374a'
    if (spec.title) {
        ctx.font = 'bold 19px sans-serif'
        ctx.fillText(spec.title, margin, 22, imageWidth - 2 * margin)
    }
    ctx.font = '14px sans-serif'
    ctx.fillText(visibleLabel(spec.x), margin, top - (spec.legend ? 32 : 10), imageWidth - 2 * margin)
    if (spec.legend) {
        ctx.fillStyle = '#237497'
        ctx.fillRect(left, top - 17, 24, 8)
        ctx.fillStyle = '#27374a'
        ctx.fillText(visibleLabel(spec.y), left + 32, top - 9, right - left - 32)
    }
    ctx.textAlign = 'center'
    ctx.fillText(visibleLabel(spec.y), (left + right) / 2, imageHeight - 12, right - left)
    ctx.fillText(String(low), left, bottom + 20)
    ctx.fillText(String(high), right, bottom + 20)
    if (spec.grid) {
        ctx.strokeStyle = 'rgba(176,176,176,0.25)'
        ctx.beginPath()
        for (let tick = 0; tick <= 4; tick++) {
            const x = left + (tick * (right - left)) / 4
            ctx.moveTo(x, top)
            ctx.lineTo(x, bottom)
        }
        ctx.stroke()
    }
    ctx.strokeStyle = '#657183'
    ctx.beginPath()
    ctx.moveTo(at(0), top)
    ctx.lineTo(at(0), bottom)
    ctx.moveTo(left, bottom)
    ctx.lineTo(right, bottom)
    ctx.stroke()
    ctx.font = Math.min(14, Math.floor(step)) + 'px sans-serif'
    ctx.textBaseline = 'middle'
    rows.forEach(({ value, label }, index) => {
        const y = bottom - (index + 0.5) * step
        ctx.fillStyle = '#27374a'
        ctx.textAlign = 'right'
        ctx.fillText(visibleLabel(label), left - 8 - numberRoom, y, labelWidth)
        ctx.fillStyle = '#237497'
        ctx.fillRect(Math.min(at(value), at(0)), y - 0.36 * step, Math.abs(at(value) - at(0)), step * 0.72)
        if (spec.dataLabels) {
            ctx.fillStyle = '#27374a'
            ctx.textAlign = value < 0 ? 'right' : 'left'
            ctx.fillText(numberLabel(value), at(value) + (value < 0 ? -5 : 5), y, numberRoom)
        }
    })
}

function circle(ctx, x, y) {
    ctx.beginPath()
    ctx.arc(x, y, 4, 0, 2 * Math.PI)
    ctx.fill()
}

export function openUploadPlot(context, role) {
    const spec = requestedUploadPlot(context, role)
    if (!spec) return
    const code = program(spec)
    const approved = new Set()
    for (const source of [code, code.replace(', encoding="utf-8-sig", newline=""', ', newline=""')]) {
        approved.add(source)
        approved.add(source.replace('fig.savefig("chart.png", format="png")', 'fig.savefig("chart.png")'))
    }
    const check = () => {
        context.workSignal?.throwIfAborted()
        context.assertNativeAuthority()
    }
    function validate(args) {
        check()
        if (
            !args ||
            Array.isArray(args) ||
            typeof args !== 'object' ||
            Object.keys(args).some((k) => !['code', 'reset'].includes(k)) ||
            (Object.hasOwn(args, 'reset') && args.reset !== false) ||
            typeof args.code !== 'string' ||
            args.code.length > 2048 ||
            !approved.has(args.code.replaceAll('\r\n', '\n').trimEnd())
        )
            throw new HarnessError('native_unsupported', 'Use the exact uploaded CSV chart operation shown in the tool description.')
    }
    let pending, artifact, text
    async function render() {
        const input = context.managedUploads?.[spec.source]
        if (!context.sampleInputs?.has(spec.source) || typeof input !== 'string' || input.length > Math.ceil((4 * 1024 * 1024) / 3) * 4)
            throw new HarnessError('upload_changed', 'The original chart upload is unavailable. Send the file again.', 409)
        const rows = points(Buffer.from(input, 'base64'), spec)
        const png = await draw(rows, spec)
        check()
        if (png.length > TURN_IMAGE_LIMITS.bytes) throw new HarnessError('invalid_report', 'The chart exceeds the attachment limit.')
        artifact = {
            name: pngName,
            type: 'png',
            mime: 'image/png',
            base64: png.toString('base64'),
            specialist: role.name,
            mtime: Date.now()
        }
        text =
            'Created a ' +
            (spec.kind === 'barh' ? 'horizontal bar' : spec.kind) +
            ' chart from ' +
            rows.length +
            ' uploaded CSV rows in file order. Download ' +
            pngName +
            '.'
    }
    return {
        tool: {
            type: 'function',
            function: {
                name: 'execute_code',
                description:
                    'Draw the exact caller-approved uploaded CSV chart. Supply this complete fixed program as the code argument:\n' + code,
                parameters: {
                    type: 'object',
                    properties: { code: { type: 'string' }, reset: { type: 'boolean', enum: [false] } },
                    required: ['code'],
                    additionalProperties: false
                }
            }
        },
        validate,
        async execute(args) {
            validate(args)
            const start = performance.now()
            await (pending ||= render())
            check()
            return resultPacket(start, '')
        },
        finish() {
            check()
            if (!artifact) throw new HarnessError('empty_output', 'The selected specialist did not produce the requested chart.')
            return { artifact, text }
        }
    }
}
