import { notifyOwner } from './delivery'
import { sendSmtp } from '../../identity/actionLink'
import { resolveTeamAccess } from '../../identity/rbac'
jest.mock('../../identity/setupCode', () => ({ publicOrigin: () => 'https://example.invalid' }))
jest.mock('../../identity/production', () => ({ applicationSql: () => ({}) }))
jest.mock('../../identity/actionLink', () => ({
    smtpReady: () => true,
    sendSmtp: jest.fn(),
    userEmail: async () => 'owner@example.invalid'
}))
jest.mock('../../identity/rbac', () => ({ resolveTeamAccess: jest.fn() }))
const definition = {
    visibility: 'personal',
    intervalSeconds: 604800,
    delivery: 'threshold',
    cards: [{ id: '1', title: 'Private dashboard', kind: 'metric', view: 'threshold', target: 0, valueField: 'revenue' }]
}
const send = (v: unknown, changes = {}) =>
    notifyOwner('dashboard', 'team', 'owner', { ...definition, ...changes }, { cards: [{ cardId: '1', rows: [{ revenue: v }] }] })
it('sends a link only for the owner of a personal weekly dashboard, after permission and value checks', async () => {
    ;(resolveTeamAccess as jest.Mock).mockResolvedValue({ permissions: [] })
    await send(5)
    ;(resolveTeamAccess as jest.Mock).mockResolvedValue({ permissions: ['dashflows:design'] })
    await send(null)
    await send(-1)
    await send(1, { visibility: 'team' })
    await send(1, { intervalSeconds: 0 })
    expect(sendSmtp).not.toHaveBeenCalled()
    await send('0')
    expect(sendSmtp).toHaveBeenCalledWith(
        expect.objectContaining({
            to: 'owner@example.invalid',
            text: expect.stringContaining('https://example.invalid/dashflows/dashboard')
        })
    )
    expect(JSON.stringify((sendSmtp as jest.Mock).mock.calls)).not.toContain('Private dashboard')
})
