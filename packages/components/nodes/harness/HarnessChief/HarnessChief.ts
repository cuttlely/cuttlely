import { INode, INodeData, INodeParams } from '../../../src/Interface'

class HarnessChief_Harness implements INode {
    label: string
    name: string
    version: number
    description: string
    type: string
    icon: string
    category: string
    baseClasses: string[]
    inputs: INodeParams[]

    constructor() {
        this.label = 'Harness Prime'
        this.name = 'harnessChief'
        this.version = 1.9
        this.type = 'HarnessChief'
        this.icon = 'harness.svg'
        this.category = 'Harness'
        this.description =
            'Harness Prime of a named harness. Requires a chat model. If that node needs a credential, select it there. Specialists without their own chat model use the same model and credential.'
        this.baseClasses = [this.type]
        this.inputs = [
            {
                label: 'Chat Model',
                name: 'chatModel',
                type: 'BaseChatModel',
                description: 'Required. Connect a chat model. If that node needs a credential, select it there.'
            },
            {
                label: 'Fallback Chat Model',
                name: 'fallbackModel',
                type: 'BaseChatModel',
                optional: true,
                description:
                    'Optional. Used when the chat model is slow or returns 503. Connect another chat model and select its credential there. With nothing connected, that failure is returned as-is.'
            },
            {
                label: 'Specialists',
                name: 'specialists',
                type: 'HarnessSpecialist',
                list: true,
                optional: true,
                description: 'Connect every specialist on this roster.'
            },
            {
                label: 'Execution Mode',
                name: 'executionMode',
                type: 'options',
                default: 'router',
                options: [
                    { label: 'Router', name: 'router', description: 'Cuttlely schedules and runs the specialist tasks.' },
                    { label: 'Agent', name: 'agent', description: 'Harness Prime decides when to call specialists and writes the answer.' }
                ],
                description: 'Default mode for this harness. Try uses the saved draft. Publish to apply the change to live runs.'
            },
            {
                label: 'Instructions',
                name: 'instructions',
                type: 'string',
                rows: 4,
                optional: true,
                placeholder: 'How Harness Prime should brief the specialists'
            },
            {
                label: 'Default Specialist',
                name: 'defaultSpecialist',
                type: 'string',
                optional: true,
                additionalParams: true,
                placeholder: 'knowledge',
                description:
                    'Optional. When the routing reply cannot be read, even after one retry, the request goes to this specialist only. Empty means the first specialist on the roster.'
            }
        ]
    }

    async run(_nodeData: INodeData): Promise<string> {
        const error = new Error('Harness Prime is saved with the harness. A chat flow runs it by selecting the harness name.') as Error & {
            harnessError?: boolean
        }
        error.harnessError = true
        throw error
    }
}

module.exports = { nodeClass: HarnessChief_Harness }
