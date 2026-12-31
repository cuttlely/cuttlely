// Product capabilities and learning paths, grounded in the linked implementation guides.
// Brand identities, actions, artwork and availability remain in brands.mjs.
const guide = (title, slug, description) => ({ title, href: `/docs/how-to/${slug}/`, description })
const feature = (title, text, href, status = 'Available today') => ({ title, text, href, status })

export const demoLibrary = {
    'first-sign-in': {
        title: 'Sign in for the first time',
        file: '/media/onboarding/first-sign-in.mp4',
        poster: '/media/onboarding/first-sign-in.webp',
        captions: '/media/onboarding/first-sign-in.vtt',
        duration: '0:52',
        summary: 'Find the one-time setup code, create the owner account and sign back in.',
        guide: '/docs/how-to/first-sign-in/#first-sign-in-video'
    },
    'first-agent-team': {
        title: 'Build your first Agent Team',
        file: '/media/onboarding/first-agent-team.mp4',
        poster: '/media/onboarding/first-agent-team.webp',
        captions: '/media/onboarding/first-agent-team.vtt',
        duration: '1:28',
        summary: 'Open the Chief of Staff template and check the researcher’s run on a sample note.',
        guide: '/docs/how-to/first-agent-team/#agent-team-video'
    },
    'new-ui-tour': {
        title: 'Find your way around the New UI',
        file: '/media/onboarding/new-ui-tour.mp4',
        poster: '/media/onboarding/new-ui-tour.webp',
        captions: '/media/onboarding/new-ui-tour.vtt',
        duration: '1:00',
        summary: 'Switch layouts, visit the five areas and return to your workspace home.',
        guide: '/docs/how-to/new-ui-tour/#new-ui-tour-video'
    },
    'first-dashflow': {
        title: 'Build your first Dashflow',
        file: '/media/walkthroughs/first-dashflow.mp4',
        poster: '/media/walkthroughs/first-dashflow.webp',
        captions: '/media/walkthroughs/first-dashflow.vtt',
        duration: '0:52',
        summary: 'Turn the built-in sales data into a personal dashboard and check the evidence for Europe.',
        guide: '/docs/how-to/dashflows-tutorials/#dashflow-video'
    },
    'analyst-nodes': {
        title: 'Connect and scope an Analyst node',
        file: '/media/walkthroughs/analyst-nodes.mp4',
        poster: '/media/walkthroughs/analyst-nodes.webp',
        captions: '/media/walkthroughs/analyst-nodes.vtt',
        duration: '0:51',
        summary: 'Select a read-only reporting connection, choose one view and inspect the query in the run.',
        guide: '/docs/how-to/analyst/#analyst-node-video'
    },
    'compare-and-publish': {
        title: 'Turn an answer into a test and publish',
        file: '/media/walkthroughs/compare-and-publish.mp4',
        poster: '/media/walkthroughs/compare-and-publish.webp',
        captions: '/media/walkthroughs/compare-and-publish.vtt',
        duration: '1:16',
        summary: 'Save an expected answer, compare Live with the draft and require a passing test set before publishing.',
        guide: '/docs/how-to/tests-from-answers/#testing-walkthrough'
    },
    'query-lab-beta-catalog': {
        title: 'Query Lab · Inspect a PostgreSQL catalog',
        file: '/media/query-lab/beta-and-catalog.mp4',
        poster: '/media/query-lab/beta-and-catalog.webp',
        captions: '/media/query-lab/beta-and-catalog.vtt',
        duration: '0:41',
        summary: 'Enable Query Lab without AI, filter the live PostgreSQL catalog and inspect column metadata.',
        guide: '/docs/how-to/query-lab/#configuring-query-lab'
    },
    'query-lab-mapping-scope': {
        title: 'Query Lab · Map a specialist’s scope',
        file: '/media/query-lab/mapping-and-scope.mp4',
        poster: '/media/query-lab/mapping-and-scope.webp',
        captions: '/media/query-lab/mapping-and-scope.vtt',
        duration: '0:39',
        summary: 'Choose the approved tables for a specialist, review and apply the change, then save the scope.',
        guide: '/docs/how-to/query-lab/#mapping-relations-per-specialist'
    },
    'query-lab-suggestions-qa': {
        title: 'Query Lab · Bounded suggestions and scoped Q&A',
        file: '/media/query-lab/suggestions-and-qa.mp4',
        poster: '/media/query-lab/suggestions-and-qa.webp',
        captions: '/media/query-lab/suggestions-and-qa.vtt',
        duration: '0:55',
        summary: 'Stage a model suggestion, save the scope, and test the allowed and refused questions in chat.',
        guide: '/docs/how-to/query-lab/#requesting-bounded-model-suggestions'
    },
    'query-lab-dashflows': {
        title: 'Query Lab · Published scopes in Dashflows',
        file: '/media/query-lab/dashflows-from-scope.mp4',
        poster: '/media/query-lab/dashflows-from-scope.webp',
        captions: '/media/query-lab/dashflows-from-scope.vtt',
        duration: '1:27',
        summary:
            'With pinned queries enabled, publish an approved PostgreSQL scope, save a tested SQL dataset and use it in a Dashflow chart.',
        guide: '/docs/how-to/query-lab/#using-mapped-scopes-with-pinned-queries-and-dashflows'
    },
    'visual-canvas': {
        title: 'Grasp · Review renewal risk',
        file: '/media/grasp/visual-canvas.mp4',
        poster: '/media/grasp/visual-canvas.webp',
        captions: '/media/grasp/visual-canvas.vtt',
        duration: '0:45',
        summary: 'Compare the total and at-risk renewal values, inspect the supporting contracts and copy the meeting brief.',
        guide: '/docs/how-to/dashflows-tutorials/#renewal-walkthrough'
    },
    'renewal-review': {
        title: 'Build a renewal dashboard',
        file: '/media/grasp/renewal-review.mp4',
        poster: '/media/grasp/renewal-review.webp',
        captions: '/media/grasp/renewal-review.vtt',
        duration: '0:49',
        summary: 'Ask for renewals due in the next 30 days. Review the proposed cards and refine the draft before saving.',
        guide: '/docs/how-to/dashflows-tutorials/#lead-a-renewal-review'
    },
    investigate: {
        title: 'Investigate a risk',
        file: '/media/grasp/investigate.mp4',
        poster: '/media/grasp/investigate.webp',
        captions: '/media/grasp/investigate.vtt',
        duration: '0:51',
        summary: 'See who owns a critical renewal. Open the calculation, then ask for a regional breakdown.',
        guide: '/docs/how-to/dashflows-tutorials/#lead-a-renewal-review'
    },
    'file-dashboard': {
        title: 'Bring a spreadsheet',
        file: '/media/grasp/file-dashboard.mp4',
        poster: '/media/grasp/file-dashboard.webp',
        captions: '/media/grasp/file-dashboard.vtt',
        duration: '0:50',
        summary: 'Build a private sales dashboard from a file without a model. Select Europe to check the three sales behind its total.',
        guide: '/docs/how-to/dashflows/#start-with-your-data'
    },
    'prompt-dashboard': {
        title: 'Design cards by prompt',
        file: '/media/grasp/prompt-dashboard.mp4',
        poster: '/media/grasp/prompt-dashboard.webp',
        captions: '/media/grasp/prompt-dashboard.vtt',
        duration: '0:55',
        summary: 'Ask for median sales by region and total sales. Review the proposed fields and calculations before saving.',
        guide: '/docs/how-to/dashflows/#design-a-file-dashboard-in-your-own-words'
    },
    'build-with-ai': {
        title: 'Build a team with AI',
        file: '/media/products/build-with-ai.mp4',
        poster: '/media/products/build-with-ai-poster.webp',
        duration: '0:31',
        summary: 'Describe a bakery team, generate its canvas, inspect the result and save it.',
        guide: '/docs/how-to/harnesses/#build-a-team-with-ai'
    },
    chatflows: {
        title: 'Build and run a chatflow',
        file: '/media/products/chatflows.mp4',
        poster: '/media/products/chatflows-poster.webp',
        duration: '0:35',
        summary: 'A bakery assistant answers an order using its model and calculator tool.',
        guide: '/docs/how-to/canvas/'
    },
    agentflows: {
        title: 'Route work through an agentflow',
        file: '/media/products/agentflows.mp4',
        poster: '/media/products/agentflows-poster.webp',
        duration: '0:30',
        summary: 'An order-desk workflow classifies a message and follows the matching response branch.',
        guide: '/docs/how-to/canvas/#workflows'
    },
    'knowledge-pipelines': {
        title: 'Index knowledge with a pipeline',
        file: '/media/products/knowledge-pipelines.mp4',
        poster: '/media/products/knowledge-pipelines-poster.webp',
        duration: '0:35',
        summary: 'Run a knowledge pipeline and inspect the products it indexed for retrieval.',
        guide: '/docs/how-to/etl/'
    },
    harnesses: {
        title: 'Watch an agent team answer from data',
        file: '/media/products/harnesses.mp4',
        poster: '/media/products/harnesses-poster.webp',
        duration: '0:48',
        summary: 'Harness Prime routes a bakery question to an analyst using the selected database tables.',
        guide: '/docs/how-to/harnesses/'
    },
    testing: {
        title: 'Compare, score, then publish',
        file: '/media/products/testing.mp4',
        poster: '/media/products/testing-poster.webp',
        captions: '/media/products/testing.vtt',
        duration: '0:56',
        summary: 'Compare Live and a draft, inspect changed answers and use a passing test set before Publish.',
        guide: '/docs/how-to/ab-testing/'
    },
    'share-and-embed': {
        title: 'Share and embed an application',
        file: '/media/products/share-and-embed.mp4',
        poster: '/media/products/share-and-embed-poster.webp',
        duration: '0:27',
        summary: 'Open a shared chat and an embedded widget, then inspect a returned answer table.',
        guide: '/docs/how-to/share-and-embed/'
    },
    'customer-care': {
        title: 'One complaint, three specialists',
        file: '/media/customer-care-demo.mp4',
        poster: '/media/customer-care-demo-poster.webp',
        summary:
            'Customer, operations and policy specialists investigate a late order and produce a decision, reply, actions and evidence.',
        guide: '/docs/how-to/try-the-demo/'
    },
    orchestrate: {
        title: 'Call a team from IBM watsonx Orchestrate',
        file: '/media/orchestrate-demo.mp4',
        poster: '/media/orchestrate-demo-poster.webp',
        summary: 'An external application delegates an order question to a published Cuttlely flow.',
        guide: '/docs/how-to/orchestrate/'
    }
}

