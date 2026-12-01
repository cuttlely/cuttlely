// Test-only temporary ownership. Never scan or remove another run's folders.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const TEMP_KEYS = ['TMPDIR', 'TMP', 'TEMP']

function createTestTempScope(parent = os.tmpdir()) {
    // Keep nested roots short enough for the fixtures' Unix-domain sockets.
    const root = fs.mkdtempSync(path.join(parent, 'ct-'))
    const identity = fs.lstatSync(root)
    let closed = false
    function cleanup() {
        if (closed) return
        try {
            const current = fs.lstatSync(root)
            if (!current.isDirectory() || current.dev !== identity.dev || current.ino !== identity.ino)
                throw new Error('The owned test temporary directory was replaced; refusing cleanup.')
            fs.rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
        } catch (error) {
            if (error.code !== 'ENOENT') throw error
        }
        closed = true
    }
    return { root, cleanup, environment: Object.fromEntries(TEMP_KEYS.map((key) => [key, root])) }
}

function activateTestTempScope() {
    const scope = createTestTempScope()
    const previous = Object.fromEntries(TEMP_KEYS.map((key) => [key, process.env[key]]))
    Object.assign(process.env, scope.environment)
    const cleanup = () => {
        scope.cleanup()
        for (const key of TEMP_KEYS) {
            // A nested scope restores its own parent. Do not overwrite a later choice.
            if (process.env[key] !== scope.root) continue
            if (previous[key] === undefined) delete process.env[key]
            else process.env[key] = previous[key]
        }
        process.removeListener('exit', cleanup)
    }
    process.once('exit', cleanup)
    return { ...scope, cleanup }
}

module.exports = { createTestTempScope, activateTestTempScope }
