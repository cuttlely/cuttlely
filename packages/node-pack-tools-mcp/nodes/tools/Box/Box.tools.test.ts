import { createBoxTools } from './core'
import { BOX_MESSAGES, enabledBoxActions } from '@cuttlely/components/box'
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
    test('an explicit empty action list is refused', async () => {
        const { nodeClass: BoxTools } = require('./Box') as { nodeClass: new () => { init: (...args: unknown[]) => Promise<unknown> } }
        const node = new BoxTools()
        await expect(node.init({ inputs: { boxActions: [] } } as never, '', {})).rejects.toThrow(BOX_MESSAGES.emptyActions)
        await expect(node.init({ inputs: { boxActions: '[]' } } as never, '', {})).rejects.toThrow(BOX_MESSAGES.emptyActions)
    })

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

    test('search says when more matches sit past the offset limit', async () => {
        const tools = createBoxTools(
            callOf(
                {
                    currentUser: async () => ({ id: 'box-user-1' }),
                    listFolder: async () => ({ items: [] }),
                    search: async () => ({ items: [item()], truncated: true }),
                    getFile: async () => item(),
                    getFolder: async () => item({ id: 'folder-a', type: 'folder', ancestorIds: ['0'] }),
                    download: async () => Buffer.from('hello'),
                    findByName: async () => null,
                    uploadNew: async () => item(),
                    uploadVersion: async () => item()
                },
                false
            ),
            ['search']
        )
        const raw = await tools[0].call({ query: 'notes' })
        expect(raw).toContain('"truncated":true')
        expect(raw).toContain('"version":"v1"')
    })

    test('list and search results omit web links and other types', async () => {
        const entries = [
            item({ id: 'file-1', type: 'file', name: 'notes.txt' }),
            item({ id: 'folder-child', type: 'folder', name: 'Notes', parentId: 'folder-a', ancestorIds: ['0', 'folder-a'] }),
            item({ id: 'link-1', type: 'web_link', name: 'bookmark' }),
            item({ id: 'comment-1', type: 'comment', name: 'aside' })
        ]
        const tools = createBoxTools(
            callOf(
                {
                    currentUser: async () => ({ id: 'box-user-1' }),
                    listFolder: async () => ({ items: entries }),
                    search: async () => ({ items: entries }),
                    getFile: async () => item(),
                    getFolder: async () => item({ id: 'folder-a', type: 'folder', name: 'Allowed', ancestorIds: ['0'] }),
                    download: async () => Buffer.from('hello'),
                    findByName: async () => null,
                    uploadNew: async () => item(),
                    uploadVersion: async () => item()
                },
                false
            ),
            ['listFolder', 'search']
        )
        const listed = await tools.find((tool) => tool.name === 'list_box_folder')!.call({ folderId: 'folder-a' })
        const found = await tools.find((tool) => tool.name === 'search_box')!.call({ query: 'notes' })
        expect(listed).toContain('file-1')
        expect(listed).toContain('folder-child')
        expect(listed).not.toContain('link-1')
        expect(listed).not.toContain('comment-1')
        expect(found).toContain('file-1')
        expect(found).not.toContain('link-1')
        expect(found).not.toContain('comment-1')
        expect(listed).not.toContain('/file/link-1')
    })
})
