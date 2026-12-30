# Self-serve enterprise renewal evaluation

Reproduce the six synthetic renewals used on the website, from catalog discovery through a scoped specialist, reference contract validation, wrong-result detection and traceable Grasp evidence. The Critical-only draft returns **$640,000**; High plus Critical returns **$1,600,000**. The missing **$960,000** belongs to Larkspur. All six deals total $3,200,000 and fall within 30 days.

## Prerequisites

Use Node **24** (the repository pins the exact version in `.nvmrc`), a repository checkout containing this guide, installed dependencies, and Docker for a disposable local PostgreSQL database. From the repository root:

```bash
pnpm install --frozen-lockfile

docker run --rm -d --name cuttlely-eval-pg \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=cuttlely_eval \
  -p 127.0.0.1:54329:5432 \
  postgres:17-alpine
```

Wait until `docker exec cuttlely-eval-pg pg_isready -U postgres -d cuttlely_eval` reports accepting connections. Use only this disposable database: the runner creates and normally drops the reserved `cuttlely_eval_renewals` schema. Do not point it at application or customer data. No model key or running Cuttlely server is needed for the automated evaluation.

The [fixture manifest](../../samples/evaluation/renewal-risk/README.md) lists the SQL, contract, graph fragment and dashboard files. The contract owner `eval-revops-owner` is a synthetic offline identity, not a workspace person.

## Step 1: Automated offline evaluation

Allow about two minutes for setup and the automated checks. From the repository root:

```bash
DATABASE_URL=postgres://postgres:postgres@127.0.0.1:54329/cuttlely_eval \
  node scripts/eval-renewal-enterprise.mjs --keep-schema
```

`--keep-schema` preserves the fixture for the Studio exercise. Without it, cleanup drops the schema even after a stage failure. Use `--help` for all options. To retain a machine-readable timing and verification receipt, repeat with `--json`:

```bash
DATABASE_URL=postgres://postgres:postgres@127.0.0.1:54329/cuttlely_eval \
  node scripts/eval-renewal-enterprise.mjs --json --keep-schema > renewal-receipt.json
```

The runner loads the existing server Query Lab validators, advisory checker and expected-result comparator. Every stage runs against real PostgreSQL:

| Check                         | Required result                                                                                                              |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Seed and catalog discovery    | Six accounts and renewals; all three tables and their columns discovered; repeated SQL stays idempotent                      |
| Specialist boundary           | The `pipeline` specialist can join `renewals` to `accounts`; the real relation guard explicitly refuses `compensation_audit` |
| Reference contract validation | No parse, SQL, catalog-reference or unresolved issues; each metric and join specialist connects to its source                |
| Wrong draft detection         | Aggregate **Different** (one missing and one extra value); evidence **Different** (Larkspur missing); $960,000 gap           |
| Corrected query verification  | Aggregate **Match** with $1,600,000; evidence **Match** with two rows                                                        |
| Dashboard evidence            | KPI equals source ACV of $640,000 plus $960,000, with the same account owners and next actions                               |

The receipt labels the contract `validated_reference_fixture`. Its synthetic offline owner set exists only for this reference validation. Actual human approval requires Step 2. The saved-pin advisory remains a warning mechanism: the casts and evidence projections in this fixture require manual structural review, including on the corrected queries. Matching expected rows checks this fixture only. Semantic warnings do not rewrite arbitrary model SQL at runtime.

Timing receipts reflect local hardware on synthetic data, not a multi-tenant production benchmark. There are no model calls in these six checks.

## Step 2: Review and approve interactively in Studio

Use a separate evaluation workspace on Cuttlely 2.7.2 or 2.7.3. See [Self-host Cuttlely](./self-host.md) for setup instructions. The server must be able to reach the kept PostgreSQL database. The address `127.0.0.1:54329` is the host connection, so a containerized server needs a reachable database address on its own network. Store connection credentials locally in Cuttlely, never in the fixture files.

