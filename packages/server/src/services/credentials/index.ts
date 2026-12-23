import type { EntityManager } from 'typeorm'
import { StatusCodes } from 'http-status-codes'
import { omit } from 'lodash'
import { validate as isValidUUID } from 'uuid'
import { ICredentialReturnResponse } from '../../Interface'
import { Credential } from '../../database/entities/Credential'
import { WorkspaceShared } from '../../database/entities/identity'
import { getWorkspaceSearchOptions, WorkspaceService } from '../../identity/workspaceScope'
import { AppError } from '../../errors/appError'
import { getErrorMessage } from '../../errors/utils'
import { decryptCredentialData, transformToCredentialEntity, mergeCredentialUpdate } from '../../utils'
import { getRunningExpressApp } from '../../utils/getRunningExpressApp'

const createCredential = async (requestBody: any) => {
    const suppliedId = requestBody.id
    if (suppliedId != null && suppliedId !== '' && (typeof suppliedId !== 'string' || !isValidUUID(suppliedId))) {
        throw new AppError(StatusCodes.BAD_REQUEST, 'Credential ID must be a UUID.')
    }
    try {
        const db = getRunningExpressApp().AppDataSource
        const repository = db.getRepository(Credential)
        // PostgreSQL canonicalizes UUIDs. Text-backed stores retain the spelling referenced by the saved canvas.
        const id = db.options.type === 'postgres' ? suppliedId?.toLowerCase() : suppliedId
        const credential = await transformToCredentialEntity(requestBody, id || undefined)
        if (id && db.options.type === 'sqlite') {
            // SQLite's textual PK is case-sensitive. Reserve the spelling and exclude every equivalent UUID in one write.
            const runner = db.createQueryRunner()
            try {
                const result = await runner.query(
                    `INSERT INTO credential (id, name, credentialName, encryptedData, workspaceId)
                     SELECT ?, ?, ?, ?, ?
                     WHERE NOT EXISTS (SELECT 1 FROM credential WHERE id = ? COLLATE NOCASE)`,
                    [id, credential.name, credential.credentialName, credential.encryptedData, credential.workspaceId, id],
                    true
                )
                if (!result.affected) throw new AppError(StatusCodes.CONFLICT, 'Credential ID is unavailable.')
                return await repository.findOneByOrFail({ id, workspaceId: credential.workspaceId })
            } finally {
                await runner.release()
            }
        }
        await repository.insert(credential)
        return credential
    } catch (error) {
        if (error instanceof AppError) throw error
        const dbError = error as { code?: string; message?: string }
        if (
            dbError.code === '23505' ||
            dbError.code === 'ER_DUP_ENTRY' ||
            (dbError.code?.startsWith('SQLITE_CONSTRAINT') && /UNIQUE constraint failed: credential\.id/i.test(dbError.message || ''))
        ) {
            throw new AppError(StatusCodes.CONFLICT, 'Credential ID is unavailable.')
        }
        throw new AppError(StatusCodes.INTERNAL_SERVER_ERROR, `Error: credentialsService.createCredential - ${getErrorMessage(error)}`)
    }
}

// Delete all credentials from chatflowid
const deleteCredentials = async (credentialId: string, workspaceId: string): Promise<any> => {
    try {
        const appServer = getRunningExpressApp()
        const dbResponse = await appServer.AppDataSource.getRepository(Credential).delete({ id: credentialId, workspaceId: workspaceId })
        if (!dbResponse) {
            throw new AppError(StatusCodes.NOT_FOUND, `Credential ${credentialId} not found`)
        }
        return dbResponse
    } catch (error) {
        throw new AppError(StatusCodes.INTERNAL_SERVER_ERROR, `Error: credentialsService.deleteCredential - ${getErrorMessage(error)}`)
    }
}

const getAllCredentials = async (paramCredentialName: any, workspaceId: string) => {
    try {
        const appServer = getRunningExpressApp()
        let dbResponse: any[] = []
        if (paramCredentialName) {
            if (Array.isArray(paramCredentialName)) {
                for (let i = 0; i < paramCredentialName.length; i += 1) {
                    const name = paramCredentialName[i] as string
                    const searchOptions = {
                        credentialName: name,
                        ...getWorkspaceSearchOptions(workspaceId)
                    }
                    const credentials = await appServer.AppDataSource.getRepository(Credential).findBy(searchOptions)
                    dbResponse.push(...credentials.map((c) => omit(c, ['encryptedData'])))
                }
            } else {
                const searchOptions = {
                    credentialName: paramCredentialName,
                    ...getWorkspaceSearchOptions(workspaceId)
                }
                const credentials = await appServer.AppDataSource.getRepository(Credential).findBy(searchOptions)
                dbResponse = credentials.map((c) => omit(c, ['encryptedData']))
            }
            // get shared credentials
            if (workspaceId) {
                const workspaceService = new WorkspaceService()
                const sharedItems = (await workspaceService.getSharedItemsForWorkspace(workspaceId, 'credential')) as Credential[]
                if (sharedItems.length) {
                    for (const sharedItem of sharedItems) {
                        // Check if paramCredentialName is array
                        if (Array.isArray(paramCredentialName)) {
                            for (let i = 0; i < paramCredentialName.length; i += 1) {
                                const name = paramCredentialName[i] as string
                                if (sharedItem.credentialName === name) {
                                    // @ts-ignore
                                    sharedItem.shared = true
                                    dbResponse.push(omit(sharedItem, ['encryptedData']))
                                }
                            }
                        } else {
                            if (sharedItem.credentialName === paramCredentialName) {
                                // @ts-ignore
                                sharedItem.shared = true
                                dbResponse.push(omit(sharedItem, ['encryptedData']))
                            }
                        }
                    }
                }
            }
        } else {
            const credentials = await appServer.AppDataSource.getRepository(Credential).findBy(getWorkspaceSearchOptions(workspaceId))
            for (const credential of credentials) {
                dbResponse.push(omit(credential, ['encryptedData']))
            }

            // get shared credentials
            if (workspaceId) {
                const workspaceService = new WorkspaceService()
                const sharedItems = (await workspaceService.getSharedItemsForWorkspace(workspaceId, 'credential')) as Credential[]
                if (sharedItems.length) {
                    for (const sharedItem of sharedItems) {
                        // @ts-ignore
                        sharedItem.shared = true
                        dbResponse.push(omit(sharedItem, ['encryptedData']))
                    }
                }
            }
        }
        return dbResponse
    } catch (error) {
        throw new AppError(StatusCodes.INTERNAL_SERVER_ERROR, `Error: credentialsService.getAllCredentials - ${getErrorMessage(error)}`)
    }
}

