import client from './client'

const saveConfig = (chatflowId, body) => client.put(`/query-lab/${chatflowId}/config`, body)
const testConfig = (chatflowId, body) => client.post(`/query-lab/${chatflowId}/config/test`, body)
const catalog = (chatflowId, body, config = {}) => client.post(`/query-lab/${chatflowId}/catalog`, body, config)
const previewSync = (chatflowId, body, config = {}) => client.post(`/query-lab/${chatflowId}/preview-sync`, body, config)
const suggest = (chatflowId, body, config = {}) => client.post(`/query-lab/${chatflowId}/suggestions`, body, config)

export default { saveConfig, testConfig, catalog, previewSync, suggest }
