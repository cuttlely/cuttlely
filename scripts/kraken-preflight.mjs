// Inspect exported teams before selecting the native runtime. The graph compiler's
// published-record lookup is disabled so an unrelated local install cannot supply bindings.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { listDirNoFollow, readFileNoFollow } from '../packages/harness/contained-walk.mjs'
import { profileDir } from '../packages/harness/paths.mjs'
import { specialistProfileName } from '../packages/harness/profile.mjs'
import { withInstalledRoster } from './kraken-installed-store.mjs'
import { pathToFileURL } from 'node:url'
import { nativeCompatibilityGaps, nativeUpgradeReadiness } from '../packages/harness/runtime/native-prime.mjs'
import { exportedPlaybookCompanions } from '../packages/harness/runtime/native-playbooks.mjs'
import { existingFileDependency } from '../packages/harness/runtime/native-files.mjs'
import { assertSavedHarnessName, rosterFromFlow } from '../packages/harness/sync-from-flow.mjs'

export function inspectExport(value, { upgrade = false } = {}) {
    const rows = Array.isArray(value) ? value : [value]
    const teams = []
    for (const row of rows) {
        if (row?.type && row.type !== 'HARNESS') continue
        const team = typeof row?.name === 'string' ? row.name.slice(0, 256) : null
        let graph = row?.flowData ?? row
        try {
            if (typeof graph === 'string') graph = JSON.parse(graph)
            if (row?.type !== 'HARNESS' && !graph?.nodes?.some((node) => node.data?.name === 'harnessChief')) continue
            const workspaceId = typeof row?.workspaceId === 'string' ? row.workspaceId : undefined
            // A human-facing export title may not be a valid installed team name.
            // Never resolve a registry record or grant access to a companion using export metadata.
            let profile
            try {
                profile = assertSavedHarnessName(team)
            } catch {
                // A graph alone still supports portable capability checks.
            }
            const roster = rosterFromFlow(
                { name: profile || 'export-preview', flowData: graph, workspaceId },
                { inheritSavedFields: false }
            )
            const gaps = nativeCompatibilityGaps(roster, { exportOnly: true })
            const installationChecks = []
            for (const role of roster.specialists) {
                const capabilities = []
                if (role.playbooks?.length) {
                    capabilities.push('verify assigned playbooks against the installed canvas generation')
                    if (exportedPlaybookCompanions(role.playbooks) === 'immutable')
                        capabilities.push(
                            'provision the assigned immutable playbook companion and its pinned manifest on every API and worker'
                        )
                }
                if (role.modules?.some((card) => card.nodeName === 'serpAPI'))
                    capabilities.push('verify the Live search card and its workspace credential record with --installed-search')
                if (role.shell || role.codeExecution)
                    capabilities.push('check the saved specialist terminal backend on the source installation with --installed-executors')
                if (role.fileAccess) {
                    capabilities.push('verify existing workspace and service settings against the installed canvas')
                    // A matching local path is an observation, never proof that the export owns it.
                    if (profile) {
                        if (existingFileDependency(roster, role))
                            capabilities.push('matching local workspace files need owner-scoped upload')
                    }
                }
                if (capabilities.length) installationChecks.push({ specialist: role.name, capabilities })
            }
            teams.push({
                team,
                specialists: roster.specialists.length,
                status: gaps.length
                    ? 'requires-bundled-runtime'
                    : installationChecks.length
                    ? 'needs-installation-check'
                    : 'ready-for-runtime-test',
                gaps,
                ...(upgrade &&
                    nativeUpgradeReadiness(gaps, nativeCompatibilityGaps(roster, { exportOnly: true, rolePolicy: 'on-demand' }))),
                ...(installationChecks.length ? { installationChecks } : {})
            })
        } catch {
            // Parser errors can contain rejected graph input; emit only a fixed diagnostic.
            teams.push({ team, status: 'invalid-canvas' })
        }
    }
    return teams
}

