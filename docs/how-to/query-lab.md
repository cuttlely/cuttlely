# Query Lab (Beta)

Query Lab (Beta) is an opt-in mode inside Harness Studio, beside **Canvas**. It helps harness builders inspect a live PostgreSQL catalog, choose tables, partitioned tables, views, and materialized views for each specialist, and request bounded model suggestions before applying changes to the harness graph.

## Opt-in requirements

Query Lab is off by default for every harness and requires both:

1. **Enable Query Lab (Beta)** turned on in **Settings → Configuration → Advanced → Query Lab (Beta)**, and
2. A complete saved assistant model configuration (installed Chat Model provider, model name, compatible workspace credential, and temperature between `0` and `2`).

Until both conditions are met, the **Canvas | Query Lab** switch does not appear, no catalog requests run, and existing harnesses keep their manual `analystRelations`, pinned queries, and runtime behavior unchanged.

## Configuring Query Lab (Beta)

1. Save your harness so it has an identifier.
2. Open **Settings → Configuration → Advanced → Query Lab (Beta)**.
3. Toggle **Enable Query Lab (Beta)** on.
4. Select an installed Chat Model provider, enter the model name, pick a compatible saved workspace credential (or select **Create credential**), and set temperature (default `0`).
5. Optionally select **Test model**, then select **Save settings**.

Turning the toggle off hides the workbench immediately while keeping your saved model configuration and specialist relation scopes intact. Selecting **Clear saved model settings** removes the Query Lab configuration block from the harness without deleting shared credentials or altering saved relation scopes.

## Mapping relations per specialist

Switch to **Query Lab (Beta)** in the Harness Studio header:

-   **Connections and specialists rail:** lists the harness's `PostgreSQL (MCP)` nodes and `Harness Specialist` nodes (for example, `ZZ-TEST-summary-metrics` and `ZZ-TEST-detail-risk`). Query Lab Beta supports one managed PostgreSQL analyst connection per specialist. If a specialist is wired to multiple PostgreSQL nodes, Query Lab shows a `QL_MULTIPLE_POSTGRES_CONNECTIONS` blocker until the extra connection is moved to a separate specialist.
-   **Relation browser and inspector:** filter by schema, text search, and kind (**Table**, **Materialized View**, **View**), or toggle **Selected only**. Selecting a row opens the read-only column inspector showing column names, types, nullability, comments, primary/unique/foreign keys, and approximate row estimates (`pg_class.reltuples`). Query Lab reads catalog metadata only and never runs row sampling, `COUNT(*)`, materialized-view refreshes, or user SQL.
-   **Suggestion assistant:** enter a business question or choose **Suggest for this specialist's role**. Proposals arrive unchecked with plain-text rationales, confidence scores, and validated column citations. Choose **Select suggested** and **Apply to specialist** to stage proposals into local checkboxes (additive by default, with an explicit option to replace all checked relations).

## Sync preview, shared nodes, and saving

Before any graph change takes effect, review **Sync preview**:

-   **Dedicated node:** **Apply mapping changes** writes the checked relation names into the node's `analystRelations`. Clearing all relations sets `analystDenyAll: true` so empty managed selections never fall back to unrestricted access. When `analystDenyAll` is false or absent, it is omitted from serialized guard settings so existing Dashflows dataset fingerprints remain unchanged.
-   **Shared pin-free node:** if two specialists share one `PostgreSQL (MCP)` node with different scopes and no saved pinned queries, **Sync preview** offers an explicit **Split by scope** confirmation that clones the node and rewires only the listed specialist(s).
-   **Shared node with pinned queries (`409 SHARED_NODE_HAS_PINS`):** if a shared `PostgreSQL (MCP)` node already has saved pinned queries, Query Lab refuses automatic splitting and explains how to separate connections or migrate pins first.
-   **Two-stage save:** **Apply mapping changes** updates the local canvas and marks it dirty; **Save harness** uses the standard Harness Studio save and draft/publish lifecycle. Use **Discard selection edits** to revert only local Query Lab checkbox changes without discarding unrelated canvas edits.

## Using mapped scopes with pinned queries and Dashflows

Saved Query Lab scopes materialize as ordinary `analystRelations` inputs on `PostgreSQL (MCP)` nodes. Once saved and published, specialists inherit those scopes at runtime, pinned queries validate against the effective source scope, and Dashflows Saved Queries visualize published harness results through the standard workflow.
