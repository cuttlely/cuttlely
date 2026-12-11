import { createHash } from 'crypto'
import { BoxOperationError, publicBoxError, redactSecrets } from './errors'
import { createBoxHttpClient } from './http'
import { BOX_MESSAGES } from './messages'
import {
    coordinateTokenRefresh,
    createBoxFile,
    documentsForIndex,
    enabledBoxActions,
    selectedActions,
    getBoxMetadata,
    ingestBox,
    listBoxFolder,
    readBoxFile,
    searchBox,
    testBoxConnection,
    updateBoxFile
} from './operations'
import { BoxCall, BoxClient, BoxConnection, BoxItem } from './types'

function sha1(text: string): string {
    return createHash('sha1').update(text).digest('hex')
}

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

function connection(partial: Partial<BoxConnection> = {}): BoxConnection {
    return {
        workspaceId: 'workspace-1',
        connectionKind: 'user',
        folderIds: ['folder-a'],
        allowWrites: false,
        maxBytes: 1000,
        ...partial
    }
}

function callOf(client: BoxClient, partial: Partial<BoxCall> = {}, connectionPartial: Partial<BoxConnection> = {}): BoxCall {
    const conn = connection({ ...connectionPartial, ...partial.connection })
    return {
        client,
        workspaceId: partial.workspaceId ?? conn.workspaceId,
        sleep: async () => undefined,
        ...partial,
        connection: conn
    }
}

function clientOf(partial: Partial<BoxClient> = {}): BoxClient {
    return {
        currentUser: async () => ({ id: 'box-user-1' }),
        listFolder: async () => ({ items: [] }),
        search: async () => ({ items: [] }),
        getFile: async () => item(),
        getFolder: async () => item({ id: 'folder-a', type: 'folder', name: 'Notes', parentId: '0', ancestorIds: ['0'] }),
        download: async () => Buffer.from('hello'),
        findByName: async () => null,
        uploadNew: async () => {
            throw new Error('upload should not run')
        },
        uploadVersion: async () => {
            throw new Error('version should not run')
        },
        ...partial
    }
}

describe('Box workspace and folder boundaries', () => {
    test('a call for another workspace does not touch Box', async () => {
        const currentUser = jest.fn()
        const call = callOf(clientOf({ currentUser }), { workspaceId: 'workspace-2' })
        await expect(testBoxConnection(call)).rejects.toMatchObject({ code: 'workspace_mismatch' })
        expect(currentUser).not.toHaveBeenCalled()
    })

    test('a read downloads the version from the metadata check', async () => {
        const versions: Array<string | undefined> = []
        const checked = item({
            id: 'file-moved',
            version: 'version-checked',
            ancestorIds: ['0', 'folder-a'],
            parentId: 'folder-a'
        })
        const result = await readBoxFile(
            callOf(
                clientOf({
                    getFile: async () => checked,
                    download: async (_id, version) => {
                        versions.push(version)
                        return Buffer.from('pinned text')
                    }
                })
            ),
            'file-moved'
        )
        expect(versions).toEqual(['version-checked'])
        expect(result.reference.version).toBe('version-checked')
        expect(result.text).toBe('pinned text')
    })

    test('a file that moves out of the folder is not returned', async () => {
        const inside = item({ id: 'file-moved', version: 'version-checked', ancestorIds: ['0', 'folder-a'], parentId: 'folder-a' })
        const outside = item({
            id: 'file-moved',
            version: 'version-checked',
            ancestorIds: ['0', 'folder-b'],
            parentId: 'folder-b'
        })
        let reads = 0
        const download = jest.fn(async () => Buffer.from('pinned text'))
        await expect(
            readBoxFile(
                callOf(
                    clientOf({
                        getFile: async () => {
                            reads += 1
                            return reads === 1 ? inside : outside
                        },
                        download
                    })
                ),
                'file-moved'
            )
        ).rejects.toMatchObject({ code: 'outside_boundary' })
        expect(download).toHaveBeenCalledWith('file-moved', 'version-checked')
    })

    test('a file id outside the allowed folders is refused before download', async () => {
        const download = jest.fn()
        const outside = item({ id: 'file-out', ancestorIds: ['0', 'folder-b'], parentId: 'folder-b' })
        await expect(readBoxFile(callOf(clientOf({ getFile: async () => outside, download })), 'file-out')).rejects.toMatchObject({
            code: 'outside_boundary'
        })
        expect(download).not.toHaveBeenCalled()
        await expect(publicBoxError(new BoxOperationError('outside_boundary', BOX_MESSAGES.outside)).message).toContain(
            'outside the folders'
        )
    })

    test('search drops items that are outside the allowed folders', async () => {
        const inside = item({ id: 'file-in', name: 'inside.txt' })
        const outside = item({ id: 'file-out', ancestorIds: ['0', 'folder-b'], parentId: 'folder-b' })
        const page = await searchBox(callOf(clientOf({ search: async () => ({ items: [inside, outside] }) })), 'notes')
        expect(page.items.map((row) => row.fileId)).toEqual(['file-in'])
        expect(page.items[0]).toMatchObject({
            name: 'inside.txt',
            version: 'v1',
            link: 'https://app.box.com/file/file-in'
        })
    })

    test('a shared connection says it does not check each person', async () => {
        const status = await testBoxConnection(callOf(clientOf(), {}, { connectionKind: 'shared' }))
        expect(status.detail).toContain('does not check each person')
        expect(status.detail.toLowerCase()).not.toContain('enforces each')
        expect(JSON.stringify(status)).not.toContain('synthetic-access')
        const reference = await getBoxMetadata(callOf(clientOf(), {}, { connectionKind: 'shared' }), 'file-1')
        expect(reference.permissionNote).toContain('does not check each person')
    })
})

describe('Box read results', () => {
    test('read returns text and a source reference', async () => {
        const result = await readBoxFile(callOf(clientOf()), 'file-1')
        expect(result.text).toBe('hello')
        expect(result.reference).toMatchObject({
            fileId: 'file-1',
            name: 'notes.txt',
            version: 'v1',
            link: 'https://app.box.com/file/file-1'
        })
    })

    test('an unsupported file is an error, not empty text', async () => {
        await expect(
            readBoxFile(callOf(clientOf({ getFile: async () => item({ name: 'picture.png', size: 4 }) })), 'file-1')
        ).rejects.toMatchObject({
            code: 'unsupported'
        })
    })

    test('blank text is unreadable', async () => {
        await expect(readBoxFile(callOf(clientOf({ download: async () => Buffer.from('   ') })), 'file-1')).rejects.toMatchObject({
            code: 'unreadable'
        })
    })
})

