/** @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js */
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import ChatbotUnlockCard from './ChatbotUnlockCard'

describe('ChatbotUnlockCard', () => {
    test('renders locked state, handles wrong password (401), rate limit (429), and calls onUnlocked on success', async () => {
        const onUnlocked = jest.fn()
        const unlockFn = jest
            .fn()
            .mockRejectedValueOnce({ response: { status: 401, data: { message: 'Incorrect password.' } } })
            .mockRejectedValueOnce({ response: { status: 429, data: { message: 'Too many password attempts. Try again later.' } } })
            .mockResolvedValueOnce({ data: { unlocked: true, unlockToken: 'tok-123' } })

        render(
            <ChatbotUnlockCard
                title='Bakery Assistant'
                chatflowId='11111111-1111-4111-8111-111111111111'
                unlockFn={unlockFn}
                onUnlocked={onUnlocked}
            />
        )

        expect(screen.getByText('Protected chat')).toBeTruthy()
        expect(screen.getByRole('heading', { name: 'Bakery Assistant' })).toBeTruthy()
        expect(screen.getByText('Enter the password to open this chat.')).toBeTruthy()

        const input = screen.getByLabelText('Password')
        const button = screen.getByRole('button', { name: 'Unlock chat' })

        // Wrong password
        fireEvent.change(input, { target: { value: 'wrong-pw' } })
        fireEvent.click(button)
        await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Incorrect password.'))
        expect(onUnlocked).not.toHaveBeenCalled()

        // Rate limit 429
        fireEvent.click(button)
        await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Too many password attempts. Try again later.'))

        // Success
        fireEvent.change(input, { target: { value: 'right-pw' } })
        fireEvent.click(button)
        await waitFor(() => expect(onUnlocked).toHaveBeenCalledWith({ unlocked: true, unlockToken: 'tok-123' }))
    })
})
