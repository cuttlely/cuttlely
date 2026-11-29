// Analyze all current source under the main checkout, including native Python.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const yaml = require('js-yaml')

function load(file) {
    return yaml.load(fs.readFileSync(path.join(ROOT, file), 'utf8'))
}

test('the CodeQL config scans the complete Cuttlely source', () => {
    const config = load('.github/codeql/codeql-config.yml')
    assert.equal(config.paths, undefined)
    assert.equal(config['paths-ignore'], undefined)
})

test('the CodeQL workflow runs each config, pins actions to commits, and keeps no git credentials', () => {
    const workflow = load('.github/workflows/codeql.yml')
    const job = workflow.jobs.analyze
    assert.equal(job.name, 'Analyze (${{ matrix.category }})')
    const entries = job.strategy.matrix.include.map((entry) => `${entry.language} ${entry.config} ${entry.category}`)
    assert.deepEqual(entries, [
        'actions ./.github/codeql/codeql-config.yml /language:actions',
        'javascript-typescript ./.github/codeql/codeql-config.yml /language:javascript-typescript',
        'python ./.github/codeql/codeql-config.yml /language:python',
        'python ./.github/codeql/native-runtime.yml /language:python/hermes-patches'
    ])
    for (const step of job.steps.filter((step) => step.uses)) {
        assert.match(step.uses, /@[0-9a-f]{40}$/, `${step.uses} is not pinned to a full commit SHA`)
    }
    const checkout = job.steps.find((step) => step.uses?.startsWith('actions/checkout@'))
    assert.equal(checkout.with['persist-credentials'], false)
    const text = fs.readFileSync(path.join(ROOT, '.github/workflows/codeql.yml'), 'utf8')
    for (const line of text.split('\n').filter((line) => line.includes('uses:'))) {
        assert.match(line, /@[0-9a-f]{40} # v\d+\.\d+\.\d+$/, `missing version comment: ${line.trim()}`)
    }
})

test('the 1.x comparison category covers the native workers and storage recovery', () => {
    const config = load('.github/codeql/native-runtime.yml')
    assert.deepEqual(config.paths, ['packages/harness/runtime/managed-files', 'packages/etl/runtime-recovery'])
    assert.equal(config['paths-ignore'], undefined)
})

test('Dependabot updates GitHub Actions', () => {
    const ecosystems = load('.github/dependabot.yml').updates.map((update) => update['package-ecosystem'])
    assert.ok(ecosystems.includes('github-actions'))
})
