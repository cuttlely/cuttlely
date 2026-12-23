# Query Lab (Beta)

Query Lab (Beta) is an opt-in mode inside Harness Studio, beside **Canvas**. It helps harness builders inspect a live PostgreSQL catalog, choose tables, partitioned tables, views, and materialized views for each specialist, and request bounded model suggestions before applying changes to the harness graph.

## Video tutorials and usage guides

All walkthrough videos below use a fictional sample-shop PostgreSQL database (`customers`, `products`, `orders`, `order_items`, partitioned `order_events`, `v_order_summary`, and `mv_daily_revenue`).

-   **Enable Beta and inspect a live catalog (tutorial):** [Watch the narrated walkthrough](../../website/public/media/query-lab/beta-and-catalog.mp4) or [read the English captions](../../website/public/media/query-lab/beta-and-catalog.vtt). The video uses sample data.
-   **Map relations and split specialist scopes (tutorial):** [Watch the narrated walkthrough](../../website/public/media/query-lab/mapping-and-scope.mp4) or [read the English captions](../../website/public/media/query-lab/mapping-and-scope.vtt). The video uses sample data.
-   **Bounded suggestions and scoped Q&A (usage guide):** [Watch the narrated walkthrough](../../website/public/media/query-lab/suggestions-and-qa.mp4) or [read the English captions](../../website/public/media/query-lab/suggestions-and-qa.vtt). The video uses sample data.
-   **Turn published scopes into Dashflows (usage guide):** [Watch the narrated walkthrough](../../website/public/media/query-lab/dashflows-from-scope.mp4) or [read the English captions](../../website/public/media/query-lab/dashflows-from-scope.vtt). The video uses sample data.

## Opt-in requirements

Query Lab is off by default for every harness and requires both:

1. **Enable Query Lab (Beta)** turned on in **Settings → Configuration** (dialog title **Harness Configuration**) under **Advanced → Query Lab** (heading **Query Lab** with a separate **Beta** chip), and
2. A complete saved assistant model configuration (installed Chat Model provider, model name, compatible workspace credential, and temperature between `0` and `2`).

Until both conditions are met, the **Canvas | Query Lab** switch does not appear, no catalog requests run, and existing harnesses keep their manual `analystRelations`, pinned queries, and runtime behavior unchanged.

## Configuring Query Lab (Beta)

[Watch the Enable Beta and inspect a live catalog walkthrough](../../website/public/media/query-lab/beta-and-catalog.mp4) or [read the English captions](../../website/public/media/query-lab/beta-and-catalog.vtt). The video uses sample data.

1. Save your harness so it has an identifier.
2. Open **Settings → Configuration** to open **Harness Configuration**, then choose **Advanced → Query Lab**.
3. Turn on **Enable Query Lab (Beta)**.
4. Select an installed Chat Model provider, enter the model name, pick a compatible saved workspace credential (or select **Create credential**), and set temperature (default `0`).
5. Optionally select **Test model**, then select **Save and enable**.
6. Close **Harness Configuration** with the **X** in the dialog title, **Escape**, or clicking outside the dialog.

### Turning Beta off and back on

Turning **Enable Query Lab (Beta)** off hides the workbench immediately while keeping your saved model configuration and specialist relation scopes intact. Turning **Enable Query Lab (Beta)** back on and then selecting **Save and enable** restores the **Canvas | Query Lab** switch without remapping your specialists. Selecting **Clear saved model settings** removes the Query Lab configuration block from the harness without deleting shared credentials or altering saved relation scopes.

## Inspecting a live catalog

Switch to **Query Lab** in the Harness Studio header:

-   **Connections and specialists rail:** lists the harness's `PostgreSQL (MCP)` nodes and `Harness Specialist` nodes (for example, `sales-summary` and `customer-ops`). Use **Refresh** to reload catalog metadata from the database. Query Lab Beta supports one managed PostgreSQL analyst connection per specialist. If a specialist is wired to multiple PostgreSQL nodes, Query Lab shows a `QL_MULTIPLE_POSTGRES_CONNECTIONS` blocker until the extra connection is moved to a separate specialist.
-   **Relation browser:** filter by schema, keyword search (matching schema, relation name, or comment), and kind chips (**Table**, **Materialized View**, **View**), or toggle **Selected only**. Partitioned tables (such as `public.order_events`) are supported and appear under **Table**.
-   **Read-only column inspector:** selecting any row opens the inspector showing column names, types, nullability, comments, primary/unique/foreign keys, and approximate row estimates (`pg_class.reltuples`). Query Lab reads catalog metadata only and never runs row sampling, `COUNT(*)`, materialized-view refreshes, or user SQL.

