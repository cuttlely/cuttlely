import { isDeepStrictEqual } from 'node:util'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'
import pg from 'pg'
import { queryAnalystUrl } from '../packages/harness/runtime/analyst-store.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FIXTURE = path.join(ROOT, 'samples/evaluation/renewal-risk')
const SCHEMA = 'cuttlely_eval_renewals'
const GUIDE = 'docs/how-to/enterprise-evaluation.md'
const CONNECTION_HELP = `Set DATABASE_URL or pass --database-url for a disposable PostgreSQL database. See ${GUIDE} for the docker run command.`
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
let queryLab

// Keep CommonJS TypeScript loading scoped to the server, as in dashflows-route.mjs.
export function loadQueryLab() {
    if (queryLab) return queryLab
    const requireFromServer = createRequire(path.join(ROOT, 'packages/server/package.json'))
    const names = ['contractValidation', 'advisory', 'expectedResults']
    const compiled = names.every((name) => fs.existsSync(path.join(ROOT, `packages/server/dist/services/query-lab/${name}.js`)))
    if (!compiled) {
        process.env.TS_NODE_PROJECT = path.join(ROOT, 'packages/server/tsconfig.json')
        process.env.TS_NODE_TRANSPILE_ONLY = 'true'
        process.env.TS_NODE_COMPILER_OPTIONS = JSON.stringify({
            module: 'commonjs',
            moduleResolution: 'node',
            esModuleInterop: true,
            experimentalDecorators: true,
            emitDecoratorMetadata: true,
            skipLibCheck: true
        })
        requireFromServer('ts-node/register/transpile-only')
    }
    queryLab = Object.assign(
        {},
        ...names.map((name) => requireFromServer(`./${compiled ? 'dist' : 'src'}/services/query-lab/${name}.${compiled ? 'js' : 'ts'}`))
    )
    return queryLab
}

class EvaluationError extends Error {}
function check(condition, message) {
    if (!condition) throw new EvaluationError(message)
}
function equal(actual, expected, message) {
    check(isDeepStrictEqual(actual, expected), message)
}
function safeError(error) {
    // Driver and loader messages may contain connection material. Never echo them.
    if (error instanceof EvaluationError) return error.message
    const code = /^[A-Z0-9_]{1,32}$/.test(String(error?.code || '')) ? ` (${error.code})` : ''
    return `Evaluation could not complete${code}. Check the stage fixtures, installed dependencies and database access; see ${GUIDE}.`
}
function parseArgs(args) {
    const options = { json: args.includes('--json'), keepSchema: false, help: false, databaseUrl: process.env.DATABASE_URL }
    for (let i = 0; i < args.length; i++) {
        const arg = args[i]
        if (arg === '--json') continue
        if (arg === '--keep-schema') options.keepSchema = true
        else if (arg === '--help') options.help = true
        else if (arg === '--database-url') {
            check(Boolean(args[i + 1]) && !args[i + 1].startsWith('--'), '--database-url requires a PostgreSQL URL.')
            options.databaseUrl = args[++i]
        } else throw new EvaluationError('Unknown argument. Use --help for the supported options.')
    }
    return options
}

