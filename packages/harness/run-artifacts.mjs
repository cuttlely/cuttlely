import { createHash, randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { HarnessError } from './errors.mjs'
import { matchesTurnType, TURN_ARTIFACT_BYTES, TURN_BINARY_FILE, TURN_FILE_LIMITS, TURN_IMAGE_LIMITS, TURN_FILE_TYPES } from './images.mjs'
import { database } from './lock.mjs'
import { managedFileOwnerTag, managedUploadActor } from './prediction-files.mjs'
import { acceptedUsageJob, HISTORY_SCHEMA } from './side-store-schema.mjs'

const requireServer = createRequire(new URL('../server/package.json', import.meta.url))
const types = new Map([
    ['png', 'image/png'],
    ['jpeg', 'image/jpeg'],
    [TURN_BINARY_FILE.type, TURN_BINARY_FILE.mime],
    ...Object.values(TURN_FILE_TYPES).map(({ type, mime }) => [type, mime])
])
const storageFailure = () => new HarnessError('artifact_storage', 'The completed files could not be saved for this run.')
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const segment = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value)
const stagedGrace = 24 * 60 * 60 * 1000
const table = () => {
    const db = database()
    if (db.dialect !== 'postgres') db.exec(HISTORY_SCHEMA)
    return db
}
const files = () => requireServer('@cuttlely/components')
const prefix = (row) => [row.org_id, 'harness-run-files', row.run_id, row.batch]
function downloadUrl(name, runId, index) {
    return '/api/v1/harnesses/' + encodeURIComponent(name) + '/runs/' + encodeURIComponent(runId) + '/artifacts/' + index
}

function validatedFiles(artifacts) {
    if (!Array.isArray(artifacts) || artifacts.length > TURN_IMAGE_LIMITS.count + TURN_FILE_LIMITS.count) throw storageFailure()
    const count = { images: 0, files: 0 }
    let total = 0
    return artifacts.map((item) => {
        const image = item?.type === 'png' || item?.type === 'jpeg'
        const limits = image ? TURN_IMAGE_LIMITS : TURN_FILE_LIMITS
        if (
            ++count[image ? 'images' : 'files'] > limits.count ||
            !item ||
            !types.has(item.type) ||
            types.get(item.type) !== item.mime ||
            typeof item.base64 !== 'string' ||
            item.base64.length > 4 * Math.ceil(limits.bytes / 3)
        )
            throw storageFailure()
        const bytes = Buffer.from(item.base64, 'base64')
        total += bytes.length
        if (
            bytes.length !== item.bytes ||
            bytes.length > limits.bytes ||
            total > TURN_ARTIFACT_BYTES ||
            (item.name !== undefined &&
                (typeof item.name !== 'string' || item.name.length > 255 || /[/\\\x00-\x1f\x7f]/.test(item.name))) ||
            bytes.toString('base64') !== item.base64 ||
            !matchesTurnType(item.type, bytes)
        )
            throw storageFailure()
        return { bytes, sha256: digest(bytes) }
    })
}

async function discard(row) {
    const store = files()
    // The random batch belongs to this attempt alone. A retry or later publication cannot share its prefix.
    await store.removeFilesFromStorage(...prefix(row))
    table().prepare('DELETE FROM run_artifact_batches WHERE run_id = ? AND batch = ?').run(row.run_id, row.batch)
}

export function runArtifactPublication(team) {
    return team ? JSON.stringify([team.chatflowId || null, team.createdAt || null]) : null
}

export async function persistRunArtifacts(args, result, checkPublication) {
    const flow = args.flowOptions
    if (!args.runId || !result.artifacts?.length || !managedUploadActor(flow?.nestedFlowCaller)) return
    const org = flow.orgId,
        workspace = flow.workspaceId
    const publication = checkPublication()
    if (!segment(org) || !workspace || !publication || !/^run_[A-Za-z0-9-]{8,80}$/.test(args.runId)) throw storageFailure()
    const owner = await managedFileOwnerTag(flow.nestedFlowCaller, workspace, args.chatId)
    if (!owner) throw storageFailure()
    const checked = validatedFiles(result.artifacts)
    const deliveryReceipt = randomUUID()
    const row = { run_id: args.runId, org_id: org, batch: randomUUID() }
    function active() {
        if (args.signal?.aborted) throw new HarnessError('aborted', 'The run was cancelled.')
        if (result.trustedOutputDeadlineAt && Date.now() >= result.trustedOutputDeadlineAt)
            throw new HarnessError('over_budget', 'The verified file delivery deadline expired.')
        if (checkPublication() !== publication) throw new HarnessError('harness_changed', 'The saved team changed before file delivery.')
    }
    active()
    const db = table()
    const reservation = db
        .prepare(
            `INSERT INTO run_artifact_batches (run_id,batch,receipt,org_id,workspace_id,publication,owner_tag,checksums,created_at,state)
        VALUES (?,?,?,?,?,?,?,?,?,'writing') ON CONFLICT (run_id) DO NOTHING`
        )
        .run(
            row.run_id,
            row.batch,
            deliveryReceipt,
            org,
            workspace,
            publication,
            owner,
            JSON.stringify(checked.map((c) => c.sha256)),
            Date.now()
        )
    if (!reservation.changes) throw storageFailure()
    try {
        for (const [index, file] of checked.entries()) {
            active()
            const put = await files().addSingleFileToStorage(result.artifacts[index].mime, file.bytes, String(index), ...prefix(row))
            if (!put?.path) throw storageFailure()
        }
        active()
        const ready = db
            .prepare("UPDATE run_artifact_batches SET state = 'ready' WHERE run_id = ? AND batch = ? AND state = 'writing'")
            .run(row.run_id, row.batch)
        if (!ready.changes) throw storageFailure()
        result.artifacts = result.artifacts.map((item, index) => ({
            ...item,
            runFileReceipt: deliveryReceipt,
            downloadUrl: downloadUrl(args.name, args.runId, index)
        }))
        result.trace = { ...result.trace, managedFileOwner: owner }
    } catch (error) {
        db.prepare("UPDATE run_artifact_batches SET state = 'discard' WHERE run_id = ? AND batch = ?").run(row.run_id, row.batch)
        try {
            await discard(row)
        } catch {
            /* The persisted cleanup entry survives provider outages. */
        }
        throw error?.harnessError ? error : storageFailure()
    }
}

