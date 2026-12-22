import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { QueryLabError } from './types'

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

export function assertQueryLabGraphTransition(previousFlowData: string, nextFlowData: string): void {
    try {
        const scope = harnessRequire(scopeModule())
        scope.assertQueryLabTransition(JSON.parse(previousFlowData), JSON.parse(nextFlowData))
    } catch (error: any) {
        if (error?.code === 'QL_MULTIPLE_POSTGRES_CONNECTIONS') throw new QueryLabError(422, error.code, error.message)
        if (typeof error?.code === 'string' && (error.code.startsWith('QL_') || error.code === 'SHARED_NODE_HAS_PINS')) {
            throw new QueryLabError(Number(error.statusCode) || 409, error.code, error.message)
        }
        if (error instanceof QueryLabError) throw error
        throw new QueryLabError(400, 'QL_INVALID_MAPPING', 'The Query Lab graph mapping is invalid.')
    }
}
