import fs from 'node:fs'

// Saved model credentials belong to the API fixture, outside the provider-neutral harness.
export async function fileCompletionGraph(post, key, repository) {
    const credential = await post('credentials', { name: 'QA file ack', credentialName: 'xaiApi', plainDataObj: { xaiApiKey: key } })
    const graph = JSON.parse(JSON.parse(fs.readFileSync(repository + '/samples/harnesses/calculator.canvas.json')).flowData)
    graph.nodes = graph.nodes.filter((node) => node.data.name !== 'calculator')
    graph.edges = graph.edges.filter((edge) => edge.source !== 'calculator_0')
    graph.nodes.find((node) => node.data.name === 'chatXAI').data.credential = credential.id
    Object.assign(graph.nodes.find((node) => node.data.name === 'harnessSpecialist').data.inputs, {
        enableFileAccess: true,
        enableCodeExecution: true,
        enableShell: false
    })
    return graph
}
