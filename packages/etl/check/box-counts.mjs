// A Box loader's processed and unchanged counts are stored on the run, not on the document array.
import { api, check, WS } from './lib.mjs'

const flow = {
    nodes: [
        { id: 'src', data: { name: 'box', label: 'Box', category: 'Document Loaders', inputs: {} } },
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
                inputs: { collection: 'box-counts' }
            }
        }
    ],
    edges: [
        { source: 'src', target: 'tx' },
        { source: 'tx', target: 'vs' },
        { source: 'emb', target: 'vs' }
    ]
}

const box = {
    async init(nodeData) {
        if (nodeData.inputs?.boxMetadataOnly) {
            const plan = []
            plan.boxFiles = [
                { fileId: 'file-same', version: 'v1' },
                { fileId: 'file-new', version: 'v2' }
            ]
            plan.boxCounts = { processed: 1, unchanged: 2, skipped: 0, failed: 0, removed: 0 }
            return plan
        }
        const fileId = String(nodeData.inputs?.selectedFiles || 'file-new')
        return [{ pageContent: `text ${fileId}`, metadata: { source: fileId } }]
    }
}

{
    const hidden = []
    hidden.boxCounts = { processed: 1, unchanged: 2 }
    check('a count property on a document array does not survive JSON', JSON.parse(JSON.stringify(hidden)).boxCounts === undefined)

    api.configureRunner({ contextFor: () => ({ componentNodes: { box }, workspaceId: WS }) })
    try {
        const saved = await api.recordVersion({ workspaceId: WS, id: 'box-counts', name: 'Box counts', flowData: flow })
        check('box count pipeline compiles', saved.problems.length === 0, saved.problems.join('; '))
        const started = await api.startRun('box-counts', { settings: { batchSize: 8, concurrency: 1, maxRetries: 0, maxErrors: 5 } })
        await api.waitForIdle()
        const detail = await api.runDetail(started.id)
        const again = JSON.parse(JSON.stringify(detail))
        check(
            'processed and unchanged counts are on the serialized run result',
            detail.status === 'succeeded' &&
                again.counters.box.processed === 1 &&
                again.counters.box.unchanged === 2 &&
                again.summary.box.processed === 1 &&
                again.summary.box.unchanged === 2,
            JSON.stringify({ status: detail.status, error: detail.error, box: again.counters?.box, summary: again.summary?.box })
        )
    } finally {
        api.configureRunner({ contextFor: () => ({}) })
    }
}
