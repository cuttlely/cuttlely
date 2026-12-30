# Grasp Dashflows tutorials

Start with a question or a spreadsheet. The renewal walkthrough uses six sample contracts. The separate SQL exercise uses five fictional closed-won opportunities totaling **$49.50**. Each exercise has its own data and expected results.

| If you are…                          | Start here                                                            | What you need                                                                 |
| ------------------------------------ | --------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| An author with a spreadsheet         | [Try the sample file](#try-the-sample-file)                           | Dashboard design access                                                       |
| A first-time author                  | [Drop a chart on the canvas](#your-first-dashboard-on-the-canvas)     | Dashboard design access and a source with renewal and risk data               |
| An author using AI                   | [Design or edit in plain language](#design-or-edit-in-plain-language) | Design access and a configured chat model on the team's harness               |
| A dashboard reader                   | [Inspect a published number](#inspect-a-published-number)             | View access, the team link, and inclusion in its audience                     |
| A SQL analyst preparing the exercise | [Prepare the practice dataset](#prepare-the-practice-dataset)         | SQL dataset author permission and an approved read-only PostgreSQL connection |

## Your first dashboard on the canvas

[Watch the 48-second narrated walkthrough](../../website/public/media/grasp/visual-canvas.mp4) or [read the English captions](../../website/public/media/grasp/visual-canvas.vtt). The video uses sample data.

1. Open **Grasp → Open Dashflows**. Check the source beside the title. For this exercise use a source with approved renewal and risk data.
2. Drag **Donut chart** onto the dotted area. Type **Revenue at risk by region for renewals due in the next 30 days** and press Enter. If the source needs a date or risk definition, add that detail and retry.

    ![A Donut chart prompt asking for revenue at risk by region for renewals due in the next 30 days](../images/grasp-prompt.png)

3. Choose **Inspect evidence**. Confirm the date window and check that the amounts reflect at-risk renewals. A zero and an unavailable value have different meanings.

    ![The resulting risk donut with $960k in the Americas, $640k in Europe, $0 in Asia Pacific and Inspect evidence at the bottom](../images/grasp-risk-donut.png)

4. Type **Add a table of the five largest at-risk renewals with next actions**. Check the table. Drag its corner to make more room. Use **Undo** or **Redo** to change your mind.
5. Choose **Preview** to see the layout without editing tools. Return to **Edit dashboard**. The saved draft is private until you explicitly publish a snapshot.

For a whole dashboard, open a new canvas and try **Show upcoming renewals, risk by region and the most urgent next actions**. Check any coverage message for parts that could not be answered.

### Check the renewal total

Ask **Which renewals are due in the next 30 days? Show risk by region and next steps.** Use a source with renewal dates, annual contract values (ACV), risk levels, regions and owners. The figures below belong to the sample team. Your workspace will return its own results.

1. In **Preview**, choose **Reading view** on desktop. On a phone, scroll through the stacked cards. Compare renewal ACV with revenue at risk.

    ![Reading view shows six renewals and a Next actions table with two urgent calls](../images/grasp-reading-view.png)

2. Check the high and critical deals in **Next actions**. In the sample, Larkspur contributes $960k and Orchard contributes $640k. Together that is $1.6m at risk out of $3.2m due. Orchard is critical, so Sam takes the first call even though Larkspur is larger.
3. In the signed-in dashboard, choose **Inspect evidence** on the **Next actions** table or the risk donut from the first exercise. Expand **Calculation and inputs** if available. Check the date window, risk definition and the **Risk ACV** column. Four other contracts have no at-risk amount in this example.

    ![The donut’s evidence panel shows the risk measure, six input rows and the three group totals. Close is at the upper right.](../images/grasp-calculation.png)

4. Choose **Close**. On a wide screen, switch back to **Canvas view** to see the original layout. Use **Edit dashboard** to change the draft.

The guided templates, wizard and SQL exercises below use the advanced editor. From a blank canvas, choose **Settings → Open advanced editor**. For spreadsheets choose **My dashboards → Import or use a spreadsheet**.

## Check three orders

Use the [three synthetic orders](../reference/query-lab.md#test-a-revenue-total) in a disposable reporting database. The amounts are 11, 12 and 12.

The linked Query Lab and Dashflows steps use the 2.7.3 interface. In 2.7.2, use **1. Preview sync**, **2. Apply mapping changes**, then **3. Save harness** in Query Lab, and open **Dashflows** directly in the Classic sidebar.

1. Open a blank Dashflow and choose [Build from PostgreSQL](./dashflows.md#build-from-postgresql). Select your approved reporting connection and find `fixture.orders`.
2. Choose **Count records → One total** and preview. Expect **3**.
3. Select **Back**. Choose **Sum of Net → One total** and preview. Expect **35**. Both orders worth 12 belong in the total.
4. Create a private draft. Compare the headline number with the summary table. If you have a category such as region, repeat with that field as the breakdown and compare the groups with the original total.

## Try the sample file

1. From the canvas open **My dashboards → Import or use a spreadsheet**, then **Use my data → Try sample sales data**. The file has six fictional sales. Change **Internal** to **Exclude**. Check that the selection shows six rows and three columns.
2. Keep **Sales**, **Total** and **Region**. Set **Compare with** to **Donut chart**, leave **Date** as the trend, then select **Preview charts**.
3. Check the sales total of **9,231.00** across six records. Save the personal dashboard. Select **Europe** in the legend and check that 630, 1,900 and 800 add up to **3,330**.
4. Select **Back to Dashflows**. In **My dashboards**, choose **Import or use a spreadsheet**, then **Use my data**. Reopen **Quarterly sales** under **Your saved datasets**. Set **Calculation** to **Median** and preview the charts. Europe's median is **800**. You can close the preview without changing the first dashboard.

For your own file, see [file formats and limits](./dashflows.md#start-with-your-data).

## Lead a renewal review

Use a harness with an approved renewal list, monthly exposure, recorded risk and assigned actions. The examples below use fictional figures. Your team will see its own available sources and results.

**On the canvas**, choose **Renewal risk**. Review the 7, 30 and 90-day windows, then choose **Build**. The windows overlap, so adding the three lists would double count renewals. Once the snapshot time appears, open **Meeting brief**. Pick a finding and check which contracts support it. If the brief lists only row counts, open the evidence table to review the risk drivers. Copy your notes when ready.

![Grasp meeting brief beside the sample renewal dashboard, with source dates and links to inspect the evidence](../images/grasp-meeting-brief.png)

**For a custom report in the advanced editor**, follow these steps.

1. Select the harness and choose **Weekly GTM review**. Replace the example with “Show total ACV and the count of renewals due in the next 30 days, renewal count by region, monthly at-risk ACV and each contract’s next step and owner.”
2. Choose **Preview dashboard**. Look for two metrics, a categorical breakdown, a time series and an action list. Open **How this is calculated**. Confirm that the amount and count refer to the same window and each contract appears once. If a source failed, review the alternate source and any uncovered topics. Do not present a partial selection as the total.
3. Try “Call it Renewal briefing” under **Refine this preview**. Choose **Update preview**. Use **Restore previous preview** to return to the prior selection. Choose **Save personal draft & load** when satisfied. No publication is required.
4. Review **Worth a look**. For example, three consecutive monthly observations of $570k, $710k and $865k trigger a signal for two increases. Missing months, repeated months or missing observations prevent this comparison. Other signals include a reached limit, a missed goal or rows explicitly marked high risk or worse. They summarize observed data. They do not predict a loss or explain its cause.
5. Select a signal to inspect the supporting records. For a metric choose **Inspect evidence → Calculation and inputs**. Check the source date separately from the stored snapshot time. An aggregate can be traced only to the inputs the source provided.
6. Choose **Explore** on the total ACV card and type “Break that down by region.” Choose **Preview breakdown**. The model can choose a tested field from the same query. The server preserves the original aggregation and source parameters. If a field is missing, ask the source author for it.
7. Choose **Add alongside original**, **Save & load data**, then **View dashboard**. Compare the exact regional values in the evidence drawer with the original total. For example, $1,735,000, $1,020,000 and $445,000 add up to $3,200,000. Check unassigned regions and any duplicate contracts if your sums differ.

**Explore** requires edit access, space for another card and a single-source calculated measure. Clear active dashboard filters and return to the original snapshot before exploring. Lookups, comparisons and nested results require the card editor.

## Build a chart with the wizard

1. Open **Grasp → Open Dashflows**. In the classic sidebar choose **Dashflows**. Start a new dashboard, choose **Edit canvas**, select the harness containing **Sales reporting rows**, and give the dashboard a title such as **Regional sales**. Keep team ownership if you intend to publish to your team.
2. Choose **Add card** → **Set up manually**, select **Sales reporting rows · v1**, and choose **Next**. Enter **Guided regional totals** as the card title, **Won new ACV from January through September 2026** as the business scope, and **Bar chart** as the display. The dataset below supplies the date and stage filters. The scope label describes them.
3. Choose **Configure fields and filters**. Under **Calculate a measure**, select **SUM** for Calculation, **new_acv** for Measure column, and **region** for Group by. Choose **Apply calculation**, then **Add to canvas**.
4. Choose **Save draft**, then **Refresh**. When the refresh finishes, choose **View dashboard** if the canvas is open. Check the four values below. The bars can appear in a different order.

| Region     | Won new ACV | Deals contributing |
| ---------- | ----------: | -----------------: |
| AMER       |      $32.75 |                  2 |
| EMEA       |      $15.00 |                  1 |
| APJ        |       $0.00 |                  1 |
| Unassigned |       $1.75 |                  1 |

![A synthetic regional ACV card with four bars and an Inspect evidence action](../images/dashflows-regional-totals.png)

To add a headline total, repeat the wizard with **Key metric**, **SUM**, and **new_acv**. Leave **Group by** empty. The result should be **$49.50**.

## Design or edit in plain language

**Starting with one chart.** In **Edit canvas**, drag a donut chart onto the canvas. Enter “Show each region’s share of won new ACV” and select **Preview card**. Check that the source covers the expected period and that each region has one slice. Choose **Add to canvas**, then **Save & load data**. If the preview needs another measure, revise the prompt or select **Set up manually** to choose the fields.

**Starting from an empty dashboard.** Choose the harness. Try “Show total won new ACV and a bar chart of won new ACV by region. Use the Office theme.” Choose **Preview dashboard**. Review the proposed source, calculation and grouping for each card. Choose **Use editable draft**, then **Save & load data**. If you want to use the practice dataset specifically, open **Edit canvas → Build with AI → Choose datasets** before generating and pick it by name. In that mode, save the draft and refresh it manually.

**Changing the chart you built above.** Choose **Edit with AI** and enter “Make Guided regional totals full width, rename it Sales by region, and switch to the dark theme.” Choose **Preview edits**. The preview should name the original card, show its new title and width, and show the dashboard theme change.

![AI edit preview showing a card resize, rename and theme change before application](../images/dashflows-edit-preview.png)

Choose **Cancel** to discard the proposal, or **Apply to draft** to see it in your editor. **Save draft** keeps the changes after reload. For one new chart, type the request directly into **Edit with AI** or [choose **Add card**](./dashflows.md#add-a-chart-in-your-own-words). For several, choose **Plan multiple cards**. For layout edits, the model receives your request, titles and display settings.

## Inspect a published number

For a canvas dashboard, a publisher opens **Publish** after the refresh completes. Choose **Workspace viewers** or **Selected people**, check the audience and any row limits, then choose **Publish snapshot**. A reader in that audience can open the signed-in link and choose **Inspect evidence** on a card.

New public links without a password show a display snapshot and omit supporting evidence. After a visitor unlocks a password-protected link, they receive the full published snapshot, including stored fields and supporting evidence. Review what each type of [public dashboard link](../reference/dashflows.md#public-dashboard-links) exposes before sharing.

For the regional bar chart in the advanced editor, follow these steps.

1. A publisher saves and refreshes the team dashboard, opens **Publish & share**, and publishes with **Signed-in team only**. Send the team link to a reader who is in the dashboard audience.
2. As the reader, open the link or find the dashboard under **Team dashboards**. Select the **AMER** bar with the mouse, or focus its button and press Enter. In the evidence panel, look for records **d01** and **d02**. Their amounts, **20.25** and **12.50**, explain the displayed **32.75**.
3. Close the panel and select **APJ**. Record **d04** has an observed zero. An empty result has no contributing record. Edit and refresh the draft to try another layout. Readers see that revision after the publisher publishes again.

## Prepare the practice dataset

The fixture below is for a separate training database. Have its owner create the table once. Configure the harness's PostgreSQL connection for SQL dataset authoring, allow this specific relation, and give the connection read access. The dashboard wizard only needs the resulting tested dataset. See [Reusable SQL datasets](./dashflows.md#reusable-sql-datasets).

```sql
CREATE TABLE public.grasp_tutorial_deals (
    id text PRIMARY KEY,
    region text,
    new_acv numeric(12, 2),
    stage text,
    close_date date
);

INSERT INTO public.grasp_tutorial_deals VALUES
    ('d01', 'AMER', 20.25, 'Won',  '2026-02-02'),
    ('d02', 'AMER', 12.50, 'Won',  '2026-03-03'),
    ('d03', 'EMEA', 15.00, 'Won',  '2026-04-01'),
    ('d04', 'APJ',   0.00, 'Won',  '2026-06-06'),
    ('d05', NULL,    1.75, 'Won',  '2026-06-09'),
    ('d06', 'AMER', 99.00, 'Open', '2026-08-08'),
    ('d07', 'APJ',  90.00, 'Won',  '2025-12-31'),
    ('d08', 'EMEA', 80.00, 'Won',  '2026-10-01');
```

In **Grasp → SQL datasets**, choose the harness and start a new dataset. Enter **Sales reporting rows**, select the approved connection, and paste this query into **Read-only SQL**.

```sql
SELECT id AS opportunity_name,
       COALESCE(region, 'Unassigned') AS region,
       new_acv, stage, close_date
FROM public.grasp_tutorial_deals
WHERE stage = 'Won'
  AND close_date >= DATE '2026-01-01'
  AND close_date < DATE '2026-10-01'
ORDER BY id
LIMIT 100
```

Choose **Preview SQL**. Expect five rows, **d01** through **d05**. The last three fixture records exercise the stage filter and both date boundaries. Choose **Test and save version**. The visual wizard and AI designer can now select version 1. Future dataset revisions have their own versions, so you can test a new definition before switching existing cards.

## If a step looks different

| What you see                             | What to check                                                                                                                                                |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Components cover a card                  | Toggle **Components** to hide the library. It closes automatically when the window narrows in 2.2.1.                                                         |
| The evidence drawer is behind the canvas | Check that the server runs 2.2.1 or later. Once the draft has saved, reload the page to get the updated editor.                                              |
| No calculation appears                   | A plain table may have no aggregate. Check the source rows and scope. Display-only public links omit evidence. Unlocked password-protected links include it. |
| Only published dashboards are visible    | Ask the team owner about design access. A reader can inspect published evidence.                                                                             |
| The dataset picker is empty              | Confirm the current team and harness, then check that the SQL author tested and saved the dataset on its approved connection.                                |
| A card is waiting for data               | Save and refresh the draft. If refresh fails, open its status before interpreting an older snapshot.                                                         |
| Your teammate sees the old layout        | Open the draft as a publisher, confirm its refreshed contents, then publish the revision.                                                                    |

[Dashflows reference and operating limits](../reference/dashflows.md#storage-and-operating-limits)
