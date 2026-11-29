// Chromium assigns the same heading references in DOM and accessibility-tree order for
// flat blocks, including attribute-free divs around those blocks. The caller has
// already checked the allowed tags, attributes, node count and nesting limit.
function elementChildren(node) {
    const result = []
    for (const child of node.children) {
        if (child.type === 'tag') result.push(child)
        else if (child.type !== 'text' || !/^[ \t\r\n\f]*$/.test(child.data)) return
    }
    return result
}

function label(element) {
    if (!element.children.every((child) => child.type === 'text')) return
    const raw = element.children.map((node) => node.data).join('')
    // A non-ASCII layout character, or a CJK segment break, needs Chromium's text rules.
    if (/[^\x00-\x7f]/u.test(raw) && /[\n\r\f]/.test(raw)) return
    const text = raw.replace(/[\t\r\n\f ]+/g, ' ').replace(/^ | $/g, '')
    if (/[\p{C}\p{Z}]/u.test(text.replaceAll(' ', ''))) return
    return text
}

// An unstyled inline wrapper with a single text descendant keeps the anchor's accessible name.
function linkLabel(element) {
    let node = element
    while (node.children.length === 1 && ['span', 'b', 'i'].includes(node.children[0].name)) node = node.children[0]
    if (node.children.some((child) => child.type !== 'text' || child.data !== child.data.trim())) return
    return label(node)
}

// Chromium uses the title as the name only when alt is absent. A nonempty title
// also keeps an explicitly unnamed image in the accessibility tree.
function imageName(element) {
    const { alt, title } = element.attribs
    const name = alt ?? title ?? ''
    if (Object.keys(element.attribs).some((key) => key !== 'alt' && key !== 'title')) return
    if ((name && !name.trim()) || /[\p{C}\p{Z}]/u.test(name.replaceAll(' ', ''))) return
    return name.replace(/ +/g, ' ')
}

function imageEntry(element, name) {
    return element.attribs.alt === '' && !element.attribs.title ? '' : '- image' + (name ? ' ' + JSON.stringify(name) : '')
}

// A header determines whether Chromium exposes a data table. Tables whose layout,
// spans or header associations need browser inference stay on the browser path.
function tableRows(table) {
    const sections = elementChildren(table)
    if (!sections?.length || !/^(thead,tbody|thead|tbody)$/.test(sections.map((section) => section.name).join(','))) return
    const rows = []
    let columns
    for (const section of sections) {
        const elements = elementChildren(section)
        if (!elements?.length || elements.some((element) => element.name !== 'tr')) return
        for (const element of elements) {
            const cells = elementChildren(element)
            if (!cells?.length || (columns && columns !== cells.length)) return
            columns = cells.length
            const headers = cells.every((cell) => cell.name === 'th' && (!cell.attribs.scope || cell.attribs.scope === 'col'))
            if ((!rows.length || section.name === 'thead') && !headers) return
            const grouped = section.name === 'thead' || Boolean(section.attribs.id)
            const row = { grouped, groupStart: grouped && element === elements[0], cells: [] }
            for (const [index, cell] of cells.entries()) {
                let role = 'cell'
                if (headers) role = 'columnheader'
                else if (index === 0 && cell.name === 'th' && cell.attribs.scope === 'row') role = 'rowheader'
                else if (cell.name !== 'td') return
                const name = label(cell)
                if (name === undefined || (!name && role !== 'cell')) return
                row.cells.push({ role, name })
            }
            rows.push(row)
        }
    }
    return rows
}

function renderTable(rows, indent) {
    const full = [indent + '- table']
    for (const row of rows) {
        if (row.groupStart) {
            full.push(indent + '  - rowgroup')
        }
        const rowIndent = indent + (row.grouped ? '    ' : '  ')
        const entry = rowIndent + '- row'
        full.push(entry)
        for (const cell of row.cells) {
            const line = rowIndent + '  - ' + cell.role + (cell.name ? ' ' + JSON.stringify(cell.name) + ' [ref=e' + cell.ref + ']' : '')
            full.push(line)
        }
    }
    return full
}

// Compact snapshots retain reference and key/value lines and preceding lines with
// less indentation back to the top-level block. A reverse scan visits each line once.
export function compactSnapshot(lines) {
    const kept = []
    let descendantIndent = -1
    for (let index = lines.length - 1; index >= 0; index--) {
        const line = lines[index]
        const indent = line.indexOf('-')
        const marked = line.includes('ref=') || line.includes(': ')
        if (marked || indent < descendantIndent) kept.push(line)
        if (indent === 0) descendantIndent = -1
        else if (marked) descendantIndent = Math.max(descendantIndent, indent)
    }
    return kept.reverse().join('\n') || '(empty page)'
}

