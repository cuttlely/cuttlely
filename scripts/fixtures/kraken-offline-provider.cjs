const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const Module = require('node:module')

const say = (content) => ({ content, usage_metadata: { input_tokens: 10, output_tokens: 4 } })
const call = (name, args) => ({ ...say(''), tool_calls: [{ id: randomUUID(), name, args }] })
function artifactCode() {
    return [
        'from pathlib import Path',
        'import struct, zipfile, zlib',
        'root = Path("output")',
        'rows = "region,units\\nNorth,12\\nSouth,26\\n"',
        'root.joinpath("summary.csv").write_text(rows)',
        'with zipfile.ZipFile(root / "report.zip", "w", zipfile.ZIP_DEFLATED) as archive:',
        '    archive.writestr("summary.csv", rows)',
        'def chunk(kind, contents):',
        '    return struct.pack(">I", len(contents)) + kind + contents + struct.pack(">I", zlib.crc32(kind + contents))',
        'values = bytes(int(line.rsplit(",", 1)[1]) for line in rows.splitlines()[1:])',
        'chart = bytes.fromhex("89504e470d0a1a0a") + chunk(b"IHDR", struct.pack(">IIBBBBB", len(values), 1, 8, 0, 0, 0, 0))',
        'chart += chunk(b"IDAT", zlib.compress(bytes(1) + values)) + chunk(b"IEND", b"")',
        'root.joinpath("chart.png").write_bytes(chart)',
        'root.joinpath("report.html").write_text("<h1>Synthetic report</h1>")',
        ...(process.env.CUTTLELY_TEST_NATIVE_REPORTLAB === '1'
            ? [
                  'from reportlab.pdfgen.canvas import Canvas',
                  'pdf = Canvas(str(root / "report.pdf"), pageCompression=0)',
                  'for index, line in enumerate(rows.splitlines()[1:]):',
                  '    pdf.drawString(30, 720 - index * 16, line)',
                  'pdf.save()'
              ]
            : []),
        'print("Python result: prepared")'
    ].join('\n')
}

module.exports.artifactCode = artifactCode

function answer(tools, messages) {
    const texts = messages.map((message) => String(message.content || ''))
    const history = texts.join('\n')
    const last = texts.at(-1)
    const names = tools.map((tool) => tool.name || tool.function?.name)
    const questionPattern = /Offline (Bash|Python)( upload| artifact| continuity (prepare|continue|handoff|independent))? fixture/g
    const currentQuestion = messages.findLast((message) => message._getType?.() === 'human')
    const request =
        [...String(currentQuestion?.content || '').matchAll(questionPattern)].at(0) ?? [...history.matchAll(questionPattern)].at(-1)
    const artifact = request?.[2] === ' artifact'
    const role = request?.[1] === 'Bash' ? 'shell' : artifact ? 'assets' : 'python'
    const upload = request?.[2] === ' upload'
    const continuity = request?.[3]
    const task = request?.[0] || 'Offline Python fixture'
    const resultPattern = /(?:Bash|Python) (?:result|continuity): [a-z0-9-]+/g
    const phaseResults = {
        prepare: ['prepared'],
        continue: ['retained', 'missing'],
        handoff: ['handoff', 'missing'],
        independent: ['isolated', 'leaked']
    }
    const isCurrentResult = ([result]) =>
        !continuity || phaseResults[continuity].some((expected) => result === 'Python continuity: ' + expected)
    const marker =
        (!continuity || messages.at(-1)._getType?.() === 'tool') && [...last.matchAll(resultPattern)].findLast(isCurrentResult)?.[0]
    if (marker) return say(marker)
    if (names.includes('run_specialist')) return call('run_specialist', { name: role, task })
    if (texts[0].includes('You route work for')) return say(JSON.stringify({ steps: [{ specialist: role, task }] }))
    if (names.includes('terminal')) {
        assert.equal(role, 'shell')
        if (upload)
            return call('terminal', {
                command: `set -euo pipefail; awk -F, 'NR>1 {sum += $2} END {print "Bash result: " sum}' uploads/sales.csv`
            })
        return call('terminal', {
            command:
                'set -euo pipefail; values=(pear apple pear); printf "%s\\n" "${values[@]}" | sort | uniq -c > output/counts.txt; test "$(wc -l < output/counts.txt)" -eq 2; printf "Bash result: %s\\n" ' +
                process.env.QA_OFFLINE_VALUE
        })
    }
    if (artifact && names.includes('execute_code')) {
        assert.ok(names.includes('skill_view'), 'the artifact specialist still has its saved handbook')
        if (messages.at(-1)._getType?.() !== 'tool') return call('skill_view', { name: 'artifact-guide' })
        const guide = JSON.parse(last)
        assert.ok(guide.success && guide.content.includes('Use the two supplied figures.'))
        return call('execute_code', { code: artifactCode() })
    }
    if (names.includes('execute_code')) {
        assert.equal(role, 'python')
        if (continuity) {
            const code = {
                prepare: 'def continuity_reading():\n    return 73\nprint("Python continuity: prepared")',
                continue:
                    'print("Python continuity:", "retained" if "continuity_reading" in globals() and continuity_reading() == 73 else "missing")',
                handoff:
                    'print("Python continuity:", "handoff" if "continuity_reading" in globals() and continuity_reading() == 73 else "missing")',
                independent: 'print("Python continuity:", "isolated" if "continuity_reading" not in globals() else "leaked")'
            }
            return call('execute_code', { code: code[continuity] })
        }
        if (upload)
            return call('execute_code', {
                code: 'import csv\nfrom pathlib import Path\nwith Path("uploads/sales.csv").open() as data:\n    print("Python result:", sum(int(row["units"]) for row in csv.DictReader(data)))'
            })
        const code = last.includes('Kernel fixture prepared')
            ? [
                  'assert report_value() == 7',
                  'assert Path("output/measurements.txt").read_text() == "7"',
                  'print("Python result: ' + process.env.QA_OFFLINE_VALUE + '")'
              ].join('\n')
            : [
                  'import pip',
                  'assert pip.__version__',
                  'from dataclasses import dataclass',
                  'from pathlib import Path',
                  'from statistics import median',
                  '@dataclass',
                  'class Reading:',
                  '    value: int',
                  'readings = [Reading(3), Reading(7), Reading(9)]',
                  'def report_value():',
                  '    return median(item.value for item in readings)',
                  'Path("output/measurements.txt").write_text(str(report_value()))',
                  'print("Kernel fixture prepared")'
              ].join('\n')
        return call('execute_code', { code })
    }
    if (texts[0].includes('You name chat sessions')) return say('Offline fixture')
    const completed = [...history.matchAll(resultPattern)].findLast(isCurrentResult)?.[0]
    assert.ok(completed, 'the test model cannot invent a result before the actual tool runs')
    return say(completed)
}

const load = Module._load
Module._load = function (id, parent) {
    const library = load.apply(this, arguments)
    if (id !== './FlowiseChatXAI' || !parent?.filename.endsWith('/ChatXAI/ChatXAI.js')) return library
    return {
        ...library,
        ChatXAI: class extends library.ChatXAI {
            constructor(id, options) {
                assert.equal(options.apiKey, process.env.QA_OFFLINE_MODEL)
                super(id, options)
            }
            bindTools(tools) {
                return {
                    invoke: async (messages) => answer(tools, messages),
                    stream: async function* (messages) {
                        yield answer(tools, messages)
                    }
                }
            }
            async invoke(messages) {
                return answer([], messages)
            }
            async *stream(messages) {
                yield await this.invoke(messages)
            }
        }
    }
}
