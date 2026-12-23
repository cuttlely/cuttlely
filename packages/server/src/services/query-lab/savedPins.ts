// Read the two canvas encodings without loading the execution service or invoking a tool.
// Distinguish a malformed list from a connection with no saved queries.
export function savedPins(value: unknown): unknown[] | null {
    if (value == null || value === '') return []
    let pins = value
    if (typeof value === 'string') {
        try {
            pins = JSON.parse(value)
        } catch {
            return null
        }
    }
    return Array.isArray(pins) ? pins : null
}
