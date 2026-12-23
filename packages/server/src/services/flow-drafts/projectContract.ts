import type { Request } from 'express'
import { isDeepStrictEqual } from 'node:util'
import { accessContext } from '../accessKeys/authorization'
import { CLI_SESSION_SERVICE } from '../accessKeys/credentials'
import { AppError } from '../accessKeys/errors'
import { recheckProject } from '../accessKeys/projects'
import { parseContractDocument } from '../query-lab/contractValidation'
import { readProjectContract, saveProjectContractDraft, validateProjectContractDraft } from '../query-lab/contracts'
import { canvasHash, portableSnapshot, withChatflowLock } from './index'
import { assertProjectTarget, projectRevisions } from './projectFlow'

type Action = 'contract-export' | 'contract-diff' | 'contract-apply'
const invalid = () => new AppError(422, 'Supply a valid contract draft.')
const conflict = (code = 'contract_revision_changed') => Object.assign(new AppError(409, 'Review the current contract.'), { code })
const sections = ['ownerId', 'terms', 'metrics', 'joins', 'expectations'] as const

// Contract prose and synthetic examples can carry pasted secrets even when the
// schema has no credential slot. Refuse the complete file rather than redacting
// fields that could then be mistakenly saved back into a draft.
function checkContent(value: unknown): void {
    if (typeof value === 'string') {
        if (
            /(?:bearer|basic)\s+[a-z0-9+/_.=-]{6,}|(?:ctu_|sk-|npm_|gh[pousr]_|github_pat_|glpat-|rnd_|xox[baprs]-)[a-z0-9_-]{8,}|(?:password|access_token|secret|api[_-]?key|authorization)["']?\s*[:=]|-----BEGIN .*PRIVATE KEY|:\/\/[^\s/?#@]+@/iu.test(
                value.normalize('NFKC').replace(/\p{Cf}/gu, '')
            )
        )
            throw invalid()
    } else if (value && typeof value === 'object') {
        for (const [field, child] of Object.entries(value)) {
            if (
                /^(?:password|token|accessToken|secret|apiKey|authorization|credentials?|credentialId|connectionString|privateKey)$/i.test(
                    field.replace(/[_-]/g, '')
                )
            )
                throw invalid()
            checkContent(child)
        }
    }
}

// Only reviewed Query Lab mapping intent travels with the file. Never copy connection
// inputs, credentials, provenance, catalog handles, saved queries or execution stamps.
function specialistScopes(source: string) {
    const graph = JSON.parse(source)
    if (!Array.isArray(graph?.nodes)) throw invalid()
    const scopes = []
    for (const node of graph.nodes) {
        if (node?.data?.name !== 'harnessSpecialist' || node.data.queryLab == null) continue
        const mapping = node.data.queryLab
        if (mapping.version !== 1 || !Array.isArray(mapping.bindings) || typeof node.id !== 'string') throw invalid()
        for (const binding of mapping.bindings) {
            if (
                !['manual', 'inherit'].includes(binding?.mode) ||
                typeof binding.postgresNodeId !== 'string' ||
                !Array.isArray(binding.relations)
            )
                throw invalid()
            const relations = binding.relations.map((entry: any) => {
                const name = typeof entry === 'string' ? entry : entry?.name
                if (typeof name !== 'string' || !name) throw invalid()
                return name
            })
            scopes.push({ specialistId: node.id, connectionAlias: binding.postgresNodeId, mode: binding.mode, relations })
        }
    }
    return scopes
}

export async function projectContract(req: Request, action: Action) {
    const { id, kind } = req.params
    const key = accessContext(req)?.key
    if (
        !key?.workspaceId ||
        key.accessPolicy?.legacy ||
        key.accessPolicy?.service === CLI_SESSION_SERVICE ||
        req.user?.id ||
        kind !== 'harness'
    )
        throw new AppError(403, 'Use a scoped Harness contract key.')
    const workspace = key.workspaceId
    const apply = action === 'contract-apply'
    if (
        action !== 'contract-export' &&
        Object.keys(req.body || {})
            .sort()
            .join(',') !== (apply ? 'definition,expectDigest' : 'definition')
    )
        throw invalid()
    return withChatflowLock(
        id,
        async (manager) => {
            if (
                !manager.queryRunner?.isTransactionActive ||
                !['postgres', 'sqlite', 'better-sqlite3'].includes(manager.connection.options.type)
            )
                throw conflict()
            const { flow, state } = await portableSnapshot(workspace, id, manager)
            const draftFlowData = state?.draftFlowData ?? null
            const principal = await recheckProject(
                req,
                manager,
                apply ? 'project:contract:write' : 'project:contract:read',
                flow,
                draftFlowData
            )
            assertProjectTarget(flow, state, 'HARNESS')
            if (flow.cliUnpublished) throw conflict()
            const { live, draft } = projectRevisions(flow, state)
            const canvas = { flow, draftFlowData, draftHash: draft }
            const { stateRevision, draftRevision, draft: current } = await readProjectContract(manager, canvas, workspace)
            const target = { kind: 'HARNESS', id, liveRevision: live, draftHash: draft, stateRevision, draftRevision }
            const snapshot = { version: 1, ...target, specialistScopes: specialistScopes(draftFlowData ?? flow.flowData) }
            if (action === 'contract-export') {
                checkContent(snapshot.specialistScopes)
                checkContent(current)
                return { ...snapshot, contract: current }
            }
            const definition = req.body.definition
            if (!definition || typeof definition !== 'object' || Array.isArray(definition)) throw invalid()
            const { contract, ...reviewed } = definition
            if (!isDeepStrictEqual(reviewed.specialistScopes, snapshot.specialistScopes)) throw conflict('contract_scope_changed')
            if (!isDeepStrictEqual(reviewed, snapshot)) throw conflict()
            const { document, issues } = parseContractDocument(contract)
            if (issues.length) throw invalid()
            checkContent(document)
            const baseDigest = canvasHash(JSON.stringify(definition))
            const changed = sections.filter((section) => !isDeepStrictEqual(current?.[section], document[section]))
            if (!apply) {
                await validateProjectContractDraft(manager, canvas, workspace, document)
                return { ...target, baseDigest, changed, readOnly: true }
            }
            if (req.body.expectDigest !== baseDigest || !changed.length) throw conflict()
            const saved = await saveProjectContractDraft(manager, canvas, workspace, document, draftRevision, stateRevision, principal)
            return { ...target, baseDigest, draftRevision: saved.draftRevision, liveChanged: false }
        },
        true
    )
}
