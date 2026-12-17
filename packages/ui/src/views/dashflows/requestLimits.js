// Creating or changing a dashboard may validate several sources in sequence.
// Keep status polls and lost-response checks short and independently cancellable.
export const DASHFLOW_QUERY_TIMEOUT_MS = 10 * 60 * 1000
