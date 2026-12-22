import client from './client'

const testPinnedQuery = (chatflowId, body) => client.post(`/pinned-queries/${chatflowId}/test`, body)

const suggestPinnedTypes = (chatflowId, body) => client.post(`/pinned-queries/${chatflowId}/suggest`, body)

const planBulkPinnedTest = (chatflowId, body) => client.post(`/pinned-queries/${chatflowId}/test-all/plan`, body)

const startBulkPinnedTest = (chatflowId, body) => client.post(`/pinned-queries/${chatflowId}/test-all`, body)

const getBulkPinnedTestStatus = (chatflowId, jobId) => client.get(`/pinned-queries/${chatflowId}/test-all/${jobId}`)

const cancelBulkPinnedTest = (chatflowId, jobId) => client.post(`/pinned-queries/${chatflowId}/test-all/${jobId}/cancel`)

export default {
    testPinnedQuery,
    suggestPinnedTypes,
    planBulkPinnedTest,
    startBulkPinnedTest,
    getBulkPinnedTestStatus,
    cancelBulkPinnedTest
}
