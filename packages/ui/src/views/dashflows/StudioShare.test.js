/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import StudioShare from './StudioShare'

const baseRecord = {
    id: 'dash-1',
    revision: 2,
    published: false,
    publicToken: null,
    passwordProtected: false,
    definition: { title: 'Metrics', cards: [{ id: 'c1', kind: 'table', columns: ['region'] }] },
    snapshot: { cards: [{ cardId: 'c1', rows: [{ region: 'West' }] }] }
}

describe('StudioShare password controls', () => {
    it('sets, preserves, and removes public link password', async () => {
        const client = { post: jest.fn(), delete: jest.fn(), get: jest.fn() }
        const setRecord = jest.fn()

        // 1. Set password on initial public publish
        client.post.mockResolvedValueOnce({
            data: { publicToken: 'tok-1', passwordProtected: true }
        })
        const { rerender } = render(
            createElement(StudioShare, {
                client,
                record: baseRecord,
                setRecord,
                canShare: true,
                ready: true,
                onClose: jest.fn()
            })
        )
        fireEvent.change(screen.getByLabelText('Audience'), { target: { value: 'public' } })
        const pwInput = screen.getByLabelText('Require password to view')
        fireEvent.change(pwInput, { target: { value: 'short' } })
        expect(screen.getByRole('button', { name: 'Publish snapshot' }).disabled).toBe(true)

        fireEvent.change(pwInput, { target: { value: 'valid-pass-1' } })
        fireEvent.click(screen.getByRole('button', { name: 'Publish snapshot' }))
        await waitFor(() => expect(client.post).toHaveBeenCalledTimes(1))
        expect(client.post).toHaveBeenCalledWith(
            '/dashflows/dash-1/publish',
            expect.objectContaining({ public: true, password: 'valid-pass-1' })
        )

        // 2. When already password-protected, leaving blank omits password (preserves existing)
        const protectedRecord = { ...baseRecord, published: true, publicToken: 'tok-1', passwordProtected: true }
        client.post.mockResolvedValueOnce({
            data: { publicToken: 'tok-1', passwordProtected: true }
        })
        rerender(
            createElement(StudioShare, {
                client,
                record: protectedRecord,
                setRecord,
                canShare: true,
                ready: true,
                onClose: jest.fn()
            })
        )
        expect(screen.getByText('Password protected')).toBeTruthy()
        fireEvent.click(screen.getByRole('button', { name: 'Publish snapshot' }))
        await waitFor(() => expect(client.post).toHaveBeenCalledTimes(2))
        expect(client.post.mock.calls[1][1]).not.toHaveProperty('password')

        // 3. Checking Remove password sends password: null
        client.post.mockResolvedValueOnce({
            data: { publicToken: 'tok-1', publicMode: 'display', passwordProtected: false }
        })
        fireEvent.click(screen.getByLabelText('Remove password protection'))
        fireEvent.click(screen.getByRole('button', { name: 'Publish snapshot' }))
        await waitFor(() => expect(client.post).toHaveBeenCalledTimes(3))
        expect(client.post.mock.calls[2][1]).toEqual(expect.objectContaining({ public: true, password: null }))
    })
})
