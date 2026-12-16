import { AccessKeyPolicyError } from './errors'

export type CreatorBinding = { workspaceId: string; principalId: string; datasetId: string; evaluatorId: string }
const fields: (keyof CreatorBinding)[] = ['workspaceId', 'principalId', 'datasetId', 'evaluatorId']

/** Operator approval is by immutable workspace + principal IDs. Never accept a client-selected test policy. */
export function creatorBinding(workspaceId: string, principalId: string): CreatorBinding {
    const denied = () =>
        new AccessKeyPolicyError('Ask the server operator to configure one approved CLI creator binding for this access key.')
    const raw = process.env.CUTTLELY_CLI_CREATORS
    if (!raw || raw.length > 262144) throw denied()
    let rows: unknown
    try {
        rows = JSON.parse(raw)
    } catch {
        throw denied()
    }
    if (!Array.isArray(rows) || rows.length > 500) throw denied()
    const seen = new Set<string>()
    let match: CreatorBinding | undefined
    for (const row of rows) {
        if (
            !row ||
            typeof row !== 'object' ||
            Array.isArray(row) ||
            Object.keys(row).length !== fields.length ||
            fields.some((field) => typeof row[field] !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(row[field]))
        )
            throw denied()
        const identity = row.workspaceId + ':' + row.principalId
        if (seen.has(identity)) throw denied()
        seen.add(identity)
        if (row.workspaceId === workspaceId && row.principalId === principalId) match = row
    }
    if (!match) throw denied()
    return match
}
