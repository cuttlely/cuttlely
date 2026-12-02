const assert = require('node:assert/strict')
const Module = require('node:module')
const original = Module._load
const text = (content) => ({ content, usage_metadata: { input_tokens: 5, output_tokens: 4 } })
const call = (name, args) => ({ ...text('Run saved execution tools'), tool_calls: [{ name, args, id: 'execution-fixture' }] })
const task = 'GENERAL_EXECUTION Use Python, then a Bash pipeline, then Python to verify the same files and variables.'
const repairNote = 'The requested csv download is not available for delivery.'
const authoringMarker = /PYTHON_AUTHORING_(PDF|DOCX|XLSX|PPTX|PNG)/
function pythonFileCode(format) {
    const prefix = 'from pathlib import Path\nassert "authoring_done" not in globals(), "completed cells must not replay"\n'
    const code = {
        pdf: [
            'from reportlab.platypus import SimpleDocTemplate, Table',
            'from pypdf import PdfReader',
            'destination = "output/python-report.pdf"',
            'SimpleDocTemplate(destination).build([Table([["Account", "Amount", "Source date"], ["Example", "137.25", "2026-10-31"]])])',
            'document = PdfReader(destination)',
            'assert len(document.pages) == 1',
            'assert "137.25" in document.pages[0].extract_text()'
        ],
        docx: [
            'from docx import Document',
            'destination = "output/python-report.docx"',
            'document = Document()',
            'table = document.add_table(rows=2, cols=3)',
            'for cells, values in zip(table.rows, [["Account", "Amount", "Source date"], ["Example", "137.25", "2026-10-31"]]):',
            ' for cell, value in zip(cells.cells, values): cell.text = value',
            'document.save(destination)',
            'assert Document(destination).tables[0].cell(1, 1).text == "137.25"'
        ],
        xlsx: [
            'from openpyxl import Workbook, load_workbook',
            'destination = "output/python-report.xlsx"',
            'book = Workbook()',
            'book.active.title = "Example"',
            'book.active.append(["Account", "Amount", "Source date"])',
            'book.active.append(["Example", 137.25, "2026-10-31"])',
            'book.save(destination)',
            'loaded = load_workbook(destination)',
            'assert loaded.sheetnames == ["Example"]',
            'assert loaded.active["B2"].data_type == "n" and loaded.active["B2"].value == 137.25',
            'assert loaded.active["C2"].value == "2026-10-31"',
            'loaded.close()'
        ],
        pptx: [
            'from pptx import Presentation',
            'destination = "output/python-report.pptx"',
            'deck = Presentation()',
            'for title, value in [("Account", "Example"), ("Amount", "137.25"), ("Source date", "2026-10-31")]:',
            ' slide = deck.slides.add_slide(deck.slide_layouts[1])',
            ' slide.shapes.title.text = title',
            ' slide.placeholders[1].text = value',
            'deck.save(destination)',
            'loaded = Presentation(destination)',
            'assert len(loaded.slides) == 3 and loaded.slides[1].placeholders[1].text == "137.25"'
        ],
        png: [
            'from PIL import Image, ImageDraw, ImageFont',
            'destination = "output/python-report.png"',
            'image = Image.new("RGB", (1000, 200), "white")',
            'draw = ImageDraw.Draw(image)',
            'draw.text((20, 30), "Account | Amount | Source date", fill="black", font=ImageFont.load_default(size=24))',
            'draw.text((20, 90), "Example | 137.25 | 2026-10-31", fill="black", font=ImageFont.load_default(size=24))',
            'image.save(destination)',
            'with Image.open(destination) as loaded:',
            ' loaded.load()',
            ' assert loaded.size == (1000, 200) and len(loaded.getcolors(200001)) > 1'
        ]
    }[format]
    assert.ok(code, 'supported Python file fixture format')
    return prefix + code.join('\n') + '\nauthoring_done = True\nprint("python-file-ready:' + format + '")'
}
function executionTask(messages) {
    const content = messages
        .map((message) => (typeof message.content === 'string' ? message.content : JSON.stringify(message.content)))
        .join('\n')
    const authoring = authoringMarker.exec(content)
    if (authoring)
        return (
            `Create a ${authoring[1]} file containing account Example, amount 137.25 and source date 2026-10-31. Use Python. ${authoring[0]}` +
            (content.includes('AUTHORING_EARLY_EXIT') ? ' AUTHORING_EARLY_EXIT' : '') +
            (content.includes('AUTHORING_MISSING_OUTPUT') ? ' AUTHORING_MISSING_OUTPUT' : '')
        )
    const marker = ['GENERAL_RECOVER_DOWNLOAD', 'GENERAL_MISSING_DOWNLOAD'].find((name) => content.includes(name))
    return marker ? marker + ' ' + task : task
}

