import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

test('the published CLI primer opens, validates and produces the documented one-field change offline', () => {
    const generator = fileURLToPath(new URL('./cli-primer.py', import.meta.url))
    execFileSync(process.platform === 'win32' ? 'python' : 'python3', [generator, '--check'], { timeout: 30000 })
})
