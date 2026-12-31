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

describe('interactive publication controls', () => {
    const filters = [{ id: 'region', label: 'Region', scope: 'dashboard', control: 'value', targets: [{ cardId: 'c1', param: 'region' }] }]
    it('sends the opt-in checklist and exact freshness, and omits it for a public link', async () => {
        const client = { post: jest.fn(async () => ({ data: {} })), get: jest.fn(), delete: jest.fn() }
        render(
            createElement(StudioShare, {
                client,
                record: { ...baseRecord, definition: { ...baseRecord.definition, filters } },
                setRecord: jest.fn(),
                canShare: true,
                ready: true,
                onClose: jest.fn()
            })
        )
        fireEvent.click(screen.getByLabelText('Let readers change filters'))
        fireEvent.change(screen.getByLabelText('Reuse queried data for'), { target: { value: '3600' } })
        fireEvent.click(screen.getByRole('button', { name: 'Publish snapshot' }))
        await waitFor(() => expect(client.post).toHaveBeenCalledTimes(1))
        expect(client.post.mock.calls[0][1].interactive).toEqual({ filters: ['region'], freshnessSeconds: 3600 })
        fireEvent.change(screen.getByLabelText('Audience'), { target: { value: 'public' } })
        expect(screen.getByLabelText('Let readers change filters').closest('fieldset').disabled).toBe(true)
        await waitFor(() => expect(screen.getByRole('button', { name: 'Publish snapshot' }).disabled).toBe(false))
        fireEvent.click(screen.getByRole('button', { name: 'Publish snapshot' }))
        await waitFor(() => expect(client.post).toHaveBeenCalledTimes(2))
        expect(client.post.mock.calls[1][1]).not.toHaveProperty('interactive')
    })
    it('keeps an empty checklist unpublishable and offers Refresh with the server hash message', async () => {
        const message = 'A tested source changed since this dashboard was refreshed. Select the source again, refresh, then publish.'
        const client = {
            post: jest.fn(async () => {
                throw { response: { status: 409, data: { message } } }
            }),
            get: jest.fn()
        }
        const refresh = jest.fn(),
            close = jest.fn()
        render(
            createElement(StudioShare, {
                client,
                record: { ...baseRecord, definition: { ...baseRecord.definition, filters } },
                setRecord: jest.fn(),
                ready: true,
                onClose: close,
                onRefresh: refresh
            })
        )
        fireEvent.click(screen.getByLabelText('Let readers change filters'))
        fireEvent.click(screen.getByLabelText('Region'))
        expect(screen.getByRole('button', { name: 'Publish snapshot' }).disabled).toBe(true)
        fireEvent.click(screen.getByLabelText('Region'))
        fireEvent.click(screen.getByRole('button', { name: 'Publish snapshot' }))
        expect(await screen.findByText(message)).toBeTruthy()
        fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
        expect(refresh).toHaveBeenCalledTimes(1)
        expect(close).toHaveBeenCalledTimes(1)
    })
})
