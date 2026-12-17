// Runs only against an explicitly provisioned disposable loopback PostgreSQL sandbox.
// The fixture grants the new target to separate release and prediction principals.
// The creator is authorized for the gate attached to the stock AGENTFLOW template.
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { isDeepStrictEqual as equal } from 'node:util'

export async function lifecycle({ cli, server, creator, unbound, provision, inspect, node = process.execPath, report = console.log }) {
    if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{2,4}$/.test(server) || !creator || !unbound || creator === unbound)
        throw Error('Disposable fixture required')
    const directory = mkdtempSync(join(tmpdir(), 'cuttlely-cli-'))
    const secrets = [creator, unbound]
    const results = []
    let checks = 0
    function assert(label, value) {
        if (!value) throw Error('Failed ' + label)
        checks++
        report('PASS ' + label)
    }
    function run(label, key, args, expect = 0) {
        const env = { HOME: directory, PATH: dirname(node), NO_PROXY: '127.0.0.1' }
        if (key) env.CUTTLELY_API_KEY = key
        const argv = [cli, ...args, ...(key ? ['--server', server] : []), '--output', 'json']
        if (secrets.some((s) => argv.join(' ').includes(s))) throw Error('Unsafe argument')
        const result = spawnSync(node, argv, { env, cwd: directory, encoding: 'utf8', timeout: 30000, maxBuffer: 1000000 })
        const output = (result.stdout || '') + (result.stderr || '')
        if (
            secrets.some((s) => output.includes(s)) ||
            /Bearer |"flowData"|sessionToken|plainDataObj|directReplyMessage|DO_NOT_ECHO/.test(output)
        )
            throw Error('Unsafe output ' + label)
        let doc
        try {
            doc = JSON.parse(result.stdout)
        } catch {
            throw Error('Unavailable response ' + label)
        }
        assert(label + ' exit ' + result.status, result.status === expect && doc.ok === (expect === 0))
        return doc.data
    }
    const read = (file) => JSON.parse(readFileSync(join(directory, file), 'utf8'))
    const write = (file, data) => writeFileSync(join(directory, file), JSON.stringify(data), { mode: 0o600 })
    try {
        run('guide', null, ['agent-guide', '--out', 'AGENTS.md'])
        run('doctor', creator, ['doctor'])
        run('capabilities', null, ['capabilities'])
        run('init', null, ['flow', 'init', '--kind', 'AGENTFLOW', '--out', 'flow.json'])
        run('validate', null, ['flow', 'validate', 'flow.json'])
        const canvas = read('flow.json')
        const answer = canvas.nodes[1].data.inputs.directReplyMessage
        const wrong = structuredClone(canvas)
        wrong.nodes[1].data.inputs.directReplyMessage = answer + ' Extra words.'
        write('wrong.json', wrong)
        for (const operation of ['import', 'create']) {
            const name = 'Lifecycle ' + operation + ' ' + randomUUID().slice(0, 8)
            const requestId = randomUUID()
            const args = [
                'flow',
                operation,
                ...(operation === 'import' ? ['flow.json'] : []),
                '--kind',
                'AGENTFLOW',
                '--name',
                name,
                '--request-id',
                requestId
            ]
            run('unbound creator', unbound, args, 3)
            const initial = run(operation, creator, args)
            const id = initial.flowId
            assert(
                'private request receipt',
                initial.requestId === requestId &&
                    initial.kind === 'AGENTFLOW' &&
                    initial.liveChanged === false &&
                    Boolean(initial.draftHash) === (operation === 'import')
            )
            assert('idempotent result', equal(run('request recovery', creator, args), initial))
            run(
                'different payload with same request',
                creator,
                args.map((x) => (x === name ? name + ' x' : x)),
                5
            )
            run(
                'duplicate name',
                creator,
                args.map((x) => (x === requestId ? randomUUID() : x)),
                5
            )
            const { publisher, runner } = await provision(id)
            if (!publisher || !runner || secrets.includes(publisher) || secrets.includes(runner) || publisher === runner)
                throw Error('Expected separate principals')
            secrets.push(publisher, runner)
            const pre = (r) => ['--expect-live', r.liveRevision, '--expect-draft', r.draftHash ?? 'none']
            const test = (r) => ['test', '--flow', id, '--gate', ...pre(r)]
            const release = (r, checkId) => [
                ...(operation === 'import' ? ['deploy', '--flow', id] : ['flow', 'publish', id]),
                '--check-id',
                checkId,
                ...pre(r)
            ]
            const apply = (r, f = 'flow.json') => ['flow', 'apply', id, '--file', f, ...pre(r)]
            const plan = (f = 'flow.json') => ['flow', 'plan', id, '--file', f]
            const predict = ['run', id, '--input', 'Hello']
            run('unpublished prediction blocked', runner, predict, 4)
            run('remote validation', creator, ['flow', 'validate', 'flow.json', '--remote', '--flow', id])
            const first = run('initial plan', creator, plan())
            assert('exact draft model', first.liveRevision === initial.liveRevision && first.draftHash === initial.draftHash)
            const bad = run('apply incorrect candidate', creator, apply(first, 'wrong.json'))
            const rejected = run('failed check', creator, test(bad), 1)
            assert('full answer enforced', rejected.failed === 3 && rejected.passed === 0 && rejected.verdict === 'failed')
            run('failed check blocks publication', publisher, release(bad, rejected.checkId), 5)
            const good = run('apply correction', creator, apply(bad))
            const check = run('run approved dataset', creator, test(good))
            assert(
                'all required answers passed',
                check.total === 3 && check.passed === 3 && !check.failed && !check.errored && check.verdict === 'passed'
            )
            run('creator cannot publish', creator, release(good, check.checkId), 3)
            run('incorrect receipt', publisher, release(good, randomUUID()), 5)
            const published = run('publish checked draft', publisher, release(good, check.checkId))
            assert(
                'release receipt',
                published.liveChanged &&
                    published.liveRevision !== good.liveRevision &&
                    published.publishedHash === good.draftHash &&
                    published.checkId === check.checkId &&
                    /^[0-9a-f]{40}$/.test(published.version)
            )
            run('publication replay refused', publisher, release(good, check.checkId), 5)
            assert('served answer', run('smoke prediction', runner, predict).text === answer)
            const file = operation + '-live.json'
            run('pull published version', creator, ['flow', 'pull', id, '--out', file])
            const updated = read(file)
            assert('Studio and pull agree', equal(updated, canvas) && (await inspect(id, canvas, published, good)))
            updated.nodes[1].position.x += 36
            write(file, updated)
            const next = run('plan layout change', creator, plan(file))
            assert('Live revision confirmed', next.liveRevision === published.liveRevision && next.draftHash === null)
            const correction = run('apply update', creator, apply(next, file))
            run('stale write refused', creator, apply(next, file), 5)
            const recheck = run('test update', creator, test(correction))
            const second = run('publish update', publisher, release(correction, recheck.checkId))
            assert('two real versions', second.version !== published.version && (await inspect(id, updated, second, correction)))
            assert('updated answer', run('updated prediction', runner, predict).text === answer)
            results.push({ operation, id, version: second.version })
        }
        report('Passed ' + checks + ' checks')
        return results
    } finally {
        rmSync(directory, { recursive: true, force: true })
    }
}
