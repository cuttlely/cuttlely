/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { createElement } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import PublicUnlockCard from './PublicUnlockCard'

describe('PublicUnlockCard', () => {
    it('renders title, shows 401 and 429 errors, and unlocks with credentials on 200', async () => {
        const client = { post: jest.fn() }
        const onUnlocked = jest.fn()
        render(createElement(PublicUnlockCard, { title: 'Quarterly metrics', publicToken: 'tok-1', client, onUnlocked }))

        expect(screen.getByRole('heading', { name: 'Quarterly metrics' })).toBeTruthy()
        const input = screen.getByLabelText('Password')
        const button = screen.getByRole('button', { name: 'Unlock' })
        expect(button.disabled).toBe(true)

        // 401 wrong password
        client.post.mockRejectedValueOnce({ response: { status: 401, data: { message: 'Incorrect password.' } } })
        fireEvent.change(input, { target: { value: 'wrong-pass' } })
        fireEvent.click(button)
        expect((await screen.findByRole('alert')).textContent).toBe('Incorrect password.')
        expect(onUnlocked).not.toHaveBeenCalled()

        // 429 rate limited
        client.post.mockRejectedValueOnce({
            response: { status: 429, data: { message: 'Too many password attempts. Try again later.' } }
        })
        fireEvent.click(button)
        expect((await screen.findByRole('alert')).textContent).toBe('Too many password attempts. Try again later.')

        // 200 unlocked
        const publication = { id: 'dash-1', passwordProtected: true, definition: { title: 'Quarterly metrics', cards: [] } }
        client.post.mockResolvedValueOnce({ data: publication })
        fireEvent.change(input, { target: { value: 'right-pass-1' } })
        fireEvent.click(button)
        await waitFor(() => expect(onUnlocked).toHaveBeenCalledWith(publication))
        expect(client.post).toHaveBeenLastCalledWith(
            '/public-dashflows/tok-1/unlock',
            { password: 'right-pass-1' },
            { withCredentials: true, skipAuthLogout: true }
        )
    })
})