## Mapping relations per specialist

[Watch the Map relations and split specialist scopes walkthrough](../../website/public/media/query-lab/mapping-and-scope.mp4) or [read the English captions](../../website/public/media/query-lab/mapping-and-scope.vtt). The video uses sample data.

1. Select a specialist in the left rail (for example, `sales-summary`).
2. Check the relations that specialist should be allowed to query (for example, `public.mv_daily_revenue` and `public.v_order_summary`), or use **Select filtered**, **Clear filtered**, or **Clear all (deny all)**.
3. Repeat for additional specialists (for example, `customer-ops` mapped to `public.customers` and `public.orders`).
4. Review **Sync preview**, apply mapping changes, and save the harness.

Use **Discard selection edits** at any time to restore the last applied selection and revert only local Query Lab checkbox edits without discarding unrelated canvas edits.

## Sync preview, scope inheritance, shared nodes, and saving

Before any graph change takes effect, select **Preview sync** and review **Sync preview**:

-   **Dedicated node:** **Apply mapping changes** writes the checked relation names into the node's `analystRelations`. Clearing all relations sets `analystDenyAll: true` (deny-all) so empty managed selections never fall back to unrestricted access. When `analystDenyAll` is false or absent, it is omitted from serialized guard settings so existing Dashflows dataset fingerprints remain unchanged.
-   **Shared pin-free node with unmapped consumer:** if a shared `PostgreSQL (MCP)` node still has another unmapped consumer, Query Lab clones the node for the managed specialist rather than silently adopting the manual selection.
-   **Shared pin-free node with diverging scopes:** if two specialists share one `PostgreSQL (MCP)` node with different scopes and no saved pinned queries, **Sync preview** offers an explicit **Split by scope** confirmation that clones the node and rewires only the listed specialist(s).
-   **Shared node with pinned queries (`409 SHARED_NODE_HAS_PINS`):** if a shared `PostgreSQL (MCP)` node already has saved pinned queries, Query Lab refuses automatic splitting and explains how to separate connections or migrate pins first.
-   **Two-stage save:** **Apply mapping changes** updates the local canvas and marks it dirty (`Applied changes need Save`); **Save harness** uses the standard Harness Studio save and draft/publish lifecycle. Specialists inherit their mapped scopes at runtime once saved (for Draft testing) and published (for Live traffic and Dashflows).

## Requesting bounded model suggestions

[Watch the Bounded suggestions and scoped Q&A walkthrough](../../website/public/media/query-lab/suggestions-and-qa.mp4) or [read the English captions](../../website/public/media/query-lab/suggestions-and-qa.vtt). The video uses sample data.

1. In the **Suggestion assistant** panel (or drawer on narrow viewports), enter a business question and choose **Suggest for question**, or choose **Suggest for this specialist's role**.
2. Query Lab sends only catalog metadata (schema names, relation names, column names, types, and comments)—never row data or credentials. Select **Cancel** to stop an in-flight suggestion request while it is still loading.
3. Proposals arrive unchecked with plain-text rationales, confidence scores, and validated column citations.
4. Choose **Select suggested** (or check individual proposals) and select **Apply to specialist** to stage proposals into local checkboxes (additive by default, with an explicit option to replace all checked relations).
5. Staging proposals does not save the harness. To persist staged suggestions, run **Preview sync**, select **Apply mapping changes**, and click **Save harness**.

## Verifying mapped scopes with Q&A

After saving your mapped scopes, test them directly in Harness Studio chat before and after publishing:

1. **Draft Q&A (in-scope):** open test chat on the saved draft and ask a question within a specialist's mapped scope (for example, asking `sales-summary` for daily gross revenue by region from `public.mv_daily_revenue`). Confirm the answer is grounded in the allowed relation.
2. **Publish and Live Q&A:** select **Publish** to promote the draft to Live, then repeat the in-scope question against Live to confirm the published harness enforces the same mapped scope.
3. **Out-of-scope refusal:** ask the same specialist to query a relation outside its scope (for example, asking `sales-summary` to read `public.customers`). Confirm the specialist refuses access to the unapproved relation. Note that a SQL-allowance or query-budget error is not a scope refusal—verify the refusal specifically cites the relation scope.

## Using mapped scopes with pinned queries and Dashflows

[Watch the Published scopes in Dashflows walkthrough](../../website/public/media/query-lab/dashflows-from-scope.mp4) or [read the English captions](../../website/public/media/query-lab/dashflows-from-scope.vtt). The video uses sample data.

