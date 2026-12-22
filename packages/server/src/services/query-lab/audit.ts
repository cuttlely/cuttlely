export const QUERY_LAB_AUDIT_TYPES = ['query_lab_change', 'query_lab_access'] as const

export function queryLabAuditDetail(values: Record<string, unknown>): Record<string, unknown> {
    const allowed = new Set([
        'action',
        'chatflowId',
        'nodeId',
        'mappingId',
        'count',
        'durationMs',
        'provider',
        'model',
        'revision',
        'fingerprint',
        'reason'
    ])
    return Object.fromEntries(
        Object.entries(values).filter(([key, value]) => allowed.has(key) && ['string', 'number', 'boolean'].includes(typeof value))
    )
}
