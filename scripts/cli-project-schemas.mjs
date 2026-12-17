// node scripts/cli-project-schemas.mjs [--check]
// Editors can use the packaged files without executing the CLI or installing a schema library.
import prettier from 'prettier'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { schema as chatflow } from '../packages/cli/lib/project/chatflow.js'
import { schema as harness } from '../packages/cli/lib/project/harness.js'
import { schema as dashflow } from '../packages/cli/lib/project/dashflow.js'

const directory = new URL('../packages/cli/schemas/', import.meta.url)
const check = process.argv.includes('--check')
if (!check) mkdirSync(directory, { recursive: true })
for (const [kind, schema] of Object.entries({ chatflow, harness, dashflow })) {
    const file = new URL(kind + '.schema.json', directory)
    const content = prettier.format(JSON.stringify(schema), { ...prettier.resolveConfig.sync(file.pathname), parser: 'json' })
    if (check) {
        assert.ok(readFileSync(file, 'utf8') === content, 'Refresh ' + kind + ' with node scripts/cli-project-schemas.mjs')
    } else {
        writeFileSync(file, content)
    }
}
