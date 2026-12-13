// Box processed and unchanged counts follow the fingerprint comparison, summed across every Box source.
import { DatabaseSync } from 'node:sqlite'
import { stmt } from '../db.mjs'
import { CrashSignal } from '../faults.mjs'
import { updateRun } from '../runs.mjs'
import { collectionFile } from '../stores.mjs'
import { api, check, WS } from './lib.mjs'
import * as etlStore from '../store.mjs'

const settings = { batchSize: 8, concurrency: 1, maxRetries: 0, maxErrors: 5 }

function vectorsPresent(collection, ids) {
    if (!ids.length) return 0
    const db = new DatabaseSync(collectionFile(collection))
    try {
        return Number(db.prepare(`SELECT COUNT(*) AS n FROM vectors WHERE id IN (${ids.map(() => '?').join(',')})`).get(...ids).n)
    } finally {
        db.close()
    }
}

function dropVectors(collection, ids) {
    if (!ids.length) return
    const db = new DatabaseSync(collectionFile(collection))
    try {
        const remove = db.prepare('DELETE FROM vectors WHERE id = ?')
        for (const id of ids) remove.run(id)
    } finally {
        db.close()
    }
}

function plantOrphans(collection, count) {
    const db = new DatabaseSync(collectionFile(collection))
    try {
        const sample = db.prepare('SELECT norm, embedding FROM vectors LIMIT 1').get()
        const insert = db.prepare('INSERT INTO vectors (id, source, content, metadata, norm, embedding) VALUES (?, ?, ?, ?, ?, ?)')
        for (let i = 0; i < count; i += 1) insert.run(`orphan-${i}`, 'orphan', 'orphan', '{}', sample.norm, sample.embedding)
    } finally {
        db.close()
    }
}

