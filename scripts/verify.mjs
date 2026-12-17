// The full local gate and CI use the same commands. The pre-push hook uses --quick.
// Full order fails fast. --fast includes the release version-consistency check and the fast test/check steps.
// The unit step caps Jest workers (default 50%). Override with CUTTLELY_VERIFY_JEST_WORKERS (a positive integer or a percentage).
// It runs server Jest, then the node load test with coverage forced off so that test's load budget is a real check.
// CI runs the same file only under pnpm test:coverage, which does not enforce the budget.
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { quickPlan, shardPlan } from './verify-plan.mjs'
import { runWithTestTemp } from './test-temp-run.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const REPORT_DIR = path.join(ROOT, '.verify')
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
        env: { CUTTLELY_TEST_LEGACY_RUNTIME: '1' },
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
        // sometimes killed by a signal with no test failing. A signal exit is retried once; a test failure is not.
        name: 'eval-routes',
        fast: true,
        retryOnSignal: true,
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
        // Server settings page logic (packages/ui/src/views/serversettings/model.js).
        name: 'server-settings-ui',
        fast: true,
        command: 'pnpm',
        args: [
            '--dir',
            'packages/ui',
            'exec',
            'jest',
            '--watchAll=false',
            'src/views/versionsettings',
            'src/views/serversettings',
            'src/views/serversetup',
            'src/views/apikey',
            'src/views/users',
            'src/layout/MainLayout/Sidebar/MenuList/activeRoute.test.js',
            'src/views/evaluations/evaluationFlows.test.js',
            'src/views/canvas/cardActions.test.js',
            'src/utils/cardAccent.test.js',
            'src/views/marketplaces/templatePreview.test.js',
            'src/views/roles/rolePermissions.test.js',
            'src/views/docstore/chunkPermissions.test.js',
            'src/views/canvas/canvasSavePermission.test.js',
            'src/views/marketplaces/templateUsePermission.test.js',
            'src/utils/migrationScan.test.js',
            'src/utils/normalizeCanvasFlow.test.js',
            'src/ui-component/flow/migrationWizard.test.js',
            'src/utils/publishCheck.test.js',
            'src/utils/promote.test.js',
            'src/utils/itWorked.test.js',
            'src/views/promote/PromoteViews.test.js',
            'src/views/usage/query.test.js',
            'src/views/usage/route.test.js',
            'src/views/usage/UsagePage.test.js'
        ],
        env: { CI: 'true' }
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
            path.join(ROOT, 'scripts', 'storage-copy-application.test.cjs'),
            path.join(ROOT, 'scripts', 'storage-replacement.test.mjs'),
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

function parseArgs(argv) {
    let fast = false
    let quick = false
    let lane
    const skip = new Set()
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i]
        if (arg === '--fast') fast = true
        else if (arg === '--quick') quick = true
        else if (arg === '--shard') {
            if (lane || !argv[i + 1]) throw new Error('--shard needs one lane')
            lane = argv[++i]
        } else if (arg === '--help' || arg === '-h') {
            console.log('pnpm verify [--fast] [--skip <step>] | --quick | --shard <lane>')
            console.log(`steps: ${STEPS.map((step) => step.name).join(', ')}`)
            console.log(
                '--fast runs lint, boundaries, typecheck, verify-test, eval-routes, harness-queue-trace, website-docs, chat-widget, versioning, version-consistency, harness-langsmith, native-source, unit, server-settings-ui, media-size, handoff-test, render-blueprint, and identity-migration'
            )
            console.log('--quick runs the pre-push checks without a build. --shard is for isolated CI jobs.')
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
    const steps = quick ? quickPlan(STEPS) : lane ? shardPlan(STEPS, lane) : STEPS
    return { fast, skip, quick, lane, steps }
}

function gitHead() {
    const result = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' })
    return result.status === 0 ? result.stdout.trim() : ''
}

function formatDuration(ms) {
    if (ms < 1000) return `${ms}ms`
    return `${(ms / 1000).toFixed(1)}s`
}

