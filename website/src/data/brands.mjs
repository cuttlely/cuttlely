// Canonical website registry. Identities follow docs/reference/brand-architecture.md.
// Current release is 2.1. Feature-specific operating limits stay in the guides.
export const platform = {
    name: 'CUTTLELY',
    edition: 'CUTTLELY 2.1',
    identity: 'Native Agentic Application Platform',
    action: 'Unite',
    responsibility: 'Platform integration',
    personality: 'Intelligent, approachable',
    tagline: 'Specialized by design. United by Cuttlely.',
    positioning: 'The native platform for agentic applications.',
    promise: 'Built for developers. Engineered for enterprise.',
    intelligenceLine: 'Chromata powers intelligence. Anchor grounds intelligence. Grasp delivers intelligence.',
    headline: 'The Anatomy of Intelligence.',
    lifecycle: 'Cuttlely Agentic Application Lifecycle',
    lifecycleJourney: ['From design to execution.', 'From evidence to understanding.', 'From development to scale.'],
    lifecycleSignoff: 'United by Cuttlely. Powered by Chromata.',
    summary: 'One intelligent platform. Specialized capabilities. A native execution core.',
    signoff: 'United by Cuttlely.',
    accent: '#6a3df2',
    icon: '/logo/cuttlely-mark.svg',
    artwork: 'primary',
    url: '/platform/',
    docs: '/docs/',
    learn: '/learn/',
    release: '2.1',
    status: 'Released',
    publishedVersion: '2.1.2',
    availability:
        'One interconnected platform for agent development, execution, trusted intelligence, business insight and infrastructure. Compose the capabilities your application needs.'
}

