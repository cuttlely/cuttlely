# Dashflows

Open **Data & Dashboards → Dashflows** in Classic or **Grasp → Open Dashflows** in New UI. Dashflows is on by default. Your workspace role determines what you can open, edit and share.

## Getting started

1. On the empty canvas, select **Use a spreadsheet or try sample data**.
2. Select **Try sample sales data**, then **Preview charts**. This example needs no database connection or model key.
3. Select **Save personal dashboard** to open the saved draft in the editor. [Practice with the sample file](./dashflows-tutorials.md#try-the-sample-file) to learn how to use your own spreadsheet.
4. Use **Back to Dashflows** on a saved dashboard to return to **My dashboards**.

Administrators can [manage Dashflows availability](../reference/dashflows.md#getting-started) in Server Settings.

## Build from PostgreSQL

1. On the empty canvas, choose **Build from PostgreSQL**. Select **Team source** to use a published connection, or **Private snapshot** for a one-time import if you’re the organization owner.
2. If the **Team source** has more than one approved connection, select a **Connection** before using **Find a table or view**. Pick a table or view and select **Choose fields**. Choose a count or sum and an optional breakdown.
3. Select **Preview dashboard**, review the values, then select **Create private draft**. A team source can refresh from the database.

This path requires dashboard design and SQL author permissions and the pinned-query feature. See [source permissions and preview limits](../reference/dashflows.md#build-from-postgresql).

## Reusable SQL datasets

Ask a server administrator to [enable pinned queries](./pinned-queries.md#turn-the-flag-on) before you preview SQL or save a version. Existing saved versions remain readable while the feature is off.

Open **SQL datasets** under **Data & Dashboards** in Classic or under **Grasp** in New UI when you want to reuse a tested SQL query across cards. Pick an **Agent team**, enter a **Dataset title**, and choose an **Approved connection**. Enter a SELECT with a literal LIMIT in **Read-only SQL**. For a parameterized query, add the parameter definitions and sample values under **Optional inputs**. Select **Preview SQL** and check the results before selecting **Test and save version**. When no connections appear, see [how to enable a published source](../reference/dashflows.md#reusable-sql-datasets).

Back in Dashflows, open the card’s settings in the advanced editor. In the measure builder, **Advanced: edit SQL** opens the bounded SQL expression behind the visual calculation.

## Refresh and publish

Sample and spreadsheet dashboards stay private. On an eligible dashboard, select **Refresh data** in Visual Studio or **Refresh** in the advanced editor, then check the values. In Visual Studio, select **Publish**, choose the **Audience**, then select **Publish snapshot**. In the advanced editor, use **Publish & share** to choose how to publish. See [refresh and publication controls](../reference/dashflows.md#refresh-and-publish) and [public dashboard links](../reference/dashflows.md#public-dashboard-links).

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
