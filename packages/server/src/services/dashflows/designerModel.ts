import { loadHarness } from '../harnesses'

export type ModelRef = { nodeName: string; modelName: string; credential: string }

export const modelConfig = ({ nodeName, modelName, credential }: ModelRef) => ({
    nodeName,
    credential,
    inputs:
        nodeName === 'chatOpenAI' && modelName === 'gpt-6.2-sol'
            ? { modelName, reasoning: true, reasoningEffort: 'high' }
            : { modelName, temperature: 0 }
})

export async function workspaceDesigner(workspace: string): Promise<ModelRef | null> {
    const mod = await loadHarness('./dashflows.mjs')
    const { designerModel } = await mod.dashStore().designerSettings(workspace)
    return designerModel ?? null
}
