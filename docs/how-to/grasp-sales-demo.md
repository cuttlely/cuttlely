# Import the GRASP sales dashboard

GRASP is **Agentic Business Intelligence — Where intelligence becomes insight.** This example recreates **Sales overview**, a standalone SQL training dashboard with four key metrics, **Open pipeline**, **YTD booked ACV**, **Deals in motion**, **Realized retention %**, plus **Pipeline composition** and **Booked ACV trajectory**.

Dashflows is available by default and respects the instance setting and team permissions. SQL dataset testing also needs **Pinned queries**, which is off by default: ask the designated instance operator to enable it in Server Settings, or configure `CUTTLELY_PINNED_QUERIES=1` at the host. See [Turn the flag on](./pinned-queries.md#turn-the-flag-on). This exercise needs dashboard design and SQL dataset author permissions, a published harness with an approved PostgreSQL dataset connection, and a separate training database. No model call is needed to import or refresh these cards.

For the six-contract renewal example instead, follow [Check the renewal total](./dashflows-tutorials.md#check-the-renewal-total). To import this SQL layout from the visual canvas, open **My dashboards → Import or use a spreadsheet**.

## Pick the sample data connection

1. Download [the layout](../../samples/dashflows/sales-overview.layout.json), [the setup recipe](../../samples/dashflows/sales-overview.setup.json) and [the SQL fixture](../../samples/dashflows/sales-overview.sql).
2. Have the training database owner run the SQL fixture once. It creates `public.grasp_sales_demo` with 15 synthetic summary observations. It contains no customer records. Connect a harness's **Analyst** node to that training database using a credential you select locally. Allow only `public.grasp_sales_demo`, enable SQL dataset authoring on that node and publish the harness. See [Reusable SQL datasets](./dashflows.md#reusable-sql-datasets).
3. Open **Grasp → SQL datasets**, choose that harness and confirm its approved connection appears. Keep its harness name and connection node ID for the import below. The connection ID appears in `GET /api/v1/dashflows/datasets/<harness>`; it is the `nodeId` under `connections`.

The layout uses the existing `cuttlely.dashflow-layout.v1` format. The companion recipe supplies SQL and display bindings, with no credential IDs, connection URLs or verification stamps. Each query must be tested on your chosen connection before the server will import the layout.

## Import and open

You can test and save the datasets in Grasp, then use [Import layout](./dashflows.md#teams-personal-drafts-and-portable-layouts) to bind the cards in the editor. The API helper below prepares the six datasets and binds the sample layout in one pass. Saving SQL datasets is limited to three requests per minute, so the helper waits and retries when it reaches that limit. After reviewing the downloaded files, run the helper in the browser developer console on your signed-in Cuttlely page. It uses your current session. Replace the two placeholders with the harness and approved connection node ID you chose above.

```javascript
const harness = 'YOUR_HARNESS'
const nodeId = 'YOUR_APPROVED_CONNECTION_NODE_ID'
const chooseJson = () =>
    new Promise((resolve, reject) => {
        const input = document.createElement('input')
        input.type = 'file'
        input.accept = '.json'
        input.onchange = async () => {
            try {
                resolve(JSON.parse(await input.files[0].text()))
            } catch (error) {
                reject(error)
            }
        }
        input.oncancel = () => reject(new Error('File selection cancelled'))
        input.click()
    })
const api = async (path, body) => {
    let response
    do {
        response = await fetch('/api/v1/dashflows' + path, {
            method: body === undefined ? 'GET' : 'POST',
            headers: { 'Content-Type': 'application/json', 'x-request-from': 'internal' },
            ...(body === undefined ? {} : { body: JSON.stringify(body) })
        })
        if (response.status === 429) {
            const seconds = Number(response.headers.get('Retry-After')) || 60
            console.log('Waiting for dataset save budget:', seconds, 'seconds')
            await new Promise((resolve) => setTimeout(resolve, seconds * 1000 + 1000))
        }
    } while (response.status === 429)
    if (!response.ok) throw new Error(await response.text())
    return response.json()
}
```

Choose `sales-overview.layout.json` for the first picker, then `sales-overview.setup.json` for the second:

```javascript
const template = await chooseJson()
const setup = await chooseJson()
const saved = []
for (const dataset of setup.datasets) {
    saved.push(
        await api('/datasets/' + encodeURIComponent(harness) + '/save', {
            ...dataset,
            nodeId
        })
    )
}
const { sources } = await api('/sources/' + encodeURIComponent(harness))
const bindings = setup.bindings.map((binding, index) => {
    const dataset = saved[index]
    const id = 'ds_' + dataset.datasetId.replaceAll('-', '') + '_v' + dataset.version
    const source = sources.find((source) => source.key === 'dataset_' + id + ':0:' + id)
    if (!source) throw new Error('Tested dataset missing: ' + dataset.title)
    return { ...binding, source: source.key }
})
const dashboard = await api('/from-template', { template, harness, bindings })
await api('/' + dashboard.id + '/refresh', {})
console.log('Open Grasp → Dashflows → Sales overview', dashboard.id)
```

The server creates an **on-demand personal draft**. Open **Grasp → Open Dashflows** (classic sidebar: **Dashflows**), then **Sales overview**. Wait for refresh to finish and select **View dashboard** if the canvas is open. Rerunning the import creates another personal draft and new dataset versions with new IDs.

## What to look for

| Panel                 | Expected synthetic result                                  |
| --------------------- | ---------------------------------------------------------- |
| Open pipeline         | 48,624,000 (display $48.6m)                                |
| YTD booked ACV        | 71,839,351 (display $71.8m)                                |
| Deals in motion       | 1,285                                                      |
| Realized retention %  | 77.96%                                                     |
| Pipeline composition  | Renewal 670; New business 380; Expansion 235               |
| Booked ACV trajectory | Eight calendar-quarter points from 2025 Q1 through 2026 Q4 |

Select **Inspect evidence** on a metric or chart mark to see its typed SQL result and source. These are illustrative summary observations, so there is no underlying customer or deal watchlist. The quarterly series is a separate illustration and does not reconcile to the YTD metric. The ACV widgets use the dashboard's existing dollar presentation; the synthetic values do not represent converted customer amounts. The screenshot's pipeline date/region selector belongs to its prepared-source preset; this fixed-data layout has no range selector.

Refresh runs the tested SQL; opening the saved dashboard reads its stored snapshot. To use real data later, author and test new datasets with the intended cohort and fields, then bind a fresh copy of the layout. [Dashflows](./dashflows.md) covers operating limits and team publication.
