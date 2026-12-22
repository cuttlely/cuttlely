export function queryLabSettings(chatbotConfig) {
    try {
        const config = typeof chatbotConfig === 'string' ? JSON.parse(chatbotConfig) : chatbotConfig
        return config?.queryLab?.version === 1 ? config.queryLab : null
    } catch {
        return null
    }
}

export function queryLabVisible(flowType, settings) {
    const llm = settings?.llm
    return Boolean(
        flowType === 'HARNESS' &&
            settings?.version === 1 &&
            settings.enabled === true &&
            typeof llm?.provider === 'string' &&
            llm.provider &&
            typeof llm?.model === 'string' &&
            llm.model &&
            typeof llm?.credentialId === 'string' &&
            llm.credentialId
    )
}
