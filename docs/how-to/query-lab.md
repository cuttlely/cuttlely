# Query Lab

Open **Build → Harness · Agent Team** in Classic or **Studio → Harness · Agent Team** in New UI. Open a saved team’s canvas. Query Lab lets you choose the tables each specialist can read. You need permission to update the team.

<a id="configuring-query-lab-beta"></a>

## Configuring Query Lab

1. On **Canvas**, connect a database node with a dedicated read-only credential to a **Harness Specialist**. For **Postgres (MCP)**, select **Run SQL queries (QUERY)** under **Tools it can use**. If the team is new, save it before opening Query Lab.
2. Select **Set up Query Lab**, or open **Settings → Configuration → Advanced → Query Lab**. Turn on **Enable Query Lab** and choose **Enable without AI**. You can browse and choose tables without sending anything to a model.
3. Close settings and select **Query Lab** beside **Canvas**. Under **Specialists** in the left panel, select the specialist wired to your database. In **Chief of Staff Harness**, choose **analyst**. Query Lab opens the connected database under **Databases**. Select **Refresh** there if you need to reload the catalog. [Choose an assistant or connect another source](../reference/query-lab.md#opt-in-requirements) for other setup options.

## Mapping relations per specialist

1. Tick the tables or views the selected specialist may read. This list is its **scope**. **Using saved tables** means the specialist is using the table list on the connected database node. Use **Select all shown** or **Unselect shown** to change the visible list together.
2. Select **Review changes**, check the plan, then select **Apply changes**. The checkboxes stage edits, and Apply updates the canvas.
3. Select **Save** to keep the changes. Switch to **Canvas** and open **Chat** to try a question about a table you selected and one about a table you left out. If the header shows a draft, select **Publish** when the scope is ready for Live. Query Lab tells you when Save updates Live directly.

To deny access to every table, select **Block all tables** before reviewing changes. If no tables are checked, tick one to enable the button, then select **Block all tables** before applying anything. Review, apply and save the empty scope. An older unmanaged connection with an empty list can still read all tables its login can access.

Use **Reset selection** to restore the last applied table list. Use Query Lab’s **Cancel** to exit and review any unsaved edits. See [shared nodes and scope enforcement](../reference/query-lab.md#review-changes-scope-inheritance-shared-nodes-and-saving) or [exit and recovery behavior](../reference/query-lab.md#navigating-backing-out-and-cancelling).

For approved metrics and joins, see [semantic contracts](../reference/query-lab.md#semantic-contracts-optional). Table access stays in the specialist scope.

## Video tutorials and usage guides

These recordings use Cuttlely 2.6 and a fictional PostgreSQL sample shop. The current labels are in the steps above.

-   [Enable Query Lab and inspect a live catalog](#query-lab-setup-video) (53 s).
-   [Map relations and split specialist scopes](#mapping-and-scope-video) (47 s).
-   [Request bounded suggestions and try scoped Q&A](#requesting-bounded-model-suggestions) (48 s).
-   [Turn published scopes into Dashflows](#using-mapped-scopes-with-pinned-queries-and-dashflows) (36 s).

### Query Lab setup video

<figure class="cl-doc-video">
  <video controls playsinline preload="metadata" width="1280" height="720" poster="/media/query-lab/beta-and-catalog.webp?v=e9e563af" aria-label="Query Lab setup and catalog walkthrough">
    <source src="/media/query-lab/beta-and-catalog.mp4?v=a875d491" type="video/mp4" />
    <track kind="captions" src="/media/query-lab/beta-and-catalog.vtt?v=fa02a758" srclang="en" label="English" />
  </video>
  <figcaption>Query Lab setup and catalog walkthrough (53 s, sample data) · <a href="https://cuttlely.com/media/query-lab/beta-and-catalog.mp4?v=a875d491">Open video</a> · <a href="https://cuttlely.com/media/query-lab/beta-and-catalog.vtt?v=fa02a758">English captions</a></figcaption>
</figure>

### Mapping and scope video

<figure class="cl-doc-video">
  <video controls playsinline preload="metadata" width="1280" height="720" poster="/media/query-lab/mapping-and-scope.webp?v=8b8c2a2e" aria-label="Query Lab: Mapping &amp; Scope walkthrough">
    <source src="/media/query-lab/mapping-and-scope.mp4?v=4fe96857" type="video/mp4" />
    <track kind="captions" src="/media/query-lab/mapping-and-scope.vtt?v=b2b04012" srclang="en" label="English" />
  </video>
  <figcaption>Query Lab: Mapping &amp; Scope walkthrough (47 s, sample data) · <a href="https://cuttlely.com/media/query-lab/mapping-and-scope.mp4?v=4fe96857">Open video</a> · <a href="https://cuttlely.com/media/query-lab/mapping-and-scope.vtt?v=b2b04012">English captions</a></figcaption>
</figure>

### Requesting bounded model suggestions

<figure class="cl-doc-video">
  <video controls playsinline preload="metadata" width="1280" height="720" poster="/media/query-lab/suggestions-and-qa.webp?v=20d3caeb" aria-label="Query Lab: Suggestions &amp; Q&amp;A walkthrough">
    <source src="/media/query-lab/suggestions-and-qa.mp4?v=ecb22eda" type="video/mp4" />
    <track kind="captions" src="/media/query-lab/suggestions-and-qa.vtt?v=d77aa5f9" srclang="en" label="English" />
  </video>
  <figcaption>Query Lab: Suggestions &amp; Q&amp;A walkthrough (48 s, sample data) · <a href="https://cuttlely.com/media/query-lab/suggestions-and-qa.mp4?v=ecb22eda">Open video</a> · <a href="https://cuttlely.com/media/query-lab/suggestions-and-qa.vtt?v=d77aa5f9">English captions</a></figcaption>
</figure>

[Read the steps](../reference/query-lab.md#requesting-bounded-model-suggestions).

### Using mapped scopes with pinned queries and Dashflows

<figure class="cl-doc-video">
  <video controls playsinline preload="metadata" width="1280" height="720" poster="/media/query-lab/dashflows-from-scope.webp?v=44fd44bf" aria-label="Query Lab: Grasp Dashflows walkthrough">
    <source src="/media/query-lab/dashflows-from-scope.mp4?v=a3fd4bbd" type="video/mp4" />
    <track kind="captions" src="/media/query-lab/dashflows-from-scope.vtt?v=bffe54d8" srclang="en" label="English" />
  </video>
  <figcaption>Query Lab: Grasp Dashflows walkthrough (36 s, sample data) · <a href="https://cuttlely.com/media/query-lab/dashflows-from-scope.mp4?v=a3fd4bbd">Open video</a> · <a href="https://cuttlely.com/media/query-lab/dashflows-from-scope.vtt?v=bffe54d8">English captions</a></figcaption>
</figure>

[Read the steps](../reference/query-lab.md#using-mapped-scopes-with-pinned-queries-and-dashflows).

## Test a revenue total

Three orders came in for $11, $12 and $12. A dashboard shows $23. Both $12 orders are real. How can you catch the mistake before sharing the dashboard?

| Order | Net amount | Running total |
| ----- | ---------: | ------------: |
| 01    |        $11 |           $11 |
| 02    |        $12 |           $23 |
| 03    |        $12 |       **$35** |

**Try it without a database.** On the [homepage example](https://cuttlely.com/#query-lab), switch from **Unique amounts** to **Every order**. Watch which order comes back. The example uses fixed sample values.

**Reproduce it in Studio.** Use a disposable PostgreSQL database with a separate read-only credential. Have the database owner create this sample view in a fresh test database and give the reader access to the schema and view. Run setup in the database administration tool. Query Lab cannot create a view.

```sql
CREATE SCHEMA fixture;
CREATE VIEW fixture.orders (order_id, net) AS
VALUES (1, 11::numeric), (2, 12::numeric), (3, 12::numeric);
```

1. [Enable Query Lab](#configuring-query-lab), refresh the catalog and map only `fixture.orders` to a test specialist. Review, apply and save the table selection.
2. On **Canvas**, test and save the [pinned query](./pinned-queries.md) below, then save the harness. The query passes its execution test with a result of 23 because `DISTINCT` removes a repeated amount.

```sql
SELECT SUM(DISTINCT net) AS net FROM fixture.orders LIMIT 10
```

3. In Query Lab, turn on **Enable semantic contracts** and choose **Add metric**. Set **Metric label** to `Net revenue` and **Metric ID** to `net-revenue`. Describe the metric as the sum of net amounts across all orders. Use the connected specialist ID and PostgreSQL connection alias. Enter the schema `fixture` and relation `orders`. Use `SUM(net)` for **Expression**, `order_id` for **Grain entity keys**, and `USD` for **Unit**. Set the null policy to exclude null amounts and leave filters and joins empty. Set the **Owner ID**, then select **Validate** and **Save draft**.
4. Enable **Check expected results** and **Show approved metric sources**. [Add the expected result](#check-the-rows-a-saved-query-returns) using the linked example and the real node and pin IDs. Save the contract draft, refresh the catalog, then review and approve the contract. Run the case and check the result for one missing and one extra row.
5. Change the saved statement to `SELECT SUM(net) AS net FROM fixture.orders LIMIT 10`. Retest the pin, save the harness and review any changed approval evidence before rerunning the same case. The expected result is the decimal string `"35"`.
6. [Inspect the evidence](#trace-a-metric-to-its-sources) for the corrected pin. The view uses literal values, so the source ends at `fixture.orders`. On real tables, also check refunds, missing amounts and date boundaries before trusting the metric for reporting.

Keep the example in a test harness. Use synthetic rows in contracts because approved revisions retain the examples.

## Query Lab reference

-   <a id="opt-in-requirements"></a>[Opt-in requirements](../reference/query-lab.md#opt-in-requirements)
-   <a id="turning-query-lab-off-and-back-on"></a>[Turning Query Lab off and back on](../reference/query-lab.md#turning-query-lab-off-and-back-on)
-   <a id="semantic-contracts-optional"></a>[Semantic contracts (optional)](../reference/query-lab.md#semantic-contracts-optional)
-   <a id="compare-saved-queries-with-an-approved-revision"></a>[Compare saved queries with an approved revision](../reference/query-lab.md#compare-saved-queries-with-an-approved-revision)
-   <a id="check-the-rows-a-saved-query-returns"></a>[Check the rows a saved query returns](../reference/query-lab.md#check-the-rows-a-saved-query-returns)
-   <a id="trace-a-metric-to-its-sources"></a>[Trace a metric to its sources](../reference/query-lab.md#trace-a-metric-to-its-sources)
-   <a id="review-changes-from-the-terminal"></a>[Review changes from the terminal](../reference/query-lab.md#review-changes-from-the-terminal)
-   <a id="connect-snowflake-or-salesforce"></a>
    <a id="connect-snowflake-salesforce-bigquery-or-databricks"></a>[Connect Snowflake, Salesforce, BigQuery or Databricks](../reference/query-lab.md#connect-snowflake-salesforce-bigquery-or-databricks)
-   <a id="inspecting-a-live-catalog"></a>[Inspecting a live catalog](../reference/query-lab.md#inspecting-a-live-catalog)
-   <a id="review-changes-scope-inheritance-shared-nodes-and-saving"></a>[Review changes, scope inheritance, shared nodes, and saving](../reference/query-lab.md#review-changes-scope-inheritance-shared-nodes-and-saving)
-   <a id="verifying-mapped-scopes-with-qa"></a>[Verifying mapped scopes with Q&A](../reference/query-lab.md#verifying-mapped-scopes-with-qa)
-   <a id="navigating-backing-out-and-cancelling"></a>[Navigating, backing out, and cancelling](../reference/query-lab.md#navigating-backing-out-and-cancelling)
-   <a id="troubleshooting"></a>[Troubleshooting](../reference/query-lab.md#troubleshooting)
