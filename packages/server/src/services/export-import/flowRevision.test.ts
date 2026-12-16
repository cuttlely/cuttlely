import exportImportService from './index'
import { getRunningExpressApp } from '../../utils/getRunningExpressApp'

jest.mock('../../utils/getRunningExpressApp', () => ({ getRunningExpressApp: jest.fn() }))
jest.mock('../../utils/quotaUsage', () => ({ checkUsageLimit: jest.fn() }))
jest.mock('../chatflows', () => ({ getAllChatflowsCountByOrganization: jest.fn().mockResolvedValue(0) }))

it('imports all four canvas collections with new server identities and no supplied revisions', async () => {
    const runner = {
        manager: { find: jest.fn().mockResolvedValue([]), insert: jest.fn() },
        connect: jest.fn(),
        startTransaction: jest.fn(),
        commitTransaction: jest.fn(),
        release: jest.fn()
    }
    ;(getRunningExpressApp as jest.Mock).mockReturnValue({ AppDataSource: { createQueryRunner: () => runner } })
    const groups = ['ChatFlow', 'AgentFlow', 'AgentFlowV2', 'AssistantFlow']
    const imported = Object.fromEntries(
        groups.map((id) => [
            id,
            [
                {
                    id,
                    flowData: '{"nodes":[],"edges":[]}',
                    cliUnpublished: true,
                    liveIncarnation: 'forged',
                    liveGeneration: 8,
                    draftGeneration: 9
                }
            ]
        ])
    )
    await exportImportService.importData(imported as any, 'org-1', 'ws-1', 'sub-1')
    const writes = runner.manager.insert.mock.calls.map(([, rows]) => rows[0])
    expect(writes.map((row) => row.id).sort()).toEqual(groups.sort())
    expect(new Set(writes.map((row) => row.liveIncarnation)).size).toBe(groups.length)
    for (const row of writes) {
        expect(row.liveIncarnation).toMatch(/^[a-f0-9-]{36}$/)
        expect(row.workspaceId).toBe('ws-1')
        expect(row).not.toHaveProperty('cliUnpublished')
        expect(row).not.toHaveProperty('liveGeneration')
        expect(row).not.toHaveProperty('draftGeneration')
    }
})
