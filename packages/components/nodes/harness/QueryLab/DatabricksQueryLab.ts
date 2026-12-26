import { INode, INodeParams, ICommonObject, INodeData } from '../../../src/Interface'
import { projectionTool, scopeInputs } from './projectionTool'

class DatabricksQueryLab implements INode {
    label: string
    name: string
    type: string
    category: string
    version: number
    icon: string
    description: string
    baseClasses: string[]
    inputs: INodeParams[]
    credential: INodeParams
    constructor() {
        this.name = 'databricksQueryLab'
        this.label = 'Databricks · Query Lab'
        this.type = 'Databricks Query Lab Tool'
        this.version = 1
        this.icon = 'source.svg'
        this.category = 'Tools'
        this.baseClasses = ['Tool']
        this.description = 'Read selected Databricks fields in a Harness. Connect to a specialist, then choose its scope in Query Lab.'
        this.credential = { label: 'Connect credential', name: 'credential', type: 'credential', credentialNames: ['DatabricksQueryLab'] }
        this.inputs = scopeInputs()
    }
    async init(nodeData: INodeData, _input: string, options: ICommonObject) {
        return projectionTool('databricks', nodeData, options)
    }
}
module.exports = { nodeClass: DatabricksQueryLab }
