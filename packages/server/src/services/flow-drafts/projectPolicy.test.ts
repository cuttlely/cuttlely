import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { projectCreationPolicy, initialProjectPolicy } from './projectPolicy'

const binding = {
    workspaceId: 'team',
    principalId: 'key',
    kind: 'HARNESS',
    datasetId: 'set',
    evaluatorIds: ['one', 'two'],
    threshold: 95,
    nodes: [{ id: 'example_0', data: { name: 'harnessChief', inputs: {} } }]
}
const flow = { id: 'target', workspaceId: 'team', type: 'HARNESS', liveIncarnation: 'life', cliUnpublished: true } as any
const state = {
    id: 'first',
    workspaceId: 'team',
    chatflowId: 'target',
    publishGate: true,
    publishGateDatasetId: 'set',
    publishGateThreshold: 95,
    publishGateEvaluatorIds: '{"projectOnly":true,"evaluatorIds":["one","two"]}'
} as any
const read = () => projectCreationPolicy('team', 'key', 'HARNESS')
const saved = process.env.CUTTLELY_PROJECT_CREATORS
const savedFile = process.env.CUTTLELY_PROJECT_CREATORS_FILE
beforeEach(() => {
    delete process.env.CUTTLELY_PROJECT_CREATORS_FILE
    process.env.CUTTLELY_PROJECT_CREATORS = JSON.stringify([binding])
})
afterEach(() => {
    if (savedFile === undefined) delete process.env.CUTTLELY_PROJECT_CREATORS_FILE
    else process.env.CUTTLELY_PROJECT_CREATORS_FILE = savedFile
    if (saved === undefined) delete process.env.CUTTLELY_PROJECT_CREATORS
    else process.env.CUTTLELY_PROJECT_CREATORS = saved
})

it.each(
    [
        {},
        null,
        [binding, binding],
        ...[
            { workspaceId: 'other' },
            { principalId: 'other' },
            { kind: 'CHATFLOW' },
            { threshold: 0 },
            { threshold: 101 },
            { threshold: 1.5 },
            { nodes: [] },
            { nodes: [{}] },
            { evaluatorIds: ['same', 'same'] },
            { datasetId: null },
            { unrecognized: 'ignored?' }
        ].map((change) => [{ ...binding, ...change }])
    ].map((config) => ({ config }))
)('denies a missing, ambiguous or malformed creator binding %#', async ({ config }) => {
    process.env.CUTTLELY_PROJECT_CREATORS = JSON.stringify(config)
    await expect(read()).rejects.toThrow(expect.objectContaining({ code: 'project_creation_policy' }))
})
it('binds first approval to this exact creator, policy, instance and gate', async () => {
    const entry = { id: 'first', principalId: 'key', operation: 'HARNESS', policyHash: (await read()).policyHash }
    const findOne = jest.fn().mockResolvedValue(entry)
    const manager = { getRepository: () => ({ findOne }) } as any
    await expect(initialProjectPolicy(manager, flow, state)).resolves.toMatchObject(binding)
    expect(findOne).toHaveBeenCalledWith(
        expect.objectContaining({ where: { workspaceId: 'team', flowId: 'target', liveIncarnation: 'life', operation: 'HARNESS' } })
    )
    for (const change of [
        { id: 'different' },
        { publishGateThreshold: 80 },
        { publishGate: false },
        { publishGateEvaluatorIds: '["one","two"]' }
    ]) {
        await expect(initialProjectPolicy(manager, flow, { ...state, ...change })).rejects.toThrow()
    }
    process.env.CUTTLELY_PROJECT_CREATORS = JSON.stringify([
        { ...binding, nodes: [{ id: 'example_0', data: { name: 'other', inputs: {} } }] }
    ])
    await expect(initialProjectPolicy(manager, flow, state)).rejects.toThrow()
    findOne.mockResolvedValue(null)
    await expect(initialProjectPolicy(manager, flow)).rejects.toThrow()
})

it('rechecks the operator file and refuses ambiguous, missing or invalid sources', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'project-policy-'))
    const file = join(dir, 'approved.json')
    try {
        const expected = await read()
        await writeFile(file, JSON.stringify([binding]))
        process.env.CUTTLELY_PROJECT_CREATORS_FILE = file
        await expect(read()).rejects.toMatchObject({ code: 'project_creation_policy' })
        delete process.env.CUTTLELY_PROJECT_CREATORS
        await expect(read()).resolves.toEqual(expected)
        await writeFile(file, '[broken')
        await expect(read()).rejects.toMatchObject({ code: 'project_creation_policy' })
    } finally {
        await rm(dir, { recursive: true, force: true })
    }
    await expect(read()).rejects.toMatchObject({ code: 'project_creation_policy' })
})
