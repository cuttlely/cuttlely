import { randomUUID } from 'node:crypto'
import { AppError } from '../../errors/appError'

export type QueryLabLlm = {
    provider: string
    model: string
    credentialId: string
    temperature: number
}

export type QueryLabSettingsV1 = {
    version: 1
    enabled: boolean
    catalogOnly?: true
    workspaceModel?: true
    llm?: QueryLabLlm
    revision: number
}

export class QueryLabError extends AppError {
    retryable: boolean
    requestId: string
    fields?: Array<{ path: string; code: string }>

    constructor(
        statusCode: number,
        code: string,
        message: string,
        options: { retryable?: boolean; requestId?: string; fields?: Array<{ path: string; code: string }> } = {}
    ) {
        super(statusCode, message)
        this.code = code
        this.retryable = options.retryable === true
        this.requestId = options.requestId || randomUUID()
        this.fields = options.fields
    }
}

export type ConfigRequest =
    | {
          action: 'set'
          enabled: boolean
          catalogOnly?: true
          workspaceModel?: true
          llm?: QueryLabLlm
          expectedConfigRevision: number | null
          expectedChatflowUpdatedDate: string
      }
    | { action: 'disable' | 'clear'; expectedConfigRevision: number | null; expectedChatflowUpdatedDate: string }
