import { execFileSync } from 'child_process'
import { createHash } from 'crypto'
import fs from 'fs'
import { createRequire } from 'module'
import os from 'os'
import path from 'path'
import {
    getStatus,
    prepareVersionHistory,
    getVersion,
    listVersions,
    liveVersionSha,
    recordFlowVersion,
    resetForTests,
    selectVersionHistory,
    stageFlowPublication,
    stageProjectPublication,
    versionsDir
} from './index'
import { localVersionHead } from './postgresHistory'
import { useTestDeps } from './testDeps'

const canvas = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../cli/lib/templates/agentflow.json'), 'utf8'))
const flow = {
    id: '96aa63bc-0860-4874-8567-a0ca5dfefab5',
    name: 'Synthetic reply',
    type: 'AGENTFLOW',
    flowData: JSON.stringify(canvas)
}
const hash = (data: string) => createHash('sha256').update(data).digest('hex')

test('a local checkout alone cannot authorize a transactional publication', async () => {
    await expect(stageFlowPublication({} as any, flow, hash(flow.flowData))).rejects.toThrow(/PostgreSQL/)
})

// Opt in with PG_BINDIR. Only a fresh cluster on a private Unix socket is eligible.
// Use the server's real TypeORM transaction manager without an application database or migrations.
const bin = process.env.PG_BINDIR
const postgres = bin ? describe : describe.skip
postgres('transactional publication history', () => {
    jest.setTimeout(45000)
    let source: any
    let root: string
    const previous = { enabled: process.env.CUTTLELY_VERSIONS, dir: process.env.CUTTLELY_VERSIONS_DIR }
    const control = (...args: string[]) =>
        execFileSync(path.join(bin!, 'pg_ctl'), ['-D', path.join(root, 'pg'), '-w', ...args], { timeout: 20000 })
    const count = async () => (await source.query('SELECT COUNT(*)::int AS n FROM cuttlely_versions.bundles'))[0].n
    beforeAll(async () => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'pub-'))
        const cluster = path.join(root, 'pg')
        execFileSync(path.join(bin!, 'initdb'), ['-D', cluster, '-U', 'fixture', '--no-locale', '--encoding=UTF8', '--auth=trust'], {
            timeout: 20000
        })
        fs.appendFileSync(
            path.join(cluster, 'postgresql.conf'),
            `\nlisten_addresses = ''\nunix_socket_directories = '${root.replace(/'/g, "''")}'\n`
        )
        control('-l', path.join(root, 'pg.log'), 'start')
        const { DataSource } = createRequire(path.resolve(__dirname, '../../server/package.json'))('typeorm')
        source = await new DataSource({ type: 'postgres', host: root, port: 5432, username: 'fixture', database: 'postgres' }).initialize()
        await source.query('CREATE TABLE fixture_live(id int PRIMARY KEY, sha text, data text)')
        process.env.CUTTLELY_VERSIONS = 'on'
        process.env.CUTTLELY_VERSIONS_DIR = path.join(root, 'history')
        useTestDeps()
        await prepareVersionHistory(source, null)
        await selectVersionHistory(source)
    })

    afterAll(async () => {
        resetForTests()
        if (previous.enabled === undefined) delete process.env.CUTTLELY_VERSIONS
        else process.env.CUTTLELY_VERSIONS = previous.enabled
        if (previous.dir === undefined) delete process.env.CUTTLELY_VERSIONS_DIR
        else process.env.CUTTLELY_VERSIONS_DIR = previous.dir
        try {
            if (source?.isInitialized) await source.destroy()
        } finally {
            if (root && fs.existsSync(path.join(root, 'pg', 'postmaster.pid'))) control('-m', 'immediate', 'stop')
            if (root) fs.rmSync(root, { recursive: true, force: true })
        }
    })

    const stage = (tx: any, candidate = flow) => stageFlowPublication(tx, candidate, hash(candidate.flowData))

    test('a failing caller rolls back both the history bundle and the same transaction’s Live change', async () => {
        const before = await count()
        const head = await localVersionHead(versionsDir())
        let refresh: () => Promise<void>
        await expect(
            source.transaction(async (tx: any) => {
                const staged = await stage(tx)
                await tx.query('INSERT INTO fixture_live VALUES (1,$1,$2)', [staged.sha, flow.flowData])
                refresh = staged.refreshAfterCommit
                await expect(staged.refreshAfterCommit()).rejects.toThrow()
                const [probe] = await source.query(
                    "SELECT pg_try_advisory_xact_lock(hashtextextended('cuttlely-version-history',516)) AS available"
                )
                expect(probe.available).toBe(false)
                expect(await count()).toBe(before)
                expect(await localVersionHead(versionsDir())).toBe(head)
                throw new Error('synthetic release interrupted')
            })
        ).rejects.toThrow('synthetic release interrupted')
        await expect(refresh!()).rejects.toThrow(/not committed/)
        expect(await source.query('SELECT * FROM fixture_live')).toEqual([])
        expect(await count()).toBe(before)
        expect(await localVersionHead(versionsDir())).toBe(head)
        expect(getStatus().lastCommit).toBeNull()
    })

    test('rejects the wrong database, inactive managers, disabled history and stale transaction snapshots', async () => {
        await expect(stage(source.manager)).rejects.toThrow(/active transaction/)
        await expect(source.transaction('REPEATABLE READ', stage)).rejects.toThrow(/READ COMMITTED/)
        const other = await new source.constructor(source.options).initialize()
        try {
            await expect(other.transaction(stage)).rejects.toThrow(/selected PostgreSQL/)
        } finally {
            await other.destroy()
        }
        process.env.CUTTLELY_VERSIONS = 'off'
        try {
            await expect(source.transaction(stage)).rejects.toThrow(/enabled PostgreSQL/)
        } finally {
            process.env.CUTTLELY_VERSIONS = 'on'
        }
    })

    test('a selected store wrapper recognizes only managers from its backing connection', async () => {
        const wrapper = {
            transaction: source.transaction.bind(source),
            ownsConnection: (candidate: unknown) => candidate === source
        }
        const other = await new source.constructor(source.options).initialize()
        try {
            await selectVersionHistory(wrapper)
            await expect(other.transaction(stage)).rejects.toThrow(/selected PostgreSQL/)
            await expect(stage(source.manager)).rejects.toThrow(/active transaction/)
            await expect(
                source.transaction(async (tx: any) => {
                    const staged = await stage(tx)
                    expect(staged.sha).toMatch(/^[a-f0-9]{40}$/)
                    throw new Error('rollback fixture')
                })
            ).rejects.toThrow('rollback fixture')
        } finally {
            await other.destroy()
            await selectVersionHistory(source)
        }
    })

    test('refuses mismatched bytes, credentials, secrets and lossy UI state', async () => {
        const before = await count()
        const variant = (data: object) => ({
            ...flow,
            flowData: JSON.stringify({
                ...canvas,
                nodes: [{ ...canvas.nodes[0], data: { ...canvas.nodes[0].data, ...data } }, canvas.nodes[1]]
            })
        })
        await source.transaction(async (tx: any) => {
            await expect(stageFlowPublication(tx, flow, hash(flow.flowData + ' '))).rejects.toThrow(/draft hash/)
            await expect(stage(tx, variant({ credential: 'synthetic' }))).rejects.toThrow(/candidate/)
            await expect(stage(tx, variant({ selected: 'false' }))).rejects.toThrow(/Studio flags/)
            await expect(stage(tx, variant({ nodePack: 'fixture' }))).rejects.toThrow(/exact publication/)
            await expect(stage(tx, { ...flow, name: 'sk-' + 'a'.repeat(18) })).rejects.toThrow(/secret-shaped/)
            await expect(stage(tx, variant({ inputs: { password: 'synthetic' } }))).rejects.toThrow(/secret-shaped/)
            await expect(stage(tx, variant({ title: 'ctu_' + 'a'.repeat(24) }))).rejects.toThrow(/secret-shaped/)
        })
        expect(await count()).toBe(before)
    })

    test('a missing durable history cannot be re-created from the cached checkout during publication', async () => {
        await expect(
            source.transaction(async (tx: any) => {
                await tx.query('TRUNCATE cuttlely_versions.chunks, cuttlely_versions.bundles')
                await expect(stage(tx)).rejects.toThrow(/diverged|missing/)
                throw new Error('rollback fixture')
            })
        ).rejects.toThrow('rollback fixture')
    })

    test('a damaged persisted increment fails verification and rolls back even if caught by the caller', async () => {
        const before = await count()
        await source.transaction(async (tx: any) => {
            await tx.query(`CREATE FUNCTION break_chunk() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN NEW.content := ''::bytea; RETURN NEW; END $$`)
            await tx.query('CREATE TRIGGER broken BEFORE INSERT ON cuttlely_versions.chunks FOR EACH ROW EXECUTE FUNCTION break_chunk()')
            await expect(stage(tx)).rejects.toThrow(/checksum/)
            await tx.query('DROP TRIGGER broken ON cuttlely_versions.chunks')
            await tx.query('DROP FUNCTION break_chunk()')
        })
        expect(await count()).toBe(before)
    })

    test('the committed SHA and original bytes survive loss of the response and local checkout', async () => {
        const before = await count()
        const head = await localVersionHead(versionsDir())
        await source.transaction(async (tx: any) => {
            const { sha } = await stage(tx)
            await tx.query('INSERT INTO fixture_live VALUES (1,$1,$2)', [sha, flow.flowData])
        })
        const [live] = await source.query('SELECT * FROM fixture_live WHERE id=1')
        expect(live.sha).toMatch(/^[a-f0-9]{40}$/)
        expect(live.data).toBe(flow.flowData)
        expect(await localVersionHead(versionsDir())).toBe(head)
        resetForTests()
        process.env.CUTTLELY_VERSIONS_DIR = path.join(root, 'recovered')
        await selectVersionHistory(source)
        expect(await localVersionHead(versionsDir())).toBe(live.sha)
        expect((await listVersions(flow.id)).versions).toMatchObject([{ sha: live.sha, kind: 'publish' }])
        expect(JSON.parse((await getVersion(flow, live.sha))!.flowData)).toStrictEqual(canvas)
        await expect(source.transaction(stage)).rejects.toThrow(/new history revision/)
        expect(await count()).toBe(before + 1)
    })

    test('verified Studio flags survive refresh, full recovery and an ordinary subsequent save', async () => {
        const edited = JSON.parse(flow.flowData)
        Object.assign(edited.nodes[0], { selected: false, dragging: true })
        edited.nodes[0].data.selected = true
        Object.assign(edited.nodes[1], { selected: true, dragging: false })
        edited.nodes[1].data.selected = false
        edited.edges[0].selected = false
        const candidate = { ...flow, id: '78b73791-bb02-4280-8481-38e418f3e4fb', flowData: JSON.stringify(edited) }
        const staged = await source.transaction((tx: any) => stage(tx, candidate))
        await staged.refreshAfterCommit()
        expect(JSON.parse((await getVersion(candidate, staged.sha))!.flowData)).toStrictEqual(edited)
        resetForTests()
        process.env.CUTTLELY_VERSIONS_DIR = path.join(root, 'studio-recovery')
        await selectVersionHistory(source)
        expect(await liveVersionSha(candidate, (await listVersions(candidate.id)).versions)).toBe(staged.sha)
        expect(JSON.parse((await getVersion(candidate, staged.sha))!.flowData)).toStrictEqual(edited)
        await expect(source.transaction((tx: any) => stage(tx, candidate))).rejects.toThrow(/new history revision/)
        const next = { ...candidate, name: 'Ordinary save after publication' }
        const saved = await recordFlowVersion(next)
        expect(saved).toBeTruthy()
        expect(JSON.parse((await getVersion(next, saved!))!.flowData)).toStrictEqual(canvas)
        expect(JSON.parse((await getVersion(next, staged.sha))!.flowData)).toStrictEqual(edited)
    })

    test('competing identical first writes serialize with ordinary history and produce just one new commit', async () => {
        const candidate = { ...flow, id: '9150a4c2-d9b9-4fad-8a75-34c45a05927e' }
        const before = await count()
        const publish = () => source.transaction((tx: any) => stage(tx, candidate))
        const [first, second] = await Promise.allSettled([publish(), publish()])
        const winner = first.status === 'fulfilled' ? first : second
        const loser = first.status === 'rejected' ? first : second
        if (winner.status !== 'fulfilled' || loser.status !== 'rejected') throw new Error('Expected one winning transaction.')
        expect(loser.reason.message).toMatch(/new history revision/)
        expect(await count()).toBe(before + 1)
        await winner.value.refreshAfterCommit()
        expect(getStatus().lastCommit).toBe(winner.value.sha)
        expect(await localVersionHead(versionsDir())).toBe(winner.value.sha)
        const saved = await recordFlowVersion({ ...candidate, name: 'Edited via ordinary save' })
        expect(saved).toBeTruthy()
        expect((await listVersions(candidate.id)).versions).toMatchObject([
            { sha: saved, kind: 'save' },
            { sha: winner.value.sha, kind: 'publish' }
        ])
    })
    test('private projects preserve Studio order, node packs and workspace credential references through PostgreSQL history', async () => {
        const workspaceId = 'team'
        const id = '6fc4f278-b7f2-40d3-b12b-22e8c9395067'
        await source.query('CREATE TABLE credential(id uuid PRIMARY KEY, "workspaceId" text, name text, "credentialName" text)')
        await source.query(`INSERT INTO credential VALUES ($1,'team','Demo model','ollamaApi')`, [id])
        for (const type of ['CHATFLOW', 'HARNESS']) {
            const design = JSON.parse(
                fs.readFileSync(path.resolve(__dirname, '../../cli/lib/templates/' + type.toLowerCase() + '.json'), 'utf8')
            )
            design.nodes[0].data.credential = id
            design.nodes[0].data.inputs.FLOWISE_CREDENTIAL_ID = id
            design.nodes[1].data.nodePack = '@cuttlely/node-pack-legacy-chains'
            const saved = { ...flow, id: type.toLowerCase(), type, workspaceId, flowData: JSON.stringify(design) }
            const receipt = await source.transaction((tx: any) => stageProjectPublication(tx, saved, hash(saved.flowData)))
            await receipt.refreshAfterCommit()
            const restored = await getVersion(saved, receipt.sha, {
                matchCredentials: async (ref) => (ref.name === 'Demo model' ? [id] : [])
            })
            expect(JSON.parse(restored!.flowData)).toEqual(design)
            const other = { ...saved, workspaceId: 'other' }
            await expect(source.transaction((tx: any) => stageProjectPublication(tx, other, hash(saved.flowData)))).rejects.toThrow(
                /credential/
            )
            const duplicate = '12222222-2222-4444-8888-999999999999'
            await source.query(`INSERT INTO credential VALUES ($1,'team','Demo model','ollamaApi')`, [duplicate])
            await expect(source.transaction((tx: any) => stageProjectPublication(tx, saved, hash(saved.flowData)))).rejects.toThrow(
                /ambiguous/
            )
            await source.query('DELETE FROM credential WHERE id=$1', [duplicate])
        }
    })
})
