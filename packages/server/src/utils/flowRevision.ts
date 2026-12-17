import { randomUUID } from 'crypto'

export const FLOW_REVISION_FIELDS = ['liveIncarnation', 'liveGeneration', 'draftGeneration', 'cliDraftPrincipalId'] as const

// select:false keeps these off normal reads, but TypeORM save can return the
// inserted entity with the generated version and the supplied incarnation.
export function withoutFlowRevision<T extends object>(row: T): T {
    if (!FLOW_REVISION_FIELDS.some((field) => field in row)) return row
    const copy = { ...row }
    for (const field of FLOW_REVISION_FIELDS) Reflect.deleteProperty(copy, field)
    return copy
}

// Promotion can reuse a deleted flow ID. Even an identical canvas must start
// a new lifetime. The database supplies the initial generation.
export function newLiveFlow<T extends object>(row: T): T & { liveIncarnation: string } {
    const fresh = { ...withoutFlowRevision(row), liveIncarnation: randomUUID() }
    Reflect.deleteProperty(fresh, 'cliUnpublished')
    return fresh
}
