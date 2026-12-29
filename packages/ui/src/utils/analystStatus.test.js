import {
    ANALYST_OFF_NOTE,
    MODE_TEXT,
    credentialOf,
    fetchAnalystMode,
    modeDetail,
    modeFrom,
    resetAnalystModeCache,
    serverAnalystMode,
    useToolInstructions
} from './analystStatus'
import { createElement } from 'react'
import { act, create } from 'react-test-renderer'
import { CREDENTIAL_INPUT } from './canvasSave'
import nodesApi from '@/api/nodes'

jest.mock('@/store/constant', () => ({ baseURL: 'http://localhost' }))
jest.mock('@/api/nodes', () => ({ __esModule: true, default: { executeNodeLoadMethod: jest.fn() } }))

const answer = (name) => jest.fn(async () => ({ data: [{ label: 'x', name }] }))

beforeEach(() => resetAnalystModeCache())

describe('analyst mode lookup', () => {
    it('uses the shared client by default', async () => {
        nodesApi.executeNodeLoadMethod.mockResolvedValueOnce({ data: [{ name: 'readonly' }] })
        await expect(fetchAnalystMode({ name: 'postgreSQLMCP' })).resolves.toBe('readonly')
        expect(nodesApi.executeNodeLoadMethod).toHaveBeenCalledWith(
            'postgreSQLMCP',
            expect.objectContaining({ loadMethod: 'analystMode' }),
            expect.objectContaining({ withCredentials: true })
        )
    })

    it('reads one known word and treats anything else as unknown', () => {
        expect(modeFrom([{ name: 'sandbox' }])).toBe('sandbox')
        expect(modeFrom([{ name: 'readonly' }])).toBe('readonly')
        expect(modeFrom([{ name: 'unavailable' }])).toBe('unavailable')
        expect(modeFrom([{ name: 'invalid' }])).toBe('invalid')
        expect(modeFrom([{ name: 'error' }])).toBe('unknown')
        expect(modeFrom(undefined)).toBe('unknown')
    })

    it('asks the existing node-load-method route with the node and its credential', async () => {
        const post = answer('readonly')
        const node = { name: 'postgreSQLMCP', credential: 'zz-fake-cred', inputs: {} }
        expect(await fetchAnalystMode(node, post)).toBe('readonly')
        const [url, body] = post.mock.calls[0]
        expect(url).toBe('http://localhost/api/v1/node-load-method/postgreSQLMCP')
        expect(body).toMatchObject({ loadMethod: 'analystMode', credential: 'zz-fake-cred' })
        expect(node).toEqual({ name: 'postgreSQLMCP', credential: 'zz-fake-cred', inputs: {} })
    })

    it('a server that cannot answer, such as one without the lookup, is unknown and shows nothing', async () => {
        const post = jest.fn(async () => {
            throw new Error('500')
        })
        const mode = await fetchAnalystMode({ name: 'postgreSQLMCP' }, post)
        expect(mode).toBe('unknown')
        expect(MODE_TEXT[mode]).toBeUndefined()
    })

    it('a credential picked in this session wins over the saved one', () => {
        expect(credentialOf({ credential: 'saved', inputs: { [CREDENTIAL_INPUT]: 'picked' } })).toBe('picked')
        expect(credentialOf({ credential: 'saved', inputs: {} })).toBe('saved')
        expect(credentialOf({})).toBe('')
    })

    it('one server-wide lookup serves every card with no credential, and an unknown answer is asked again', async () => {
        const post = answer('sandbox')
        await serverAnalystMode({ name: 'postgreSQLMCP' }, post)
        await serverAnalystMode({ name: 'postgreSQLMCP' }, post)
        expect(post).toHaveBeenCalledTimes(1)
        resetAnalystModeCache()
        const failing = jest.fn(async () => ({ data: [] }))
        expect(await serverAnalystMode({}, failing)).toBe('unknown')
        expect(await serverAnalystMode({}, failing)).toBe('unknown')
        expect(failing).toHaveBeenCalledTimes(2)
    })

    it('the sandbox badge is the only analyst-storage text, and the note names the server', () => {
        expect(MODE_TEXT.sandbox.badge).toBe('Sandbox.')
        expect(MODE_TEXT.readonly.detail).not.toMatch(/analyst/i)
        expect(MODE_TEXT.unavailable.detail).not.toMatch(/analyst/i)
        expect(ANALYST_OFF_NOTE).toBe('Not connected.')
    })
})