describe('Box pagination, refresh, and rate limits', () => {
    test('list follows the folder check and returns the next marker', async () => {
        const page = await listBoxFolder(
            callOf(
                clientOf({
                    listFolder: async (_id, marker) =>
                        marker ? { items: [item({ id: 'file-2', name: 'second.txt' })] } : { items: [item()], nextMarker: 'page-2' }
                })
            ),
            'folder-a'
        )
        expect(page.nextMarker).toBe('page-2')
        expect(page.items).toHaveLength(1)
        const next = await listBoxFolder(
            callOf(clientOf({ listFolder: async () => ({ items: [item({ id: 'file-2', name: 'second.txt' })] }) })),
            'folder-a',
            'page-2'
        )
        expect(next.items[0].fileId).toBe('file-2')
    })

    test('a rate limit is retried and then reported without a secret', async () => {
        let attempts = 0
        const sleeps: number[] = []
        const call = callOf(
            clientOf({
                listFolder: async () => {
                    attempts += 1
                    if (attempts < 3) throw new BoxOperationError('rate_limit', BOX_MESSAGES.rate, { retryable: true, retryAfterMs: 50 })
                    return { items: [item()] }
                }
            }),
            {
                sleep: async (ms) => {
                    sleeps.push(ms)
                }
            }
        )
        const page = await listBoxFolder(call, 'folder-a')
        expect(page.items).toHaveLength(1)
        expect(attempts).toBe(3)
        expect(sleeps).toEqual([50, 50])
        await expect(
            listBoxFolder(
                callOf(clientOf({ listFolder: async () => Promise.reject(new Error('Bearer synthetic-access')) }), {
                    sleep: async () => undefined
                }),
                'folder-a'
            )
        ).rejects.toMatchObject({ code: 'transient' })
    })

    test('exhausted rate limits stay observable', async () => {
        const call = callOf(
            clientOf({
                listFolder: async () => {
                    throw new BoxOperationError('rate_limit', 'Box is rate limiting requests. Try again shortly. bearer synthetic-access')
                }
            })
        )
        await expect(listBoxFolder(call, 'folder-a')).rejects.toMatchObject({ code: 'rate_limit' })
        try {
            await listBoxFolder(call, 'folder-a')
        } catch (error) {
            expect(publicBoxError(error).message).not.toContain('synthetic-access')
        }
    })

    test('token refresh for one credential is shared', async () => {
        let calls = 0
        let release: (value: string) => void = () => undefined
        const gate = new Promise<string>((resolve) => {
            release = resolve
        })
        const first = coordinateTokenRefresh('cred-1', async () => {
            calls += 1
            return gate
        })
        const second = coordinateTokenRefresh('cred-1', async () => {
            calls += 1
            return 'other-result'
        })
        release('shared-result')
        await expect(first).resolves.toBe('shared-result')
        await expect(second).resolves.toBe('shared-result')
        expect(calls).toBe(1)
    })
})

