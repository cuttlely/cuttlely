import { tool } from '@langchain/core/tools'
import type { INodeParams, ICommonObject, INodeData } from '../../../src/Interface'
import { getCredentialData } from '../../../src/utils'
import {
    readRemoteCatalog,
    readRemoteProjection,
    QueryLabScanBudgetError,
    QueryLabPermissionError,
    QueryLabTimeoutError,
    QueryLabResultBudgetError
} from '../../../src/queryLabRemote'

export const scopeInputs = (): INodeParams[] => [
    {
        name: 'mcpActions',
        label: 'Available actions',
        type: 'multiOptions',
        options: [{ label: 'Read selected fields', name: 'query' }],
        default: ['query']
    },
    {
        name: 'analystRelations',
        label: 'Managed in Query Lab',
        type: 'multiOptions',
        options: [],
        optional: true,
        description: 'Apply a selection in Query Lab. An empty selection refuses all requests.'
    }
]

export async function projectionTool(dialect: 'soql' | 'snowflake' | 'bigquery' | 'databricks', node: INodeData, options: ICommonObject) {
    const scope = (node as any).queryLabScope
    const { analystRelations, analystDenyAll, mcpActions } = node.inputs || {}
    let actions = mcpActions
    if (typeof actions === 'string') {
        try {
            actions = JSON.parse(actions)
        } catch {
            actions = []
        }
    }
    const allowed = Array.isArray(analystRelations) ? [...analystRelations] : []
    const credential = node.credential
    const expected =
        dialect === 'soql'
            ? 'SalesforceQueryLab'
            : dialect === 'bigquery'
            ? 'BigQueryQueryLab'
            : dialect === 'databricks'
            ? 'DatabricksQueryLab'
            : 'SnowflakeQueryLab'
    if (
        !options?.workspaceId ||
        !credential ||
        typeof options.queryLabCredentialVersion !== 'function' ||
        !scope?.credentialUpdatedDate ||
        scope.version !== 1 ||
        !scope.materializedFingerprint ||
        !allowed.length ||
        analystDenyAll ||
        !Array.isArray(actions) ||
        actions.length !== 1 ||
        actions[0] !== 'query'
    )
        throw new Error('Connect the source to a specialist and apply a selection in Query Lab.')
    const schema: Record<string, unknown> = {
        type: 'object',
        additionalProperties: false,
        properties: {
            relation: { type: 'string', enum: allowed },
            fields: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 50 },
            limit: { type: 'integer', minimum: 1, maximum: 100 }
        },
        required: ['relation']
    }
    return tool(
        async (args: { relation: string; fields?: string[]; limit?: number }) => {
            if (!allowed.includes(args.relation) || Object.keys(args).some((key) => !['relation', 'fields', 'limit'].includes(key)))
                return 'Choose a relation from the saved scope.'
            try {
                const data = await getCredentialData(credential, options)
                if ((await options.queryLabCredentialVersion(credential, expected)) !== scope.credentialUpdatedDate)
                    return 'The credential changed. Review the scope in Query Lab.'
                if (args.fields === undefined) {
                    const catalog =
                        dialect === 'bigquery'
                            ? await readRemoteCatalog(dialect, data, [args.relation.split('.')[0]], args.relation)
                            : await readRemoteCatalog(dialect, data, [args.relation.split('.')[0]])
                    const info = catalog.details.get(args.relation)
                    if (!info) return 'Refresh the catalog and check your selection.'
                    return JSON.stringify({
                        relation: args.relation,
                        fields: info.columns.map(({ name, type }: { name: string; type: string }) => ({ name, type }))
                    })
                }
                const limit = args.limit ?? 25
                const rows = await readRemoteProjection(dialect, data, args.relation, args.fields, limit)
                return JSON.stringify({ relation: args.relation, rows, limit, possiblyTruncated: rows.length === limit })
            } catch (error) {
                if (error instanceof QueryLabScanBudgetError) return error.message
                if (
                    error instanceof QueryLabPermissionError ||
                    error instanceof QueryLabTimeoutError ||
                    error instanceof QueryLabResultBudgetError
                )
                    return error.message
                return 'The source could not be read. Check field names, access, and the saved scope. No result is available.'
            }
        },
        {
            name:
                dialect === 'soql'
                    ? 'read_salesforce'
                    : dialect === 'bigquery'
                    ? 'read_bigquery'
                    : dialect === 'databricks'
                    ? 'read_databricks'
                    : 'read_snowflake',
            description:
                'Read a scoped relation. Omit fields to list available fields. Use exact field names. A capped sample cannot establish a total.',
            schema
        }
    )
}
