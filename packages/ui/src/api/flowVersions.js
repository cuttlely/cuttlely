import client from './client'

const getStatus = () => client.get('/flow-versions/status')
const listVersions = (chatflowId) => client.get(`/flow-versions/${encodeURIComponent(chatflowId)}`)
const getVersion = (chatflowId, sha) => client.get(`/flow-versions/${encodeURIComponent(chatflowId)}/${encodeURIComponent(sha)}`)
const diffVersion = (chatflowId, sha, against = 'previous') =>
    client.get(`/flow-versions/${encodeURIComponent(chatflowId)}/${encodeURIComponent(sha)}/diff`, { params: { against } })
const restoreVersion = (chatflowId, sha) =>
    client.post(`/flow-versions/${encodeURIComponent(chatflowId)}/${encodeURIComponent(sha)}/restore`)

// Copy to GitHub and the Dev or Prod label. Server-wide, for the owner only.
const getGithub = () => client.get('/flow-versions/github')
const listGithubRepos = (body) => client.post('/flow-versions/github/repos', body)
const listGithubBranches = (body) => client.post('/flow-versions/github/branches', body)
const createGithubRepo = (body) => client.post('/flow-versions/github/repos/new', body)
const connectGithub = (body) => client.put('/flow-versions/github', body)
const disconnectGithub = () => client.delete('/flow-versions/github')
const syncGithub = (reviewId, acknowledgeOverwrite) =>
    client.post(
        '/flow-versions/github/push',
        reviewId ? { reviewId, ...(acknowledgeOverwrite === true ? { acknowledgeOverwrite: true } : {}) } : undefined
    )
const getGithubReviewFile = (reviewId, file) => client.get('/flow-versions/github/review', { params: { reviewId, file } })
const setEnvironment = (environment, environments) =>
    client.put('/flow-versions/environment', environments ? { environment, environments } : { environment })

// Promote, on a server labeled Prod: new versions from Dev. For the owner only.
const incomingPath = (chatflowId) => `/flow-versions/incoming/${encodeURIComponent(chatflowId)}`
const listIncoming = () => client.get('/flow-versions/incoming')
const getIncoming = (chatflowId) => client.get(incomingPath(chatflowId))
const promote = (chatflowId, sha) => client.post(`${incomingPath(chatflowId)}/promote`, { sha })
// The behavior check, in the shape the publish check panel uses.
const promoteCheckApi = {
    getCheckSetup: (chatflowId) => client.get(`${incomingPath(chatflowId)}/check`),
    startCheck: (chatflowId, questionsOrBody, includeRiskySteps = false) => {
        const body =
            questionsOrBody && typeof questionsOrBody === 'object' && !Array.isArray(questionsOrBody)
                ? questionsOrBody
                : { questions: questionsOrBody, includeRiskySteps }
        return client.post(`${incomingPath(chatflowId)}/check`, body)
    },
    getCheck: (chatflowId, checkId) => client.get(`${incomingPath(chatflowId)}/check/${encodeURIComponent(checkId)}`),
    stopCheck: (chatflowId, checkId) => client.delete(`${incomingPath(chatflowId)}/check/${encodeURIComponent(checkId)}`)
}

export default {
    getGithub,
    listGithubRepos,
    listGithubBranches,
    createGithubRepo,
    connectGithub,
    disconnectGithub,
    syncGithub,
    getGithubReviewFile,
    setEnvironment,
    listIncoming,
    getIncoming,
    promote,
    promoteCheckApi,
    getStatus,
    listVersions,
    getVersion,
    diffVersion,
    restoreVersion
}