describe('Box ingestion', () => {
    test('unchanged files are not processed again and a missing file is removed', async () => {
        const same = item({ id: 'file-same', version: 'v1', name: 'same.txt' })
        const edited = item({ id: 'file-edited', version: 'v2', etag: '2', name: 'edited.txt' })
        const download = jest.fn(async () => Buffer.from('hello'))
        const result = await ingestBox(callOf(clientOf({ listFolder: async () => ({ items: [same, edited] }), download })), {}, [
            { fileId: 'file-same', version: 'v1' },
            { fileId: 'file-edited', version: 'v1' },
            { fileId: 'file-gone', version: 'v1' }
        ])
        expect(result.deleteIndexed).toBe(true)
        expect(result.counts).toMatchObject({ processed: 1, unchanged: 1, removed: 1, failed: 0 })
        expect(result.removedIds).toEqual(['file-gone'])
        expect(result.outcomes).toEqual([
            { fileId: 'file-same', version: 'v1', outcome: 'unchanged' },
            { fileId: 'file-edited', version: 'v2', outcome: 'processed' }
        ])
        expect(download).toHaveBeenCalledTimes(1)
        expect(download).toHaveBeenCalledWith('file-edited', 'v2')
        expect(result.documents.map((doc) => doc.metadata.boxFileId)).toEqual(['file-edited'])
        expect(result.documents[0].metadata.boxVersion).toBe('v2')
        expect(result.documents[0].metadata.boxAudience).toBe('destination')
        expect(documentsForIndex(result)).toHaveLength(1)
        expect(documentsForIndex(result).boxCounts).toEqual(result.counts)
    })

    test('an unchanged version is not downloaded', async () => {
        const download = jest.fn(async () => Buffer.from('hello'))
        const result = await ingestBox(
            callOf(
                clientOf({
                    listFolder: async () => ({ items: [item({ id: 'file-same', version: 'v1', name: 'same.txt' })] }),
                    download
                })
            ),
            {},
            [{ fileId: 'file-same', version: 'v1' }]
        )
        expect(download).not.toHaveBeenCalled()
        expect(result.counts.processed).toBe(0)
        expect(result.counts.unchanged).toBe(1)
        expect(result.documents).toEqual([])
        expect(result.outcomes).toEqual([{ fileId: 'file-same', version: 'v1', outcome: 'unchanged' }])
    })

    test.each([
        '{}',
        '{"entries":null}',
        '{"entries":[{"id":"file-1"}]}',
        '{"entries":[{"id":"file-1","type":"file","name":"notes.txt"}]}'
    ])('a malformed listing page %s leaves indexed files in place', async (body) => {
        const fetchImpl = jest.fn(async (url: string) => {
            const target = String(url)
            const ok = (text: string) => ({
                ok: true,
                status: 200,
                headers: { get: () => null as string | null },
                text: async () => text,
                arrayBuffer: async () => Buffer.from('')
            })
            if (target.includes('/users/me')) return ok('{"id":"box-user-1"}')
            if (target.includes('/folders/folder-a/items')) return ok(body)
            if (target.includes('/folders/folder-a')) {
                return ok(
                    JSON.stringify({
                        id: 'folder-a',
                        type: 'folder',
                        name: 'Notes',
                        etag: '1',
                        parent: { id: '0' },
                        path_collection: { entries: [{ id: '0' }] }
                    })
                )
            }
            throw new Error('unexpected request')
        })
        const result = await ingestBox(callOf(createBoxHttpClient({ accessToken: 'synthetic-access', fetch: fetchImpl })), {}, [
            { fileId: 'file-kept', version: 'v1' },
            { fileId: 'file-gone', version: 'v1' }
        ])
        expect(result.deleteIndexed).toBe(false)
        expect(result.removedIds).toEqual([])
        expect(result.counts.removed).toBe(0)
        expect(() => documentsForIndex(result)).toThrow(/left in place/)
    })

    test('an explicit empty listing is a finished page', async () => {
        const client = createBoxHttpClient({
            accessToken: 'synthetic-access',
            fetch: async () => ({
                ok: true,
                status: 200,
                headers: { get: () => null },
                text: async () => '{"entries":[]}',
                arrayBuffer: async () => Buffer.from('')
            })
        })
        await expect(client.listFolder('folder-a')).resolves.toEqual({ items: [], nextMarker: undefined })
    })

    test('search follows offset and total count across two pages', async () => {
        const file = (id: string) => ({
            id,
            type: 'file',
            name: `${id}.txt`,
            etag: '1',
            file_version: { id: 'v1' },
            parent: { id: 'folder-a' },
            path_collection: { entries: [{ id: '0' }, { id: 'folder-a' }] }
        })
        const first = Array.from({ length: 100 }, (_, index) => file(`file-${index}`))
        const urls: string[] = []
        const fetchImpl = jest.fn(async (url: string) => {
            const target = String(url)
            urls.push(target)
            const ok = (text: string) => ({
                ok: true,
                status: 200,
                headers: { get: () => null as string | null },
                text: async () => text,
                arrayBuffer: async () => Buffer.from('')
            })
            const parsed = new URL(target)
            if (parsed.pathname === '/2.0/search') {
                const offset = Number(parsed.searchParams.get('offset') || '0')
                const entries = offset === 0 ? first : [file('file-100')]
                return ok(JSON.stringify({ total_count: 101, limit: 100, offset, entries }))
            }
            throw new Error('unexpected request')
        })
        const client = createBoxHttpClient({ accessToken: 'synthetic-access', fetch: fetchImpl })
        const page = await client.search('notes', ['folder-a'])
        expect(page.items).toHaveLength(100)
        expect(page.nextMarker).toBe('100')
        const rest = await client.search('notes', ['folder-a'], page.nextMarker)
        expect(rest.items.map((item) => item.id)).toEqual(['file-100'])
        expect(rest.nextMarker).toBeUndefined()
        const offsets = urls.filter((url) => new URL(url).pathname === '/2.0/search').map((url) => new URL(url).searchParams.get('offset'))
        expect(offsets).toEqual(['0', '100'])
        expect(urls.some((url) => new URL(url).searchParams.get('usemarker') === 'true' && new URL(url).pathname === '/2.0/search')).toBe(
            false
        )
        const blank = createBoxHttpClient({
            accessToken: 'synthetic-access',
            fetch: async () => ({
                ok: true,
                status: 200,
                headers: { get: () => null },
                text: async () => JSON.stringify({ total_count: 101, limit: 100, offset: 0, entries: [] }),
                arrayBuffer: async () => Buffer.from('')
            })
        })
        await expect(blank.search('notes', ['folder-a'])).resolves.toMatchObject({ items: [], nextMarker: '100' })
    })

    test('search advances by the page limit on a short page and an empty page', async () => {
        const file = {
            id: 'file-short',
            type: 'file',
            name: 'short.txt',
            etag: '1',
            file_version: { id: 'v1' },
            parent: { id: 'folder-a' },
            path_collection: { entries: [{ id: '0' }, { id: 'folder-a' }] }
        }
        for (const entries of [[file], []]) {
            const client = createBoxHttpClient({
                accessToken: 'synthetic-access',
                fetch: async () => ({
                    ok: true,
                    status: 200,
                    headers: { get: () => null },
                    text: async () => JSON.stringify({ total_count: 201, limit: 100, offset: 0, entries }),
                    arrayBuffer: async () => Buffer.from('')
                })
            })
            const page = await client.search('notes', ['folder-a'])
            expect(page.nextMarker).toBe('100')
            expect(page.truncated).toBeUndefined()
            expect(page.items).toHaveLength(entries.length)
        }
    })

    test('search accepts only a canonical offset inside the Box range', async () => {
        const fetchImpl = jest.fn(async (url: string) => {
            const offset = new URL(String(url)).searchParams.get('offset')
            const entries =
                offset === '9900'
                    ? Array.from({ length: 100 }, (_, index) => ({
                          id: `near-${index}`,
                          type: 'file',
                          name: `near-${index}.txt`,
                          etag: '1',
                          file_version: { id: 'v1' },
                          parent: { id: 'folder-a' },
                          path_collection: { entries: [{ id: '0' }, { id: 'folder-a' }] }
                      }))
                    : [
                          {
                              id: 'file-cap',
                              type: 'file',
                              name: 'cap.txt',
                              etag: '1',
                              file_version: { id: 'v1' },
                              parent: { id: 'folder-a' },
                              path_collection: { entries: [{ id: '0' }, { id: 'folder-a' }] }
                          }
                      ]
            return {
                ok: true,
                status: 200,
                headers: { get: () => null as string | null },
                text: async () => JSON.stringify({ total_count: 20000, limit: 100, offset: Number(offset), entries }),
                arrayBuffer: async () => Buffer.from('')
            }
        })
        const client = createBoxHttpClient({ accessToken: 'synthetic-access', fetch: fetchImpl })
        for (const token of [
            '-1',
            '01',
            '1.5',
            '1e2',
            '+10',
            ' 10',
            '10 ',
            '',
            '10001',
            '9007199254740993',
            '9999999999999999999',
            '0;drop',
            '100&limit=1',
            '0 OR 1'
        ]) {
            await expect(client.search('notes', ['folder-a'], token)).rejects.toMatchObject({ code: 'bad_input' })
        }
        expect(fetchImpl).not.toHaveBeenCalled()
        const atCap = await client.search('notes', ['folder-a'], '10000')
        expect(atCap.items.map((item) => item.id)).toEqual(['file-cap'])
        expect(atCap.nextMarker).toBeUndefined()
        expect(atCap.truncated).toBe(true)
        const nearCap = await client.search('notes', ['folder-a'], '9900')
        expect(nearCap.items).toHaveLength(100)
        expect(nearCap.nextMarker).toBe('10000')
        expect(fetchImpl).toHaveBeenCalledTimes(2)
    })

    test('search rejects a malformed response offset', async () => {
        const page = (body: Record<string, unknown>) =>
            createBoxHttpClient({
                accessToken: 'synthetic-access',
                fetch: async () => ({
                    ok: true,
                    status: 200,
                    headers: { get: () => null },
                    text: async () => JSON.stringify({ total_count: 301, limit: 100, entries: [], ...body }),
                    arrayBuffer: async () => Buffer.from('')
                })
            })
        await expect(page({}).search('notes', ['folder-a'])).rejects.toMatchObject({ code: 'scan_incomplete' })
        await expect(page({ offset: '0' }).search('notes', ['folder-a'])).rejects.toMatchObject({ code: 'scan_incomplete' })
        await expect(page({ offset: -1 }).search('notes', ['folder-a'])).rejects.toMatchObject({ code: 'scan_incomplete' })
        await expect(page({ offset: 1.5 }).search('notes', ['folder-a'])).rejects.toMatchObject({ code: 'scan_incomplete' })
        await expect(page({ offset: 10001 }).search('notes', ['folder-a'])).rejects.toMatchObject({ code: 'scan_incomplete' })
        await expect(page({ offset: 0 }).search('notes', ['folder-a'], '100')).rejects.toMatchObject({ code: 'scan_incomplete' })
        const advanced = await page({ offset: 100 }).search('notes', ['folder-a'], '100')
        expect(advanced.nextMarker).toBe('200')
        expect(advanced.truncated).toBeUndefined()
    })

    test('a complete listing keeps a file, a folder, and a web link', async () => {
        const fetchImpl = jest.fn(async (url: string) => {
            const target = String(url)
            const ok = (text: string) => ({
                ok: true,
                status: 200,
                headers: { get: () => null as string | null },
                text: async () => text,
                arrayBuffer: async () => Buffer.from('')
            })
            if (target.includes('/users/me')) return ok('{"id":"box-user-1"}')
            if (target.includes('/folders/folder-a/items')) {
                return ok(
                    JSON.stringify({
                        entries: [
                            {
                                id: 'file-1',
                                type: 'file',
                                name: 'notes.txt',
                                etag: '1',
                                file_version: { id: 'v1' },
                                parent: { id: 'folder-a' },
                                path_collection: { entries: [{ id: '0' }, { id: 'folder-a' }] }
                            },
                            {
                                id: 'folder-child',
                                type: 'folder',
                                name: 'Notes',
                                parent: { id: 'folder-a' },
                                path_collection: { entries: [{ id: '0' }, { id: 'folder-a' }] }
                            },
                            {
                                id: 'link-1',
                                type: 'web_link',
                                name: 'bookmark',
                                parent: { id: 'folder-a' },
                                path_collection: { entries: [{ id: '0' }, { id: 'folder-a' }] }
                            }
                        ]
                    })
                )
            }
            if (target.includes('/folders/folder-a')) {
                return ok(
                    JSON.stringify({
                        id: 'folder-a',
                        type: 'folder',
                        name: 'Allowed',
                        etag: '1',
                        parent: { id: '0' },
                        path_collection: { entries: [{ id: '0' }] }
                    })
                )
            }
            throw new Error('unexpected request')
        })
        const listed = await listBoxFolder(callOf(createBoxHttpClient({ accessToken: 'synthetic-access', fetch: fetchImpl })), 'folder-a')
        expect(listed.items.map((entry) => entry.fileId)).toEqual(['file-1', 'folder-child'])
        expect(JSON.stringify(listed)).not.toContain('link-1')
    })

    test('a deficient selected file leaves indexed files in place', async () => {
        const fetchImpl = jest.fn(async (url: string) => {
            const target = String(url)
            const ok = (text: string) => ({
                ok: true,
                status: 200,
                headers: { get: () => null as string | null },
                text: async () => text,
                arrayBuffer: async () => Buffer.from('')
            })
            if (target.includes('/users/me')) return ok('{"id":"box-user-1"}')
            if (target.includes('/files/file-kept')) return ok('{"id":"file-kept"}')
            throw new Error('unexpected request')
        })
        const result = await ingestBox(
            callOf(createBoxHttpClient({ accessToken: 'synthetic-access', fetch: fetchImpl })),
            { fileIds: ['file-kept'] },
            [
                { fileId: 'file-kept', version: 'v1' },
                { fileId: 'file-gone', version: 'v1' }
            ]
        )
        expect(result.deleteIndexed).toBe(false)
        expect(result.removedIds).toEqual([])
        expect(() => documentsForIndex(result)).toThrow(/left in place/)
    })

    test('a deficient root folder leaves indexed files in place', async () => {
        const fetchImpl = jest.fn(async (url: string) => {
            const target = String(url)
            const ok = (text: string) => ({
                ok: true,
                status: 200,
                headers: { get: () => null as string | null },
                text: async () => text,
                arrayBuffer: async () => Buffer.from('')
            })
            if (target.includes('/users/me')) return ok('{"id":"box-user-1"}')
            if (new URL(target).pathname === '/2.0/folders/0') return ok('{"id":"0"}')
            throw new Error('unexpected request')
        })
        const result = await ingestBox(
            callOf(createBoxHttpClient({ accessToken: 'synthetic-access', fetch: fetchImpl }), {}, { folderIds: ['0'] }),
            {},
            [{ fileId: 'file-kept', version: 'v1' }]
        )
        expect(result.deleteIndexed).toBe(false)
        expect(result.removedIds).toEqual([])
        expect(() => documentsForIndex(result)).toThrow(/left in place/)
    })

    test('a valid root folder can be ingested', async () => {
        const fetchImpl = jest.fn(async (url: string) => {
            const target = String(url)
            const ok = (text: string) => ({
                ok: true,
                status: 200,
                headers: { get: () => null as string | null },
                text: async () => text,
                arrayBuffer: async () => Buffer.from('')
            })
            if (target.includes('/users/me')) return ok('{"id":"box-user-1"}')
            if (target.includes('/files/file-root/content')) {
                const bytes = Buffer.from('hello')
                return {
                    ok: true,
                    status: 200,
                    headers: { get: () => null as string | null },
                    text: async () => 'hello',
                    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
                }
            }
            if (target.includes('/files/file-root')) {
                return ok(
                    JSON.stringify({
                        id: 'file-root',
                        type: 'file',
                        name: 'notes.txt',
                        etag: '1',
                        size: 5,
                        sha1: sha1('hello'),
                        file_version: { id: 'v1' },
                        parent: { id: '0' },
                        path_collection: { entries: [{ id: '0' }] }
                    })
                )
            }
            if (target.includes('/folders/0/items')) {
                return ok(
                    JSON.stringify({
                        entries: [
                            {
                                id: 'file-root',
                                type: 'file',
                                name: 'notes.txt',
                                etag: '1',
                                size: 5,
                                sha1: sha1('hello'),
                                file_version: { id: 'v1' },
                                parent: { id: '0' },
                                path_collection: { entries: [{ id: '0' }] }
                            }
                        ]
                    })
                )
            }
            if (new URL(target).pathname === '/2.0/folders/0') {
                return ok(JSON.stringify({ id: '0', type: 'folder', name: 'All Files', path_collection: { entries: [] } }))
            }
            if (target.includes('/files/file-root/content')) return ok('')
            throw new Error(`unexpected request ${target}`)
        })
        const result = await ingestBox(
            callOf(createBoxHttpClient({ accessToken: 'synthetic-access', fetch: fetchImpl }), {}, { folderIds: ['0'] }),
            {},
            [{ fileId: 'file-old', version: 'v1' }]
        )
        expect(result.deleteIndexed).toBe(true)
        expect(result.outcomes.map((row) => row.fileId)).toEqual(['file-root'])
        expect(result.removedIds).toEqual(['file-old'])
    })

    test('a selected file that is gone is not counted as processed', async () => {
        const result = await ingestBox(
            callOf(
                clientOf({
                    getFile: async () => {
                        throw new BoxOperationError('not_found', BOX_MESSAGES.missing)
                    }
                })
            ),
            { fileIds: ['file-gap'] },
            [{ fileId: 'file-gap', version: 'v1' }]
        )
        expect(result.counts.processed).toBe(0)
        expect(result.documents).toEqual([])
        expect(result.removedIds).toContain('file-gap')
    })

    test('a selected file that is no longer a supported type is skipped', async () => {
        const result = await ingestBox(
            callOf(
                clientOf({
                    getFile: async () => item({ id: 'file-gap', name: 'notes.bin', size: 4, version: 'v2' })
                })
            ),
            { fileIds: ['file-gap'] },
            [{ fileId: 'file-gap', version: 'v1' }]
        )
        expect(result.counts.processed).toBe(0)
        expect(result.counts.skipped).toBe(1)
        expect(result.counts.removed).toBe(0)
        expect(result.documents).toEqual([])
    })

    test('a selected file that grows past the size limit is skipped and kept', async () => {
        const result = await ingestBox(
            callOf(
                clientOf({
                    getFile: async () => item({ id: 'file-gap', name: 'notes.txt', size: 5000, version: 'v2' })
                })
            ),
            { fileIds: ['file-gap'] },
            [{ fileId: 'file-gap', version: 'v1' }]
        )
        expect(result.counts.processed).toBe(0)
        expect(result.counts.skipped).toBe(1)
        expect(result.counts.removed).toBe(0)
        expect(result.removedIds).toEqual([])
    })

    test('a failed later page does not remove indexed files', async () => {
        let calls = 0
        const result = await ingestBox(
            callOf(
                clientOf({
                    listFolder: async () => {
                        calls += 1
                        if (calls === 1) return { items: [item({ id: 'file-kept' })], nextMarker: 'page-2' }
                        throw new BoxOperationError('access_denied', BOX_MESSAGES.access)
                    }
                })
            ),
            {},
            [
                { fileId: 'file-kept', version: 'v1' },
                { fileId: 'file-gone', version: 'v1' }
            ]
        )
        expect(result.deleteIndexed).toBe(false)
        expect(result.removedIds).toEqual([])
        expect(result.counts.removed).toBe(0)
        expect(() => documentsForIndex(result)).toThrow(/left in place/)
    })

    test('an encrypted file does not remove a sibling that left the folder', async () => {
        const secret = item({ id: 'file-secret', name: 'secret.txt', version: 'v2' })
        const kept = item({ id: 'file-kept', name: 'kept.txt', version: 'v1' })
        const result = await ingestBox(
            callOf(
                clientOf({
                    listFolder: async () => ({ items: [kept, secret] }),
                    download: async (id: string) => {
                        if (id === 'file-secret') throw new BoxOperationError('encrypted', BOX_MESSAGES.encrypted)
                        return Buffer.from('hello')
                    }
                })
            ),
            {},
            [
                { fileId: 'file-kept', version: 'v1' },
                { fileId: 'file-secret', version: 'v1' },
                { fileId: 'file-gone', version: 'v1' }
            ]
        )
        expect(result.deleteIndexed).toBe(false)
        expect(result.removedIds).toEqual([])
        expect(result.counts.failed).toBe(1)
        expect(result.failures[0]).toMatchObject({ fileId: 'file-secret', code: 'encrypted' })
        expect(() => documentsForIndex(result)).toThrow(/left in place/)
    })

    test('hitting the file cap is an incomplete scan', async () => {
        const result = await ingestBox(
            callOf(
                clientOf({
                    listFolder: async () => ({
                        items: [item({ id: 'file-1' }), item({ id: 'file-2', name: 'two.txt' })]
                    })
                })
            ),
            { maxFiles: 1 },
            [{ fileId: 'file-2', version: 'v1' }]
        )
        expect(result.deleteIndexed).toBe(false)
        expect(result.removedIds).toEqual([])
    })

    test('a complete empty folder removes files that were in scope', async () => {
        const result = await ingestBox(callOf(clientOf()), {}, [{ fileId: 'file-1', version: 'v1' }])
        expect(result.deleteIndexed).toBe(true)
        expect(result.removedIds).toEqual(['file-1'])
        expect(result.documents).toEqual([])
    })

    test('a missing folder does not look like an empty collection', async () => {
        await expect(
            ingestBox(
                callOf(clientOf({ getFolder: async () => Promise.reject(new BoxOperationError('not_found', BOX_MESSAGES.missing)) })),
                {},
                [{ fileId: 'file-1', version: 'v1' }]
            )
        ).rejects.toMatchObject({ code: 'not_found' })
    })

    test('an unsupported file is skipped instead of returned as empty text', async () => {
        const result = await ingestBox(
            callOf(
                clientOf({
                    listFolder: async () => ({
                        items: [item(), item({ id: 'file-pic', name: 'picture.png', size: 8 })]
                    })
                })
            ),
            {},
            []
        )
        expect(result.deleteIndexed).toBe(true)
        expect(result.counts.skipped).toBe(1)
        expect(result.documents).toHaveLength(1)
        expect(result.documents[0].pageContent).toBe('hello')
    })
})

