import React from 'react'
import PropTypes from 'prop-types'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'fs'
import { join } from 'path'
import { transformSync } from '@babel/core'
import { resolveShowToolEvents } from '@/utils/toolEvents'
import {
    HARNESS_BUSY_MESSAGE,
    keepUnsentHarnessMessage,
    harnessCanvasRunPath,
    harnessResponseError,
    harnessBusyNotice
} from '@/utils/harnessCanvasChat'

// Render the actual message-status JSX with leaf cards substituted. This keeps the
// regression independent of the chat composer's microphone, upload and model APIs.
const source = readFileSync(join(__dirname, 'ChatMessage.jsx'), 'utf8')
const jsx = source.slice(source.indexOf('{message.harnessTrace ? ('), source.indexOf('{message.artifacts && ('))
const compiled = transformSync(
    `module.exports = (context) => { const {
    showToolEvents, message, messages = [], index = 0, chatflowid, chatId,
    customization, isDialog, onSourceDialogClick, renderArtifacts,
    agentReasoningArtifacts, getAgentIcon, removeDuplicateURL, isValidURL,
    onURLClick, getLabel, enhancedStatusMessages
} = context; return <>${jsx}</> }`,
    {
        configFile: false,
        babelrc: false,
        presets: [['@babel/preset-react', { runtime: 'classic' }]]
    }
).code
const dependencies = {
    React,
    HarnessRunTrace: () => <div>Harness run card</div>,
    previousUserQuestion: () => 'question',
    AgentReasoningCard: () => <div>Agent reasoning card</div>,
    AgentExecutedDataCard: () => <div>Agent execution card</div>,
    Chip: ({ label }) => <span>{label}</span>,
    CircularProgress: () => null,
    IconTool: () => null,
    alpha: () => '',
    theme: { palette: { primary: { main: '' }, error: { main: '' } } }
}
dependencies.Chip.propTypes = { label: PropTypes.string }
const moduleObject = { exports: {} }
new Function('module', ...Object.keys(dependencies), compiled)(moduleObject, ...Object.values(dependencies))
const MessageStatus = moduleObject.exports
const savedMessage = {
    usedTools: [{ tool: 'query-used' }],
    calledTools: [{ tool: 'query-called' }],
    agentReasoning: [{ agentName: 'reader' }],
    agentFlowExecutedData: [{ data: 'execution' }]
}

test.each([undefined, 'CHATFLOW', 'AGENTFLOW', 'MULTIAGENT', 'HARNESS'])('%s hides live and saved tool cards when disabled', (type) => {
    for (const message of [savedMessage, JSON.parse(JSON.stringify(savedMessage))]) {
        expect(
            renderToStaticMarkup(
                <MessageStatus message={message} showToolEvents={resolveShowToolEvents({ showToolEvents: { status: false } }, type)} />
            )
        ).toBe('')
    }
})

test('a chatflow calling a Harness keeps its run card', () => {
    const html = renderToStaticMarkup(<MessageStatus message={{ ...savedMessage, harnessTrace: {} }} showToolEvents={false} />)
    expect(html).toContain('Harness run card')
    expect(html).not.toMatch(/query-used|query-called|Agent reasoning|Agent execution/)
})

test.each([undefined, 'CHATFLOW', 'AGENTFLOW', 'MULTIAGENT', 'HARNESS'])('%s renders cards with the setting on', (type) => {
    const html = renderToStaticMarkup(
        <MessageStatus message={savedMessage} showToolEvents={resolveShowToolEvents({ showToolEvents: { status: true } }, type)} />
    )
    for (const label of ['query-used', 'query-called', 'Agent reasoning card', 'Agent execution card']) expect(html).toContain(label)
})

test.each([undefined, 'CHATFLOW', 'AGENTFLOW', 'MULTIAGENT', 'HARNESS'])('%s applies its type default to message cards', (type) => {
    const showToolEvents = resolveShowToolEvents(undefined, type)
    const html = renderToStaticMarkup(<MessageStatus message={savedMessage} showToolEvents={showToolEvents} />)
    expect(html.includes('query-used')).toBe(['AGENTFLOW', 'MULTIAGENT', 'HARNESS'].includes(type))
})

test('answer tokens create a reply even when no tool or step-status event opened it', () => {
    const start = source.indexOf('    const updateLastMessage =')
    const stop = source.indexOf('    const updateErrorMessage =', start)
    let messages = [{ message: 'Question', type: 'userMessage' }]
    const update = new Function('setMessages', 'cloneDeep', source.slice(start, stop) + '\nreturn updateLastMessage')(
        (fn) => {
            messages = fn(messages)
        },
        (value) => JSON.parse(JSON.stringify(value))
    )
    update('First ')
    update('answer')
    expect(messages).toEqual([
        { message: 'Question', type: 'userMessage' },
        { message: 'First answer', type: 'apiMessage', feedback: null }
    ])
})