export function flatHeadingSnapshots($, { links = false } = {}) {
    // Keep direction and language-sensitive layout on the offline Chromium path.
    if (
        $('[dir]').length ||
        $('[lang]')
            .toArray()
            .some((node) => !/^en(?:-[a-z]{2})?$/i.test(node.attribs.lang))
    )
        return
    const head = elementChildren($('head')[0]),
        body = elementChildren($('body')[0])
    if (!head || !body || head.length > 1 || (head.length && head[0].name !== 'title')) return
    const title = head.length ? label(head[0]) : ''
    if (title === undefined || title.length > 512) return
    let blocks = body
    const landmarks = []
    for (const tag of ['main', 'article']) {
        if (blocks.length === 1 && blocks[0].name === tag) {
            landmarks.push('  '.repeat(landmarks.length) + '- ' + tag)
            blocks = elementChildren(blocks[0])
            if (!blocks) return
        }
    }
    const flat = []
    function collect(elements) {
        for (const element of elements) {
            if (element.name === 'div') {
                const children = elementChildren(element)
                if (!children?.length || !collect(children)) return false
            } else {
                flat.push(element)
            }
        }
        return true
    }
    if (!collect(blocks) || !flat.length) return
    // A single inline container keeps all references at one accessibility depth.
    const parent = flat[0].parent
    const inlineLinks = flat.every((block) => block.name === 'a' && block.parent === parent)
    if (
        !inlineLinks &&
        flat.some((block) => block.name === 'a' || block.name === 'table') &&
        flat.some((block) => block.parent !== blocks[0].parent)
    )
        return
    if (inlineLinks && flat.length > 1 && (parent.name === 'body' || parent.name === 'div'))
        landmarks.push('  '.repeat(landmarks.length) + '- generic')
    const tables = new Map()
    for (const block of flat) {
        if (block.name !== 'table') continue
        const rows = tableRows(block)
        if (!rows) return
        tables.set(block, rows)
    }
    // Chromium assigns references breadth-first. Headings and links precede
    // cells. An exposed rowgroup places its cells one level below ungrouped cells.
    let lastCellRef = flat.filter((block) => block.name === 'a' || /^h[1-6]$/.test(block.name)).length
    for (const grouped of [false, true]) {
        for (const rows of tables.values()) {
            for (const row of rows) {
                if (row.grouped !== grouped) continue
                for (const cell of row.cells) if (cell.name) cell.ref = ++lastCellRef
            }
        }
    }
    const refs = new Set()
    const full = [...landmarks]
    const indent = '  '.repeat(landmarks.length)
    let elementCount = 0
    for (const block of flat) {
        if (tables.has(block)) {
            full.push(...renderTable(tables.get(block), indent))
            continue
        }
        if (block.name === 'img') {
            if (
                flat.length > 1 &&
                (!landmarks.length || block.parent !== blocks[0].parent || block.prev?.type === 'text' || block.next?.type === 'text')
            )
                return
            const name = imageName(block)
            if (name === undefined) return
            const line = imageEntry(block, name)
            if (line) full.push(indent + line)
            continue
        }
        const anchor = links && block.name === 'a'
        if (!(anchor || block.name === 'p' || /^h[1-6]$/.test(block.name))) return
        const icon = anchor && block.children.length === 1 && block.children[0].name === 'img' ? block.children[0] : undefined
        const text = icon ? imageName(icon) : anchor ? linkLabel(block) : label(block)
        if (text === undefined || (!icon && !text)) return
        const name = JSON.stringify(text)
        if (block.name === 'p') {
            full.push(indent + '- paragraph', indent + '  - StaticText ' + name)
        } else if (anchor) {
            const { href, 'aria-label': ariaLabel, title } = block.attribs
            if (href !== '#reviewed' && href !== '#unreviewed') return
            if (Object.keys(block.attribs).some((key) => !['href', 'aria-label', 'title'].includes(key))) return
            // A nonempty ARIA label overrides the contents, which still appear in the full snapshot.
            // Let Chromium resolve blank names, layout whitespace and Unicode normalization.
            if ((title || ariaLabel) && !text) return
            if (ariaLabel && !/^[!-~]+(?: [!-~]+)*$/.test(ariaLabel)) return
            const accessible = ariaLabel || text
            const ref = 'e' + ++elementCount
            if (href === '#reviewed') refs.add(ref)
            if (refs.size > 16) return
            const entry = indent + '- link' + (accessible ? ' ' + JSON.stringify(accessible) : '') + ' [ref=' + ref + ']'
            full.push(entry)
            if (icon) {
                const image = imageEntry(icon, text)
                if (image) full.push(indent + '  ' + image)
            } else if (accessible !== text) full.push(indent + '  - StaticText ' + name)
            if (block.next?.type === 'text' && block.next.next?.name === 'a') {
                if (/[\r\n\f]/.test(block.next.data) && /[^\x00-\x7f]/.test(text + linkLabel(block.next.next))) return
                full.push(indent + '- StaticText " "')
            }
        } else {
            const entry = indent + '- heading ' + name + ' [level=' + block.name[1] + ', ref=e' + ++elementCount + ']'
            full.push(entry)
        }
    }
    const tree = full.join('\n') || '(empty page)'
    if (tree.length > 98304 || full.some((line) => line.length > 20000)) return
    return {
        tree,
        compact: compactSnapshot(full),
        elementCount: lastCellRef,
        ...(links ? { refs } : {}),
        title
    }
}
