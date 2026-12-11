// Box processed and unchanged counts follow the fingerprint comparison, summed across every Box source.
import { api, check, WS } from './lib.mjs'
import * as etlStore from '../store.mjs'

const settings = { batchSize: 8, concurrency: 1, maxRetries: 0, maxErrors: 5 }

function flow(ids, collection) {
    const sources = ids.map((id) => ({ id, data: { name: 'box', label: 'Box', category: 'Document Loaders', inputs: {} } }))
    return {
        nodes: [
            ...sources,
            {
                id: 'tx',
                data: { name: 'etlTransform', label: 'Clean & Transform', category: 'ETL', inputs: { keyTemplate: '{{source}}' } }
            },
            {
                id: 'emb',
                data: { name: 'localHashEmbeddings', label: 'Local Hash Embeddings', category: 'Embeddings', inputs: { dimensions: 8 } }
            },
            {
                id: 'vs',
                data: {
                    name: 'etlLocalVectorStore',
                    label: 'Local Vector Store',
                    category: 'Vector Stores',
                    inputs: { collection }
                }
            }
        ],
        edges: [...ids.map((id) => ({ source: id, target: 'tx' })), { source: 'tx', target: 'vs' }, { source: 'emb', target: 'vs' }]
    }
}

// The plan's own counts are intentionally wrong. The run must count completed units and unchanged skips.
const catalogs = {
    repeat: [
        { fileId: 'n1', version: 'v1' },
        { fileId: 'n2', version: 'v1' },
        { fileId: 'n3', version: 'v1' }
    ],
    'src-a': [
        { fileId: 'a1', version: 'v1' },
        { fileId: 'a2', version: 'v1' }
    ],
    'src-b': [{ fileId: 'b1', version: 'v1' }]
}

let guardScan = 'first'
let tallyPass = 'first'

const box = {
    async init(nodeData) {
        if (nodeData.id === 'box-tally') {
            if (nodeData.inputs?.boxMetadataOnly) {
                const plan = []
                plan.boxFiles =
                    tallyPass === 'first'
                        ? [
                              { fileId: 'file-new', version: 'v1' },
                              { fileId: 'file-stay', version: 'v1' }
                          ]
                        : [{ fileId: 'file-stay', version: 'v1' }]
                plan.boxCounts = { processed: 99, unchanged: 0, skipped: tallyPass === 'first' ? 1 : 0 }
                return plan
            }
            const fileId = String(nodeData.inputs?.selectedFiles || '')
            return [{ pageContent: `text ${fileId}`, metadata: { source: fileId } }]
        }
        if (nodeData.id === 'box-guard') {
            if (nodeData.inputs?.selectedFiles === 'file-bad') throw new Error('unreadable')
            if (nodeData.inputs?.boxMetadataOnly) {
                const plan = []
                plan.boxFiles =
                    guardScan === 'first'
                        ? [
                              { fileId: 'file-ok', version: 'v1' },
                              { fileId: 'file-gone', version: 'v1' }
                          ]
                        : [{ fileId: 'file-bad', version: 'v2' }]
                plan.boxCounts = { processed: 99, unchanged: 0 }
                return plan
            }
            const fileId = String(nodeData.inputs?.selectedFiles || '')
            return [{ pageContent: `text ${fileId}`, metadata: { source: fileId } }]
        }
        const catalog = catalogs[nodeData.id] || catalogs.repeat
        if (nodeData.inputs?.boxMetadataOnly) {
            const plan = []
            plan.boxFiles = catalog.map((file) => ({ ...file }))
            plan.boxCounts = { processed: 99, unchanged: 0 }
            return plan
        }
        const fileId = String(nodeData.inputs?.selectedFiles || '')
        return [{ pageContent: `text ${nodeData.id} ${fileId}`, metadata: { source: `${nodeData.id}:${fileId}` } }]
    }
}

async function finish(id) {
    const started = await api.startRun(id, { mode: 'incremental', settings })
    await api.waitForIdle()
    const detail = await api.runDetail(started.id)
    return JSON.parse(JSON.stringify(detail))
}

function counted(detail, processed, unchanged) {
    return (
        detail.status === 'succeeded' &&
        detail.counters?.box?.processed === processed &&
        detail.counters?.box?.unchanged === unchanged &&
        detail.summary?.box?.processed === processed &&
        detail.summary?.box?.unchanged === unchanged
    )
}

