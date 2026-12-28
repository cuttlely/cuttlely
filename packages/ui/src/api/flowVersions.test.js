jest.mock('./client', () => ({ __esModule: true, default: { post: jest.fn(), get: jest.fn() } }))
import client from './client'
import api from './flowVersions'

beforeEach(() => jest.clearAllMocks())

test.each([undefined, false, true])('syncGithub body for acknowledgement %s', (ack) => {
    const reviewId = 'a'.repeat(64)
    api.syncGithub(reviewId, ack)
    expect(client.post).toHaveBeenCalledWith(
        '/flow-versions/github/push',
        ack === true ? { reviewId, acknowledgeOverwrite: true } : { reviewId }
    )
})

test.each([undefined, false, true])('plain retry sends no approval body (%s)', (ack) => {
    api.syncGithub(undefined, ack)
    expect(client.post).toHaveBeenCalledWith('/flow-versions/github/push', undefined)
})

test('comparison query sends only review id and file', () => {
    api.getGithubReviewFile('a'.repeat(64), 'flows/a/nodes/-analyst.json')
    expect(client.get).toHaveBeenCalledWith('/flow-versions/github/review', {
        params: { reviewId: 'a'.repeat(64), file: 'flows/a/nodes/-analyst.json' }
    })
})
