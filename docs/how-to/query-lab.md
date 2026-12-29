# Query Lab

Open **Build → Harness · Agent Team** in Classic or **Studio → Harness · Agent Team** in New UI. Open a saved team’s canvas. Query Lab lets you choose the tables each specialist can read. You need permission to update the team.

<a id="configuring-query-lab-beta"></a>

## Configuring Query Lab

1. On **Canvas**, connect a database node with a dedicated read-only credential to a **Harness Specialist**. For **Postgres (MCP)**, select **Run SQL queries (QUERY)** under **Tools it can use** (**Available Actions** on Classic cards). If the team is new, save it before opening Query Lab.
2. Select **Set up Query Lab**, or open **Settings → Configuration → Advanced → Query Lab**. Turn on **Enable Query Lab** and choose **Enable without AI**. You can browse and choose tables without sending anything to a model.
3. Close settings and select **Query Lab** beside **Canvas**. Under **Specialists** in the left panel, select the specialist wired to your database. In **Chief of Staff Harness**, choose **analyst**. Query Lab opens the connected database under **Databases**. Select **Refresh** there if you need to reload the catalog. [Choose an assistant or connect another source](../reference/query-lab.md#opt-in-requirements) for other setup options.

## Mapping relations per specialist

1. Tick the tables or views the selected specialist may read. This list is its **scope**. **Using saved tables** means the specialist is using the table list on the connected database node. Use **Select all shown** or **Unselect shown** to change the visible list together.
2. Select **Review changes**, check the plan, then select **Apply changes**. The checkboxes stage edits, and Apply updates the canvas.
3. Select **Save** to keep the changes. Switch to **Canvas** and open **Chat** to try a question about a table you selected and one about a table you left out. If the header shows a draft, select **Publish** when the scope is ready for Live. Query Lab tells you when Save updates Live directly.

For ad hoc SQL in CHROMATA, save at least one table or view. To deny access to every table, select **Block all tables** before reviewing changes. If no tables are checked, tick one to enable the button, then select **Block all tables** before applying anything. Review, apply and save the empty scope. See [how an empty selection behaves](../reference/analyst.md#pick-the-tables-and-views-the-analyst-sees).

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

## Query Lab reference

-   <a id="test-a-revenue-total"></a>[Test a revenue total](../reference/query-lab.md#test-a-revenue-total)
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
