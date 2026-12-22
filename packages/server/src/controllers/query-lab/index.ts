import { NextFunction, Request, Response } from 'express'
import { AppError } from '../../errors/appError'
import chatflowsService from '../../services/chatflows'
import flowDraftsService from '../../services/flow-drafts'
import { validateQueryLabModel, updateQueryLabConfig } from '../../services/query-lab/config'
import { introspectQueryLabCatalog, describeQueryLabRelation } from '../../services/query-lab/catalog'
import { previewQueryLabSync } from '../../services/query-lab/sync'
import { parseSettings, queryLabVisible } from '../../services/query-lab/validation'
import { harnessRateKey, noteHarnessAudit } from '../../services/harnesses/apiAccess'
import { queryLabAuditDetail } from '../../services/query-lab/audit'
import { hasAnyPermission } from '../../identity/rbac'
import { updatePermissionFor } from '../../services/pinned-queries/sql'
import { QueryLabError } from '../../services/query-lab/types'
import { acquireQueryLabLease } from '../../services/query-lab/rateLimit'
import { getRunningExpressApp } from '../../utils/getRunningExpressApp'

function workspace(req: Request): string {
    if (!req.user?.id || req.user?.apiKeyId) throw new AppError(403, 'Sign in to use Query Lab.')
    const id = typeof req.user.activeWorkspaceId === 'string' ? req.user.activeWorkspaceId : ''
    if (!id) throw new AppError(404, 'Harness not found.')
    return id
}

async function harness(req: Request): Promise<any> {
    const flow = await chatflowsService.getChatflowByIdForWorkspace(String(req.params.chatflowId || ''), workspace(req))
    if (!flow || flow.type !== 'HARNESS') throw new AppError(404, 'Harness not found.')
    if (!(await hasAnyPermission(req, updatePermissionFor(flow.type)))) {
        throw new AppError(403, 'You do not have permission to change this type of flow.')
    }
    return flow
}

async function workbench(req: Request): Promise<{ flow: any; workspaceId: string }> {
    const workspaceId = workspace(req)
    const flow = await harness(req)
    const settings = parseSettings(flow.chatbotConfig)
    if (!queryLabVisible(flow.type, settings)) throw new QueryLabError(404, 'QL_DISABLED', 'Query Lab is not enabled for this harness.')
    if (!Number.isInteger(req.body?.configRevision)) {
        throw new QueryLabError(400, 'QL_BAD_REQUEST', 'A valid Query Lab configuration token is required.')
    }
    if (req.body.configRevision !== settings?.revision) {
        throw new QueryLabError(409, 'QL_CONFIG_CHANGED', 'Query Lab settings changed. Refresh and try again.')
    }
    return { flow, workspaceId }
}

const saveConfig = async (req: Request, res: Response, next: NextFunction) => {
    try {
        await harness(req)
        const result = await updateQueryLabConfig(req.params.chatflowId, workspace(req), req.body)
        await noteHarnessAudit(
            req,
            'query_lab_change',
            'Query Lab configuration changed',
            queryLabAuditDetail({
                chatflowId: req.params.chatflowId,
                action: String(req.body?.action || ''),
                revision: result.settings?.revision || null,
                enabled: result.settings?.enabled === true
            }),
            workspace(req)
        )
        res.json(result)
    } catch (error) {
        next(error)
    }
}

const testConfig = async (req: Request, res: Response, next: NextFunction) => {
    try {
        await harness(req)
        const workspaceId = workspace(req)
        const lease = await acquireQueryLabLease(getRunningExpressApp().AppDataSource, {
            workspaceId,
            actorKey: harnessRateKey(req),
            chatflowId: req.params.chatflowId,
            kind: 'model',
            workspaceCap: 4,
            processCap: 4,
            actorHarnessCap: 1
        })
        try {
            res.json(await validateQueryLabModel(req.params.chatflowId, workspaceId, req.body))
        } finally {
            await lease.release()
        }
    } catch (error) {
        next(error)
    }
}

const catalog = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { workspaceId } = await workbench(req)
        const result = await introspectQueryLabCatalog(req.params.chatflowId, workspaceId, harnessRateKey(req), req.body || {})
        await noteHarnessAudit(
            req,
            'query_lab_access',
            'Query Lab catalog accessed',
            queryLabAuditDetail({ chatflowId: req.params.chatflowId, count: result.relations.length, revision: req.body?.configRevision }),
            workspaceId
        )
        res.json(result)
    } catch (error) {
        next(error)
    }
}

const relation = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { workspaceId } = await workbench(req)
        res.json(await describeQueryLabRelation(req.params.chatflowId, workspaceId, req.body || {}, harnessRateKey(req)))
    } catch (error) {
        next(error)
    }
}

const previewSync = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const { flow, workspaceId } = await workbench(req)
        const status = await flowDraftsService.getDraftStatus(flow)
        const expectedDraftHash = status.draft?.hash || null
        const expectedLiveUpdatedDate = new Date(flow.updatedDate).toISOString()
        if (!req.body?.canvas) {
            req.body = {
                ...req.body,
                catalogs: Array.isArray(req.body?.catalogs) ? req.body.catalogs : [],
                canvas: {
                    flowData: await flowDraftsService.flowDataForTestChat(flow),
                    editorRevision: 0,
                    base: { expectedDraftHash, expectedLiveUpdatedDate }
                }
            }
        } else if (
            req.body.canvas?.base?.expectedDraftHash !== expectedDraftHash ||
            req.body.canvas?.base?.expectedLiveUpdatedDate !== expectedLiveUpdatedDate
        ) {
            throw new QueryLabError(409, 'QL_GRAPH_CHANGED', 'The harness changed after this editor snapshot. Refresh and try again.')
        }
        res.json(await previewQueryLabSync(req.body, workspaceId, { chatflowId: req.params.chatflowId, actorKey: harnessRateKey(req) }))
    } catch (error) {
        next(error)
    }
}

export default { saveConfig, testConfig, catalog, relation, previewSync }
