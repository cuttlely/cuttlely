import evidence from '../assets/workspace/evidence.webp'
import scores from '../assets/workspace/scores.png'
import canvas from '../assets/workspace/workflow.png'
import etl from '../../../docs/images/etl/etl-run-done.png'
import team from '../assets/workspace/team.png'
import trace from '../../../docs/images/harnesses/harness-run-trace.png'
import compare from '../../../docs/images/versioning/publish-check-results.png'
import gate from '../../../docs/images/evaluations/publish-gate-settings.png'
import analysis from '../../../docs/images/analyst/canvas-chat-sales.png'
import dashboard from '../assets/workspace/dashflows.png'
import storage from '../../../docs/images/server-settings/storage-upgrade.png'
import settings from '../../../docs/images/server-settings/server-settings-all.png'

export const productScreenshots = {
    canvas: {
        image: canvas,
        title: 'Review an email before it goes out',
        alt: 'Email approval workflow with branches for sending the reply or returning it to the agent for revision.',
        caption: 'Pause for human approval before sending an email. A reviewer can return the draft to the agent.',
        href: '/docs/how-to/canvas/#workflows'
    },
    evidence: {
        image: evidence,
        title: 'Inspect the renewal calculation',
        alt: 'Grasp shows the sum of renewal ACV, its data date and six underlying deals with risk and owner.',
        caption: 'Inspect a saved result and the deals that contribute to it.',
        href: '/docs/how-to/dashflows-tutorials/#lead-a-renewal-review'
    },
    scores: {
        image: scores,
        title: 'Check answers against a test set',
        alt: 'Bakery evaluation with pass rate, tokens, latency and an answer that missed the expected opening time.',
        caption: 'Find the failed question and compare the expected answer with what the agent said.',
        href: '/docs/how-to/evaluations/'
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
        title: 'Connect specialists to different tools',
        alt: 'Market research team on the canvas. A researcher uses a news API and a sales analyst uses PostgreSQL. Both connect to Harness Prime.',
        caption: 'Give the researcher a news API and the sales analyst a database. Harness Prime routes the question.',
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
        alt: 'Reading view shows six renewals worth $3.2m and the $1.6m at risk by region, alongside owners and next steps.',
        caption: 'Check the two at-risk deals against the regional chart in Reading view.',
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