// Tagged multiplexed profiles use their own .env and YAML. The API process environment
// and the export title cannot identify the source installation's execution policy.
function specialistExecutor(profile) {
    const directory = profileDir(profile)
    try {
        const names = listDirNoFollow(directory)
        if (!names) return 'unverified'
        function read(name) {
            if (!names.includes(name)) return ''
            const text = readFileNoFollow(path.join(directory, name), 2 * 1024 ** 2)
            if (text === null) throw new Error('Unreadable profile setting')
            return text
        }
        const env = read('.env')
        const yaml = createRequire(new URL('../packages/components/package.json', import.meta.url))('js-yaml')
        const config = yaml.load(read('config.yaml'), { schema: yaml.JSON_SCHEMA })
        let backend = config?.terminal?.backend
        if (backend == null) {
            backend = 'local'
            // One scalar is relevant. Ignore every other setting. Quoted values and
            // trailing comments occur in exported operator-written profile environments.
            for (const line of env.split(/\r?\n/)) {
                const match = /^(?:export +)?TERMINAL_ENV\s*=\s*(.*)$/.exec(line.trim())
                if (!match) continue
                const value = /^(?:'([^']*)'|"([^"\\]*)"|([^\s#'"]+))(?:\s+#.*|\s*)$/.exec(match[1])
                backend = value ? value[1] ?? value[2] ?? value[3] : null
            }
        }
        if (backend === 'local') return 'local'
        if (['docker', 'ssh', 'singularity', 'modal', 'daytona', 'vercel'].includes(backend)) return backend
        return 'unverified'
    } catch {
        return 'unverified'
    }
}

export function inspectInstalledExecutors(name) {
    return withInstalledRoster(name, executorReport, false)
}

function executorReport(roster) {
    const specialists = roster.specialists
        .filter((role) => role.shell || role.codeExecution)
        .map((role) => ({ specialist: role.name, backend: specialistExecutor(specialistProfileName(roster.name, role.name)) }))
    const requiresReview = specialists.some((role) => role.backend !== 'local')
    return {
        team: roster.name,
        scope: 'named specialist terminal and code executor profiles on this installation',
        status: requiresReview ? 'needs-installation-check' : 'no-nonlocal-executor-observed',
        specialists,
        ...(requiresReview && {
            guidance:
                'Verify the source profile and retain its executor for host-dependent work. Native bounded data tools operate on admitted inputs only. Rehearse each required task before cutover.'
        })
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    const files = process.argv.slice(2)
    const upgrade = files[0] === '--upgrade'
    if (upgrade) files.shift()
    if (files[0] === '--installed-search') {
        try {
            if (files.length !== 2) throw new Error('Expected one saved team name')
            const { inspectInstalledSearch } = await import('./kraken-installed-search.mjs')
            const result = await inspectInstalledSearch(files[1], { upgrade })
            console.log(JSON.stringify(result))
            if (upgrade) {
                if (result.publication !== 'live' || result.upgrade.admissionGaps.length) process.exitCode = 1
                else if (result.upgrade.rehearsals.length || result.status === 'needs-installation-check') process.exitCode = 3
            } else if (result.gaps.length) process.exitCode = 1
            else if (result.status === 'needs-installation-check') process.exitCode = 3
        } catch (error) {
            console.error(
                error.code === 'UNSUPPORTED_INSPECTION_DIALECT'
                    ? 'Installed search inspection supports SQLite and PostgreSQL application databases.'
                    : 'Could not verify the current published team in its installed application and roster stores.'
            )
            process.exitCode = 2
        }
        files.length = 0
    } else if (!upgrade && files[0] === '--installed-executors') {
        try {
            if (files.length !== 2) throw new Error('Expected one saved team name')
            const result = await inspectInstalledExecutors(files[1])
            console.log(JSON.stringify(result))
            if (result.status === 'needs-installation-check') process.exitCode = 3
        } catch {
            console.error('Could not inspect the installed team executor profiles.')
            process.exitCode = 2
        }
        files.length = 0
    } else if (!files.length) {
        console.error(
            'Usage: node scripts/kraken-preflight.mjs [--upgrade] <canvas-export.json | -> [...] or [--upgrade] --installed-search <saved-team-name> or --installed-executors <saved-team-name>'
        )
        process.exitCode = 2
    }
    for (const file of files) {
        try {
            const teams = inspectExport(JSON.parse(fs.readFileSync(file === '-' ? 0 : file, 'utf8')), { upgrade })
            console.log(JSON.stringify({ file, teams }))
            if (!teams.length || teams.some((row) => row.status === 'invalid-canvas')) process.exitCode = 2
            else if (process.exitCode !== 2 && teams.some((row) => (upgrade ? row.upgrade?.admissionGaps : row.gaps)?.length))
                process.exitCode = 1
            else if (!process.exitCode && teams.some((row) => row.installationChecks?.length || row.upgrade?.rehearsals.length))
                process.exitCode = 3
        } catch {
            console.error('Could not read the canvas export as JSON.')
            process.exitCode = 2
        }
    }
}
