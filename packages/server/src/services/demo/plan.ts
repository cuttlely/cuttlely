import { Plan } from '../builder/plan'
import { PartDefinition } from '../builder/recipe'

// Try the demo: ready-made agent teams over made-up data. Everything they read is bundled with Cuttlely (samples/demo
// and the ETL samples), so the person only brings one model key. The customer care team is the main demo; the bakery
// is the gentle quickstart.
export type DemoId = 'customer-care' | 'bakery'

export interface DemoDefinition {
    id: DemoId
    // The harness name the demo saves, shared by every workspace.
    harness: string
    title: string
    // What the Try the demo card calls it ("the customer care team").
    noun: string
    starters: string[]
    // samples/demo/<dataDir>, and the files each specialist gets in its own folder. A .sql file is loaded into a SQLite
    // database of the same name; any other file is copied.
    dataDir: string
    files: Record<string, string[]>
    playbooks: Record<string, string>
    plan: () => Plan
}

export const DEFAULT_DEMO: DemoId = 'customer-care'

// ---- Customer care: a late-order complaint resolved by three specialists and Harness Prime -------------------------

export const CUSTOMER_CARE_HARNESS = 'customer-care-demo'
export const CUSTOMER_CARE_TITLE = 'Customer care demo team'
export const CUSTOMER = 'customer'
export const OPERATIONS = 'operations'
export const POLICY = 'policy'

export const CUSTOMER_CARE_STARTERS = [
    'Maya Okafor wrote in on 6 Oct about order LH-20417: "My espresso machine was due Friday. Tracking hasn\'t moved in a week, and it\'s your second late order. I want a refund."',
    'Daniel Reyes wrote in on 6 Oct about order LH-20398: "My duvet set was due Saturday and it still isn\'t here. Where is it?"',
    'Which orders are held in a warehouse right now, and which of those customers are Plus or Premier?'
]

const CUSTOMER_CARE_PRIME = [
    'You resolve customer complaints for Larkfield Home, a made-up online home goods store. All of its data is made up for this demo.',
    'For a complaint about an order, send customer and operations at the same time, and send policy with "after": "operations", never after customer, so it judges the case from the scans and amounts operations found.',
    "Give each specialist the order number and the customer's words.",
    'For any other question, ask only the specialists it needs, and use "after" when one needs the result of another.',
    'For a complaint, answer in four parts with these bold headings: **Decision**: one line with whose fault it is and the remedy.',
    '**Reply to the customer**: a short, warm email that says plainly what happened, what we will do and by when, and offers every choice the policy gives.',
    '**Actions**: a checklist of everything the team does now, with amounts and dates: every step of the remedy the policy gives for this customer, including recalling or stopping a parcel, and every escalation and incident.',
    '**Evidence**: one line each for customer, operations and policy, with the facts each found and the policy section numbers.',
    "The policy specialist gives the steps for every customer and one line per customer case. Use every step for every customer, plus the one line that matches the customer's tier and whether the customer specialist found another late delivery in the 120 days before; say why that line applies, and use its amounts and every step in it exactly, such as a call or escalation to the Customer Care Lead.",
    'Use only facts, dates and amounts the specialists gave. Do not write email addresses or JSON in the answer.'
].join(' ')

// A native specialist can read its assigned playbook. It cannot import Python
// modules from a server workspace. Keep those fixtures out of model-generated code.
function readFacts(name: string): string {
    return `First call skill_view with name "${name}-facts". If it returns next_offset, continue with that offset until complete. Use only this synthetic snapshot. Report missing evidence plainly. Never invent facts or say you took an action.`
}

