const assert = require('node:assert/strict')
const Module = require('node:module')
const original = Module._load
const text = (content) => ({ content, usage_metadata: { input_tokens: 5, output_tokens: 4 } })
const call = (name, args) => ({ ...text('Run saved execution tools'), tool_calls: [{ name, args, id: 'execution-fixture' }] })
const task = 'GENERAL_EXECUTION Use Python, then a Bash pipeline, then Python to verify the same files and variables.'
const repairNote = 'The requested csv download is not available for delivery.'
const authoringMarker = /PYTHON_AUTHORING_(PDF|DOCX|XLSX|PPTX|PNG)/
const rendererInputModes = ['AUTHORING_RENDER_INPUT_RECOVER', 'AUTHORING_RENDER_INPUT_EXHAUST', 'AUTHORING_RENDER_INPUT_NO_OUTPUT']
const acknowledgementModes = [
    'AUTHORING_ACK_EMPTY',
    'AUTHORING_ACK_WHITESPACE',
    'AUTHORING_ACK_RENDERER',
    'AUTHORING_ACK_NO_FILE',
    'AUTHORING_ACK_WRONG_FORMAT',
    'AUTHORING_ACK_FAILED_OUTPUT_ONLY',
    'AUTHORING_ACK_STALE_OUTPUT'
]
const workbookHashMarker = /RENDER_INPUT_DOWNLOAD_SHA256:([a-f0-9]{64})/
function authoringCompletion(messages) {
    if (messages.some((message) => acknowledgementModes.some((mode) => String(message.content).includes(mode))))
        return text('The requested file is attached.')
    const hash = workbookHashMarker.exec(messages.map((message) => String(message.content)).join('\n'))
    return text('Python file created.' + (hash ? '\n' + hash[0] : ''))
}
function rendererFileArgs(format) {
    return {
        name: 'ack-report.' + format,
        format,
        title: 'Example',
        blocks:
            format === 'pptx'
                ? [
                      ['h', 'Account'],
                      ['p', 'Example'],
                      ['h', 'Amount'],
                      ['p', '137.25'],
                      ['h', 'Source date'],
                      ['p', '2026-10-31']
                  ]
                : [
                      ['h', 'Example'],
                      ['table', [['Account', 'Amount', 'Source date'], [['Example', 137.25, '2026-10-31']]]]
                  ]
    }
}
function repairedWorkbookCode() {
    return [
        'from pathlib import Path',
        'from openpyxl import Workbook, load_workbook',
        'import hashlib',
        'assert authoring_kept == 41, "completed interpreter state must survive input correction"',
        'assert "rejected_batch_ran" not in globals(), "a rejected batch must not execute"',
        'assert not Path("output/rejected-batch.txt").exists()',
        'assert "authoring_done" not in globals(), "completed file generation must not replay"',
        'destination = "output/repaired.xlsx"',
        'book = Workbook()',
        'book.active.title = "Example"',
        'expected = [["Item", "Amount", "Source date"], ["Alpha", 10.5, "2026-10-31"], ["Beta", 20, "2026-10-31"]]',
        'for row in expected: book.active.append(row)',
        'book.save(destination)',
        'loaded = load_workbook(destination)',
        'assert loaded.sheetnames == ["Example"]',
        'assert list(loaded.active.values) == [tuple(row) for row in expected]',
        'assert loaded.active["B2"].data_type == loaded.active["B3"].data_type == "n"',
        'loaded.close()',
        'authoring_done = True',
        'print("python-file-ready:xlsx")',
        'print("RENDER_INPUT_DOWNLOAD_SHA256:" + hashlib.sha256(Path(destination).read_bytes()).hexdigest())'
    ].join('\n')
}
function rejectedAuthoringBatch(attempt) {
    return {
        ...text('Propose a workbook authoring batch'),
        tool_calls: [
            {
                name: 'execute_code',
                args: {
                    code: 'from pathlib import Path\nrejected_batch_ran = True\nPath("output/rejected-batch.txt").write_text("must not execute")\nprint("rejected-batch-ran")'
                },
                id: 'rejected-batch-python-' + attempt
            },
            {
                name: 'render_file',
                args: {
                    name: 'output/invalid.xlsx',
                    format: 'xlsx',
                    title: 'Requested workbook',
                    blocks: [
                        ['h', 'Example'],
                        [
                            'table',
                            [
                                ['Item', 'Amount', 'Source date'],
                                [
                                    ['Alpha', 10.5, '2026-10-31'],
                                    ['Beta', 20, '2026-10-31']
                                ]
                            ]
                        ]
                    ]
                },
                id: 'rejected-render-' + attempt
            }
        ]
    }
}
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
            (rendererInputModes.some((mode) => content.includes(mode))
                ? `Create an XLSX workbook with worksheet Example, headers Item, Amount, Source date, and rows Alpha, 10.5, 2026-10-31 and Beta, 20, 2026-10-31. Amount cells must be numeric. ${authoring[0]}`
                : `Create a ${authoring[1]} file containing account Example, amount 137.25 and source date 2026-10-31. Use Python. ${authoring[0]}`) +
            (content.includes('AUTHORING_EARLY_EXIT') ? ' AUTHORING_EARLY_EXIT' : '') +
            (content.includes('AUTHORING_MISSING_OUTPUT') ? ' AUTHORING_MISSING_OUTPUT' : '') +
            rendererInputModes
                .filter((mode) => content.includes(mode))
                .map((mode) => ' ' + mode)
                .join('') +
            acknowledgementModes
                .filter((mode) => content.includes(mode))
                .map((mode) => ' ' + mode)
                .join('')
        )
    const marker = ['GENERAL_RECOVER_DOWNLOAD', 'GENERAL_MISSING_DOWNLOAD', 'GENERAL_EMPTY_ACK_COMPOUND'].find((name) =>
        content.includes(name)
    )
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
                                ? authoringMarker.test(currentTask)
                                    ? authoringCompletion(messages)
                                    : text('Verified result: 42.')
                                : call('run_specialist', { name: 'math', task: currentTask })
                        const authoring = authoringMarker.exec(currentTask)
                        if (authoring) {
                            const format = authoring[1].toLowerCase()
                            const generalPython = tools.find((tool) => tool.function?.name === 'execute_code')?.function.parameters
                                .properties.code
                            if (!currentTask.includes('AUTHORING_ACK_RENDERER')) assert.ok(generalPython)
                            assert.ok(names.includes(format === 'pdf' ? 'render_pdf' : 'render_file'), 'bounded renderer remains available')
                            assert.equal(names.includes('terminal'), false, 'file role must retain its original shell restriction')
                            const prompt = messages.map((message) => String(message.content)).join('\n')
                            if (!currentTask.includes('AUTHORING_ACK_RENDERER')) {
                                assert.match(prompt, /Both render_(?:pdf|file) and general execute_code are available/)
                                assert.doesNotMatch(
                                    prompt,
                                    /bundled renderer replaces Python imports|Use render_file to create each requested/
                                )
                            } else
                                assert.match(
                                    prompt,
                                    /Both render_file and general execute_code are available|Use render_file to create each requested/
                                )
                            const results = messages.filter((message) => message._getType() === 'tool')
                            if (acknowledgementModes.some((mode) => currentTask.includes(mode))) {
                                const acknowledgement = currentTask.includes('AUTHORING_ACK_WHITESPACE') ? ' \n\t ' : ''
                                const corrections = messages.filter(
                                    (message) =>
                                        message._getType() === 'human' &&
                                        typeof message.content === 'string' &&
                                        message.content.startsWith('The requested ')
                                )
                                assert.ok(corrections.length <= 2, 'completion correction budget remains unchanged')
                                if (!results.length) {
                                    if (currentTask.includes('AUTHORING_ACK_NO_FILE')) return text(acknowledgement)
                                    if (currentTask.includes('AUTHORING_ACK_RENDERER')) return call('render_file', rendererFileArgs(format))
                                    if (currentTask.includes('AUTHORING_ACK_STALE_OUTPUT'))
                                        return call('execute_code', {
                                            code: 'from pathlib import Path\nassert authoring_done is True\nassert Path("output/python-report.xlsx").exists()\nprint("prior-artifact-only")'
                                        })
                                    const generatedFormat = currentTask.includes('AUTHORING_ACK_WRONG_FORMAT') ? 'png' : format
                                    const failed = currentTask.includes('AUTHORING_ACK_FAILED_OUTPUT_ONLY')
                                    return call('execute_code', {
                                        code:
                                            pythonFileCode(generatedFormat) +
                                            (failed ? '\nraise RuntimeError("Unapproved failed-cell output")' : '')
                                    })
                                }
                                assert.equal(results.length, 1, 'file generation must not replay to obtain an acknowledgement')
                                const result = JSON.parse(results[0].content)
                                if (currentTask.includes('AUTHORING_ACK_RENDERER')) {
                                    assert.equal(result.format, format)
                                    assert.ok(result.bytes > 0)
                                } else if (currentTask.includes('AUTHORING_ACK_FAILED_OUTPUT_ONLY')) {
                                    assert.equal(result.status, 'error')
                                } else {
                                    assert.equal(result.status, 'success')
                                    assert.match(
                                        result.output,
                                        currentTask.includes('AUTHORING_ACK_STALE_OUTPUT')
                                            ? /prior-artifact-only/
                                            : new RegExp(
                                                  'python-file-ready:' +
                                                      (currentTask.includes('AUTHORING_ACK_WRONG_FORMAT') ? 'png' : format)
                                              )
                                    )
                                }
                                return text(acknowledgement)
                            }
                            const rendererInputMode = rendererInputModes.find((mode) => currentTask.includes(mode))
                            if (rendererInputMode) {
                                assert.equal(format, 'xlsx')
                                if (!results.length)
                                    return call('execute_code', { code: 'authoring_kept = 41\nprint("authoring-input-initialized")' })
                                const parsed = results.map((result) => JSON.parse(result.content))
                                assert.equal(parsed[0].status, 'success')
                                assert.match(parsed[0].output, /authoring-input-initialized/)
                                const rejected = parsed.slice(1).filter((result) => result.executed === false)
                                assert.equal(rejected.length % 2, 0, 'each rejected batch answers both original call IDs')
                                assert.ok(rejected.length <= 4, 'at most two input correction turns')
                                for (const result of rejected) {
                                    assert.match(
                                        result.error,
                                        /entire tool batch was not executed because renderer input validation failed/
                                    )
                                    assert.match(
                                        result.correction,
                                        /Use the requested file format with bounded text and rectangular tables/
                                    )
                                    assert.match(result.instruction, /existing interpreter state/)
                                }
                                if (!rejected.length || rendererInputMode === 'AUTHORING_RENDER_INPUT_EXHAUST') {
                                    assert.equal(parsed.length, 1 + rejected.length, 'nothing from a rejected batch may run')
                                    return rejectedAuthoringBatch(rejected.length / 2 + 1)
                                }
                                assert.equal(rejected.length, 2, 'successful recovery needs only one rejected batch')
                                if (rendererInputMode === 'AUTHORING_RENDER_INPUT_NO_OUTPUT') return text('The workbook is ready.')
                                const completed = parsed.slice(1).filter((result) => result.executed !== false)
                                if (completed.length) {
                                    assert.equal(completed.length, 1, 'completed Python cells must not replay')
                                    assert.equal(completed[0].status, 'success')
                                    assert.match(completed[0].output, /python-file-ready:xlsx/)
                                    assert.match(completed[0].output, workbookHashMarker)
                                    return authoringCompletion(messages)
                                }
                                return call('execute_code', { code: repairedWorkbookCode() })
                            }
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
                        if (currentTask.includes('GENERAL_EMPTY_ACK_COMPOUND')) return text('')
                        return text('Verified result: 42.')
                    }
                }
            }
            async invoke(messages) {
                if (String(messages[0]?.content).startsWith('You name chat sessions.')) return text('General execution')
                if (
                    messages.some((message) => acknowledgementModes.some((mode) => String(message.content).includes(mode))) &&
                    messages.some((message) => String(message.content).includes('State only rows, counts, amounts')) &&
                    messages.some((message) => /(?:python-report|ack-report)\.(?:pptx|png|xlsx)/.test(String(message.content)))
                )
                    return text('The requested file is attached.')
                if (messages.some((message) => String(message.content).includes('Python file created.')))
                    return authoringCompletion(messages)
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