export async function evaluateRenewals({ databaseUrl, keepSchema = false }) {
    const receipt = {
        cuttlelyVersion: readJson(path.join(ROOT, 'package.json')).version,
        nodeVersion: process.version,
        postgresVersion: null,
        timestampUtc: new Date().toISOString(),
        contractMode: 'validated_reference_fixture',
        stages: [],
        ok: false
    }
    check(Boolean(databaseUrl), CONNECTION_HELP)
    try {
        const url = new URL(databaseUrl)
        check(['postgres:', 'postgresql:'].includes(url.protocol), 'Use a PostgreSQL URL. ' + CONNECTION_HELP)
    } catch {
        throw new EvaluationError('Use a valid PostgreSQL URL. ' + CONNECTION_HELP)
    }
    const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 3000, statement_timeout: 15000 })
    let seeded = false
    try {
        try {
            await client.connect()
            receipt.postgresVersion = (await client.query('SHOW server_version')).rows[0].server_version
        } catch {
            throw new EvaluationError('PostgreSQL is unreachable or rejected the connection. ' + CONNECTION_HELP)
        }
        const graph = readJson(path.join(FIXTURE, 'harness.renewal-risk.graph.json'))
        const flowData = JSON.stringify(graph)
        const document = readJson(path.join(FIXTURE, 'contract.renewal-risk.json'))
        const setup = readJson(path.join(FIXTURE, 'dashflow.renewal-risk.setup.json'))
        const catalog = new Map()
        let contract
        let modules
        let draftEvidence
        let verifiedEvidence
        const comparisons = {}
        const comparePin = async (pinId, expectedComparison) => {
            const test = contract.expectations.find((item) => item.pinId === pinId)
            check(Boolean(test), `Missing expected-result case for ${pinId}.`)
            const { entry } = modules.resolveCase(flowData, test, contract.metrics)
            const { rows } = await client.query(entry.sql)
            const envelope = { rows, rowCount: rows.length, total: rows.length, truncated: false, possiblyTruncated: false }
            const comparison = modules.compareRows(test.rows, envelope)
            equal(comparison, expectedComparison, `Unexpected row comparison for ${pinId}.`)
            comparisons[pinId] = comparison
            return { rows, expectedRows: test.rows, comparison }
        }
        const stages = [
            [
                'Seed & Catalog Discovery',
                async () => {
                    const sql = fs.readFileSync(path.join(FIXTURE, 'renewal-postgres.sql'), 'utf8')
                    await client.query('BEGIN')
                    try {
                        await client.query(sql)
                        await client.query(sql)
                        await client.query('COMMIT')
                        seeded = true
                    } catch (error) {
                        await client.query('ROLLBACK')
                        throw error
                    }
                    const relations = await client.query(
                        'SELECT table_name FROM information_schema.tables WHERE table_schema = $1 ORDER BY table_name',
                        [SCHEMA]
                    )
                    equal(
                        relations.rows.map(({ table_name }) => table_name),
                        ['accounts', 'compensation_audit', 'renewals'],
                        'Catalog must discover all three fixture relations.'
                    )
                    const columns = await client.query(
                        'SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = $1 ORDER BY table_name, ordinal_position',
                        [SCHEMA]
                    )
                    for (const { table_name, column_name } of columns.rows) {
                        const names = catalog.get(table_name) || []
                        names.push(column_name)
                        catalog.set(table_name, names)
                    }
                    for (const table of ['accounts', 'renewals', 'compensation_audit'])
                        check(catalog.get(table)?.length > 0, 'Catalog must discover columns for every fixture table.')
                    const totals = (
                        await client.query(
                            `SELECT COUNT(*)::int AS deals, SUM(acv)::int AS total, COUNT(*) FILTER (WHERE renewal_window_days <= 30)::int AS in_window FROM ${SCHEMA}.renewals`
                        )
                    ).rows[0]
                    equal(
                        totals,
                        { deals: 6, total: 3200000, in_window: 6 },
                        'Seed totals or renewal window differ from the six-account fixture.'
                    )
                    equal(
                        (await client.query(`SELECT COUNT(*)::int AS count FROM ${SCHEMA}.accounts`)).rows,
                        [{ count: 6 }],
                        'Expected six synthetic accounts.'
                    )
                    equal(
                        (await client.query(`SELECT COUNT(*)::int AS count FROM ${SCHEMA}.compensation_audit`)).rows,
                        [{ count: 2 }],
                        'Expected two synthetic audit rows.'
                    )
                }
            ],
            [
                'Scoped Specialist Boundary (hard enforcement)',
                async () => {
                    const options = {
                        relations: [`${SCHEMA}.renewals`, `${SCHEMA}.accounts`],
                        readOnlySql: true,
                        statementTimeoutMs: 15000
                    }
                    const source = graph.nodes.find(({ id }) => id === 'pg-renewals')
                    const pin = source.data.inputs.pinnedQueries.find(({ id }) => id === 'pin-renewal-evidence-verified')
                    const result = await queryAnalystUrl(databaseUrl, pin.sql, options)
                    equal(
                        result.rows,
                        document.expectations.find(({ pinId }) => pinId === pin.id).rows,
                        'The in-scope join must return both renewals and their owners.'
                    )
                    let refusal
                    try {
                        await queryAnalystUrl(databaseUrl, `SELECT * FROM ${SCHEMA}.compensation_audit LIMIT 100`, options)
                    } catch (error) {
                        refusal = error
                    }
                    check(
                        refusal?.cuttlelyOutcome === 'expected' &&
                            /table selection does not include/.test(refusal.message) &&
                            /compensation_audit/.test(refusal.message),
                        'The real relation guard must explicitly refuse the out-of-scope compensation_audit table.'
                    )
                    receipt.scopeRefused = true
                }
            ],
            [
                'Reference Contract Validation (offline)',
                async () => {
                    modules = loadQueryLab()
                    const parsed = modules.parseContractDocument(document)
                    equal(parsed.issues, [], 'Reference contract parse issues must be empty.')
                    equal(await modules.validateSqlFragments(parsed.document), [], 'Reference contract SQL issues must be empty.')
                    const refs = modules.validateContractReferences(
                        parsed.document,
                        {
                            specialistIds: new Set(['pipeline']),
                            connectionAliases: new Set(['pg-renewals']),
                            ownerIds: new Set(['eval-revops-owner'])
                        },
                        {
                            columnsFor(alias, relation) {
                                return alias === 'pg-renewals' && relation.catalog === null && relation.schema === SCHEMA
                                    ? catalog.get(relation.name) || null
                                    : null
                            }
                        }
                    )
                    equal(refs.issues, [], 'Reference contract catalog issues must be empty.')
                    equal(refs.unresolved, [], 'Every reference contract catalog field must resolve.')
                    for (const item of [...parsed.document.metrics, ...parsed.document.joins]) {
                        check(
                            item.specialistIds.every((id) =>
                                graph.edges.some(({ source, target }) => source === item.connectionAlias && target === id)
                            ),
                            'Every contract metric and join specialist must be connected to its source.'
                        )
                    }
                    for (const test of parsed.document.expectations) modules.resolveCase(flowData, test, parsed.document.metrics)
                    contract = parsed.document
                }
            ],
            [
                'Wrong Draft Detection ($640,000)',
                async () => {
                    const advisory = modules.reviewSavedPins(flowData, contract)
                    equal(advisory.limited, false, 'Saved-pin advisory review must finish without its limit fallback.')
                    equal(advisory.findings.length, 4, 'Advisory review must inspect all four saved pins.')
                    check(
                        advisory.findings.every(
                            ({ connection, specialist, reason }) =>
                                connection === 'pg-renewals' && specialist === 'pipeline' && Boolean(reason)
                        ),
                        'Casts and evidence projections require advisory review; warnings must remain visible.'
                    )
                    receipt.advisory = advisory
                    const aggregate = await comparePin('pin-renewal-total-draft', {
                        outcome: 'different',
                        actualCount: 1,
                        expectedCount: 1,
                        missing: 1,
                        extra: 1
                    })
                    const evidence = await comparePin('pin-renewal-evidence-draft', {
                        outcome: 'different',
                        actualCount: 1,
                        expectedCount: 2,
                        missing: 1,
                        extra: 0
                    })
                    draftEvidence = evidence.rows
                    receipt.draftAggregateOutcome = aggregate.comparison.outcome
                    receipt.draftEvidenceOutcome = evidence.comparison.outcome
                    receipt.draftTotal = aggregate.rows[0].renewal_revenue_at_risk
                    receipt.expectedTotal = aggregate.expectedRows[0].renewal_revenue_at_risk
                    receipt.omittedTotal = receipt.expectedTotal - receipt.draftTotal
                    const missingRows = evidence.expectedRows.filter(({ account }) => !draftEvidence.some((row) => row.account === account))
                    receipt.missingAccounts = missingRows.map(({ account }) => account).sort()
                    equal(receipt.draftTotal, 640000, 'Draft total must be $640,000.')
                    equal(receipt.expectedTotal, 1600000, 'Expected total must be $1,600,000.')
                    equal(receipt.omittedTotal, 960000, 'Omitted total must be $960,000.')
                    equal(
                        receipt.omittedTotal,
                        missingRows.reduce((total, { acv }) => total + acv, 0),
                        'The financial gap must equal the missing evidence ACV.'
                    )
                    equal(receipt.missingAccounts, ['Larkspur'], 'Draft evidence must omit exactly Larkspur.')
                    equal(
                        receipt.draftTotal,
                        draftEvidence.reduce((total, { acv }) => total + acv, 0),
                        'Draft evidence must reconcile to its aggregate.'
                    )
                }
            ],
            [
                'Corrected Query Verification ($1,600,000)',
                async () => {
                    const aggregate = await comparePin('pin-renewal-total-verified', {
                        outcome: 'match',
                        actualCount: 1,
                        expectedCount: 1,
                        missing: 0,
                        extra: 0
                    })
                    const evidence = await comparePin('pin-renewal-evidence-verified', {
                        outcome: 'match',
                        actualCount: 2,
                        expectedCount: 2,
                        missing: 0,
                        extra: 0
                    })
                    verifiedEvidence = evidence.rows
                    receipt.verifiedAggregateOutcome = aggregate.comparison.outcome
                    receipt.verifiedEvidenceOutcome = evidence.comparison.outcome
                    receipt.verifiedTotal = aggregate.rows[0].renewal_revenue_at_risk
                    equal(receipt.verifiedTotal, 1600000, 'Verified total must be $1,600,000.')
                    equal(
                        receipt.verifiedTotal,
                        verifiedEvidence.reduce((total, { acv }) => total + acv, 0),
                        'Verified aggregate must reconcile to its evidence.'
                    )
                }
            ],
            [
                'Traceable Dashboard Evidence',
                async () => {
                    equal(setup.datasets.length, 2, 'Dashboard must define two datasets.')
                    const [kpi, evidence] = await Promise.all(setup.datasets.map(({ sql }) => client.query(sql)))
                    equal(kpi.rows, [{ renewal_revenue_at_risk: 1600000 }], 'Dashboard KPI must return $1,600,000.')
                    equal(evidence.rows, verifiedEvidence, 'Dashboard source rows must equal the verified pin evidence.')
                    equal(
                        evidence.rows.map(({ account, acv, owner }) => ({ account, acv, owner })),
                        [
                            { account: 'Orchard', acv: 640000, owner: 'Sam' },
                            { account: 'Larkspur', acv: 960000, owner: 'Alex' }
                        ],
                        'Dashboard must expose both expected accounts, amounts and owners.'
                    )
                    equal(
                        kpi.rows[0].renewal_revenue_at_risk,
                        evidence.rows.reduce((total, { acv }) => total + acv, 0),
                        'Dashboard source ACV must reconcile to the KPI.'
                    )
                }
            ]
        ]
        for (const [name, action] of stages) {
            const start = performance.now()
            const stage = { name, ok: false, durationMs: 0 }
            try {
                await action()
                stage.ok = true
            } catch (error) {
                stage.error = safeError(error)
            }
            stage.durationMs = Math.round((performance.now() - start) * 100) / 100
            receipt.stages.push(stage)
        }
        receipt.comparisons = comparisons
    } catch (error) {
        receipt.error = safeError(error)
    } finally {
        if (seeded && !keepSchema) {
            try {
                await client.query(`DROP SCHEMA ${SCHEMA} CASCADE`)
                receipt.schemaDropped = true
            } catch {
                receipt.error = `Fixture cleanup failed. Drop ${SCHEMA} in your disposable database; see ${GUIDE}.`
            }
        }
        await client.end().catch(() => {})
    }
    receipt.ok = !receipt.error && receipt.stages.length === 6 && receipt.stages.every(({ ok }) => ok)
    return receipt
}

