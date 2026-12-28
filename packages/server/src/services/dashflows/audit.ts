import { Request } from 'express'
import { safeRecordAudit } from '../../identity/auditLog'
import logger from '../../utils/logger'

type DashboardAction =
    | 'publish-team'
    | 'publish-team-interactive'
    | 'publish-public'
    | 'unpublish'
    | 'export'
    | 'change-audience'
    | 'transfer-owner'
    | 'archive'
    | 'restore'
    | 'delete'
    | 'set-designer-model'
    | 'reset-designer-model'

// Audit only stable identifiers and the action. Cards, audience values, source SQL and public links are private.
export async function auditDashboard(req: Request, workspaceId: string, dashboardId: string, action: DashboardAction) {
    const organizationId = req.user?.activeOrganizationId
    if (!organizationId || !dashboardId) return
    try {
        const { applicationSql } = await import('../../identity/production')
        const actorId = req.user?.id || req.user?.apiKeyOwnerUserId || null
        await safeRecordAudit(applicationSql(), {
            type: 'dashflow_change',
            organizationId,
            workspaceId,
            actorId,
            userId: actorId,
            summary: 'Dashboard ' + action,
            detail: { dashboardId, action }
        })
    } catch {
        logger.warn('[server]: dashboard audit event was not saved')
    }
}
