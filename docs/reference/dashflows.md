# Dashflows reference

[Open the Dashflows task guide](../how-to/dashflows.md) for the steps to get started.

Open **Grasp → Dashflows**. In Classic, choose **Data & Dashboards → Dashflows**. A new dashboard starts with a visual canvas. Type a question for the whole dashboard, or pick a chart and ask for just that chart.

This reference uses the 2.7.3 interface. In 2.7.2 Classic, open **Dashflows** or **SQL datasets** directly in the sidebar. See the [Cuttlely 2.7.2 Dashflows guide](https://github.com/cuttlely/cuttlely/blob/v2.7.2/docs/how-to/dashflows.md).

## Getting started

| What you have                     | Where to start                                                                                                                                |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| A question and a workspace source | [Build on the canvas](#design-on-the-canvas). The source name appears beside the dashboard title.                                             |
| A CSV or spreadsheet              | Choose **My dashboards → Import or use a spreadsheet → Use my data**. [Try the sample](../how-to/dashflows-tutorials.md#try-the-sample-file). |
| A PostgreSQL connection           | [Build from PostgreSQL](#build-from-postgresql) with a count or a sum.                                                                        |
| A reusable SQL query              | [Test and save a dataset](#reusable-sql-datasets) on an approved connection. This requires SQL author access.                                 |
| An existing dashboard             | Choose **My dashboards**. Older dashboards can open in the advanced editor.                                                                   |
| A team link                       | Sign in to the correct workspace and [inspect a published number](../how-to/dashflows-tutorials.md#inspect-a-published-number).               |

Dashflows is on by default. Your workspace role determines what you can open, edit and share.

Administrators manage it under **Admin → Server Settings → Advanced → Dashflows**, then save and restart. An existing explicit off setting stays off. The startup setting `CUTTLELY_DASH_FLOWS` still applies. Unset, empty, `1`, and `true` enable it. Other explicit values disable it. A disabled instance hides the sidebar entry, refuses dashboard API requests, suspends scheduled refreshes and hides public links while retaining stored dashboards.

## Build from PostgreSQL

On an empty canvas, select **Build from PostgreSQL**. You need dashboard design and SQL author permissions. The button appears for organization owners or when a usable team is listed in the workspace. The server must have pinned queries enabled to continue. For **Team source**, use a [published team with an approved PostgreSQL connection](#publish-an-approved-postgresql-connection). You can start without writing SQL or configuring a model.

1. **Choose data.** For a refreshable dashboard, pick **Team source** and a published connection. For a one-time import, the organization owner can choose **Private snapshot** and enter a host, port, database and read-only login, or paste a PostgreSQL URL. Use verified TLS. Saving a new connection creates a workspace credential and enables private summaries for that login. Limit it to reporting data. For an existing local credential, enable **Allow private dashboard summaries** under Credentials.
2. **Choose a question.** Search for a table or view. Count its records or sum one numeric field. Choose a category or date to see a breakdown, or **One total** for a single number. Use a reporting view if you need a filter or a join. Check that all amounts use one currency.
3. **Review your dashboard.** Confirm the labels and values, choose a bar chart, daily trend or donut where available, then select **Create private draft**. You get a total and a summary table, plus a chart if you selected a breakdown.

A private snapshot saves the summary as a personal dataset. Reimport for new data. A team source creates a reusable versioned dataset under the published harness and runs the query again on refresh. In either case the draft starts private.

**If you get stuck**, try a single schema and a lowercase table name. For more than 100 groups, choose a simpler breakdown. Missing labels, incomplete results and missing totals stop the preview. If a team table is absent, ask the harness owner to review [Query Lab scopes](../how-to/query-lab.md#configuring-query-lab) and enable **Allow team SQL datasets in Dashflows** on the specific PostgreSQL node before publishing it.

[Try the three-order example](../how-to/dashflows-tutorials.md#check-three-orders).

## Choose a workspace AI designer

A workspace owner can choose which model interprets dashboard requests. Open **Admin → Server Settings → Advanced → Dashboards → Grasp AI designer**. Owners without server-wide settings access can find the workspace card directly on **Server Settings**.

1. Select **Choose a model for this workspace**. Choose a provider and a compatible saved workspace credential, then select or enter the model ID. Choosing OpenAI preselects `gpt-6.2-sol` with high reasoning for Grasp. You can choose another model before saving.
2. Select **Test model**. This sends a sample chart request without dashboard data. Select **Save designer settings** to use the model for new design requests in this workspace. It applies immediately.
3. Expand **View designer instructions** to read the shared, versioned rules. Each task adds its own response format. The setting stores a credential reference. The selected harness continues to control access to business data.

![Grasp AI designer with a sample provider, workspace credential, model ID and instruction viewer](../images/grasp-designer-settings.png)

Choose an approved provider for your questions, dashboard context and source descriptions. If the saved credential becomes unavailable, replace it or select **Use the selected harness model** and save. That is also the default for installations without a workspace model.

## Design on the canvas

Try **Renewal risk**, **Past churn** or **Action items**. Each puts an editable question in the box. Check the date window and exclusions, then choose **Build**. Grasp looks for a matching saved report. Editing the question uses the normal search across approved sources. To practice without a workspace source, choose **Use a spreadsheet or try sample data** on a new canvas.

![New dashboard with three sales reviews, quick chart ideas and the spreadsheet option](../images/grasp-sales-reviews.png)

You can also start from your own question. Describe a whole dashboard, or drag **Donut chart** onto the grid and type **Revenue at risk by region**. Clicking a component works too. Press Enter. Grasp checks approved sources, displays the preview and saves a private draft. Wait for **Private draft saved** and the snapshot time before sharing. Use **Undo** to reverse the last change.

![The canvas with Donut chart selected, the component library at left and the question about risk by region at the bottom](../images/grasp-canvas.png)

-   Choose the source beside the title. Grasp selects the workspace default or the sole available source. Managers can select **Set workspace default** and give it a familiar name. Existing cards keep their original source.
-   Move a chart by its header. Drag the bottom corner or use the resize handle with arrow keys. Select multiple charts to align their edges. Use **Tidy layout** to arrange a page.
-   Click a chart and choose **Ask AI** to change the question in place. **Appearance** changes the title, chart or dimensions. **Data** controls visible table columns and linked filters. The settings button in the top bar opens themes and the advanced editor.
-   If Grasp asks a question, type in **Your answer** in the banner and press **Continue**. Your original request stays in place. When offered, choose **Past** or **Next** to fill the answer and confirm the date range. For a temporary interruption, use **Retry preview**. When only some cards pass their checks, review the list of missing items before sharing. SQL authors may be offered **Test & save an approved team query**. This explicitly creates a shared dataset version on a developer-enabled connection, even for a private draft. Use the SQL editor to review the statement first if needed.
-   **My dashboards** opens saved work. **Back to Dashflows** from a saved visual or advanced editor returns to that list. Older dashboards keep their original editor. Choose **Open visual canvas** to use the new controls. Spreadsheet dashboards stay in their private file workflow.

On wide screens, choose **Preview → Reading view** to fit the cards to the screen at normal text size. **Canvas view** returns to the original positions. Choose **Edit dashboard** to resume editing. Narrow screens stack the cards automatically. Published dashboards and public links open in Reading view; choose **Canvas view** to see the original positions. In 2.2.1 the component library closes when the window narrows. Use **Components** to reopen or hide it.

### Prepare for a meeting

After a successful refresh, choose **Meeting brief** on your draft, preview, published dashboard, or unlocked public link. Switch between **Current page** and **All pages** on multi-page dashboards, review how many charts were summarized, and check the active filters and source dates. Select a finding to inspect its evidence (display-only public links show non-interactive summary cards). **Copy meeting brief** copies the notes for the selected scope with per-page headers in **All pages** mode and never includes the underlying rows. The brief uses the stored snapshot and makes no new model or data request. You can switch the brief drawer between **Dark** (default) and **Light** in **Settings**.

### Check a number on the canvas

1. Wait for the saved draft and snapshot time. On the card choose **Inspect evidence**. In 2.2.1 the panel opens above the canvas in both edit and preview modes.
2. Compare the source data date, when supplied, with the stored snapshot time. A refresh today can still contain last week’s data.
3. For a calculated card, expand **Calculation and inputs**. Check the measure, grouping and input count. Look at the available records and any coverage warning before reproducing the total. A partial list cannot establish a total for the entire population.
4. Choose **Close** to return to the chart. If you are following a display-only public link, ask the publisher for an authorized workspace view to inspect records.

For example, in the [renewal walkthrough](../how-to/dashflows-tutorials.md#check-the-renewal-total), two flagged contracts contribute $960k and $640k. The other four contribute $0 to the at-risk amount. Summing all six contract values would answer a different question.

![The expanded calculation shows six inputs and a regional summary. The source data is dated November 30 and the snapshot is dated December 1.](../images/grasp-calculation.png)

### Sharing a snapshot

Choose **Publish**. Select **Workspace viewers**, **Selected people** or **Anyone with the link**. For selected readers, choose names within the current workspace. **Limit rows by** is available when every card returns flat records with a common text field. Pick values for each reader and check the row counts under **Preview as**. The reader also needs permission to view dashboards. The selection limits the publication, so use a personal draft to keep other designers out of the editor.

![Selected people sharing panel with Sample reader selected and a preview of three visible rows](../images/grasp-audience.png)

_This chart already groups the six contracts into three regions. The preview counts the three displayed groups. To limit records by region for each reader, start with ungrouped rows._

For **Anyone with the link**, check what each option exposes before publishing:

-   **New link without a password.** Anyone with the link can see chart values, notes, images and the first ten displayed table rows. Choose the visible columns for each table card in its **Data** tab before publishing. The display omits hidden fields and supporting evidence and disables live actions.
-   **Link with a password.** After unlocking, anyone with the password can access the full published snapshot, including stored fields and supporting evidence, and request supported health reports. Choose **Selected people** if access needs to be limited to specific workspace members.

Older links can retain broader access until revoked or republished. See [public dashboard links](#public-dashboard-links) for CSV export and other limits.

Select **Publish snapshot** to release the refreshed version. For a frozen publication, only explicit publication changes what readers see. An interactive team publication lets permitted readers change the selected filters without republishing; see [Let readers change filters](#let-readers-change-filters). **Revoke publication** removes access to that snapshot. Review the displayed labels, notes, images and table values before choosing a public link. For a password-protected link, review the stored fields and evidence too.

## Format amounts and dates

Select a card and expand **Display formatting**. For tables, choose the field first. **Auto** uses the dataset unit when available and recognizes common financial fields such as renewal baseline, ARR and ACV. A dashboard can show **$104.1m** while **Behind the numbers** shows **$104,133,920.57**. Open **Source verification & exact data** to inspect the original value.

-   Choose **Currency** to set a reporting symbol, scale, decimal places and how to show negative amounts. Choose **Full value** if you want every digit before the decimal on the card. A currency code on the source row takes precedence. Changing the symbol never converts amounts.
-   Choose **Percentage** for values in percentage points. A value of 25 displays as 25%.
-   Choose **Date** to change the date style. **YYYY-MM-DD** keeps calendar dates unambiguous.

Check the example below the controls. **Reset to automatic** restores the default for that field. Formatting changes use the stored snapshot and leave the source values and calculations intact.

## Start with a report

On the blank canvas, choose a report and select **Build**. To review individual cards before saving, choose **Settings → Open advanced editor**, select a team harness and a report, then choose **Preview dashboard**.

-   **Renewal risk** shows up to 20 high-risk renewals for each of the next 7, 30 and 90 days. The windows overlap. A renewal due tomorrow can appear in all three.
-   **Past churn** uses the last completed calendar quarter at creation. The totals use the contract renewal date. The separate list of losses uses actual close dates, so those amounts can differ.
-   **Action items** lists follow-ups and the ACV affected by each signal. One deal can trigger multiple signals.

When the matching saved queries are available, the report uses them directly. Otherwise the harness looks for approved alternatives. Edit the question to customize it with AI. Check the proposed cards and any missing results. The canvas saves automatically. In the advanced editor, select **Save personal draft & load**, then **Review insights** for a meeting brief. Users with export access can download a PowerPoint.

If a preview stalls, **Cancel preview** keeps your question. Try a shorter period or one measure. When you see a temporary error, **Retry preview** reuses your request.

## Start with your data

On a new canvas choose **Use a spreadsheet or try sample data**. You can also go through **My dashboards → Import or use a spreadsheet**. Use **Drop a file or browse** to open a CSV, TSV, Excel workbook (.xlsx) or JSON array of flat records. You can also choose **Try sample sales data** or reopen one of your saved datasets. Dashboard editors can do this in their signed-in workspace without a harness or chat model.

1. Choose a sheet and check the first few rows. Use **Category** for IDs, **Number** for values you can calculate with and **Date** for calendar dates. Choose **Exclude** before previewing to leave a column on your device.
2. Choose a measure, calculation, breakdown and optional trend. **Record count** works even when there are no numeric columns. Use a bar chart to compare regions or a donut to show shares of a nonnegative total.
3. Optional **Design with AI** uses the configured workspace designer. Otherwise you can choose a harness or a chat provider, model name and compatible workspace credential. Only the question and selected field names and types go to the model. Check these for sensitive details. Suggestions change the design controls and you can revise them.
4. **Preview charts** sends selected columns and rows to the server to calculate the charts. Check the results and untick unwanted cards. **Save personal dashboard** saves a private dataset and dashboard in this workspace. Select a chart segment to see its source rows.

The saved dataset is a fixed copy. **Refresh** recalculates the saved values. Import a new file for newer figures. You can reuse your saved copy in a new dashboard. Remove dependent dashboards before deleting a dataset. Private file dashboards do not support publication, email delivery or scheduled updates.

Use a single header row with distinct names. Choose files up to 5 MB with up to 5,000 records and 40 columns. The selected data including its headings must fit in 500 KB. Use ISO dates such as `2026-03-01` and plain numbers such as `1250.75`. Export formulas as values first. For larger or frequently updated sources use a tested SQL dataset. The **Guide me** attachment option suggests a design from clues in a file. Use **Use my data** for calculations on your actual rows.

### Design a file dashboard in your own words

On a new canvas, choose **Use a spreadsheet or try sample data** and open a file or select **Try sample sales data**. Review the field types and exclude any columns the dashboard does not need. Open **Design with AI** and describe the charts you want, such as “Show median sales by region and total sales across all regions.” Select **Suggest charts**. The model can propose up to ten independently editable cards. Change a measure, grouping or chart, then choose **Preview charts** to calculate the results. Proposals share one row selection. If the model needs a filter or another column, adjust your selection and ask again.

On the advanced editor start page, you can also type the request first and choose **Use my data** to carry it into the file builder.

**Dashboard style → Freestyle** gives you the same controls without a model. Add a card for each question. Choose **One number** for a single figure or a date for a trend.

### Review churn or a sales pipeline

-   **Forecast churn** looks for forecast amounts and renewal dates. **Realized churn** looks for actual losses and churn dates. When only “churn” is present, choose which review fits your file and select the amount. Check the suggested fields. A record count can include multiple rows per customer.
-   **Sales pipeline** suggests ACV or a deal amount, close date, and breakdowns such as stage, region or owner. All stages start included. Select the stages you consider open before previewing an open-pipeline total. The saved dataset contains only the selected rows.
-   Review repeated deal IDs before totaling. Grasp includes each selected row. When a recognized currency column contains multiple currencies, select one or use counts. Grasp does no currency conversion. Use separate imports if two groups of cards need different populations.

## Start with a question

In the advanced editor, choose a team harness, type the decision you need to make, and choose **Preview dashboard**. Try **Weekly GTM review**, **Customer health** or **Renewal outlook** to fill the request box. You can change the wording before sending. **Guide me** helps you specify the audience, scope and measures. The model receives your question and descriptions of approved fields. Stored result rows stay out of the design prompt.

For a regional share, try “Donut of committed ACV by region over the next 90 days.” On supported connections the rolling view uses open deals currently in Commit, excludes #IBM opportunities and uses UTC close dates. The next window includes today. The past window ends before today and describes current classifications for earlier close dates. A historical forecast requires historical snapshots. Missing or negative amounts prevent a reliable share.

Check each preview's calculation, source and row count. Preview tables show up to three rows. The model proposes visualizations and the server checks the fields against the source. If the model leaves the chart unspecified, a single aggregate becomes a metric, a date grouping becomes a trend, and a categorical grouping becomes a bar chart. A list of records becomes a table.

If a query cannot supply a complete result, discovery can try another approved source. A configured exploratory specialist can also fill in missing topics. Both passes share a budget of six distinct source reads. A successful check survives an incomplete second pass. **Skipped checks** names items left out of the proposal. Verify the time window, filters and population on any alternate source before trusting the comparison. A missing value is not zero.

Choose **Refine this preview** to ask for changes. **Update preview** produces a fresh set of cards. Review the selection again or choose **Restore previous preview**. **Save personal draft & load** saves the selected definitions and starts a separate refresh. The loaded data may differ if the source has changed. **Use editable draft** opens the canvas without saving. Check ownership before saving from there.

See the [guided review exercise](../how-to/dashflows-tutorials.md#lead-a-renewal-review) for evidence checks and follow-up questions.

## Build a dashboard

### Start from saved queries

When editing a workspace dashboard in Visual Studio, open the **Saved queries** palette at the top of the left component dock to browse tested PostgreSQL queries and SQL dataset versions from the selected harness.

-   Resize the left Components rail from `240px` to `640px` by dragging its right edge (or using arrow keys / **Home** / double-click to reset), or use the **Expand** toggle in the rail header to widen to a 2-column Saved Queries gallery.
-   Pick a harness on an empty dashboard (once cards exist, the harness stays locked to protect existing bindings). The palette loads the full deduplicated catalog via `GET /api/v1/dashflows/sources/:name/queries`, sorts ready queries first, tucks untested queries behind a collapsed disclosure, and searches the entire catalog instantaneously by title, name, purpose, specialist, or column name.
-   Each visible ready tile loads a scaled bounded live mini-preview (up to 25 sample rows, batched up to 8 at a time) and infers a starting chart type (`metric`, `trend`, `donut`, `bar`, `stacked`, or `table`). Queries with required parameters that have no default open an inline **Inputs** popover before placement.
-   Drag a tile onto the canvas, click it, press **Enter** / **Space**, or select **+** to add a pre-bound card. Dropping a query that is already on the dashboard with the same parameters reuses the existing source binding.
-   Edit the placed card in place from the right-hand inspector: change the title, chart type, scope, value/label/series fields, sort order, parameters, and optional detail-table drill-down (with one-click suggestions when a table card shares a matching column).

1. Enable [pinned queries](../how-to/pinned-queries.md), connect the harness's PostgreSQL MCP node, test its queries and publish the harness. Pins with secure parameters are excluded from the card catalog.
2. Open **Dashflows**. Use **Edit canvas** to open the drag-and-drop builder. Choose the harness and give the dashboard a title.
3. Drag **Key metric**, **Bar chart**, **Trend line**, **Composition**, or **Evidence table** onto the canvas. Clicking a card type also works.
4. Describe what the card should show. Choose **Preview card** to check the result, then **Add to canvas** to place it where you dropped it. To configure the fields yourself, choose **Set up manually**, select a tested query and enter its parameters and scope. Choose a numeric field for a metric or chart, and a label field for a chart. A metric displays one row. You can aggregate in the tested source or use **Calculate a measure** on a complete flat result.
5. Choose **Save & load data** for an assisted card. For manual cards, choose **Save draft**, then **Refresh**. The request is accepted immediately and the page polls the saved dashboard until the background refresh finishes. Missing credentials, changed stamps, invalid parameters, query failures, changed columns, partial pages and potentially capped results refuse the refresh. A failed refresh retains the last good snapshot for that saved definition.
6. Hover a metric or chart mark for an executive summary with readable values, scope and source freshness. Click to open **Inspect evidence**: search and sort up to 100 stored account/opportunity records, filter their recorded risk, and inspect renewal dates, ACV and account context. Names lead the display; technical IDs and exact source data remain available under source verification. Aggregate-only pins explicitly show summary data without inventing an account list.

When an evidence table receives a complete structured report alongside its text version, the card previews up to ten rows. Select **Inspect evidence** to search or sort all stored report rows, then use **Next** and **Previous** to move through pages of 100. Clicking an individual row opens just that record. These actions use the saved snapshot and do not run another query.

The fingerprint identifies the executed statement, not the business meaning of a metric. Scope labels and parameter selection are author supplied. A tested pin does not independently establish the correct account, date range, population, denominator or currency. Decimal strings retain their original bytes. Null values are unavailable, not zero. The UI does not sum rows or invent derived measures.

## Build a weekly review without writing SQL

1. Open a new dashboard and choose a harness available in your workspace. Choose **Guide me** and **Weekly business review**. Enter a subject, a reporting period and a measure. For example, ask for open renewals by region for the next 30 days, with renewal ACV, owners and next steps.
2. Choose **Review my request**. Read the proposed question, correct the scope, then choose **Suggest dashboard**. Inspect the preview and keep only the cards that answer your question. **Use editable draft** opens the canvas. **Save & load data** saves the draft and requests its first refresh.
3. Choose **+ Page** to add a detail page. Add a card before leaving it. **Reuse cards** copies selected cards from compatible dashboards in this workspace and harness. It leaves snapshots, editor discussions and annotations behind. Use a [portable layout](#teams-personal-drafts-and-portable-layouts) when the destination needs different sources.
4. Drag **Goal gauge** onto the canvas. Ask for a single total, enter a target in the same units, and choose **Preview card**. Try **What if?** for an adjustable percentage change. Moving the slider changes only the scenario shown on screen.
5. Choose **Polish page** to resize tables, turn ordered daily breakdowns into trends and arrange the page. **Auto-arrange** changes positions alone. **Undo** and **Redo** keep up to 40 changes during editing. Choose a theme or **Custom brand** to set an accent color.
6. Open **Review insights** after refreshing. Read **Data checks** for missing observations, incomplete targets, source dates and partial selections. Inspect the supporting rows before presenting. **Present** expands the reading view. Exit with **Exit presentation** or Escape.

### Resize and arrange cards

Open **Edit canvas**. Choose **Dashboard settings** to change the theme or refresh schedule of an existing dashboard. Drag the lower-right grip of a card to set its width and height. A size label follows the pointer, including at different zoom levels. Focus the grip and use the arrow keys to change the size in 8-pixel steps, or hold Shift for 40-pixel steps. Double-click the grip or press Home to return to automatic sizing. A drag counts as one change for **Undo**.

Choose **Auto-arrange** to space cards after resizing. The canvas preserves the dimensions in pixels. Reading and presentation views adapt widths to their grids, with wider cards spanning more columns. Small screens stack the cards. **Save draft** keeps your layout. Exported layouts include the dimensions and require new source bindings on import.

### Other ways to start

-   In a signed-in harness conversation, **Add to Dashflow** carries the question into the builder for up to ten minutes in the same tab. Choose the destination and review the question. The harness rebuilds the result against approved sources. A prior chat answer is never stored as a measurement.
-   Under **Guide me**, choose a spreadsheet, PDF or screenshot up to 5 MB. The browser suggests column names and numeric hints from the first sheet, possible headings from the first PDF page, or a light/dark layout and rough card counts from an image. Images have no text recognition. Supply the actual measures. Review the text for sensitive headings before sending it. The model receives the edited request. The file stays in your browser and the dashboard still reads verified sources.
-   If a measure is missing, a SQL author can choose **Prepare a source**. The model receives the question, approved table names and a selected schema. Review the proposed SELECT and use **Test & preview**. Confirm the grain, date, currency, access scope and completeness before **Test & save to team**. Saving creates a versioned dataset available to the team even if the dashboard is personal. The designer reopens with that source preferred. Authors without SQL access can use existing approved sources.

### Choose a useful visual

| Question                   | Try                                                                | Check before presenting                                                                                              |
| -------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| Are we on plan?            | Goal gauge, bullet chart, variance, threshold or countdown         | Supply the baseline, target or UTC deadline yourself.                                                                |
| What changed?              | KPI and sparkline, change, waterfall or calendar                   | Return ordered periods. The change card uses the final two rows. Calendar needs a unique ISO date per day.           |
| Where should I look first? | Scorecard, top opportunities, watchlist, next actions or anomalies | A watchlist uses source ordering. Anomalies use the 1.5 × interquartile range rule.                                  |
| How is value distributed?  | Distribution, treemap, Pareto or world map                         | Use nonnegative contributions for share charts and one exact atlas country name per map row.                         |
| How do groups compare?     | Heatmap, cohort matrix, small multiples or flow diagram            | Return one row per pair of dimensions. Cohort calculations come from the source. Small multiples support six series. |
| Are two measures related?  | Bubble chart or correlation                                        | Use numeric pairs. Bubble size uses absolute Y. Pearson correlation needs at least three pairs with variation.       |

The advanced plots accept up to 500 values. For linked exploration, choose the same filter field on two cards. Selecting a mark with a matching field filters linked cards on that page and opens the evidence. Choose **Reset filters** to return.

### Review, discuss and deliver

**Ask this page** uses the question and card titles and types to select cards and a calculation. The browser computes the result from displayed records. Ask for highs, lows, ranges, changes, coverage or recorded next steps. For changes by group, use a pivot or stacked view with consecutive YYYY-MM months and a group series. Only groups observed in both months are compared. Observed changes alone cannot establish causes.

Use **Draft comments** in card settings to discuss a card with other draft editors. Apply the settings and save the draft. Each discussion holds up to 12 messages of 500 characters each. These are editable design notes, with no authorship verification. Resolve or reopen the discussion in settings. A separate reader annotation appears on the published card.

Draft recovery uses tab storage for up to 24 hours, scoped to the signed-in user, workspace, dashboard and saved revision. It excludes snapshots and reader-scoped definitions. Signing out clears the recovery copy. Use **Save draft** to keep work across devices.

With export permission, use **Print / PDF** or **PowerPoint** in the meeting brief. Each slide contains a finding and its scope. For a personal dashboard with weekly refresh, **Email my account** can send a sign-in link after successful scheduled refreshes. Threshold delivery requires a numeric metric at or above the configured limit. Email requires server SMTP and goes only to the owner. It contains no data rows. Manual refresh does not send a scheduled email.

## Add a chart in your own words

On the visual canvas, click or drag **Donut chart**, enter “Revenue at risk by region for renewals due in the next 30 days” and press Enter. A checked chart appears in your draft. Use **Undo** to remove it.

In the advanced editor on a harness dashboard, choose **Add card** and enter “Show revenue at risk by region as a donut chart.” Choose **Preview card**. You can also ask for the chart in **Edit with AI** and choose **Preview edits**. Either path shows one proposed card.

Grasp uses the harness’s default chat model to interpret the request. The model sees page titles and approved source descriptions and field names. Source rows, SQL and existing input values stay out of the model prompt. If the page already has a matching measure, Grasp can reuse its calculation and inputs. It can also check another approved query. A watchlist of the top deals is insufficient to establish total exposure.

If the time window is unclear, enter the period in **Your answer** and preview again. Check the chart and expand **How this is calculated**. Choose **Add to dashboard** to keep the card in the current draft. **Save & load data** refreshes it and makes the supporting records available. A draft preview is temporary and stays out of publications.

## Build with a wizard, a visual measure, or SQL

The schema-aware controls and the staged **Data** tab changes below describe 2.7.3. For 2.7.2, follow the [Cuttlely 2.7.2 card editor guide](https://github.com/cuttlely/cuttlely/blob/v2.7.2/docs/how-to/dashflows.md#build-with-a-wizard-a-visual-measure-or-sql).

On a harness dashboard, choose **Add card** → **Set up manually**. On a file dashboard choose **Add card with wizard**. Use **Dataset** to search by title, specialist, purpose or field. The current source stays visible while you search. Name the card and choose its scope and display. **Preview data** returns up to 20 rows and the total returned row count after validation. An editor with harness editing access can open the source SQL editor to test and publish a parameterized PostgreSQL query through the existing harness workflow.

Both the Classic dialog and Visual Studio’s **Data** tab use schema-aware controls. Value fields offer numeric columns; chart axes and series offer compatible tested columns, with preferred field types listed first. A saved binding outside the current catalog stays visible as **Not a tested column**, beside any validation problem. Choosing a different source keeps compatible fields and parameters whose declared types, choices and bounds still agree; a notice lists cleared settings. If the old source or its saved hash is unavailable, parameter values reset to the new source’s defaults.

Parameters have Yes/No, declared-choice, date, date-time or text controls. Lists with more than eight choices can be searched. Integer and decimal inputs keep exact digit strings, including values such as `9223372036854775807` and `0.10000000000000000001`. **Advanced → Exact parameters (JSON)** accepts quoted exact numbers and refuses numeric literals whose spelling would change during JSON parsing. Advanced also contains **Complete aggregate flag path** and **Nested row array path**. It opens for existing nested paths, completeness paths or parameters the typed controls cannot represent. Nested fields remain editable by name and are checked when the dashboard refreshes. Clearing the nested path keeps the bindings visible for review against tested columns.

The Classic dialog checks changes after a short pause and again on Apply. Problems block Apply; warnings do not. **Preview data** remains explicit. **Cancel**, Escape or closing the dialog discards its edits without reloading.

Visual Studio stages Data-tab edits locally and checks them after a 400 ms pause. A successful check commits the patch as one undo step and starts normal autosave. Incomplete edits show **Not applied yet. Complete the marked fields.**, and the canvas retains the committed card with an **Unapplied changes** marker. **Discard changes** restores the committed settings; leaving Studio drops unapplied edits. A failed check offers **Try again**. Title, layout and Appearance edits can still save independently. After a save failure, the next draft edit resumes autosave; an unchanged failed draft needs an explicit retry.

### Reusable SQL datasets

Open **SQL datasets** under **Grasp** in New UI or **Data & Dashboards** in Classic. You need SQL author access, a published team with an approved connection, and pinned queries enabled to preview or save. Existing saved versions remain readable while pinned queries are off.

This section uses the 2.7.3 interface. In 2.7.2 Classic, open **SQL datasets** directly in the sidebar.

Choose an **Agent team** and enter a **Dataset title**. Choose an **Approved connection** when more than one is available. Search for an approved table or view and open it to inspect the columns. Write a SELECT with a literal LIMIT in **Read-only SQL**. If the query takes parameters, add their definitions and sample values under **Optional inputs**. Select **Preview SQL** and review the typed columns, up to 20 rows, and the source observation date when available. **Test and save version** runs the query again and saves the verified SQL and parameter definitions. Sample input values and preview rows are transient. You can describe what one row represents, identify key columns, and declare numeric measures with units. The editor checks those declarations against the output columns.

#### Publish an approved PostgreSQL connection

These steps use the 2.7.3 interface. In 2.7.2, the node switch is **Block all relations**. In Query Lab, select **1. Preview sync**, **2. Apply mapping changes**, then **3. Save harness**. In 2.7.2 Classic, open **SQL datasets** directly in the sidebar.

Existing saved queries and spreadsheet dashboards work without enabling new SQL datasets. To let team SQL authors write their own queries, the harness owner can follow these steps.

1. In the same workspace, open the harness and select the specialist's **Postgres (MCP)** node.
2. Confirm that **Database connection** uses a saved read-only credential. Set the scope to include at least one approved table or view. An empty selection provides no SQL dataset connection.

    - For a manual scope, select the approved tables or views in the [**Tables and views** picker](./analyst.md#tick-tables-and-views) on the card.
    - If the card shows **Inherited Query Lab scope** or **Saved mapped scope**, [open Query Lab and select the specialist](../how-to/query-lab.md#configuring-query-lab). To change the scope, select the approved tables or views, then select **Review changes**, **Apply changes** and **Save**. Return to **Canvas** and select the **Postgres (MCP)** card wired to that specialist.

3. Under **What it can see**, check **Allow team SQL datasets in Dashflows**. The switch starts off on new harness Postgres cards in Studio and `project init --catalog`, and stays disabled until a saved connection and at least one selected table or view exist, with **Block all tables** off. Existing saved grants stay unchanged; a saved on setting can still be turned off while setup is incomplete. The setting applies to every selected table and view. Use a separate node if authors need a narrower selection.
4. Save the harness and publish if the save created a draft. Open **Grasp → SQL datasets** (Classic: **Data & Dashboards → SQL datasets**), choose the harness and select **Check connections again** if the list was empty.

SQL authoring requires the team's **dashflows:author-sql** grant and the pinned-query feature. If no tables appear, have an admin verify the published node, workspace access to the saved credential and the server setting `CUTTLELY_PINNED_QUERIES`.

Designers can select the dataset by title and version in the visual editor or guided card wizard. Each revision is immutable. Saving v2 keeps v1 available for existing cards. Removing the connection grant or changing its credential or query guard makes affected versions unavailable for future runs. Existing frozen publications retain their snapshot lifecycle and audience rules.

<a id="advanced-edit-sql"></a>

The SQL editor button is **Advanced: edit SQL** in 2.7.3 and **Show SQL** in 2.7.2. The text field is **Calculation SQL** in 2.7.3 and **Measure SQL** in 2.7.2.

For a measure over a complete dataset, choose **Calculate a measure**, select a function and an optional grouping column, and choose **Apply calculation**. **Advanced: edit SQL** exposes the same bounded expression used by the visual builder. For example:

```sql
SELECT region, SUM(net_acv) AS total_acv FROM source GROUP BY region
```

After refreshing a grouped measure, select a chart segment to inspect the input rows for that group. The evidence panel shows the group size and up to 100 records, including lookup-derived dimensions. Opening evidence for the entire card shows all groups in the active filter.

The supported functions are SUM, COUNT, MIN, MAX and MEDIAN. The calculation preserves decimal precision and SQL null semantics. A lookup adds one field from a second tested source in the same harness. It requires matching key types and a unique key on the lookup side. Duplicate keys reject the refresh. A missing match keeps the original row and leaves the added field null. Pivot tables and stacked bars require two dimensions and one value per dimension pair.

A card can nominate a flat output field for a dashboard-wide filter. Cards using that field respond to the selection. Scope filters on published dashboards operate on the stored rows. The refresh time and any source-supplied observation dates appear separately. The evidence view preserves precise amounts, and cards use compact currency.

### Summary-to-detail card drill-down

A `table`, `bar`, `donut`, `trend` or `stacked` card can set an optional presentation-only `drilldown` object pointing `cardId` to a `table` card on the same dashboard. Selecting a summary row, bar or slice opens the evidence panel with the matching stored rows from that detail table — without running a new query or adding a source request.

`drilldown` supports optional `matchField`, `detailField`, `columns` (1–12), `label`, `dateBuckets` (`asOf` + day-offset `buckets` including an optional `missing: true` bucket), `valueMap` (summary value to detail value), and `where` (up to 4 `field`/`in` conditions). Updating `drilldown` preserves the saved snapshot. Display-mode public links and audience-restricted publications omit `drilldown`.

## Teams, personal drafts and portable layouts

Dashflows adds team permissions for viewing, design, publishing, CSV export and public sharing. Existing dashboard viewers and editors retain the corresponding access through their existing chatflow grants. Grant CSV export explicitly. Choose **Personal** at creation for an owner-only draft, or use **Make personal copy**. An owner with publishing access can publish a frozen copy of their own harness dashboard. File dashboards remain private. The creator remains the owner after another designer edits a team dashboard.

Use **Publication audience** to restrict a flat dataset by an explicit field such as region. Assign allowed values to named team member IDs. Every row must supply the field. Tables must select their exportable columns. Protected reads project permitted rows and displayed fields on the server, including CSV. Named-reader publications reject anonymous and API-key access. Row limits also exclude prepared aggregate packets and unrestricted evidence arrays. Designers and publishers have draft access to the source data.

To reuse a dashboard design across teams, use the advanced editor. From a new canvas, **My dashboards → Import or use a spreadsheet** opens the import tools.

1. Save the draft and open **More dashboard actions → Export layout (JSON)**. The file contains the dashboard title, theme, and card names, types, positions and sizes.
2. Switch to the destination team and open **My dashboards → Import or use a spreadsheet**. Choose **More dashboard actions → Import layout**. Choose the file and a destination harness.
3. Choose a tested dataset, business scope, parameter values and relevant display fields for each card. Select **Create personal draft** to validate the bindings and open the new dashboard. Use **Refresh** when you are ready to load data.

The new draft starts with on-demand refresh. SQL, calculated measures, source arguments, snapshots, credentials and sharing settings stay in the original team. To restore a calculated card, configure its measure in the new draft or select a tested dataset that already supplies the calculation.

For automation, `GET /api/v1/dashflows/:id/template` exports the same layout. `POST /api/v1/dashflows/from-template` accepts that template, a destination harness and one binding per card. Each binding specifies the layout card ID, tested destination source, parameters, scope and display fields.

Use **Definition history** to inspect previous definitions and restore one as a new draft revision. Archiving revokes the publication and pauses refreshes. Restoring an archive opens it as an unpublished draft. Up to 20 prior definitions are retained. An editor can opt into refreshing the draft on opening after one hour or one day. Concurrent opens share a refresh lease.

## Refresh and publish

On the visual canvas, check the save status beside the source and the snapshot time above the cards. A saved layout may still be waiting for data. In Visual Studio, dashboard designers can refresh saved drafts backed by a team source. Publishers use **Publish** on their own eligible personal draft or a team dashboard after a successful refresh of the saved revision. For refresh schedules and the detailed controls below, open **Settings → Open advanced editor**.

The refresh status panel shows the current stage, validated-card or prepared-view count, active period/region jobs, elapsed time and the last successful snapshot. Progress is stored with the refresh lease and survives page reloads; the builder automatically reconnects using a small status endpoint. A completed refresh shows the number of cached views ready to publish. Failures show affected combinations and a Retry action without replacing successful data. An expired lease is labeled interrupted. Retrying an interrupted refresh reuses still-valid, revalidated query results fetched since that refresh began, including across repeated restarts. Older cached data is not substituted into a fresh refresh. Prewarming runs one period/region query at a time to limit source and server load; completed published dropdowns remain local reads. **Cancel refresh** immediately releases the selected run; **Cancel & restart** releases it and starts a new refresh. Cancellation preserves the last good and published snapshots and blocks late progress, source starts, cache writes and results from the old run. It does not terminate an already-running database query, which may finish or time out; its result is discarded. A stale cancel request cannot stop a newer run. After a minute without progress, the panel says it is waiting for source results rather than inventing an ETA. Published viewers keep the reviewed snapshot; opted-in interactive selections use the separate filtering path below.

Choose **On demand** or **Every week** under **Refresh draft**. Save and run the first refresh to arm a weekly interval. The server polls once a minute, rechecks the saving author's current team update permission, and claims a durable lease before execution. Missed times produce one refresh, not a backlog. A restart retains the schedule and snapshots. Each dashboard is refreshed atomically; a partial failure never replaces some cards while leaving others from another run.

Older definitions that use an hourly or daily interval are not changed automatically and do not run on a schedule. The next save refuses those values and asks the builder to choose on demand or weekly.

In the advanced editor, **Publish & share** is available to publishers for active team dashboards. It releases the saved, refreshed snapshot and copies a `/dashboards/:id` team link. A viewer must sign in, select the dashboard’s team and hold a viewing grant. Designers can edit and refresh drafts, and publishers release them. Anonymous visitors cannot access private dashboard routes. New scoped keys can read published snapshots and refresh status, start refreshes/account reports, and read their own dashboard reports as described below; editing and publishing still require a signed-in session. Publishers with public sharing access can create a separate view-only link.

Published definitions and data are frozen together. Draft edits and scheduled draft refreshes do not replace a published snapshot: explicitly publish again to replace it. **Unpublish** revokes subsequent shared reads. A person who already loaded data can still retain their copy. Opening a published snapshot executes neither queries nor models. An opted-in interactive selection can query permitted sources, as described below. Phone-sized published views stack the cards instead of requiring canvas panning.

## Let readers change filters

These interactive publication controls are available in 2.7.3. In 2.7.2, publications use frozen snapshots.

Publications are frozen by default. In the builder, open **Dashboard filters** (under **Settings** on the visual canvas), define a typed value or a date range and choose its card parameters. Save the filter definitions, refresh the draft if needed, then use **Test filters** to preview the same controls readers will receive. Choices come from declared source values, without scanning data for options. Filter configuration and filtering do not call a model.

When publishing, select **Let readers change filters**, check the filters readers may use and choose a freshness interval: 0, 300, 3600 or 21600 seconds. **0 seconds** disables stored result reuse; concurrent matching requests can still share an execution. The other choices permit reuse of recent successful source results. This option is available only for signed-in team publications, including selected readers. It is disabled for public links. The server checks current tested sources and the connection used for the snapshot before accepting an interactive publication. If a source or connection changed, follow the message to select the source again when needed, refresh and publish again. Older snapshots also need a refresh before their first interactive publication.

Readers see **Filters · updates data**. Value controls apply after a short pause; ranges and dependent choices require **Apply**. Date ranges show **From** and **Through**, both inclusive. The server converts those days to each tested source's own boundary semantics; readers do not enter an excluded end day. Each boundary has its own limits and choices. A card can follow the dashboard value or override it explicitly, including with a value equal to its default. **Use dashboard value** resumes following. Selections live only in browser memory for the open page and disappear on reload. They do not change the saved definition, snapshot or publication.

While updating, the previous result stays dimmed and labelled with its previous selection. Published rows keep the published default labels, including after an unavailable filter response or a republish conflict. Clearing a text or number input leaves an already submitted update running; the incomplete draft stays unapplied, and Cancel restores the submitted selection. A failure keeps that result and offers **Try again**; an empty result says **No rows**, without presenting a zero. **Cancel**, or Escape inside a filter input, discards unapplied edits and restores the last applied selection without querying or interrupting an update. **Refresh data** requests fresh data for the permitted cards. **Reset filters** restores the published snapshot without querying. A republish invalidates the open publication and asks readers to **Reload**. Unpublished, archived, deleted and revoked dashboards remain unavailable.

In the builder's test controls, **Save as default** saves the selected value under the saved draft revision. Finish other edits and saves first. The server resolves and saves each target's scalar parameters, including different end values for inclusive and exclusive sources. Refresh and republish before readers receive these defaults. This action itself executes no query.

CSV export reflects the published snapshot. A card showing a filtered result, an update, a failed update or an unavailable filter keeps its export button visible but disabled; reset filters to export. Unaffected cards can still export under their existing permissions. Evidence shows the displayed rows, scope, applied selection and query freshness. Filtered views are labelled **Filtered view · not saved**. Existing local search, field filters and prepared pipeline views continue to explore the displayed snapshot.

## Storage and operating limits

Interactive publications allow up to 12 filters and 24 distinct source requests per call. Sources run with at most two concurrent executions per request and four per process, with a 15-second source deadline. A transport failure permits one retry within that deadline. Ordinary requests are limited to 12 per minute and explicit refreshes to three per minute. Successful raw results may be cached according to the publication freshness setting; failed source executions are not cached. Existing row, size and completeness limits still apply. Date ranges require recognized, statically typed SQL comparisons; unsupported comparisons are refused. Dependent filters require a reviewed server relation; the relation registry currently ships empty.

The editor allows up to ten minutes for a card preview or a draft save that checks several sources. A query can finish sooner if its PostgreSQL node or the server sets a shorter limit. For a slow report, check the node’s timeout and the [server time limits](../how-to/server-settings.md#long-running-queries-and-tasks) together. Changing the browser wait alone cannot extend a SQL deadline.

A running refresh renews its lock every 15 seconds. If the worker stops, its lock expires within 90 seconds. Check refresh status before retrying.

`dashflows.sqlite` lives under the harness data directory (`CUTTLELY_DATA_DIR`, otherwise the repository's `.cuttlely` directory). The `dash_flow` table stores workspace, author, revision, definition, last-good typed snapshot, frozen publication, interval due time and refresh lease. SQLite WAL, short immediate writer transactions for claims/publication, and revision-checked settlement coordinate processes on one shared local volume. The writer lock is acquired before reading state and is released before any source query; competing saves or revocations cannot cross that read/write boundary. Back up this database alongside the harness data. Distributed replicas with separate data volumes are unsupported.

### Storage on Postgres (preview)

From 1.7.15, the instance operator moves Dashflows with the other side stores in **Server Settings → Database → Upgrade storage**. Existing active PostgreSQL pilot installations continue using that database. The upgrade copies dashboard definitions, snapshots, public report slots and refresh state. It rebuilds the query cache on demand. [Upgrade and rollback](../how-to/postgres-side-stores.md).

Widget **Filters** opens the source parameter form: date/date-range inputs appear only when the tested source declares them; enumerated periods, numeric limits and other filters keep their source types and bounds. Applying a filter clears the displayed stale snapshot and requires Save/Refresh before republishing. Charts can keep source order or sort by value; tables sort on their headers. These display sorts preserve the original evidence-row identity. A trend follows returned observation order; a composition is for disjoint nonnegative categories, never overlapping risk drivers. Published viewers can sort stored tables. Changing saved source parameters remains a builder action; opted-in interactive selections are temporary.

A dashboard allows 72 cards across up to 24 pages, with at most 12 cards on each page and up to 48 annotations. Dashboards with more than 12 cards can reuse up to 24 distinct source and parameter combinations, including lookups. Each saved snapshot is limited to 16 MiB; a refresh that would exceed it fails and keeps the last good snapshot. Each card allows 1,000 complete rows and 512 KB of row JSON. A query whose returned row count reaches its literal LIMIT is refused because completeness is uncertain. The explicit exception is a single-row aggregate envelope with a configured source field whose value is boolean `true` for completeness. A bounded nested row-array path can select chart rows from that envelope; the original envelope remains available in evidence. A transport truncation or cursor is still refused. Narrow its scope or aggregate at the source. Schedule times are fixed intervals after completion, not calendar-aware cron. Scheduled refreshes use the saved parameters; a moving reporting period must be defined explicitly in the tested query. Credentials stay in the harness; neither SQL nor credentials are copied into a dashboard.

### Archive, restore and permanently delete a dashboard

Use **Archive dashboard** to retire a dashboard. Archive is reversible: **Restore dashboard** returns it as an unpublished draft. Permanent delete is available only after the dashboard is archived. In **My dashboards**, an active row offers **Archive**. An archived row offers **Restore** and **Delete**. An open archived dashboard also offers **Delete dashboard** in **More dashboard actions**. Delete asks you to confirm. If the server refuses the delete, the confirmation stays open and shows the message. It removes the dashboard, its saved evidence and its version history. Pinned queries on the source Harness stay, and uploaded files stay available to other dashboards. The same archive, restore and delete steps are available from the [developer CLI](../how-to/developer-cli.md#archive-restore-and-delete-a-dashboard). Publishing freezes a reviewed snapshot. To release later changes, save, refresh and publish the draft again.

## First harness acceptance test

In the advanced editor, **Use GTM command center** appears on an editable, empty dashboard when the team catalog includes the quarter account-risk saved query. The full 12-card GTM view requires all seven matching saved queries to pass template checks. It includes open pipeline, YTD booked ACV, deals in motion, realized retention, forecast churn, unknown deal values, YTD gross renewal ACV, pipeline composition, quarterly booked trajectory, pipeline risk, recorded renewal drivers and the clickable watchlist. All cards bind to source fields; no hard-coded business values are included. The pipeline lens offers Next 30/60/90 days, This quarter, Next quarter and Custom dates. Refresh prepares all five periods across ALL, AMER, EMEA and APJ (20 combinations). Selecting a prepared period or region switches the pipeline cards locally in the browser, in the advanced builder, team views and legacy public views, without an API call or source execution. Custom dates remain a builder action that saves and refreshes the draft. Other cohorts retain their own periods. Compact KPI display is rounded for readability; ACV amounts display two decimal places in metrics, tables and hovers, while source evidence retains the original bytes. No currency code or conversion is inferred.

The four reviewed single-row aggregate queries (pipeline, YTD sales, realized retention and annual forecast churn) have exact statement-fingerprint contracts in `packages/harness/dashflow-source-contracts.mjs`. SQL or parameter-definition changes invalidate the exception. Pipeline totals and risk/type summaries cover the full cohort before pagination; paged deal details are a disclosed selection and cannot independently use this exception. Aggregate completeness does not establish business semantics, freshness or currency. The quarterly trajectory includes partial buckets and is labeled accordingly; the original source comparison certificate stays in evidence. Regional booking coverage is incomplete, so regional numbers must not be presented as a reconciled global allocation. Forecast churn is distinct from realized churn and pipeline ACV.

Passive dashboard reads use the saved snapshot only (in `dashflows.sqlite`, or in the application database when Dash Flows storage is on Postgres). They do not execute the seven source queries or a model. Manual/scheduled refresh executes sources and prepares all 20 pipeline period/region combinations with at most four source workers. It replaces the draft only when every view validates. A failure keeps the previous generation; incomplete or legacy generations must be refreshed before publishing. Published views remain frozen until explicitly republished, including their period boundaries and source freshness. Selecting a prepared view needs no request, save, query or model call. The snapshot stores the evidence envelope once per combination, shared across its pipeline cards. Account reports can use exact account IDs from the currently published prepared views.

Custom dates cannot be exhaustively prepared: builder edits still use the workspace- and dashboard-scoped six-hour source cache and query missing results. Manual Refresh bypasses that cache. The durable query cache holds at most 64 bounded entries per dashboard, separate from the frozen prepared views; its expiry does not make published dropdowns execute queries. Pipeline periods use UTC half-open boundaries; quarter presets mean the current and next calendar quarters at snapshot preparation time. A running worker renews its lease every 15 seconds; a lost worker becomes interrupted within 90 seconds. Deploy/shutdown detection interrupts the current worker without clearing another process’s refresh.

The source harness supports regional renewal blockers, account health and executive/QBR reports, current account ACV, renewal exposure, realized churn context, pipeline outlook, product adoption/utilization, recorded risk patterns, and technical-document retrieval/native document outputs. These measures have different grains and must not be combined indiscriminately. Account identity resolution, current account value, renewal value, forecast risk and realized churn remain distinct.

The renewal-risk source supports three cohort cards from the existing quarter account-risk source: distinct accounts at risk, renewal opportunities in scope and nine recorded driver-text categories. The query covers the current UTC quarter's open, non-omitted renewals with High, Moderate or Slight Risk and valid active account identities. It aggregates the full eligible cohort before returning one envelope. Categories overlap and cannot be added; prevalence is not a churn probability or causal finding. Missing feedback evidence does not prove absent customer engagement.

The aggregate contract uses `risk_pattern_payload.complete` and `risk_pattern_payload.patterns`; the metrics use `total_risk_accounts` and `total_risk_opportunities`. The preset takes the statement hash from the selected harness catalog. Cards with the same source and exact parameters share one execution per refresh. A fourth card uses the renewals-at-risk source for the up to 100 current-quarter risk-ranked renewal opportunities (a ten-row overview on the dashboard). This is a disclosed selection, not the whole portfolio: its returned count and total eligible count must agree with the typed selected-row envelope. Full cohort metrics are never computed from this watchlist. The table retains returned account IDs and distinguishes renewal ACV from current account value. This pin supports current/next quarter, next week and rolling next-days scopes; the cohort metric pin stays current-quarter only.

Click a returned account name for its stored evidence. For supported opportunity tables, compare records within this snapshot, filter to high and critical risks, or choose **Copy brief**. Check the matching method before using the summary. A name match alone cannot start a health report. **Run full health report** explicitly starts the existing harness asynchronous-run API using that exact validated 18-character account ID, then polls the recorded result. It does not guess identity from a display name or include arbitrary row text in the question. The server's existing harness run permissions apply; a view-only role sees the snapshot but cannot run a report. Closing the drawer leaves the run in harness history. The report uses current source data and is not written over the dashboard snapshot.

No SQL, customer rows, account identifiers or credentials are embedded in the preset.

The read-only acceptance check verified the renewal-risk aggregate envelope and completeness flag, watchlist account IDs and count metadata, and source results for pipeline, YTD sales, retention, forecast churn and quarterly ACV. All seven query results passed local materialization and durable storage for the 12-card command center using seven executions. The asynchronous harness API completed a health report for an exact account ID returned by the watchlist. The check covered the query-result contract and local snapshot storage. Synthetic tests cover storage, authorization, UI and publication behavior separately. Deployment, scheduling and sharing were outside the live check.

Local coverage:

```bash
node --test packages/harness/dashflows.test.mjs
pnpm --filter @cuttlely/server test --runInBand src/routes/dashflows/index.test.ts
pnpm --filter @cuttlely/ui test --runInBand src/views/dashflows
node scripts/live-e2e/dashflows-ui.mjs # UI dev server required; synthetic fixtures only
pnpm verify
```

Source pin stamps are checked by the existing Postgres (MCP) implementation at execution; the dashboard additionally checks the returned pin receipt, complete-result flags and display field shape before materialization.

## Visual showcase

![Regional sales dashboard with synthetic KPIs, a regional ACV breakdown and a median deal-size trend](../images/dashflows-regional-overview.png)

The screenshot uses synthetic demonstration values and account names. It illustrates the implemented UI, not customer results.

## Server-side access keys

With Dashflows enabled and `INBOUND_ACCESS_V2=on`, grant a key the dashboard resource in **Access Keys**. `dashflow:read` plus `chatflows:view` covers `GET /api/v1/dashflows/:id/published`, `/refresh-status` and `/reports/:runId`. `dashflow:report` plus `chatflows:update` covers `POST /api/v1/dashflows/:id/refresh` and `/accounts/:accountId/report`; these also require the referenced stable Harness grant and `harness:run` with its workspace permission.

Report starts accept only exact accounts in the published snapshot. A report can be polled only by the principal that started it for that dashboard; ownership receipts expire after seven days. Keys cannot edit or publish dashboards. New keys start with no grants/scopes. Keep secrets on your server; expiry, caller allowlists, RPM and UTC quotas apply. [Access-key rollout and route matrix](../reference/access-keys.md).

The public UUID link below keeps its own transport and abuse/report limits. It does not also require an inbound key.

## Public dashboard links

Public links remain frozen, including after password unlock. They have no interactive filter bar or new filter-query ability. **Let readers change filters** requires a signed-in team publication.

New public links without a password serve a frozen projection of the visible dashboard. Tables require explicit visible columns and expose the first ten rows. Readers of these open links cannot inspect underlying evidence, request health reports or poll report results.

Anyone with a password-protected link can see the dashboard title on the unlock screen. The password gates the full published snapshot. After unlocking, readers receive stored fields and supporting evidence and can request health reports and poll their results, whether or not CSV export is enabled. Use a password only when everyone who has it may see the full snapshot.

CSV download is off by default. If the publisher turns on **Allow CSV export on this public link**, readers of an open link can download a card as CSV with its visible columns and every stored table row, including rows beyond the ten shown on the page. This export omits underlying evidence. On a password-protected link, readers must unlock the snapshot before downloading any CSV. The CSV can include stored card fields that the page does not show. Enable CSV export on a password-protected link only when everyone who has the password may see those fields.

Signed-in workspace viewers can still open the team version under its normal grants. Use a selected audience when access must be restricted.

Older public links can still expose stored evidence, prepared periods and account-scoped reports until revoked or republished. Republish without a password to convert an existing link to display-only access. If the link has a password, select **Remove password protection** before publishing. To replace the link itself, revoke it first and publish again. Public routes return no-store and noindex headers. Turning off Dashflows disables them.

### Team publications and ownership

Readers can browse the team's published dashboards from Dashflows. The list uses the frozen publication title and applies its reader scope before returning a link. Designers can choose standard, wide or full-width cards. The mobile view fits the available screen.

A user with the Dashflows manage grant can transfer a team dashboard to an active member of the same team. The new owner starts with its saved layout and revision history. Transfer revokes the existing publication, clears its stored data, and pauses scheduled refresh until the new owner reviews it. The team audit log records exports, changes to a draft's audience, publication and revocation, archive, restore and delete, and ownership transfer.

Newly tested PostgreSQL datasets can obtain the types of built-in fields directly from the database result metadata, including on an empty result. A dataset tested on an older release may need a fresh author test to populate its column types for the visual builder.

### Compare two periods

Apply an ungrouped measure to a complete flat dataset, select **Compare two periods**, and choose the date column and both UTC windows. Each start is inclusive and each end is exclusive. Choose equal numbers of days or equal numbers of complete calendar months. Both periods use the same dataset revision, parameters, and calculation.

The card shows the exact difference when both measures are available. Select either bar to see its contributing rows. No source rows, missing measure values, and a recorded zero have distinct displays. A sum, minimum, maximum or median is withheld when any contributing amount is missing. When a supplied dataset snapshot precedes a period's end, the card shows **Incomplete period** and retains the observed evidence. Without a snapshot cutoff, the evidence panel labels coverage unknown.

### Propose a dashboard with GRASP

Select a harness, choose **Build with AI** and describe the business question. Try “Show upcoming renewals, accounts at risk and immediate actions for the sales team.” Choose **Suggest dashboard**. The designer looks for relevant approved queries automatically. **Choose datasets** lets you specify tested datasets and inputs yourself.

Automatic discovery sends the question, a bounded catalog of source descriptions and parameter definitions, and selected schemas to the harness model. The server checks the inputs and reads up to six distinct source and parameter combinations through the team’s approved PostgreSQL bindings. The designer can use the configured exploratory analyst model for a second attempt within the same budget. Only the preview shows sample results. The models receive no result rows or SQL from these reads.

Check the preview, including any omitted items. Expand **How this is calculated** to see a card’s source and scope. Uncheck cards you want to leave out. **Use editable draft** adds the cards to your canvas. **Save & load data** saves the draft and starts a refresh. With a manual selection, use **Save draft** and **Refresh**. Publishing remains a separate step.

**Use GTM command center** checks the template before adding cards. For an approved query saved without column metadata, the server reads the field names and types from PostgreSQL during preview, save and refresh. The original approval stays unchanged. If no card can be verified, check the connection and query inputs. A changed or expired approval still needs review by the harness owner.

<a id="edit-with-ai"></a>

For a dashboard with cards, choose **Edit with AI**. Describe the change, for example “Make Sales by region full width and switch to the Office theme.” You can change the name of the dashboard or cards, resize or remove a card, and switch compatible charts to a bar chart or trend line. **Preview edits** shows each affected card and its proposed change. **Apply to draft** updates the open editor. Use **Save draft** to keep the edits. To propose additional cards from tested datasets, choose **Plan multiple cards** inside the same dialog.

For manual design, choose **Scatter plot** and bind two numeric axes, or **Pipeline stages** with a stage label and a nonnegative measure in the desired source order. A pipeline displays observed values at each stage. For a median trend, choose a trend line, select **MEDIAN**, and group by a period column such as an ISO month. Each point uses the median of the non-null observations in its period. Hover or focus a chart mark for details and select it to open the evidence flyout.

**Dashboard theme** in the canvas offers Light, Dark, High visibility and Office. Classic retains the original appearance. The dashboard saves the theme with its definition and includes it in its published snapshot.

## Saved queries palette tips

When changing an existing card’s source, **Dataset** loads the eligible catalog once per harness and card kind, then searches locally. It lists the current source first, compatible sources next and other sources last. **Fits this card** describes field types: matching field types does not confirm the business meaning. Review the purpose, specialist, fields and parameters before choosing. An unavailable source and a changed saved hash have separate messages. Typing never selects a source: click a result or use the arrow keys and Enter. Escape closes the picker; Tab leaves without selecting. The picker uses metadata only and does not execute a source or call a model.

-   **Untested queries:** Collapsed under **Show untested (N)**. Expand the section to see which queries still need verification, then test them from **Harness configuration → Test pinned queries** so they appear as ready in Dashflows.
-   **Non-overlapping placement:** Clicking `+` on Saved queries tiles places each new card using its actual card dimensions in the next open slot without overlapping existing cards.
-   **Same-title tiles:** When multiple saved queries share the same title, each tile displays a differentiator tag (specialist name, a distinguishing column, or a short hash) so you can tell them apart without hovering.
-   **Switching from Stacked bars to Bar chart:** Additive measures (`COUNT`, `SUM`, or integer counts) automatically sum duplicate category labels into one bar per label; non-additive measures (`AVG`, `MEDIAN`, `MIN`, `MAX`) are not summed and show a hint to use Stacked bars when series values differ.

## Related

-   [Query Lab](../how-to/query-lab.md) — map per-specialist PostgreSQL tables, views, and materialized views in Harness Studio before testing and publishing sources for Dashflows.