Module._load = function (request, parent) {
    const lib = original.apply(this, arguments)
    if (request !== './FlowiseChatXAI' || !parent?.filename.endsWith('/ChatXAI/ChatXAI.js')) return lib
    return {
        ...lib,
        ChatXAI: class extends lib.ChatXAI {
            constructor(id, fields) {
                assert.equal(fields.apiKey, process.env.KRAKEN_GENERAL_EXECUTION_KEY)
                super(id, fields)
            }
            bindTools(tools) {
                const names = tools.map((tool) => tool.function?.name || tool.name)
                return {
                    invoke: async (messages) => {
                        const currentTask = executionTask(messages)
                        if (names.includes('run_specialist'))
                            return messages.at(-1)._getType() === 'tool'
                                ? text(authoringMarker.test(currentTask) ? 'Python file created.' : 'Verified result: 42.')
                                : call('run_specialist', { name: 'math', task: currentTask })
                        const authoring = authoringMarker.exec(currentTask)
                        if (authoring) {
                            const format = authoring[1].toLowerCase()
                            assert.ok(tools.find((tool) => tool.function?.name === 'execute_code')?.function.parameters.properties.code)
                            assert.ok(names.includes(format === 'pdf' ? 'render_pdf' : 'render_file'), 'bounded renderer remains available')
                            assert.equal(names.includes('terminal'), false, 'file role must retain its original shell restriction')
                            const prompt = messages.map((message) => String(message.content)).join('\n')
                            assert.match(prompt, /Both render_(?:pdf|file) and general execute_code are available/)
                            assert.doesNotMatch(prompt, /bundled renderer replaces Python imports|Use render_file to create each requested/)
                            const results = messages.filter((message) => message._getType() === 'tool')
                            if (results.length) {
                                assert.equal(results.length, 1, 'do not replay completed Python cells')
                                assert.equal(JSON.parse(results[0].content).status, 'success')
                                assert.match(JSON.parse(results[0].content).output, new RegExp('python-file-ready:' + format))
                                return text('Python file created.')
                            }
                            const correction = prompt.includes(`The requested ${format} download is not available for delivery.`)
                            if (
                                currentTask.includes('AUTHORING_MISSING_OUTPUT') ||
                                (currentTask.includes('AUTHORING_EARLY_EXIT') && !correction)
                            )
                                return text('The file is ready.')
                            if (correction) {
                                assert.match(prompt, /Honor the caller and assigned specialist’s tool choice/)
                                assert.match(prompt, /use offered execute_code/)
                                assert.doesNotMatch(prompt, /Use the offered render_pdf or render_file tool/)
                            }
                            return call('execute_code', { code: pythonFileCode(format) })
                        }
                        assert.ok(names.includes('terminal'), 'saved shell permission must provide terminal')
                        assert.ok(
                            tools.find((tool) => tool.function?.name === 'execute_code')?.function.parameters.properties.code,
                            'general code must accept Python source'
                        )
                        const results = messages.filter((message) => message._getType() === 'tool')
                        if (!results.length)
                            return call('execute_code', {
                                code: 'from pathlib import Path\nassert "saved_value" not in globals(), "completed cells must not replay"\nsaved_value = 40\nPath("output/input.txt").write_text("2\\n")\nprint("python-ready")'
                            })
                        if (results.length === 1) {
                            assert.match(results[0].content, /python-ready/)
                            const corrections = messages.filter(
                                (message) => typeof message.content === 'string' && message.content.startsWith(repairNote)
                            )
                            assert.ok(corrections.length <= 2, 'file recovery must remain bounded')
                            if (
                                currentTask.includes('GENERAL_MISSING_DOWNLOAD') ||
                                (currentTask.includes('GENERAL_RECOVER_DOWNLOAD') && !corrections.length)
                            )
                                return text('Verified result: 42. [result.csv](output/result.csv)')
                            if (currentTask.includes('GENERAL_RECOVER_DOWNLOAD')) assert.equal(corrections.length, 1)
                            return call('terminal', {
                                command: 'cat output/input.txt | awk \'{ print "value," $1 }\' > output/result.csv'
                            })
                        }
                        if (results.length === 2) {
                            assert.equal(JSON.parse(results[1].content).output, '', 'a successful redirect needs no stdout')
                            return call('execute_code', {
                                code: 'print(saved_value + int(Path("output/result.csv").read_text().strip().split(",")[1]))'
                            })
                        }
                        assert.match(results[2].content, /42/)
                        return text('Verified result: 42.')
                    }
                }
            }
            async invoke(messages) {
                if (String(messages[0]?.content).startsWith('You name chat sessions.')) return text('General execution')
                if (messages.some((message) => String(message.content).includes('Python file created.')))
                    return text('Python file created.')
                if (messages.some((message) => String(message.content).includes('Verified result: 42.')))
                    return text('Verified result: 42.')
                return text(JSON.stringify({ steps: [{ specialist: 'math', task: executionTask(messages) }] }))
            }
            async *stream(messages) {
                yield await this.invoke(messages)
            }
        }
    }
}
