// The full local gate and CI use the same commands. The pre-push hook uses --quick.
// Full order fails fast. --fast includes the release version-consistency check and the fast test/check steps.
// The unit step caps Jest workers (default 50%). Override with CUTTLELY_VERIFY_JEST_WORKERS (a positive integer or a percentage).
// It runs server Jest, then the node load test with coverage forced off so that test's load budget is a real check.
// CI runs the same file only under pnpm test:coverage, which does not enforce the budget.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { quickPlan, shardPlan } from './verify-plan.mjs'
import { withoutGitEnv } from './test-git.mjs'
import { runWithTestTemp } from './test-temp-run.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const REPORT_DIR = path.join(ROOT, '.verify')
const DEFAULT_PAUSE_SECONDS = 60
const require = createRequire(import.meta.url)

export const STEPS = [
    {
        name: 'lint',
        fast: true,
        command: 'pnpm',
        args: ['lint']
    },
    {
        name: 'boundaries',
        fast: true,
        command: process.execPath,
        args: [path.join(ROOT, 'scripts', 'check-boundaries.mjs')]
    },
    {
        name: 'typecheck',
        fast: true,
        command: process.execPath,
        args: [path.join(ROOT, 'scripts', 'typecheck.mjs')]
    },
    {
        name: 'build',
        fast: false,
        // Chat widget, components, the shipped node packs, server, and UI. The API docs
        // package is typechecked in scripts/typecheck.mjs, which --fast also runs.
        command: 'pnpm',
        args: [
            'exec',
            'turbo',
            'run',
            'build',
            '--filter=@cuttlely/chat',
            '--filter=@cuttlely/components',
            '--filter=@cuttlely/node-pack-vector-stores',
            '--filter=@cuttlely/node-pack-tools-mcp',
            '--filter=@cuttlely/node-pack-caches-memory',
            '--filter=@cuttlely/node-pack-legacy-chains',
            '--filter=@cuttlely/server',
            '--filter=@cuttlely/ui'
        ],
        env: { NODE_OPTIONS: '--max-old-space-size=4096' }
    },
    {
        name: 'verify-test',
        env: { CUTTLELY_TEST_LEGACY_RUNTIME: '1', CUTTLELY_TEST_REQUIRE_TREE_STOP: '1' },
        fast: true,
        command: process.execPath,
        args: [
            '--test',
            // Integration files start their own database and UI test processes.
            // Keep those files serial so they do not compete for a small runner's CPU.
            '--test-concurrency=1',
            path.join(ROOT, 'scripts', 'verify.test.mjs'),
            path.join(ROOT, 'scripts', 'ci-gate.test.mjs'),
            path.join(ROOT, 'scripts', 'test-temp.test.mjs'),
            path.join(ROOT, 'scripts', 'build-node-manifests.test.mjs'),
            path.join(ROOT, 'scripts', 'native-executor-provisioning.test.mjs'),
            path.join(ROOT, 'scripts', 'native-executor-devices.test.mjs'),
            path.join(ROOT, 'scripts', 'native-executor-startup.test.mjs'),
            path.join(ROOT, 'scripts', 'entrypoint-executor-restart.test.mjs'),
            path.join(ROOT, 'scripts', 'memory-target.test.mjs'),
            path.join(ROOT, 'scripts', 'memory-target-launch.test.mjs'),
            path.join(ROOT, 'scripts', 'native-executor-signals.test.mjs'),
            path.join(ROOT, 'scripts', 'version-consistency.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'dashflows.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'mcp-stdio.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'roster-mcp.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'agent-mode.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'chief-profile-case.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'stale-chief-profile.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'budget-tool-timeout.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'tool-timeout.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'mcp-bridge-timeout.test.mjs'),
            path.join(ROOT, 'scripts', 'hermes-health-timeout.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'queue-cancellation.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'worker-overlap.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'worker-retrieval-role.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'runtime', 'native-upload-shell.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'lock.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'run-lease.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'gateway-chief.test.mjs'),
            path.join(ROOT, 'scripts', 'architecture-map.test.mjs'),
            path.join(ROOT, 'scripts', 'eval-renewal-enterprise.test.mjs'),
            path.join(ROOT, 'scripts', 'check-boundaries.test.mjs'),
            path.join(ROOT, 'scripts', 'health-report.test.mjs'),
            path.join(ROOT, 'scripts', 'components-package-alias.test.mjs'),
            path.join(ROOT, 'scripts', 'package-names.test.mjs'),
            path.join(ROOT, 'scripts', 'check-static-ui-image.test.mjs'),
            path.join(ROOT, 'scripts', 'proprietary-paths.test.mjs'),
            path.join(ROOT, 'scripts', 'media-size.test.mjs'),
            path.join(ROOT, 'scripts', 'check-tar-reach.test.mjs'),
            path.join(ROOT, 'scripts', 'readme-translations.test.mjs'),
            path.join(ROOT, 'scripts', 'etl-list-sqlite.test.mjs'),
            path.join(ROOT, 'packages', 'etl', 'git-url.test.mjs'),
            path.join(ROOT, 'scripts', 'flow-drafts-sqlite-race.test.cjs'),
            path.join(ROOT, 'scripts', 'dataset-row-metadata.test.cjs'),
            path.join(ROOT, 'scripts', 'start-local-admin.test.mjs'),
            path.join(ROOT, 'scripts', 'start-restart-loop.test.mjs'),
            path.join(ROOT, 'scripts', 'etl-delete-vectors.test.mjs'),
            path.join(ROOT, 'scripts', 'box-nested-etl.test.mjs'),
            path.join(ROOT, 'scripts', 'langflow-import.test.mjs'),
            path.join(ROOT, 'scripts', 'flowise-migration.test.mjs'),
            path.join(ROOT, 'scripts', 'api-key-hash.test.cjs'),
            path.join(ROOT, 'scripts', 'access-keys.test.cjs'),
            path.join(ROOT, 'scripts', 'setting-alias.test.mjs'),
            path.join(ROOT, 'scripts', 'credential-envelope.test.cjs'),
            path.join(ROOT, 'scripts', 'startup-key-guard.test.mjs'),
            path.join(ROOT, 'scripts', 'access-keys-production.test.cjs'),
            path.join(ROOT, 'scripts', 'harness-per-run-auth.test.cjs'),
            path.join(ROOT, 'packages', 'harness', 'node-pool-nested-flow.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'node-pool-limits.test.mjs'),
            path.join(ROOT, 'scripts', 'admin-limits-ui.test.mjs'),
            path.join(ROOT, 'scripts', 'access-keys-postgres.test.cjs'),
            path.join(ROOT, 'scripts', 'harness-request-limits-postgres.test.cjs'),
            path.join(ROOT, 'scripts', 'access-rollout-admin.test.cjs'),
            path.join(ROOT, 'scripts', 'breakglass-operator.test.cjs'),
            path.join(ROOT, 'scripts', 'settings-no-way-in.test.cjs'),
            path.join(ROOT, 'scripts', 'settings-workos-warning.test.cjs'),
            path.join(ROOT, 'scripts', 'panel-claim.test.cjs'),
            path.join(ROOT, 'scripts', 'usage-storage.test.cjs'),
            path.join(ROOT, 'scripts', 'model-prices.test.cjs'),
            path.join(ROOT, 'scripts', 'harness-callback-usage.test.mjs'),
            path.join(ROOT, 'scripts', 'analyst-postgres.test.mjs'),
            path.join(ROOT, 'scripts', 'analyst-store.test.mjs'),
            path.join(ROOT, 'scripts', 'analyst-relations.test.mjs'),
            path.join(ROOT, 'scripts', 'analyst-guard-parity.test.mjs'),
            path.join(ROOT, 'scripts', 'hermes-supervisor.test.mjs'),
            path.join(ROOT, 'scripts', 'harness-worker-supervisor.test.mjs'),
            path.join(ROOT, 'scripts', 'harness-self-recovery.test.mjs'),
            path.join(ROOT, 'scripts', 'hermes-start-wait.test.mjs'),
            path.join(ROOT, 'scripts', 'harness-run-timeout.test.mjs'),
            path.join(ROOT, 'scripts', 'demo-save.test.mjs'),
            path.join(ROOT, 'scripts', 'harness-asset-fetch.test.mjs'),
            path.join(ROOT, 'scripts', 'hermes-background-mcp.test.mjs'),
            path.join(ROOT, 'scripts', 'hermes-lifecycle.test.mjs'),
            path.join(ROOT, 'scripts', 'try-profile-tombstones.test.mjs'),
            path.join(ROOT, 'scripts', 'try-profile-mcp-bridges.test.mjs'),
            path.join(ROOT, 'scripts', 'try-profile-sticky.test.mjs'),
            path.join(ROOT, 'scripts', 'hermes-max-concurrent-runs.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'model-timeout.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'test', 'model-tool-pairing.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'profile-limits.test.mjs'),
            path.join(ROOT, 'scripts', 'live-e2e-pick.test.mjs'),
            path.join(ROOT, 'scripts', 'template-gallery-wait.test.mjs'),
            path.join(ROOT, 'scripts', 'templates-respace.test.mjs'),
            path.join(ROOT, 'scripts', 'codeql-config.test.mjs'),
            path.join(ROOT, 'scripts', 'release.test.mjs'),
            path.join(ROOT, 'scripts', 'test-git-isolation.test.mjs'),
            path.join(ROOT, 'scripts', 'compose-image.test.mjs'),
            path.join(ROOT, 'scripts', 'omit-geoip-database.test.mjs'),
            path.join(ROOT, 'scripts', 'omit-node-packs.test.mjs'),
            path.join(ROOT, 'scripts', 'node-pack-index.test.mjs'),
            ...fs
                .readdirSync(path.join(ROOT, 'packages', 'cli', 'test'))
                .filter((f) => f.endsWith('.test.js'))
                .sort()
                .map((f) => path.join(ROOT, 'packages', 'cli', 'test', f)),
            path.join(ROOT, 'scripts', 'ci-examples.test.mjs'),
            path.join(ROOT, 'scripts', 'orchestrate-mcp-sample.test.mjs'),
            path.join(ROOT, 'scripts', 'upgrade-check.test.mjs'),
            path.join(ROOT, 'scripts', 'outbound-guard.test.mjs'),
            path.join(ROOT, 'scripts', 'model-list.test.mjs'),
            path.join(ROOT, 'scripts', 'brand-names.test.mjs'),
            path.join(ROOT, 'scripts', 'docs-shots', 'fixtures.test.mjs'),
            path.join(ROOT, 'scripts', 'docs-shots', 'money.test.mjs'),
            path.join(ROOT, 'examples', 'web-app', 'server.test.mjs'),
            path.join(ROOT, 'scripts', 'otel-collector-example.test.mjs'),
            path.join(ROOT, 'scripts', 'grafana-dashboard.test.mjs'),
            path.join(ROOT, 'website', 'scripts', 'sync-docs.test.mjs'),
            path.join(ROOT, 'website', 'scripts', 'check-site.test.mjs'),
            path.join(ROOT, 'website', 'scripts', 'release-version.test.mjs'),
            path.join(ROOT, 'website', 'scripts', 'faq-nav.test.mjs'),
            path.join(ROOT, 'website', 'scripts', 'flowise-page.test.mjs'),
            path.join(ROOT, 'website', 'scripts', 'screenshot-zoom.test.mjs'),
            path.join(ROOT, 'scripts', 'permission-keys.test.mjs'),
            path.join(ROOT, 'packages', 'ui', 'src', 'ui-component', 'markdown', 'math.test.mjs'),
            path.join(ROOT, 'scripts', 'orchestrate-live-proxy.test.mjs'),
            path.join(ROOT, 'scripts', 'orchestrate-samples.test.mjs'),
            path.join(ROOT, 'scripts', 'pr-text-banned.test.mjs'),
            path.join(ROOT, 'scripts', 'smoke-setup-code.test.mjs')
        ]
    },
    {
        // Own process, run directly rather than beside the verify-test files: under that load its process was
        // sometimes killed by a signal with no test failing.
        name: 'eval-routes',
        fast: true,
        command: process.execPath,
        args: [path.join(ROOT, 'scripts', 'eval-routes.test.cjs')]
    },
    {
        // Own step. harness-queue-trace and harness-draft-usage both stub packages/server/src/services/harnesses/harness,
        // and node --test runs the files of one list together. The schedule tick test needs the real harness
        // modules, so the files here run one after the other.
        name: 'harness-queue-trace',
        env: { CUTTLELY_TEST_LEGACY_RUNTIME: '1' },
        fast: true,
        command: process.execPath,
        args: [
            '--test',
            '--test-concurrency=1',
            path.join(ROOT, 'scripts', 'harness-queue-trace.test.mjs'),
            path.join(ROOT, 'scripts', 'harness-draft-usage.test.mjs'),
            path.join(ROOT, 'scripts', 'harness-schedule-tick.test.mjs')
        ]
    },
    {
        // Every link in docs/, the README quickstart, CHANGELOG, FAQ, SECURITY and CREDITS resolves for the website.
        // Network-free and writes nothing; the full site build is `npm run build` in website/.
        name: 'website-docs',
        fast: true,
        command: process.execPath,
        args: [path.join(ROOT, 'website', 'scripts', 'sync-docs.mjs'), '--check-only']
    },
    {
        // The chat widget's own tests (markdown safety, stream parsing, share-setting mapping, DOM, contrast).
        name: 'chat-widget',
        fast: true,
        command: 'pnpm',
        args: ['--dir', 'packages/chat-widget', 'test']
    },
    {
        // Version history, redaction, trailers and the GitHub copy. Moved with the versioning core.
        name: 'versioning',
        fast: true,
        command: 'pnpm',
        args: ['--dir', 'packages/versioning', 'test']
    },
    {
        // Current release notices and example pins follow the root product version.
        name: 'version-consistency',
        fast: true,
        command: process.execPath,
        args: [path.join(ROOT, 'scripts', 'version-consistency.mjs')]
    },
    {
        // Standalone Harness tracing, tool-parent compatibility, and credential/endpoint isolation.
        name: 'harness-langsmith',
        env: { CUTTLELY_TEST_LEGACY_RUNTIME: '1' },
        fast: true,
        command: 'pnpm',
        args: [
            '--dir',
            'packages/components',
            'exec',
            'jest',
            '--runInBand',
            '--forceExit',
            '--coverage=false',
            'nodes/harness/Harness/Harness.langsmith.test.ts',
            'nodes/harness/Harness/Harness.test.ts',
            'src/langsmithCredentialDiagnostics.test.ts'
        ]
    },
    {
        name: 'native-source',
        fast: true,
        command: process.execPath,
        args: [path.join(ROOT, 'scripts', 'native-source-check.mjs')]
    },
    {
        // Server Jest, then the node load test. The second command passes --coverage=false:
        // the load budget (module evaluation, not cold compile) is enforced here, including on --fast.
        // CI's coverage run is not that check.
        name: 'unit',
        fast: true,
        command: 'pnpm',
        args: ['--dir', 'packages/server', 'exec', 'jest', '--watchAll=false', '--forceExit'],
        env: { CI: 'true', CUTTLELY_TEST_LEGACY_RUNTIME: '1' }
    },
    {
        name: 'ui-unit',
        fast: true,
        command: 'pnpm',
        args: ['--dir', 'packages/ui', 'exec', 'jest', '--ci', '--watchAll=false'],
        env: { CI: 'true', CUTTLELY_TEST_LEGACY_RUNTIME: '1', NODE_OPTIONS: '--max-old-space-size=4096' }
    },
    {
        name: 'native-recovery',
        fast: false,
        command: process.execPath,
        args: [path.join(ROOT, 'scripts', 'native-source-check.mjs'), '--recovery']
    },
    {
        name: 'harness',
        env: { CUTTLELY_TEST_LEGACY_RUNTIME: '1', NODE_ENV: 'test' },
        fast: false,
        command: process.execPath,
        args: [path.join(ROOT, 'packages', 'harness', 'check.mjs')]
    },
    {
        // Tracked image or video files over 5 MB must be in scripts/media-size.allowlist.
        // The proprietary path check is not a step here: it runs once, in the required lint job.
        name: 'media-size',
        fast: true,
        command: process.execPath,
        args: [path.join(ROOT, 'scripts', 'media-size.mjs')]
    },
    {
        // Freeze the tar / node-pre-gyp / cmake-js reachability facts (issues #709 and #711).
        name: 'tar-reach',
        fast: true,
        command: process.execPath,
        args: [path.join(ROOT, 'scripts', 'check-tar-reach.mjs')]
    },
    {
        name: 'secrets',
        fast: false,
        command: process.execPath,
        args: [path.join(ROOT, 'scripts', 'scan-secrets.mjs')]
    },
    {
        name: 'handoff-test',
        fast: true,
        command: process.execPath,
        args: ['--test', path.join(ROOT, 'scripts', 'handoff-paths.test.mjs')]
    },
    {
        name: 'render-blueprint',
        fast: true,
        command: process.execPath,
        args: ['--test', path.join(ROOT, 'scripts', 'render-blueprint.test.mjs')]
    },
    {
        name: 'identity-migration',
        fast: true,
        command: process.execPath,
        args: ['--test', path.join(ROOT, 'scripts', 'identity-migration.test.cjs')]
    },
    {
        name: 'identity-entity-smoke',
        fast: false,
        command: process.execPath,
        args: ['--test', path.join(ROOT, 'scripts', 'identity-entity-smoke.test.cjs')]
    },
    {
        name: 'workspace-scope-isolation',
        fast: false,
        command: process.execPath,
        args: ['--test', path.join(ROOT, 'scripts', 'workspace-scope.isolation.test.cjs')]
    },
    {
        name: 'handoff',
        fast: false,
        command: process.execPath,
        args: [path.join(ROOT, 'scripts', 'handoff-paths.mjs')]
    },
    {
        // Duplicate, delete, and close on the chatflow and workflow canvases, in a real browser.
        name: 'canvas-actions',
        fast: false,
        command: process.execPath,
        args: [path.join(ROOT, 'scripts', 'canvas-actions-e2e.mjs')]
    },
    {
        name: 'smoke',
        fast: false,
        command: process.execPath,
        args: [path.join(ROOT, 'scripts', 'smoke-server.mjs')]
    },
    {
        name: 'upgrade',
        fast: false,
        command: process.execPath,
        args: [path.join(ROOT, 'scripts', 'upgrade-check.mjs')]
    },
    {
        name: 'storage-recovery',
        env: { CUTTLELY_TEST_LEGACY_RUNTIME: '1' },
        fast: false,
        command: process.execPath,
        args: [
            '--test',
            '--test-concurrency=1',
            path.join(ROOT, 'packages', 'etl', 'check', 'upgrade-control.test.mjs'),
            path.join(ROOT, 'packages', 'etl', 'check', 'interrupted-work.test.mjs'),
            path.join(ROOT, 'scripts', 'storage-copy-application.test.cjs'),
            path.join(ROOT, 'scripts', 'storage-replacement.test.mjs'),
            path.join(ROOT, 'scripts', 'coordinator-recovery.test.mjs'),
            path.join(ROOT, 'scripts', 'kraken-upgrade.test.mjs'),
            path.join(ROOT, 'scripts', 'kraken-ops.test.mjs'),
            path.join(ROOT, 'scripts', 'kraken-calculator-parity.test.mjs'),
            path.join(ROOT, 'scripts', 'kraken-public-transports.test.mjs'),
            path.join(ROOT, 'scripts', 'kraken-recall.test.mjs'),
            path.join(ROOT, 'scripts', 'kraken-remote-mcp.test.mjs'),
            path.join(ROOT, 'scripts', 'kraken-managed-files.test.mjs'),
            path.join(ROOT, 'scripts', 'kraken-authoring.test.mjs'),
            path.join(ROOT, 'scripts', 'kraken-team-parity.test.mjs'),
            path.join(ROOT, 'scripts', 'kraken-field-team.test.mjs'),
            path.join(ROOT, 'scripts', 'kraken-canvas-book.test.mjs'),
            path.join(ROOT, 'scripts', 'kraken-inline-upload.test.mjs'),
            path.join(ROOT, 'scripts', 'kraken-upload-sampler.test.mjs'),
            path.join(ROOT, 'scripts', 'kraken-upload-workbook.test.mjs'),
            path.join(ROOT, 'scripts', 'kraken-tabular-report.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'test', 'native-playbook-assignment.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'runtime', 'native-tabular-report.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'runtime', 'native-upload-plot.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'runtime', 'native-numeric-code.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'runtime', 'native-worker-slots.test.mjs'),
            path.join(ROOT, 'scripts', 'kraken-native-heading-outline.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'run-artifacts.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'record-files-postgres.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'worker-overlap-postgres.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'session-context.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'runtime', 'native-memory.test.mjs'),
            path.join(ROOT, 'scripts', 'kraken-native-canvas.test.mjs'),
            path.join(ROOT, 'scripts', 'kraken-native-local-memory.test.mjs'),
            path.join(ROOT, 'scripts', 'kraken-local-research-prediction.test.mjs'),
            path.join(ROOT, 'packages', 'harness', 'test', 'pinned', 'native-analyst.test.mjs')
        ]
    },
    {
        // A start that cannot open the database after a settings change stops, and safe boot puts back what worked.
        name: 'safeboot',
        fast: false,
        command: process.execPath,
        args: [path.join(ROOT, 'scripts', 'safeboot-check.mjs')]
    }
]

export function jestMaxWorkers() {
    const raw = process.env.CUTTLELY_VERIFY_JEST_WORKERS
    if (raw === undefined || raw.trim() === '') return '50%'
    const value = raw.trim()
    if (!/^[1-9]\d*%?$/.test(value)) {
        throw new Error(
            `CUTTLELY_VERIFY_JEST_WORKERS must be a positive integer or a percentage such as 50% (got ${JSON.stringify(value)})`
        )
    }
    return value
}

export function unitJestArgs() {
    return ['--dir', 'packages/server', 'exec', 'jest', '--watchAll=false', '--forceExit', `--maxWorkers=${jestMaxWorkers()}`]
}

export function uiJestArgs() {
    return ['--dir', 'packages/ui', 'exec', 'jest', '--ci', '--watchAll=false', `--maxWorkers=${jestMaxWorkers()}`]
}

// Coverage forced off. The test file skips its time assertion when Jest instruments sources.
export function nodeLoadBudgetJestArgs() {
    return [
        '--dir',
        'packages/components',
        'exec',
        'node',
        '--max-old-space-size=4096',
        'node_modules/jest/bin/jest.js',
        '--watchAll=false',
        '--forceExit',
        '--coverage=false',
        'nodes/load-coverage.test.ts',
        `--maxWorkers=${jestMaxWorkers()}`
    ]
}

function nodeProblem() {
    const major = Number(String(process.versions.node).split('.')[0])
    if (!Number.isFinite(major) || major < 24) {
        return `pnpm verify needs Node 24 or newer (node:sqlite). This process is Node ${process.version}. Install the version in .nvmrc and run again.`
    }
    try {
        require('node:sqlite')
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        return `Node ${process.version} cannot load node:sqlite (${message}). Use Node 24.`
    }
    return ''
}

export function checkDistPreflight(steps, skip, fast, rootPath = ROOT) {
    const buildStep = steps.find((step) => step.name === 'build')
    if (!buildStep) return { ok: true }

    const buildSkipped = skip.has('build') || (fast && buildStep.fast === false)

    if (!buildSkipped) return { ok: true }

    const filterArgs = buildStep.args.filter((arg) => arg.startsWith('--filter='))
    const packageNames = filterArgs.map((arg) => arg.replace(/^--filter=/, '').replace(/^\.\//, ''))

    const packagesDir = path.join(rootPath, 'packages')
    const packageDirs = fs.readdirSync(packagesDir).filter((name) => {
        const stat = fs.statSync(path.join(packagesDir, name))
        return stat.isDirectory()
    })

    const nameToDir = new Map()
    for (const dir of packageDirs) {
        const pkgJsonPath = path.join(packagesDir, dir, 'package.json')
        if (!fs.existsSync(pkgJsonPath)) continue
        try {
            const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'))
            if (pkgJson.name) {
                nameToDir.set(pkgJson.name, dir)
            }
        } catch {
            continue
        }
    }

    const missing = []
    for (const pkgName of packageNames) {
        const dir = nameToDir.get(pkgName)
        if (!dir) continue

        let found = false
        for (const outDir of ['dist', 'build']) {
            const outPath = path.join(packagesDir, dir, outDir)
            if (!fs.existsSync(outPath)) continue

            const stat = fs.statSync(outPath)
            if (!stat.isDirectory()) continue

            const contents = fs.readdirSync(outPath)
            if (contents.length > 0) {
                found = true
                break
            }
        }

        if (!found) {
            missing.push(pkgName)
        }
    }

    if (missing.length > 0) {
        const message = `Build output is missing for ${missing.join(', ')}. Run pnpm build first.`
        return { ok: false, missing, message }
    }

    return { ok: true }
}

export function parseArgs(argv) {
    let resume = false
    let fast = false
    let quick = false
    let lane
    const skip = new Set()
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i]
        if (arg === '--fast') fast = true
        else if (arg === '--resume') resume = true
        else if (arg === '--quick') quick = true
        else if (arg === '--shard') {
            if (lane || !argv[i + 1]) throw new Error('--shard needs one lane')
            lane = argv[++i]
        } else if (arg === '--help' || arg === '-h') {
            console.log('pnpm verify [--fast] [--skip <step>] | --resume | --quick | --shard <lane>')
            console.log(`steps: ${STEPS.map((step) => step.name).join(', ')}`)
            console.log(
                '--fast runs lint, boundaries, typecheck, verify-test, eval-routes, harness-queue-trace, website-docs, chat-widget, versioning, version-consistency, harness-langsmith, native-source, unit, ui-unit, media-size, handoff-test, render-blueprint, and identity-migration'
            )
            console.log('--quick runs the pre-push checks without a build. --shard is for isolated CI jobs.')
            console.log('--resume reuses full verification passes on the same clean HEAD, Node version and verification settings.')
            console.log('CUTTLELY_VERIFY_PAUSE_SECONDS sets the minimum clock jump for one retry (default 60).')
            console.log('--fast skips the build step, so it needs a prior pnpm build.')
            console.log('unit Jest workers default to 50%. Set CUTTLELY_VERIFY_JEST_WORKERS to a positive integer or a percentage.')
            console.log(
                'unit runs server Jest, then packages/components/nodes/load-coverage.test.ts with --coverage=false so its load budget is enforced (module evaluation, separate from the cold-compile ceiling).'
            )
            process.exit(0)
        } else if (arg === '--skip') {
            const name = argv[i + 1]
            if (!name || name.startsWith('--')) throw new Error('--skip needs a step name')
            skip.add(name)
            i += 1
        } else if (arg.startsWith('--skip=')) skip.add(arg.slice('--skip='.length))
        else throw new Error(`Unknown argument ${arg}`)
    }
    const known = new Set(STEPS.map((step) => step.name))
    for (const name of skip) {
        if (!known.has(name)) throw new Error(`Unknown step "${name}". Steps: ${[...known].join(', ')}`)
    }
    if ((quick || lane) && (fast || skip.size || (quick && lane))) throw new Error('Cannot combine verification profiles')
    if (resume && (fast || quick || lane || skip.size)) throw new Error('--resume is only available for full verification')
    const seconds = Number(process.env.CUTTLELY_VERIFY_PAUSE_SECONDS ?? DEFAULT_PAUSE_SECONDS)
    if (!Number.isSafeInteger(seconds * 1000) || !Number.isInteger(seconds) || seconds <= 0)
        throw new Error('CUTTLELY_VERIFY_PAUSE_SECONDS must be a positive whole number of seconds')
    const steps = quick ? quickPlan(STEPS) : lane ? shardPlan(STEPS, lane) : STEPS
    return { fast, skip, quick, lane, steps, resume, pauseMs: seconds * 1000 }
}

function git(root, args) {
    return spawnSync('git', args, { cwd: root, env: withoutGitEnv(), encoding: 'utf8' })
}

function gitHead(root) {
    const result = git(root, ['rev-parse', 'HEAD'])
    return result.status === 0 ? result.stdout.trim() : ''
}

function formatDuration(ms) {
    if (ms < 1000) return `${ms}ms`
    return `${(ms / 1000).toFixed(1)}s`
}

// Steps that ran, slowest first, with each step's share of the total. Skipped and not-run steps have no time.
export function timingTable(steps) {
    const timed = steps.filter((step) => !step.resumed && typeof step.durationMs === 'number')
    if (!timed.length) return []
    const total = timed.reduce((sum, step) => sum + step.durationMs, 0)
    const rows = [...timed]
        .sort((a, b) => b.durationMs - a.durationMs)
        .map((step) => [
            step.name,
            step.status,
            formatDuration(step.durationMs),
            total ? `${((step.durationMs / total) * 100).toFixed(1)}%` : '0.0%'
        ])
    rows.push(['total', '', formatDuration(total), '100.0%'])
    const header = ['step', 'result', 'time', 'share']
    const widths = header.map((title, column) => Math.max(title.length, ...rows.map((row) => row[column].length)))
    const line = (cells) =>
        cells
            .map((cell, column) => (column >= 2 ? cell.padStart(widths[column]) : cell.padEnd(widths[column])))
            .join('  ')
            .trimEnd()
    return [line(header), line(widths.map((width) => '-'.repeat(width))), ...rows.map(line)]
}

function printTimings(steps) {
    const lines = timingTable(steps)
    if (!lines.length) return
    console.log('\nstep timings (slowest first)')
    for (const text of lines) console.log(text)
}

export function writeReport(report, dir = REPORT_DIR) {
    const prefix = report.mode === 'quick' ? 'quick' : 'verify'
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, prefix + '-report.json')
    const temp = file + '.' + process.pid + '.tmp'
    fs.writeFileSync(temp, `${JSON.stringify(report, null, 2)}\n`)
    fs.renameSync(temp, file)
    const lines = [
        '## Cuttlely verification',
        '',
        '| | |',
        '| --- | --- |',
        `| HEAD | \`${report.head || 'unknown'}\` |`,
        `| Node | \`${report.node}\` |`,
        `| Result | ${report.ok ? 'pass' : report.error ? 'fail' : 'incomplete'} |`,
        `| Mode | ${report.mode} |`,
        '',
        '| Step | Result | Duration |',
        '| --- | --- | --- |'
    ]
    for (const step of report.steps) {
        const resumed = step.resumed ? ' (resumed)' : ''
        const interruptions = step.interruptions ?? (step.interrupted ? [step.interrupted] : [])
        const note = interruptions
            .map(({ lane, status, gapMs }) => `, ${lane ? lane + ' ' : ''}first attempt ${status} (gap ${formatDuration(gapMs)})`)
            .join('')
        lines.push(
            `| ${step.name} | ${step.status}${resumed}${note} | ${step.durationMs === null ? '' : formatDuration(step.durationMs)} |`
        )
    }
    if (report.shards) {
        lines.push(
            '',
            'Parallel stage durations sum runner time. See job timings for elapsed time.',
            '',
            '| Shard | Stage time |',
            '| --- | --- |'
        )
        for (const shard of report.shards)
            lines.push(`| ${shard.lane} | ${formatDuration(shard.steps.reduce((total, step) => total + step.durationMs, 0))} |`)
    }
    if (report.error) {
        lines.push('', '```', report.error, '```')
    }
    lines.push('')
    fs.writeFileSync(path.join(dir, prefix + '-summary.md'), lines.join('\n'))
}

function runCommand(command, args, env) {
    return spawnSync(command, args, {
        cwd: ROOT,
        stdio: 'inherit',
        env: { ...process.env, ...env }
    })
}

function runAttempt(step, run) {
    if (step.name !== 'unit' && step.name !== 'ui-unit') return run(step.command, step.args, step.env)
    let args
    try {
        args = step.name === 'unit' ? unitJestArgs() : uiJestArgs()
    } catch (error) {
        return { status: 1, error }
    }
    console.log(`jest maxWorkers=${jestMaxWorkers()}`)
    const result = run('pnpm', args, step.env)
    if (step.name !== 'unit' || result.status !== 0) return result
    console.log('node load budget (coverage off)')
    return run('pnpm', nodeLoadBudgetJestArgs(), step.env)
}

function readClock() {
    return { wall: Date.now(), mono: performance.now() }
}

// Synchronous commands block timers. Sample both clocks around each complete attempt.
export function runStep(step, { run = runCommand, clock = readClock, pauseMs = DEFAULT_PAUSE_SECONDS * 1000 } = {}) {
    let interrupted
    for (;;) {
        console.log(`\n==> ${step.name}`)
        const start = clock()
        const result = runAttempt(step, run)
        const end = clock()
        const durationMs = Math.round(end.mono - start.mono)
        const gapMs = end.wall - start.wall - durationMs
        if (result.error) console.error(result.error.message)
        if (result.signal) console.error(`${step.name} exited on ${result.signal}`)
        const status = result.status === 0 ? 'pass' : 'fail'
        if (status === 'fail' && !interrupted && gapMs >= pauseMs) {
            interrupted = { status: 'interrupted by box pause', gapMs, durationMs }
            console.log(`<== ${step.name} ${interrupted.status} (gap ${formatDuration(gapMs)}), retrying once`)
            continue
        }
        console.log(`<== ${step.name} ${status} ${formatDuration(durationMs)} (clock gap ${gapMs}ms)`)
        return { name: step.name, status, durationMs: durationMs + (interrupted?.durationMs ?? 0), gapMs, interrupted }
    }
}

function matchesCheckout(root, head, requireClean = true) {
    if (!/^[a-f0-9]{40}$/.test(head)) return false
    if (requireClean) {
        const status = git(root, ['status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none'])
        if (status.status !== 0 || status.stdout !== '') return false
    }
    return gitHead(root) === head
}

// Test switches and service targets can change which checks run. Keep only the
// combined digest in the local report, never individual settings or connection details.
function verificationProfile() {
    const inputs = new Set([
        'CI',
        'NODE_ENV',
        'E2E_BASE_URL',
        'PGHOST',
        'PGPORT',
        'PGUSER',
        'PGPASSWORD',
        'PG_BINDIR',
        'MYSQL_PWD',
        'DATABASE_URL',
        'KRAKEN_TEST_DATABASE_URL',
        'CUTTLELY_LEGACY_RUNTIME_DIR',
        'CUTTLELY_PINNED_NODE_TESTS',
        'CUTTLELY_NATIVE_EXECUTOR',
        'CUTTLELY_NATIVE_FILE_DECODER',
        'CUTTLELY_NATIVE_REPORT_ASSETS',
        'CUTTLELY_NATIVE_WORKER_IMAGE',
        'CUTTLELY_SAFEBOOT_FIXTURE_HOST'
    ])
    const profile = Object.keys(process.env)
        .filter((key) => inputs.has(key) || /^CUTTLELY_(VERIFY|REQUIRE|TEST|PICKER)_/.test(key))
        .sort()
        .map((key) => [key, process.env[key]])
    return createHash('sha256').update(JSON.stringify(profile)).digest('hex')
}

// Include dependency outputs too. Turbo builds those even without an explicit filter.
function buildDigest(root, steps) {
    const hash = createHash('sha256')
    const packages = path.join(root, 'packages')
    function visit(file) {
        const stat = fs.lstatSync(file)
        hash.update(JSON.stringify([path.relative(packages, file), stat.mode, stat.isFile() ? stat.size : 0]))
        if (stat.isFile()) hash.update(fs.readFileSync(file))
        else if (stat.isDirectory()) {
            for (const entry of fs.readdirSync(file).sort()) visit(path.join(file, entry))
        } else throw new Error('Unsupported build output')
    }
    try {
        if (!checkDistPreflight(steps, new Set(['build']), false, root).ok) return null
        for (const pkg of fs.readdirSync(packages).sort()) {
            for (const folder of ['dist', 'build']) {
                const output = path.join(packages, pkg, folder)
                if (fs.existsSync(output)) visit(output)
            }
        }
        return hash.digest('hex')
    } catch {
        // A missing, unreadable or changing output cannot be reused.
        return null
    }
}

function resumeSteps(dir, report) {
    if (!report.clean) throw new Error('--resume needs a clean worktree and a known HEAD')
    let saved
    try {
        saved = JSON.parse(fs.readFileSync(path.join(dir, 'verify-report.json'), 'utf8'))
    } catch {
        throw new Error('Cannot resume without a readable verification report. Run pnpm verify to start fresh.')
    }
    if (saved?.head !== report.head) throw new Error('Cannot resume verification for a different HEAD')
    if (saved.clean !== true) throw new Error('Cannot resume without a clean verification record')
    const invalid = new Error('Cannot resume an invalid or incompatible verification report. Run pnpm verify to start fresh.')
    if (saved.profile !== report.profile)
        throw new Error('Cannot resume with different verification settings. Run pnpm verify to start fresh.')
    if (saved.mode !== 'full' || saved.node !== report.node || !Array.isArray(saved.steps) || saved.steps.length !== report.steps.length)
        throw invalid
    // A full run fails fast. Only a contiguous prefix can have completed successfully.
    const passed = []
    let error = ''
    for (const [i, step] of saved.steps.entries()) {
        if (step?.name !== report.steps[i].name) throw invalid
        if (step.status === 'not-run' && step.durationMs === null) continue
        if (i !== passed.length || !Number.isSafeInteger(step.durationMs) || step.durationMs < 0) throw invalid
        if (!Number.isSafeInteger(step.gapMs)) throw invalid
        if (step.interrupted !== undefined) {
            const first = step.interrupted
            if (
                first?.status !== 'interrupted by box pause' ||
                !Number.isSafeInteger(first.gapMs) ||
                first.gapMs <= 0 ||
                !Number.isSafeInteger(first.durationMs) ||
                first.durationMs < 0 ||
                first.durationMs > step.durationMs
            )
                throw invalid
        }
        if (step.status === 'fail') {
            error = `${step.name} failed`
            continue
        }
        if (step.status !== 'pass') throw invalid
        passed.push({ ...step, resumed: true })
    }
    if (saved.ok !== (passed.length === saved.steps.length) || saved.error !== error) throw invalid
    return passed
}

export function runPlan(parsed, { root = ROOT, run, clock } = {}) {
    const { steps } = parsed
    const dir = path.join(root, '.verify')
    const problem = nodeProblem()
    const report = {
        head: gitHead(root),
        node: process.version,
        ...(parsed.lane && { lane: parsed.lane, runId: process.env.GITHUB_RUN_ID }),
        mode: parsed.lane ? 'shard' : parsed.quick ? 'quick' : parsed.skip.size ? 'partial' : parsed.fast ? 'fast' : 'full',
        ok: false,
        error: problem,
        steps: steps.map(({ name }) => ({ name, status: 'not-run', durationMs: null }))
    }
    const full = report.mode === 'full'
    if (full) {
        report.clean = matchesCheckout(root, report.head)
        report.profile = verificationProfile()
    }
    const prior = parsed.resume ? resumeSteps(dir, report) : []
    const needsCompiled = parsed.lane && parsed.lane !== 'compile'
    const build = prior.findIndex((step) => step.name === 'build')
    if (build >= 0 && (!prior[build].digest || prior[build].digest !== buildDigest(root, steps))) {
        console.log('Build output is missing or changed. Resuming at build.')
        prior.length = build
    }
    const distCheck = checkDistPreflight(STEPS, parsed.skip, parsed.fast || needsCompiled, root)
    if (problem || !distCheck.ok) {
        report.error = problem || distCheck.message
        writeReport(report, dir)
        return report
    }

    // Checking saved build output can take time, even when no steps remain.
    if (prior.length && !matchesCheckout(root, report.head)) throw new Error('HEAD or worktree changed while checking saved verification')

    report.steps.splice(0, prior.length, ...prior)
    for (const step of prior) console.log(`==> ${step.name} pass (resumed)`)
    // Replace any older result before starting work, even when the first step is interrupted.
    if (full && prior.length < steps.length) writeReport(report, dir)
    for (let i = prior.length; i < steps.length; i++) {
        const step = steps[i]
        if (parsed.skip.has(step.name) || (parsed.fast && !step.fast)) {
            console.log(`\n==> ${step.name} skip (${parsed.skip.has(step.name) ? '--skip' : '--fast'})`)
            report.steps[i].status = 'skip'
            continue
        }
        const outcome = runStep(step, { run, clock, pauseMs: parsed.pauseMs })
        if (full && step.name === 'build' && outcome.status === 'pass') outcome.digest = buildDigest(root, steps)
        if (step.files) outcome.files = step.files
        report.steps[i] = outcome
        if (full && report.head && !matchesCheckout(root, report.head, report.clean)) {
            report.clean = false
            report.error = 'HEAD or worktree changed during verification'
        }
        if (outcome.status === 'fail') report.error = `${step.name} failed`
        if (report.error) break
        if (full && i + 1 < steps.length) writeReport(report, dir)
    }
    report.ok = !report.error
    writeReport(report, dir)
    return report
}

function main() {
    try {
        const report = runPlan(parseArgs(process.argv.slice(2)))
        printTimings(report.steps)
        if (!report.ok) throw new Error(report.error)
        console.log(`\npnpm verify passed (${report.mode})`)
        const prefix = report.mode === 'quick' ? 'quick' : 'verify'
        console.log(`report ${path.join(REPORT_DIR, prefix + '-report.json')}`)
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error))
        process.exitCode = 1
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    if (process.argv[2] === '--owned-temp-child') {
        process.argv.splice(2, 1)
        main()
    } else {
        process.exitCode = await runWithTestTemp(process.execPath, [process.argv[1], '--owned-temp-child', ...process.argv.slice(2)])
    }
}