Saved Query Lab scopes materialize as ordinary `analystRelations` inputs on `PostgreSQL (MCP)` nodes. Once saved and published, specialists inherit those scopes at runtime, pinned queries validate against the effective source scope, and Grasp **SQL datasets** / **Saved Queries** and **Dashflows** visualize published harness results through the standard workflow:

-   Open **Grasp → SQL datasets**, choose your published harness, pick the approved PostgreSQL connection, and author a read-only `SELECT` query against the allowed relations.
-   **Avoid capped pinned results:** a pinned statement whose returned rows reach its own `LIMIT` can fail preview or refresh with `"The result may be capped."`. Use a `LIMIT` strictly above the expected returned row count, or use a reviewed aggregate query.
-   Bind the tested dataset to a Dashflow KPI, chart, or evidence card. On an evidence table card, open a row's detail flyout from the customer link in the row, and select **Close** on the evidence detail flyout to return to the dashboard.

## Navigating, backing out, and cancelling

Verified exit and cancel paths:

-   **Canvas | Query Lab mode switch:** switch freely in both directions. Unapplied local Query Lab checkbox edits are preserved when switching to **Canvas** and back to **Query Lab**.
-   **Discard selection edits:** restores the last applied selection and disables itself without discarding unrelated canvas edits.
-   **Harness Configuration dialog:** close from **Canvas** or **Query Lab** (including **Advanced → Query Lab**) using the **X** in the dialog title, **Escape**, or clicking outside the dialog.
-   **Suggestion assistant drawer (narrow viewports):** close with the drawer close button, **Escape**, or by clicking outside the drawer.
-   **In-flight suggestion:** select **Cancel** to stop a loading suggestion request.
-   **Unapplied Query Lab selection edits:** leaving the harness canvas with header **Back**, browser **Back**, or an in-app link asks to **Save**, **Discard** or **Cancel**. **Save** runs **Preview sync**, applies the edits and saves the harness before leaving. If the preview fails, the plan has a blocker, or the plan needs a **Split by scope** review, the dialog stays open and nothing is dropped. **Discard** drops the selection edits and leaves; if the canvas also has unsaved edits, the usual unsaved-changes confirmation still appears. **Cancel** stays on the page. Reload or closing the tab while selection edits are pending uses the browser leave warning.
-   **Clean Back navigation:** when the canvas was opened from the harness list via **Open Canvas**, clean header **Back** and clean browser **Back** return to the harness page.
-   **Dashflows:** select **Close** on the evidence detail flyout to return to the dashboard. **Back to Dashflows** from a saved visual or advanced editor opens **My dashboards**. Leaving a dirty Dashflow editor asks once before leaving.

## Troubleshooting

| Code / Condition                          | Cause                                                                                                                     | How to resolve                                                                                                                          |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `QL_MULTIPLE_POSTGRES_CONNECTIONS`        | A specialist is attached to more than one `PostgreSQL (MCP)` node.                                                        | Move the extra PostgreSQL connection to a separate specialist. Query Lab Beta manages one PostgreSQL analyst connection per specialist. |
| `409 SHARED_NODE_HAS_PINS`                | Two specialists share a `PostgreSQL (MCP)` node that already has saved pinned queries, so automatic splitting is blocked. | Separate the PostgreSQL connections on the canvas or migrate/remove the shared pinned queries first, then re-run **Preview sync**.      |
| `QL_CATALOG_STALE`                        | The cached catalog snapshot expired or the database schema changed since the last fetch.                                  | Select **Refresh** in the Connections rail to reload catalog metadata, then retry your action or suggestion.                            |
| `QL_CREDENTIAL_CHANGED`                   | The PostgreSQL or model workspace credential was updated or rejected after scopes were last reviewed.                     | Review the credential in **Harness Configuration** or on the `PostgreSQL (MCP)` node, refresh the catalog, and re-apply the scope.      |
| `QL_READ_ONLY_REQUIRED`                   | The PostgreSQL connection failed read-only enforcement checks.                                                            | Connect using a read-only PostgreSQL role with `SELECT` privileges only.                                                                |
| `QL_CATALOG_TOO_LARGE`                    | The target database exposes more relations than the catalog inspection cap.                                               | Restrict the PostgreSQL role's schema grants to the reporting schemas needed by the harness.                                            |
| `QL_MODEL_UNAVAILABLE` / `QL_RATE_LIMIT`  | The configured suggestion model provider returned an error or rate-limited the request.                                   | Wait for the cooldown if rate-limited, verify the model and credential with **Test model**, and retry.                                  |
| `"The result may be capped."` (Dashflows) | A pinned SQL dataset returned as many rows as its `LIMIT`.                                                                | Increase the query's `LIMIT` above the returned row count or aggregate rows before returning them.                                      |
