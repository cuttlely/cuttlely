# Query Lab reference

Use this reference to set up other data sources, review scope changes and define and verify a semantic contract. [Choose tables for a specialist](../how-to/query-lab.md) for the basic workflow.

Query Lab is an opt-in mode inside Harness Studio, beside **Canvas**. It helps harness builders inspect PostgreSQL, Snowflake, Salesforce, BigQuery and Databricks catalogs, choose tables, partitioned tables, views, and materialized views for each specialist, and request bounded model suggestions before applying changes to the harness graph.

## Opt-in requirements

Open Query Lab on a saved team with at least one specialist. Query Lab only creates a specialist when you ask it to.

Query Lab starts off on each team. View-only users can open the harness. See the [Query Lab guide](../how-to/query-lab.md) for the permissions to configure and use Query Lab. In [Harness Configuration](../how-to/query-lab.md#configuring-query-lab), choose **Enable without AI** when there is no saved model override and you want to browse the catalog or edit scopes and contracts manually. To resume a saved override, select **Save and enable** under **Harness model override**. Suggestions and **Propose** require an assistant. **Use workspace assistant** appears after the owner [sets the default in Server Settings](../how-to/server-settings.md#query-lab-assistant). A workspace assistant does not replace an existing harness model or grant access to tables.

On a saved team, you can also reach these settings through **Settings → Configuration → Advanced → Query Lab**.

If this harness needs a separate model, open **Advanced · Use a different model for this harness**. Select the provider, a compatible credential and the model, then **Test model** and **Save and enable**. Existing overrides stay in place unless you explicitly replace them.

For a single chart using a PostgreSQL login, you can [start directly in Dashflows](../how-to/dashflows.md#build-from-postgresql). Start in Query Lab when you need a reusable specialist scope.

### Turning Query Lab off and back on

Turning **Enable Query Lab** off hides the workbench and preserves saved scopes and the assistant choice. Turn it back on and choose the previous mode to resume. **Remove Query Lab settings** or **Clear saved model settings** removes the harness setting. Shared credentials and the workspace default stay intact.

## Semantic contracts (optional)

A semantic contract is a small, versioned document for one harness. It records business terms, approved metrics with grain, allowed joins with keys, an owner, and the specialists permitted to use each item. `analystRules` is not the contract.

Contracts stay off unless **Query Lab** is enabled **and** you turn on **Enable semantic contracts** in the Query Lab workbench. An absent setting behaves as off. Existing harnesses have no active contract. Turning Query Lab off or clearing its saved model settings switches contract activation off; stored drafts remain, and you must opt in again to use them.

1. Open **Query Lab** and turn on **Enable semantic contracts**.
2. Edit the draft: terms, metrics (expression, filters, grain, unit, null policy) and joins (keys, types, cardinality). Every item needs an explicit specialist ID list. Wildcards and display names are not accepted.
3. Select **Validate**, then **Save draft**. A saved draft is not live.
4. With an assistant enabled, **Propose** asks the configured Query Lab model for a draft. Include the relation, column names, grain and calculation in the prompt. The model receives the prompt, owner ID, specialist IDs, connected aliases and dialects. A valid proposal replaces the unapproved draft and retains its test cases. Only a person can approve it. If the draft has unsaved edits, Propose asks to **Save draft**, **Discard** or **Cancel** first.
5. Refresh the Query Lab catalog, review the human-readable diff with before and after values, owner, definitions, grain, keys and item access, then select **Approve**. Only a signed-in person with harness configuration access can approve. API keys, CLI automation and model output cannot approve. Approval checks the reviewed graph revision, credential revisions, catalog identity, and that metric expressions and filters name catalog columns.
6. Editing an approved contract creates a new draft. The previous approved revision stays active until a person approves the new draft. **Deactivate** clears the active pointer and keeps history. If the draft has unsaved edits, Deactivate, switching **Enable semantic contracts** off or on, and leaving the harness ask to **Save draft**, **Discard** or **Cancel** first.

The owner maintains definitions and item access. Changing the owner requires a new reviewed revision. Catalog references that cannot be verified stay editable and must be resolved before approval. Editing a saved PostgreSQL credential, or reviewing a catalog whose fingerprint changed, marks the current approval stale. Refreshing an unchanged catalog does not. Leaving the harness with an unsaved contract draft asks to **Save draft**, **Discard** or **Cancel**. Approval does not grant database access and does not change specialist relation scopes.

### Compare saved queries with an approved revision

Save the harness, open **Query Lab → Semantic contract**, and turn on **Compare saved queries and draft chat SQL with the approved revision**. Expand the review count. Each entry identifies the saved PostgreSQL query, the connected specialist and the connection. Review warnings first. The same query can match for one specialist and need review for another.

For example, suppose the approved metric uses `SUM(orders.acv)` from `sales.orders` with the filter `orders.stage = 'Won'`. A saved query that sums every stage needs review. Check the filter, then update the query or have the owner review a new definition. Reopen Query Lab after saving. If approval is stale, refresh the catalog and review the changed sources before approving again.

The comparison recognizes simple schema-qualified SELECTs with the declared dimensions, metric expression, filters and grouping, and at most one permitted join in the declared order. It compares the join type and key pairs. Equivalent rewrites, aliases on tables, comments, parameters, more complex SQL and ambiguous definitions can require manual review. A report covers up to 250 query and specialist pairs, with a separate limit on comparison work. An incomplete report is labeled.

This comparison reads saved definitions only. It never runs SQL, examines rows, blocks a query or replaces testing.

With this switch on, an authorized editor using native draft chat can also see a review warning beside the answer. Query Lab checks up to 16 successful ad hoc PostgreSQL reads against the approved draft graph. The comparison stays in the process. A warning identifies the specialist and revision. It never includes the statement or results. If a check is unavailable or the scope changes during the answer, no finding is shown. No warning does not prove a match. A structural match cannot establish correct totals, grain, null handling or business meaning.

### Check the rows a saved query returns

Use a repeatable, synthetic fixture in a separate test database. An expected result becomes part of the versioned contract and can be read by reviewers and exported. Keep customer data and secrets out of both the inputs and expected rows.

1. Save and test a PostgreSQL pinned query. Choose an explicit row limit higher than the fixture size. For example, a fixture with three orders worth 11, 12 and 12 should return one row from `SELECT SUM(net) AS net FROM fixture.orders LIMIT 10`.
2. Enable **Check expected results**. In draft mode, open **Edit expected results**. Replace the IDs below with the metric, specialist node and pin IDs from this harness. Use the pin ID, not the query name. Supply only declared, nonsecure parameters. Queries requiring secure inputs cannot be evaluated here.

```json
[
    {
        "id": "total-three-orders",
        "metricId": "net-revenue",
        "specialistId": "harnessSpecialist_0",
        "pinId": "pin-1",
        "sampleValues": {},
        "rows": [{ "net": "35" }]
    }
]
```

3. Select **Apply to draft**, save the draft, validate and review it. Refresh source metadata if requested. A person must approve the revision before a case can run.
4. Select **Run total-three-orders** for that revision. This action executes the existing tested statement read-only. It requires access to the harness configuration and credential. The response contains comparison counts and status. It does not return the database rows.

Row order and object key order are ignored. Duplicates, types and missing fields matter. In the example, PostgreSQL returns the sum as a decimal string. The number `35` would differ from `"35"`. Use `"rows": []` to expect no records. A contract can include up to 50 cases with up to 100 expected rows each.

A different result shows counts of missing and extra rows. An inconclusive result may have been capped, incomplete or unsupported. If a warning says only the fixture matched, check the SQL against the approved metric and join definition separately. A matching example cannot establish that every input produces the right answer.

### Trace a metric to its sources

Turn on **Show approved metric sources** before approving a revision. The contract records the supporting relations. Where PostgreSQL exposes complete dependencies, a view can expand to its base tables. Otherwise the view remains the source. Base relation names require credential visibility.

For an exact, verified PostgreSQL pin, inspect the source of a card on a private Dashflow. Eligible draft test chats show evidence next to the answer. Signed-in named Harness responses also carry `answerLineage` in JSON or the event stream. The reference links the pin to the current approved revision and metric. It does not certify every sentence in an answer. Public links, API-key responses, replays and external-worker runs receive no added answer evidence. Stored snapshots and published dashboard files are unchanged.

Missing evidence can mean the source, credential, query, test stamp or revision changed, a catalog observation expired, or the SQL could not be matched. Refresh the catalog and recheck the pin and approval. A source change during a run requires a fresh comparison.

### Review changes from the terminal

Use the [CLI contract review workflow](../how-to/developer-cli.md#review-a-query-lab-contract-in-git) to export a private harness draft, diff its metric definitions and synthetic cases, and apply the reviewed file. The file includes saved scope mappings for review. A separately authorized writer can remove relations from a managed draft. Use Studio for new access, scope splits and retesting. CLI apply saves a draft and leaves approval and publishing to a person.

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

1. [Enable Query Lab](../how-to/query-lab.md#configuring-query-lab), refresh the catalog and select only `fixture.orders` for a test specialist. If the view is already checked, clear and reselect it to stage the mapping. In 2.7.3, select **Review changes**, **Apply changes**, then **Save**. In 2.7.2, select **1. Preview sync**, **2. Apply mapping changes**, then **3. Save harness**.
2. On **Canvas**, test and save the [pinned query](../how-to/pinned-queries.md) below, then save the harness. The query passes its execution test with a result of 23 because `DISTINCT` removes a repeated amount.

```sql
SELECT SUM(DISTINCT net) AS net FROM fixture.orders LIMIT 10
```

3. In Query Lab, turn on **Enable semantic contracts** and choose **Add metric**. Set **Metric label** to `Net revenue` and **Metric ID** to `net-revenue`. Describe the metric as the sum of net amounts across all orders. Use the connected specialist ID and PostgreSQL connection alias. Enter the schema `fixture` and relation `orders`. Use `SUM(net)` for **Expression**, `order_id` for **Grain entity keys**, and `USD` for **Unit**. Set the null policy to exclude null amounts and leave filters and joins empty. Set the **Owner ID**, then select **Validate** and **Save draft**.
4. Enable **Check expected results** and **Show approved metric sources**. [Add the expected result](#check-the-rows-a-saved-query-returns) using the linked example and the real node and pin IDs. Save the contract draft, refresh the catalog, then review and approve the contract. Run the case and check the result for one missing and one extra row.
5. Change the saved statement to `SELECT SUM(net) AS net FROM fixture.orders LIMIT 10`. Retest the pin, save the harness and review any changed approval evidence before rerunning the same case. The expected result is the decimal string `"35"`.
6. [Inspect the evidence](#trace-a-metric-to-its-sources) for the corrected pin. The view uses literal values, so the source ends at `fixture.orders`. On real tables, also check refunds, missing amounts and date boundaries before trusting the metric for reporting.

Keep the example in a test harness. Use synthetic rows in contracts because approved revisions retain the examples.

<a id="connect-snowflake-or-salesforce"></a>

## Connect Snowflake, Salesforce, BigQuery or Databricks

Use a separate specialist for each source. Add a **Snowflake · Query Lab**, **Salesforce · Query Lab**, **BigQuery · Query Lab** or **Databricks · Query Lab** tool and attach its workspace credential. Use a read-only role or integration user with access only to the data that specialist may read.

| Source     | Credential settings                                                                                                                                                           | Example selection  |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| Snowflake  | Account identifier such as `org-account`, database, warehouse, optional role and an OAuth access token                                                                        | `SALES.ORDERS`     |
| BigQuery   | Explicit project ID, up to 20 allowed datasets separated by commas, location and a service-account JSON key saved in the encrypted credential store                           | `sales.orders`     |
| Databricks | Workspace host, SQL warehouse ID, catalog, 1 to 20 allowed schemas separated by commas, service-principal client ID and client secret saved in the encrypted credential store | `sales.orders`     |
| Salesforce | My Domain prefix such as `company` for `company.my.salesforce.com`, up to 20 approved object API names separated by commas and an OAuth access token                          | `sfdc.Opportunity` |

1. Keep **Read selected fields** selected. Open Query Lab, refresh the catalog and select the relations for the connected specialist.
2. In 2.7.3, select **Review changes**, **Apply changes**, then **Save**. In 2.7.2, select **1. Preview sync**, **2. Apply mapping changes**, then **3. Save harness**. An empty mapping grants no reads. After rotating a credential, refresh and reapply the selection.
3. Ask the specialist which fields are available on the selected relation, then request a few specific fields. The tool can describe one relation or request up to 50 fields and 100 rows. Capped samples cannot establish business totals. A provider returning a partial page or an unfinished statement produces a retrieval error.
4. For an optional metric, choose the corresponding connection alias. Use the exact field name from the catalog or a single aggregate such as `SUM(Amount)`. Remote definitions support one relation and no filters. Salesforce, BigQuery and Databricks joins are unavailable. The specialist receives a structured field selection. It cannot submit arbitrary SQL or SOQL.

BigQuery requires an explicit project, dataset selection and location on its credential; missing configuration refuses the read. Catalog discovery visits only those datasets and never lists projects or datasets. Give the service account read-only access to those datasets and permission to create query jobs in the configured project. The JSON key uses a password field and is never included in catalog or tool output.

BigQuery reads only selected relations through structured projections, with at most 50 fields and 100 rows. Set **Scan-byte budget** on the credential: the default is 100,000,000 bytes per query and the maximum is 10,000,000,000. Every query uses that budget and the configured location. If the budget is exceeded, select fewer fields, lower the row limit, or raise the budget on the credential. A row limit alone does not bound the scan.

BigQuery tests use mocked HTTP. A live BigQuery check is outstanding.

Databricks requires an explicit SQL warehouse, one catalog and 1 to 20 allowed schemas. Enter a bare workspace hostname under `cloud.databricks.com`, `azuredatabricks.net` or `gcp.databricks.com`, with no scheme, port or path. Use a Databricks service principal with access to that warehouse, catalog and those schemas. Its client secret stays in the encrypted credential store and is exchanged for a workspace OAuth token for each read. Discovery reads only the catalog's information-schema tables and columns for the requested allowed schemas; it never lists catalogs, schemas or warehouses. Selections use `schema.table`; the credential fixes the catalog. Tables with unsupported table or column names or unsupported table types are left out of the catalog. Managed and external shallow clones appear as tables. Databricks metadata column positions are read as 0-based and reported as 1-based catalog ordinals.

Databricks projections select at most 50 fields and 100 rows through internally generated read-only statements. Provider row and byte limits, at most 64 result chunks and a shared 8 MB response budget bound each read. Incomplete or inconsistent chunks fail. Permission failures explicitly ask you to check the service principal's warehouse, catalog and schema access. This includes Unity Catalog denials reported as `BAD_REQUEST` with a leading `[INSUFFICIENT_PERMISSIONS]` or `[PERMISSION_DENIED]` marker, and failed statements with SQLSTATE `42501`; provider messages are kept private. A requested schema without visible table metadata also fails as an access error, including an empty schema whose access cannot be confirmed. A schema whose only tables are left out still counts as visible. A read has a 15-second deadline; on timeout or failure after receiving a statement ID, it requests cancellation on a separate one-second deadline. Cancellation is best effort. A stopped or cold warehouse may exceed the read deadline; check that it is running before retrying.

Databricks tests use mocked HTTP. A live Databricks check is outstanding.

The current connectors use the [Snowflake SQL API](https://docs.snowflake.com/en/developer-guide/sql-api/reference) and [Salesforce REST API](https://developer.salesforce.com/docs/atlas.en-us.api_rest.meta/api_rest/resources_query.htm). BigQuery uses the [BigQuery REST API](https://cloud.google.com/bigquery/docs/reference/rest/v2/jobs/query) with a service-account token. Databricks uses the [SQL Statement Execution API](https://docs.databricks.com/api/statement-execution/v1/execute-statement) with workspace OAuth M2M authentication. All four use fixed provider hosts and bounded read-only requests. Advisory checks and expected-result evaluation remain PostgreSQL-only. Pinned-query checks, execution lineage and Dashflow SQL datasets remain PostgreSQL features and do not use Databricks.

## Inspecting a live catalog

These controls describe 2.7.3. In 2.7.2, the **Stored view** filter is labeled **Materialized View**.

Switch to **Query Lab** in the Harness Studio header:

-   **Databases and specialists rail:** lists the harness's supported source nodes and `Harness Specialist` nodes (for example, `sales-summary` and `customer-ops`). Use **Refresh** to reload catalog metadata from the database. Query Lab supports one managed analyst connection per specialist. If a specialist is wired to multiple analyst connections, Query Lab shows a `QL_MULTIPLE_POSTGRES_CONNECTIONS` blocker until the extra connection is moved to a separate specialist.
-   **Relation browser:** filter by schema, keyword search (matching schema, relation name, or comment), and kind chips (**Table**, **Stored view**, **View**), or toggle **Selected only**. Partitioned tables (such as `public.order_events`) are supported and appear under **Table**.
-   **Read-only column inspector:** selecting any row opens the inspector showing column names, types, nullability, comments, primary/unique/foreign keys, and approximate row estimates (`pg_class.reltuples`). Catalog inspection reads metadata only and never runs row sampling, `COUNT(*)`, materialized-view refreshes, or user SQL.

## Review changes, scope inheritance, shared nodes, and saving

This section uses the 2.7.3 labels. In 2.7.2, select **1. Preview sync**, **2. Apply mapping changes**, then **3. Save harness**. The bulk selection buttons are **Select filtered**, **Clear filtered** and **Clear all (deny all)**.

With a catalog open, **Select all shown** checks the displayed relations. **Unselect shown** is available when at least one displayed relation is checked. To deny access to every table, select **Block all tables**. If none are checked, tick one to enable the button, then select **Block all tables** before reviewing and applying the empty scope. See [how an empty selection behaves](./analyst.md#pick-the-tables-and-views-the-analyst-sees).

Before any graph change takes effect, select **Review changes** and review the plan:

-   **Dedicated node:** **Apply changes** writes the checked relation names into the node's `analystRelations`. Clearing all relations sets `analystDenyAll: true` (deny-all) so empty managed selections never fall back to unrestricted access. When `analystDenyAll` is false or absent, it is omitted from serialized guard settings so existing Dashflows dataset fingerprints remain unchanged.
-   **Shared pin-free node with unmapped consumer:** if a shared `PostgreSQL (MCP)` node still has another unmapped consumer, Query Lab clones the node for the managed specialist rather than silently adopting the manual selection.
-   **Shared pin-free node with diverging scopes:** if two specialists share one `PostgreSQL (MCP)` node with different scopes and no saved pinned queries, **Review changes** offers an explicit **Split by scope** confirmation that clones the node and rewires only the listed specialist(s).
-   **Shared node with pinned queries (`409 SHARED_NODE_HAS_PINS`):** if a shared `PostgreSQL (MCP)` node already has saved pinned queries, Query Lab refuses automatic splitting and explains how to separate connections or migrate pins first.
-   **Two-stage save:** **Apply changes** updates the local canvas and marks it dirty (`Applied changes need Save`); **Save** uses the standard Harness Studio save and draft/publish lifecycle. Specialists inherit their mapped scopes at runtime once saved (for Draft testing) and published (for Live traffic). When **Publish instantly** is on or drafts are off, **Save** updates Live directly. **Publish** is enabled when a saved draft is ready to publish. Dashflows SQL datasets can use published tables only from an eligible PostgreSQL source after team-dataset approval. They cannot use Snowflake, Salesforce, BigQuery or Databricks scopes. See the [mapping steps](../how-to/query-lab.md#mapping-relations-per-specialist).

## Requesting bounded model suggestions

1. In the **Suggestion assistant** panel (or drawer on narrow viewports), enter a business question and choose **Suggest for question**, or choose **Suggest for this specialist's role**.
2. The configured model receives a bounded excerpt of catalog metadata, including schema, relation and column names, types, comments and estimated row counts. It also receives which included relations are already selected, the specialist name, and either your question or bounded specialist role text. Role text can include the specialist's routing summary and instructions. The prompt excludes database rows and database credentials. Select **Cancel** to stop an in-flight suggestion request while it is still loading.
3. Proposals arrive unchecked with plain-text rationales, confidence scores, and validated column citations.
4. Choose **Select suggested** (or check individual proposals) and select **Apply to specialist** to stage proposals into local checkboxes (additive by default, with an explicit option to replace all checked relations). Select **Confirm local update** to put those choices in the table list.
5. Staging proposals does not save the harness. Finish with the [same review and save steps](../how-to/query-lab.md#mapping-relations-per-specialist) you use for a manual selection.

## Verifying mapped scopes with Q&A

With a runnable team and a saved draft, test the mapped scopes directly in Harness Studio chat before and after publishing:

1. **Draft Q&A (in-scope):** open test chat on the saved draft and ask a question within a specialist's mapped scope (for example, asking `sales-summary` for daily gross revenue by region from `public.mv_daily_revenue`). Confirm the answer is grounded in the allowed relation.
2. **Publish and Live Q&A:** select **Publish** to promote the draft to Live, then repeat the in-scope question against Live to confirm the published harness enforces the same mapped scope.
3. **Out-of-scope refusal:** ask the same specialist to query a relation outside its scope (for example, asking `sales-summary` to read `public.customers`). Confirm the specialist refuses access to the unapproved relation. Note that a SQL-allowance or query-budget error is not a scope refusal—verify the refusal specifically cites the relation scope.

## Using mapped scopes with pinned queries and Dashflows

These steps use the 2.7.3 interface. In 2.7.2 Classic, open **SQL datasets** directly in the sidebar.

Saved Query Lab scopes materialize as ordinary `analystRelations` inputs on `PostgreSQL (MCP)` nodes. Once saved and published, specialists inherit those scopes at runtime, pinned queries validate against the effective source scope, and Grasp **SQL datasets** / **Saved Queries** and **Dashflows** visualize published harness results through the standard workflow:

-   For a guided chart, enable **Allow team SQL datasets in Dashflows** on the PostgreSQL node, review the selected tables and publish the harness. Choose **Build a dashboard** to open the [guided preview](../how-to/dashflows.md#build-from-postgresql) in a new tab. Only the published scope is available.
-   For a reusable SQL dataset, have a server administrator [enable pinned queries](../how-to/pinned-queries.md#turn-the-flag-on) and make sure you have [SQL author access](./dashflows.md#reusable-sql-datasets). In **Grasp → SQL datasets**, choose your published harness, pick the approved PostgreSQL connection, and author a read-only `SELECT` query against the allowed relations.
-   **Avoid capped pinned results:** a pinned statement whose returned rows reach its own `LIMIT` can fail preview or refresh with `"The result may be capped."`. Use a `LIMIT` strictly above the expected returned row count, or use a reviewed aggregate query.
-   To use the tested dataset on a blank dashboard, open **Grasp → Dashflows**, then select **Settings → Open advanced editor → Edit canvas**. In **Harness**, select the same published agent team you used to test the dataset. Select **Add card → Set up manually** and pick the tested dataset for a KPI, chart, or evidence card.
-   On an evidence table card, open a row's detail flyout from the customer link in the row, and select **Close** on the evidence detail flyout to return to the dashboard.

## Navigating, backing out, and cancelling

These paths describe 2.7.3. In 2.7.2, **Reset selection** is labeled **Discard selection edits**. To leave Query Lab, switch to **Canvas** or use **Back** to leave the harness.

-   **Canvas | Query Lab mode switch:** switch freely in both directions. Unapplied local Query Lab checkbox edits are preserved when switching to **Canvas** and back to **Query Lab**.
-   **Reset selection:** restores the last applied selection and disables itself. It reverts only local Query Lab checkbox edits without discarding unrelated canvas edits.
-   **Query Lab header Cancel:** leaves Query Lab. If table choices, applied but unsaved table changes, or semantic contract edits are pending, choose **Keep editing** or **Discard and exit**. Discard restores the table settings to what they were before the first unsaved Query Lab Apply, removes split clones and restores their original connections. Saved queries that Apply marked for re-testing get their tested status back only if they have not since been edited or re-tested. Other Canvas edits stay intact. If the Canvas was clean before the first Apply and only Query Lab applies have marked it unsaved since, the rollback restores it to clean; otherwise it stays marked unsaved. Cancel exits directly when there are no Query Lab changes to discard, including after Save.
-   **Harness Configuration dialog:** close from **Canvas** or **Query Lab** (including **Advanced → Query Lab**) using the **X** in the dialog title, **Escape**, or clicking outside the dialog.
-   **Suggestion assistant drawer (narrow viewports):** close with the drawer close button, **Escape**, or by clicking outside the drawer.
-   **In-flight suggestion:** select **Cancel** to stop a loading suggestion request.
-   **Unapplied Query Lab selection edits:** leaving the harness canvas with header **Back**, browser **Back**, or an in-app link asks to **Save**, **Discard** or **Cancel**. **Save** runs **Review changes**, applies the edits and saves the harness before leaving. If the preview fails, the plan has a blocker, or the plan needs a **Split by scope** review, the dialog stays open and nothing is dropped. **Discard** drops the selection edits and leaves; if the canvas also has unsaved edits, the usual unsaved-changes confirmation still appears. **Cancel** stays on the page. Reload or closing the tab while selection edits are pending uses the browser leave warning.
-   **Unsaved semantic contract drafts:** leaving with contract-only edits asks to **Save draft**, **Discard** or **Cancel**. Reload or closing the tab while a contract draft is unsaved uses the browser leave warning.
-   **Clean Back navigation:** when the canvas was opened from the harness list via **Open Canvas**, clean header **Back** and clean browser **Back** return to the harness page.
-   **Dashflows:** select **Close** on the evidence detail flyout to return to the dashboard. **Back to Dashflows** from a saved visual or advanced editor opens **My dashboards**. Leaving a dirty Dashflow editor asks once before leaving.

## Troubleshooting

These steps use the 2.7.3 labels. In 2.7.2, use **1. Preview sync** to check mapping changes again.

| Code / Condition                          | Cause                                                                                                                     | How to resolve                                                                                                                       |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `QL_MULTIPLE_POSTGRES_CONNECTIONS`        | A specialist is attached to more than one `PostgreSQL (MCP)` node.                                                        | Move the extra PostgreSQL connection to a separate specialist. Query Lab manages one PostgreSQL analyst connection per specialist.   |
| `409 SHARED_NODE_HAS_PINS`                | Two specialists share a `PostgreSQL (MCP)` node that already has saved pinned queries, so automatic splitting is blocked. | Separate the PostgreSQL connections on the canvas or migrate/remove the shared pinned queries first, then re-run **Review changes**. |
| `QL_CATALOG_STALE`                        | The cached catalog snapshot expired or the database schema changed since the last fetch.                                  | Select **Refresh** in the Databases rail to reload catalog metadata, then retry your action or suggestion.                           |
| `QL_CREDENTIAL_CHANGED`                   | The PostgreSQL or model workspace credential was updated or rejected after scopes were last reviewed.                     | Review the credential in **Harness Configuration** or on the `PostgreSQL (MCP)` node, refresh the catalog, and re-apply the scope.   |
| `QL_READ_ONLY_REQUIRED`                   | The PostgreSQL connection failed read-only enforcement checks.                                                            | Connect using a read-only PostgreSQL role with `SELECT` privileges only.                                                             |
| `QL_CATALOG_TOO_LARGE`                    | The target database exposes more relations than the catalog inspection cap.                                               | Restrict the PostgreSQL role's schema grants to the reporting schemas needed by the harness.                                         |
| `QL_MODEL_UNAVAILABLE` / `QL_RATE_LIMIT`  | The configured suggestion model provider returned an error or rate-limited the request.                                   | Wait for the cooldown if rate-limited, verify the model and credential with **Test model**, and retry.                               |
| `"The result may be capped."` (Dashflows) | A pinned SQL dataset returned as many rows as its `LIMIT`.                                                                | Increase the query's `LIMIT` above the returned row count or aggregate rows before returning them.                                   |