function flow(ids, collection, inputs = {}) {
    const sources = ids.map((id) => ({ id, data: { name: 'box', label: 'Box', category: 'Document Loaders', inputs } }))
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
let planSkipPass = 'first'
let boxInterrupt = ''
let orderStop = false
let convPass = 'base'
let cancelPass = 'base'
let gapMode = ''
const durable = {
    'box-pause': { pass: 'first', badReads: 0 },
    'box-restart': { pass: 'first', badReads: 0 },
    'box-cut': { pass: 'first', badReads: 0 },
    'box-cut-crash': { pass: 'first', badReads: 0 },
    'box-cut-batch': { pass: 'first', badReads: 0 },
    'box-cut-crash-batch': { pass: 'first', badReads: 0 },
    'box-cut-ledger': { pass: 'first', badReads: 0 },
    'box-cut-current': { pass: 'first', badReads: 0 },
    'box-cut-mask': { pass: 'first', badReads: 0 }
}

let storeCountClock = 0

const box = {
    async init(nodeData) {
        if (nodeData.id === 'box-gap-gone' || nodeData.id === 'box-gap-bad' || nodeData.id === 'box-gap-size') {
            const changed = gapMode === nodeData.id
            if (nodeData.inputs?.boxMetadataOnly) {
                const plan = []
                plan.boxFiles = [{ fileId: 'file-gap', version: changed ? 'v2' : 'v1' }]
                plan.boxCounts = { processed: 99, unchanged: 0, skipped: 0 }
                return plan
            }
            if (gapMode === nodeData.id) {
                const docs = []
                docs.boxFileOutcome = nodeData.id === 'box-gap-gone' ? 'removed' : 'skipped'
                return docs
            }
            return [{ pageContent: 'text file-gap v1', metadata: { source: 'file-gap' } }]
        }
        if (nodeData.id === 'box-cancel' || nodeData.id === 'box-pause-cancel' || nodeData.id === 'box-restart-cancel') {
            const selected = String(nodeData.inputs?.selectedFiles || '')
            const version = cancelPass === 'base' ? 'v1' : 'v2'
            if (nodeData.inputs?.boxMetadataOnly) {
                const plan = []
                plan.boxFiles = [
                    { fileId: 'file-a', version },
                    { fileId: 'file-b', version }
                ]
                plan.boxCounts = { processed: 99, unchanged: 0 }
                return plan
            }
            if (cancelPass === 'drop' && selected === 'file-b') throw new Error('unreadable')
            return [{ pageContent: `text ${selected} ${version}`, metadata: { source: selected } }]
        }
        if (nodeData.id === 'box-conv') {
            const selected = String(nodeData.inputs?.selectedFiles || '')
            const version = convPass === 'base' ? 'v1' : 'v2'
            if (nodeData.inputs?.boxMetadataOnly) {
                const plan = []
                plan.boxFiles = [
                    { fileId: 'file-a', version },
                    { fileId: 'file-b', version }
                ]
                plan.boxCounts = { processed: 99, unchanged: 0 }
                return plan
            }
            if (convPass === 'held' && selected === 'file-b') throw new Error('unreadable')
            return [{ pageContent: `text ${selected} ${version}`, metadata: { source: selected } }]
        }
        if (nodeData.id === 'box-order' || nodeData.id === 'box-config') {
            if (nodeData.inputs?.boxMetadataOnly) {
                const plan = []
                plan.boxFiles =
                    nodeData.id === 'box-order'
                        ? [
                              { fileId: 'file-z', version: 'v1' },
                              { fileId: 'file-a', version: 'v1' }
                          ]
                        : [{ fileId: 'file-same', version: 'v1' }]
                plan.boxCounts = { processed: 99, unchanged: 0 }
                return plan
            }
            const fileId = String(nodeData.inputs?.selectedFiles || '')
            return [{ pageContent: `text ${fileId}`, metadata: { source: fileId } }]
        }
        const scan = durable[nodeData.id]
        if (scan) {
            const selected = String(nodeData.inputs?.selectedFiles || '')
            if (nodeData.inputs?.boxMetadataOnly) {
                const plan = []
                const first = scan.pass === 'first'
                plan.boxFiles = nodeData.id.startsWith('box-cut')
                    ? first
                        ? [
                              { fileId: 'file-stay', version: 'v1' },
                              { fileId: 'file-leave', version: 'v1' }
                          ]
                        : [{ fileId: 'file-stay', version: 'v1' }]
                    : first
                    ? [
                          { fileId: 'file-keep', version: 'v1' },
                          { fileId: 'file-miss', version: 'v1' }
                      ]
                    : [{ fileId: 'file-bad', version: 'v2' }]
                plan.boxCounts = { processed: 99, unchanged: 0 }
                return plan
            }
            if (selected === 'file-bad') {
                scan.badReads += 1
                throw new Error('unreadable')
            }
            return [{ pageContent: `text ${selected}`, metadata: { source: selected } }]
        }
        if (nodeData.id === 'box-plan-skip') {
            if (nodeData.inputs?.boxMetadataOnly) {
                const plan = []
                if (planSkipPass === 'first') {
                    plan.boxFiles = [{ fileId: 'file-kept', version: 'v1' }]
                    plan.boxCounts = { processed: 0, unchanged: 0, skipped: 0 }
                } else {
                    plan.boxFiles = []
                    plan.boxSkippedIds = ['file-kept']
                    plan.boxCounts = { processed: 0, unchanged: 0, skipped: 1 }
                }
                return plan
            }
            const fileId = String(nodeData.inputs?.selectedFiles || '')
            return [{ pageContent: `text ${fileId}`, metadata: { source: fileId } }]
        }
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
        const version = String(nodeData.inputs?.boxPinnedVersion || '')
        return [{ pageContent: `text ${nodeData.id} ${fileId} ${version}`, metadata: { source: `${nodeData.id}:${fileId}` } }]
    }
}

const FINGERPRINT_CLEAR = 'UPDATE sources SET fingerprint = NULL WHERE pipeline_id = ? AND source_id = ?'

// Fail the next fingerprint clear inside the open cancel transaction, then restore the statement.
async function failNextFingerprintClear(fn) {
    const prepared = stmt(FINGERPRINT_CLEAR)
    const original = prepared.run
    let failed = false
    prepared.run = function (...args) {
        if (!failed) {
            failed = true
            throw new Error('fingerprint update failed')
        }
        return original.apply(this, args)
    }
    try {
        return await fn()
    } finally {
        prepared.run = original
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
    api.configureRunner({
        contextFor: () => ({
            componentNodes: { box },
            workspaceId: WS,
            storeCountSettle: {
                now: () => storeCountClock,
                sleep: async (ms) => {
                    storeCountClock += ms
                }
            },
            faults: {
                batchCommitted(batch) {
                    if (boxInterrupt !== 'pause-hold' && boxInterrupt !== 'crash-hold') return undefined
                    if (!batch.markers?.some((marker) => marker.kind === 'failed')) return undefined
                    if (boxInterrupt === 'crash-hold') throw new CrashSignal('batchCommitted')
                    return 'pause'
                },
                sweep() {
                    if (boxInterrupt === 'pause-sweep') return 'pause'
                    if (boxInterrupt === 'crash-sweep') throw new CrashSignal('sweep')
                    return undefined
                },
                sweepBatch() {
                    if (boxInterrupt === 'pause-sweep-batch') return 'pause'
                    return undefined
                },
                sweepCommitted() {
                    if (boxInterrupt === 'crash-sweep-batch') throw new CrashSignal('sweepCommitted')
                    return undefined
                },
                sweepLedger() {
                    if (boxInterrupt === 'crash-sweep-ledger') return 'crash'
                    return undefined
                },
                afterUnit(item) {
                    if (boxInterrupt === 'cancel-hold' || boxInterrupt === 'pause-failed') {
                        if (item?.kind !== 'failed') return undefined
                        return boxInterrupt === 'cancel-hold' ? 'cancel' : 'pause'
                    }
                    if (boxInterrupt !== 'pause-order' && boxInterrupt !== 'crash-order') return undefined
                    if (orderStop) return undefined
                    orderStop = true
                    if (boxInterrupt === 'crash-order') throw new CrashSignal('afterUnit')
                    return 'pause'
                }
            }
        })
    })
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
            counted(edited, 1, 2) && edited.counters?.box?.removed === 0,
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

        const sourceIds = async (pipelineId) =>
            (await etlStore.all('SELECT source_id FROM records WHERE pipeline_id = ?', [pipelineId])).map((row) => row.source_id)

        const pauseSaved = await api.recordVersion({
            workspaceId: WS,
            id: 'box-pause',
            name: 'Box pause',
            flowData: flow(['box-pause'], 'box-pause')
        })
        check('a pause pipeline compiles', pauseSaved.problems.length === 0, pauseSaved.problems.join('; '))
        const pauseIndexed = await finish('box-pause')
        check(
            'the pause pipeline indexes both files first',
            pauseIndexed.status === 'succeeded' && pauseIndexed.counters?.box?.processed === 2,
            JSON.stringify({ status: pauseIndexed.status, error: pauseIndexed.error, box: pauseIndexed.counters?.box })
        )
        durable['box-pause'].pass = 'second'
        boxInterrupt = 'pause-hold'
        const pauseHeld = await finish('box-pause')
        check(
            'a paused Box scan keeps the failed loader on the run',
            pauseHeld.status === 'paused' &&
                pauseHeld.checkpoint?.done === true &&
                pauseHeld.checkpoint?.unitKey === 'file-bad' &&
                pauseHeld.counters?.boxHold?.includes('box-pause') &&
                (await sourceIds('box-pause')).includes('box-pause:file-miss'),
            JSON.stringify({
                status: pauseHeld.status,
                error: pauseHeld.error,
                checkpoint: pauseHeld.checkpoint,
                boxHold: pauseHeld.counters?.boxHold
            })
        )
        boxInterrupt = ''
        await api.resumeRun(pauseHeld.id)
        await api.waitForIdle()
        const pauseDone = JSON.parse(JSON.stringify(await api.runDetail(pauseHeld.id)))
        const pauseSources = await sourceIds('box-pause')
        check(
            'resume skips the failed Box file and keeps the missing sibling',
            pauseDone.status === 'partial' &&
                durable['box-pause'].badReads === 1 &&
                pauseDone.counters?.box?.failed === 1 &&
                pauseDone.counters?.box?.removed === 0 &&
                pauseSources.includes('box-pause:file-miss') &&
                pauseSources.includes('box-pause:file-keep'),
            JSON.stringify({
                status: pauseDone.status,
                error: pauseDone.error,
                box: pauseDone.counters?.box,
                badReads: durable['box-pause'].badReads,
                pauseSources
            })
        )

        const restartSaved = await api.recordVersion({
            workspaceId: WS,
            id: 'box-restart',
            name: 'Box restart',
            flowData: flow(['box-restart'], 'box-restart')
        })
        check('a restart pipeline compiles', restartSaved.problems.length === 0, restartSaved.problems.join('; '))
        const restartIndexed = await finish('box-restart')
        check(
            'the restart pipeline indexes both files first',
            restartIndexed.status === 'succeeded' && restartIndexed.counters?.box?.processed === 2,
            JSON.stringify({ status: restartIndexed.status, error: restartIndexed.error, box: restartIndexed.counters?.box })
        )
        durable['box-restart'].pass = 'second'
        boxInterrupt = 'crash-hold'
        const restartHeld = await finish('box-restart')
        check(
            'a restarted Box scan still has the failed loader',
            restartHeld.status === 'running' &&
                restartHeld.checkpoint?.done === true &&
                restartHeld.checkpoint?.unitKey === 'file-bad' &&
                restartHeld.counters?.boxHold?.includes('box-restart') &&
                (await sourceIds('box-restart')).includes('box-restart:file-miss'),
            JSON.stringify({
                status: restartHeld.status,
                error: restartHeld.error,
                checkpoint: restartHeld.checkpoint,
                boxHold: restartHeld.counters?.boxHold
            })
        )
        boxInterrupt = ''
        const restarted = await api.resumeInterruptedRuns()
        check('restart resumes the interrupted Box scan', restarted.includes(restartHeld.id), restarted.join())
        await api.waitForIdle()
        const restartDone = JSON.parse(JSON.stringify(await api.runDetail(restartHeld.id)))
        const restartSources = await sourceIds('box-restart')
        check(
            'restart skips the failed Box file and keeps the missing sibling',
            restartDone.status === 'partial' &&
                durable['box-restart'].badReads === 1 &&
                restartDone.counters?.box?.failed === 1 &&
                restartDone.counters?.box?.removed === 0 &&
                restartSources.includes('box-restart:file-miss') &&
                restartSources.includes('box-restart:file-keep'),
            JSON.stringify({
                status: restartDone.status,
                error: restartDone.error,
                box: restartDone.counters?.box,
                badReads: durable['box-restart'].badReads,
                restartSources
            })
        )

        const cutSaved = await api.recordVersion({
            workspaceId: WS,
            id: 'box-cut',
            name: 'Box cut',
            flowData: flow(['box-cut'], 'box-cut')
        })
        check('a sweep pipeline compiles', cutSaved.problems.length === 0, cutSaved.problems.join('; '))
        const cutIndexed = await finish('box-cut')
        check(
            'the sweep pipeline indexes both files first',
            cutIndexed.status === 'succeeded' && cutIndexed.counters?.box?.processed === 2,
            JSON.stringify({ status: cutIndexed.status, error: cutIndexed.error, box: cutIndexed.counters?.box })
        )
        durable['box-cut'].pass = 'second'
        boxInterrupt = 'pause-sweep'
        const cutPaused = await finish('box-cut')
        check(
            'a paused sweep does not report the file as removed',
            cutPaused.status === 'paused' &&
                cutPaused.checkpoint?.phase === 'sweep' &&
                cutPaused.counters?.box?.removed === 0 &&
                !(cutPaused.counters?.box?.removedIds || []).includes('file-leave') &&
                !(cutPaused.summary?.box?.removedIds || []).includes('file-leave') &&
                (await sourceIds('box-cut')).includes('box-cut:file-leave'),
            JSON.stringify({
                status: cutPaused.status,
                error: cutPaused.error,
                checkpoint: cutPaused.checkpoint,
                box: cutPaused.counters?.box,
                summary: cutPaused.summary?.box
            })
        )
        boxInterrupt = ''
        await api.resumeRun(cutPaused.id)
        await api.waitForIdle()
        const cutDone = JSON.parse(JSON.stringify(await api.runDetail(cutPaused.id)))
        check(
            'a finished sweep reports the removed file',
            cutDone.status === 'succeeded' &&
                cutDone.counters?.box?.removed === 1 &&
                cutDone.counters?.box?.removedIds?.includes('file-leave') &&
                cutDone.summary?.box?.removedIds?.includes('file-leave') &&
                !(await sourceIds('box-cut')).includes('box-cut:file-leave'),
            JSON.stringify({ status: cutDone.status, error: cutDone.error, box: cutDone.counters?.box, summary: cutDone.summary?.box })
        )

        const crashSaved = await api.recordVersion({
            workspaceId: WS,
            id: 'box-cut-crash',
            name: 'Box cut crash',
            flowData: flow(['box-cut-crash'], 'box-cut-crash')
        })
        check('a sweep restart pipeline compiles', crashSaved.problems.length === 0, crashSaved.problems.join('; '))
        const crashIndexed = await finish('box-cut-crash')
        check(
            'the sweep restart pipeline indexes both files first',
            crashIndexed.status === 'succeeded' && crashIndexed.counters?.box?.processed === 2,
            JSON.stringify({ status: crashIndexed.status, error: crashIndexed.error, box: crashIndexed.counters?.box })
        )
        durable['box-cut-crash'].pass = 'second'
        boxInterrupt = 'crash-sweep'
        const crashHeld = await finish('box-cut-crash')
        check(
            'a crashed sweep does not report the file as removed',
            crashHeld.status === 'running' &&
                crashHeld.checkpoint?.phase === 'sweep' &&
                crashHeld.counters?.box?.removed === 0 &&
                !(crashHeld.counters?.box?.removedIds || []).includes('file-leave') &&
                (await sourceIds('box-cut-crash')).includes('box-cut-crash:file-leave'),
            JSON.stringify({
                status: crashHeld.status,
                error: crashHeld.error,
                checkpoint: crashHeld.checkpoint,
                box: crashHeld.counters?.box
            })
        )
        boxInterrupt = ''
        const crashResumed = await api.resumeInterruptedRuns()
        check('restart resumes the interrupted sweep', crashResumed.includes(crashHeld.id), crashResumed.join())
        await api.waitForIdle()
        const crashDone = JSON.parse(JSON.stringify(await api.runDetail(crashHeld.id)))
        check(
            'a sweep that finishes after a restart reports the removed file',
            crashDone.status === 'succeeded' &&
                crashDone.counters?.box?.removed === 1 &&
                crashDone.summary?.box?.removedIds?.includes('file-leave') &&
                !(await sourceIds('box-cut-crash')).includes('box-cut-crash:file-leave'),
            JSON.stringify({
                status: crashDone.status,
                error: crashDone.error,
                box: crashDone.counters?.box,
                summary: crashDone.summary?.box
            })
        )

        const batchSaved = await api.recordVersion({
            workspaceId: WS,
            id: 'box-cut-batch',
            name: 'Box cut batch',
            flowData: flow(['box-cut-batch'], 'box-cut-batch')
        })
        check('a sweep batch pipeline compiles', batchSaved.problems.length === 0, batchSaved.problems.join('; '))
        const batchIndexed = await finish('box-cut-batch')
        check(
            'the sweep batch pipeline indexes both files first',
            batchIndexed.status === 'succeeded' && batchIndexed.counters?.box?.processed === 2,
            JSON.stringify({ status: batchIndexed.status, error: batchIndexed.error, box: batchIndexed.counters?.box })
        )
        durable['box-cut-batch'].pass = 'second'
        boxInterrupt = 'pause-sweep-batch'
        const batchPaused = await finish('box-cut-batch')
        check(
            'a sweep that pauses after a batch commits keeps the removal ids and does not publish them yet',
            batchPaused.status === 'paused' &&
                batchPaused.counters?.box?.removed === 0 &&
                !(batchPaused.counters?.box?.removedIds || []).includes('file-leave') &&
                (batchPaused.counters?.boxPendingRemoved || []).includes('file-leave') &&
                !(await sourceIds('box-cut-batch')).includes('box-cut-batch:file-leave'),
            JSON.stringify({
                status: batchPaused.status,
                error: batchPaused.error,
                box: batchPaused.counters?.box,
                pending: batchPaused.counters?.boxPendingRemoved
            })
        )
        boxInterrupt = ''
        await api.resumeRun(batchPaused.id)
        await api.waitForIdle()
        const batchDone = JSON.parse(JSON.stringify(await api.runDetail(batchPaused.id)))
        check(
            'a sweep that finishes after a committed batch reports the removed file',
            batchDone.status === 'succeeded' &&
                batchDone.counters?.box?.removed === 1 &&
                batchDone.counters?.box?.removedIds?.includes('file-leave') &&
                batchDone.summary?.box?.removedIds?.includes('file-leave') &&
                !batchDone.counters?.boxPendingRemoved,
            JSON.stringify({
                status: batchDone.status,
                error: batchDone.error,
                box: batchDone.counters?.box,
                summary: batchDone.summary?.box
            })
        )

        const crashBatchSaved = await api.recordVersion({
            workspaceId: WS,
            id: 'box-cut-crash-batch',
            name: 'Box cut crash batch',
            flowData: flow(['box-cut-crash-batch'], 'box-cut-crash-batch')
        })
        check('a sweep crash-batch pipeline compiles', crashBatchSaved.problems.length === 0, crashBatchSaved.problems.join('; '))
        const crashBatchIndexed = await finish('box-cut-crash-batch')
        check(
            'the sweep crash-batch pipeline indexes both files first',
            crashBatchIndexed.status === 'succeeded' && crashBatchIndexed.counters?.box?.processed === 2,
            JSON.stringify({ status: crashBatchIndexed.status, error: crashBatchIndexed.error, box: crashBatchIndexed.counters?.box })
        )
        durable['box-cut-crash-batch'].pass = 'second'
        const leaveVectors = (
            await etlStore.all('SELECT chunk_id FROM records WHERE pipeline_id = ? AND source_id = ?', [
                'box-cut-crash-batch',
                'box-cut-crash-batch:file-leave'
            ])
        ).map((row) => row.chunk_id)
        boxInterrupt = 'crash-sweep-batch'
        const crashBatchHeld = await finish('box-cut-crash-batch')
        check(
            'a crash after the cleanup write commits keeps the removal ids and the vectors are gone',
            crashBatchHeld.status === 'running' &&
                crashBatchHeld.counters?.box?.removed === 0 &&
                (crashBatchHeld.counters?.boxPendingRemoved || []).includes('file-leave') &&
                !(await sourceIds('box-cut-crash-batch')).includes('box-cut-crash-batch:file-leave') &&
                vectorsPresent('box-cut-crash-batch', leaveVectors) === 0,
            JSON.stringify({
                status: crashBatchHeld.status,
                error: crashBatchHeld.error,
                pending: crashBatchHeld.counters?.boxPendingRemoved,
                box: crashBatchHeld.counters?.box
            })
        )
        boxInterrupt = ''
        const crashBatchResumed = await api.resumeInterruptedRuns()
        check(
            'restart resumes the sweep that crashed after a committed batch',
            crashBatchResumed.includes(crashBatchHeld.id),
            crashBatchResumed.join()
        )
        await api.waitForIdle()
        const crashBatchDone = JSON.parse(JSON.stringify(await api.runDetail(crashBatchHeld.id)))
        check(
            'a sweep that finishes after that crash reports the removed file',
            crashBatchDone.status === 'succeeded' &&
                crashBatchDone.counters?.box?.removed === 1 &&
                crashBatchDone.summary?.box?.removedIds?.includes('file-leave'),
            JSON.stringify({
                status: crashBatchDone.status,
                error: crashBatchDone.error,
                box: crashBatchDone.counters?.box,
                summary: crashBatchDone.summary?.box
            })
        )

        const ledgerSaved = await api.recordVersion({
            workspaceId: WS,
            id: 'box-cut-ledger',
            name: 'Box cut ledger',
            flowData: flow(['box-cut-ledger'], 'box-cut-ledger')
        })
        check('a sweep ledger pipeline compiles', ledgerSaved.problems.length === 0, ledgerSaved.problems.join('; '))
        const ledgerIndexed = await finish('box-cut-ledger')
        check(
            'the sweep ledger pipeline indexes both files first',
            ledgerIndexed.status === 'succeeded' && ledgerIndexed.counters?.box?.processed === 2,
            JSON.stringify({ status: ledgerIndexed.status, error: ledgerIndexed.error, box: ledgerIndexed.counters?.box })
        )
        durable['box-cut-ledger'].pass = 'second'
        const ledgerVectors = (
            await etlStore.all('SELECT chunk_id FROM records WHERE pipeline_id = ? AND source_id = ?', [
                'box-cut-ledger',
                'box-cut-ledger:file-leave'
            ])
        ).map((row) => row.chunk_id)
        boxInterrupt = 'crash-sweep-ledger'
        const ledgerHeld = await finish('box-cut-ledger')
        check(
            'a crash inside the cleanup write keeps the ledger rows after the vectors are gone',
            ledgerHeld.status === 'running' &&
                !(ledgerHeld.counters?.boxPendingRemoved || []).includes('file-leave') &&
                (await sourceIds('box-cut-ledger')).includes('box-cut-ledger:file-leave') &&
                ledgerVectors.length > 0 &&
                ledgerVectors.every((id) => (ledgerHeld.checkpoint?.pendingDeleteIds || []).includes(id)) &&
                vectorsPresent('box-cut-ledger', ledgerVectors) === 0,
            JSON.stringify({
                status: ledgerHeld.status,
                error: ledgerHeld.error,
                pending: ledgerHeld.counters?.boxPendingRemoved,
                checkpoint: ledgerHeld.checkpoint
            })
        )
        boxInterrupt = ''
        const ledgerResumed = await api.resumeInterruptedRuns()
        check(
            'restart resumes the sweep that crashed inside the cleanup write',
            ledgerResumed.includes(ledgerHeld.id),
            ledgerResumed.join()
        )
        await api.waitForIdle()
        const ledgerDone = JSON.parse(JSON.stringify(await api.runDetail(ledgerHeld.id)))
        check(
            'a sweep that finishes after that crash still reports the removed file',
            ledgerDone.status === 'succeeded' &&
                ledgerDone.counters?.box?.removed === 1 &&
                ledgerDone.summary?.box?.removedIds?.includes('file-leave') &&
                !(await sourceIds('box-cut-ledger')).includes('box-cut-ledger:file-leave'),
            JSON.stringify({
                status: ledgerDone.status,
                error: ledgerDone.error,
                box: ledgerDone.counters?.box,
                summary: ledgerDone.summary?.box
            })
        )

        const currentSaved = await api.recordVersion({
            workspaceId: WS,
            id: 'box-cut-current',
            name: 'Box cut current',
            flowData: flow(['box-cut-current'], 'box-cut-current')
        })
        check('a current-vector sweep pipeline compiles', currentSaved.problems.length === 0, currentSaved.problems.join('; '))
        const currentIndexed = await finish('box-cut-current')
        check(
            'the current-vector pipeline indexes both files first',
            currentIndexed.status === 'succeeded' && currentIndexed.counters?.box?.processed === 2,
            JSON.stringify({ status: currentIndexed.status, error: currentIndexed.error, box: currentIndexed.counters?.box })
        )
        durable['box-cut-current'].pass = 'second'
        boxInterrupt = 'crash-sweep'
        const currentHeld = await finish('box-cut-current')
        const stayVectors = (
            await etlStore.all('SELECT chunk_id FROM records WHERE pipeline_id = ? AND source_id = ?', [
                'box-cut-current',
                'box-cut-current:file-stay'
            ])
        ).map((row) => row.chunk_id)
        check(
            'the resumed sweep is waiting with no stale batch delete in flight',
            currentHeld.status === 'running' &&
                currentHeld.checkpoint?.phase === 'sweep' &&
                !currentHeld.checkpoint?.pendingDeleteIds &&
                stayVectors.length > 0 &&
                (await sourceIds('box-cut-current')).includes('box-cut-current:file-stay'),
            JSON.stringify({ status: currentHeld.status, error: currentHeld.error, checkpoint: currentHeld.checkpoint })
        )
        dropVectors('box-cut-current', stayVectors)
        boxInterrupt = ''
        const currentResumed = await api.resumeInterruptedRuns()
        check('restart resumes the sweep after a current vector is removed', currentResumed.includes(currentHeld.id), currentResumed.join())
        await api.waitForIdle()
        const currentDone = JSON.parse(JSON.stringify(await api.runDetail(currentHeld.id)))
        check(
            'a resumed sweep rejects a missing vector from this run',
            currentDone.status === 'failed' &&
                /store_count_mismatch/.test(currentDone.error || '') &&
                /box-cut-current:file-stay/.test(currentDone.error || '') &&
                (await sourceIds('box-cut-current')).includes('box-cut-current:file-leave'),
            JSON.stringify({ status: currentDone.status, error: currentDone.error, box: currentDone.counters?.box })
        )

        const maskSaved = await api.recordVersion({
            workspaceId: WS,
            id: 'box-cut-mask',
            name: 'Box cut mask',
            flowData: flow(['box-cut-mask'], 'box-cut-mask')
        })
        check('an orphan-mask pipeline compiles', maskSaved.problems.length === 0, maskSaved.problems.join('; '))
        const maskIndexed = await finish('box-cut-mask')
        check(
            'the orphan-mask pipeline indexes both files first',
            maskIndexed.status === 'succeeded' && maskIndexed.counters?.box?.processed === 2,
            JSON.stringify({ status: maskIndexed.status, error: maskIndexed.error, box: maskIndexed.counters?.box })
        )
        durable['box-cut-mask'].pass = 'second'
        const maskLeave = (
            await etlStore.all('SELECT chunk_id FROM records WHERE pipeline_id = ? AND source_id = ?', [
                'box-cut-mask',
                'box-cut-mask:file-leave'
            ])
        ).map((row) => row.chunk_id)
        const maskStay = (
            await etlStore.all('SELECT chunk_id FROM records WHERE pipeline_id = ? AND source_id = ?', [
                'box-cut-mask',
                'box-cut-mask:file-stay'
            ])
        ).map((row) => row.chunk_id)
        boxInterrupt = 'crash-sweep-ledger'
        const maskHeld = await finish('box-cut-mask')
        check(
            'the orphan-mask sweep saved the stale batch before the crash',
            maskHeld.status === 'running' &&
                maskLeave.length > 0 &&
                maskStay.length > 0 &&
                maskLeave.every((id) => (maskHeld.checkpoint?.pendingDeleteIds || []).includes(id)) &&
                vectorsPresent('box-cut-mask', maskLeave) === 0 &&
                vectorsPresent('box-cut-mask', maskStay) === maskStay.length,
            JSON.stringify({ status: maskHeld.status, error: maskHeld.error, checkpoint: maskHeld.checkpoint })
        )
        plantOrphans('box-cut-mask', maskStay.length + maskLeave.length)
        dropVectors('box-cut-mask', maskStay)
        boxInterrupt = ''
        const maskResumed = await api.resumeInterruptedRuns()
        check('restart resumes the sweep after an orphan fills the count', maskResumed.includes(maskHeld.id), maskResumed.join())
        await api.waitForIdle()
        const maskDone = JSON.parse(JSON.stringify(await api.runDetail(maskHeld.id)))
        check(
            'an orphan vector cannot hide a missing vector from this run',
            maskDone.status === 'failed' &&
                /store_count_mismatch/.test(maskDone.error || '') &&
                /box-cut-mask:file-stay/.test(maskDone.error || '') &&
                (await sourceIds('box-cut-mask')).includes('box-cut-mask:file-leave'),
            JSON.stringify({ status: maskDone.status, error: maskDone.error })
        )

        const orderSaved = await api.recordVersion({
            workspaceId: WS,
            id: 'box-order',
            name: 'Box order',
            flowData: flow(['box-order'], 'box-order')
        })
        check('an out-of-order Box pipeline compiles', orderSaved.problems.length === 0, orderSaved.problems.join('; '))
        const orderIndexed = await finish('box-order')
        check(
            'the out-of-order pipeline indexes both files first',
            orderIndexed.status === 'succeeded' && orderIndexed.counters?.box?.processed === 2,
            JSON.stringify({ status: orderIndexed.status, error: orderIndexed.error, box: orderIndexed.counters?.box })
        )
        orderStop = false
        boxInterrupt = 'pause-order'
        const orderPaused = await finish('box-order')
        check(
            'a pause commits the lexically first Box file',
            orderPaused.status === 'paused' && orderPaused.checkpoint?.unitKey === 'file-a' && orderPaused.checkpoint?.done === true,
            JSON.stringify({ status: orderPaused.status, error: orderPaused.error, checkpoint: orderPaused.checkpoint })
        )
        boxInterrupt = ''
        await api.resumeRun(orderPaused.id)
        await api.waitForIdle()
        const orderDone = JSON.parse(JSON.stringify(await api.runDetail(orderPaused.id)))
        const orderSources = await sourceIds('box-order')
        check(
            'resume keeps a later Box file whose id sorts first',
            orderDone.status === 'succeeded' &&
                orderDone.counters?.box?.unchanged === 2 &&
                orderSources.includes('box-order:file-a') &&
                orderSources.includes('box-order:file-z'),
            JSON.stringify({ status: orderDone.status, error: orderDone.error, box: orderDone.counters?.box, orderSources })
        )
        orderStop = false
        boxInterrupt = 'crash-order'
        const orderCrashed = await finish('box-order')
        check(
            'a restart commits the lexically first Box file',
            orderCrashed.status === 'running' && orderCrashed.checkpoint?.unitKey === 'file-a' && orderCrashed.checkpoint?.done === true,
            JSON.stringify({ status: orderCrashed.status, error: orderCrashed.error, checkpoint: orderCrashed.checkpoint })
        )
        boxInterrupt = ''
        const orderRestarted = await api.resumeInterruptedRuns()
        check('restart resumes the out-of-order Box scan', orderRestarted.includes(orderCrashed.id), orderRestarted.join())
        await api.waitForIdle()
        const orderRestartDone = JSON.parse(JSON.stringify(await api.runDetail(orderCrashed.id)))
        const orderRestartSources = await sourceIds('box-order')
        check(
            'restart keeps a later Box file whose id sorts first',
            orderRestartDone.status === 'succeeded' &&
                orderRestartSources.includes('box-order:file-a') &&
                orderRestartSources.includes('box-order:file-z'),
            JSON.stringify({
                status: orderRestartDone.status,
                error: orderRestartDone.error,
                box: orderRestartDone.counters?.box,
                orderRestartSources
            })
        )

        const configSaved = await api.recordVersion({
            workspaceId: WS,
            id: 'box-config',
            name: 'Box config',
            flowData: flow(['box-config'], 'box-config')
        })
        check('a config pipeline compiles', configSaved.problems.length === 0, configSaved.problems.join('; '))
        const configFirst = await finish('box-config')
        check(
            'the config pipeline indexes the file',
            counted(configFirst, 1, 0),
            JSON.stringify({ status: configFirst.status, error: configFirst.error, box: configFirst.counters?.box })
        )
        const configSame = await finish('box-config')
        check(
            'the same Box config leaves the file unchanged',
            counted(configSame, 0, 1),
            JSON.stringify({ status: configSame.status, error: configSame.error, box: configSame.counters?.box })
        )
        const configEdited = await api.recordVersion({
            workspaceId: WS,
            id: 'box-config',
            name: 'Box config',
            flowData: flow(['box-config'], 'box-config', { metadata: 'citation' })
        })
        check('a metadata change compiles', configEdited.problems.length === 0, configEdited.problems.join('; '))
        const configAgain = await finish('box-config')
        check(
            'a pipeline config change processes the unchanged Box file again',
            counted(configAgain, 1, 0),
            JSON.stringify({ status: configAgain.status, error: configAgain.error, box: configAgain.counters?.box })
        )

        const convSaved = await api.recordVersion({
            workspaceId: WS,
            id: 'box-conv',
            name: 'Box convergence',
            flowData: flow(['box-conv'], 'box-conv')
        })
        check('a convergence pipeline compiles', convSaved.problems.length === 0, convSaved.problems.join('; '))
        const convBase = await finish('box-conv')
        check(
            'the convergence pipeline indexes both files first',
            convBase.status === 'succeeded' && convBase.counters?.box?.processed === 2,
            JSON.stringify({ status: convBase.status, error: convBase.error, box: convBase.counters?.box })
        )
        convPass = 'held'
        const convHeld = await finish('box-conv')
        const heldChunks = await etlStore.all('SELECT chunk_id FROM records WHERE pipeline_id = ? AND source_id = ?', [
            'box-conv',
            'box-conv:file-a'
        ])
        const heldSource = await etlStore.get('SELECT fingerprint FROM sources WHERE pipeline_id = ? AND source_id = ?', [
            'box-conv',
            'box-conv:file-a'
        ])
        check(
            'a held scan keeps the changed sibling and clears its fingerprint',
            convHeld.status === 'partial' &&
                convHeld.counters?.boxHold?.includes('box-conv') &&
                heldChunks.length === 2 &&
                heldSource?.fingerprint == null &&
                (await sourceIds('box-conv')).includes('box-conv:file-b'),
            JSON.stringify({
                status: convHeld.status,
                error: convHeld.error,
                chunks: heldChunks.length,
                fingerprint: heldSource?.fingerprint,
                boxHold: convHeld.counters?.boxHold
            })
        )
        convPass = 'recover'
        const convDone = await finish('box-conv')
        const doneChunks = await etlStore.all('SELECT chunk_id FROM records WHERE pipeline_id = ? AND source_id = ?', [
            'box-conv',
            'box-conv:file-a'
        ])
        check(
            'the next finished scan drops the changed sibling older chunks',
            convDone.status === 'succeeded' &&
                doneChunks.length === 1 &&
                (await sourceIds('box-conv')).includes('box-conv:file-a') &&
                (await sourceIds('box-conv')).includes('box-conv:file-b'),
            JSON.stringify({ status: convDone.status, error: convDone.error, chunks: doneChunks.length, box: convDone.counters?.box })
        )

        const chunkCount = async (pipelineId, sourceId) =>
            (await etlStore.all('SELECT chunk_id FROM records WHERE pipeline_id = ? AND source_id = ?', [pipelineId, sourceId])).length
        const fingerprintOf = async (pipelineId, sourceId) =>
            (await etlStore.get('SELECT fingerprint FROM sources WHERE pipeline_id = ? AND source_id = ?', [pipelineId, sourceId]))
                ?.fingerprint

        const planSkipSaved = await api.recordVersion({
            workspaceId: WS,
            id: 'box-plan-skip',
            name: 'Box plan skip',
            flowData: flow(['box-plan-skip'], 'box-plan-skip')
        })
        check('a plan-skip pipeline compiles', planSkipSaved.problems.length === 0, planSkipSaved.problems.join('; '))
        planSkipPass = 'first'
        const planSkipBase = await finish('box-plan-skip')
        const planSkipFingerprint = await fingerprintOf('box-plan-skip', 'box-plan-skip:file-kept')
        check(
            'the plan-skip pipeline indexes the file',
            planSkipBase.status === 'succeeded' &&
                planSkipBase.counters?.box?.processed === 1 &&
                planSkipFingerprint != null &&
                (await chunkCount('box-plan-skip', 'box-plan-skip:file-kept')) === 1,
            JSON.stringify({ status: planSkipBase.status, error: planSkipBase.error, box: planSkipBase.counters?.box })
        )
        planSkipPass = 'second'
        const planSkipKept = await finish('box-plan-skip')
        check(
            'a plan-time skip keeps the indexed chunks and the old fingerprint',
            planSkipKept.status === 'succeeded' &&
                planSkipKept.counters?.box?.removed === 0 &&
                planSkipKept.counters?.box?.skipped === 1 &&
                (await chunkCount('box-plan-skip', 'box-plan-skip:file-kept')) === 1 &&
                (await fingerprintOf('box-plan-skip', 'box-plan-skip:file-kept')) === planSkipFingerprint,
            JSON.stringify({
                status: planSkipKept.status,
                error: planSkipKept.error,
                box: planSkipKept.counters?.box,
                fingerprint: await fingerprintOf('box-plan-skip', 'box-plan-skip:file-kept')
            })
        )

        for (const id of ['box-gap-gone', 'box-gap-bad', 'box-gap-size']) {
            const saved = await api.recordVersion({
                workspaceId: WS,
                id,
                name: id,
                flowData: flow([id], id)
            })
            check(`${id} compiles`, saved.problems.length === 0, saved.problems.join('; '))
            const indexed = await finish(id)
            check(
                `${id} indexes the file`,
                indexed.status === 'succeeded' && indexed.counters?.box?.processed === 1,
                JSON.stringify({ status: indexed.status, error: indexed.error, box: indexed.counters?.box })
            )
        }
        gapMode = 'box-gap-gone'
        const gone = await finish('box-gap-gone')
        check(
            'a file that disappears between plan and load is not processed',
            gone.status === 'succeeded' && gone.counters?.box?.processed === 0 && gone.counters?.box?.removed === 1,
            JSON.stringify({ status: gone.status, error: gone.error, box: gone.counters?.box })
        )
        gapMode = 'box-gap-bad'
        const bad = await finish('box-gap-bad')
        check(
            'a file that is no longer a supported type between plan and load stays indexed',
            bad.status === 'succeeded' &&
                bad.counters?.box?.processed === 0 &&
                bad.counters?.box?.skipped === 1 &&
                bad.counters?.box?.removed === 0 &&
                (await chunkCount('box-gap-bad', 'box-gap-bad:file-gap')) === 1,
            JSON.stringify({ status: bad.status, error: bad.error, box: bad.counters?.box })
        )
        gapMode = 'box-gap-size'
        const oversized = await finish('box-gap-size')
        check(
            'a file that grows past the size limit between plan and load stays indexed',
            oversized.status === 'succeeded' &&
                oversized.counters?.box?.processed === 0 &&
                oversized.counters?.box?.skipped === 1 &&
                oversized.counters?.box?.removed === 0 &&
                (await chunkCount('box-gap-size', 'box-gap-size:file-gap')) === 1,
            JSON.stringify({ status: oversized.status, error: oversized.error, box: oversized.counters?.box })
        )

        const cancelSaved = await api.recordVersion({
            workspaceId: WS,
            id: 'box-cancel',
            name: 'Box cancel',
            flowData: flow(['box-cancel'], 'box-cancel')
        })
        check('a cancel pipeline compiles', cancelSaved.problems.length === 0, cancelSaved.problems.join('; '))
        const cancelBase = await finish('box-cancel')
        check(
            'the cancel pipeline indexes both files first',
            cancelBase.status === 'succeeded' && cancelBase.counters?.box?.processed === 2,
            JSON.stringify({ status: cancelBase.status, error: cancelBase.error, box: cancelBase.counters?.box })
        )
        cancelPass = 'drop'
        boxInterrupt = 'cancel-hold'
        const cancelled = await finish('box-cancel')
        check(
            'cancelling a held scan clears the changed sibling fingerprint',
            cancelled.status === 'cancelled' &&
                (await chunkCount('box-cancel', 'box-cancel:file-a')) === 2 &&
                (await fingerprintOf('box-cancel', 'box-cancel:file-a')) == null,
            JSON.stringify({
                status: cancelled.status,
                error: cancelled.error,
                chunks: await chunkCount('box-cancel', 'box-cancel:file-a'),
                fingerprint: await fingerprintOf('box-cancel', 'box-cancel:file-a')
            })
        )
        boxInterrupt = ''
        cancelPass = 'recover'
        const cancelDone = await finish('box-cancel')
        check(
            'the run after a cancel drops the changed sibling older chunks',
            cancelDone.status === 'succeeded' && (await chunkCount('box-cancel', 'box-cancel:file-a')) === 1,
            JSON.stringify({
                status: cancelDone.status,
                error: cancelDone.error,
                chunks: await chunkCount('box-cancel', 'box-cancel:file-a')
            })
        )

        const pauseCancelSaved = await api.recordVersion({
            workspaceId: WS,
            id: 'box-pause-cancel',
            name: 'Box pause cancel',
            flowData: flow(['box-pause-cancel'], 'box-pause-cancel')
        })
        check('a paused cancel pipeline compiles', pauseCancelSaved.problems.length === 0, pauseCancelSaved.problems.join('; '))
        cancelPass = 'base'
        const pauseCancelBase = await finish('box-pause-cancel')
        check(
            'the paused cancel pipeline indexes both files first',
            pauseCancelBase.status === 'succeeded' && pauseCancelBase.counters?.box?.processed === 2,
            JSON.stringify({ status: pauseCancelBase.status, error: pauseCancelBase.error, box: pauseCancelBase.counters?.box })
        )
        cancelPass = 'drop'
        boxInterrupt = 'pause-failed'
        const paused = await finish('box-pause-cancel')
        check(
            'the held scan can pause before it is cancelled',
            paused.status === 'paused' && (await fingerprintOf('box-pause-cancel', 'box-pause-cancel:file-a')) != null,
            JSON.stringify({
                status: paused.status,
                error: paused.error,
                fingerprint: await fingerprintOf('box-pause-cancel', 'box-pause-cancel:file-a')
            })
        )
        boxInterrupt = ''
        const fingerprintBeforeCancel = await fingerprintOf('box-pause-cancel', 'box-pause-cancel:file-a')
        let rewindRejected = false
        try {
            await failNextFingerprintClear(() => api.cancelRun(paused.id))
        } catch (error) {
            rewindRejected = /fingerprint update failed/.test(error?.message || '')
        }
        const stillPaused = await api.runDetail(paused.id)
        check(
            'a failed fingerprint rewind leaves the paused run unchanged',
            rewindRejected &&
                stillPaused.status === 'paused' &&
                (await fingerprintOf('box-pause-cancel', 'box-pause-cancel:file-a')) === fingerprintBeforeCancel,
            JSON.stringify({
                rewindRejected,
                status: stillPaused.status,
                fingerprint: await fingerprintOf('box-pause-cancel', 'box-pause-cancel:file-a')
            })
        )
        const stopped = await api.cancelRun(paused.id)
        check(
            'a retry cancels the paused scan and clears the changed sibling fingerprint',
            stopped.status === 'cancelled' && (await fingerprintOf('box-pause-cancel', 'box-pause-cancel:file-a')) == null,
            JSON.stringify({ status: stopped.status, fingerprint: await fingerprintOf('box-pause-cancel', 'box-pause-cancel:file-a') })
        )
        cancelPass = 'recover'
        const pauseCancelDone = await finish('box-pause-cancel')
        check(
            'the run after cancelling a pause drops the changed sibling older chunks',
            pauseCancelDone.status === 'succeeded' && (await chunkCount('box-pause-cancel', 'box-pause-cancel:file-a')) === 1,
            JSON.stringify({
                status: pauseCancelDone.status,
                error: pauseCancelDone.error,
                chunks: await chunkCount('box-pause-cancel', 'box-pause-cancel:file-a')
            })
        )

        const recoverySaved = await api.recordVersion({
            workspaceId: WS,
            id: 'box-restart-cancel',
            name: 'Box restart cancel',
            flowData: flow(['box-restart-cancel'], 'box-restart-cancel')
        })
        check('a restart-cancel pipeline compiles', recoverySaved.problems.length === 0, recoverySaved.problems.join('; '))
        cancelPass = 'base'
        boxInterrupt = ''
        const recoveryBase = await finish('box-restart-cancel')
        check(
            'the restart-cancel pipeline indexes both files first',
            recoveryBase.status === 'succeeded' && recoveryBase.counters?.box?.processed === 2,
            JSON.stringify({ status: recoveryBase.status, error: recoveryBase.error, box: recoveryBase.counters?.box })
        )
        cancelPass = 'drop'
        boxInterrupt = 'pause-failed'
        const restartPaused = await finish('box-restart-cancel')
        check(
            'the restart-cancel scan pauses with the new fingerprint still stored',
            restartPaused.status === 'paused' && (await fingerprintOf('box-restart-cancel', 'box-restart-cancel:file-a')) != null,
            JSON.stringify({
                status: restartPaused.status,
                fingerprint: await fingerprintOf('box-restart-cancel', 'box-restart-cancel:file-a')
            })
        )
        await updateRun(restartPaused.id, { status: 'cancelling' })
        boxInterrupt = ''
        await api.resumeInterruptedRuns()
        const restartCancelled = await api.runDetail(restartPaused.id)
        check(
            'restart recovery cancels the scan and clears the changed sibling fingerprint',
            restartCancelled.status === 'cancelled' && (await fingerprintOf('box-restart-cancel', 'box-restart-cancel:file-a')) == null,
            JSON.stringify({
                status: restartCancelled.status,
                fingerprint: await fingerprintOf('box-restart-cancel', 'box-restart-cancel:file-a')
            })
        )
        cancelPass = 'recover'
        const recoveryDone = await finish('box-restart-cancel')
        check(
            'the run after restart recovery drops the changed sibling older chunks',
            recoveryDone.status === 'succeeded' && (await chunkCount('box-restart-cancel', 'box-restart-cancel:file-a')) === 1,
            JSON.stringify({
                status: recoveryDone.status,
                error: recoveryDone.error,
                chunks: await chunkCount('box-restart-cancel', 'box-restart-cancel:file-a')
            })
        )
    } finally {
        api.configureRunner({ contextFor: () => ({}) })
    }
}
