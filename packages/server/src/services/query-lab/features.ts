import { QueryLabError } from './types'
import { queryLabVisible } from './validation'

export const FEATURE_FLAG_KEYS = ['contractEnabled', 'advisoryChecksEnabled', 'expectedResultsEnabled', 'lineageEnabled'] as const
export type FeatureFlagKey = (typeof FEATURE_FLAG_KEYS)[number]

export type QueryLabFeatureState = {
    revision: number
    contractEnabled: boolean
    advisoryChecksEnabled: boolean
    expectedResultsEnabled: boolean
    lineageEnabled: boolean
    activeContractId: string | null
    activeRevision: number | null
}

export const DEFAULT_FEATURE_STATE: QueryLabFeatureState = {
    revision: 0,
    contractEnabled: false,
    advisoryChecksEnabled: false,
    expectedResultsEnabled: false,
    lineageEnabled: false,
    activeContractId: null,
    activeRevision: null
}

export function featureStateFromRow(row: Partial<QueryLabFeatureState> | null | undefined): QueryLabFeatureState {
    if (!row) return { ...DEFAULT_FEATURE_STATE }
    return {
        revision: Number.isInteger(row.revision) ? Number(row.revision) : 0,
        contractEnabled: row.contractEnabled === true,
        advisoryChecksEnabled: row.advisoryChecksEnabled === true,
        expectedResultsEnabled: row.expectedResultsEnabled === true,
        lineageEnabled: row.lineageEnabled === true,
        activeContractId: typeof row.activeContractId === 'string' && row.activeContractId ? row.activeContractId : null,
        activeRevision: Number.isInteger(row.activeRevision) ? Number(row.activeRevision) : null
    }
}

export function contractsEffective(flowType: unknown, settings: unknown, state: QueryLabFeatureState | null | undefined): boolean {
    return queryLabVisible(flowType, settings) && featureStateFromRow(state).contractEnabled === true
}

export function advisoryChecksEffective(flowType: unknown, settings: unknown, state: QueryLabFeatureState | null | undefined): boolean {
    const current = featureStateFromRow(state)
    return contractsEffective(flowType, settings, current) && current.advisoryChecksEnabled === true && Boolean(current.activeContractId)
}

const UNSAFE = new Set(['__proto__', 'prototype', 'constructor'])

function plain(value: unknown): value is Record<string, unknown> {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype)
}

export function validateFeatureUpdate(body: unknown): {
    expectedStateRevision: number
    flags: Record<FeatureFlagKey, boolean>
} {
    if (!plain(body)) throw new QueryLabError(400, 'QL_BAD_REQUEST', 'The Query Lab feature request is invalid.')
    const allowed = new Set<string>(['expectedStateRevision', ...FEATURE_FLAG_KEYS])
    for (const key of Object.keys(body)) {
        if (UNSAFE.has(key) || !allowed.has(key)) {
            throw new QueryLabError(400, 'QL_BAD_REQUEST', 'The Query Lab request contains an unsupported field.', {
                fields: [{ path: key, code: 'unsupported' }]
            })
        }
    }
    if (!Number.isInteger(body.expectedStateRevision) || Number(body.expectedStateRevision) < 0) {
        throw new QueryLabError(400, 'QL_BAD_REQUEST', 'The Query Lab feature token is invalid.')
    }
    const flags = {} as Record<FeatureFlagKey, boolean>
    for (const key of FEATURE_FLAG_KEYS) {
        if (typeof body[key] !== 'boolean') {
            throw new QueryLabError(400, 'QL_BAD_REQUEST', 'Each Query Lab feature flag must be an exact boolean.', {
                fields: [{ path: key, code: 'invalid' }]
            })
        }
        flags[key] = body[key] as boolean
    }
    return { expectedStateRevision: Number(body.expectedStateRevision), flags }
}

export function publicFeatureState(flowType: unknown, settings: unknown, state: QueryLabFeatureState) {
    const visible = queryLabVisible(flowType, settings)
    return {
        queryLabEnabled: visible,
        revision: state.revision,
        contractEnabled: visible && state.contractEnabled,
        advisoryChecksEnabled: visible && state.advisoryChecksEnabled,
        expectedResultsEnabled: visible && state.expectedResultsEnabled,
        lineageEnabled: visible && state.lineageEnabled,
        activeContractId: visible && state.contractEnabled ? state.activeContractId : null,
        activeRevision: visible && state.contractEnabled ? state.activeRevision : null,
        contractsEffective: contractsEffective(flowType, settings, state)
    }
}