describe('Box writes', () => {
    test('writes stay off until they are enabled', async () => {
        const uploadNew = jest.fn()
        await expect(
            createBoxFile(callOf(clientOf({ uploadNew })), { folderId: 'folder-a', name: 'new.txt', bytes: Buffer.from('hello') })
        ).rejects.toMatchObject({ code: 'write_disabled' })
        expect(uploadNew).not.toHaveBeenCalled()
        expect(enabledBoxActions(false, ['search', 'uploadNew', 'uploadVersion'])).toEqual(['search'])
        expect(enabledBoxActions(true, ['uploadNew', 'readContent'])).toEqual(['uploadNew', 'readContent'])
        expect(enabledBoxActions(false, [])).toEqual([])
        expect(enabledBoxActions(true, [])).toEqual([])
        expect(enabledBoxActions(false, undefined)).toEqual(['search', 'listFolder', 'getMetadata', 'readContent'])
        expect(enabledBoxActions(true, undefined)).toEqual(['search', 'listFolder', 'getMetadata', 'readContent'])
        expect(selectedActions([])).toEqual([])
        expect(selectedActions('[]')).toEqual([])
        expect(selectedActions(undefined)).toBeUndefined()
    })

    test('an explicit empty file type list skips every file and keeps indexed files', async () => {
        const listed = item({ id: 'file-1', name: 'notes.txt', version: 'v1' })
        const empty = await ingestBox(
            callOf(
                clientOf({
                    listFolder: async () => ({ items: [listed] })
                }),
                { extensions: [] }
            ),
            {},
            [{ fileId: 'file-1', version: 'v1' }]
        )
        expect(empty.counts.processed).toBe(0)
        expect(empty.counts.skipped).toBe(1)
        expect(empty.counts.removed).toBe(0)
        expect(empty.removedIds).toEqual([])
        const defaults = await ingestBox(
            callOf(
                clientOf({
                    listFolder: async () => ({ items: [listed] })
                })
            ),
            {},
            []
        )
        expect(defaults.counts.processed).toBe(1)
        expect(defaults.counts.skipped).toBe(0)
        expect(defaults.counts.removed).toBe(0)
    })

    test('a matching file name does not replace the existing file', async () => {
        const uploadNew = jest.fn()
        const existing = item({ id: 'file-existing', name: 'new.txt' })
        await expect(
            createBoxFile(callOf(clientOf({ uploadNew, findByName: async () => existing }), {}, { allowWrites: true }), {
                folderId: 'folder-a',
                name: 'new.txt',
                bytes: Buffer.from('hello')
            })
        ).rejects.toMatchObject({
            code: 'conflict',
            audit: { action: 'upload', targetId: 'file-existing', outcome: 'conflict', identity: 'box-user-1' }
        })
        expect(uploadNew).not.toHaveBeenCalled()
    })

    test('an uncertain upload is reconciled once and is not sent again when the file is already there', async () => {
        let uploads = 0
        const bytes = Buffer.from('hello')
        const created = item({ id: 'file-new', name: 'new.txt', sha1: sha1('hello'), size: bytes.length, version: 'v1' })
        const result = await createBoxFile(
            callOf(
                clientOf({
                    uploadNew: async () => {
                        uploads += 1
                        throw new BoxOperationError('transient', BOX_MESSAGES.transient, { uncertain: true })
                    },
                    findByName: async () => (uploads ? created : null)
                }),
                {},
                { allowWrites: true }
            ),
            { folderId: 'folder-a', name: 'new.txt', bytes }
        )
        expect(uploads).toBe(1)
        expect(result.audit.outcome).toBe('reconciled')
        expect(result.reference).toMatchObject({ fileId: 'file-new', version: 'v1', link: 'https://app.box.com/file/file-new' })
        expect(JSON.stringify(result)).not.toContain('hello')
    })

    test('an uncertain upload is tried once more when the file is still missing', async () => {
        let uploads = 0
        const created = item({ id: 'file-new', name: 'new.txt', version: 'v9' })
        const result = await createBoxFile(
            callOf(
                clientOf({
                    uploadNew: async () => {
                        uploads += 1
                        if (uploads === 1) throw new BoxOperationError('transient', BOX_MESSAGES.transient, { uncertain: true })
                        return created
                    }
                }),
                {},
                { allowWrites: true }
            ),
            { folderId: 'folder-a', name: 'new.txt', bytes: Buffer.from('hello') }
        )
        expect(uploads).toBe(2)
        expect(result.reference.version).toBe('v9')
    })

    test('a second uncertain upload is not sent a third time', async () => {
        let uploads = 0
        await expect(
            createBoxFile(
                callOf(
                    clientOf({
                        uploadNew: async () => {
                            uploads += 1
                            throw new BoxOperationError('transient', BOX_MESSAGES.transient, { uncertain: true })
                        }
                    }),
                    {},
                    { allowWrites: true }
                ),
                { folderId: 'folder-a', name: 'new.txt', bytes: Buffer.from('hello') }
            )
        ).rejects.toMatchObject({ code: 'uncertain' })
        expect(uploads).toBe(2)
    })

    test('a version conflict is returned and no extra version is uploaded', async () => {
        let uploads = 0
        await expect(
            updateBoxFile(
                callOf(
                    clientOf({
                        uploadVersion: async () => {
                            uploads += 1
                            throw new BoxOperationError('conflict', BOX_MESSAGES.versionConflict)
                        }
                    }),
                    {},
                    { allowWrites: true }
                ),
                { fileId: 'file-1', bytes: Buffer.from('updated') }
            )
        ).rejects.toMatchObject({
            code: 'conflict',
            audit: { action: 'upload_version', outcome: 'conflict', identity: 'box-user-1', targetId: 'file-1' }
        })
        expect(uploads).toBe(1)
    })

    test('an uncertain version upload reuses the version that landed', async () => {
        let uploads = 0
        const bytes = Buffer.from('updated')
        const landed = item({ etag: '2', version: 'v2', sha1: sha1('updated'), size: bytes.length })
        const result = await updateBoxFile(
            callOf(
                clientOf({
                    uploadVersion: async () => {
                        uploads += 1
                        throw new BoxOperationError('transient', BOX_MESSAGES.transient, { uncertain: true })
                    },
                    getFile: async () => (uploads ? landed : item())
                }),
                {},
                { allowWrites: true }
            ),
            { fileId: 'file-1', bytes }
        )
        expect(uploads).toBe(1)
        expect(result.reference.version).toBe('v2')
        expect(result.audit.outcome).toBe('reconciled')
        expect(JSON.stringify(result.audit)).not.toContain('updated')
    })

    test('a folder that moves is not uploaded into', async () => {
        const inside = item({ id: 'folder-child', type: 'folder', name: 'Nested', parentId: 'folder-a', ancestorIds: ['0', 'folder-a'] })
        const outside = item({
            id: 'folder-child',
            type: 'folder',
            name: 'Nested',
            parentId: 'folder-b',
            ancestorIds: ['0', 'folder-b']
        })
        let reads = 0
        const uploadNew = jest.fn()
        await expect(
            createBoxFile(
                callOf(
                    clientOf({
                        getFolder: async () => {
                            reads += 1
                            return reads === 1 ? inside : outside
                        },
                        uploadNew
                    }),
                    {},
                    { allowWrites: true }
                ),
                { folderId: 'folder-child', name: 'new.txt', bytes: Buffer.from('hello') }
            )
        ).rejects.toMatchObject({ code: 'outside_boundary' })
        expect(uploadNew).not.toHaveBeenCalled()
    })

    test('a subfolder id is refused before the upload', async () => {
        const uploadNew = jest.fn()
        const getFolder = jest.fn()
        await expect(
            createBoxFile(callOf(clientOf({ uploadNew, getFolder }), {}, { allowWrites: true, folderIds: ['folder-a'] }), {
                folderId: 'folder-child',
                name: 'new.txt',
                bytes: Buffer.from('hello')
            })
        ).rejects.toMatchObject({ code: 'outside_boundary' })
        expect(uploadNew).not.toHaveBeenCalled()
        expect(getFolder).not.toHaveBeenCalled()
    })

    test('a file that moves is not given another version', async () => {
        const inside = item({ id: 'file-1', etag: '1', ancestorIds: ['0', 'folder-a'], parentId: 'folder-a' })
        const outside = item({ id: 'file-1', etag: '1', ancestorIds: ['0', 'folder-b'], parentId: 'folder-b' })
        let reads = 0
        const uploadVersion = jest.fn()
        await expect(
            updateBoxFile(
                callOf(
                    clientOf({
                        getFile: async () => {
                            reads += 1
                            return reads === 1 ? inside : outside
                        },
                        uploadVersion
                    }),
                    {},
                    { allowWrites: true }
                ),
                { fileId: 'file-1', bytes: Buffer.from('updated') }
            )
        ).rejects.toMatchObject({ code: 'outside_boundary' })
        expect(uploadVersion).not.toHaveBeenCalled()
    })

    test('a move during a version upload is rejected with the etag precondition', async () => {
        const uploadVersion = jest.fn(async (input: { etag: string }) => {
            expect(input.etag).toBe('1')
            throw new BoxOperationError('conflict', BOX_MESSAGES.versionConflict)
        })
        await expect(
            updateBoxFile(callOf(clientOf({ uploadVersion }), {}, { allowWrites: true }), {
                fileId: 'file-1',
                bytes: Buffer.from('updated')
            })
        ).rejects.toMatchObject({ code: 'conflict' })
        expect(uploadVersion).toHaveBeenCalledTimes(1)
    })

    test('a version upload that returns a moved file is not accepted', async () => {
        const uploadVersion = jest.fn(async (input: { etag: string }) => {
            expect(input.etag).toBe('1')
            return item({ id: 'file-1', etag: '1', parentId: 'folder-b', ancestorIds: ['0', 'folder-b'] })
        })
        await expect(
            updateBoxFile(callOf(clientOf({ uploadVersion }), {}, { allowWrites: true }), {
                fileId: 'file-1',
                bytes: Buffer.from('updated')
            })
        ).rejects.toMatchObject({ code: 'outside_boundary' })
        expect(uploadVersion).toHaveBeenCalledTimes(1)
    })
})

