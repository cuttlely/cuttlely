import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

for (const kind of ['chatflow', 'harness', 'dashflow']) {
    test('packaged ' + kind + ' schema matches the project CLI', async () => {
        const { schema } = await import('../lib/project/' + kind + '.js')
        const packaged = JSON.parse(readFileSync(new URL('../schemas/' + kind + '.schema.json', import.meta.url), 'utf8'))
        assert.equal(packaged.$schema, 'https://json-schema.org/draft/2020-12/schema')
        assert.deepEqual(packaged, schema, 'Run node scripts/cli-project-schemas.mjs to refresh the static schemas.')
    })
}
