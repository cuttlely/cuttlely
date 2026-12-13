// Recorded bakery walkthrough. The response shows the selected fields from jq.
export const curl = `curl -s "http://localhost:43117/api/v1/prediction/$CUTTLELY_FLOW_ID" \\
  -H "Authorization: Bearer $CUTTLELY_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"question": "How much are two croissants and a sourdough loaf, and can I pick them up on Monday?"}' \\
  | jq '{text, agents: [.agents[] | {name, task}]}'`

export const answer = `{
    "text": "Two croissants and a sourdough loaf cost $14.00. However, you cannot pick them up on Monday because the bakery is closed; pick up is possible Tuesday to Sunday from 7:00 to 15:00.",
    "agents": [
        { "name": "baker", "task": "How much are two croissants and a sourdough loaf?" },
        { "name": "orders", "task": "Can I pick up two croissants and a sourdough loaf on Monday?" }
    ]
}`
