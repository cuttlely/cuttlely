'use strict'

function structurallyComplete(llm) {
    return Boolean(
        llm &&
            typeof llm === 'object' &&
            !Array.isArray(llm) &&
            typeof llm.provider === 'string' &&
            llm.provider.trim() &&
            typeof llm.model === 'string' &&
            llm.model.trim() &&
            typeof llm.credentialId === 'string' &&
            llm.credentialId.trim() &&
            typeof llm.temperature === 'number' &&
            Number.isFinite(llm.temperature) &&
            llm.temperature >= 0 &&
            llm.temperature <= 2
    )
}

function queryLabVisible(flowType, settings) {
    return (
        flowType === 'HARNESS' &&
        settings?.version === 1 &&
        settings.enabled === true &&
        (settings.workspaceModel !== undefined || settings.catalogOnly !== undefined
            ? settings.llm === undefined &&
              ((settings.workspaceModel === true && settings.catalogOnly === undefined) ||
                  (settings.catalogOnly === true && settings.workspaceModel === undefined))
            : structurallyComplete(settings.llm))
    )
}

module.exports = { structurallyComplete, queryLabVisible }
