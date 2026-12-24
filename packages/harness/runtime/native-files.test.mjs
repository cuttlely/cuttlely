import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'native-files-test-'))
const decoderDir = path.join(dir, 'decoder')
fs.mkdirSync(decoderDir, { recursive: true })
fs.writeFileSync(path.join(decoderDir, 'anydoc.py'), 'def to_markdown_bytes(*a, **k): return ""\n')
process.env.CUTTLELY_NATIVE_FILE_DECODER = decoderDir
process.env.CUTTLELY_DATA_DIR = dir
process.env.CUTTLELY_HERMES_HOME = path.join(dir, 'hermes')
delete process.env.HERMES_API_URL

const { runHarness } = await import('../run.mjs')
const { saveHarness } = await import('../store.mjs')
const { openManagedFiles } = await import('./native-files.mjs')
const { flowiseNodeOptions } = await import('../credential-store.mjs')

after(() => fs.rmSync(dir, { recursive: true, force: true }))

const model = { nodeName: 'scriptedChat', nodeId: 'chat', inputs: {} }
let seq = 0

function makeLoadNode(routeTarget = 'analyst', replyText = 'Health summary complete.') {
    return async () =>
        class {
            async init() {
                return {
                    invoke: async (messages) => {
                        const system = String(messages[0]?.content || '')
                        if (system.includes('You route work'))
                            return { content: JSON.stringify({ steps: [{ specialist: routeTarget, task: 'Run health report' }] }) }
                        return { content: replyText }
                    }
                }
            }
        }
}

test('actor-less caller with zero uploads succeeds even when roster includes an unused fileAccess specialist', async () => {
    const name = `public-report-${++seq}`
    saveHarness({
        name,
        chief: { model, instructions: 'Chief.' },
        specialists: [
            { name: 'analyst', fileAccess: false, instructions: 'SQL analyst.' },
            { name: 'exporter', fileAccess: true, instructions: 'File exporter.' }
        ]
    })
    const payload = await runHarness({
        name,
        chatId: 'public-chat',
        input: 'Run the full account health report.',
        flowOptions: { ...flowiseNodeOptions(), harnessCaller: { via: 'session' }, nestedFlowCaller: { via: 'session' } },
        loadNode: makeLoadNode('analyst', 'Health summary complete.')
    })
    assert.equal(payload.text, 'Health summary complete.')
})

test('a public turn cannot use the exporter or submit an upload on a mixed roster', async () => {
    const name = 'public-denied-' + ++seq
    saveHarness({
        name,
        chief: { model, instructions: 'Chief.' },
        specialists: [
            { name: 'analyst', fileAccess: false, instructions: 'SQL analyst.' },
            { name: 'exporter', fileAccess: true, instructions: 'File exporter.' }
        ]
    })
    const run = (input) =>
        runHarness({
            name,
            chatId: 'public-denied-' + ++seq,
            input,
            flowOptions: { ...flowiseNodeOptions(), harnessCaller: { via: 'session' }, nestedFlowCaller: { via: 'session' } },
            loadNode: makeLoadNode('exporter')
        })
    const denied = await run('Prepare a report.')
    assert.equal(denied.trace.status, 'partial')
    assert.equal(denied.agents[0].name, 'exporter')
    assert.equal(denied.agents[0].status, 'failed')
    assert.match(denied.agents[0].error, /Managed files need a signed-in user/)
    assert.deepEqual(denied.trace.specialists[0].tools, [])
    assert.deepEqual(denied.artifacts, [])
    await assert.rejects(
        () => run('Inspect <file name="notes.csv" path="/tmp/notes.csv">a,b</file>'),
        (err) => err?.code === 'forbidden' && err.harnessError === true
    )
})

test('actor-less caller with managedUploadReceipts rejects with forbidden regardless of checkRole or replay', async () => {
    const name = `receipt-reject-${++seq}`
    saveHarness({
        name,
        chief: { model, instructions: 'Chief.' },
        specialists: [{ name: 'analyst', fileAccess: false, instructions: 'SQL analyst.' }]
    })
    for (const replay of [false, true]) {
        await assert.rejects(
            () =>
                runHarness({
                    name,
                    chatId: 'public-chat',
                    input: 'Analyze this file.',
                    replay,
                    managedUploadReceipts: [{ name: 'data.csv', path: 'uploads/data.csv', bytes: 12 }],
                    flowOptions: { ...flowiseNodeOptions(), harnessCaller: { via: 'session' }, nestedFlowCaller: { via: 'session' } },
                    loadNode: makeLoadNode()
                }),
            (err) => err?.code === 'forbidden' && err?.harnessError === true
        )
    }
})

test('actor-less caller with legacy upload stub on SQL-only roster rejects with forbidden', async () => {
    const name = `stub-reject-${++seq}`
    saveHarness({
        name,
        chief: { model, instructions: 'Chief.' },
        specialists: [{ name: 'analyst', fileAccess: false, instructions: 'SQL analyst.' }]
    })
    await assert.rejects(
        () =>
            runHarness({
                name,
                chatId: 'public-chat',
                input: 'Inspect <file name="notes.csv" path="/tmp/notes.csv">a,b</file>',
                flowOptions: { ...flowiseNodeOptions(), harnessCaller: { via: 'session' }, nestedFlowCaller: { via: 'session' } },
                loadNode: makeLoadNode()
            }),
        (err) => err?.code === 'forbidden' && err?.harnessError === true
    )
})

test('openManagedFiles rejects actor-less session caller with forbidden', () => {
    const context = {
        moduleOptions: { flowOptions: { nestedFlowCaller: { via: 'session' } } },
        roster: { workspaceId: 'ws', chatflowId: 'cf', createdAt: '2026-01-01' },
        chatId: 'chat-1'
    }
    assert.throws(
        () => openManagedFiles(context, { name: 'exporter', fileAccess: true }),
        (err) => err?.code === 'forbidden' && err?.harnessError === true
    )
})
