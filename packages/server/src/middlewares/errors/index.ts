import { NextFunction, Request, Response } from 'express'
import { StatusCodes } from 'http-status-codes'
import { AppError } from '../../errors/appError'
import { findMissingModelCredentialError } from '../../errors/utils'
import { MissingModelCredentialError, removeSpecificFileFromUpload } from '@cuttlely/components'

// Name and code, not instanceof: the storage package and the server can each load their own multer.
const isMulterFileTooLarge = (err: unknown): boolean => {
    if (!err || typeof err !== 'object') return false
    const error = err as { name?: string; code?: string }
    return error.name === 'MulterError' && error.code === 'LIMIT_FILE_SIZE'
}

const asClientError = (err: AppError): AppError => {
    // A stub of @cuttlely/components may omit the class; instanceof then throws and breaks every error response.
    if (typeof MissingModelCredentialError === 'function' && err instanceof MissingModelCredentialError) {
        return new AppError(StatusCodes.UNPROCESSABLE_ENTITY, err.message)
    }
    // Backup: a wrap site that missed the rethrow still carries the credential error on `cause`.
    // Reply with that error's own message only — never the wrapper or any other error from the chain.
    const credentialError = findMissingModelCredentialError(err)
    if (credentialError) {
        return new AppError(StatusCodes.UNPROCESSABLE_ENTITY, credentialError.message)
    }
    if (isMulterFileTooLarge(err)) {
        return new AppError(StatusCodes.BAD_REQUEST, 'File is too large to upload. The limit is 25 MB.')
    }
    return err
}

// Copy only the four binding-problem fields. Anything else on the error stays off the response.
function clientProblems(error: AppError): Array<{ cardId: string; field: string; code: string; message: string }> | undefined {
    const raw = error.problems
    if (!Array.isArray(raw)) return undefined
    const problems = raw.flatMap((item) => {
        if (!item || typeof item !== 'object') return []
        const row = item as { cardId?: unknown; field?: unknown; code?: unknown; message?: unknown }
        if (
            typeof row.cardId !== 'string' ||
            typeof row.field !== 'string' ||
            typeof row.code !== 'string' ||
            typeof row.message !== 'string'
        )
            return []
        return [{ cardId: row.cardId, field: row.field, code: row.code, message: row.message }]
    })
    return problems.length ? problems : undefined
}

// A request refused because the agent runtime is down never reaches the step that clears its multipart temp files.
// Remove them here, whichever route refused it, so client retries during an outage do not fill the disk.
export async function removeStoredUploads(req: Request): Promise<void> {
    const files = Array.isArray(req.files) ? (req.files as Array<{ path?: string; key?: string }>) : []
    for (const file of files) {
        const tempPath = file.path ?? file.key
        if (!tempPath) continue
        try {
            await removeSpecificFileFromUpload(tempPath)
        } catch {
            // Already gone.
        }
    }
}

// we need eslint because we have to pass next arg for the error middleware
// eslint-disable-next-line
async function errorHandlerMiddleware(err: AppError, req: Request, res: Response, next: NextFunction) {
    const error = asClientError(err)
    const statusCode = error.statusCode || StatusCodes.INTERNAL_SERVER_ERROR
    if (error.code === 'RUNTIME_UNAVAILABLE') await removeStoredUploads(req)
    if (error.message.includes('401 Incorrect API key provided'))
        error.message = '401 Unauthorized – check your API key and ensure it has access to the requested model.'
    const problems = clientProblems(error)
    const queryLab = typeof error.code === 'string' && (error.code.startsWith('QL_') || error.code === 'SHARED_NODE_HAS_PINS')
    let displayedError = {
        statusCode,
        success: false,
        message: error.message,
        ...(error.code === 'RUNTIME_UNAVAILABLE' || queryLab ? { code: error.code } : {}),
        ...(queryLab
            ? {
                  requestId: typeof (error as any).requestId === 'string' ? (error as any).requestId : 'unavailable',
                  retryable: (error as any).retryable === true,
                  ...(Array.isArray((error as any).fields) ? { fields: (error as any).fields } : {})
              }
            : {}),
        ...(problems ? { problems } : {}),
        // Provide error stack trace only in development
        stack: process.env.NODE_ENV === 'development' ? error.stack : {}
    }

    // Once headers are sent a stream has started, and the streaming controller reports the error as an event on it.
    // Before that every request gets the JSON error, whatever `streaming` says (an odd value used to get no answer at all).
    if (!res.headersSent) {
        // A provider's 429 passes on how long to wait.
        if (error.retryAfterSeconds && error.retryAfterSeconds > 0) res.setHeader('Retry-After', String(error.retryAfterSeconds))
        res.setHeader('Content-Type', 'application/json')
        res.status(displayedError.statusCode).json(displayedError)
    }
}

export default errorHandlerMiddleware
