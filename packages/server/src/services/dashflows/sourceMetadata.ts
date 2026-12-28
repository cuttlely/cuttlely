import { loadHarness } from '../harnesses'

// Both catalog routes describe the same tested schema and parameter controls.
export async function sourceMetadata(items: any[], kind?: string) {
    const contract = await loadHarness('./dashflow-card-contract.mjs')
    const { PARAM_TYPE_WORDS } = await loadHarness('./dashflows.mjs')
    return items.map((item) => ({
        ...item,
        columns: (item.columns || []).map((column: any) => ({ ...column, role: contract.columnRole(column.type) })),
        params: (item.params || []).map((param: any) => ({
            ...param,
            control: contract.paramControl(param),
            help: [
                PARAM_TYPE_WORDS[param.type] || 'a valid value',
                param.required ? 'required' : 'optional',
                ...(param.min !== undefined ? [`at least ${param.min}`] : []),
                ...(param.max !== undefined ? [`at most ${param.max}`] : [])
            ].join('; ')
        })),
        ...(kind ? { compatibility: contract.fieldCompatibility(kind, item.columns || []) } : {})
    }))
}
