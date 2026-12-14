// Synthetic data shared by the renewal tour and the illustrative API response.
export const renewals = [
    { account: 'Orchard', region: 'Europe', acv: 640000, risk: 'Critical', owner: 'Sam', action: 'Escalate review' },
    { account: 'Larkspur', region: 'Americas', acv: 960000, risk: 'High', owner: 'Alex', action: 'Confirm scope' },
    { account: 'Northwind', region: 'Americas', acv: 575000, risk: 'Moderate', owner: 'Robin', action: 'Verify timeline' },
    { account: 'Silverpine', region: 'Asia Pacific', acv: 445000, risk: 'Low', owner: 'Cameron', action: 'Prepare quote' },
    { account: 'Beacon', region: 'Europe', acv: 380000, risk: 'Low', owner: 'Jordan', action: 'Schedule call' },
    { account: 'Wildwood', region: 'Americas', acv: 200000, risk: 'Low', owner: 'Casey', action: 'Issue terms' }
]
export const priority = renewals.filter(({ risk }) => ['High', 'Critical'].includes(risk))
export const sum = (rows) => rows.reduce((total, { acv }) => total + acv, 0)
export const dollars = (value) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 3 })
        .format(value)
        .toLowerCase()
export const question = 'Which renewals are high or critical in the next 30 days, and who owns the next step?'

export const curl = `curl -s "http://localhost:43117/api/v1/prediction/$CUTTLELY_FLOW_ID" \\
  -H "Authorization: Bearer $CUTTLELY_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"question": "${question}"}' \\
  | jq '{text, agents: [.agents[] | {name, task}]}'`

export const answer = JSON.stringify(
    {
        text:
            `${priority.length} renewals worth ${dollars(sum(priority))}. ` +
            priority
                .map(({ account, acv, owner, action }) => `${account} (${dollars(acv)}) — ${owner} to ${action.toLowerCase()}.`)
                .join(' '),
        agents: [
            { name: 'pipeline', task: 'Find high and critical renewals due in the next 30 days and total their ACV.' },
            { name: 'accounts', task: 'Check the owner and next step on each flagged renewal.' }
        ]
    },
    null,
    4
)
