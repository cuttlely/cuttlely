import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { QueryLabError } from './types'
import { Credential } from '../../database/entities/Credential'
import { getRunningExpressApp } from '../../utils/getRunningExpressApp'
import credentialsService from '../credentials'

const harnessRequire = createRequire(__filename)

function scopeModule(): string {
    let dir = __dirname
    for (let i = 0; i < 9; i += 1) {
        const candidate = path.join(dir, 'packages/harness/query-lab-scope.cjs')
        if (fs.existsSync(candidate)) return candidate
        dir = path.dirname(dir)
    }
    throw new QueryLabError(503, 'QL_RUNTIME_UNAVAILABLE', 'Query Lab graph validation is unavailable.')
}

export function assertQueryLabGraphTransition(
    previousFlowData: string,
    nextFlowData: string,
    options: { allowUnverifiedInherit?: boolean } = {}
): void {
    try {
        const scope = harnessRequire(scopeModule())
        scope.assertQueryLabTransition(JSON.parse(previousFlowData), JSON.parse(nextFlowData), options)
    } catch (error: any) {
        if (error?.code === 'QL_MULTIPLE_POSTGRES_CONNECTIONS') throw new QueryLabError(422, error.code, error.message)
        if (typeof error?.code === 'string' && (error.code.startsWith('QL_') || error.code === 'SHARED_NODE_HAS_PINS')) {
            throw new QueryLabError(Number(error.statusCode) || 409, error.code, error.message)
        }
        if (error instanceof QueryLabError) throw error
        throw new QueryLabError(400, 'QL_INVALID_MAPPING', 'The Query Lab graph mapping is invalid.')
    }
}

export async function assertQueryLabCredentialVersions(flowData: string, workspaceId: string): Promise<void> {
    let graph: any
    try {
        graph = JSON.parse(flowData)
    } catch {
        throw new QueryLabError(400, 'QL_INVALID_MAPPING', 'The Query Lab graph mapping is invalid.')
    }
    const managed = (graph?.nodes || []).filter((node: any) => node?.data?.queryLabManaged?.version === 1)
    for (const node of managed) {
        const credentialId = typeof node?.data?.credential === 'string' ? node.data.credential : ''
        const recorded = node?.data?.queryLabManaged?.credentialUpdatedDate
        if (!credentialId || typeof recorded !== 'string' || !recorded) {
            throw new QueryLabError(
                409,
                'QL_CREDENTIAL_CHANGED',
                'The managed PostgreSQL credential changed. Review and apply its scope again.'
            )
        }
        await credentialsService.assertCredentialInWorkspace(credentialId, workspaceId).catch(() => {
            throw new QueryLabError(
                409,
                'QL_CREDENTIAL_CHANGED',
                'The managed PostgreSQL credential changed. Review and apply its scope again.'
            )
        })
        const credential = await getRunningExpressApp().AppDataSource.getRepository(Credential).findOneBy({ id: credentialId })
        const current = credential?.updatedDate instanceof Date ? credential.updatedDate.toISOString() : ''
        if (current !== recorded) {
            throw new QueryLabError(
                409,
                'QL_CREDENTIAL_CHANGED',
                'The managed PostgreSQL credential changed. Review and apply its scope again.'
            )
        }
    }
}
