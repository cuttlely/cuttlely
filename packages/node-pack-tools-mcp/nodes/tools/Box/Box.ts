import { BOX_MESSAGES, enabledBoxActions, openBoxCall, publicBoxError, selectedActions, testBoxConnection } from '@cuttlely/components/box'
import type { ICommonObject, INode, INodeData, INodeParams } from '@cuttlely/components/interface'
import { createBoxTools } from './core'

class Box_Tools implements INode {
    label: string
    name: string
    version: number
    type: string
    icon: string
    category: string
    description: string
    baseClasses: string[]
    credential: INodeParams
    inputs: INodeParams[]

    constructor() {
        this.label = 'Box'
        this.name = 'boxTool'
        this.version = 1.0
        this.type = 'Box'
        this.icon = 'box.svg'
        this.category = 'Tools'
        this.description =
            "Search, list, and read Box files inside the folders this flow is allowed to use. Uploading a new file or a new version stays off until Allow writes is on. A file id cannot reach outside those folders. A shared credential uses the connecting account and does not apply each person's own Box access."
        this.baseClasses = ['Tool']
        this.credential = {
            label: 'Connect Credential',
            name: 'credential',
            type: 'credential',
            credentialNames: ['boxOAuth2']
        }
        this.inputs = [
            {
                label: 'Allowed folders',
                name: 'folderIds',
                type: 'string',
                description:
                    'Box folder ids this flow may use, separated by commas. Search, read, and upload all stay inside these folders.',
                placeholder: '123456789'
            },
            {
                label: 'Allow writes',
                name: 'allowWrites',
                type: 'boolean',
                description: 'Off by default. Turn on to upload a new file or a new version. Read actions never upload.',
                default: false,
                optional: true
            },
            {
                label: 'Actions',
                name: 'boxActions',
                type: 'multiOptions',
                description: 'What this tool may do. Leave this unset for search, list, get, and read. An empty list allows none.',
                options: [
                    { label: 'Search', name: 'search' },
                    { label: 'List folder', name: 'listFolder' },
                    { label: 'Get file', name: 'getMetadata' },
                    { label: 'Read text', name: 'readContent' },
                    { label: 'Upload new file', name: 'uploadNew', show: { allowWrites: true } },
                    { label: 'Upload new version', name: 'uploadVersion', show: { allowWrites: true } }
                ],
                default: ['search', 'listFolder', 'getMetadata', 'readContent']
            },
            {
                label: 'Max file size (MB)',
                name: 'maxFileMb',
                type: 'number',
                description: 'Refuse a file larger than this. The default is 10 MB.',
                default: 10,
                optional: true
            },
            {
                label: 'Test connection',
                name: 'connectionTest',
                type: 'asyncOptions',
                loadMethod: 'testConnection',
                description: 'Read-only check. It confirms the account and does not download file content.',
                optional: true
            }
        ]
    }

    //@ts-ignore
    loadMethods = {
        async testConnection(nodeData: INodeData, options: ICommonObject) {
            try {
                const call = await openBoxCall({ nodeData, options, allowWrites: false })
                const status = await testBoxConnection(call)
                return [{ label: status.message, name: status.code, description: status.detail }]
            } catch (error) {
                const safe = publicBoxError(error)
                return [{ label: safe.message, name: safe.code }]
            }
        }
    }

    async init(nodeData: INodeData, _: string, options: ICommonObject): Promise<any> {
        const requested = selectedActions(nodeData.inputs?.boxActions)
        const allowWrites = nodeData.inputs?.allowWrites === true || nodeData.inputs?.allowWrites === 'true'
        const actions = enabledBoxActions(allowWrites, requested)
        if (!actions.length) throw new Error(BOX_MESSAGES.emptyActions)
        try {
            const call = await openBoxCall({ nodeData, options, allowWrites })
            return createBoxTools(call, actions)
        } catch (error) {
            throw new Error(publicBoxError(error).message || BOX_MESSAGES.transient)
        }
    }
}

module.exports = { nodeClass: Box_Tools }