describe('Box HTTP errors', () => {
    test('list and search drop web links and other non-file types', async () => {
        const entries = [
            item({ id: 'file-1', type: 'file', name: 'notes.txt' }),
            item({ id: 'folder-child', type: 'folder', name: 'Notes', parentId: 'folder-a', ancestorIds: ['0', 'folder-a'] }),
            item({ id: 'link-1', type: 'web_link', name: 'bookmark' }),
            item({ id: 'comment-1', type: 'comment', name: 'aside' })
        ]
        const call = callOf(
            clientOf({
                getFolder: async () => item({ id: 'folder-a', type: 'folder', name: 'Allowed', ancestorIds: ['0'] }),
                listFolder: async () => ({ items: entries }),
                search: async () => ({ items: entries })
            })
        )
        const listed = await listBoxFolder(call, 'folder-a')
        const found = await searchBox(call, 'notes')
        expect(listed.items.map((entry) => entry.fileId)).toEqual(['file-1', 'folder-child'])
        expect(found.items.map((entry) => entry.fileId)).toEqual(['file-1', 'folder-child'])
        expect(listed.items.map((entry) => entry.link)).toEqual([
            'https://app.box.com/file/file-1',
            'https://app.box.com/folder/folder-child'
        ])
        expect(JSON.stringify({ listed, found })).not.toContain('link-1')
        expect(JSON.stringify({ listed, found })).not.toContain('comment-1')
    })

    test('auth and rate-limit bodies do not leak into the error', async () => {
        const fetchImpl = jest.fn(async (url: string) => {
            if (String(url).includes('/users/me')) {
                return {
                    ok: false,
                    status: 401,
                    headers: { get: () => null },
                    text: async () => '{"access_token":"synthetic-access","code":"unauthorized"}',
                    arrayBuffer: async () => Buffer.from('')
                }
            }
            return {
                ok: false,
                status: 429,
                headers: { get: (name: string) => (name.toLowerCase() === 'retry-after' ? '1' : null) },
                text: async () => 'Bearer synthetic-access',
                arrayBuffer: async () => Buffer.from('')
            }
        })
        const client = createBoxHttpClient({ accessToken: 'synthetic-access', fetch: fetchImpl })
        await expect(client.currentUser()).rejects.toMatchObject({ code: 'auth_failure' })
        try {
            await client.currentUser()
        } catch (error) {
            expect(publicBoxError(error).message).not.toContain('synthetic-access')
            expect(JSON.stringify(publicBoxError(error))).not.toContain('synthetic-access')
        }
        expect(redactSecrets('bearer synthetic-access')).not.toContain('synthetic-access')
    })

    test('a new upload sends the file to the upload host and returns the reference fields', async () => {
        const fetchImpl = jest.fn(async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: Buffer }) => {
            if (String(url).includes('/users/me')) {
                return {
                    ok: true,
                    status: 200,
                    headers: { get: () => null },
                    text: async () => '{"id":"box-user-1"}',
                    arrayBuffer: async () => Buffer.from('')
                }
            }
            if (String(url).includes('/folders/folder-a/items')) {
                return {
                    ok: true,
                    status: 200,
                    headers: { get: () => null },
                    text: async () => '{"entries":[]}',
                    arrayBuffer: async () => Buffer.from('')
                }
            }
            if (String(url).includes('/folders/folder-a')) {
                return {
                    ok: true,
                    status: 200,
                    headers: { get: () => null },
                    text: async () =>
                        JSON.stringify({
                            id: 'folder-a',
                            type: 'folder',
                            name: 'Notes',
                            etag: '1',
                            parent: { id: '0' },
                            path_collection: { entries: [{ id: '0' }] }
                        }),
                    arrayBuffer: async () => Buffer.from('')
                }
            }
            expect(String(url)).toContain('https://upload.box.com/api/2.0/files/content')
            expect(init?.headers?.Authorization).toBe('Bearer synthetic-access')
            expect(init?.body?.includes(Buffer.from('synthetic-access'))).toBe(false)
            return {
                ok: true,
                status: 201,
                headers: { get: () => null },
                text: async () =>
                    JSON.stringify({
                        entries: [
                            {
                                id: 'file-new',
                                type: 'file',
                                name: 'new.txt',
                                etag: '1',
                                sha1: sha1('hello'),
                                size: 5,
                                file_version: { id: 'v1' },
                                parent: { id: 'folder-a' },
                                path_collection: { entries: [{ id: '0' }, { id: 'folder-a' }] }
                            }
                        ]
                    }),
                arrayBuffer: async () => Buffer.from('')
            }
        })
        const client = createBoxHttpClient({ accessToken: 'synthetic-access', fetch: fetchImpl })
        const created = await client.uploadNew({ folderId: 'folder-a', name: 'new.txt', bytes: Buffer.from('hello') })
        expect(created).toMatchObject({ id: 'file-new', version: 'v1', parentId: 'folder-a' })
        expect(created.ancestorIds).toContain('folder-a')
    })

    test.each([
        ['new', 'read'],
        ['new', 'json'],
        ['new', 'empty-object'],
        ['new', 'empty-entries'],
        ['new', 'id-only'],
        ['version', 'read'],
        ['version', 'json'],
        ['version', 'empty-object'],
        ['version', 'empty-entries'],
        ['version', 'id-only']
    ] as const)('a %s upload with a %s failure is uncertain and reconciled', async (kind, failure) => {
        const bad = {
            ok: true,
            status: 201,
            headers: { get: () => null as string | null },
            text: async () => {
                if (failure === 'read') throw new Error('truncated')
                if (failure === 'empty-object') return '{}'
                if (failure === 'empty-entries') return '{"entries":[]}'
                if (failure === 'id-only') return '{"entries":[{"id":"file-1"}]}'
                return '{'
            },
            arrayBuffer: async () => Buffer.from('')
        }
        const direct = createBoxHttpClient({ accessToken: 'synthetic-access', fetch: async () => bad })
        const directCall =
            kind === 'new'
                ? direct.uploadNew({ folderId: 'folder-a', name: 'new.txt', bytes: Buffer.from('hello') })
                : direct.uploadVersion({ fileId: 'file-1', bytes: Buffer.from('hello'), etag: '1' })
        await expect(directCall).rejects.toMatchObject({ code: 'transient', uncertain: true })
        try {
            await (kind === 'new'
                ? direct.uploadNew({ folderId: 'folder-a', name: 'new.txt', bytes: Buffer.from('hello') })
                : direct.uploadVersion({ fileId: 'file-1', bytes: Buffer.from('hello'), etag: '1' }))
        } catch (error) {
            expect(JSON.stringify(publicBoxError(error))).not.toContain('entries')
            expect(JSON.stringify(publicBoxError(error))).not.toContain('truncated')
        }

        let posts = 0
        let lists = 0
        let fileReads = 0
        const fetchImpl = jest.fn(async (url: string) => {
            const target = String(url)
            const ok = (body: string) => ({
                ok: true,
                status: 200,
                headers: { get: () => null as string | null },
                text: async () => body,
                arrayBuffer: async () => Buffer.from('')
            })
            if (target.includes('/users/me')) return ok('{"id":"box-user-1"}')
            if (target.includes('/folders/folder-a/items')) {
                lists += 1
                const landed = lists > 1
                return ok(
                    JSON.stringify({
                        entries: landed
                            ? [
                                  {
                                      id: 'file-new',
                                      type: 'file',
                                      name: 'new.txt',
                                      etag: '1',
                                      size: 5,
                                      sha1: sha1('hello'),
                                      file_version: { id: 'v1' },
                                      parent: { id: 'folder-a' },
                                      path_collection: { entries: [{ id: '0' }, { id: 'folder-a' }] }
                                  }
                              ]
                            : []
                    })
                )
            }
            if (target.includes('/folders/folder-a')) {
                return ok(
                    JSON.stringify({
                        id: 'folder-a',
                        type: 'folder',
                        name: 'Notes',
                        etag: '1',
                        parent: { id: '0' },
                        path_collection: { entries: [{ id: '0' }] }
                    })
                )
            }
            const parsed = new URL(target)
            if (parsed.hostname === 'api.box.com' && parsed.pathname === '/2.0/files/file-1') {
                fileReads += 1
                const etag = fileReads < 3 ? '1' : '2'
                return ok(
                    JSON.stringify({
                        id: 'file-1',
                        type: 'file',
                        name: 'notes.txt',
                        etag,
                        size: 5,
                        sha1: sha1('hello'),
                        file_version: { id: etag === '1' ? 'v1' : 'v2' },
                        parent: { id: 'folder-a' },
                        path_collection: { entries: [{ id: '0' }, { id: 'folder-a' }] }
                    })
                )
            }
            posts += 1
            return bad
        })
        const client = createBoxHttpClient({ accessToken: 'synthetic-access', fetch: fetchImpl })
        const call = callOf(client, {}, { allowWrites: true })
        const result =
            kind === 'new'
                ? await createBoxFile(call, { folderId: 'folder-a', name: 'new.txt', bytes: Buffer.from('hello') })
                : await updateBoxFile(call, { fileId: 'file-1', bytes: Buffer.from('hello') })
        expect(posts).toBe(1)
        expect(result.audit.outcome).toBe('reconciled')
    })

    test.each(['new', 'version'] as const)('a same-size %s upload without a digest is not treated as landed', async (kind) => {
        let posts = 0
        let lists = 0
        let fileReads = 0
        const fetchImpl = jest.fn(async (url: string) => {
            const target = String(url)
            const ok = (body: string, status = 200) => ({
                ok: status >= 200 && status < 300,
                status,
                headers: { get: () => null as string | null },
                text: async () => body,
                arrayBuffer: async () => Buffer.from('')
            })
            if (target.includes('/users/me')) return ok('{"id":"box-user-1"}')
            if (target.includes('/folders/folder-a/items')) {
                lists += 1
                return ok(
                    JSON.stringify({
                        entries:
                            lists > 1
                                ? [
                                      {
                                          id: 'file-new',
                                          type: 'file',
                                          name: 'new.txt',
                                          etag: '1',
                                          size: 5,
                                          sha1: '',
                                          file_version: { id: 'v1' },
                                          parent: { id: 'folder-a' },
                                          path_collection: { entries: [{ id: '0' }, { id: 'folder-a' }] }
                                      }
                                  ]
                                : []
                    })
                )
            }
            if (target.includes('/folders/folder-a')) {
                return ok(
                    JSON.stringify({
                        id: 'folder-a',
                        type: 'folder',
                        name: 'Notes',
                        etag: '1',
                        parent: { id: '0' },
                        path_collection: { entries: [{ id: '0' }] }
                    })
                )
            }
            if (new URL(target).hostname === 'api.box.com' && new URL(target).pathname === '/2.0/files/file-1') {
                fileReads += 1
                const etag = fileReads < 3 ? '1' : '2'
                return ok(
                    JSON.stringify({
                        id: 'file-1',
                        type: 'file',
                        name: 'notes.txt',
                        etag,
                        size: 5,
                        sha1: etag === '1' ? sha1('hello') : '',
                        file_version: { id: etag === '1' ? 'v1' : 'v2' },
                        parent: { id: 'folder-a' },
                        path_collection: { entries: [{ id: '0' }, { id: 'folder-a' }] }
                    })
                )
            }
            posts += 1
            return ok('{', 201)
        })
        const call = callOf(createBoxHttpClient({ accessToken: 'synthetic-access', fetch: fetchImpl }), {}, { allowWrites: true })
        const pending =
            kind === 'new'
                ? createBoxFile(call, { folderId: 'folder-a', name: 'new.txt', bytes: Buffer.from('hello') })
                : updateBoxFile(call, { fileId: 'file-1', bytes: Buffer.from('hello') })
        await expect(pending).rejects.toMatchObject({ code: 'conflict' })
        expect(posts).toBe(1)
    })

    test.each([
        ['new', 'upper'],
        ['new', 'absent'],
        ['new', 'different'],
        ['version', 'upper'],
        ['version', 'absent'],
        ['version', 'different']
    ] as const)('a %s upload with a %s digest is reconciled only on a match', async (kind, digest) => {
        const hello = sha1('hello')
        const presented = digest === 'upper' ? ` ${hello.toUpperCase()} ` : digest === 'absent' ? '' : sha1('other')
        let posts = 0
        let lists = 0
        let fileReads = 0
        const fetchImpl = jest.fn(async (url: string) => {
            const target = String(url)
            const ok = (body: string, status = 200) => ({
                ok: status >= 200 && status < 300,
                status,
                headers: { get: () => null as string | null },
                text: async () => body,
                arrayBuffer: async () => Buffer.from('')
            })
            if (target.includes('/users/me')) return ok('{"id":"box-user-1"}')
            if (target.includes('/folders/folder-a/items')) {
                lists += 1
                return ok(
                    JSON.stringify({
                        entries:
                            lists > 1
                                ? [
                                      {
                                          id: 'file-new',
                                          type: 'file',
                                          name: 'new.txt',
                                          etag: '1',
                                          size: 5,
                                          sha1: presented,
                                          file_version: { id: 'v1' },
                                          parent: { id: 'folder-a' },
                                          path_collection: { entries: [{ id: '0' }, { id: 'folder-a' }] }
                                      }
                                  ]
                                : []
                    })
                )
            }
            if (target.includes('/folders/folder-a')) {
                return ok(
                    JSON.stringify({
                        id: 'folder-a',
                        type: 'folder',
                        name: 'Notes',
                        etag: '1',
                        parent: { id: '0' },
                        path_collection: { entries: [{ id: '0' }] }
                    })
                )
            }
            const parsed = new URL(target)
            if (parsed.hostname === 'api.box.com' && parsed.pathname === '/2.0/files/file-1') {
                fileReads += 1
                const etag = fileReads < 3 ? '1' : '2'
                return ok(
                    JSON.stringify({
                        id: 'file-1',
                        type: 'file',
                        name: 'notes.txt',
                        etag,
                        size: 5,
                        sha1: etag === '1' ? hello : presented,
                        file_version: { id: etag === '1' ? 'v1' : 'v2' },
                        parent: { id: 'folder-a' },
                        path_collection: { entries: [{ id: '0' }, { id: 'folder-a' }] }
                    })
                )
            }
            posts += 1
            return ok('{', 201)
        })
        const call = callOf(createBoxHttpClient({ accessToken: 'synthetic-access', fetch: fetchImpl }), {}, { allowWrites: true })
        const pending =
            kind === 'new'
                ? createBoxFile(call, { folderId: 'folder-a', name: 'new.txt', bytes: Buffer.from('hello') })
                : updateBoxFile(call, { fileId: 'file-1', bytes: Buffer.from('hello') })
        if (digest === 'upper') {
            const result = await pending
            expect(posts).toBe(1)
            expect(result.audit.outcome).toBe('reconciled')
            return
        }
        await expect(pending).rejects.toMatchObject({ code: 'conflict' })
        expect(posts).toBe(1)
    })
})

describe('Box credential', () => {
    test('the credential is user OAuth and names the Box endpoints', () => {
        const { credClass } = require('../../credentials/BoxOAuth2.credential') as { credClass: new () => Record<string, unknown> }
        const credential = new credClass()
        expect(credential.name).toBe('boxOAuth2')
        expect(String(credential.description)).toContain('User OAuth')
        expect(String(credential.description)).toContain('service account')
        const inputs = credential.inputs as { name: string; type?: string; default?: string }[]
        expect(inputs.find((input) => input.name === 'clientSecret')?.type).toBe('password')
        expect(inputs.find((input) => input.name === 'authorizationUrl')?.default).toBe('https://account.box.com/api/oauth2/authorize')
        expect(inputs.find((input) => input.name === 'accessTokenUrl')?.default).toBe('https://api.box.com/oauth2/token')
        expect(inputs.find((input) => input.name === 'connectionKind')?.default).toBe('user')
        expect(JSON.stringify(credential)).not.toContain('synthetic-access')
    })
})
