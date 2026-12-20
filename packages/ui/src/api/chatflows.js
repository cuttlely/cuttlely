import client from './client'
import { baseURL } from '@/store/constant'

const isCrossOriginApi = () => {
    if (typeof window === 'undefined' || !baseURL) return false
    try {
        return new URL(baseURL, window.location.href).origin !== window.location.origin
    } catch {
        return false
    }
}

const getAllChatflows = (params) => client.get('/chatflows?type=CHATFLOW', { params })

const getAllAgentflows = (type, params) => client.get(`/chatflows?type=${type}`, { params })

const getSpecificChatflow = (id, config) => (config ? client.get(`/chatflows/${id}`, config) : client.get(`/chatflows/${id}`))

const getSpecificChatflowFromPublicEndpoint = async (id, grant) => {
    const headers = grant ? { 'x-cuttlely-chat-unlock': grant } : {}
    if (!isCrossOriginApi()) {
        return client.get(`/public-chatflows/${id}`, { headers, skipAuthLogout: true })
    }
    try {
        return await client.get(`/public-chatflows/${id}`, { headers, withCredentials: false, skipAuthLogout: true })
    } catch (error) {
        if (error?.response?.status === 401 && error?.response?.data?.passwordRequired !== true) {
            return client.get(`/public-chatflows/${id}`, { headers, withCredentials: true, skipAuthLogout: true })
        }
        throw error
    }
}

const unlockPublicChatflow = (id, password) =>
    client.post(
        `/public-chatflows/${encodeURIComponent(id)}/unlock`,
        { password },
        {
            skipAuthLogout: true,
            ...(isCrossOriginApi() ? { withCredentials: false } : {})
        }
    )

const createNewChatflow = (body) => client.post(`/chatflows`, body)

const updateChatflow = (id, body) => client.put(`/chatflows/${id}`, body)

const deleteChatflow = (id) => client.delete(`/chatflows/${id}`)

const getIsChatflowStreaming = (id) => client.get(`/chatflows-streaming/${id}`)

const getAllowChatflowUploads = (id) => client.get(`/chatflows-uploads/${id}`)

const getHasChatflowChanged = (id, lastUpdatedDateTime) => client.get(`/chatflows/has-changed/${id}/${lastUpdatedDateTime}`)

const setWebhookSecret = (id) => client.post(`/chatflows/${id}/webhook-secret`)

const clearWebhookSecret = (id) => client.delete(`/chatflows/${id}/webhook-secret`)

const getScheduleStatus = (id) => client.get(`/chatflows/${id}/schedule/status`)

const toggleScheduleEnabled = (id, enabled) => client.patch(`/chatflows/${id}/schedule/enabled`, { enabled })

const getScheduleTriggerLogs = (id, params) => client.get(`/chatflows/${id}/schedule/trigger-logs`, { params })

const deleteScheduleTriggerLogs = (id, logIds) => client.delete(`/chatflows/${id}/schedule/trigger-logs`, { data: { logIds } })

export default {
    getAllChatflows,
    getAllAgentflows,
    getSpecificChatflow,
    getSpecificChatflowFromPublicEndpoint,
    unlockPublicChatflow,
    createNewChatflow,
    updateChatflow,
    deleteChatflow,
    getIsChatflowStreaming,
    getAllowChatflowUploads,
    getHasChatflowChanged,
    setWebhookSecret,
    clearWebhookSecret,
    getScheduleStatus,
    toggleScheduleEnabled,
    getScheduleTriggerLogs,
    deleteScheduleTriggerLogs
}
