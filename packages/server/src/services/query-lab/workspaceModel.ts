import { QueryLabError, QueryLabLlm, QueryLabSettingsV1 } from './types'
import { validateLlm } from './validation'

// Use the same workspace preference store as Grasp. A reference stays here,
// never in a harness export, catalog response or model availability check.
async function preferences(workspaceId: string) {
    if (!workspaceId) throw new QueryLabError(403, 'QL_FORBIDDEN', 'Choose a workspace.')
    const { loadHarness } = await import('../harnesses')
    return (await loadHarness('./dashflows.mjs')).dashStore()
}

export async function readWorkspaceModel(workspaceId: string): Promise<QueryLabLlm | null> {
    const settings = await (await preferences(workspaceId)).designerSettings(workspaceId)
    return settings.queryLabModel == null ? null : validateLlm(settings.queryLabModel)
}
export async function saveWorkspaceModel(workspaceId: string, model: QueryLabLlm | null) {
    const llm = model === null ? null : validateLlm(model)
    if (llm) {
        const { checkedQueryLabModel } = await import('./config')
        await checkedQueryLabModel(llm, workspaceId)
    }
    await (await preferences(workspaceId)).saveDesignerSettings(workspaceId, { queryLabModel: llm })
}

// Resolve only after workspace and harness authorization. Never fall back from
// a broken local configuration, or activate suggestions on a catalog-only flow.
export async function resolveLabModel(
    settings: Pick<QueryLabSettingsV1, 'workspaceModel' | 'catalogOnly' | 'llm'> | null,
    workspaceId: string
) {
    if (settings?.workspaceModel === true && settings.catalogOnly === undefined && settings.llm === undefined) {
        const model = await readWorkspaceModel(workspaceId)
        if (!model)
            throw new QueryLabError(
                422,
                'QL_CONFIG_INCOMPLETE',
                'Ask the owner to set a Query Lab model in Server Settings or enable Query Lab without AI.'
            )
        return model
    }
    return settings?.catalogOnly === undefined && settings?.workspaceModel === undefined ? settings?.llm : undefined
}
