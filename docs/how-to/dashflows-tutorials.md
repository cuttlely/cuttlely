# Build your first Dashflow

<a id="grasp-dashflows-tutorials"></a>

Turn six fictional sales records into a private dashboard and check the numbers behind a chart.

[Sign in](./first-sign-in.md) to Cuttlely using the 2.7.3 interface. You need dashboard design access and Dashflows enabled (the default). The sample is built in. You can complete this tutorial without a file, a database connection or a model key.

<figure class="cl-doc-video" id="dashflow-video">
  <video controls playsinline preload="metadata" width="1280" height="720" poster="/media/walkthroughs/first-dashflow.webp?v=5895973e" aria-label="Build a Dashflow from sample sales">
    <source src="/media/walkthroughs/first-dashflow.mp4?v=5c5791f8" type="video/mp4" />
    <track kind="captions" src="/media/walkthroughs/first-dashflow.vtt?v=2a7a5add" srclang="en" label="English" />
  </video>
  <figcaption>Build a Dashflow from sample sales (51 s) · <a href="https://cuttlely.com/media/walkthroughs/first-dashflow.mp4?v=5c5791f8">Open video</a> · <a href="https://cuttlely.com/media/walkthroughs/first-dashflow.vtt?v=2a7a5add">English captions</a></figcaption>
</figure>

<a id="try-the-sample-file"></a>

## Build from sample sales

1. In Classic, select **Data & Dashboards → Dashflows**. In the New UI, select **Grasp → Dashflows** from the sidebar. If you’re already in a saved dashboard, select **Back to Dashflows**. From the dashboard list, select **+ New dashboard** to reach the blank canvas.
2. On the empty canvas, select **Use a spreadsheet or try sample data**. In **Start with your data**, select **Try sample sales data**.
3. Under **Shape your dashboard**, change **Dashboard name** to `Sample sales review`. In the **Internal** column, change **Column type** to **Exclude**. The selection now shows **6 rows · 3 columns selected**.
4. Keep **Sales** for **Measure**, **Total** for **Calculation**, **Region** for **Break down by**, and **Date** for **Trend by**. Set **Compare with** to **Donut chart** and select **Preview charts**.
5. In **Choose your cards**, check **Total sales** of **9,231.00** and **Records** of **6**. Select **Save personal dashboard**.

## Check the saved dashboard

On the saved **Sample sales review** dashboard, find **Total sales by region** and select **Europe** in the chart legend. The evidence shows three sales of **630**, **1,900**, and **800**, for a total of **3,330**. Close the evidence panel. Select **Back to Dashflows**, open **My dashboards** if the panel is closed, and reopen **Sample sales review** to confirm it was saved.

![Saved Sample sales review in the New UI with total sales of 9,231.00 and six records](../images/tutorials/dashflow-sample.png)

