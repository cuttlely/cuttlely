import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import availability from '../availability.cjs'
import { rosterFromFlow } from '../sync-from-flow.mjs'
import { getHarness, saveHarness } from '../store.mjs'
import { managedFilesReady } from './native-files.mjs'
import { jobPayload } from '../queue.mjs'
import { nativeCompatibilityGaps, nativeRolePin, nativeRolePinForRequest, useNativeSpecialists } from './native-prime.mjs'

const sample = JSON.parse(fs.readFileSync(new URL('../../../samples/harnesses/calculator.canvas.json', import.meta.url)))
const question = 'Create a one-page PDF briefing explaining how namespaces separate teams. Give me the PDF download.'

test(
    'default strict admission accepts the bundled PDF permission without deferring other capabilities',
    {
        skip:
            !managedFilesReady() && process.env.CUTTLELY_TEST_NATIVE_FILES_REQUIRED !== '1'
                ? 'managed file dependencies unavailable'
                : false
    },
    async (t) => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cuttlely-pdf-admission-'))
        const previous = { data: process.env.CUTTLELY_DATA_DIR, policy: process.env.CUTTLELY_NATIVE_ROLE_POLICY }
        process.env.CUTTLELY_DATA_DIR = root
        delete process.env.CUTTLELY_NATIVE_ROLE_POLICY
        t.after(() => {
            for (const [key, value] of [
                ['CUTTLELY_DATA_DIR', previous.data],
                ['CUTTLELY_NATIVE_ROLE_POLICY', previous.policy]
            ]) {
                if (value === undefined) delete process.env[key]
                else process.env[key] = value
            }
            fs.rmSync(root, { recursive: true, force: true })
        })
        const base = rosterFromFlow(
            { name: 'pdf-admission', workspaceId: 'pdf-workspace', chatflowId: 'pdf-canvas', flowData: JSON.parse(sample.flowData) },
            { inheritSavedFields: false }
        )
        base.specialists[0].codeExecution = true
        base.specialists[0].fileAccess = true
        saveHarness(base)
        const record = getHarness(base.name)
        assert.deepEqual(nativeCompatibilityGaps(record), [{ specialist: record.specialists[0].name, capabilities: ['code execution'] }])
        assert.throws(() => useNativeSpecialists(record, 'native'), { code: 'native_unsupported' })
        const pin = nativeRolePinForRequest(record, 'native', question)
        assert.match(pin, /^[a-f0-9]{64}$/)
        assert.equal(useNativeSpecialists(record, 'native', pin), true)
        for (const format of ['PowerPoint', 'DOCX', 'XLSX', 'CSV', 'PNG']) {
            const fileQuestion = `Create a ${format} file.`
            assert.equal(nativeRolePinForRequest(record, 'native', fileQuestion), pin)
            await availability.assertSelectedHarnessAvailable(record.name, { record, question: fileQuestion })
        }
        await availability.assertSelectedHarnessAvailable(record.name, { record, question })
        await assert.rejects(availability.assertSelectedHarnessAvailable(record.name, { record }), { code: 'RUNTIME_UNAVAILABLE' })
        for (const input of [
            'Run a Python script.',
            'Return only JSON with an amount.',
            'Edit this title: Create a PDF.',
            'Example request: Create a PDF.',
            'Do not create a PDF.'
        ])
            assert.equal(nativeRolePinForRequest(record, 'native', input), null)
        assert.equal(nativeRolePinForRequest({ ...record, workspaceId: 'another' }, 'native', question), null)

        const queued = jobPayload({
            name: record.name,
            input: question,
            chatId: 'pdf-chat',
            flowOptions: { workspaceId: record.workspaceId }
        })
        assert.equal(queued.nativeRolePin, pin)
        assert.equal(
            jobPayload({ name: record.name, input: 'Run Python.', chatId: 'other', flowOptions: { workspaceId: record.workspaceId } })
                .nativeRolePin,
            undefined
        )
        for (const change of [{ fileAccess: false }, { shell: true }, { browser: true }]) {
            const changed = structuredClone(base)
            Object.assign(changed.specialists[0], change)
            saveHarness(changed, { overwrite: true })
            const saved = getHarness(changed.name)
            assert.equal(nativeRolePinForRequest(saved, 'native', question), null)
        }
        const withBrowser = structuredClone(base)
        withBrowser.specialists.push({
            ...structuredClone(base.specialists[0]),
            name: 'browser',
            codeExecution: false,
            fileAccess: false,
            browser: true
        })
        saveHarness(withBrowser, { overwrite: true })
        const blocked = getHarness(withBrowser.name)
        assert.equal(nativeRolePinForRequest(blocked, 'native', question), null)
        assert.throws(() => useNativeSpecialists(record, 'native', pin), { code: 'harness_changed' })
        process.env.CUTTLELY_NATIVE_ROLE_POLICY = 'on-demand'
        assert.equal(nativeRolePinForRequest(blocked, 'native', 'Ordinary request'), nativeRolePin(blocked))
    }
)
