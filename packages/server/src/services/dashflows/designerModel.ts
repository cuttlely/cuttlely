import { AppError } from '../../errors/appError'
import { contextFor, loadHarness } from '../harnesses'
import { chatModelAsk } from '../builder/model'

type ModelRef = { nodeName: string; modelName: string; credential: string }

// Store a reference only. The harness still owns all data access. In particular
// a request cannot supply endpoint URLs, provider inputs, instructions or keys.
export async function checkedModel(ref: unknown, workspace: string) {
    const { nodeName, modelName, credential } = (ref || {}) as ModelRef
    if (
        !workspace ||
        !ref ||
        typeof ref !== 'object' ||
        Array.isArray(ref) ||
        Object.keys(ref).some((k) => !['nodeName', 'modelName', 'credential'].includes(k)) ||
        typeof nodeName !== 'string' ||
        !/^[\w-]{1,120}$/.test(nodeName) ||
        typeof modelName !== 'string' ||
        !/^[\w.:/-]{1,120}$/.test(modelName) ||
        modelName.includes('://') ||
        typeof credential !== 'string' ||
        !credential ||
        credential.length > 160
    )
        throw new AppError(422, 'Select a chat model and workspace credential.')
    const { componentNodes } = await contextFor({ workspaceId: workspace })
    const node: any = Object.prototype.hasOwnProperty.call(componentNodes, nodeName) && componentNodes[nodeName]
    const types =
        node?.credential?.credentialNames ||
        (Array.isArray(node?.inputs) ? node.inputs : node?.inputParams)?.find((i: any) => i.type === 'credential')?.credentialNames
    if (node?.category !== 'Chat Models' || !Array.isArray(types)) throw new AppError(422, 'Choose a supported chat model.')
    const { default: credentials } = await import('../credentials')
    await credentials.assertCredentialInWorkspace(credential, workspace)
    const keys = await credentials.getAllCredentials(undefined, workspace)
    if (!keys?.some((k) => k.id === credential && types.includes(k.credentialName)))
        throw new AppError(403, 'Choose a compatible workspace credential.')
    return { nodeName, modelName, credential }
}

export const modelConfig = ({ nodeName, modelName, credential }: ModelRef) => ({
    nodeName,
    credential,
    inputs: { modelName, temperature: 0 }
})

export async function workspaceDesigner(workspace: string): Promise<ModelRef | null> {
    const mod = await loadHarness('./dashflows.mjs')
    const { designerModel } = await mod.dashStore().designerSettings(workspace)
    return designerModel ?? null
}

export async function testDesigner(ref: unknown, workspace: string) {
    const model = modelConfig(await checkedModel(ref, workspace))
    const { componentNodes, flowOptions } = await contextFor({ workspaceId: workspace })
    try {
        const ask = await chatModelAsk(
            { name: model.nodeName, credential: model.credential, inputs: model.inputs },
            componentNodes,
            flowOptions
        )
        const response = await ask([
            { role: 'system', content: 'Respond in JSON only.' },
            { role: 'user', content: 'For a chart showing sales over time, return exactly {"kind":"trend"}.' }
        ])
        if (response.length > 1000 || JSON.parse(response)?.kind !== 'trend') throw Error()
    } catch {
        throw new AppError(422, 'The model did not return a valid test chart. Check the credential and model name.')
    }
}