describe('mode details', () => {
    it('sandbox text says not your Postgres database and that tables can change', () => {
        expect(modeDetail('sandbox', { inputs: {} })).toBe(
            'This is not your Postgres database. No database connection is set, so queries run in a practice store on this server (SQLite unless an admin set it up on Postgres). The agent can create and change tables there. To use your own database, choose a Database connection below.'
        )
    })

    it('read-only text names the server database when no connection is chosen', () => {
        const detail = modeDetail('readonly', { inputs: {} })
        expect(detail).toBe(
            'Queries read the configured Postgres database and never change it. No connection is chosen on this card, so this is the database the server is set up with (CUTTLELY_POSTGRES_URL). Choose a Database connection below to use a different one.'
        )
        expect(detail).not.toContain('A connection is chosen below')
        for (const data of [{ credential: 'saved' }, { inputs: { [CREDENTIAL_INPUT]: 'picked' } }]) {
            expect(modeDetail('readonly', data)).toBe(
                "Queries read the configured Postgres database and never change it. A connection is chosen below; it is used when it holds a Postgres URL, otherwise the server's own database setting (CUTTLELY_POSTGRES_URL) is used."
            )
        }
        expect(MODE_TEXT.readonly.detail).toBe('Queries read the configured Postgres database and never change it.')
    })

    it('keeps invalid and unavailable details and shows no unknown detail', () => {
        expect(modeDetail('invalid', {})).toBe(MODE_TEXT.invalid.detail)
        expect(modeDetail('unavailable', {})).toBe(MODE_TEXT.unavailable.detail)
        expect(modeDetail('unknown', {})).toBe('')
    })
})

describe('model tool instructions', () => {
    let renderer
    let data
    let open
    let state
    const Probe = () => {
        state = useToolInstructions(data, open)
        return null
    }
    const render = () =>
        act(async () => {
            if (renderer) renderer.update(createElement(Probe))
            else renderer = create(createElement(Probe))
        })

    beforeEach(() => {
        nodesApi.executeNodeLoadMethod.mockReset()
        data = { id: 'pg', name: 'postgreSQLMCP', credential: 'saved', inputs: {} }
        open = false
    })
    afterEach(() => {
        act(() => renderer?.unmount())
        renderer = undefined
    })

    it('fetches raw instructions only while open with listActions and the selected credential', async () => {
        const instructions = [{ name: 'query', label: 'QUERY', description: 'Raw model instructions\nKeep every line.' }]
        nodesApi.executeNodeLoadMethod.mockResolvedValue({ data: instructions })
        await render()
        expect(nodesApi.executeNodeLoadMethod).not.toHaveBeenCalled()
        expect(state.instructions).toEqual([])
        open = true
        data.inputs[CREDENTIAL_INPUT] = 'picked'
        await render()
        expect(nodesApi.executeNodeLoadMethod).toHaveBeenCalledTimes(1)
        expect(nodesApi.executeNodeLoadMethod).toHaveBeenCalledWith(
            'postgreSQLMCP',
            { ...data, loadMethod: 'listActions', credential: 'picked' },
            expect.objectContaining({ withCredentials: true })
        )
        expect(state).toMatchObject({ instructions, loading: false, error: '' })
        await render()
        expect(nodesApi.executeNodeLoadMethod).toHaveBeenCalledTimes(1)
        open = false
        await render()
        data.inputs.analystRelations = ['demo.sales']
        await render()
        expect(nodesApi.executeNodeLoadMethod).toHaveBeenCalledTimes(1)
        open = true
        await render()
        expect(nodesApi.executeNodeLoadMethod).toHaveBeenCalledTimes(2)
    })

    it('ignores a response after closing and refreshes for changed settings while open', async () => {
        let finish
        nodesApi.executeNodeLoadMethod.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    finish = resolve
                })
        )
        open = true
        await render()
        expect(state.loading).toBe(true)
        const config = nodesApi.executeNodeLoadMethod.mock.calls[0][2]
        open = false
        await render()
        expect(config.signal.aborted).toBe(true)
        await act(async () => finish({ data: [{ name: 'query', description: 'Old instructions' }] }))
        expect(state.instructions).toEqual([])
        const instructions = [{ name: 'query', description: 'Current instructions' }]
        nodesApi.executeNodeLoadMethod.mockResolvedValue({ data: instructions })
        open = true
        await render()
        expect(state.instructions).toEqual(instructions)
        data.inputs.analystRelations = ['demo.sales']
        await render()
        expect(nodesApi.executeNodeLoadMethod).toHaveBeenCalledTimes(3)
        expect(data.credential).toBe('saved')
    })

    it('handles a failed or malformed response and leaves other nodes alone', async () => {
        nodesApi.executeNodeLoadMethod.mockRejectedValueOnce(new Error('unavailable'))
        open = true
        await render()
        expect(state.instructions).toEqual([])
        expect(state.loading).toBe(false)
        expect(state.error).toBeTruthy()
        open = false
        await render()
        nodesApi.executeNodeLoadMethod.mockResolvedValueOnce({ data: {} })
        open = true
        await render()
        expect(state.instructions).toEqual([])
        expect(state.loading).toBe(false)
        data = { name: 'calculator', inputs: {} }
        await render()
        expect(nodesApi.executeNodeLoadMethod).toHaveBeenCalledTimes(2)
    })
})
