import { omit } from 'lodash'
import { TextSplitter } from '@langchain/textsplitters'
import { ICommonObject, IDocument, INode, INodeData, INodeOptionsValue, INodeParams } from '../../../src/Interface'
import { handleEscapeCharacters, INodeOutputsValue } from '../../../src'
import { publicBoxError } from '../../../src/box/errors'
import { extractBoxText } from '../../../src/box/extract'
import { BOX_MESSAGES, BOX_SUPPORTED_EXTENSIONS } from '../../../src/box/messages'
import { openBoxCall } from '../../../src/box/nodeCall'
import {
    documentsForIndex,
    ingestBox,
    listBoxFolder,
    parsePreviousVersions,
    selectedActions,
    testBoxConnection
} from '../../../src/box/operations'

const FILE_TYPES = [
    { label: 'Text', name: 'txt' },
    { label: 'Markdown', name: 'md' },
    { label: 'CSV', name: 'csv' },
    { label: 'JSON', name: 'json' },
    { label: 'PDF', name: 'pdf' },
    { label: 'Word', name: 'docx' },
    { label: 'PowerPoint', name: 'pptx' },
    { label: 'Excel', name: 'xlsx' }
]

class Box_DocumentLoaders implements INode {
    label: string
    name: string
    version: number
    description: string
    type: string
    icon: string
    category: string
    baseClasses: string[]
    credential: INodeParams
    inputs: INodeParams[]
    outputs: INodeOutputsValue[]

    constructor() {
        this.label = 'Box'
        this.name = 'box'
        this.version = 1.0
        this.type = 'Document'
        this.icon = 'box.svg'
        this.category = 'Document Loaders'
        this.description =
            'Load documents from Box folders this flow is allowed to use. Unchanged files keep the same file id and version. A listing that does not finish leaves the indexed collection in place. In an ETL pipeline, set the Clean & Transform key template to {{boxFileId}} so an updated file replaces its chunks. Indexed text is readable by people who can search the destination, not by every workspace user.'
        this.baseClasses = [this.type]
        this.credential = {
            label: 'Connect Credential',
            name: 'credential',
            type: 'credential',
            description: 'Box OAuth2 credential. User OAuth only. A service account is not this credential.',
            credentialNames: ['boxOAuth2']
        }
        this.inputs = [
            {
                label: 'Allowed folders',
                name: 'folderIds',
                type: 'string',
                description:
                    'Box folder ids this flow may use, separated by commas. The folder id is the number at the end of the folder URL in Box. Every file must sit inside one of these folders.',
                placeholder: '123456789'
            },
            {
                label: 'Test connection',
                name: 'connectionTest',
                type: 'asyncOptions',
                loadMethod: 'testConnection',
                description: 'Read-only check. It confirms the account and does not download file content.',
                optional: true
            },
            {
                label: 'Files',
                name: 'selectedFiles',
                type: 'string',
                description: 'Optional file ids, separated by commas. Leave this empty to load the allowed folders.',
                optional: true
            },
            {
                label: 'Include subfolders',
                name: 'includeSubfolders',
                type: 'boolean',
                description: 'Also load files in folders inside the allowed folders.',
                default: false,
                optional: true
            },
            {
                label: 'File types',
                name: 'fileTypes',
                type: 'multiOptions',
                description:
                    'Extensions to read. Leave this unset for the supported types. An empty list skips every file and keeps files already indexed.',
                options: FILE_TYPES,
                default: BOX_SUPPORTED_EXTENSIONS,
                optional: true
            },
            {
                label: 'Max files',
                name: 'maxFiles',
                type: 'number',
                description: 'Stop after this many files. If the folder has more, nothing is removed from the index.',
                default: 100,
                optional: true
            },
            {
                label: 'Max file size (MB)',
                name: 'maxFileMb',
                type: 'number',
                description: 'Skip a file larger than this. The default is 10 MB.',
                default: 10,
                optional: true
            },
            {
                label: 'Previous versions',
                name: 'previousVersions',
                type: 'json',
                description:
                    'Optional JSON list of { "fileId", "version" } from the last finished run. Matching versions are counted as unchanged. Leave empty on the first run.',
                optional: true,
                additionalParams: true
            },
            {
                label: 'Text Splitter',
                name: 'textSplitter',
                type: 'TextSplitter',
                optional: true
            },
            {
                label: 'Additional Metadata',
                name: 'metadata',
                type: 'json',
                description: 'Extra metadata added to each document.',
                optional: true,
                additionalParams: true
            },
            {
                label: 'Omit Metadata Keys',
                name: 'omitMetadataKeys',
                type: 'string',
                rows: 4,
                description: 'Comma-separated metadata keys to leave out. Use * to keep only Additional Metadata.',
                optional: true,
                additionalParams: true
            }
        ]
        this.outputs = [
            {
                label: 'Document',
                name: 'document',
                description: 'Documents with Box file id, version, and link metadata.',
                baseClasses: [...this.baseClasses, 'json']
            },
            {
                label: 'Text',
                name: 'text',
                description: 'Text from the loaded documents.',
                baseClasses: ['string', 'json']
            }
        ]
    }

