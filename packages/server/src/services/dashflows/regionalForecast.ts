// The serving view's current forecast category is not a history of prior
// forecasts. Only match the narrow, rolling close-date question.
export const opportunityView = 'gtm_app.opportunity_serving_mv'
const columns = [
    'forecast_category',
    'close_date',
    'total_acv',
    'reporting_region',
    'opportunity_theater',
    'source_deleted',
    'stage_name',
    'opportunity_name',
    'snapshot_refreshed_at',
    'opportunity_id'
]
export function supportsForecast(schema: { name: string; columns: string[] }) {
    const fields = new Set(schema.columns.map((line) => line.split(/\s+/)[0]))
    return schema.name === opportunityView && columns.every((name) => fields.has(name))
}

export function regionalForecast(question: string) {
    const text = question
        .toLowerCase()
        .replace(/^in reply to:.*$/gm, '')
        .replace(/additional detail:/g, '')
    if (!/\bcommit(?:t?ed)?\b/.test(text) || !/\bacv\b/.test(text) || !/\bregion(?:al|s)?\b/.test(text)) return
    // Don't drop extra filters, specific customers, time travel or other metrics.
    const words: string[] = text.match(/[a-z]+|\d+/g) || []
    const allowed = new Set(
        'a an the can i we you please me create add draw build make chart graph donut doughnut pie show display give what is how much total sum of for open current commit commited committed forecast category acv deals opportunities pipeline by per reporting region regions regional split broken break up down across all over in with include including amer emea apj and etc period past previous last next upcoming future coming days day close closing date dates window to'.split(
            ' '
        )
    )
    if (/[^a-z0-9\s.,?!-]/.test(text) || words.some((w) => !allowed.has(w) && !/^\d+$/.test(w))) return
    const regions = ['amer', 'emea', 'apj'].filter((w) => words.includes(w))
    if (regions.length && (regions.length !== 3 || !/\binclud(?:e|ing)\b/.test(text))) return
    const spans = [...text.matchAll(/\b(\d{1,3})[ -]+days?\b/g)]
    const days = Number(spans[0]?.[1])
    if (!days || days > 365 || new Set(spans.map((m) => m[1])).size !== 1 || spans.length !== text.match(/\d+/g)?.length) return
    const past = /\b(past|previous|last)\b/.test(text)
    const future = /\b(next|upcoming|future|coming)\b/.test(text)
    if (past === future)
        return { clarification: `Should I use the past or next ${days} days of close dates for deals currently in Commit?` }
    const period = (past ? 'past ' : 'next ') + days + (days === 1 ? ' day' : ' days')
    const today = "(now() AT TIME ZONE 'UTC')::date"
    const start = past ? today + ' - ' + days : today
    const end = past ? today : today + ' + ' + days
    const area = `CASE WHEN upper(split_part(reporting_region, ' - ', 1)) IN ('AMER','EMEA','APJ')
        THEN upper(split_part(reporting_region, ' - ', 1))
        ELSE coalesce(nullif(btrim(opportunity_theater),''),nullif(split_part(btrim(reporting_region),' - ',1),''),'Unassigned') END`
    // No free-form user or planner text is interpolated. The normal dataset
    // permission, schema, read-only test and signature checks still apply.
    return {
        title: 'Open Commit ACV by region · ' + period,
        scope:
            'Current Commit category, open deals excluding #IBM. Close dates in the ' +
            period +
            ' UTC ' +
            (past ? 'excluding today. This is not a historical forecast.' : 'including today.'),
        sql: `SELECT CASE WHEN upper(${area}) IN ('APAC','JAPAN','APJ') THEN 'APJ' ELSE ${area} END AS region,
    CASE WHEN count(total_acv) = count(*) AND count(DISTINCT opportunity_id) = count(*) THEN sum(total_acv) END AS committed_acv,
    count(*) AS deals, count(*) - count(total_acv) AS missing_amounts,
    ${start} AS window_start_inclusive, ${end} AS window_end_exclusive,
    max(snapshot_refreshed_at) AS source_as_of
FROM gtm_app.opportunity_serving_mv
WHERE source_deleted IS NOT TRUE AND coalesce(opportunity_name,'') NOT ILIKE '%#IBM%'
    AND stage_name NOT ILIKE 'closed%' AND forecast_category = 'Commit'
    AND close_date >= ${start} AND close_date < ${end}
GROUP BY 1 ORDER BY 1 LIMIT 1000`
    }
}
