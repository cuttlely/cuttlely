// Presets select fields. Every number still comes from the typed snapshot.
import { defaultsFor } from './upload'

export const reviews = { general: 'General', pipeline: 'Sales pipeline', forecast: 'Forecast churn', actual: 'Realized churn' }
const forecast = /(^|_)(forecast(ed)?|ram|predicted|expected|potential|projected|risk|estimated|probable)(_|$)/
const churn = /(^|_)(churn(ed)?|attrition)(_|$)/
const nonAmount =
    /(^|_)(flag|pct|ratio|percent(age)?|rate|count|probability|risk_score|score|days|month|year|id|is|has|customers|accounts|number|quantity|units|baseline)(_|$)/
const stage = /(^|_)(stage|stage_name|sales_stage|stagename)(_|$)/
const status = /(^|_)(churn_status|churn_type|status|outcome|type)(_|$)/
const region = /(^|_)(region|territory|market|geo)(_|$)/
const owner = /(^|_)(owner|rep|manager|cse|seller)(_|$)/
const reason = /(^|_)(reason|cause|driver)(_|$)/
const risk = /(^|_)(risk|risk_radar|risk_level|risk_band|forecast_category)(_|$)/
export function suggestedReview(columns) {
    const names = columns.map((c) => c.name)
    if (names.some((n) => churn.test(n) || /ram_forecast/.test(n))) {
        if (names.some((n) => (churn.test(n) && forecast.test(n)) || /ram_forecast/.test(n))) return 'forecast'
        if (names.some((n) => churn.test(n) && /realized|actual|confirmed|churned/.test(n))) return 'actual'
        return 'churn'
    }
    return names.some((n) => stage.test(n) || /pipeline|opportunity|deal_name/.test(n)) ? 'pipeline' : 'general'
}
export function reviewDesign(columns, mode) {
    if (mode === 'general') return defaultsFor(columns)
    const pipe = mode === 'pipeline'
    const names = (type) => columns.filter((c) => c.type === type).map((c) => c.name)
    const measures = names('numeric').filter((n) => !nonAmount.test(n))
    const amount = pipe
        ? measures.find((n) => /^(acv|deal_acv|opportunity_acv|pipeline_acv)$/.test(n)) ||
          measures.find((n) => /^(?:deal_|opportunity_|pipeline_|sales_)?(?:amount|value|revenue)$/.test(n))
        : measures.find((n) =>
              mode === 'forecast'
                  ? (forecast.test(n) && churn.test(n)) || /ram_forecast/.test(n)
                  : churn.test(n) && !forecast.test(n) && /realized|actual|confirmed|churned/.test(n)
          )
    const datePatterns = pipe
        ? [/close_?date|closing_date|expected_close/]
        : mode === 'forecast'
        ? [/renewal_date|forecast_date|expected_churn_date/]
        : [/actual_churn_date|churn_date|termination_date|effective_date/]
    const date = names('date').find((n) => datePatterns.some((p) => p.test(n))) || ''
    const fields = names('text')
    const breakdowns = (pipe ? [stage, region, owner, risk] : [reason, region, owner, risk])
        .map((pattern) => fields.find((n) => pattern.test(n)))
        .filter(Boolean)
    const [group = '', ...additional] = [...new Set(breakdowns)]
    return {
        measure: amount || '*',
        operation: amount ? 'SUM' : 'COUNT',
        group,
        date,
        chart: 'bar',
        additional,
        filter: fields.find((n) => (pipe ? stage : status).test(n)) || ''
    }
}
export function reviewScope(data, filter, include) {
    const at = (name) => data.columns.findIndex((c) => c.name === name && c.type !== 'skip')
    const i = at(filter)
    const values = i < 0 ? [] : [...new Set(data.rows.map((row) => row[i]))]
    const rows = i < 0 || !include ? data.rows : data.rows.filter((row) => include.includes(row[i]))
    const different = (pattern) => data.columns.find((c) => c.type !== 'skip' && pattern.test(c.name))
    const id = different(/^(deal|opportunity)_id$/)
    const currency = different(/^(currency|currency_code|currency_iso_code|currencyisocode)$/)
    const distinct = (col) => rows.map((row) => row[at(col.name)]).filter((v) => v !== null)
    const ids = id ? distinct(id) : []
    return {
        rows,
        values,
        duplicates: ids.length !== new Set(ids).size,
        mixed: currency && new Set(distinct(currency).map((v) => String(v).toUpperCase())).size > 1
    }
}