{
    api.configureRunner({ contextFor: () => ({ componentNodes: { box }, workspaceId: WS }) })
    try {
        const repeat = await api.recordVersion({
            workspaceId: WS,
            id: 'box-repeat',
            name: 'Box repeat',
            flowData: flow(['repeat'], 'box-repeat')
        })
        check('box repeat pipeline compiles', repeat.problems.length === 0, repeat.problems.join('; '))
        const first = await finish('box-repeat')
        check(
            'a first Box run counts every file as processed',
            counted(first, 3, 0),
            JSON.stringify({ status: first.status, error: first.error, box: first.counters?.box })
        )
        const second = await finish('box-repeat')
        check(
            'a second run with nothing changed reports 0 processed and N unchanged',
            counted(second, 0, 3),
            JSON.stringify({ status: second.status, error: second.error, box: second.counters?.box, summary: second.summary?.box })
        )
        catalogs.repeat[0].version = 'v2'
        const edited = await finish('box-repeat')
        check(
            'a run where one file changed reports 1 processed and N-1 unchanged',
            counted(edited, 1, 2),
            JSON.stringify({ status: edited.status, error: edited.error, box: edited.counters?.box, summary: edited.summary?.box })
        )

        const pair = await api.recordVersion({
            workspaceId: WS,
            id: 'box-pair',
            name: 'Box pair',
            flowData: flow(['src-a', 'src-b'], 'box-pair')
        })
        check('two Box sources compile', pair.problems.length === 0, pair.problems.join('; '))
        const summed = await finish('box-pair')
        check(
            'two Box sources report summed totals',
            counted(summed, 3, 0),
            JSON.stringify({ status: summed.status, error: summed.error, box: summed.counters?.box, summary: summed.summary?.box })
        )
        const summedAgain = await finish('box-pair')
        check(
            'two unchanged Box sources add their skips',
            counted(summedAgain, 0, 3),
            JSON.stringify({ status: summedAgain.status, error: summedAgain.error, box: summedAgain.counters?.box })
        )

        const guardSaved = await api.recordVersion({
            workspaceId: WS,
            id: 'box-guard',
            name: 'Box guard',
            flowData: flow(['box-guard'], 'box-guard')
        })
        check('a guarded Box pipeline compiles', guardSaved.problems.length === 0, guardSaved.problems.join('; '))
        const indexed = await finish('box-guard')
        check(
            'the guarded pipeline indexes both files first',
            indexed.status === 'succeeded' && indexed.counters?.box?.processed === 2,
            JSON.stringify({ status: indexed.status, error: indexed.error, box: indexed.counters?.box })
        )
        guardScan = 'second'
        const held = await finish('box-guard')
        const heldSources = (await etlStore.all('SELECT source_id FROM records WHERE pipeline_id = ?', ['box-guard'])).map(
            (row) => row.source_id
        )
        check(
            'an unreadable file leaves a missing sibling indexed',
            held.status === 'partial' &&
                held.counters?.box?.failed === 1 &&
                held.counters?.box?.removed === 0 &&
                held.summary?.box?.failed === 1 &&
                heldSources.includes('box-guard:file-gone'),
            JSON.stringify({ status: held.status, error: held.error, box: held.counters?.box, heldSources })
        )

        const tallySaved = await api.recordVersion({
            workspaceId: WS,
            id: 'box-tally',
            name: 'Box tally',
            flowData: flow(['box-tally'], 'box-tally')
        })
        check('a tally pipeline compiles', tallySaved.problems.length === 0, tallySaved.problems.join('; '))
        const tallied = await finish('box-tally')
        check(
            'a Box run reports processed, unchanged, skipped, failed, and removed',
            tallied.status === 'succeeded' &&
                tallied.counters?.box?.processed === 2 &&
                tallied.counters?.box?.unchanged === 0 &&
                tallied.counters?.box?.skipped === 1 &&
                tallied.counters?.box?.failed === 0 &&
                tallied.counters?.box?.removed === 0 &&
                tallied.summary?.box?.processed === 2 &&
                tallied.summary?.box?.skipped === 1 &&
                Array.isArray(tallied.summary?.box?.removedIds) &&
                tallied.summary.box.removedIds.length === 0,
            JSON.stringify({ status: tallied.status, error: tallied.error, box: tallied.counters?.box, summary: tallied.summary?.box })
        )
        tallyPass = 'second'
        const dropped = await finish('box-tally')
        check(
            'a finished Box scan reports the removed file id',
            dropped.status === 'succeeded' &&
                dropped.counters?.box?.processed === 0 &&
                dropped.counters?.box?.unchanged === 1 &&
                dropped.counters?.box?.skipped === 0 &&
                dropped.counters?.box?.failed === 0 &&
                dropped.counters?.box?.removed === 1 &&
                dropped.summary?.box?.removedIds?.includes('file-new') &&
                dropped.counters?.box?.removedIds?.includes('file-new'),
            JSON.stringify({ status: dropped.status, error: dropped.error, box: dropped.counters?.box, summary: dropped.summary?.box })
        )
    } finally {
        api.configureRunner({ contextFor: () => ({}) })
    }
}