async function main() {
    let options
    try {
        options = parseArgs(process.argv.slice(2))
        if (options.help) {
            process.stdout.write(
                `Usage: node scripts/eval-renewal-enterprise.mjs [--database-url <url>] [--json] [--keep-schema] [--help]\n\nRun six synthetic renewal checks against disposable PostgreSQL, without model keys.\nUses DATABASE_URL by default; drops ${SCHEMA} unless --keep-schema is supplied.\n${CONNECTION_HELP}\n`
            )
            return
        }
        const receipt = await evaluateRenewals(options)
        if (options.json) process.stdout.write(JSON.stringify(receipt, null, 2) + '\n')
        else {
            process.stdout.write(
                `Cuttlely ${receipt.cuttlelyVersion} renewal evaluation · ${receipt.contractMode}\nNode ${
                    receipt.nodeVersion
                } · PostgreSQL ${receipt.postgresVersion || 'unavailable'}\n${receipt.timestampUtc}\n`
            )
            for (const stage of receipt.stages)
                process.stdout.write(
                    `${stage.ok ? 'PASS' : 'FAIL'} ${stage.name} (${stage.durationMs} ms)${stage.error ? ': ' + stage.error : ''}\n`
                )
            for (const [pinId, comparison] of Object.entries(receipt.comparisons || {})) {
                process.stdout.write(
                    `${pinId}: ${comparison.outcome} (${comparison.actualCount}/${comparison.expectedCount} rows, missing ${comparison.missing}, extra ${comparison.extra})\n`
                )
            }
            if (receipt.draftTotal !== undefined)
                process.stdout.write(
                    `Draft $${receipt.draftTotal.toLocaleString('en-US')} · verified $${
                        receipt.verifiedTotal?.toLocaleString('en-US') || 'unavailable'
                    } · omitted $${receipt.omittedTotal.toLocaleString('en-US')} (${receipt.missingAccounts.join(', ')})\n`
                )
            process.stdout.write(`Scope refused: ${receipt.scopeRefused === true} · overall ${receipt.ok ? 'PASS' : 'FAIL'}\n`)
        }
        if (receipt.error) process.stderr.write(receipt.error + '\n')
        process.exitCode = receipt.ok ? 0 : 1
    } catch (error) {
        const message = safeError(error)
        if (options?.json || process.argv.includes('--json')) process.stdout.write(JSON.stringify({ ok: false, error: message }) + '\n')
        process.stderr.write(message + '\n')
        process.exitCode = 1
    }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
