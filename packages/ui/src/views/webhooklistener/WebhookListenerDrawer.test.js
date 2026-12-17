/**
 * @jest-environment <rootDir>/src/__mocks__/jsdomCanvasEnvironment.js
 */
import { act, render, screen } from '@testing-library/react'
import { ReadableStream } from 'stream/web'
import webhookListenerApi from '@/api/webhooklistener'
import { flowContext } from '@/store/context/ReactFlowContext'
import WebhookListenerDrawer from './WebhookListenerDrawer'

jest.mock('react-redux', () => ({ useSelector: () => ({}) }))
jest.mock('@/store/constant', () => ({ baseURL: '' }))
jest.mock('@/store/context/ReactFlowContext', () => ({ flowContext: require('react').createContext({}) }))
jest.mock('@/api/webhooklistener', () => ({ register: jest.fn(), unregister: jest.fn() }))
jest.mock('@/ui-component/markdown/MemoizedReactMarkdown', () => ({ MemoizedReactMarkdown: () => null }))
jest.mock('@/views/chatmessage/AgentExecutedDataCard', () => () => null)

const originalFetch = window.fetch
const onAgentflowNodeStatusUpdate = jest.fn()
const drawer = (chatflowid) => (
    <flowContext.Provider value={{ onAgentflowNodeStatusUpdate }}>
        <WebhookListenerDrawer open chatflowid={chatflowid} onClose={jest.fn()} />
    </flowContext.Provider>
)

// Keep the real event parser and retry timer, but let tests deliver buffered data even after abort.
const mockStream = () => {
    let controller
    const body = new ReadableStream({
        start(stream) {
            controller = stream
        }
    })
    window.fetch.mockResolvedValueOnce({ body })
    return {
        send: (message) => controller.enqueue(new TextEncoder().encode(message + '\n\n')),
        disconnect: () => controller.error(new Error('disconnected'))
    }
}

beforeEach(() => {
    jest.useFakeTimers()
    window.fetch = jest.fn()
    webhookListenerApi.register.mockImplementation(async (id) => ({ data: { listenerId: 'listener-' + id } }))
    webhookListenerApi.unregister.mockResolvedValue({})
})

afterEach(() => {
    window.fetch = originalFetch
    jest.useRealTimers()
    jest.clearAllMocks()
})

test('network errors retry only the listener GET at the default delay and closing cancels the next retry', async () => {
    window.fetch.mockRejectedValue(new Error('offline'))
    const { unmount } = render(drawer('a'))
    await act(async () => jest.advanceTimersByTimeAsync(999))
    expect(window.fetch).toHaveBeenCalledTimes(1)
    await act(async () => jest.advanceTimersByTimeAsync(1))
    expect(window.fetch).toHaveBeenCalledTimes(2)
    for (const [url, options] of window.fetch.mock.calls) {
        expect(url).toBe('/api/v1/webhook-listener/a/stream/listener-a')
        expect(options.method ?? 'GET').toBe('GET')
    }
    expect(webhookListenerApi.register).toHaveBeenCalledTimes(1)
    unmount()
    await jest.advanceTimersByTimeAsync(2000)
    expect(window.fetch).toHaveBeenCalledTimes(2)
    expect(webhookListenerApi.unregister).toHaveBeenCalledWith('a', 'listener-a')
})

test('a reconnect honors the server retry interval and receives new events', async () => {
    const first = mockStream()
    const second = mockStream()
    render(drawer('a'))
    await act(async () => first.send('retry: 3000'))
    await act(async () => first.disconnect())
    await act(async () => jest.advanceTimersByTimeAsync(2999))
    expect(window.fetch).toHaveBeenCalledTimes(1)
    await act(async () => jest.advanceTimersByTimeAsync(1))
    expect(window.fetch).toHaveBeenCalledTimes(2)
    await act(async () => second.send('data: {"event":"listenerReady"}'))
    expect(screen.getByText('LISTENING')).toBeTruthy()
    expect(webhookListenerApi.register).toHaveBeenCalledTimes(1)
})

test('buffered events from the previous flow cannot change the new drawer or canvas', async () => {
    const previous = mockStream()
    const current = mockStream()
    const { rerender } = render(drawer('a'))
    await act(async () => {})
    rerender(drawer('b'))
    await act(async () => {
        previous.send('data: {"event":"listenerReady"}')
        previous.send('data: {"event":"nextAgentFlow","data":{"nodeId":"old-node"}}')
    })
    expect(screen.getByText('CONNECTING')).toBeTruthy()
    expect(onAgentflowNodeStatusUpdate).not.toHaveBeenCalled()
    await act(async () => current.send('data: {"event":"nextAgentFlow","data":{"nodeId":"new-node"}}'))
    expect(onAgentflowNodeStatusUpdate).toHaveBeenCalledWith({ nodeId: 'new-node' })
})

test('a failed registration POST is surfaced without replaying it', async () => {
    webhookListenerApi.register.mockRejectedValueOnce(new Error('registration failed'))
    render(drawer('a'))
    await act(async () => jest.advanceTimersByTimeAsync(5000))
    expect(screen.getByText('registration failed')).toBeTruthy()
    expect(webhookListenerApi.register).toHaveBeenCalledTimes(1)
    expect(window.fetch).not.toHaveBeenCalled()
})

test('a registration that finishes after close is unregistered without opening a stream', async () => {
    const { unmount } = render(drawer('a'))
    unmount()
    await act(async () => {})
    expect(webhookListenerApi.unregister).toHaveBeenCalledWith('a', 'listener-a')
    expect(window.fetch).not.toHaveBeenCalled()
})
