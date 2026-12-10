import { createBoxTools } from './core'
import { enabledBoxActions } from '@cuttlely/components/box'
import type { BoxCall, BoxClient, BoxItem } from '@cuttlely/components/box'

function item(partial: Partial<BoxItem> = {}): BoxItem {
    return {
        id: 'file-1',
        type: 'file',
        name: 'notes.txt',
        etag: '1',
        version: 'v1',
        size: 5,
        sha1: '',
        modifiedAt: '2026-01-01T00:00:00Z',
        parentId: 'folder-a',
        ancestorIds: ['0', 'folder-a'],
        ...partial
    }
}

function callOf(client: BoxClient, allowWrites: boolean): BoxCall {
    return {
        client,
        workspaceId: 'workspace-1',
        sleep: async () => undefined,
        connection: {
            workspaceId: 'workspace-1',
            connectionKind: 'user',
            folderIds: ['folder-a'],
            allowWrites,
            maxBytes: 1000
        }
    }
}

describe('Box tool actions', () => {
    test('a read-only tool does not offer upload', () => {
        const actions = enabledBoxActions(false, ['search', 'readContent', 'uploadNew', 'uploadVersion'])
        const tools = createBoxTools(
            callOf(
                {
                    currentUser: async () => ({ id: 'box-user-1' }),
                    listFolder: async () => ({ items: [] }),
                    search: async () => ({ items: [item()] }),
                    getFile: async () => item(),
                    getFolder: async () => item({ id: 'folder-a', type: 'folder', ancestorIds: ['0'] }),
                    download: async () => Buffer.from('hello'),
                    findByName: async () => null,
                    uploadNew: async () => {
                        throw new Error('upload should not run')
                    },
                    uploadVersion: async () => {
                        throw new Error('version should not run')
                    }
                },
                false
            ),
            actions
        )
        expect(tools.map((tool) => tool.name)).toEqual(['search_box', 'read_box_file'])
    })

    test('search returns a source reference', async () => {
        const tools = createBoxTools(
            callOf(
                {
                    currentUser: async () => ({ id: 'box-user-1' }),
                    listFolder: async () => ({ items: [] }),
                    search: async () => ({ items: [item()] }),
                    getFile: async () => item(),
                    getFolder: async () => item({ id: 'folder-a', type: 'folder', ancestorIds: ['0'] }),
                    download: async () => Buffer.from('hello'),
                    findByName: async () => null,
                    uploadNew: async () => item(),
                    uploadVersion: async () => item()
                },
                true
            ),
            ['search']
        )
        const raw = await tools[0].call({ query: 'notes' })
        expect(raw).toContain('file-1')
        expect(raw).toContain('https://app.box.com/file/file-1')
        expect(raw).toContain('"version":"v1"')
    })
})
