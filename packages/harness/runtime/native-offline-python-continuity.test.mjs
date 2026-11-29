import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { withOfflinePythonTurn } from './native-offline-python-continuity.mjs'
import { openOfflinePython } from './native-offline-python.mjs'

const envName = 'CUTTLELY_NATIVE_OFFLINE_PYTHON'
const role = { name: 'python', codeExecution: true, fileAccess: true }
const stable = { workspaceId: 'qa-workspace', chatflowId: 'qa-flow', createdAt: 'qa-generation', updatedAt: 'qa-revision' }
const upload = 'uploads/counts.csv'

function setGrant(t, roster = stable) {
    const before = process.env[envName]
    process.env[envName] = JSON.stringify([
        { workspaceId: roster.workspaceId, flowId: roster.chatflowId, generation: roster.createdAt, role: role.name }
    ])
    t.after(() => {
        if (before === undefined) delete process.env[envName]
        else process.env[envName] = before
    })
}

function conversation(chatId = randomUUID(), apiKeyId = 'owner', { roster = stable, signal, data } = {}) {
    const caller = { via: 'api_key', apiKeyId }
    return {
        name: 'signed-python',
        chatId,
        roster,
        workSignal: signal,
        checkRole() {},
        assertNativeAuthority() {},
        ...(data !== undefined && {
            managedUploads: { [upload]: Buffer.from(data).toString('base64') },
            checkedUploadDigests: new Map([[upload, createHash('sha256').update(data).digest('hex')]])
        }),
        moduleOptions: {
            flowOptions: {
                nestedFlowDepth: 0,
                nestedFlowCaller: caller,
                harnessCaller: { ...caller, harnessIds: { 'signed-python': roster.chatflowId } },
                expectedHarnessChatflowId: roster.chatflowId
            }
        }
    }
}

function turn(context, args, { options, status = 'completed', finish = () => {} } = {}) {
    return withOfflinePythonTurn(async () => {
        const worker = openOfflinePython(context, role, options)
        assert.ok(worker)
        try {
            let result
            for (const cell of Array.isArray(args) ? args : [args]) result = JSON.parse(await worker.execute('execute_code', cell))
            const artifacts = worker.generatedFiles()
            worker.complete()
            await finish()
            return { result, artifacts, trace: { status } }
        } finally {
            await worker.close()
        }
    })
}

function fakeKernel() {
    const sessions = []
    const options = {
        ready: () => true,
        openSession({ files }) {
            const seed = files[upload] || ''
            const session = { stopped: false, count: 0 }
            sessions.push(session)
            return {
                get available() {
                    return !session.stopped
                },
                async execute(source, { signal }) {
                    signal?.throwIfAborted()
                    return {
                        exitCode: source === 'raise ValueError' ? 1 : 0,
                        stdout: String(++session.count) + '\n',
                        stderr: '',
                        files: seed && session.count === 1 ? { 'output/counts.csv': seed } : {}
                    }
                },
                async close() {
                    session.stopped = true
                }
            }
        }
    }
    return { sessions, options }
}

test('signed continuation isolates callers, rejects changed uploads, and drops a partial result', async (t) => {
    setGrant(t)
    const { options, sessions } = fakeKernel()
    const chat = randomUUID()
    const args = { code: 'print(1)' }
    const first = await turn(conversation(chat, 'owner', { data: 'value\n4\n' }), args, { options })
    assert.equal(first.result.kernel.reused, false)
    assert.equal(first.artifacts.length, 1)

    const second = await turn(conversation(chat), args, { options })
    assert.equal(second.result.kernel.reused, true)
    assert.equal(second.result.kernel.execution_count, 2)
    assert.equal(second.artifacts.length, 0)

    const foreign = await turn(conversation(chat, 'different-caller'), args, { options, status: 'partial' })
    assert.equal(foreign.result.kernel.reused, false)
    assert.equal(sessions[1].stopped, true)
    assert.equal(sessions[0].stopped, false)

    const changed = await turn(conversation(chat, 'owner', { data: 'value\n10\n' }), args, { options, status: 'partial' })
    assert.equal(changed.result.kernel.reused, false)
    assert.equal(changed.result.kernel.state_reset, true)
    assert.equal(sessions[0].stopped, true)
    assert.equal(sessions[2].stopped, true)

    const after = await turn(conversation(chat), args, { options, status: 'partial' })
    assert.equal(after.result.kernel.reused, false)
    assert.equal(
        sessions.every((session) => session.stopped),
        true
    )
})

test('a successful chat response cannot retain a kernel after its last cell failed', async (t) => {
    setGrant(t)
    const { options, sessions } = fakeKernel()
    const chat = randomUUID()
    const result = await turn(conversation(chat), [{ code: 'print(1)' }, { code: 'raise ValueError' }], { options })
    assert.equal(result.result.exit_code, 1)
    assert.equal(sessions[0].stopped, true)

    const next = await turn(conversation(chat), { code: 'print(1)' }, { options, status: 'partial' })
    assert.equal(next.result.kernel.reused, false)
    assert.equal(sessions[1].stopped, true)
})

test('a second turn cannot borrow an active kernel and a republish closes the older revision', async (t) => {
    setGrant(t)
    const { options, sessions } = fakeKernel()
    const chat = randomUUID()
    const args = { code: 'print(1)' }
    let unblock, reached
    const opened = new Promise((resolve) => {
        reached = resolve
    })
    const waiting = new Promise((resolve) => {
        unblock = resolve
    })
    const first = turn(conversation(chat), args, {
        options,
        finish: () => {
            reached()
            return waiting
        }
    })
    await opened
    try {
        await assert.rejects(turn(conversation(chat), args, { options }), { code: 'native_worker_busy' })
    } finally {
        unblock()
        await first
    }
    const afterPublish = await turn(
        conversation(chat, 'owner', {
            roster: { ...stable, updatedAt: 'published-again' }
        }),
        args,
        { options, status: 'partial' }
    )
    assert.equal(afterPublish.result.kernel.state_reset, true)
    assert.equal(afterPublish.result.kernel.reused, false)
    assert.equal(
        sessions.every((session) => session.stopped),
        true
    )
})

test(
    'a real signed chat preserves Python functions and variables on a later turn after the previous signal is cancelled',
    {
        skip: !process.env.CUTTLELY_TEST_NATIVE_PYTHON_DOCKER,
        timeout: 60000
    },
    async (t) => {
        setGrant(t)
        const chat = randomUUID()
        const firstTurn = new AbortController()
        const initial = await turn(conversation(chat, 'owner', { signal: firstTurn.signal }), {
            code: 'data = [3, 5, 7]\ndef total(values):\n    return sum(values)\nprint(total(data))'
        })
        assert.equal(initial.result.output, '15\n')
        firstTurn.abort()

        const second = await turn(conversation(chat), { code: 'print(total(data) * 2)' })
        assert.equal(second.result.output, '30\n')
        assert.equal(second.result.kernel.reused, true)
        assert.equal(second.result.kernel.execution_count, 2)

        try {
            const foreign = await turn(
                conversation(chat, 'other-signed-caller'),
                { code: 'print("total" in globals())' },
                { status: 'partial' }
            )
            assert.equal(foreign.result.output, 'False\n')
            assert.equal(foreign.result.kernel.reused, false)
        } finally {
            const reset = await turn(conversation(chat), { code: 'print("total" in globals())', reset: true }, { status: 'partial' })
            assert.equal(reset.result.output, 'False\n')
            assert.equal(reset.result.kernel.reused, false)
            assert.equal(reset.result.kernel.state_reset, true)
        }
    }
)
