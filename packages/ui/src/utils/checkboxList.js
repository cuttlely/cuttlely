// Helpers for an asyncMultiOptions input shown as a checkbox list. The saved value is the same JSON array of
// option names the dropdown saves, and an empty selection saves an empty string.

// PostgreSQL folds unquoted ASCII letters, but preserves every character inside quoted identifiers.
// Parse the two identifiers together: a dot or doubled quote inside a quoted name is part of that name.
const IDENTIFIER = '(?:[A-Za-z_\\u0080-\\uffff][A-Za-z0-9_$\\u0080-\\uffff]*|"(?:[^"\\u0000]|"")+")'
const SQL_SPACE = '[ \\t\\r\\n\\f\\v]*'
const QUALIFIED_NAME = new RegExp(`^${SQL_SPACE}(${IDENTIFIER})${SQL_SPACE}\\.${SQL_SPACE}(${IDENTIFIER})${SQL_SPACE}$`)

export function relationNameKey(name) {
    const text = String(name)
    const match = text.match(QUALIFIED_NAME)
    const identifier = (part) =>
        part.startsWith('"') ? part.slice(1, -1).replace(/""/g, '"') : part.replace(/[A-Z]/g, (letter) => letter.toLowerCase())
    // Unrecognized spellings retain their exact identity and remain selected; they never become an empty scope.
    return JSON.stringify(match ? [identifier(match[1]), identifier(match[2])] : [text])
}

// Only the PostgreSQL picker uses these semantics. splitOptions also serves generic dropdowns.
export function relationChoices(choices) {
    const seen = new Set()
    return choices.filter((option) => {
        const key = relationNameKey(option.name)
        if (seen.has(key)) return false
        seen.add(key)
        return true
    })
}

export function reconcileNames(names, choices) {
    const known = new Map(relationChoices(choices).map((option) => [relationNameKey(option.name), option.name]))
    const seen = new Set()
    const reconciled = []
    for (const name of names) {
        const key = relationNameKey(name)
        if (seen.has(key)) continue
        seen.add(key)
        reconciled.push(known.get(key) || name)
    }
    return reconciled
}

export function selectedNames(value) {
    if (Array.isArray(value)) return value.filter((item) => typeof item === 'string')
    if (typeof value !== 'string' || !value || value === 'choose an option') return []
    try {
        const parsed = JSON.parse(value)
        return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : []
    } catch {
        return []
    }
}

export function savedValue(names) {
    return names.length ? JSON.stringify(names) : ''
}

// Options named "error" are messages from the load method, not choices.
export function splitOptions(options) {
    const list = Array.isArray(options) ? options : []
    return {
        choices: list.filter((option) => option && option.name && option.name !== 'error'),
        messages: list.filter((option) => option && option.name === 'error')
    }
}

// Keeps the list order, so a saved selection reads the same way the picker lists it.
export function toggleName(names, choices, name) {
    const next = new Map(reconcileNames(names, choices).map((item) => [relationNameKey(item), item]))
    const key = relationNameKey(name)
    if (next.has(key)) next.delete(key)
    else next.set(key, name)
    const ordered = relationChoices(choices)
        .map((option) => option.name)
        .filter((item) => next.has(relationNameKey(item)))
    const known = new Set(ordered.map(relationNameKey))
    const missing = [...next.values()].filter((item) => !known.has(relationNameKey(item)))
    return [...ordered, ...missing]
}

export function filterChoices(choices, text) {
    const needle = String(text || '')
        .trim()
        .toLowerCase()
    if (!needle) return choices
    return choices.filter((option) => `${option.label || option.name} ${option.description || ''}`.toLowerCase().includes(needle))
}

// A saved name the database no longer lists stays selected until it is cleared, so it is shown.
export function missingNames(names, choices) {
    const known = new Set(choices.map((option) => relationNameKey(option.name)))
    return reconcileNames(names, []).filter((name) => !known.has(relationNameKey(name)))
}

export function selectionSummary(names, choices) {
    if (!names.length) return 'None ticked: the analyst can query every table this login can read.'
    const selected = reconcileNames(names, choices)
    const unlisted = missingNames(selected, choices).length
    const kept = unlisted ? ` ${unlisted} saved selection${unlisted === 1 ? '' : 's'} not listed; kept until unticked.` : ''
    return `${selected.length - unlisted} of ${relationChoices(choices).length} ticked.${kept} Queries that read anything else are refused.`
}
