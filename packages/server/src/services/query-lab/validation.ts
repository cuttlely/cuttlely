import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { QueryLabError, QueryLabLlm, ConfigRequest, QueryLabSettingsV1 } from './types'

const harnessRequire = createRequire(__filename)
function settingsModule(): string {
    let dir = __dirname
    for (let i = 0; i < 9; i += 1) {
        for (const candidate of [
            path.join(dir, 'packages/harness/query-lab-settings.cjs'),
            path.join(dir, 'harness/query-lab-settings.cjs')
        ]) {
            if (fs.existsSync(candidate)) return candidate
        }
        dir = path.dirname(dir)
    }
    throw new Error('Query Lab settings validation is unavailable.')
}
const shared = harnessRequire(settingsModule()) as {
    structurallyComplete: (value: unknown) => boolean
    queryLabVisible: (flowType: unknown, settings: unknown) => boolean
}

export const structurallyComplete = shared.structurallyComplete
export const queryLabVisible = shared.queryLabVisible

const FORBIDDEN = /^(api_?key|password|providerinputs|endpoint|baseurl|connectionstring)$/i
const UNSAFE = new Set(['__proto__', 'prototype', 'constructor'])

function plain(value: unknown): value is Record<string, unknown> {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype)
}

function keys(value: Record<string, unknown>, allowed: readonly string[], path = ''): void {
    const ok = new Set(allowed)
    for (const key of Object.keys(value)) {
        if (UNSAFE.has(key) || FORBIDDEN.test(key) || !ok.has(key)) {
            throw new QueryLabError(400, 'QL_BAD_REQUEST', 'The Query Lab request contains an unsupported field.', {
                fields: [{ path: path ? `${path}.${key}` : key, code: 'unsupported' }]
            })
        }
    }
}

export function validateLlm(value: unknown): QueryLabLlm {
    if (!plain(value)) throw new QueryLabError(422, 'QL_CONFIG_INCOMPLETE', 'Complete the Query Lab model settings.')
    keys(value, ['provider', 'model', 'credentialId', 'temperature'], 'llm')
    const llm = value as QueryLabLlm
    if (!structurallyComplete(llm)) throw new QueryLabError(422, 'QL_CONFIG_INCOMPLETE', 'Complete the Query Lab model settings.')
    return {
        provider: llm.provider.trim(),
        model: llm.model.trim(),
        credentialId: llm.credentialId.trim(),
        temperature: llm.temperature
    }
}

function validateToken(value: Record<string, unknown>): void {
    if (
        value.expectedConfigRevision !== null &&
        (!Number.isInteger(value.expectedConfigRevision) || Number(value.expectedConfigRevision) < 1)
    )
        throw new QueryLabError(400, 'QL_BAD_REQUEST', 'The Query Lab configuration token is invalid.')
    if (typeof value.expectedChatflowUpdatedDate !== 'string' || !value.expectedChatflowUpdatedDate.trim())
        throw new QueryLabError(400, 'QL_BAD_REQUEST', 'The Query Lab flow token is required.')
}

export function validateConfigRequest(value: unknown): ConfigRequest {
    if (!plain(value)) throw new QueryLabError(400, 'QL_BAD_REQUEST', 'The Query Lab configuration request is invalid.')
    if (value.action === 'set')
        keys(value, ['action', 'enabled', 'catalogOnly', 'workspaceModel', 'llm', 'expectedConfigRevision', 'expectedChatflowUpdatedDate'])
    else keys(value, ['action', 'expectedConfigRevision', 'expectedChatflowUpdatedDate'])
    validateToken(value)
    if (value.action === 'disable' || value.action === 'clear') return value as ConfigRequest
    if (value.action !== 'set' || typeof value.enabled !== 'boolean')
        throw new QueryLabError(400, 'QL_BAD_REQUEST', 'The Query Lab configuration action is invalid.')
    const llm = value.llm === undefined ? undefined : validateLlm(value.llm)
    if (
        (value.workspaceModel !== undefined && (value.workspaceModel !== true || llm || value.catalogOnly !== undefined)) ||
        (value.catalogOnly !== undefined && (value.catalogOnly !== true || llm))
    )
        throw new QueryLabError(422, 'QL_CONFIG_INCOMPLETE', 'Choose either catalog access alone or a complete assistant configuration.')
    if (value.enabled && !llm && !value.catalogOnly && !value.workspaceModel)
        throw new QueryLabError(422, 'QL_CONFIG_INCOMPLETE', 'Complete and save the model settings to enable Query Lab.')
    return { ...value, llm } as ConfigRequest
}

export function parseSettings(chatbotConfig: unknown): QueryLabSettingsV1 | null {
    let parsed: any = chatbotConfig
    try {
        if (typeof parsed === 'string') parsed = parsed ? JSON.parse(parsed) : {}
    } catch {
        return null
    }
    const settings = parsed?.queryLab
    if (
        !plain(settings) ||
        settings.version !== 1 ||
        typeof settings.enabled !== 'boolean' ||
        !Number.isInteger(settings.revision) ||
        Number(settings.revision) < 1 ||
        (settings.workspaceModel !== undefined &&
            (settings.workspaceModel !== true || settings.llm !== undefined || settings.catalogOnly !== undefined)) ||
        (settings.catalogOnly !== undefined && (settings.catalogOnly !== true || settings.llm !== undefined)) ||
        (settings.llm !== undefined && !structurallyComplete(settings.llm))
    )
        return null
    return settings as QueryLabSettingsV1
}

export function assertExactRequest(value: unknown, allowed: readonly string[]): Record<string, unknown> {
    if (!plain(value)) throw new QueryLabError(400, 'QL_BAD_REQUEST', 'The Query Lab request is invalid.')
    keys(value, allowed)
    return value
}
