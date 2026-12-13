import { getPublishedModelCatalog } from '@cuttlely/components'
import { redactSecrets } from '@cuttlely/versioning'
import type { DataSource } from 'typeorm'
import { ChatFlow } from '../../database/entities/ChatFlow'
import { ChatMessage } from '../../database/entities/ChatMessage'
import { Execution } from '../../database/entities/Execution'
import { AppError } from '../../errors/appError'
import { ApiKey } from '../../database/entities/ApiKey'
import { ApiKeyUsage } from '../../database/entities/ApiKeyUsage'
import harnesses from '../harnesses'
import {
    estimateTokenLines,
    defaultsFromModelList,
    priceBook,
    queryTokenUsage,
    usageLinesFromRun,
    type CostEstimate,
    type UsageLine,
    type UsageRange
} from '../usage'
import { classifyQuestion, nativeChannel, questionDimensionSql, questionOptions } from './questionInsights'
import { inclusiveDayCount, isUtcDay, shiftUtcDay } from '../usage/lines'

const PAGE_SIZE = 25
async function dashboardPricing() {
    const { data, ...source } = await getPublishedModelCatalog()
    return { book: priceBook(defaultsFromModelList(data), new Map()), source }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface Scope {
    workspaceId: string
    userId: string
    range: UsageRange
    flowId?: string
    channel?: string
    theme?: string
    intent?: string
}

interface Flow {
    id: string
    name: string
    kind: string
    canvasId: string | null
    deployed: boolean | null
}

interface Question {
    id: string
    flowId: string
    source: string
    at: string
    preview: string
    status?: string
    latencyMs?: number | null
    inputTokens?: number | null
    outputTokens?: number | null
    theme: string
    intent: string
    models?: string[]
    cost?: CostEstimate
}

type Cursor = Pick<Question, 'at' | 'id'>

function decodeCursor(value: unknown): Cursor | null {
    if (value === undefined) return null
    if (typeof value === 'string' && value.length < 160) {
        const [at, id, extra] = value.split('|')
        const date = new Date(at)
        if (
            !extra &&
            Number.isFinite(date.getTime()) &&
            date.toISOString() === at &&
            (UUID.test(id) || /^run_[a-z0-9-]{8,80}$/i.test(id))
        ) {
            return { at, id }
        }
    }
    throw new AppError(400, 'Invalid question history cursor.')
}

function questionPreview(content: string) {
    const text = redactSecrets(content).text.replace(/\s+/g, ' ').trim()
    return text.length > 240 ? text.slice(0, 240) + '…' : text
}

function inRange(at: string, range: UsageRange) {
    const day = at.slice(0, 10)
    return day >= range.startDate && day <= range.endDate
}

function compareQuestions(a: Cursor, b: Cursor) {
    // Native run IDs sort after UUIDs when timestamps match.
    return b.at.localeCompare(a.at) || (a.id === b.id ? 0 : a.id < b.id ? 1 : -1)
}

async function inventory(data: DataSource, workspaceId: string) {
    const canvases = await data.getRepository(ChatFlow).find({
        select: { id: true, name: true, type: true, deployed: true },
        where: { workspaceId },
        order: { name: 'ASC' }
    })
    // listHarnesses enforces workspace ownership, handles old roster records, and tags orphaned canvases.
    const teams = await harnesses.listHarnesses(workspaceId)
    const active = teams.filter((team) => !team.orphaned && !team.incomplete)
    const byCanvas = new Map(active.filter((team) => team.chatflowId).map((team) => [String(team.chatflowId), String(team.name)]))
    const flows: Flow[] = canvases.map((canvas) => ({
        id: byCanvas.get(canvas.id) ?? canvas.id,
        name: canvas.name,
        kind: canvas.type ?? 'CHATFLOW',
        canvasId: canvas.id,
        deployed: byCanvas.has(canvas.id) ? true : canvas.deployed ?? null
    }))
    const canvasIds = new Set(canvases.map(({ id }) => id))
    for (const team of active) {
        if (!canvasIds.has(team.chatflowId)) {
            flows.push({ id: team.name, name: team.name, kind: 'HARNESS', canvasId: null, deployed: true })
        }
    }
    return {
        flows,
        teamNames: new Set(active.map((team) => String(team.name))),
        byCanvas
    }
}

export async function flowCatalog(data: DataSource, workspaceId: string) {
    const { flows } = await inventory(data, workspaceId)
    return { flows, questionOptions }
}

function selection(scope: Scope, flows: Flow[]) {
    const flow = scope.flowId ? flows.find(({ id }) => id === scope.flowId) : undefined
    return { flow, canvasId: scope.flowId ? flow?.canvasId ?? null : undefined }
}

function questionsQuery(data: DataSource, scope: Scope, canvasId?: string | null) {
    const query = data
        .getRepository(ChatMessage)
        .createQueryBuilder('question')
        .innerJoin(ChatFlow, 'flow', 'flow.id = question.chatflowid AND flow.workspaceId = :workspaceId', {
            workspaceId: scope.workspaceId
        })
        .where('question.role = :role', { role: 'userMessage' })
        .andWhere('question.createdDate >= :start AND question.createdDate < :end', {
            start: new Date(scope.range.startDate),
            end: new Date(shiftUtcDay(scope.range.endDate, 1))
        })
    if (canvasId === null) query.andWhere('1 = 0')
    if (canvasId) query.andWhere('question.chatflowid = :canvasId', { canvasId })
    if (scope.channel) query.andWhere('question.chatType = :channel', { channel: scope.channel })
    if (scope.theme) query.andWhere(`(${questionDimensionSql('theme')}) = :theme`, { theme: scope.theme })
    if (scope.intent) query.andWhere(`(${questionDimensionSql('intent')}) = :intent`, { intent: scope.intent })
    // Harness runs appear in their own bounded history. Count each source once.
    return query.andWhere("flow.type <> 'HARNESS'")
}

type PendingQuestion = Question & { metering?: UsageLine[] }

async function nativeQuestions(scope: Scope, teamNames: Set<string>, withMetering = false): Promise<PendingQuestion[]> {
    const rows: PendingQuestion[] = []
    for (const name of teamNames) {
        if (scope.flowId && scope.flowId !== name) continue
        const runs = await harnesses.listRuns(name, scope.workspaceId, { sessionUserId: scope.userId })
        for (const run of runs) {
            if (!run?.inputPreview || !inRange(run.startedAt, scope.range)) continue
            const source = nativeChannel(run.source)
            const theme = classifyQuestion('theme', run.inputPreview)
            const intent = classifyQuestion('intent', run.inputPreview)
            if (
                (scope.channel && source !== scope.channel) ||
                (scope.theme && theme !== scope.theme) ||
                (scope.intent && intent !== scope.intent)
            )
                continue
            rows.push({
                id: run.id,
                flowId: name,
                source,
                theme,
                intent,
                at: run.startedAt,
                preview: run.inputPreview,
                status: run.status,
                latencyMs: run.latencyMs,
                inputTokens: run.tokens?.prompt,
                outputTokens: run.tokens?.completion,
                ...(withMetering && { metering: usageLinesFromRun({ harnessPayload: { trace: run.trace } }) })
            })
        }
    }
    return rows
}

export async function questionPage(data: DataSource, scope: Scope, rawCursor: unknown) {
    const cursor = decodeCursor(rawCursor)
    const { flows, teamNames } = await inventory(data, scope.workspaceId)
    const { canvasId } = selection(scope, flows)
    const query = questionsQuery(data, scope, canvasId)
        .leftJoin('question.execution', 'execution', 'execution.workspaceId = :workspaceId')
        .select(['question.id', 'question.chatflowid', 'question.chatType', 'question.createdDate'])
        .addSelect('SUBSTR(question.content, 1, 4096)', 'question_content')
        .addSelect(['execution.id', 'execution.state', 'execution.createdDate', 'execution.stoppedDate'])
        .addSelect('CASE WHEN LENGTH(execution.executionData) <= 262144 THEN execution.executionData ELSE NULL END', 'metered_execution')
        .limit(PAGE_SIZE + 1)
    const type = data.options.type
    const mysql = type === 'mysql' || type === 'mariadb'
    // The API uses JavaScript dates (milliseconds). Use the same precision for the
    // SQL ordering and cursor so database timestamps with microseconds cannot skip rows.
    const mysqlTimestamp = (value: string) => `SUBSTR(DATE_FORMAT(${value}, '%Y-%m-%d %H:%i:%s.%f'), 1, 23)`
    const timestamp =
        type === 'postgres'
            ? "date_trunc('milliseconds', question.createdDate)"
            : mysql
            ? mysqlTimestamp('question.createdDate')
            : "strftime('%Y-%m-%d %H:%M:%f', question.createdDate)"
    query.orderBy(timestamp, 'DESC').addOrderBy('question.id', 'DESC')
    if (cursor) {
        const at = type === 'postgres' || mysql ? new Date(cursor.at) : cursor.at.slice(0, 23).replace('T', ' ')
        const boundary = mysql ? mysqlTimestamp(':at') : ':at'
        if (UUID.test(cursor.id)) {
            query.andWhere(`(${timestamp} < ${boundary} OR (${timestamp} = ${boundary} AND question.id < :id))`, {
                at,
                id: cursor.id
            })
        } else {
            query.andWhere(`${timestamp} <= ${boundary}`, { at })
        }
    }
    const [{ entities: messages, raw }, native] = await Promise.all([
        query.getRawAndEntities<{
            question_id: string
            question_content: string
            metered_execution: string | null
        }>(),
        nativeQuestions(scope, teamNames, true)
    ])
    const details = new Map(raw.map((row) => [row.question_id, row]))
    const rows = messages
        .map<PendingQuestion>((message) => {
            const detail = details.get(message.id)
            const content = detail?.question_content ?? ''
            return {
                id: message.id,
                flowId: message.chatflowid,
                source: message.chatType,
                at: message.createdDate.toISOString(),
                preview: questionPreview(content),
                theme: classifyQuestion('theme', content),
                intent: classifyQuestion('intent', content),
                ...(message.execution && {
                    metering: executionUsage(detail?.metered_execution),
                    status: message.execution.state,
                    latencyMs: message.execution.stoppedDate
                        ? Math.max(0, message.execution.stoppedDate.getTime() - message.execution.createdDate.getTime())
                        : null
                })
            }
        })
        .concat(cursor ? native.filter((item) => compareQuestions(item, cursor) > 0) : native)
        .sort(compareQuestions)
        .slice(0, PAGE_SIZE + 1)
    const page = rows.slice(0, PAGE_SIZE)
    const pricing = page.some(({ metering }) => metering?.length) ? await dashboardPricing() : undefined
    const items = page.map(({ metering, ...row }) => {
        if (!metering?.length) return row
        return {
            ...row,
            inputTokens: row.inputTokens ?? metering.reduce((sum, line) => sum + line.inputTokens, 0),
            outputTokens: row.outputTokens ?? metering.reduce((sum, line) => sum + line.outputTokens, 0),
            models: [...new Set(metering.map((line) => line.model))],
            cost: estimateTokenLines(metering, pricing?.book ?? null)
        }
    })
    const last = items.at(-1)
    return { items, pricing: pricing?.source, nextCursor: rows.length > PAGE_SIZE && last ? last.at + '|' + last.id : null }
}

function executionUsage(raw: string | null | undefined) {
    if (!raw) return []
    try {
        return usageLinesFromRun({ agentFlowExecutedData: JSON.parse(raw) })
    } catch {
        return []
    }
}

function nativeHour(at: string) {
    return at.slice(0, 13).replace(' ', 'T') + ':00:00.000Z'
}

export async function workspaceReport(data: DataSource, scope: Scope, model?: string) {
    const { flows, teamNames, byCanvas } = await inventory(data, scope.workspaceId)
    const { canvasId } = selection(scope, flows)
    const questions = questionsQuery(data, scope, canvasId)
    const type = data.options.type
    const mysql = type === 'mysql' || type === 'mariadb'
    // PG stores a timezone-free timestamp, which the JS driver reads in the server's local zone.
    // MySQL interprets stored times in its session timezone. SQLite writes UTC datetime strings.
    const hour =
        type === 'postgres'
            ? "date_trunc('hour', question.createdDate AT TIME ZONE :serverZone, 'UTC')"
            : mysql
            ? 'FLOOR(UNIX_TIMESTAMP(question.createdDate) / 3600)'
            : "strftime('%Y-%m-%dT%H:00:00.000Z', question.createdDate)"
    const questionHours = questions.clone().select(hour, 'hour').addSelect('COUNT(*)', 'count').groupBy(hour)
    if (type === 'postgres') questionHours.setParameter('serverZone', Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')
    const execution = data
        .getRepository(Execution)
        .createQueryBuilder('run')
        .where('run.workspaceId = :workspaceId', { workspaceId: scope.workspaceId })
        .andWhere('run.createdDate >= :start AND run.createdDate < :end', {
            start: new Date(scope.range.startDate),
            end: new Date(shiftUtcDay(scope.range.endDate, 1))
        })
        .select('run.state', 'state')
        .addSelect('COUNT(*)', 'count')
        .groupBy('run.state')
    if (canvasId === null) execution.andWhere('1 = 0')
    if (canvasId) execution.andWhere('run.agentflowId = :canvasId', { canvasId })

    const pricing = await dashboardPricing()
    const query = { workspaceId: scope.workspaceId, ...scope.range, flowId: scope.flowId, flowAliases: byCanvas, model }
    const previousRange = {
        startDate: shiftUtcDay(scope.range.startDate, -inclusiveDayCount(scope.range.startDate, scope.range.endDate)),
        endDate: shiftUtcDay(scope.range.startDate, -1)
    }
    const groupByQuestion = (dimension: 'theme' | 'intent') => {
        const expression = questionDimensionSql(dimension)
        return questions
            .clone()
            .select(expression, 'label')
            .addSelect('COUNT(*)', 'count')
            .groupBy(expression)
            .getRawMany<{ label: string; count: string }>()
    }
    const [usage, previous, hours, sources, byFlow, conversations, executions, native, themes, intents] = await Promise.all([
        queryTokenUsage(data, query, pricing.book),
        isUtcDay(previousRange.startDate) ? queryTokenUsage(data, { ...query, ...previousRange }, pricing.book) : undefined,
        questionHours.getRawMany<{ hour: string | Date | number; count: string }>(),
        questions
            .clone()
            .select('question.chatType', 'source')
            .addSelect('COUNT(*)', 'count')
            .groupBy('question.chatType')
            .getRawMany<{ source: string; count: string }>(),
        questions
            .clone()
            .select('question.chatflowid', 'flowId')
            .addSelect('COUNT(*)', 'count')
            .groupBy('question.chatflowid')
            .getRawMany<{ flowId: string; count: string }>(),
        questions
            .clone()
            .select('question.chatflowid', 'flowId')
            .addSelect('COUNT(DISTINCT question.chatId)', 'count')
            .groupBy('question.chatflowid')
            .getRawMany<{ flowId: string; count: string }>(),
        execution.getRawMany<{ state: string; count: string }>(),
        nativeQuestions(scope, teamNames),
        groupByQuestion('theme'),
        groupByQuestion('intent')
    ])

    const questionTrend = new Map(
        hours.map(({ hour, count }) => {
            const at = hour instanceof Date ? hour.toISOString() : mysql ? new Date(Number(hour) * 3600000).toISOString() : String(hour)
            return [at, Number(count)]
        })
    )
    const flowCounts = new Map(byFlow.map(({ flowId, count }) => [flowId, Number(count)]))
    const sourceCounts = new Map(sources.map(({ source, count }) => [source, Number(count)]))
    const themeCounts = new Map(themes.map(({ label, count }) => [label, Number(count)]))
    const intentCounts = new Map(intents.map(({ label, count }) => [label, Number(count)]))
    const nativeUsage = new Map<string, { inputTokens: number; outputTokens: number; meteredRuns: number }>()
    for (const item of native) {
        const at = nativeHour(item.at)
        questionTrend.set(at, (questionTrend.get(at) ?? 0) + 1)
        flowCounts.set(item.flowId, (flowCounts.get(item.flowId) ?? 0) + 1)
        sourceCounts.set(item.source, (sourceCounts.get(item.source) ?? 0) + 1)
        themeCounts.set(item.theme, (themeCounts.get(item.theme) ?? 0) + 1)
        intentCounts.set(item.intent, (intentCounts.get(item.intent) ?? 0) + 1)
        if (item.inputTokens != null || item.outputTokens != null) {
            const bucket = nativeUsage.get(at) ?? { inputTokens: 0, outputTokens: 0, meteredRuns: 0 }
            bucket.inputTokens += item.inputTokens ?? 0
            bucket.outputTokens += item.outputTokens ?? 0
            bucket.meteredRuns++
            nativeUsage.set(at, bucket)
        }
    }

    return {
        flows,
        usage,
        pricing: pricing.source,
        previousUsage: previous ? { ...previousRange, totals: previous.totals } : undefined,
        questionTrend: [...questionTrend].map(([at, count]) => ({ at, count })),
        questionSources: [...sourceCounts].map(([label, count]) => ({ label, count })),
        questionThemes: [...themeCounts].map(([label, count]) => ({ label, count })),
        questionIntents: [...intentCounts].map(([label, count]) => ({ label, count })),
        flowQuestions: [...flowCounts].map(([flowId, count]) => ({ flowId: byCanvas.get(flowId) ?? flowId, count })),
        recordedQuestions: [...questionTrend.values()].reduce((total, count) => total + count, 0),
        flowConversations: conversations.reduce((total, row) => total + Number(row.count), 0),
        agentflowExecutions: executions.map(({ state, count }) => ({ label: state, count: Number(count) })),
        nativeHourlyTokens: [...nativeUsage].map(([at, value]) => ({ at, ...value })),
        nativeRetainedQuestions: native.length
    }
}

export async function accessKeyReport(data: DataSource, workspaceId: string, today: string) {
    const month = today.slice(0, 7)
    // The PostgreSQL migrations store key IDs as UUIDs and usage principal IDs as varchar.
    const keyId = data.options.type === 'postgres' ? 'CAST(key.id AS text)' : 'key.id'
    const rows = await data
        .getRepository(ApiKey)
        .createQueryBuilder('key')
        .leftJoin(ApiKeyUsage, 'usage', `usage.principalId = ${keyId} AND usage.period IN (:...periods)`, { periods: [today, month] })
        .select('key.id', 'id')
        .addSelect('key.keyName', 'name')
        .addSelect('key.disabledAt', 'disabledAt')
        .addSelect('key.expiresAt', 'expiresAt')
        .addSelect('usage.period', 'period')
        .addSelect('usage.operation', 'operation')
        .addSelect('usage.accepted', 'accepted')
        .addSelect('usage.lastUsedAt', 'lastUsedAt')
        .where('key.workspaceId = :workspaceId', { workspaceId })
        .getRawMany<{
            id: string
            name: string
            disabledAt: Date | null
            expiresAt: Date | null
            period: string | null
            operation: string | null
            accepted: number | null
            lastUsedAt: Date | null
        }>()
    const keys = new Map<
        string,
        {
            id: string
            name: string
            status: string
            today: number
            month: number
            lastUsedAt: string | null
            operations: Array<{ label: string; count: number }>
        }
    >()
    const now = Date.now()
    for (const row of rows) {
        const key = keys.get(row.id) ?? {
            id: row.id,
            name: row.name,
            status: row.disabledAt ? 'Disabled' : row.expiresAt && new Date(row.expiresAt).getTime() <= now ? 'Expired' : 'Active',
            today: 0,
            month: 0,
            lastUsedAt: null,
            operations: []
        }
        if (row.operation === '*') {
            if (row.period === today) key.today = Number(row.accepted)
            if (row.period === month) key.month = Number(row.accepted)
            if (row.lastUsedAt) {
                const at = new Date(row.lastUsedAt).toISOString()
                if (!key.lastUsedAt || at > key.lastUsedAt) key.lastUsedAt = at
            }
        } else if (row.operation && row.period === month) {
            key.operations.push({ label: row.operation, count: Number(row.accepted) })
        }
        keys.set(row.id, key)
    }
    return {
        today,
        month,
        keys: [...keys.values()].sort((a, b) => b.month - a.month || a.name.localeCompare(b.name))
    }
}
