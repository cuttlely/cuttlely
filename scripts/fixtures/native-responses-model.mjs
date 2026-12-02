// Provider-specific node input stays outside the provider-neutral harness.
// The caller activates owned storage before invoking this fixture.
import { freshNodeInstance } from '../../packages/harness/bridge.mjs'

export async function syntheticResponsesTemplate() {
    const node = await freshNodeInstance('chatOpenAI')
    const template = await node.init(
        { id: 'synthetic-template', inputs: { modelName: 'gpt-5.6-luna', openAIApiKey: 'synthetic-key', streaming: false } },
        '',
        {}
    )
    return { node, template }
}