    //@ts-ignore
    loadMethods = {
        async testConnection(nodeData: INodeData, options: ICommonObject): Promise<INodeOptionsValue[]> {
            try {
                const call = await openBoxCall({ nodeData, options, allowWrites: false, extract: extractBoxText })
                const status = await testBoxConnection(call)
                return [{ label: status.message, name: status.code, description: status.detail }]
            } catch (error) {
                const safe = publicBoxError(error)
                return [{ label: safe.message, name: safe.code }]
            }
        },
        async listFolderFiles(nodeData: INodeData, options: ICommonObject): Promise<INodeOptionsValue[]> {
            try {
                const call = await openBoxCall({ nodeData, options, allowWrites: false })
                const page = await listBoxFolder(call, call.connection.folderIds[0])
                return page.items
                    .filter((item) => item.fileId)
                    .map((item) => ({ label: item.name, name: item.fileId, description: item.link }))
            } catch (error) {
                const safe = publicBoxError(error)
                return [{ label: safe.message, name: safe.code }]
            }
        }
    }

    async init(nodeData: INodeData, _: string, options: ICommonObject): Promise<any> {
        const textSplitter = nodeData.inputs?.textSplitter as TextSplitter | undefined
        const metadata = nodeData.inputs?.metadata
        const _omitMetadataKeys = nodeData.inputs?.omitMetadataKeys as string
        const output = nodeData.outputs?.output as string
        let omitMetadataKeys: string[] = []
        if (_omitMetadataKeys) omitMetadataKeys = _omitMetadataKeys.split(',').map((key) => key.trim())
        const extensions = selectedActions(nodeData.inputs?.fileTypes) ?? BOX_SUPPORTED_EXTENSIONS
        const fileIds = selectedActions(nodeData.inputs?.selectedFiles)
        const previous = parsePreviousVersions(nodeData.inputs?.previousVersions)
        const maxFiles = Number(nodeData.inputs?.maxFiles) || 100
        try {
            const call = await openBoxCall({
                nodeData,
                options,
                allowWrites: false,
                extract: extractBoxText,
                extensions
            })
            const selection = {
                fileIds,
                recursive: nodeData.inputs?.includeSubfolders === true,
                maxFiles
            }
            const pinnedVersion = typeof nodeData.inputs?.boxPinnedVersion === 'string' ? nodeData.inputs.boxPinnedVersion : ''
            if (nodeData.inputs?.boxMetadataOnly) {
                const plan = await ingestBox(call, selection, previous, { metadataOnly: true })
                const files = documentsForIndex(plan)
                files.boxCounts = plan.counts
                files.boxFiles = plan.outcomes
                files.boxSkippedIds = plan.skipped.map((row) => row.fileId)
                return files
            }
            const result = await ingestBox(call, selection, previous, pinnedVersion ? { pinnedVersion } : undefined)
            type BoxDocs = IDocument[] & {
                boxCounts?: typeof result.counts
                boxFiles?: typeof result.outcomes
                boxFileOutcome?: string
            }
            let docs: BoxDocs = documentsForIndex(result)
            if (textSplitter && docs.length) docs = (await textSplitter.splitDocuments(docs)) as BoxDocs
            const parsedMetadata = metadata ? (typeof metadata === 'object' ? metadata : JSON.parse(metadata)) : undefined
            docs = docs.map((doc) => ({
                ...doc,
                metadata: _omitMetadataKeys === '*' ? { ...parsedMetadata } : omit({ ...doc.metadata, ...parsedMetadata }, omitMetadataKeys)
            })) as BoxDocs
            docs.boxCounts = result.counts
            docs.boxFiles = result.outcomes
            const onlyFile = fileIds?.length === 1 ? fileIds[0] : ''
            if (onlyFile) {
                if (result.failures.some((row) => row.fileId === onlyFile)) docs.boxFileOutcome = 'failed'
                else if (result.skipped.some((row) => row.fileId === onlyFile)) docs.boxFileOutcome = 'skipped'
                else if (result.removedIds.includes(onlyFile)) docs.boxFileOutcome = 'removed'
                else if (!result.outcomes.some((row) => row.fileId === onlyFile)) docs.boxFileOutcome = 'missing'
            }
            console.info(
                `Box ingest: processed ${result.counts.processed}, unchanged ${result.counts.unchanged}, skipped ${result.counts.skipped}, failed ${result.counts.failed}, removed ${result.counts.removed}`
            )
            if (output === 'document') return docs
            let finaltext = ''
            for (const doc of docs) finaltext += `${doc.pageContent}\n`
            return handleEscapeCharacters(finaltext, false)
        } catch (error) {
            throw new Error(publicBoxError(error).message || BOX_MESSAGES.transient)
        }
    }
}

module.exports = { nodeClass: Box_DocumentLoaders }