// Product accents and shared line symbols. Identities stay on the approved launch system.
export const towers = [
    {
        slug: 'studio',
        name: 'STUDIO',
        identity: 'Agent Development Platform',
        action: 'Design',
        responsibility: 'Design, develop and govern',
        tagline: 'Where intelligence is designed.',
        positioning: 'Build visually. Integrate programmatically. Deploy confidently.',
        personality: 'Creative, structured',
        accent: '#7c3aed',
        artwork: 'laptop',
        icon: { name: 'Design grid', paths: ['M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 17h6 M17 14v6'] },
        url: '/studio/',
        docs: '/docs/products/studio/',
        release: '2.1',
        status: 'Included',
        availability: 'Design agents and applications with visual canvases, Build with AI, drafts and version history.',
        description:
            'Design agents and the applications around them. Bring teams, tools, knowledge and workflows together in a creative, structured development environment.',
        connections:
            'Compose a team for CHROMATA, bring evidence checks from ANCHOR into its design, or build an application that presents GRASP insights on self-hosted infrastructure.',
        guides: [
            { label: 'Build on the canvas', href: '/docs/how-to/canvas/' },
            { label: 'Build an agent team', href: '/docs/how-to/harnesses/' },
            { label: 'Drafts and version history', href: '/docs/how-to/versioning/' }
        ]
    },
    {
        slug: 'chromata',
        name: 'CHROMATA',
        identity: 'Scalable Native Agent Harness',
        action: 'Execute',
        responsibility: 'Runtime and orchestration',
        tagline: 'Where intelligence comes alive.',
        positioning: 'Native execution. Durable memory. Distributed intelligence.',
        personality: 'Adaptive, powerful',
        accent: '#be185d',
        artwork: 'chromata-conductor',
        icon: {
            name: 'Adaptive branches',
            paths: [
                'M12 12V3 M12 12l8-5 M12 12l8 5 M12 12v9 M12 12l-8 5 M12 12L4 7',
                'M10 3h4 M19 5l2 4 M19 15l2 4 M10 21h4 M3 15l2 4 M3 5l2 4'
            ]
        },
        url: '/chromata/',
        docs: '/docs/products/chromata/',
        release: '2.1',
        status: 'Included',
        availability:
            'Execute agent teams with a native harness for coordinated specialists, tools and context. Cuttlely 2.0.0 and later use CHROMATA. Cuttlely 1.8.0 and earlier use the Hermes Agent Runtime in the cuttlely-hermes repository.',
        description:
            'Give agents a native harness for coordinated execution. Adapt specialist responsibilities, models and tools to the application and the task in front of it.',
        connections:
            'Execute teams designed in STUDIO, use ANCHOR evidence where the application needs it, and serve GRASP experiences on supported infrastructure.',
        guides: [
            { label: 'Upgrade from Hermes 1.8 and earlier', href: '/docs/reference/kraken-native-runtime/' },
            { label: 'Router Mode and Agent Mode', href: '/docs/reference/chromata-architecture/#execution-modes' },
            { label: 'Call a team from your app', href: '/docs/api/' }
        ]
    },
    {
        slug: 'anchor',
        name: 'ANCHOR',
        fullName: 'Cuttlely Anchor',
        identity: 'Trusted Intelligence Engine',
        action: 'Verify',
        responsibility: 'Evidence and analytical assurance',
        tagline: 'Intelligence anchored in evidence.',
        positioning: "Don't let intelligence drift.",
        personality: 'Grounded, dependable, precise',
        accent: '#0f766e',
        artwork: 'anchor-detective',
        icon: {
            name: 'Anchor',
            paths: [
                'M14.5 5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z',
                'M12 7.5V21 M8 11h8 M12 21a8 8 0 0 1-8-8m8 8a8 8 0 0 0 8-8 M4 13l-2 2m2-2 2 2m14-2-2 2m2-2 2 2'
            ]
        },
        url: '/anchor/',
        docs: '/docs/products/anchor/',
        release: '2.1',
        status: 'Included',
        availability:
            'Connect answers to evidence with tested queries, trusted output contracts, evaluations and pre-publication checks. Verification applies to the configured sources and contracts.',
        description:
            'Establish trust through controlled data execution, protected evidence, deterministic outputs for supported contracts and traceable provenance.',
        connections:
            'Bring evidence into STUDIO designs, CHROMATA execution and GRASP insights wherever the application requires verification.',
        guides: [
            { label: 'Trusted output contracts', href: '/docs/reference/trusted-outputs/' },
            { label: 'Saved queries and their checks', href: '/docs/how-to/pinned-queries/' },
            { label: 'Evaluate answers', href: '/docs/how-to/evaluations/' }
        ]
    },
    {
        slug: 'grasp',
        name: 'GRASP',
        identity: 'Agentic Business Intelligence',
        action: 'Understand',
        responsibility: 'Business insights and analysis',
        tagline: 'Where intelligence becomes insight.',
        positioning: 'Get a grasp on your business.',
        personality: 'Insightful, actionable',
        accent: '#b45309',
        artwork: 'grasp-analytics',
        icon: { name: 'Analytics insight', paths: ['M3 3v18h18', 'M7 17v-4 M12 17V9 M17 17V5', 'M6 8l5-4 5 1 5-3'] },
        url: '/grasp/',
        docs: '/docs/products/grasp/',
        release: '2.1',
        status: 'Included',
        availability:
            'Analyze business data with specialists, tables, charts and exports. Dashflows is available by default in Cuttlely 2.1 and is on by default. Administrators manage it under Server Settings → Advanced. An existing explicit off setting stays off.',
        description:
            'Turn questions and business data into understandable insight. Bring agentic analysis and clear presentation together around the decisions people need to make.',
        connections: 'Use CHROMATA agents and ANCHOR evidence in analytical experiences designed in STUDIO, on supported infrastructure.',
        guides: [
            { label: 'Analyze data with a specialist', href: '/docs/how-to/analyst/' },
            { label: 'Explore answer tables', href: '/docs/how-to/answer-tables/' },
            { label: 'Dashflows', href: '/docs/how-to/dashflows/' }
        ]
    },
    {
        slug: 'sqwd',
        name: 'SQWD',
        identity: 'Managed Agent Infrastructure',
        action: 'Scale',
        responsibility: 'Deployment and operations',
        tagline: 'Where intelligence reaches its full operational potential.',
        personality: 'Reliable, distributed',
        accent: '#1d4ed8',
        artwork: 'sqwd-spread',
        icon: {
            name: 'Distributed nodes',
            paths: ['M9 9h6v6H9z M2 2h4v4H2z M18 2h4v4h-4z M2 18h4v4H2z M18 18h4v4h-4z', 'M6 6l3 3 M15 9l3-3 M6 18l3-3 M15 15l3 3']
        },
        url: '/sqwd/',
        docs: '/docs/products/sqwd/',
        release: '2.1',
        status: 'Managed infrastructure direction',
        availability: 'SQWD is optional. You can self-host Cuttlely today. Managed hosting through SQWD is not yet available.',
        description:
            'Explore deployment, monitoring and recovery for agent applications. Self-hosting is available today. Managed hosting through SQWD is not yet available.',
        connections:
            'Provide infrastructure for the domains an application composes, from STUDIO development and CHROMATA execution to ANCHOR verification and GRASP insight.',
        guides: [
            { label: 'Operate an installation today', href: '/docs/how-to/instance-operator/' },
            { label: 'Deploy with Docker', href: '/docs/how-to/docker/' },
            { label: 'Deploy on Render', href: '/docs/how-to/render/' }
        ]
    }
]

export const chromata = towers.find(({ slug }) => slug === 'chromata')
export const anchor = towers.find(({ slug }) => slug === 'anchor')
export const chromataHeadline = 'The scalable native agent harness for applications.'

export const lifecycleActions = towers.map(({ action }) => action.toUpperCase()).join(' · ')
export const siteTitle = `Cuttlely 2.x | ${platform.identity}`
// Meta and Open Graph description for the homepage and Platform page, matching the current hero.
export const pageDescription = 'Build self-hosted AI teams with Chromata. Use Grasp to turn a question or spreadsheet into a dashboard and inspect the records behind every total.'
export const socialAlt = `${platform.edition}. ${platform.headline} Powered by Chromata.`
