const simple = (value) => value === null || ['boolean', 'number', 'string'].includes(typeof value)

export function lookupColumns(left, right, lookup) {
    const type = (columns, name) => columns.find((column) => column.name === name)?.type
    const keyType = type(left, lookup.leftKey)
    const fieldType = type(right, lookup.field)
    if (!keyType || keyType !== type(right, lookup.rightKey) || !fieldType || type(left, lookup.alias))
        throw new Error('Select matching tested key types and an unused output name for the lookup.')
    return [...left, { name: lookup.alias, type: fieldType }]
}

// A left join onto a unique key adds one attribute and never multiplies a deal or its amount.
export function lookupRows(left, right, lookup) {
    const values = new Map()
    for (const row of right) {
        const key = row[lookup.rightKey],
            value = row[lookup.field]
        if (!simple(key) || !simple(value)) throw new Error('Lookup keys and values must be tested scalar fields.')
        if (key === null) continue
        if (values.has(key)) throw new Error('The lookup key occurs more than once. Aggregate the lookup dataset before joining.')
        values.set(key, value)
    }
    return left.map((row) => {
        const key = row[lookup.leftKey]
        if (!simple(key) || Object.hasOwn(row, lookup.alias)) throw new Error('The lookup key is missing or its output name is in use.')
        return { ...row, [lookup.alias]: values.get(key) ?? null }
    })
}
