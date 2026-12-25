import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import pg from 'pg'
import { renewals, priority, sum } from '../website/src/data/renewal-run.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FIXTURE = path.join(ROOT, 'samples/evaluation/renewal-risk')
const runner = path.join(ROOT, 'scripts/eval-renewal-enterprise.mjs')
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(FIXTURE, name), 'utf8'))
const run = (args, env = process.env) => spawnSync(process.execPath, [runner, ...args], { env, encoding: 'utf8', timeout: 60000 })

test('renewal fixture reconciles every synthetic account and all four totals with the website', () => {
    const sql = fs.readFileSync(path.join(FIXTURE, 'renewal-postgres.sql'), 'utf8')
    const accounts = [...sql.matchAll(/\('(account-\d+)', '([^']+)', '([^']+)', '([^']+)'\)/g)]
    const deals = [...sql.matchAll(/\('(renewal-\d+)', '(account-\d+)', (\d+), '([^']+)', (\d+), '([^']+)'\)/g)]
    assert.equal(accounts.length, 6)
    assert.equal(deals.length, 6)
    const byId = new Map(accounts.map(([, id, account, region, owner]) => [id, { account, region, owner }]))
    const rows = deals.map(([, , accountId, acv, risk, days, action]) => {
        assert.ok(Number(days) >= 0 && Number(days) <= 30)
        return { ...byId.get(accountId), acv: Number(acv), risk, action }
    })
    assert.deepEqual(rows, renewals)
    assert.equal(sum(rows), 3200000)
    assert.equal(sum(rows.filter(({ risk }) => risk === 'Critical')), 640000)
    assert.equal(sum(rows.filter(({ risk }) => risk === 'High')), 960000)
    assert.equal(sum(rows.filter(({ risk }) => ['High', 'Critical'].includes(risk))), sum(priority))
    assert.equal(sum(priority), 1600000)
})

test('contract, graph and dashboard form a valid reference fixture without credentials or stamps', async () => {
    const { loadQueryLab } = await import('./eval-renewal-enterprise.mjs')
    const { parseContractDocument, validateSqlFragments, resolveCase, reviewSavedPins } = loadQueryLab()
    const contract = readJson('contract.renewal-risk.json')
    const parsed = parseContractDocument(contract)
    assert.deepEqual(parsed.issues, [])
    assert.deepEqual(await validateSqlFragments(parsed.document), [])
    assert.equal(contract.schemaVersion, 1)
    assert.equal(contract.ownerId, 'eval-revops-owner')
    const [metric] = contract.metrics
    assert.equal(metric.id, 'renewal_revenue_at_risk')
    assert.equal(metric.connectionAlias, 'pg-renewals')
    assert.equal(metric.dialect, 'postgres')
    assert.equal(metric.expression, 'SUM(acv)')
    assert.deepEqual(metric.filters, ["risk IN ('High', 'Critical')", 'renewal_window_days <= 30'])
    assert.deepEqual(metric.grain.entityKeys, ['account_id'])
    assert.equal(metric.unit, 'USD')
    for (const item of [...contract.metrics, ...contract.joins]) assert.deepEqual(item.specialistIds, ['pipeline'])
    const [join] = contract.joins
    assert.equal(join.cardinality, 'many-to-one')
    assert.deepEqual(join.joinTypes, ['inner'])
    assert.deepEqual(metric.allowedJoinIds, [join.id])
    assert.deepEqual(metric.relations, [{ catalog: null, schema: 'cuttlely_eval_renewals', name: 'renewals' }])
    assert.deepEqual(join.keys, [{ left: 'account_id', right: 'account_id' }])
    assert.deepEqual([join.left.name, join.right.name], ['renewals', 'accounts'])
    const graph = readJson('harness.renewal-risk.graph.json')
    const flowData = JSON.stringify(graph)
    assert.equal(graph.nodes.length, 2)
    assert.deepEqual(graph.nodes[0].data.inputs.analystRelations, ['cuttlely_eval_renewals.renewals', 'cuttlely_eval_renewals.accounts'])
    assert.ok(graph.edges.some(({ source, target }) => source === 'pg-renewals' && target === 'pipeline'))
    assert.equal(contract.expectations.length, 4)
    for (const item of contract.expectations) {
        const { entry } = resolveCase(flowData, item, contract.metrics)
        assert.equal(entry.id, item.pinId)
        assert.deepEqual(entry.params, [])
        assert.match(entry.sql, /LIMIT 100$/)
        assert.match(entry.sql, /renewal_window_days <= 30/)
        assert.match(entry.sql, item.pinId.endsWith('draft') ? /risk = 'Critical'/ : /risk IN \('High', 'Critical'\)/)
        if (item.pinId.includes('evidence'))
            assert.deepEqual(
                item.rows,
                priority.map(({ account, risk, acv, owner, action }) => ({ account, risk, acv, owner, next_action: action }))
            )
        else assert.deepEqual(item.rows, [{ renewal_revenue_at_risk: 1600000 }])
    }
    const advisory = reviewSavedPins(flowData, contract)
    assert.equal(advisory.limited, false)
    assert.equal(advisory.findings.length, 4)
    assert.ok(advisory.findings.every(({ reason }) => reason))
    assert.doesNotMatch(flowData, /credential|stamp|verifiedAt|testedAt/i)
    assert.doesNotMatch(JSON.stringify(contract), /approvedAt|approvedRevision|approverId/)
    const setup = readJson('dashflow.renewal-risk.setup.json')
    const layout = readJson('dashflow.renewal-risk.layout.json')
    assert.equal(layout.format, 'cuttlely.dashflow-layout.v1')
    assert.equal(setup.datasets.length, 2)
    assert.equal(setup.bindings.length, 2)
    assert.deepEqual(
        layout.cards.map(({ id }) => id),
        setup.bindings.map(({ id }) => id)
    )
    assert.deepEqual(
        layout.cards.map(({ kind }) => kind),
        ['metric', 'table']
    )
    for (const [index, dataset] of setup.datasets.entries()) {
        assert.ok(dataset.title)
        assert.deepEqual(dataset.params, [])
        assert.match(dataset.sql, /risk IN \('High', 'Critical'\)/)
        assert.match(dataset.sql, /LIMIT 100$/)
        assert.ok(setup.bindings[index].scope)
        assert.deepEqual(setup.bindings[index].params, {})
    }
    assert.match(setup.datasets[0].sql, /SUM\(acv\)::int AS renewal_revenue_at_risk/)
    assert.match(setup.datasets[1].sql, /JOIN cuttlely_eval_renewals.accounts/)
    assert.deepEqual(setup.bindings[1].columns, ['account', 'risk', 'acv', 'owner', 'next_action'])
})

test('help works without a database and missing connection guidance is actionable', () => {
    const env = { ...process.env }
    delete env.DATABASE_URL
    const help = run(['--help'], env)
    assert.equal(help.status, 0)
    for (const flag of ['--database-url', '--json', '--keep-schema', '--help']) assert.ok(help.stdout.includes(flag))
    const missing = run([], env)
    assert.notEqual(missing.status, 0)
    assert.match(missing.stderr, /DATABASE_URL|--database-url/)
    assert.match(missing.stderr, /enterprise-evaluation/)
})

test('unreachable PostgreSQL and invalid arguments never disclose connection credentials', () => {
    const secret = 'synthetic-password-for-redaction'
    const connection = new URL('postgres://127.0.0.1:1/postgres')
    connection.username = 'synthetic'
    connection.password = secret
    const url = connection.href
    for (const args of [
        ['--database-url', url, '--json'],
        ['--unknown', url, '--json']
    ]) {
        const result = run(args)
        assert.notEqual(result.status, 0)
        assert.ok(!`${result.stdout}${result.stderr}`.includes(secret))
        assert.ok(!`${result.stdout}${result.stderr}`.includes(url))
    }
})

function localDatabaseUrl() {
    const url = new URL('postgres://127.0.0.1/postgres')
    url.hostname = process.env.CUTTLELY_TEST_PG_HOST || '127.0.0.1'
    url.port = process.env.CUTTLELY_TEST_PG_PORT || '5432'
    url.username = process.env.CUTTLELY_TEST_PG_USER || 'postgres'
    url.password = process.env.PGPASSWORD || process.env.CUTTLELY_TEST_PG_PASSWORD || ''
    return url.href
}

test('PostgreSQL renewal evaluation checks six stages and cleans up its schema', async (t) => {
    const databaseUrl = process.env.DATABASE_URL || localDatabaseUrl()
    const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 1500 })
    try {
        await client.connect()
    } catch {
        await client.end().catch(() => {})
        if (process.env.CUTTLELY_TEST_PG_REQUIRED === '1' || process.env.DATABASE_URL) {
            assert.fail('PostgreSQL is required but unreachable. Check DATABASE_URL or CUTTLELY_TEST_PG_HOST/PORT/USER and PGPASSWORD.')
        }
        t.skip('Optional local PostgreSQL is not reachable.')
        return
    }
    try {
        const result = run(['--json'], { ...process.env, DATABASE_URL: databaseUrl })
        assert.equal(result.status, 0, result.stdout + result.stderr)
        const receipt = JSON.parse(result.stdout)
        assert.equal(receipt.ok, true)
        assert.equal(receipt.stages.length, 6)
        for (const stage of receipt.stages) {
            assert.equal(stage.ok, true, stage.name)
            assert.ok(Number.isFinite(stage.durationMs) && stage.durationMs >= 0)
        }
        assert.equal(receipt.draftAggregateOutcome, 'different')
        assert.equal(receipt.draftEvidenceOutcome, 'different')
        assert.equal(receipt.verifiedAggregateOutcome, 'match')
        assert.equal(receipt.verifiedEvidenceOutcome, 'match')
        assert.equal(receipt.draftTotal, 640000)
        assert.equal(receipt.verifiedTotal, 1600000)
        assert.equal(receipt.omittedTotal, 960000)
        assert.deepEqual(receipt.missingAccounts, ['Larkspur'])
        assert.equal(receipt.scopeRefused, true)
        assert.equal(receipt.contractMode, 'validated_reference_fixture')
        const exists = async () =>
            (await client.query("SELECT 1 FROM information_schema.schemata WHERE schema_name = 'cuttlely_eval_renewals'")).rowCount
        assert.equal(await exists(), 0)
        const kept = run(['--json', '--keep-schema'], { ...process.env, DATABASE_URL: databaseUrl })
        assert.equal(kept.status, 0, kept.stdout + kept.stderr)
        assert.equal(await exists(), 1)
        // A second seed on the kept schema must preserve exactly the six deals and two audit rows.
        const repeat = run(['--json'], { ...process.env, DATABASE_URL: databaseUrl })
        assert.equal(repeat.status, 0, repeat.stdout + repeat.stderr)
        assert.equal(await exists(), 0)
        const keepForFailure = run(['--json', '--keep-schema'], { ...process.env, DATABASE_URL: databaseUrl })
        assert.equal(keepForFailure.status, 0, keepForFailure.stdout + keepForFailure.stderr)
        await client.query(
            "INSERT INTO cuttlely_eval_renewals.accounts VALUES ('unexpected-account', 'Synthetic extra account', 'Test', 'Synthetic owner')"
        )
        const failed = run(['--json'], { ...process.env, DATABASE_URL: databaseUrl })
        assert.equal(failed.status, 1)
        const failureReceipt = JSON.parse(failed.stdout)
        assert.equal(failureReceipt.ok, false)
        assert.equal(failureReceipt.stages[0].ok, false)
        assert.match(failureReceipt.stages[0].error, /six synthetic accounts/)
        assert.equal(failureReceipt.schemaDropped, true)
        assert.equal(await exists(), 0)
    } finally {
        await client.query('DROP SCHEMA IF EXISTS cuttlely_eval_renewals CASCADE')
        await client.end()
    }
})
