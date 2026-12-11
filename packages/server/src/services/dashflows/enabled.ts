export function dashFlowsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
    const value = env.CUTTLELY_DASH_FLOWS
    return !value || value === '1' || value === 'true'
}
