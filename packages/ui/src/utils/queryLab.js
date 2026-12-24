export function queryLabSettings(chatbotConfig) {
    try {
        const config = typeof chatbotConfig === 'string' ? JSON.parse(chatbotConfig) : chatbotConfig
        return config?.queryLab?.version === 1 ? config.queryLab : null
    } catch {
        return null
    }
}

export function queryLabVisible(flowType, settings) {
    if (settings?.workspaceModel !== undefined || settings?.catalogOnly !== undefined)
        return (
            flowType === 'HARNESS' &&
            settings.version === 1 &&
            settings.enabled === true &&
            settings.llm === undefined &&
            ((settings.workspaceModel === true && settings.catalogOnly === undefined) ||
                (settings.catalogOnly === true && settings.workspaceModel === undefined))
        )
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

export function reconcileLiveUpdatedDate(current, next) {
    if (typeof next !== 'string' || !next) return current || ''
    if (!current || current === next) return next
    const currentTime = Date.parse(current)
    const nextTime = Date.parse(next)
    if (!Number.isNaN(currentTime) && !Number.isNaN(nextTime) && nextTime > currentTime) {
        return next
    }
    return current
}
