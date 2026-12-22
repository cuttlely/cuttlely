import client from './client'

const saveConfig = (chatflowId, body) => client.put(`/query-lab/${chatflowId}/config`, body)
const testConfig = (chatflowId, body) => client.post(`/query-lab/${chatflowId}/config/test`, body)

export default { saveConfig, testConfig }