// run_history closes and run_results publishes the worker receipt in the existing terminal
// transaction. The independent receipt lives in artifact metadata, which even a v1.7.15 API waiter
// preserves when it serializes a newer worker result. A staged or mismatched batch can never be served, even when old work is recovered.
function publishedBatch(db) {
    return db.dialect === 'postgres'
        ? "r.result_json::jsonb#>>'{artifacts,0,runFileReceipt}'"
        : "json_extract(r.result_json,'$.artifacts[0].runFileReceipt')"
}
export function ownedRunArtifactBatch({ runId, workspace, publication, owner }) {
    if (!owner) return null
    const db = table()
    return db
        .prepare(
            `SELECT a.* FROM run_artifact_batches a JOIN run_results r ON r.run_id=a.run_id
        JOIN run_history h ON h.id=r.run_id AND h.harness_name=r.harness_name
        WHERE a.run_id=? AND h.status IN ('succeeded','completed_with_errors') AND a.state='ready'
        AND a.receipt=${publishedBatch(db)} AND a.workspace_id=? AND a.publication=? AND a.owner_tag=?`
        )
        .get(runId, workspace, publication, owner)
}

// Only successful retained results supply an item. The route rechecks publication and caller after storage I/O.
export async function readRunArtifact({ name, runId, index, workspace, publication, owner, item }) {
    if (!/^([0-7])$/.test(index) || !item || item.downloadUrl !== downloadUrl(name, runId, index) || !owner) return null
    const row = ownedRunArtifactBatch({ runId, workspace, publication, owner })
    if (!row) return null
    const expected = JSON.parse(row.checksums)[Number(index)]
    if (!expected || !types.has(item.type) || types.get(item.type) !== item.mime) return null
    let bytes
    try {
        bytes = await files().getFileFromStorage(index, ...prefix(row))
    } catch {
        throw storageFailure()
    }
    if (bytes.length !== item.bytes || digest(bytes) !== expected) throw storageFailure()
    return { bytes, mime: item.mime, name: item.name || 'file.' + item.type }
}

// A crash between upload and history commit leaves the durable cleanup entry. A long grace only applies to
// an abandoned writer. Keep a live/recoverable run while the queue may still accept its result.
export async function collectRunArtifacts(now = Date.now()) {
    const db = table()
    const stillRecoverable =
        db.dialect === 'postgres'
            ? `(NOT h.usage_recorded AND EXISTS (SELECT 1 FROM jobs j WHERE ${acceptedUsageJob} AND j.result::jsonb#>>'{artifacts,0,runFileReceipt}'=a.receipt))`
            : '0=1'
    const cutoff = now - stagedGrace
    const rows = db
        .prepare(
            `SELECT a.* FROM run_artifact_batches a
        LEFT JOIN run_history h ON h.id=a.run_id LEFT JOIN run_results r ON r.run_id=a.run_id
        WHERE a.retry_at<=? AND (
            a.state='discard' OR (
                (a.state='ready' OR a.created_at<?) AND (
                    h.id IS NULL OR h.status='cancelled' OR
                    (h.status='failed' AND (COALESCE(h.error_code,'')!='interrupted' OR (a.created_at<? AND NOT ${stillRecoverable})))
                )
            ) OR (
                a.created_at<? AND h.status IN ('succeeded','completed_with_errors')
                AND (a.state!='ready' OR COALESCE(${publishedBatch(db)},'')!=a.receipt)
                AND NOT ${stillRecoverable}
            )
        ) ORDER BY a.created_at LIMIT 32`
        )
        .all(now, cutoff, cutoff, cutoff)
    let failed = false
    for (const row of rows) {
        try {
            await discard(row)
        } catch {
            failed = true
            db.prepare('UPDATE run_artifact_batches SET retry_at=? WHERE run_id=? AND batch=?').run(now + 600000, row.run_id, row.batch)
        }
    }
    if (failed) throw storageFailure()
}
let timer
export function startRunArtifactCleanup() {
    if (timer) return
    const collect = () => collectRunArtifacts().catch(() => console.warn('[harness] Run file cleanup will retry.'))
    timer = setInterval(collect, 10 * 60 * 1000)
    timer.unref()
    void collect()
}
