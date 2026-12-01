// Tuple positions and limits remain enforced by each operation's runtime validator.
// Every nested array needs an item schema for function-calling providers.
export function fileBlocksSchema(typedCells = false) {
    const string = { type: 'string' }
    const cell = typedCells ? { anyOf: [string, { type: 'number' }, { type: 'boolean' }, { type: 'null' }] } : string
    const headers = { type: 'array', items: string }
    const rows = { type: 'array', items: { type: 'array', items: cell } }
    const table = { type: 'array', items: { anyOf: [headers, rows] } }
    return {
        type: 'array',
        description:
            'JSON [kind,value] arrays, for example [["h","Summary"],["p","Verified text"],["table",[["Item","Value"],[["Example","10"]]]]]. A table value is exactly [headers,rows].',
        items: { type: 'array', items: { anyOf: [string, table] } }
    }
}
