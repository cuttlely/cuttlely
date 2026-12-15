import { publicOrigin } from '../../identity/setupCode'
import { userEmail, sendSmtp, smtpReady } from '../../identity/actionLink'
import { applicationSql } from '../../identity/production'
import { authorizeDashboard } from './policy'

// Owner-only, no custom recipients or dashboard content in outbound mail.
export async function notifyOwner(id: string, workspace: string, owner: string, definition: any, snapshot: any) {
    if (
        definition.visibility !== 'personal' ||
        definition.intervalSeconds !== 604800 ||
        !['weekly', 'threshold'].includes(definition.delivery) ||
        !smtpReady()
    )
        return
    const exceeded = definition.cards.some((c: any) => {
        if (c.kind !== 'metric' || c.view !== 'threshold' || !Number.isFinite(c.target)) return false
        const value = snapshot.cards.find((s: any) => s.cardId === c.id)?.rows?.[0]?.[c.valueField]
        return (
            (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) &&
            Number.isFinite(Number(value)) &&
            Number(value) >= c.target
        )
    })
    if (definition.delivery === 'threshold' && !exceeded) return
    const access = await authorizeDashboard(
        { id: owner, workspaceId: workspace },
        { workspace, owner, visibility: definition.visibility },
        'refresh'
    )
    if (!access.allowed) return
    const to = await userEmail(applicationSql(), owner)
    if (!/^[^@\s,;<>]+@[^@\s,;<>]+$/.test(to)) return
    const link = publicOrigin(process.env.PORT || 3000) + '/dashflows/' + encodeURIComponent(id)
    await sendSmtp({
        to,
        subject: exceeded ? 'A Dashflow threshold was reached' : 'Your weekly Dashflow is ready',
        text:
            'Sign in to the owning workspace to review your refreshed dashboard.\n' +
            link +
            '\n\nTo turn off delivery, choose Off under Email my account and save the draft.'
    })
}
