// Box processed and unchanged counts follow the fingerprint comparison, summed across every Box source.
import { createRequire } from 'node:module'
import { api, check, WS } from './lib.mjs'
import * as etlStore from '../store.mjs'

const require = createRequire(import.meta.url)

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
        edges: [
            ...ids.map((id) => ({ source: id, target: 'tx' })),
            { source: 'tx', target: 'vs' },
            { source: 'emb', target: 'vs' }
        ]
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

function boxItem(partial) {
    return {
        id: 'file-1',
        type: 'file',
        name: 'notes.txt',
        etag: '1',
        version: 'v1',
        size: 12,
        sha1: '',
        modifiedAt: '2026-01-01T00:00:00Z',
        parentId: 'folder-a',
        ancestorIds: ['0', 'folder-a'],
        ...partial
    }
}

const nestedRoot = boxItem({ id: 'root-1', name: 'root-one.txt' })
const nestedRootNext = boxItem({ id: 'root-2', name: 'root-two.txt' })
const nestedChild = boxItem({
    id: 'folder-child',
    type: 'folder',
    name: 'Nested',
    parentId: 'folder-a',
    ancestorIds: ['0', 'folder-a'],
    size: 0
})
const nestedFile = boxItem({
    id: 'nested-1',
    name: 'nested-one.txt',
    parentId: 'folder-child',
    ancestorIds: ['0', 'folder-a', 'folder-child']
})
const nestedOutside = boxItem({
    id: 'outside-1',
    name: 'outside.txt',
    parentId: 'folder-b',
    ancestorIds: ['0', 'folder-b']
})
const nestedFolder = boxItem({
    id: 'folder-a',
    type: 'folder',
    name: 'Allowed',
    parentId: '0',
    ancestorIds: ['0'],
    size: 0
})

const nestedCall = {
    workspaceId: WS,
    sleep: async () => undefined,
    connection: {
        workspaceId: WS,
        connectionKind: 'user',
        folderIds: ['folder-a'],
        allowWrites: false,
        maxBytes: 10 * 1024 * 1024
    },
    client: {
        async currentUser() {
            return { id: 'box-user-1' }
        },
        async getFolder(folderId) {
            if (folderId === 'folder-a') return nestedFolder
            if (folderId === 'folder-child') return nestedChild
            throw new Error('missing folder')
        },
        async listFolder(folderId, marker) {
            if (folderId === 'folder-a' && !marker) return { items: [nestedRoot, nestedChild], nextMarker: 'page-2' }
            if (folderId === 'folder-a' && marker === 'page-2') return { items: [nestedRootNext] }
            if (folderId === 'folder-child') return { items: [nestedFile, nestedOutside] }
            return { items: [] }
        },
        async getFile(fileId) {
            const found = [nestedRoot, nestedRootNext, nestedFile, nestedOutside].find((item) => item.id === fileId)
            if (!found) throw new Error('missing file')
            return found
        },
        async download(fileId) {
            return Buffer.from(`text ${fileId}`)
        },
        async search() {
            return { items: [] }
        },
        async findByName() {
            return null
        },
        async uploadNew() {
            throw new Error('upload should not run')
        },
        async uploadVersion() {
            throw new Error('version should not run')
        }
    }
}

async function nestedBoxInit(nodeData) {
    const { ingestBox, documentsForIndex } = require('../../components/dist/src/box/index.js')
    const pinned = typeof nodeData.inputs?.boxPinnedVersion === 'string' ? nodeData.inputs.boxPinnedVersion : ''
    const selected = nodeData.inputs?.selectedFiles
    const fileIds = typeof selected === 'string' && selected ? [selected] : undefined
    const options = {}
    if (nodeData.inputs?.boxMetadataOnly) options.metadataOnly = true
    if (pinned) options.pinnedVersion = pinned
    const result = await ingestBox(
        nestedCall,
        { fileIds, recursive: nodeData.inputs?.includeSubfolders === true, maxFiles: 100 },
        [],
        options
    )
    return documentsForIndex(result)
}

const box = {
    async init(nodeData) {
        if (nodeData.id === 'box-nested') return nestedBoxInit(nodeData)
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
        detail.status === 'succeeded' && detail.counters?.box?.processed === processed && detail.counters?.box?.unchanged === unchanged &&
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

        const nestedFlow = flow(['box-nested'], 'box-nested')
        nestedFlow.nodes[0].data.inputs = { includeSubfolders: true, folderIds: 'folder-a' }
        const nestedSaved = await api.recordVersion({
            workspaceId: WS,
            id: 'box-nested',
            name: 'Box nested',
            flowData: nestedFlow
        })
        check('a nested Box pipeline compiles', nestedSaved.problems.length === 0, nestedSaved.problems.join('; '))
        const nestedRun = await finish('box-nested')
        const nestedSources = (
            await etlStore.all('SELECT source_id FROM records WHERE pipeline_id = ?', ['box-nested'])
        ).map((row) => row.source_id)
        check(
            'an ETL pipeline reads files in nested Box folders across pages',
            counted(nestedRun, 3, 0) &&
                nestedSources.includes('box-nested:root-1') &&
                nestedSources.includes('box-nested:root-2') &&
                nestedSources.includes('box-nested:nested-1') &&
                !nestedSources.includes('box-nested:outside-1'),
            JSON.stringify({ status: nestedRun.status, error: nestedRun.error, box: nestedRun.counters?.box, nestedSources })
        )
    } finally {
        api.configureRunner({ contextFor: () => ({}) })
    }
}
