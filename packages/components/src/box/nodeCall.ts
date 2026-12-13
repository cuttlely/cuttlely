import { ICommonObject, INodeData } from '../Interface'
import { getCredentialData, getCredentialParam, refreshOAuth2Token } from '../utils'
import { BoxOperationError } from './errors'
import { createBoxHttpClient } from './http'
import { BOX_DEFAULT_MAX_BYTES, BOX_MESSAGES } from './messages'
import { coordinateTokenRefresh, parseFolderIds } from './operations'
import { BoxCall, BoxConnectionKind, BoxTextExtractor } from './types'

function isTrue(value: unknown): boolean {
    return value === true || value === 'true'
}

export async function openBoxCall(args: {
    nodeData: INodeData
    options: ICommonObject
    allowWrites?: boolean
    maxBytes?: number
    extract?: BoxTextExtractor
    extensions?: string[]
}): Promise<BoxCall> {
    const workspaceId = typeof args.options.workspaceId === 'string' ? args.options.workspaceId : ''
    if (!workspaceId) throw new BoxOperationError('workspace_mismatch', BOX_MESSAGES.workspace)
    const credentialId = args.nodeData.credential ?? ''
    let credentialData = await getCredentialData(credentialId, args.options)
    credentialData = await coordinateTokenRefresh(credentialId, () => refreshOAuth2Token(credentialId, credentialData, args.options))
    const accessToken = getCredentialParam('access_token', credentialData, args.nodeData)
    if (!accessToken || typeof accessToken !== 'string') throw new BoxOperationError('auth_failure', BOX_MESSAGES.auth)
    const kindValue = getCredentialParam('connectionKind', credentialData, args.nodeData)
    const connectionKind: BoxConnectionKind = kindValue === 'shared' ? 'shared' : 'user'
    const folderIds = parseFolderIds(args.nodeData.inputs?.folderIds)
    const maxFileMb = Number(args.nodeData.inputs?.maxFileMb)
    const maxBytes =
        args.maxBytes ?? (Number.isFinite(maxFileMb) && maxFileMb > 0 ? Math.floor(maxFileMb * 1024 * 1024) : BOX_DEFAULT_MAX_BYTES)
    return {
        client: createBoxHttpClient({ accessToken, maxBytes }),
        connection: {
            workspaceId,
            connectionKind,
            folderIds,
            allowWrites: args.allowWrites ?? isTrue(args.nodeData.inputs?.allowWrites),
            maxBytes
        },
        workspaceId,
        extract: args.extract,
        extensions: args.extensions
    }
}
