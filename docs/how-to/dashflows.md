# Dashflows

Open **Data & Dashboards → Dashflows** in Classic or **Grasp → Dashflows** in New UI. Dashflows is on by default. Use a workspace role with dashboard design access to create a dashboard. Viewers can open dashboards shared with them.

This guide uses the Cuttlely 2.7.3 interface. On 2.7.2, use the [Cuttlely 2.7.2 Dashflows guide](https://github.com/cuttlely/cuttlely/blob/v2.7.2/docs/how-to/dashflows.md).

## Getting started

1. On the empty canvas, select **Use a spreadsheet or try sample data**.
2. Select **Try sample sales data**, then **Preview charts**. This example needs no database connection or model key.
3. Select **Save personal dashboard** to open the saved draft in the editor. [Practice with the sample file](./dashflows-tutorials.md#try-the-sample-file) to learn how to use your own spreadsheet.
4. Use **Back to Dashflows** on a saved dashboard to return to **My dashboards**.

Administrators can [manage Dashflows availability](../reference/dashflows.md#getting-started) in Server Settings.

## Build from PostgreSQL

Before you start, you need dashboard design and SQL author permissions, [pinned queries enabled](./pinned-queries.md#turn-the-flag-on), and a published agent team in your workspace with an approved PostgreSQL connection. Ask the team owner to [publish an approved PostgreSQL connection](../reference/dashflows.md#publish-an-approved-postgresql-connection) if you don’t have one.

1. On the empty canvas, choose **Build from PostgreSQL**. If you’re the organization owner, switch to **Team source**. In the **Team source** dropdown, select the team with the approved connection.
2. If that team has more than one approved connection, choose one under **Connection**. Use **Find a table or view** to pick an approved relation, then select **Choose fields**.
3. Keep **Count records** and choose **One total** under **Break it down by**.
4. Select **Preview dashboard** and review the values. With **Team source**, the next step also saves a reusable SQL dataset under the published agent team. Select **Create private draft**.

The guided preview requires simple lowercase schema and table names, such as `public.orders`. For quoted mixed-case identifiers, use [SQL datasets](#reusable-sql-datasets) and quote the identifiers in your SQL.

The [PostgreSQL reference](../reference/dashflows.md#build-from-postgresql) covers private snapshots, other measures and preview limits.

## Reusable SQL datasets

On 2.7.2, follow the [SQL dataset steps for 2.7.2](https://github.com/cuttlely/cuttlely/blob/v2.7.2/docs/how-to/dashflows.md#reusable-sql-datasets).

With SQL author access, an approved team connection and pinned queries enabled, you can [test and save a SQL dataset](../reference/dashflows.md#reusable-sql-datasets) for reuse across cards. See [Advanced: edit SQL](../reference/dashflows.md#advanced-edit-sql) for the expression behind a visual measure.

## Refresh and publish

Use Visual Studio for the personal draft you created from a team source above. You need dashboard design access to refresh and publish access to release the snapshot. Sample and spreadsheet dashboards stay private.

Select **Refresh data** and check the refreshed values. When the snapshot is ready, select **Publish**, leave **Audience** set to **Workspace viewers**, then select **Publish snapshot**. See [refresh and publication controls](../reference/dashflows.md#refresh-and-publish) for team dashboards in the advanced editor and other audiences.

See the [Dashflows reference](../reference/dashflows.md) for source configuration, card settings, imports, storage limits and administrator controls.

## Dashflows reference

-   <a id="choose-a-workspace-ai-designer"></a>[Choose a workspace AI designer](../reference/dashflows.md#choose-a-workspace-ai-designer)
-   <a id="design-on-the-canvas"></a>[Design on the canvas](../reference/dashflows.md#design-on-the-canvas)
-   <a id="prepare-for-a-meeting"></a>[Prepare for a meeting](../reference/dashflows.md#prepare-for-a-meeting)
-   <a id="check-a-number-on-the-canvas"></a>[Check a number on the canvas](../reference/dashflows.md#check-a-number-on-the-canvas)
-   <a id="sharing-a-snapshot"></a>[Sharing a snapshot](../reference/dashflows.md#sharing-a-snapshot)
-   <a id="format-amounts-and-dates"></a>[Format amounts and dates](../reference/dashflows.md#format-amounts-and-dates)
-   <a id="start-with-a-report"></a>[Start with a report](../reference/dashflows.md#start-with-a-report)
-   <a id="start-with-your-data"></a>[Start with your data](../reference/dashflows.md#start-with-your-data)
-   <a id="design-a-file-dashboard-in-your-own-words"></a>[Design a file dashboard in your own words](../reference/dashflows.md#design-a-file-dashboard-in-your-own-words)
-   <a id="review-churn-or-a-sales-pipeline"></a>[Review churn or a sales pipeline](../reference/dashflows.md#review-churn-or-a-sales-pipeline)
-   <a id="start-with-a-question"></a>[Start with a question](../reference/dashflows.md#start-with-a-question)
-   <a id="build-a-dashboard"></a>[Build a dashboard](../reference/dashflows.md#build-a-dashboard)
-   <a id="start-from-saved-queries"></a>[Start from saved queries](../reference/dashflows.md#start-from-saved-queries)
-   <a id="build-a-weekly-review-without-writing-sql"></a>[Build a weekly review without writing SQL](../reference/dashflows.md#build-a-weekly-review-without-writing-sql)
-   <a id="resize-and-arrange-cards"></a>[Resize and arrange cards](../reference/dashflows.md#resize-and-arrange-cards)
-   <a id="other-ways-to-start"></a>[Other ways to start](../reference/dashflows.md#other-ways-to-start)
-   <a id="choose-a-useful-visual"></a>[Choose a useful visual](../reference/dashflows.md#choose-a-useful-visual)
-   <a id="review-discuss-and-deliver"></a>[Review, discuss and deliver](../reference/dashflows.md#review-discuss-and-deliver)
-   <a id="add-a-chart-in-your-own-words"></a>[Add a chart in your own words](../reference/dashflows.md#add-a-chart-in-your-own-words)
-   <a id="build-with-a-wizard-a-visual-measure-or-sql"></a>[Build with a wizard, a visual measure, or SQL](../reference/dashflows.md#build-with-a-wizard-a-visual-measure-or-sql)
-   <a id="summary-to-detail-card-drill-down"></a>[Summary-to-detail card drill-down](../reference/dashflows.md#summary-to-detail-card-drill-down)
-   <a id="teams-personal-drafts-and-portable-layouts"></a>[Teams, personal drafts and portable layouts](../reference/dashflows.md#teams-personal-drafts-and-portable-layouts)
-   <a id="let-readers-change-filters"></a>[Let readers change filters](../reference/dashflows.md#let-readers-change-filters)
-   <a id="storage-and-operating-limits"></a>[Storage and operating limits](../reference/dashflows.md#storage-and-operating-limits)
-   <a id="storage-on-postgres-preview"></a>[Storage on Postgres (preview)](../reference/dashflows.md#storage-on-postgres-preview)
-   <a id="archive-restore-and-permanently-delete-a-dashboard"></a>[Archive, restore and permanently delete a dashboard](../reference/dashflows.md#archive-restore-and-permanently-delete-a-dashboard)
-   <a id="first-harness-acceptance-test"></a>[First harness acceptance test](../reference/dashflows.md#first-harness-acceptance-test)
-   <a id="visual-showcase"></a>[Visual showcase](../reference/dashflows.md#visual-showcase)
-   <a id="server-side-access-keys"></a>[Server-side access keys](../reference/dashflows.md#server-side-access-keys)
-   <a id="public-dashboard-links"></a>[Public dashboard links](../reference/dashflows.md#public-dashboard-links)
-   <a id="team-publications-and-ownership"></a>[Team publications and ownership](../reference/dashflows.md#team-publications-and-ownership)
-   <a id="compare-two-periods"></a>[Compare two periods](../reference/dashflows.md#compare-two-periods)
-   <a id="propose-a-dashboard-with-grasp"></a>[Propose a dashboard with GRASP](../reference/dashflows.md#propose-a-dashboard-with-grasp)
-   <a id="saved-queries-palette-tips"></a>[Saved queries palette tips](../reference/dashflows.md#saved-queries-palette-tips)
-   <a id="related"></a>[Related guides](../reference/dashflows.md#related)