test('the canvas busy handler preserves the refused message and restores the input', () => {
    const start = source.indexOf('    const showHarnessBusy =')
    const stop = source.indexOf('    const fetchHarnessRun =', start)
    let messages = [{ message: 'Keep this question', type: 'userMessage' }]
    const states = {}
    const busy = new Function(
        'setMessages',
        'keepUnsentHarnessMessage',
        'setLoading',
        'setAnalyzingUpload',
        'setUserInput',
        source.slice(start, stop) + '\nreturn showHarnessBusy'
    )(
        (update) => {
            messages = update(messages)
        },
        keepUnsentHarnessMessage,
        (value) => {
            states.loading = value
        },
        (value) => {
            states.analyzing = value
        },
        (value) => {
            states.input = value
        }
    )
    busy('Keep this question', HARNESS_BUSY_MESSAGE)
    expect(states).toEqual({ loading: false, analyzing: false, input: 'Keep this question' })
    expect(messages).toEqual([
        { message: 'Keep this question', type: 'userMessage', notSent: true },
        { message: HARNESS_BUSY_MESSAGE, type: 'apiMessage', notice: true }
    ])
    expect(source).toMatch(/<Alert severity='info' role='status'>\s*{message.message}\s*<\/Alert>/)
    expect(source).toContain("<Typography variant='caption'>Not sent</Typography>")
})

test.each(['harness', 'chatflow'])('%s chat rejects failed POSTs without replay and handles streamed busy responses', async (kind) => {
    const start = source.indexOf(kind === 'harness' ? '    const fetchHarnessRun =' : '    const fetchResponseFromEventStream =')
    const stop = source.indexOf(
        kind === 'harness' ? '    const fetchResponseFromEventStream =' : '\n    useEffect(() => {\n        chatMountedRef.current',
        start
    )
    const method = kind === 'harness' ? 'fetchHarnessRun' : 'fetchResponseFromEventStream'
    const showHarnessBusy = jest.fn()
    const updateErrorMessage = jest.fn()
    const dependencies = {
        FormData,
        AbortController,
        console: { error: jest.fn() },
        baseURL: '',
        harnessCanvasRunPath,
        harnessResponseError,
        harnessBusyNotice,
        predictionAbortRef: { current: null },
        streamGenerationRef: { current: 0 },
        stopNoticeRef: { current: false },
        chatMountedRef: { current: true },
        chatId: 'same',
        closeResponse: jest.fn(),
        cleanupCalledTools: jest.fn(),
        EventStreamContentType: 'text/event-stream',
        showToolEvents: false,
        isAgentStyleEvent: () => false,
        showHarnessBusy,
        updateErrorMessage
    }
    const refused = 'The agent runtime is unavailable.'
    for (const status of [503, 409, 200]) {
        const fetchEventSource = async (_url, callbacks) => {
            if (status === 200) {
                await callbacks.onmessage({
                    data: JSON.stringify({
                        event: 'error',
                        data: HARNESS_BUSY_MESSAGE,
                        status: 409,
                        code: 'busy'
                    })
                })
                await callbacks.onclose()
                return
            }
            try {
                await callbacks.onopen({
                    ok: false,
                    status,
                    headers: { get: () => 'application/json' },
                    text: async () => JSON.stringify({ message: status === 409 ? HARNESS_BUSY_MESSAGE : refused })
                })
            } catch (error) {
                // fetch-event-source treats ANY return value (including a rejected promise)
                // as a retry delay. Only a synchronous throw stops this POST from replaying.
                const interval = callbacks.onerror(error)
                await Promise.resolve(interval).catch(() => {})
                throw new Error('Scheduled a retry of the prediction POST')
            }
        }
        const run = new Function(...Object.keys(dependencies), 'fetchEventSource', source.slice(start, stop) + `\nreturn ${method}`)(
            ...Object.values(dependencies),
            fetchEventSource
        )
        const result = run('flow', kind === 'harness' ? 'Keep this question' : { question: 'Keep this question', chatId: 'same' })
        if (status === 200) {
            await result
            expect(showHarnessBusy).toHaveBeenCalledWith('Keep this question', HARNESS_BUSY_MESSAGE)
            expect(updateErrorMessage).not.toHaveBeenCalled()
        } else await expect(result).rejects.toMatchObject({ status, message: status === 409 ? HARNESS_BUSY_MESSAGE : refused })
    }
})
