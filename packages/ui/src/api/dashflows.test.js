import client from './client'
import { listQueries, validateCard } from './dashflows'
jest.mock('./client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }))
it('posts isolated card validation and carries optional catalog parameters', () => {
    const body = { harness: 'synthetic', card: { source: 'synthetic:0:query' } }
    validateCard(body)
    expect(client.post).toHaveBeenCalledWith('/dashflows/validate-card', body, undefined)
    listQueries('synthetic/name', { readyOnly: true, kind: 'bar', current: 'synthetic:0:query' })
    expect(client.get).toHaveBeenCalledWith('/dashflows/sources/synthetic%2Fname/queries', {
        params: { readyOnly: true, kind: 'bar', current: 'synthetic:0:query' }
    })
})
