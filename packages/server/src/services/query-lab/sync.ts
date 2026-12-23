import { createRequire } from 'module'
import fs from 'node:fs'
import path from 'node:path'
import { QueryLabError } from './types'
import { assertExactRequest } from './validation'
import type { EntityManager } from 'typeorm'
import { lookupQueryLabCredentialRevision, validateQueryLabCatalogSelections } from './catalog'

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
        throw new QueryLabError(409, 'QL_SYNC_REQUIRED', 'Load the source catalog before applying this scope.')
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

// A contract key can subtract from a reviewed mapping. Only Studio can add
// relations, attach a new connection, detach ownership or split a shared tool.
export async function narrowManagedDraft(source: string, requested: unknown[], manager: EntityManager, workspace: string): Promise<string> {
    const conflict = () =>
        new QueryLabError(409, 'QL_SYNC_REQUIRED', 'Remove relations from an existing managed draft or review the mapping in Query Lab.')
    try {
        const previous = JSON.parse(source)
        scope.assertQueryLabScopeNormalForm(previous)
        const graph = JSON.parse(source)
        const nodes = new Map<string, any>(graph.nodes.map((node: any) => [node.id, node]))
        if (nodes.size !== graph.nodes.length) throw conflict()
        let index = 0
        const edited = new Set<string>()
        for (const specialist of graph.nodes) {
            if (specialist.data?.name !== 'harnessSpecialist') continue
            for (const binding of specialist.data.queryLab?.bindings || []) {
                const selected = (requested[index++] as any)?.relations
                if (!Array.isArray(selected)) throw conflict()
                const name = (entry: any) => (typeof entry === 'string' ? entry : entry?.name)
                const original = binding.relations.map(name)
                if (JSON.stringify(original) === JSON.stringify(selected)) continue
                const keep = new Set(selected)
                if (
                    binding.mode !== 'inherit' ||
                    !keep.size ||
                    keep.size !== selected.length ||
                    keep.size >= original.length ||
                    new Set(original).size !== original.length
                )
                    throw conflict()
                const reduced = binding.relations.filter((entry: any) => keep.has(name(entry)))
                if (JSON.stringify(reduced.map(name)) !== JSON.stringify(selected)) throw conflict()
                binding.relations = reduced
                edited.add(binding.postgresNodeId)
            }
        }
        if (!edited.size || index !== requested.length) throw conflict()
        const plan = scope.planQueryLabScopes(graph, 'contract')
        if (plan.blockers.length || plan.splits.length) throw conflict()
        plan.changes = plan.changes.filter((c: any) => edited.has(c.nodeId))
        if (plan.changes.length !== edited.size) throw conflict()
        for (const change of plan.changes) {
            const data = nodes.get(change.nodeId)?.data
            const revision = data?.queryLabManaged?.credentialUpdatedDate
            const allowed = data?.inputs?.analystRelations
            if (
                !scope.hasManagedRemoteScope({
                    credential: data?.credential,
                    inputs: data?.inputs,
                    queryLabScope: data?.queryLabManaged
                }) ||
                !revision ||
                !data.credential ||
                !Array.isArray(allowed) ||
                data.inputs.analystDenyAll ||
                !change.after.relations.length ||
                change.after.relations.some((r: string) => !allowed.includes(r)) ||
                (await lookupQueryLabCredentialRevision(data.credential, workspace, manager)) !== revision
            )
                throw conflict()
            change.credentialUpdatedDate = revision
        }
        const updated = scope.applyQueryLabScopePlan(graph, plan)
        scope.assertQueryLabTransition(previous, updated)
        return JSON.stringify(updated)
    } catch {
        throw conflict()
    }
}
