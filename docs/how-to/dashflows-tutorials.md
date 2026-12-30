# Build your first Dashflow

Turn six fictional sales records into a private dashboard and check the numbers behind a chart.

[Sign in](./first-sign-in.md) to Cuttlely using the 2.7.3 interface. You need dashboard design access and Dashflows enabled (the default). The sample is built in. You can complete this tutorial without a file, a database connection or a model key.

<a id="try-the-sample-file"></a>

## Your first dashboard on the canvas

1. In Classic, select **Data & Dashboards → Dashflows**. In the New UI, select **Grasp → Dashflows** from the sidebar.
2. On the empty canvas, under **Step 1 · Choose your data**, select **Use a spreadsheet or sample data**. In **Start with your data**, select **Try sample sales data**.
3. Under **Shape your dashboard**, change **Dashboard name** to `Sample sales review`. In the **Internal** column, change **Column type** to **Exclude**. The selection now shows **6 rows · 3 columns selected**.
4. Keep **Sales** for **Measure**, **Total** for **Calculation**, **Region** for **Break down by**, and **Date** for **Trend by**. Set **Compare with** to **Donut chart** and select **Preview charts**.
5. In **Choose your cards**, check **Total sales** of **9,231.00** and **Records** of **6**. Select **Save personal dashboard**.

## Check the saved dashboard

On the saved **Sample sales review** dashboard, find **Total sales by region** and select **Europe** in the chart legend. The evidence shows three sales of **630**, **1,900**, and **800**, for a total of **3,330**. Close the evidence panel. Select **Back to Dashflows**, open **My dashboards** if the panel is closed, and reopen **Sample sales review** to confirm it was saved.

![Saved Sample sales review in the New UI with total sales of 9,231.00 and six records](../images/tutorials/dashflow-sample.png)

For your own spreadsheet, see [file formats and limits](../reference/dashflows.md#start-with-your-data). For team dashboards, refresh and sharing, see the [Dashflows guide](./dashflows.md).

## Renewal risk example

[Watch the 48-second narrated walkthrough](../../website/public/media/grasp/visual-canvas.mp4) or [read the English captions](../../website/public/media/grasp/visual-canvas.vtt). The recording uses an earlier interface and a prepared sample renewal source. For a similar report with your team’s data, see [Design on the canvas](../reference/dashflows.md#design-on-the-canvas).

### Check the renewal total

The recorded example has six renewals totaling **$3.2m**, with **$1.6m** at risk. Larkspur contributes $960k and Orchard contributes $640k. Orchard is critical, so it comes first in the action list. The [evidence panel guide](../reference/dashflows.md#check-a-number-on-the-canvas) explains how to check the date window, calculation and inputs behind a result.

![Reading view of the fictional renewal dashboard, including a Next actions table](../images/grasp-reading-view.png)

## Lead a renewal review

The sample [meeting brief](../reference/dashflows.md#prepare-for-a-meeting) summarizes the upcoming renewals and links to their evidence. An author needs an approved renewal source. The 7-, 30- and 90-day windows overlap. Compare each window separately to avoid counting a contract twice.

![Sample renewal meeting brief with source dates and evidence links](../images/grasp-meeting-brief.png)

## Check three orders

The [three-order practice dataset](../reference/query-lab.md#test-a-revenue-total) contains three amounts: 11, 12 and 12. A [PostgreSQL dashboard preview](./dashflows.md#build-from-postgresql) over `fixture.orders` returns **3** for the record count and **35** for the sum of `net`. Both orders worth 12 contribute to the total.

## Build a chart with the wizard

The optional [SQL example](#prepare-the-practice-dataset) groups won opportunities by region and sums `new_acv` in the [visual measure builder](../reference/dashflows.md#build-with-a-wizard-a-visual-measure-or-sql). The example has four groups.

| Region     | Won new ACV | Deals contributing |
| ---------- | ----------: | -----------------: |
| AMER       |      $32.75 |                  2 |
| EMEA       |      $15.00 |                  1 |
| APJ        |       $0.00 |                  1 |
| Unassigned |       $1.75 |                  1 |

The overall total is **$49.50**. A recorded zero such as APJ includes a contributing record. An empty result has no contributing record.

## Design or edit in plain language

AI-assisted charts need edit access, a ready data source, and a [configured designer model](../reference/dashflows.md#choose-a-workspace-ai-designer). See [Add a chart in your own words](../reference/dashflows.md#add-a-chart-in-your-own-words) for the guided preview.

## Inspect a published number

Use the [signed-in sharing guide](../reference/dashflows.md#sharing-a-snapshot) to make a team snapshot available to the intended audience. On the signed-in version of the SQL example, the **AMER** bar is backed by records **d01** and **d02**. Their values, **20.25** and **12.50**, explain the displayed **32.75**. Review what each type of [public dashboard link](../reference/dashflows.md#public-dashboard-links) exposes before sharing.

## Prepare the practice dataset

This optional SQL example is the source of the five closed-won deals in the website’s regional sales chart. It uses a separate training database, a published agent team with an approved read-only PostgreSQL connection, and SQL dataset author access. See [Reusable SQL datasets](./dashflows.md#reusable-sql-datasets) for the setup.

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