// Steps that ran, slowest first, with each step's share of the total. Skipped and not-run steps have no time.
export function timingTable(steps) {
    const timed = steps.filter((step) => typeof step.durationMs === 'number')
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

export function writeReport(report) {
    const prefix = report.mode === 'quick' ? 'quick' : 'verify'
    fs.mkdirSync(REPORT_DIR, { recursive: true })
    fs.writeFileSync(path.join(REPORT_DIR, prefix + '-report.json'), `${JSON.stringify(report, null, 2)}\n`)
    const lines = [
        '## Cuttlely verification',
        '',
        '| | |',
        '| --- | --- |',
        `| HEAD | \`${report.head || 'unknown'}\` |`,
        `| Node | \`${report.node}\` |`,
        `| Result | ${report.ok ? 'pass' : 'fail'} |`,
        `| Mode | ${report.mode} |`,
        '',
        '| Step | Result | Duration |',
        '| --- | --- | --- |'
    ]
    for (const step of report.steps) {
        lines.push(`| ${step.name} | ${step.status} | ${step.durationMs === null ? '' : formatDuration(step.durationMs)} |`)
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
    fs.writeFileSync(path.join(REPORT_DIR, prefix + '-summary.md'), lines.join('\n'))
}

function runCommand(command, args, env) {
    return spawnSync(command, args, {
        cwd: ROOT,
        stdio: 'inherit',
        env: { ...process.env, ...env }
    })
}

// A step with retryOnSignal runs once more when its process was killed by a signal. A non-zero exit is not retried.
export function runStepCommand(step, run = runCommand) {
    const result = run(step.command, step.args, step.env)
    if (!step.retryOnSignal || !result.signal) return result
    console.log(`${step.name} was killed by ${result.signal}; running it once more`)
    return run(step.command, step.args, step.env)
}

function runStep(step) {
    const started = Date.now()
    console.log(`\n==> ${step.name}`)
    if (step.name === 'unit') {
        let serverArgs
        let loadArgs
        try {
            serverArgs = unitJestArgs()
            loadArgs = nodeLoadBudgetJestArgs()
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            console.error(message)
            return { name: step.name, status: 'fail', durationMs: Date.now() - started }
        }
        console.log(`jest maxWorkers=${jestMaxWorkers()}`)
        const server = runCommand('pnpm', serverArgs, step.env)
        if (server.error) console.error(server.error.message)
        if (server.status !== 0) {
            const durationMs = Date.now() - started
            console.log(`<== ${step.name} fail ${formatDuration(durationMs)}`)
            return { name: step.name, status: 'fail', durationMs }
        }
        console.log('node load budget (coverage off)')
        const load = runCommand('pnpm', loadArgs, step.env)
        const durationMs = Date.now() - started
        const status = load.status === 0 ? 'pass' : 'fail'
        if (load.error) console.error(load.error.message)
        console.log(`<== ${step.name} ${status} ${formatDuration(durationMs)}`)
        return { name: step.name, status, durationMs }
    }
    const result = runStepCommand(step)
    const durationMs = Date.now() - started
    const status = result.status === 0 ? 'pass' : 'fail'
    if (result.error) console.error(result.error.message)
    console.log(`<== ${step.name} ${status} ${formatDuration(durationMs)}`)
    return { name: step.name, status, durationMs }
}

function main() {
    const problem = nodeProblem()
    let parsed
    try {
        parsed = parseArgs(process.argv.slice(2))
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error))
        process.exit(1)
    }
    const head = gitHead()
    const report = {
        head,
        node: process.version,
        ...(parsed.lane && { lane: parsed.lane, runId: process.env.GITHUB_RUN_ID }),
        mode: parsed.lane ? 'shard' : parsed.quick ? 'quick' : parsed.skip.size ? 'partial' : parsed.fast ? 'fast' : 'full',
        ok: !problem,
        error: problem,
        steps: []
    }
    if (problem) {
        console.error(problem)
        writeReport(report)
        process.exit(1)
    }

    const { steps } = parsed
    const needsCompiled = parsed.lane && parsed.lane !== 'compile'
    const distCheck = checkDistPreflight(STEPS, parsed.skip, parsed.fast || needsCompiled)
    if (!distCheck.ok) {
        console.error(distCheck.message)
        report.ok = false
        report.error = distCheck.message
        writeReport(report)
        process.exit(1)
    }

    for (const step of steps) {
        if (parsed.skip.has(step.name)) {
            console.log(`\n==> ${step.name} skip (--skip)`)
            report.steps.push({ name: step.name, status: 'skip', durationMs: null })
            continue
        }
        if (parsed.fast && !step.fast) {
            console.log(`\n==> ${step.name} skip (--fast)`)
            report.steps.push({ name: step.name, status: 'skip', durationMs: null })
            continue
        }
        const outcome = runStep(step)
        if (step.files) outcome.files = step.files
        report.steps.push(outcome)
        if (outcome.status === 'fail') {
            report.ok = false
            report.error = `${step.name} failed`
            for (const later of steps.slice(steps.indexOf(step) + 1)) {
                report.steps.push({ name: later.name, status: 'not-run', durationMs: null })
            }
            writeReport(report)
            printTimings(report.steps)
            console.error(`\npnpm verify failed at ${step.name}`)
            process.exit(1)
        }
    }
    writeReport(report)
    printTimings(report.steps)
    console.log(`\npnpm verify passed (${report.mode})`)
    const prefix = parsed.quick ? 'quick' : 'verify'
    console.log(`report ${path.join(REPORT_DIR, prefix + '-report.json')}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    if (process.argv[2] === '--owned-temp-child') {
        process.argv.splice(2, 1)
        main()
    } else {
        process.exitCode = await runWithTestTemp(process.execPath, [process.argv[1], '--owned-temp-child', ...process.argv.slice(2)])
    }
}
