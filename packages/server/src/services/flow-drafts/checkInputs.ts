import { createHash } from 'node:crypto'
import type { EntityManager, ObjectLiteral, SelectQueryBuilder } from 'typeorm'
import type { ChatFlow } from '../../database/entities/ChatFlow'
import { Dataset } from '../../database/entities/Dataset'
import { DatasetRow } from '../../database/entities/DatasetRow'
import { Evaluator } from '../../database/entities/Evaluator'
import type { FlowVersionState } from '../../database/entities/FlowVersionState'
import { AppError } from '../../errors/appError'
import { EvaluatorDTO } from '../../Interface.Evaluation'
import { compareCountMax } from '../flow-check/compare'
import { askedRowsFromDataset, assertApprovedTestSet } from '../flow-check/score'
import { postProcessHash, testSetHash } from './gate'

function refuse(): never {
    throw new AppError(409, 'The approved test set is unavailable, incomplete or changing. Check the publish gate and try again.')
}

function resourceId(value: unknown): value is string {
    return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value)
}

function date(value: Date) {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) refuse()
    return value.toISOString()
}

function configuration(raw: string) {
    const value = JSON.parse(raw)
    if (!value || typeof value !== 'object' || Array.isArray(value)) refuse()
    return value
}

// The caller has locked Live and state, and reserved SQLite's writer. Keep the same manager
// throughout. An explicit transaction also keeps PostgreSQL read locks until settlement.
export async function loadCheckInputs(manager: EntityManager, flow: ChatFlow, state: FlowVersionState, publication = false) {
    try {
        const driver = manager.connection.options.type
        const postgres = driver === 'postgres'
        if (!manager.queryRunner?.isTransactionActive || (!postgres && driver !== 'sqlite' && driver !== 'better-sqlite3')) refuse()
        if (publication && !postgres) refuse()
        const { workspaceId } = flow
        const datasetId = state.publishGateDatasetId
        if (
            !workspaceId ||
            !flow.id ||
            flow.type !== 'AGENTFLOW' ||
            state.workspaceId !== workspaceId ||
            state.chatflowId !== flow.id ||
            state.publishInstantly !== false ||
            state.publishGate !== true ||
            state.publishGateThreshold !== 100 ||
            !resourceId(datasetId)
        )
            refuse()
        const ids: unknown = JSON.parse(state.publishGateEvaluatorIds ?? '')
        if (!Array.isArray(ids) || ids.length !== 1 || !resourceId(ids[0])) refuse()
        const evaluatorId = ids[0] as string
        if (flow.chatbotConfig != null) {
            const post = configuration(flow.chatbotConfig).postProcessing
            if (post !== undefined && (!post || typeof post !== 'object' || Array.isArray(post) || post.enabled !== false)) refuse()
        }

        // dataset_row has no parent FK. FOR SHARE alone permits a new case to appear between
        // verification and publication. Never wait behind another workspace's pending writes.
        if (publication) await manager.query('LOCK TABLE dataset_row IN SHARE MODE NOWAIT')
        const read = async <T extends ObjectLiteral>(query: SelectQueryBuilder<T>) => {
            if (postgres) {
                query.setLock('pessimistic_read').setOnLocked('nowait')
                // An edit and reversal can share a timestamp. PostgreSQL retains each writer's transaction id.
                query.addSelect('CAST(entry.xmin AS text)', 'write_id')
            }
            const { entities, raw } = await query.getRawAndEntities()
            if (entities.length !== raw.length || (postgres && raw.some((row) => !row.write_id))) refuse()
            return { entities, versions: postgres ? raw.map((row) => row.write_id) : [] }
        }

        const datasets = await read(
            manager
                .getRepository(Dataset)
                .createQueryBuilder('entry')
                .select(['entry.id', 'entry.workspaceId', 'entry.createdDate', 'entry.updatedDate'])
                .where({ id: datasetId, workspaceId })
        )
        const dataset = datasets.entities[0]
        if (datasets.entities.length !== 1 || dataset.id !== datasetId || dataset.workspaceId !== workspaceId) refuse()
        const evaluators = await read(
            manager
                .getRepository(Evaluator)
                .createQueryBuilder('entry')
                .select(['entry.id', 'entry.workspaceId', 'entry.createdDate', 'entry.updatedDate', 'entry.type', 'entry.config'])
                .where({ id: evaluatorId, workspaceId })
        )
        const evaluator = evaluators.entities[0]
        if (evaluators.entities.length !== 1 || evaluator.id !== evaluatorId || evaluator.workspaceId !== workspaceId) refuse()
        const config = configuration(evaluator.config)
        // The two keys and their two values are the only string tokens. JSON.parse alone
        // would silently accept duplicate keys, including a second evaluator operator.
        const strings = evaluator.config.match(/"(?:[^"\\]|\\.)*"/g)
        if (Object.keys(config).sort().join(',') !== 'operator,value' || strings?.length !== 4) refuse()
        const cases = await read(
            manager
                .getRepository(DatasetRow)
                .createQueryBuilder('entry')
                .select([
                    'entry.id',
                    'entry.datasetId',
                    'entry.sequenceNo',
                    'entry.updatedDate',
                    'entry.input',
                    'entry.output',
                    'entry.needsExpectedAnswer'
                ])
                .where({ datasetId })
                .orderBy('entry.sequenceNo', 'ASC')
                .addOrderBy('entry.id', 'ASC')
                .take(compareCountMax() + 1)
        )
        const rows = cases.entities
        if (
            rows.some(
                (row) =>
                    row.datasetId !== datasetId || !resourceId(row.id) || !Number.isSafeInteger(row.sequenceNo) || row.needsExpectedAnswer
            )
        )
            refuse()

        // Compare exactly what the runner asks with the complete approved rows, before clipping or skipping.
        const contentHash = testSetHash(
            rows.map(({ id, input, output, sequenceNo }) => ({ id, input, expected: output, sequence: sequenceNo })),
            [evaluator]
        )
        const askedHash = testSetHash(askedRowsFromDataset(rows), [evaluator])
        assertApprovedTestSet(rows, [EvaluatorDTO.fromEntity(evaluator)], askedHash, contentHash)
        const dependencyHash = createHash('sha256')
            .update(
                JSON.stringify([
                    'anchor-inputs-v1',
                    workspaceId,
                    state.publishGateThreshold,
                    contentHash,
                    postProcessHash(flow.chatbotConfig),
                    [datasetId, date(dataset.createdDate), date(dataset.updatedDate), datasets.versions],
                    [
                        evaluatorId,
                        evaluator.type,
                        evaluator.config,
                        date(evaluator.createdDate),
                        date(evaluator.updatedDate),
                        evaluators.versions
                    ],
                    rows.map((row, index) => [row.id, row.sequenceNo, date(row.updatedDate), cases.versions[index]])
                ])
            )
            .digest('hex')
        return { datasetId, evaluatorId, contentHash, dependencyHash, total: rows.length }
    } catch {
        // JSON parse failures and database errors can include values, identities or raw queries.
        return refuse()
    }
}
