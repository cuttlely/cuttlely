import fs from 'node:fs'
import path from 'node:path'
import { adapterForCredential, adapterForNode, catalogAdapters } from './catalogAdapter'

const root = path.resolve(__dirname, '../../../../../')
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'packages/components/nodes/module-catalog.json'), 'utf8'))
const cli = JSON.parse(fs.readFileSync(path.join(root, 'packages/cli/lib/project/components.json'), 'utf8'))
const nativeBindings = JSON.parse(fs.readFileSync(path.join(root, 'packages/components/nodes/harness/native-canvas-bindings.json'), 'utf8'))
const cases: Record<string, { relation: string; credentialFile: string }> = {
    postgres: { relation: 'public.orders', credentialFile: 'PostgresUrl' },
    snowflake: { relation: 'SALES.ORDERS', credentialFile: 'SnowflakeQueryLab' },
    soql: { relation: 'sfdc.Account', credentialFile: 'SalesforceQueryLab' },
    bigquery: { relation: 'sales.orders', credentialFile: 'BigQueryQueryLab' },
    databricks: { relation: 'sales.orders', credentialFile: 'DatabricksQueryLab' }
}

it('registers every Query Lab tool in the existing source registry', () => {
    expect(adapterForNode('databricksQueryLab')).toMatchObject({ dialect: 'databricks', credentialName: 'DatabricksQueryLab' })
    const registered = catalogAdapters.map((adapter) => adapter.nodeName)
    const tools = manifest.nodes.filter((node: any) => node.file.includes('/QueryLab/') || node.name === 'postgreSQLMCP')
    expect(tools.map((node: any) => node.name).sort()).toEqual([...registered].sort())
    expect(new Set(registered).size).toBe(registered.length)
    expect(new Set(catalogAdapters.map((adapter) => adapter.dialect)).size).toBe(registered.length)
})

it.each(catalogAdapters)('$dialect declares its node and credential and shares selected, denied and empty scope rules', async (adapter) => {
    expect(adapter.dialect).toBeTruthy()
    expect(adapter.nodeName).toBeTruthy()
    expect(adapter.credentialName).toBeTruthy()
    expect(adapterForNode(adapter.nodeName)).toBe(adapter)
    expect(adapterForCredential(adapter.credentialName)).toBe(adapter)
    const fixture = cases[adapter.dialect]
    expect(fixture).toBeDefined()
    expect(fixture.credentialFile).toBe(adapter.credentialName)
    const definition = cli.find((entry: any) => entry.data.name === adapter.nodeName)?.data
    expect(definition).toBeDefined()
    expect(definition.inputParams.find((input: any) => input.type === 'credential').credentialNames).toContain(adapter.credentialName)
    expect(JSON.stringify(definition)).not.toMatch(/synthetic-secret|private_key|access_token/)
    if (adapter.dialect !== 'postgres') expect(nativeBindings[adapter.nodeName].credential).toBe(true)
    const credentialSource = fs.readFileSync(
        path.join(root, 'packages/components/credentials/' + fixture.credentialFile + '.credential.ts'),
        'utf8'
    )
    expect(credentialSource).toMatch(/type: '(?:password|url)'/)
    const scope = require(path.join(root, 'packages/harness/query-lab-scope.cjs'))
    const canvas = (relations: string[]) => ({
        nodes: [
            { id: 'source', data: { name: adapter.nodeName, credential: 'credential-id', inputs: { mcpActions: ['query'] } } },
            {
                id: 'specialist',
                data: {
                    name: 'harnessSpecialist',
                    queryLab: {
                        version: 1,
                        bindings: [
                            { id: 'scope', mode: 'inherit', postgresNodeId: 'source', relations: relations.map((name) => ({ name })) }
                        ]
                    }
                }
            }
        ],
        edges: [{ source: 'source', target: 'specialist' }]
    })
    const selected = canvas([fixture.relation])
    const plan = scope.planQueryLabScopes(selected, 'revision')
    plan.changes[0].credentialUpdatedDate = '2026-12-24T00:00:00.000Z'
    const applied = scope.applyQueryLabScopePlan(selected, plan)
    expect(applied.nodes[0].data.inputs.analystRelations).toEqual([fixture.relation])
    expect(applied.nodes[0].data.inputs.analystDenyAll).toBeUndefined()
    expect(scope.assertQueryLabScopeNormalForm(applied)).toBe(true)
    const binding = {
        nodeName: adapter.nodeName,
        credential: 'credential-id',
        inputs: applied.nodes[0].data.inputs,
        queryLabScope: applied.nodes[0].data.queryLabManaged
    }
    if (adapter.dialect !== 'postgres') expect(scope.hasManagedRemoteScope(binding)).toBe(true)
    const denied = JSON.parse(JSON.stringify(applied))
    denied.nodes[0].data.inputs.analystRelations.push('private.denied')
    expect(() => scope.assertQueryLabScopeNormalForm(denied)).toThrow()
    if (adapter.dialect !== 'postgres') expect(scope.hasManagedRemoteScope({ ...binding, inputs: denied.nodes[0].data.inputs })).toBe(false)
    const empty = canvas([])
    const emptyApplied = scope.applyQueryLabScopePlan(empty, scope.planQueryLabScopes(empty, 'revision'))
    expect(emptyApplied.nodes[0].data.inputs.analystRelations).toEqual([])
    expect(emptyApplied.nodes[0].data.inputs.analystDenyAll).toBe(true)
    expect(scope.assertQueryLabScopeNormalForm(emptyApplied)).toBe(true)
    if (adapter.dialect !== 'postgres')
        expect(scope.hasManagedRemoteScope({ ...binding, inputs: emptyApplied.nodes[0].data.inputs })).toBe(false)
    expect(JSON.stringify(plan)).not.toMatch(/synthetic-secret|private_key|access_token/)
})