const getCredentialById = async (credentialId: string, workspaceId: string): Promise<any> => {
    try {
        const appServer = getRunningExpressApp()
        const credential = await appServer.AppDataSource.getRepository(Credential).findOneBy({
            id: credentialId,
            workspaceId: workspaceId
        })
        if (!credential) {
            throw new AppError(StatusCodes.NOT_FOUND, `Credential ${credentialId} not found`)
        }
        // Decrpyt credentialData
        const decryptedCredentialData = await decryptCredentialData(
            credential.encryptedData,
            credential.credentialName,
            appServer.nodesPool.componentCredentials,
            ['credential', credential.id]
        )
        const returnCredential: ICredentialReturnResponse = {
            ...credential,
            plainDataObj: decryptedCredentialData
        }
        const dbResponse: any = omit(returnCredential, ['encryptedData'])
        if (workspaceId) {
            const shared = await appServer.AppDataSource.getRepository(WorkspaceShared).count({
                where: {
                    workspaceId: workspaceId,
                    sharedItemId: credentialId,
                    itemType: 'credential'
                }
            })
            if (shared > 0) {
                dbResponse.shared = true
            }
        }
        return dbResponse
    } catch (error) {
        throw new AppError(StatusCodes.INTERNAL_SERVER_ERROR, `Error: credentialsService.createCredential - ${getErrorMessage(error)}`)
    }
}

const updateCredential = async (credentialId: string, requestBody: any, workspaceId: string): Promise<any> => {
    try {
        const appServer = getRunningExpressApp()
        const credential = await appServer.AppDataSource.getRepository(Credential).findOneBy({
            id: credentialId,
            workspaceId: workspaceId
        })
        if (!credential) {
            throw new AppError(StatusCodes.NOT_FOUND, `Credential ${credentialId} not found`)
        }
        const decryptedCredentialData = await decryptCredentialData(credential.encryptedData, undefined, undefined, [
            'credential',
            credential.id
        ])
        requestBody.plainDataObj = mergeCredentialUpdate(decryptedCredentialData, requestBody.plainDataObj)
        const updateCredential = await transformToCredentialEntity(requestBody, credential.id)
        updateCredential.workspaceId = workspaceId
        await appServer.AppDataSource.getRepository(Credential).merge(credential, updateCredential)
        const dbResponse = await appServer.AppDataSource.getRepository(Credential).save(credential)
        return dbResponse
    } catch (error) {
        throw new AppError(StatusCodes.INTERNAL_SERVER_ERROR, `Error: credentialsService.updateCredential - ${getErrorMessage(error)}`)
    }
}

/**
 * Confirms a credential exists and belongs to (or is shared with) the given workspace.
 * Does NOT decrypt or return credential material — only used for authorization checks.
 * Throws 400 when workspaceId is missing (prevents unscoped lookup), 404 when the
 * credential does not belong to the workspace or is not shared with it.
 */
const assertCredentialInWorkspace = async (
    credentialId: string,
    workspaceId: string | undefined,
    manager?: EntityManager
): Promise<void> => {
    if (!workspaceId) {
        throw new AppError(StatusCodes.BAD_REQUEST, `Workspace ID is required`)
    }
    const store = manager ?? getRunningExpressApp().AppDataSource
    const owned = await store.getRepository(Credential).findOneBy({
        id: credentialId,
        workspaceId: workspaceId
    })
    if (owned) return

    const shared = await store.getRepository(WorkspaceShared).count({
        where: {
            workspaceId: workspaceId,
            sharedItemId: credentialId,
            itemType: 'credential'
        }
    })
    if (shared > 0) return

    throw new AppError(StatusCodes.NOT_FOUND, `Credential ${credentialId} not found`)
}

export default {
    createCredential,
    deleteCredentials,
    getAllCredentials,
    getCredentialById,
    updateCredential,
    assertCredentialInWorkspace
}