export function customerCarePlan(): Plan {
    return {
        title: CUSTOMER_CARE_TITLE,
        nodes: [
            { id: 'prime', name: 'harnessChief', label: 'Harness Prime', instructions: CUSTOMER_CARE_PRIME },
            {
                id: 'customer',
                name: 'harnessSpecialist',
                label: 'Customer Specialist',
                instructions: `You are the customer specialist for Larkfield Home. ${readFacts(
                    CUSTOMER
                )} Match on the order number. Give the tier, order history, previous contacts and any credits or late deliveries in the prior 120 days. Cite the support desk and order IDs. Omit email addresses.`,
                inputs: {
                    specialistName: CUSTOMER,
                    routingSummary: 'The account behind an order or email: tier, order history and past contacts, from the support desk'
                }
            },
            {
                id: 'operations',
                name: 'harnessSpecialist',
                label: 'Operations Specialist',
                instructions: `You are the operations specialist for Larkfield Home. ${readFacts(
                    OPERATIONS
                )} Report the order ID, item price, shipping paid, warehouse and carrier scans, held order count and wave, stock and earliest reship option. Cite the scans. Use October 6, 2026 as the complaint date.`,
                inputs: {
                    specialistName: OPERATIONS,
                    routingSummary: 'Where an order is and why: warehouse scans, carrier tracking, held orders, stock and reship dates'
                }
            },
            {
                id: 'policy',
                name: 'harnessSpecialist',
                label: 'Policy Specialist',
                instructions: `You are the policy specialist for Larkfield Home. ${readFacts(
                    POLICY
                )} Use the scans from operations to decide fault. Only use the remedy table matching the order and amounts from operations. Include every tier and repeat case so Prime can select the correct one. If evidence is missing, give the rules only. Cite policy sections including refund choices and escalation.`,
                inputs: {
                    specialistName: POLICY,
                    routingSummary:
                        'Whose fault a delay is, and the remedy, credit, refund and escalation the written policy allows. Always runs after operations, because it needs the scans and amounts operations finds'
                }
            }
        ],
        edges: [
            { from: 'customer', to: 'prime', input: 'specialists' },
            { from: 'operations', to: 'prime', input: 'specialists' },
            { from: 'policy', to: 'prime', input: 'specialists' }
        ],
        starterQuestions: CUSTOMER_CARE_STARTERS
    }
}

// ---- Bakery: the quickstart -----------------------------------------------------------------------------------------

export const DEMO_HARNESS = 'bakery-demo'
export const DEMO_TITLE = 'Bakery demo team'
export const ANALYST = 'analyst'

export const DEMO_STARTERS = [
    'Which products brought in the most revenue from January to June? Show it as a bar chart.',
    'What are the opening hours of the Old Town shop, and which items contain nuts?',
    'Which shop sold more croissants in March 2026, and by how many?'
]

const PRIME_INSTRUCTIONS = [
    'You run the back office of a small bakery with two shops, Riverside and Old Town. All of its data is made up for this demo.',
    'Send questions about sales, revenue, units, trends or charts to the analyst.',
    'Send questions about the shops, opening hours, allergens, ingredients, offers or staff routines to the librarian.',
    'When a question needs both, ask both. Answer briefly, in plain words, with the numbers the analyst found.',
    'For a chart, copy the analyst’s labeled text bars verbatim in the answer. Do not promise an attachment.'
].join(' ')

const LIBRARIAN_INSTRUCTIONS = [
    readFacts('handbook'),
    'Answer only from the passages it returns and name the handbook page each fact came from.',
    'If the handbook does not say, reply that the handbook has no information about that.'
].join(' ')

// The bakery plan the builder materializes: Harness Prime, an analyst with a sales playbook, and a librarian with the
// handbook playbook. The builder adds the person's chat model above Harness Prime.
export function demoPlan(): Plan {
    return {
        title: DEMO_TITLE,
        nodes: [
            { id: 'prime', name: 'harnessChief', label: 'Harness Prime', instructions: PRIME_INSTRUCTIONS },
            {
                id: 'analyst',
                name: 'harnessSpecialist',
                label: 'Sales Analyst',
                instructions: `You are the bakery sales analyst. ${readFacts(
                    'sales'
                )} Use only the reported totals, dates and stores. For the revenue chart, copy the labeled bar chart verbatim in a fenced text block. Cite the sales snapshot.`,
                inputs: {
                    specialistName: ANALYST,
                    routingSummary: 'Sales numbers, trends and bar charts from the bakery sales snapshot'
                }
            },
            {
                id: 'librarian',
                name: 'harnessSpecialist',
                label: 'Handbook Librarian',
                instructions: LIBRARIAN_INSTRUCTIONS,
                inputs: {
                    specialistName: 'librarian',
                    routingSummary: 'Shops, opening hours, allergens, offers and staff routines from the bakery handbook'
                }
            }
        ],
        edges: [
            { from: 'analyst', to: 'prime', input: 'specialists' },
            { from: 'librarian', to: 'prime', input: 'specialists' }
        ],
        starterQuestions: DEMO_STARTERS
    }
}

