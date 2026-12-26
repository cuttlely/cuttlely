import { QueryLabError } from './types'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
const importEsm = new Function('specifier', 'return import(specifier)') as <T>(specifier: string) => Promise<T>

// The caller authorizes the workspace, node and credential and acquires a lease.
// Adapters receive only resolved server-side connection data and schema names.
export interface CatalogAdapter<Connection> {
    readonly dialect: string
    readonly credentialName: string
    readonly nodeName: string
    resolve(data: Record<string, unknown>): Promise<Connection>
    read(connection: Connection, schemas: string[]): Promise<{ relations: any[]; details: Map<string, any>; fingerprint: string }>
}

function harnessRuntimeFile(name: string): string {
    let dir = __dirname
    for (let i = 0; i < 9; i += 1) {
        for (const candidate of [path.join(dir, 'packages/harness/runtime', name), path.join(dir, 'harness/runtime', name)]) {
            if (fs.existsSync(candidate)) return candidate
        }
        dir = path.dirname(dir)
    }
    throw new Error('Query Lab catalog runtime is unavailable.')
}

export const postgresCatalog = {
    dialect: 'postgres',
    credentialName: 'PostgresUrl',
    nodeName: 'postgreSQLMCP',
    async resolve(data: Record<string, unknown>): Promise<string> {
        if (typeof data?.postgresUrl !== 'string' || !data.postgresUrl.trim()) {
            throw new QueryLabError(404, 'QL_NOT_FOUND', 'The PostgreSQL credential is unavailable.')
        }
        try {
            const runtime = await importEsm<any>(pathToFileURL(harnessRuntimeFile('analyst-postgres.mjs')).href)
            const decision = runtime.resolveAnalystConnection({ credentialUrl: data.postgresUrl, analystUrl: '', env: process.env })
            if (decision.kind !== 'url' || !decision.postgresUrl) throw new Error('unavailable')
            return decision.postgresUrl
        } catch {
            throw new QueryLabError(422, 'QL_APPLICATION_DATABASE', 'Query Lab requires a separate read-only PostgreSQL credential.')
        }
    },
    async read(url: string, schemas: string[]) {
        const runtime = await importEsm<any>(pathToFileURL(harnessRuntimeFile('query-lab-catalog.mjs')).href)
        return runtime.readQueryLabCatalog(url, { schemas })
    }
} as const satisfies CatalogAdapter<string>

export const catalogAdapters = [
    postgresCatalog,
    { dialect: 'snowflake', nodeName: 'snowflakeQueryLab', credentialName: 'SnowflakeQueryLab' },
    { dialect: 'soql', nodeName: 'salesforceQueryLab', credentialName: 'SalesforceQueryLab' },
    { dialect: 'bigquery', nodeName: 'bigqueryQueryLab', credentialName: 'BigQueryQueryLab' },
    { dialect: 'databricks', nodeName: 'databricksQueryLab', credentialName: 'DatabricksQueryLab' }
] as const
export function adapterForNode(name: unknown) {
    return catalogAdapters.find((a) => a.nodeName === name)
}
export function adapterForCredential(name: unknown) {
    const adapter = catalogAdapters.find((a) => a.credentialName === name)
    if (!adapter) throw new QueryLabError(404, 'QL_NOT_FOUND', 'The Query Lab credential is unavailable.')
    return adapter
}
