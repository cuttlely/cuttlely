const { TestEnvironment } = require('jest-environment-node')
const { activateTestTempScope } = require('./test-temp.cjs')

// Environment teardown runs after the file's own afterAll hooks, even when
// module loading or assertions fail. Set the real worker environment too:
// native os.tmpdir() and non-JavaScript children must use this same root.
module.exports = class TestTempEnvironment extends TestEnvironment {
    async setup() {
        this.tempScope = activateTestTempScope()
        await super.setup()
        Object.assign(this.global.process.env, this.tempScope.environment)
    }

    async teardown() {
        try {
            await super.teardown()
        } finally {
            this.tempScope?.cleanup()
        }
    }
}
