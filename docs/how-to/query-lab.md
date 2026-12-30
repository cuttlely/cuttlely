# Query Lab

Open **Build → Harness · Agent Team** in Classic or **Studio → Harness · Agent Team** in New UI. Open a saved team’s canvas. To try the steps below, use a specialist with a working, read-only PostgreSQL connection. If you still need to connect the specialist, follow the [Analyst quickstart](./analyst.md#quick-start) first.

Your workspace role needs `chatflows:view` and `chatflows:update` to work in Query Lab, `chatflows:config` to enable Query Lab, and `credentials:view` to browse the catalog.

This guide uses the Cuttlely 2.7.3 interface. On 2.7.2, use the [Cuttlely 2.7.2 Query Lab guide](https://github.com/cuttlely/cuttlely/blob/v2.7.2/docs/how-to/query-lab.md).

<a id="configuring-query-lab-beta"></a>

## Configuring Query Lab

1. If Query Lab is off, select **Set up Query Lab** and turn on **Enable Query Lab**. If the harness has a saved model override and you want to resume it, select **Save and enable** under **Harness model override**. If there’s no saved override, choose **Enable without AI** to browse and choose tables without sending anything to a model. Then close settings.
2. Select **Query Lab** beside **Canvas**. Under **Specialists**, select the specialist wired to your database. In **Chief of Staff Harness**, this is **analyst**. Its connection appears under **Databases**.

See the [setup options](../reference/query-lab.md#opt-in-requirements) for an assistant or other data sources.

## Mapping relations per specialist

1. Once the catalog loads, choose which tables or views the specialist may read. Keep at least one checked to let the specialist run ad hoc SQL in CHROMATA. This list is the specialist’s **scope**. If the specialist shows **Set on Canvas** and the tables or views you want are already checked, clear and reselect one of them before reviewing. This stages a Query Lab mapping with the same scope.
2. Select **Review changes** and check the plan. If the review passes, select **Apply changes** to update the canvas.
3. Select **Save** to keep the changes. For a saved draft, see [how to test and publish the scope](../reference/query-lab.md#verifying-mapped-scopes-with-qa). Query Lab shows when **Save** updates Live directly.

**Using saved tables** means the specialist uses the saved table list on its connected database node. See [scope enforcement](../reference/query-lab.md#review-changes-scope-inheritance-shared-nodes-and-saving) for shared connections, bulk selection and blocking all tables, or [exit and recovery behavior](../reference/query-lab.md#navigating-backing-out-and-cancelling) to undo or leave.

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
