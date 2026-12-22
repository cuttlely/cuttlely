import { createRequire } from 'module'
import fs from 'node:fs'
import path from 'node:path'
import { QueryLabError } from './types'
import { assertExactRequest } from './validation'
import { validateQueryLabCatalogSelections } from './catalog'

const harnessRequire = createRequire(__filename)
function scopeModule(): string {
    let dir = __dirname
    for (let i = 0; i < 9; i += 1) {
        for (const candidate of [path.join(dir, 'packages/harness/query-lab-scope.cjs'), path.join(dir, 'harness/query-lab-scope.cjs')]) {
            if (fs.existsSync(candidate)) return candidate
        }
        dir = path.dirname(dir)
    }
    throw new Error('Query Lab scope planning is unavailable.')
}
const scope = harnessRequire(scopeModule()) as any

export async function previewQueryLabSync(
    body: unknown,
    workspaceId: string,
    context?: { chatflowId?: string; actorKey?: string }
): Promise<any> {
    const request = assertExactRequest(body, ['canvas', 'configRevision', 'catalogs'])
    if (!Array.isArray(request.catalogs) || request.catalogs.length > 20) {
        throw new QueryLabError(400, 'QL_BAD_REQUEST', 'The catalog references are invalid.')
    }
    const snapshot = request.canvas as any
    if (
        !snapshot ||
        typeof snapshot !== 'object' ||
        typeof snapshot.flowData !== 'string' ||
        Buffer.byteLength(snapshot.flowData) > 2 * 1024 * 1024
    ) {
        throw new QueryLabError(400, 'QL_BAD_REQUEST', 'A bounded editor snapshot is required.')
    }
    let canvas: any
    try {
        canvas = JSON.parse(snapshot.flowData)
    } catch {
        throw new QueryLabError(400, 'QL_BAD_REQUEST', 'The editor snapshot is invalid.')
    }
    const plan = scope.planQueryLabScopes(canvas, String(snapshot.editorRevision))
    const multiple = plan.blockers.find((item: any) => item.code === scope.MULTIPLE_CODE)
    if (multiple) {
        throw new QueryLabError(422, scope.MULTIPLE_CODE, scope.MULTIPLE_MESSAGE)
    }
    if (plan.blockers.some((item: any) => item.code === scope.PINS_CODE)) {
        throw new QueryLabError(409, scope.PINS_CODE, scope.PINS_MESSAGE)
    }
    if (plan.changes.length && request.catalogs.length === 0) {
        throw new QueryLabError(409, 'QL_SYNC_REQUIRED', 'Load the PostgreSQL catalog before applying this scope.')
    }
    const verifiedRelations = await validateQueryLabCatalogSelections(workspaceId, request.catalogs as any, canvas, plan.changes, context)
    return {
        plan,
        verifiedRelations,
        affectedPins: plan.changes.reduce((sum: number, change: any) => sum + change.invalidatePinIds.length, 0),
        requiredActions: Array.from(
            new Set([
                ...(plan.splits.length ? ['split-by-scope'] : []),
                ...(plan.changes.some((item: any) => item.invalidatePinIds.length) ? ['retest-pins'] : []),
                ...(plan.blockers.length ? ['repair-mapping'] : [])
            ])
        )
    }
}