export const productContent = {
    studio: {
        headline: 'Turn an application idea into a team you can inspect, test and publish.',
        overview:
            'Design the agents, data connections and workflows together. Start from a template or describe what you need, then work directly on the canvas. Keep a draft while the published application continues serving people.',
        cta: 'Build your first team',
        start: '/docs/how-to/harnesses/#build-a-team-with-ai',
        highlights: ['Visual development', 'Build with AI', 'Drafts and version history'],
        capabilities: [
            feature(
                'Start with a description',
                'Build with AI creates a first team, assistant, workflow or knowledge pipeline and checks its parts and connections before placing them on the canvas.',
                '/docs/how-to/canvas/#build-a-chatflow-with-ai'
            ),
            feature(
                'Design teams and workflows',
                'Arrange a chief, specialists, models and tools. Use chatflows for conversational applications and agentflows for explicit branches and steps.',
                '/docs/how-to/canvas/'
            ),
            feature(
                'Bring your knowledge',
                'Load files, CSVs or a repository, clean and split the content, embed it and make it searchable through the ETL Retriever.',
                '/docs/how-to/etl/'
            ),
            feature(
                'Edit without changing Live',
                'Save changes to a draft, try the draft in canvas chat and publish deliberately. Existing API, shared and embedded traffic keeps using Live.',
                '/docs/how-to/versioning/'
            ),
            feature(
                'Keep and promote versions',
                'Inspect saved versions, restore a draft or roll back Live. Connect version history to GitHub and review what changes before promoting between environments.',
                '/docs/how-to/versioning/#move-a-flow-from-dev-to-prod'
            ),
            feature(
                'Deliver an application',
                'Publish a prediction API, share a chat link or embed the widget on your site. A published flow can also expose an opt-in MCP endpoint.',
                '/docs/how-to/share-and-embed/'
            )
        ],
        demos: [
            'first-sign-in',
            'first-agent-team',
            'new-ui-tour',
            'harnesses',
            'build-with-ai',
            'query-lab-beta-catalog',
            'query-lab-mapping-scope',
            'query-lab-suggestions-qa',
            'chatflows',
            'agentflows',
            'knowledge-pipelines',
            'share-and-embed'
        ],
        demoContext:
            'Watch STUDIO design capabilities in action: build a team, configure conversations and workflows, prepare knowledge, then share an application. Follow each companion guide for the current settings.',
        walkthrough: {
            title: 'Build and try your first agent team',
            needs: 'A running Cuttlely installation and a model-provider credential.',
            steps: [
                'Open Harness · Agent Team, create a team and choose Build with AI.',
                'Describe the roles and tools you need, inspect the generated canvas and ask a starter question in the test chat.',
                'Review the run card, save your draft and publish when the answers and permissions are ready.'
            ],
            href: '/docs/how-to/harnesses/#build-a-team-with-ai'
        },
        tutorials: [
            guide('Build on the canvas', 'canvas', 'Configure model cards, side panels, workflows and templates.'),
            guide('Build an agent team', 'harnesses', 'Connect a chief and specialists, try the team and publish it.'),
            guide(
                'Define a metric in Query Lab',
                'query-lab',
                'Map sources to specialists, approve a revenue definition and test it against known orders.'
            ),
            guide('Prepare searchable knowledge', 'etl', 'Load, split, embed and refresh your own data.'),
            guide('Manage drafts and versions', 'versioning', 'Restore, compare and promote application versions.'),
            guide('Import an existing application', 'import-verify', 'Bind credentials and retest imported queries on this installation.'),
            guide('Share or embed a chat', 'share-and-embed', 'Put a published application in front of its users.')
        ],
        screenshots: ['canvas', 'etl'],
        example: {
            title: 'A support application with a knowledge pipeline',
            text: 'Design customer, operations and policy specialists; give each the tools and knowledge it needs; then publish one conversational entry point for your application.',
            href: '/docs/how-to/customer-care-demo/'
        }
    },
    chromata: {
        headline: 'Give one question to a team of AI specialists.',
        overview:
            'Which deals need attention this month? A lead agent can send one specialist to check renewal dates and another to check account risks. Follow each tool call and inspect the evidence behind the answer.',
        cta: 'Explore native execution',
        start: '/docs/reference/kraken-native-runtime/',
        highlights: ['Coordinated specialists', 'Task-focused context', 'Inspectable execution'],
        capabilities: [
            feature(
                'Give each specialist a job',
                'Choose a model, tools, playbooks and data for each role. The lead assigns a self-contained task instead of handing every specialist the entire conversation.',
                '/docs/how-to/harnesses/'
            ),
            feature(
                'Choose an execution mode',
                'Router mode sends tasks to selected specialists. In agent mode the chief can delegate directly while working through the request.',
                '/docs/how-to/harness-agent-mode/'
            ),
            feature(
                'Keep context focused',
                'Use per-role tasks, on-demand playbooks and paged data results so each model sees what its current job needs.',
                '/docs/how-to/context-and-tokens/'
            ),
            feature(
                'See the run as it happens',
                'Run cards show specialist progress, tool activity, timings and token usage. Inspect the completed trace and earlier runs when an answer needs investigation.',
                '/docs/how-to/harnesses/#read-the-run-card'
            ),
            feature(
                'Connect applications and schedules',
                'Call a published team through the API or a chatflow, start an asynchronous run when needed, and schedule recurring work with the appropriate permissions.',
                '/docs/how-to/harnesses/#run-it-from-your-app-with-an-api-key'
            ),
            feature(
                'Upgrade from Hermes 1.8 and earlier',
                'Cuttlely 2.0.0 and later use CHROMATA. Cuttlely 1.8.0 and earlier use the Hermes Agent Runtime in the cuttlely-hermes repository. The compatibility guide covers checks and rollback for that move.',
                '/docs/reference/kraken-native-runtime/',
                'Upgrade guidance'
            )
        ],
        demos: ['renewal-review', 'investigate', 'customer-care', 'orchestrate'],
        demoContext:
            'Follow specialist coordination, data-backed answers and application integration. The compatibility guide is for installations moving from the Hermes runtime in 1.8.0 and earlier.',
        walkthrough: {
            title: 'Follow one question through an agent team',
            needs: 'A model key and the built-in customer care demo, which uses made-up data.',
            steps: [
                'Open Try the demo and ask the late-order starter question.',
                'Watch the lead assign customer and operations work, then request the policy check.',
                'Inspect each specialist’s tools, sources and final answer before adapting the team to your application.'
            ],
            href: '/docs/how-to/try-the-demo/'
        },
        tutorials: [
            guide('Configure an agent team', 'harnesses', 'Build roles and inspect their runs.'),
            guide(
                'Choose Router Mode or Agent Mode',
                'harness-agent-mode',
                'Select the execution mode on the named runs API and review its limits.'
            ),
            guide('Tune a saved team', 'tune-agent-team', 'Choose answer modes, source access and appropriate run budgets.'),
            guide('Control context and tokens', 'context-and-tokens', 'Understand specialist tasks, paging and per-run usage.'),
            guide('Connect IBM watsonx Orchestrate', 'orchestrate', 'Call a published flow from an external agent.'),
            guide('Trace application runs', 'observability', 'Configure opt-in traces and inspect execution spans.')
        ],
        screenshots: ['team', 'trace'],
        example: {
            title: 'A customer care team that coordinates three responsibilities',
            text: 'A lead brings account context, warehouse facts and policy evidence into one response. Each specialist works with its own tools, and the run remains inspectable.',
            href: '/docs/how-to/customer-care-demo/'
        }
    },
    anchor: {
        headline: 'Make evidence, verification and the limits of an answer visible.',
        overview:
            'Connect answers to executed source results, retest imported queries on their destination and evaluate changes before publication. Keep the distinction between a verified source, a tested query and a model interpretation clear.',
        cta: 'Verify an imported team',
        start: '/docs/how-to/import-verify/',
        highlights: ['Source-bound outputs', 'Destination-specific checks', 'Evaluations and replay'],
        capabilities: [
            feature(
                'Test the query you will run',
                'Save SQL with typed parameters and test it against the selected connection and guards. A tested stamp belongs to that configuration; it is not a business approval.',
                '/docs/how-to/pinned-queries/'
            ),
            feature(
                'Bind outputs to real source results',
                'Trusted output contracts bind a tested query and statement hash to server-rendered Markdown, a chart or a complete CSV. Missing or capped source results cannot become a model-invented report.',
                '/docs/reference/trusted-outputs/'
            ),
            feature(
                'Separate interpretation from facts',
                'Opt-in interpretation uses bounded captured evidence while protected factual fields remain source-owned. Validation has documented limits and does not prove semantic or causal correctness.',
                '/docs/reference/trusted-outputs/#interpretation-before-protected-facts'
            ),
            feature(
                'Retest after import',
                'Import & verify checks connections, saved queries and output contracts on this installation. Review failures and try the unpublished team before its first Publish.',
                '/docs/how-to/import-verify/'
            ),
            feature(
                'Evaluate answers systematically',
                'Create a dataset and apply text, JSON, numeric or model evaluators. Inspect Pass, Fail and Error results instead of assuming a changed prompt is better.',
                '/docs/how-to/evaluations/'
            ),
            feature(
                'Replay before publication',
                'Compare recorded questions on Live and a draft. Supported chat-started flows can make Publish wait for a passing dataset; the guide explains the actions outside that gate.',
                '/docs/how-to/ab-testing/'
            )
        ],
        demos: ['compare-and-publish', 'testing', 'customer-care'],
        demoContext:
            'See how replay and evaluation controls support publication decisions, and how a team gathers source facts and policy evidence. Use the guides to configure the checks your application requires.',
        walkthrough: {
            title: 'Check an imported team before its first Publish',
            needs: 'An exported team or flow, destination credentials and saved-query support enabled when the import uses it.',
            steps: [
                'Import the file and choose the destination connections offered by this installation.',
                'Run Import & verify, inspect query and output-contract results, and resolve every check that needs attention.',
                'Ask a representative question in the unpublished canvas chat, inspect its source results and files, then publish deliberately.'
            ],
            href: '/docs/how-to/import-verify/'
        },
        tutorials: [
            guide('Save and test a pinned query', 'pinned-queries', 'Define typed parameters and understand the tested stamp.'),
            guide('Import and verify', 'import-verify', 'Retest connections, queries and contracts on their destination.'),
            guide('Create an evaluation dataset', 'evaluations', 'Score answers with text, JSON, numeric and model checks.'),
            guide('Compare Live and a draft', 'ab-testing', 'Inspect changed answers before publishing.'),
            guide('Turn rated answers into tests', 'tests-from-answers', 'Build regression coverage from real conversations.'),
            guide('Check answers in CI', 'ci-gate', 'Use the documented CLI gate from a build pipeline.')
        ],
        screenshots: ['compare', 'gate'],
        example: {
            title: 'A report that preserves the executed source',
            text: 'Bind a tested business query to an exact factual report or download. Add a clearly identified interpretation only when configured, and surface missing evidence rather than reconstructing the report from model prose.',
            href: '/docs/reference/trusted-outputs/'
        }
    },
    grasp: {
        headline: 'Ask a question. Build a dashboard.',
        overview:
            'Start with renewal risk, past churn or next actions. Ask for a chart, check its numbers against the source records and copy a meeting brief from the saved dashboard.',
        cta: 'Try the visual canvas',
        start: '/docs/how-to/dashflows-tutorials/#your-first-dashboard-on-the-canvas',
        highlights: ['Prompt or SQL', 'Risk and regional breakdowns', 'Calculations and source rows'],
        capabilities: [
            feature(
                'Give an analyst its own data',
                'Connect a specialist to its own storage or a configured PostgreSQL source. Several analysts can serve distinct responsibilities within one team.',
                '/docs/how-to/analyst/'
            ),
            feature(
                'Choose what it can inspect',
                'Select the tables and views the analyst sees, provide business rules and use dedicated read-only credentials for external data where appropriate.',
                '/docs/how-to/analyst/#pick-the-tables-and-views-the-analyst-sees'
            ),
            feature(
                'Explore readable results',
                'Page through large query results and sort answer tables by numbers, amounts, dates or text without changing the stored answer.',
                '/docs/how-to/answer-tables/'
            ),
            feature(
                'Reuse tested business queries',
                'Define recurring measures and parameterized reports as saved queries, then verify their destination-specific tests and output requirements.',
                '/docs/how-to/pinned-queries/'
            ),
            feature(
                'Deliver charts and complete exports',
                'Supported trusted-output contracts render source-owned charts or complete table CSVs. Use the documented contracts and source limits rather than treating every generated artifact as verified.',
                '/docs/reference/trusted-outputs/'
            ),
            feature(
                'Explore evidence-backed dashboards',
                'Dashflows can materialize tested query results into metrics, bars, trends, composition charts and evidence tables. Refresh a draft and publish a deliberate snapshot.',
                '/docs/how-to/dashflows/',
                'Available by default'
            )
        ],
        demos: [
            'visual-canvas',
            'first-dashflow',
            'analyst-nodes',
            'renewal-review',
            'investigate',
            'file-dashboard',
            'prompt-dashboard',
            'query-lab-dashflows'
        ],
        demoContext: 'Follow a sales team from a renewal question to a call list, or use a spreadsheet to explore pipeline and churn.',
        walkthrough: {
            title: 'Find the renewals that need a call',
            needs: 'A workspace agent team with access to approved renewal data.',
            steps: [
                'Ask for renewal ACV over the next 30 days, grouped by risk. Include the owner and next step.',
                'Open the flagged deals and check their renewal dates and amounts against the underlying rows.',
                'Ask for a regional breakdown. Review the changes and save your draft.'
            ],
            href: '/docs/how-to/dashflows-tutorials/#lead-a-renewal-review'
        },
        tutorials: [
            guide('Connect and configure an analyst', 'analyst', 'Choose storage, relations, rules and query limits.'),
            guide('Explore answer tables', 'answer-tables', 'Sort values in application and embedded chat tables.'),
            guide('Define recurring business queries', 'pinned-queries', 'Save parameterized SQL and test it on the actual connection.'),
            guide(
                'Define a metric in Query Lab',
                'query-lab',
                'Reuse published Query Lab analyst relations in SQL datasets and Dashflows.'
            ),
            guide(
                'Try the Dashflows tutorials',
                'dashflows-tutorials',
                'Build and edit a sales dashboard, then trace each figure to the source records.'
            ),
            guide('Build a dashboard', 'dashflows', 'Create metrics and charts from tested queries; review operating limits.'),
            guide('Tune reports and answers', 'tune-agent-team', 'Choose when to preserve a source report or produce an interpretation.'),
            guide('Share analytical conversations', 'share-and-embed', 'Publish the supported chat experience on your own site.')
        ],
        screenshots: ['analysis', 'dashboard'],
        example: {
            title: 'A business dashboard with inspectable evidence',
            text: 'In Dashflows, build a metric, trend and evidence table from tested queries. Refresh the draft, inspect scope and freshness, then publish a snapshot. The showcase uses synthetic demonstration values.',
            href: '/docs/how-to/dashflows/'
        }
    },
    sqwd: {
        headline: 'Give agentic applications a dependable operational foundation.',
        overview:
            'Bring deployment, durable state, scoped access, observability and recovery together under infrastructure you control. Govern service changes through the designated operator and plan how applications continue through upgrades and replacement.',
        cta: 'Explore deployment options',
        start: '/docs/how-to/docker/',
        highlights: ['Deployment foundations', 'Durable state and recovery', 'Controlled operation'],
        capabilities: [
            feature(
                'Choose how to run the platform',
                'Use the packaged Docker installation, a Render deployment or a source checkout. Follow the requirements for the selected host and storage mode.',
                '/docs/how-to/docker/'
            ),
            feature(
                'Keep committed state durable',
                'Supported PostgreSQL storage can recover committed application and runtime data after disk replacement. Preserve the original installation key and follow the verified migration procedure.',
                '/docs/how-to/postgres-side-stores/'
            ),
            feature(
                'Operate services deliberately',
                'A designated instance operator controls service-wide settings, connection tests and restart or recovery actions. Tenant roles remain separate from service authority.',
                '/docs/how-to/instance-operator/'
            ),
            feature(
                'Protect application access',
                'Keep teams, resource permissions and inbound keys scoped. Review enforcement rollout, quotas and replica requirements before enabling stricter admission.',
                '/docs/how-to/access-keys/'
            ),
            feature(
                'Observe and diagnose runs',
                'Use documented health probes, runtime status and optional traces. Configure a collector deliberately and decide whether conversation content belongs in traces.',
                '/docs/how-to/observability/'
            ),
            feature(
                'Coordinate operational growth',
                'Coordinate deployment, access policies, observability and recovery as applications grow. Use the deployment and operator guides to manage the infrastructure your applications depend on.',
                '/docs/products/sqwd/',
                'Operational guidance'
            )
        ],
        demos: ['share-and-embed', 'orchestrate'],
        demoContext:
            'Explore the application-delivery and integration workloads your infrastructure serves. Pair these recordings with the deployment, operator and recovery tutorials to plan a dependable installation.',
        walkthrough: {
            title: 'Start a self-operated installation and plan recovery',
            needs: 'A supported Docker host, a model credential and access to the host logs for initial setup.',
            steps: [
                'Start the packaged installation and create the first account through its setup flow.',
                'Follow the instance-operator guide before changing service-wide settings, then configure the intended database and file storage.',
                'Back up the installation key and required state, inspect health, and rehearse recovery before depending on the deployment.'
            ],
            href: '/docs/how-to/docker/'
        },
        tutorials: [
            guide('Install with Docker', 'docker', 'Start the packaged service and understand volumes and upgrades.'),
            guide('Deploy on Render', 'render', 'Configure the hosted installation and PostgreSQL connection.'),
            guide('Onboard an instance operator', 'instance-operator', 'Establish service administration and retain a recovery route.'),
            guide(
                'Choose durable storage and verify recovery',
                'postgres-side-stores',
                'Migrate supported stores and rehearse an empty-disk replacement.'
            ),
            guide('Run behind a reverse proxy', 'reverse-proxy', 'Configure streaming, timeouts and health probes.'),
            guide('Set up run observability', 'observability', 'Send opt-in traces through a collector you control.')
        ],
        screenshots: ['storage', 'settings'],
        example: {
            title: 'A recoverable application deployment',
            text: 'Run the application on a supported host with PostgreSQL-backed state and the original encryption key. Prove that a replacement can sign in, run a prediction, read an attachment and use its saved credentials before relying on disk-loss recovery.',
            href: '/docs/how-to/postgres-side-stores/#prove-that-a-replacement-can-serve-traffic'
        }
    }
}