1. Have the database owner provision a dedicated read-only login with schema usage and SELECT access to the synthetic tables. Catalog discovery may show all three; only `cuttlely_eval_renewals.renewals` and `cuttlely_eval_renewals.accounts` belong in the specialist scope. Enable [Pinned queries](./pinned-queries.md#turn-the-flag-on) through the designated operator or host setting `CUTTLELY_PINNED_QUERIES=1`. Dashflows is on by default; an existing explicit off setting stays off under **Server Settings → Advanced**.
2. Create and save a test harness with a Harness Prime and a **Harness Specialist**. Use the source and specialist nodes and connecting edge in `harness.renewal-risk.graph.json` as the reference. You can combine the fragment with your existing Prime and model through [Edit JSON](./edit-canvas-json.md), retaining the rest of that harness. Keep node IDs `pg-renewals` and `pipeline`, or update the contract and expected-case IDs to match your nodes. Attach your read-only credential to the **Postgres (MCP)** node. The fragment is not a complete model-ready team and carries no tested stamps.
3. [Enable Query Lab](./query-lab.md#configuring-query-lab) with **Enable without AI**. Open **Query Lab** beside **Canvas** in Harness Studio. Refresh the catalog, choose the specialist and select only the renewal and account tables. In 2.7.3, select **Review changes**, **Apply changes**, then **Save**. In 2.7.2, use **1. Preview sync**, **2. Apply mapping changes**, then **3. Save harness**. Publish for Live when ready. With **Publish instantly** on, saving updates Live. Keep the compensation audit table outside the selected scope.
4. Return to **Canvas**. On the PostgreSQL node, add or edit the four pins from the graph and use **Test & save** on each one. An execution test can pass for the wrong Critical-only query. After testing all four, select **Save Harness** to persist the tested queries for expected-result checks.
5. Return to **Query Lab**. Turn on **Enable semantic contracts**, then turn on [**Check expected results**](../reference/query-lab.md#check-the-rows-a-saved-query-returns) before editing the draft. Use `contract.renewal-risk.json` to populate the draft metric and allowed join in the editor. Replace `eval-revops-owner` with a real authorized workspace owner ID. Keep `SUM(acv)`, filters `risk IN ('High', 'Critical')` and `renewal_window_days <= 30`, entity key `account_id`, USD, and the explicit `pipeline` allowlist. The many-to-one inner join links the two `account_id` keys. If you changed node IDs, update the connection alias and specialist IDs too. Use the JSON file as a reference for editing. Open **Edit expected results**, copy the contract's `expectations` array with your actual IDs, and select **Apply to draft**. These SQL statements cast totals to integers, so expected totals and ACV cells are JSON numbers.
6. Select **Validate** and **Save draft**. Refresh the catalog and review the definitions, owner, filters, join keys, item access and revision diff. As a signed-in person with harness configuration access, select **Approve**. This is where real human contract approval happens. Run the draft and corrected cases for that revision: draft cases should show "N missing and N extra rows.", and corrected cases should show "All N rows match." [Compare saved queries with the approved revision](../reference/query-lab.md#compare-saved-queries-with-an-approved-revision) separately; review the warnings rather than treating a passing example as semantic certification. Approval does not grant table access.
7. For the Grasp dashboard, you need a runnable harness with a [chat model connected to **Harness Prime**](../reference/harnesses.md#connect-a-chat-model-to-harness-prime). Enable **Allow team SQL datasets in Dashflows** on the selected PostgreSQL connection, then save and publish the harness. With SQL dataset author permission, open **Grasp → SQL datasets** in New UI or **Data & Dashboards → SQL datasets** in 2.7.3 Classic. In 2.7.2 Classic, select **SQL datasets** directly in the sidebar. For each query from `dashflow.renewal-risk.setup.json`, select **Preview SQL** and check the results, then select **Test and save version**. Follow [Import layout](../reference/dashflows.md#teams-personal-drafts-and-portable-layouts) to import `dashflow.renewal-risk.layout.json`, bind each card to its tested dataset using the recipe's scope and display fields, and choose **Create personal draft**. Refresh and open the saved **Renewal risk evaluation** dashboard. The KPI is $1,600,000. Inspect the source table to see $640,000 for Orchard and $960,000 for Larkspur, each with its owner and next action. The [sales dashboard guide](./grasp-sales-demo.md#import-and-open) also provides an optional signed-in browser helper for the same layout and setup formats.

Read the [Query Lab reference](../reference/query-lab.md), [Pinned queries](./pinned-queries.md) and the [Dashflows reference](../reference/dashflows.md) for permissions, stale evidence, retesting and publishing limits. Dashboard design, publication and human acceptance are separate from the CLI receipt. The two source rows are directly inspectable; these casted queries do not promise automatic approved-metric lineage.

## Step 3: Optional live-model question

If you skipped the dashboard, [connect a chat model to **Harness Prime**](../reference/harnesses.md#connect-a-chat-model-to-harness-prime). Configure the specialist's model, then test and publish the team. Open its chat in Chromata and ask:

> Which renewals are high or critical in the next 30 days, and who owns the next step?

For pinned-only execution, untick **Allow free SQL (query + describe)** after testing the pins. Keep only the corrected pins on a separate interactive copy so the model is not offered the deliberately wrong draft tools. Recheck its contract case IDs and review any changed approval evidence. Model wording and latency depend on your model and hardware; check the answer against the two source rows and $1,600,000 total.

## Cleanup

The automated runner drops its fixture schema unless `--keep-schema` is set. When finished with the kept database, stop the disposable container:

```bash
docker stop cuttlely-eval-pg
```

The container was started with `--rm`, so stopping it removes its disposable data. Remove any test workspace credentials or dashboards you no longer need through their normal Studio controls.
