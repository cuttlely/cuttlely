import canvas from '../../../docs/images/canvas/canvas-side-panel.png'
import etl from '../../../docs/images/etl/etl-run-done.png'
import team from '../../../docs/images/harnesses/build-with-ai-built.png'
import trace from '../../../docs/images/harnesses/harness-run-trace.png'
import compare from '../../../docs/images/versioning/publish-check-results.png'
import gate from '../../../docs/images/evaluations/publish-gate-settings.png'
import analysis from '../../../docs/images/analyst/canvas-chat-sales.png'
import dashboard from '../../../docs/images/dashflows/supreme-showcase.png'
import storage from '../../../docs/images/server-settings/storage-upgrade.png'
import settings from '../../../docs/images/server-settings/server-settings-all.png'

export const productScreenshots = {
    canvas: {
        image: canvas,
        title: 'Configure a workflow on the canvas',
        alt: 'A workflow canvas with a selected card and its configuration side panel.',
        caption: 'Existing canvas interface. Open a card to inspect and edit its settings.',
        href: '/docs/how-to/canvas/'
    },
    etl: {
        image: etl,
        title: 'Inspect a knowledge pipeline run',
        alt: 'The Outdoor Catalog knowledge pipeline after a successful run.',
        caption: 'Existing ETL interface. Inspect indexed content and run results before using it for retrieval.',
        href: '/docs/how-to/etl/'
    },
    team: {
        image: team,
        title: 'Inspect the generated team',
        alt: 'An agent team canvas generated with Build with AI.',
        caption: 'Existing team-building interface. Generated roles and connections remain inspectable.',
        href: '/docs/how-to/harnesses/'
    },
    trace: {
        image: trace,
        title: 'Follow the specialist work',
        alt: 'A harness run trace showing specialist steps and usage.',
        caption: 'Existing run trace. Use the actual tools, sources and timings to investigate a response.',
        href: '/docs/how-to/harnesses/#read-the-run-card'
    },
    compare: {
        image: compare,
        title: 'See what an edit changes',
        alt: 'The Publish check showing Live and draft answers side by side.',
        caption: 'Existing Compare interface. Review Same, Changed and Error outcomes before publication.',
        href: '/docs/how-to/ab-testing/'
    },
    gate: {
        image: gate,
        title: 'Configure a passing test set',
        alt: 'Passing test set settings with evaluators and a pass threshold.',
        caption: 'Existing evaluation controls. The gate applies to the supported Publish path described in the guide.',
        href: '/docs/how-to/evaluations/'
    },
    analysis: {
        image: analysis,
        title: 'Ask a question over business data',
        alt: 'An analyst chat displaying a database-backed sales answer.',
        caption: 'Existing analyst interface from the guide. Inspect the source query and its returned scope.',
        href: '/docs/how-to/analyst/'
    },
    dashboard: {
        image: dashboard,
        title: 'Explore a dashboard with evidence',
        alt: 'A demonstration dashboard with metrics, composition, trajectory, risk and account evidence.',
        caption: 'Experimental, default-off Dashflows BETA. This showcase uses synthetic values and names, not customer results.',
        href: '/docs/how-to/dashflows/'
    },
    storage: {
        image: storage,
        title: 'Review a storage upgrade',
        alt: 'The operator storage upgrade panel showing migration checks and actions.',
        caption: 'Existing self-operated storage controls. Review blockers, backups and recovery before migration.',
        href: '/docs/how-to/postgres-side-stores/'
    },
    settings: {
        image: settings,
        title: 'Operate the service',
        alt: 'Cuttlely Server settings grouped into service configuration sections.',
        caption: 'Existing Server settings interface. Sensitive service changes require the designated instance operator.',
        href: '/docs/how-to/server-settings/'
    }
}
