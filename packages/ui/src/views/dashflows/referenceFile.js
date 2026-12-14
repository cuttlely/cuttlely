// Only suggest field names and layout. Imported values are never considered verified results.
export async function readReference(file) {
    if (!file.size || file.size > 5 * 1024 * 1024) throw new Error('Choose a non-empty reference up to 5 MB.')
    const ext = file.name.split('.').pop().toLowerCase()
    if (['csv', 'xlsx'].includes(ext)) {
        const { read, utils } = await import('xlsx')
        const book = read(await file.arrayBuffer(), { type: 'array', sheetRows: 40, sheets: 0, cellHTML: false, cellFormula: false })
        const sheet = book.Sheets[book.SheetNames[0]]
        if (!sheet?.['!ref']) throw new Error('The first sheet has no headings.')
        const bounds = utils.decode_range(sheet['!ref'])
        bounds.e.c = Math.min(bounds.s.c + 19, bounds.e.c)
        bounds.e.r = Math.min(bounds.s.r + 39, bounds.e.r)
        const [head, ...rows] = utils.sheet_to_json(sheet, { header: 1, range: bounds })
        if (!head?.length) throw new Error('Add headings in the first row.')
        const fields = head.map((v, i) => String(v).slice(0, 40) + (rows.some((r) => typeof r[i] === 'number') ? ' (numeric)' : ''))
        return (
            'Recreate a table using these headings where available and suggest a trend or breakdown for numeric measures. ' +
            fields.join(', ')
        )
    }
    if (ext === 'pdf') {
        const pdf = await import('pdfjs-dist')
        const { default: url } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
        pdf.GlobalWorkerOptions.workerSrc = url
        const task = pdf.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false, stopAtErrors: true })
        try {
            const document = await task.promise
            const page = await document.getPage(1)
            const items = (await page.getTextContent()).items
            const headings = [
                ...new Set(
                    items
                        .filter((t) => t.str && t.height >= 11 && t.str.length < 80 && !/[0-9@]/.test(t.str))
                        .map((t) => t.str.trim())
                        .filter(Boolean)
                )
            ].slice(0, 12)
            if (!headings.length) throw new Error('No headings found. Try a screenshot of this page.')
            return 'Recreate this report using these potential page-one headings. ' + headings.join(', ')
        } finally {
            await task.destroy()
        }
    }
    if (!['png', 'jpg', 'jpeg'].includes(ext)) throw new Error('Choose CSV, XLSX, PDF, PNG or JPEG.')
    const image = await createImageBitmap(file, { resizeWidth: 240 })
    try {
        const canvas = document.createElement('canvas')
        canvas.width = 240
        canvas.height = 180
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        ctx.drawImage(image, 0, 0, 240, 180)
        const pixels = ctx.getImageData(0, 0, 240, 180).data
        const key = (x, y) => 4 * (x + y * 240)
        const light = (x, y) => [0, 1, 2].reduce((s, i) => s + pixels[key(x, y) + i], 0) / 3
        const bands = (size, test) => {
            const spans = []
            for (let i = 0; i < size; i++)
                if (test(i)) {
                    if (spans.length && spans.at(-1)[1] + 3 >= i) spans.at(-1)[1] = i
                    else spans.push([i, i])
                }
            return spans.filter(([a, b]) => b - a > 4)
        }
        const ink = (x, y) => Math.abs(light(x, y) - light(0, 0)) > 20
        const lines = bands(180, (y) => Array.from({ length: 60 }, (_, x) => ink(x * 4, y)).filter(Boolean).length > 2)
        const counts = lines.slice(0, 5).map(([a, b]) =>
            Math.max(
                1,
                Math.min(
                    4,
                    bands(240, (x) => {
                        for (let y = a; y <= b; y++) if (ink(x, y)) return true
                        return false
                    }).length
                )
            )
        )
        return (
            'Use a ' +
            (light(0, 0) > 128 ? 'light' : 'dark') +
            ' dashboard. Estimated cards per row ' +
            (counts.join(', ') || 'unknown') +
            '. Specify the measures to recreate before preview.'
        )
    } finally {
        image.close()
    }
}
