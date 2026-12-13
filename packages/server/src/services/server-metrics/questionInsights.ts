import { ChatType } from '../../Interface'

const INPUT_LENGTH = 1024
const themes = {
    'Infrastructure and operations': ['latency', 'outage', 'uptime', 'deployment', 'cpu', 'server ', 'database ', 'request rate'],
    'Access and configuration': ['permission', 'password', 'access key', 'api key', 'sign in', 'configure', 'settings', 'credential'],
    'Finance and billing': ['revenue', 'budget', 'invoice', 'billing', 'spend', 'cost ', 'profit', 'payment', 'arr '],
    'Sales and customers': ['customer', 'sales', 'renewal', 'account ', 'opportunit', 'pipeline', 'lead '],
    'Support and incidents': ['support', 'ticket', 'incident', 'escalat', 'bug', 'error'],
    'Data and reporting': ['report', 'chart', 'dataset', 'dashboard', 'query', 'trend', 'statistics', 'analysis', 'analytics']
}
const intents = {
    'Compare and analyze': ['compare', 'trend', 'why ', 'difference', 'breakdown', 'analy', 'forecast', 'highest', 'lowest'],
    'Get instructions': ['how do', 'how can', 'how to', 'steps to', 'explain', 'walk me through'],
    'Create or change': ['create', 'update', 'delete', 'send ', 'generate', 'export', 'schedule', 'build'],
    'Find facts': ['how many', 'how much', 'what ', 'which ', 'when ', 'where ', 'list', 'show ', 'find ', 'status']
}
const rules = { theme: themes, intent: intents }
const fallback = { theme: 'General', intent: 'Other' }
type Dimension = keyof typeof rules

export const questionOptions = {
    themes: [...Object.keys(themes), fallback.theme],
    intents: [...Object.keys(intents), fallback.intent],
    channels: [...Object.values(ChatType), 'Agent team API', 'Agent team chat']
}

export function nativeChannel(source: string) {
    return source === 'api' ? 'Agent team API' : source === 'schedule' ? ChatType.SCHEDULED : 'Agent team chat'
}

export function classifyQuestion(dimension: Dimension, question: string) {
    const text = question.slice(0, INPUT_LENGTH).toLowerCase()
    return Object.entries(rules[dimension]).find(([, words]) => words.some((word) => text.includes(word)))?.[0] ?? fallback[dimension]
}

// Both stores run the same ordered, keyword-based rules. Only static values
// from the rule definitions enter this expression. Filters are bound separately.
export function questionDimensionSql(dimension: Dimension) {
    const text = `LOWER(SUBSTR(question.content, 1, ${INPUT_LENGTH}))`
    const cases = Object.entries(rules[dimension]).map(([label, words]) => {
        const match = words.map((word) => `${text} LIKE '%${word}%'`).join(' OR ')
        return `WHEN ${match} THEN '${label}'`
    })
    return `CASE ${cases.join(' ')} ELSE '${fallback[dimension]}' END`
}
