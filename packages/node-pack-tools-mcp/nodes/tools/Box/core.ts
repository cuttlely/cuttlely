import { z } from 'zod/v3'
import { DynamicStructuredTool } from '@cuttlely/components/nodes'
import { TOOL_ARGS_PREFIX, formatToolError } from '@cuttlely/components/agents'
import {
    createBoxFile,
    getBoxMetadata,
    listBoxFolder,
    publicBoxError,
    readBoxFile,
    searchBox,
    updateBoxFile
} from '@cuttlely/components/box'
import type { BoxCall } from '@cuttlely/components/box'
import { extractBoxText } from '@cuttlely/components/box/extract'

function safeArgs(args: Record<string, unknown>): Record<string, unknown> {
    const copy = { ...args }
    delete copy.content
    delete copy.bytes
    return copy
}

function finish(payload: unknown, args: Record<string, unknown>): string {
    return JSON.stringify(payload) + TOOL_ARGS_PREFIX + JSON.stringify(safeArgs(args))
}

function fail(error: unknown, args: Record<string, unknown>): string {
    return formatToolError(publicBoxError(error).message, safeArgs(args))
}

class BoxActionTool extends DynamicStructuredTool {
    private readonly run: (input: Record<string, unknown>) => Promise<string>

    constructor(fields: {
        name: string
        description: string
        schema: z.ZodObject<any, any, any, any>
        run: (input: Record<string, unknown>) => Promise<string>
    }) {
        super({
            name: fields.name,
            description: fields.description,
            schema: fields.schema,
            baseUrl: '',
            method: 'GET',
            headers: {}
        })
        this.run = fields.run
    }

    async _call(arg: Record<string, unknown>): Promise<string> {
        return this.run(arg ?? {})
    }
}

export function createBoxTools(call: BoxCall, actions: string[]): DynamicStructuredTool[] {
    const tools: DynamicStructuredTool[] = []
    const reader = { ...call, extract: call.extract ?? extractBoxText }

    if (actions.includes('search')) {
        tools.push(
            new BoxActionTool({
                name: 'search_box',
                description:
                    'Search files inside the folders this flow is allowed to use. Results include the file id, name, version, and link. truncated means more matches exist past the search offset limit.',
                schema: z.object({
                    query: z.string().describe('Words to search for'),
                    pageToken: z.string().optional().describe('Offset token from the previous search page')
                }),
                run: async (input) => {
                    const args = input as { query: string; pageToken?: string }
                    try {
                        return finish(await searchBox(reader, args.query, args.pageToken), args)
                    } catch (error) {
                        return fail(error, args)
                    }
                }
            })
        )
    }

    if (actions.includes('listFolder')) {
        tools.push(
            new BoxActionTool({
                name: 'list_box_folder',
                description: 'List one page of files and folders inside an allowed Box folder.',
                schema: z.object({
                    folderId: z.string().describe('Folder id to list'),
                    pageToken: z.string().optional().describe('Marker from the previous page')
                }),
                run: async (input) => {
                    const args = input as { folderId: string; pageToken?: string }
                    try {
                        return finish(await listBoxFolder(reader, args.folderId, args.pageToken), args)
                    } catch (error) {
                        return fail(error, args)
                    }
                }
            })
        )
    }

    if (actions.includes('getMetadata')) {
        tools.push(
            new BoxActionTool({
                name: 'get_box_file',
                description:
                    'Get the name, version, and link for a file inside the allowed folders. A file id outside those folders is refused.',
                schema: z.object({ fileId: z.string().describe('Box file id') }),
                run: async (input) => {
                    const args = input as { fileId: string }
                    try {
                        return finish({ reference: await getBoxMetadata(reader, args.fileId) }, args)
                    } catch (error) {
                        return fail(error, args)
                    }
                }
            })
        )
    }

    if (actions.includes('readContent')) {
        tools.push(
            new BoxActionTool({
                name: 'read_box_file',
                description:
                    'Read text from a supported file inside the allowed folders. Unsupported, encrypted, or empty files return an error instead of empty text.',
                schema: z.object({ fileId: z.string().describe('Box file id') }),
                run: async (input) => {
                    const args = input as { fileId: string }
                    try {
                        return finish(await readBoxFile(reader, args.fileId), args)
                    } catch (error) {
                        return fail(error, args)
                    }
                }
            })
        )
    }

    if (actions.includes('uploadNew')) {
        tools.push(
            new BoxActionTool({
                name: 'upload_box_file',
                description:
                    'Upload a new text file into a folder id listed in Allowed folders. A subfolder id is refused. Search, list, and read still include subfolders. A matching file name does not replace the existing file. This tool exists only when Allow writes is on.',
                schema: z.object({
                    folderId: z.string().describe('Folder id listed in Allowed folders. A subfolder id is refused.'),
                    name: z.string().describe('File name, including the extension'),
                    content: z.string().describe('Text to save')
                }),
                run: async (input) => {
                    const args = input as { folderId: string; name: string; content: string }
                    try {
                        const result = await createBoxFile(reader, {
                            folderId: args.folderId,
                            name: args.name,
                            bytes: Buffer.from(args.content, 'utf8')
                        })
                        return finish(result, args)
                    } catch (error) {
                        return fail(error, { folderId: args.folderId, name: args.name })
                    }
                }
            })
        )
    }

    if (actions.includes('uploadVersion')) {
        tools.push(
            new BoxActionTool({
                name: 'upload_box_version',
                description:
                    'Upload a new version of an existing file inside the allowed folders. If the file changed in Box, the conflict is reported and another version is not added.',
                schema: z.object({
                    fileId: z.string().describe('File id to update'),
                    content: z.string().describe('New text'),
                    name: z.string().optional().describe('Optional new file name')
                }),
                run: async (input) => {
                    const args = input as { fileId: string; content: string; name?: string }
                    try {
                        const result = await updateBoxFile(reader, {
                            fileId: args.fileId,
                            name: args.name,
                            bytes: Buffer.from(args.content, 'utf8')
                        })
                        return finish(result, args)
                    } catch (error) {
                        return fail(error, { fileId: args.fileId, name: args.name })
                    }
                }
            })
        )
    }

    return tools
}