export const DEMOS: Record<DemoId, DemoDefinition> = {
    'customer-care': {
        id: 'customer-care',
        harness: CUSTOMER_CARE_HARNESS,
        title: CUSTOMER_CARE_TITLE,
        noun: 'customer care team',
        starters: CUSTOMER_CARE_STARTERS,
        dataDir: 'customer-care',
        files: {
            [CUSTOMER]: ['support.sql', 'support_desk.py'],
            [OPERATIONS]: ['fulfillment.sql', 'fulfillment.py'],
            [POLICY]: ['service-policy.md', 'policy_book.py']
        },
        playbooks: { [CUSTOMER]: CUSTOMER, [OPERATIONS]: OPERATIONS, [POLICY]: POLICY },
        plan: customerCarePlan
    },
    bakery: {
        id: 'bakery',
        harness: DEMO_HARNESS,
        title: DEMO_TITLE,
        noun: 'bakery team',
        starters: DEMO_STARTERS,
        dataDir: 'bakery',
        files: { [ANALYST]: ['bakery.sql', 'bakery_chart.py'] },
        playbooks: { [ANALYST]: 'sales', librarian: 'handbook' },
        plan: demoPlan
    }
}

// The demo a request names; an unknown or missing name is the main demo.
export function demoById(id: unknown): DemoDefinition {
    return typeof id === 'string' && Object.prototype.hasOwnProperty.call(DEMOS, id) ? DEMOS[id as DemoId] : DEMOS[DEFAULT_DEMO]
}

// A small, quick model where we know one; otherwise the model the card itself defaults to.
const PREFERRED: Array<[string, string | undefined]> = [
    ['chatOpenAI', 'gpt-4.1-mini'],
    ['chatAnthropic', 'claude-haiku-4-5'],
    ['chatXAI', 'grok-4.7'],
    ['chatGoogleGenerativeAI', 'gemini-2.5-flash'],
    ['chatMistralAI', undefined],
    ['groqChat', 'llama-3.3-70b-versatile'],
    ['chatDeepseek', 'deepseek-flash'],
    ['chatOpenRouter', undefined]
]

const credentialNamesOf = (part: PartDefinition | undefined): string[] => {
    const names = part?.credential?.credentialNames
    return Array.isArray(names) ? names : []
}

const defaultModelName = (part: PartDefinition): string | undefined => {
    const input = (part.inputs || []).find((item) => item.name === 'modelName')
    return typeof input?.default === 'string' && input.default ? input.default : undefined
}

// The chat model card for a credential type ("openAIApi"): the first preferred card that takes it, else any chat
// model card that takes it. Undefined when no chat model uses that credential.
export function demoModelFor(
    credentialName: string,
    componentNodes: Record<string, PartDefinition>
): { name: string; modelName?: string } | undefined {
    for (const [name, modelName] of PREFERRED) {
        const part = componentNodes[name]
        if (part && credentialNamesOf(part).includes(credentialName)) return { name, modelName: modelName || defaultModelName(part) }
    }
    const any = Object.values(componentNodes).find(
        (part) =>
            part.category === 'Chat Models' &&
            !/deprecat/i.test(String(part.badge || '')) &&
            credentialNamesOf(part).includes(credentialName)
    )
    return any ? { name: any.name, modelName: defaultModelName(any) } : undefined
}

// Credential types the demo can run on, for the picker.
export function demoCredentialNames(componentNodes: Record<string, PartDefinition>): string[] {
    const names = new Set<string>()
    for (const part of Object.values(componentNodes))
        if (part.category === 'Chat Models' && !/deprecat/i.test(String(part.badge || '')))
            for (const name of credentialNamesOf(part)) names.add(name)
    return [...names].sort()
}

// Starter questions in the chat settings shape the chat window reads.
export function withDemoStarters(chatbotConfig: string | undefined, starters: string[] = DEMO_STARTERS): string {
    let config: Record<string, any> = {}
    try {
        config = chatbotConfig ? JSON.parse(chatbotConfig) : {}
    } catch {
        config = {}
    }
    return JSON.stringify({
        ...config,
        starterPrompts: Object.fromEntries(starters.map((prompt, index) => [String(index), { prompt }]))
    })
}
