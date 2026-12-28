import client from './client'
export const validateCard = (body, options) => client.post('/dashflows/validate-card', body, options)
export const listQueries = (harness, params = {}, options = {}) =>
    client.get('/dashflows/sources/' + encodeURIComponent(harness) + '/queries', { ...options, params })
export default { validateCard, listQueries }