For your own spreadsheet, see [file formats and limits](../reference/dashflows.md#start-with-your-data). For team dashboards, refresh and sharing, see the [Dashflows guide](./dashflows.md).

<a id="your-first-dashboard-on-the-canvas"></a>

## Review renewal risk on the canvas

<figure class="cl-doc-video" id="renewal-walkthrough">
  <video controls playsinline preload="metadata" width="1280" height="720" poster="/media/grasp/visual-canvas.webp?v=f24b9d4f" aria-label="Review renewal risk and copy a meeting brief in Dashflows">
    <source src="/media/grasp/visual-canvas.mp4?v=3a175ec3" type="video/mp4" />
    <track kind="captions" src="/media/grasp/visual-canvas.vtt?v=b6b76941" srclang="en" label="English" />
  </video>
  <figcaption>Review renewal risk and copy a meeting brief in Dashflows (45 s) · <a href="https://cuttlely.com/media/grasp/visual-canvas.mp4?v=3a175ec3">Open video</a> · <a href="https://cuttlely.com/media/grasp/visual-canvas.vtt?v=b6b76941">English captions</a></figcaption>
</figure>

### Check the renewal total

To follow along with your team’s data, use dashboard design access and a published agent team you can access with an approved source for renewal dates, annual contract values (ACV), risk levels, regions and owners. You also need a model on the team or in [Grasp designer settings](../reference/dashflows.md#choose-a-workspace-ai-designer).

1. Open a blank canvas using the [first step for your layout](#build-from-sample-sales).
2. Use the source selector beside the dashboard title to choose the approved renewal source. Ask “Which renewals are due in the next 30 days? Show risk by region and next steps.” Review the proposed cards and any coverage warnings.
3. After the snapshot time appears, select **Preview**. If the toolbar offers **Reading view**, select it. **Canvas view (auto-fit: Reading)** means you’re already in Reading view. On a narrow screen, scroll through the stacked cards. Compare the renewal total with the amount at risk.

The recorded example has six renewals totaling **$3.2m**, with **$1.6m** at risk. Larkspur contributes $960k and Orchard contributes $640k. Orchard is critical, so it comes first in **Next actions**.

![Reading view of the fictional renewal dashboard, including a Next actions table](../images/grasp-reading-view.png)

Choose **Inspect evidence** on the risk chart and expand **Calculation and inputs**. Check the 30-day window and the contracts behind the at-risk amount. Close the evidence and open **Meeting brief**. Select a finding to check its evidence, then close the evidence and reopen **Meeting brief** to select **Copy meeting brief**. Select **Close brief** to return to Preview. See [Prepare for a meeting](../reference/dashflows.md#prepare-for-a-meeting) for the brief’s sharing and evidence controls.

![Sample renewal meeting brief with source dates and evidence links](../images/grasp-meeting-brief.png)

## Lead a renewal review

The **Build a renewal dashboard** and **Investigate a risk** recordings use a prepared renewal source. To try the same exercise, use dashboard design access and a published agent team you can access with an approved renewal source and a configured model.

1. Start on a blank Dashflows canvas. From the saved dashboard or its Preview, select **Back to Dashflows**, then **+ New dashboard**. If you’re starting here, [open Dashflows for your layout](#build-from-sample-sales).
2. On the blank canvas, select **Settings → Open advanced editor**. Select the agent team that provides your renewal data and choose **Weekly GTM review**. Ask for the total ACV and count of renewals due in the next 30 days, the count by region, monthly at-risk ACV and the next action and owner for each contract.
3. Select **Preview dashboard**. Check which sources responded and which cards they support. Under **Refine this preview**, ask for a change such as “Call it Renewal briefing” and select **Update preview**. When ready, select **Save personal draft & load**.
4. If the saved draft shows a warning in **Worth a look**, open it. In the example, Orchard is critical and Sam owns the next action. On the total ACV card, use **Inspect evidence → Calculation and inputs** to check the underlying contracts and the source date. The sample has six contracts.
5. If the dashboard is filtered, select **Reset filters**. If you’re viewing a prepared range, reopen the draft to return to its original snapshot. On the total ACV card, choose **Explore**, enter “Break that down by region” and choose **Preview breakdown**. Select **Add alongside original**, then **Save & load data** and **View dashboard**. Select a region bar to check which contracts it counts. The sample regional values of $1,735,000, $1,020,000 and $445,000 add up to the original $3,200,000.

**Explore** requires edit access, room for another card and a calculated card that uses a single source. See [Start with a report](../reference/dashflows.md#start-with-a-report) for guided renewal windows.

## Check three orders

The [three-order practice dataset](../reference/query-lab.md#test-a-revenue-total) contains three amounts of 11, 12 and 12. Have the database owner create `fixture.orders` using the SQL in that exercise and grant your read-only connection access to the view.

1. Follow the [PostgreSQL dashboard preview](./dashflows.md#build-from-postgresql) prerequisites and open the guide with your approved connection. Under **Find a table or view**, select `fixture.orders`, then select **Choose fields**.
2. Keep **Count records**, choose **One total** under **Break it down by**, and select **Preview dashboard**. Check that the count is **3**.
3. Select **Back**, choose **Sum of Net** and **One total**, then select **Preview dashboard** again. Check that the total is **35**. Both orders worth 12 contribute. Select **Create private draft** to save the sum.

## Build a chart with the wizard

This optional exercise builds the homepage’s chart of won new annual contract value (ACV) by region. Start with the [practice data and PostgreSQL prerequisites](#prepare-the-practice-dataset). In **SQL datasets**, use the example query to [test and save version 1](../reference/dashflows.md#reusable-sql-datasets) of **Sales reporting rows**. Check that the preview returns five deals.

1. [Open a blank Dashflows canvas for your layout](#build-from-sample-sales). Select **Settings → Open advanced editor**, then **Edit canvas**. Give the dashboard a **Title** such as `Regional sales`. Under **Harness**, select the agent team with the saved dataset. Set **Ownership** to **Team dashboard** if you plan to publish it to your team.
2. Select **Add card → Set up manually** and search for `Sales reporting rows`. Select **Sales reporting rows · v1**, then **Next**. Enter `Won new ACV by region` as the **Card title** and `Closed-won deals from January through September 2026` under **What this card covers**. Set **Display** to **Bar chart**, then select **Configure fields and filters**.
3. Under **Calculate a measure**, set **Calculation** to **SUM**, **Measure column** to `new_acv`, and **Group by** to `region`. Select **Apply calculation**, then **Add to canvas**.
4. Select **Save draft**, then **Refresh**. When the refresh finishes, select **View dashboard** if you’re still editing. Check these values.

| Region     | Won new ACV | Deals contributing |
| ---------- | ----------: | -----------------: |
| AMER       |      $32.75 |                  2 |
| EMEA       |      $15.00 |                  1 |
| APJ        |       $0.00 |                  1 |
| Unassigned |       $1.75 |                  1 |

The overall total is **$49.50**. A recorded zero such as APJ includes a contributing record. An empty result has no contributing record.

## Design or edit in plain language

AI-assisted charts need edit access, a ready data source, and a [configured designer model](../reference/dashflows.md#choose-a-workspace-ai-designer). See [Add a chart in your own words](../reference/dashflows.md#add-a-chart-in-your-own-words) to preview a new card, or [Edit with AI](../reference/dashflows.md#edit-with-ai) to change a title, card size or theme.

## Inspect a published number

1. [Build and refresh the regional chart](#build-a-chart-with-the-wizard) with **Ownership** set to **Team dashboard**.
2. In the advanced editor, select **Publish & share** if you have publishing permission. Set **Audience** to **Signed-in team only**, then select **Publish snapshot & copy link**. Share the link with a reader who has viewing access in that workspace.
3. As the reader, open the link. Viewers can also find it under **Team dashboards** in Dashflows. Select the **AMER** bar and check the evidence for records **d01** and **d02**. Their values, **20.25** and **12.50**, add up to **32.75**.

See [Refresh and publish](../reference/dashflows.md#refresh-and-publish) for the advanced editor’s refresh controls and [Public dashboard links](../reference/dashflows.md#public-dashboard-links) for what public links expose.

## Prepare the practice dataset

This optional SQL example is the source of the five closed-won deals in the website’s regional sales chart. It uses a separate training database, a published agent team with an approved read-only PostgreSQL connection, and SQL dataset author access. Have the database owner run the SQL below and grant the team’s connection permission to read `public.grasp_tutorial_deals`. See [Reusable SQL datasets](./dashflows.md#reusable-sql-datasets) for the setup.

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

The example dataset is **Sales reporting rows**. This is its read-only query.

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

The query returns five rows, **d01** through **d05**. The last three fixture records exercise the stage filter and both date boundaries.

## If a step looks different

Check that your server uses the 2.7.3 interface. For a missing dashboard or an unavailable source, see the [Dashflows reference and operating limits](../reference/dashflows.md#storage-and-operating-limits).
