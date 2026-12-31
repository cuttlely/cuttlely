// A template preview is not an editor. The keyboard must not delete a card, and cards are not selectable.
export const templatePreviewProps = {
    deleteKeyCode: null,
    elementsSelectable: false
}

// Backspace and Delete leave the cards when the preview props are in force.
export function cardsAfterPreviewKey(nodes, key, props = templatePreviewProps) {
    const list = Array.isArray(nodes) ? nodes : []
    if (props.deleteKeyCode == null || props.elementsSelectable === false) return list
    const allowed = Array.isArray(props.deleteKeyCode) ? props.deleteKeyCode : [props.deleteKeyCode]
    if (!allowed.includes(key)) return list
    return list.filter((node) => !node.selected)
}

export const templateAddress = (template) =>
    (template.type === 'AgentflowV2' ? '/v2/marketplace/' : '/marketplace/') +
    template.id +
    '?' +
    new URLSearchParams({ type: template.type, name: template.templateName || template.name })

export const findTemplate = (list, { id, type, name }) =>
    list.find((template) => id && template.id === id) ||
    list.find((template) => type && name && template.type === type && (template.templateName || template.name) === name) ||
    null

export const loadTemplate = async (address, state, api, can) => {
    if (state?.flowData) return state
    const fetchList = async (permission, request) => {
        if (!can(permission)) return []
        try {
            const response = await request()
            return Array.isArray(response.data) ? response.data : []
        } catch {
            return []
        }
    }
    const lists = await Promise.all([
        fetchList('templates:marketplace', () => api.getAllTemplatesFromMarketplaces()),
        fetchList('templates:custom', () => api.getAllCustomTemplates())
    ])
    const template = findTemplate(lists.flat(), address)
    return template ? { ...template, name: template.name || template.templateName } : null
}
