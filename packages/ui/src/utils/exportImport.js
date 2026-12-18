import { getErrorMessage } from './errorHandler'
import { credentialById, replaceCredentialIds } from './credentialMarks'
import { generateExportFlowData } from './genericHelper'

function rethrowExport(error, prefix) {
    throw new Error(`${prefix} ${getErrorMessage(error)}`)
}

const sanitizeTool = (Tool) => {
    try {
        return Tool.map((tool) => {
            return {
                id: tool.id,
                name: tool.name,
                description: tool.description,
                color: tool.color,
                iconSrc: tool.iconSrc,
                schema: tool.schema,
                func: tool.func
            }
        })
    } catch (error) {
        throw new Error(`exportImport.sanitizeTool ${getErrorMessage(error)}`)
    }
}

const sanitizeChatflow = (ChatFlow, knownNodeNames, credentials) => {
    try {
        return ChatFlow.map((chatFlow) => {
            const sanitizeFlowData = generateExportFlowData(JSON.parse(chatFlow.flowData), knownNodeNames, credentials)
            return {
                id: chatFlow.id,
                name: chatFlow.name,
                flowData: stringify(sanitizeFlowData),
                type: chatFlow.type
            }
        })
    } catch (error) {
        rethrowExport(error, 'exportImport.sanitizeChatflow')
    }
}

const sanitizeVariable = (Variable) => {
    try {
        return Variable.map((variable) => {
            return {
                id: variable.id,
                name: variable.name,
                value: variable.value,
                type: variable.type
            }
        })
    } catch (error) {
        throw new Error(`exportImport.sanitizeVariable ${getErrorMessage(error)}`)
    }
}

const sanitizeAssistant = (Assistant, credentials) => {
    try {
        const named = Array.isArray(credentials) ? credentialById(credentials) : null
        return Assistant.map((assistant) => {
            if (!named) {
                return {
                    id: assistant.id,
                    details: assistant.details,
                    credential: assistant.credential,
                    iconSrc: assistant.iconSrc,
                    type: assistant.type
                }
            }
            const row = {
                id: assistant.id,
                details: assistant.details,
                iconSrc: assistant.iconSrc,
                type: assistant.type
            }
            if (Object.prototype.hasOwnProperty.call(assistant, 'credential')) row.credential = assistant.credential
            for (const key of Object.keys(assistant)) {
                if (key.endsWith('_CREDENTIAL_ID')) row[key] = assistant[key]
            }
            return replaceCredentialIds(row, named)
        })
    } catch (error) {
        throw new Error(`exportImport.sanitizeAssistant ${getErrorMessage(error)}`)
    }
}

const sanitizeCustomTemplate = (CustomTemplate) => {
    try {
        return CustomTemplate.map((customTemplate) => {
            return { ...customTemplate, usecases: JSON.stringify(customTemplate.usecases), workspaceId: undefined }
        })
    } catch (error) {
        throw new Error(`exportImport.sanitizeCustomTemplate ${getErrorMessage(error)}`)
    }
}

const sanitizeDocumentStore = (DocumentStore) => {
    try {
        return DocumentStore.map((documentStore) => {
            return { ...documentStore, workspaceId: undefined }
        })
    } catch (error) {
        throw new Error(`exportImport.sanitizeDocumentStore ${getErrorMessage(error)}`)
    }
}

const sanitizeExecution = (Execution) => {
    try {
        return Execution.map((execution) => {
            if (execution.agentflow) execution.agentflow.workspaceId = undefined
            return { ...execution, workspaceId: undefined }
        })
    } catch (error) {
        throw new Error(`exportImport.sanitizeExecution ${getErrorMessage(error)}`)
    }
}

export const stringify = (object) => {
    try {
        return JSON.stringify(object, null, 2)
    } catch (error) {
        throw new Error(`exportImport.stringify ${getErrorMessage(error)}`)
    }
}

export const exportData = (exportAllData, knownNodeNames, credentials) => {
    try {
        return {
            AgentFlow: sanitizeChatflow(exportAllData.AgentFlow, knownNodeNames, credentials),
            AgentFlowV2: sanitizeChatflow(exportAllData.AgentFlowV2, knownNodeNames, credentials),
            AssistantFlow: sanitizeChatflow(exportAllData.AssistantFlow, knownNodeNames, credentials),
            AssistantCustom: sanitizeAssistant(exportAllData.AssistantCustom, credentials),
            AssistantOpenAI: sanitizeAssistant(exportAllData.AssistantOpenAI, credentials),
            AssistantAzure: sanitizeAssistant(exportAllData.AssistantAzure, credentials),
            ChatFlow: sanitizeChatflow(exportAllData.ChatFlow, knownNodeNames, credentials),
            ChatMessage: exportAllData.ChatMessage,
            ChatMessageFeedback: exportAllData.ChatMessageFeedback,
            CustomTemplate: sanitizeCustomTemplate(exportAllData.CustomTemplate),
            DocumentStore: sanitizeDocumentStore(exportAllData.DocumentStore),
            DocumentStoreFileChunk: exportAllData.DocumentStoreFileChunk,
            Execution: sanitizeExecution(exportAllData.Execution),
            Tool: sanitizeTool(exportAllData.Tool),
            Variable: sanitizeVariable(exportAllData.Variable)
        }
    } catch (error) {
        rethrowExport(error, 'exportImport.exportData')
    }
}
