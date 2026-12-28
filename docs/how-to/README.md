# How-to guides

Step-by-step guides for building, installing, signing in and running Cuttlely. Each guide covers one task. The full docs index, with the reference pages, is the [Docs overview](../README.md).

## New in 2.7.3

-   Let signed-in team readers [change permitted dashboard filters](./dashflows.md#let-readers-change-filters). Publications stay frozen unless the publisher opts in; public links stay frozen.
-   Search tested sources and edit exact parameters with [schema-aware card controls](./dashflows.md#build-with-a-wizard-a-visual-measure-or-sql).
-   [Review GitHub copy clashes](./versioning.md#review-version-file-changes) before approving Version History copy recovery.
-   Run the [self-serve enterprise renewal evaluation](./enterprise-evaluation.md) with synthetic PostgreSQL data and traceable dashboard evidence.
-   Review [capability maturity and operational proof](../reference/capability-maturity.md), the [model catalog updates](../reference/model-list.md) and [fixes and dependency security updates](../../CHANGELOG.md).

## New in 2.7.2

-   [Connect BigQuery or Databricks](./query-lab.md#connect-snowflake-salesforce-bigquery-or-databricks) in Query Lab. Live BigQuery and Databricks checks are outstanding.
-   [Find Query Lab](./query-lab.md#configuring-query-lab) from the agent team list or a new harness, with clearer mapping, scope and save guidance. Query Lab stays optional and off unless enabled.
-   [Archive, restore or permanently delete an archived dashboard](./dashflows.md#archive-restore-and-permanently-delete-a-dashboard) in Studio or through the [CLI lifecycle commands](./developer-cli.md#archive-restore-and-delete-a-dashboard).
-   Open [Schedule in Settings on a saved harness canvas](./harnesses.md#run-it-on-a-schedule). A draft-only harness asks you to finish and publish first.
-   Bulk [Test pinned queries](./pinned-queries.md#testing-all-pinned-queries-in-a-harness) can ask the saved Harness Prime model for missing sample dates, numbers and booleans before testing against PostgreSQL.

## New in 2.7.1

[Build from PostgreSQL](./dashflows.md#build-from-postgresql) or [check three sample orders](./dashflows-tutorials.md#check-three-orders). In Query Lab, a [workspace assistant](./server-settings.md#query-lab-assistant) is the workspace model choice in Server Settings. Specialist scopes remain the relations a specialist may read. You can also select tables without AI.

## Enterprise evaluation

-   [Run the self-serve renewal evaluation](./enterprise-evaluation.md): local PostgreSQL checks, a JSON receipt and interactive Query Lab approval.

## New in 2.7.0

[Find the missing $12 in three orders](./query-lab.md#test-a-revenue-total). Define revenue once, compare a saved query with an expected result and follow a dashboard total back to its source. Learn how to [connect Snowflake or Salesforce](./query-lab.md#connect-snowflake-or-salesforce) and [review a contract in Git](./developer-cli.md#review-a-query-lab-contract-in-git).

## New in 2.6.0

Opt in to [Query Lab](./query-lab.md) in Harness Studio, [test every pinned query in one run](./pinned-queries.md#testing-all-pinned-queries-in-a-harness), and use **Back to Dashflows** to return to [My dashboards](./dashflows.md).

## New in 2.5.7

Dashflows Visual Studio adds a **Saved queries** palette with scaled mini-previews, full-catalog search, a resizable Components rail, and an edit-in-place card inspector. [Dashflows](./dashflows.md).

## New in 2.5.6

Add summary-to-detail card [drilldown](./dashflows.md) across Dashflow cards, plus the December 21 bundled model catalog refresh.

## New in 2.5.5

Published dashboards and public dashboard links open in [Reading view](./dashflows.md), where donut legends show every slice and trendline charts are taller.

## New in 2.5.4

[Protect a public chatflow with a password](./share-and-embed.md#share-a-link), and build Dashflows with up to 72 cards across 24 pages, with search and filters across tables.

## New in 2.5.3

[Protect a public Dashflow link with a password](./dashflows.md#public-dashboard-links) and page through source tables 100 rows at a time.

## New in 2.5.2

[Review missing GitHub files](./versioning.md#review-missing-github-files) and resume copying published versions.

## New in 2.5.1

[Connect a coding agent](./cli-coding-agents.md) and select eligible projects together. Review excluded projects before approval.

## New in 2.5.0

[Sign in to the CLI with Studio](./connect-cli.md). Approve specific projects in a workspace and use `cuttlely whoami` to check your selection.

## New in 2.4.0

Build a Harness, Chatflow or Dashflow from JSON with the Cuttlely CLI. The [private Agentflow preview](./developer-cli.md#verify-a-private-agentflow-separately) supports a simple static reply.

## Cuttlely CLI

-   [Use Claude Code, Codex or Grokbot](./cli-coding-agents.md). Try a local edit and connect to a workspace from your agent’s terminal.
-   [Download the primer and validate your first project](./cli-primer.md).
-   [Connect to your workspace](./connect-cli.md). Sign in through Studio on compatible builds. For 2.4.0, use a scoped key and verify one project.
-   [Make a small edit and review the diff](./developer-cli.md#make-a-reviewable-change).
-   [Create a private draft from scratch](./developer-cli.md#create-a-project-from-scratch) with workspace-approved components.
-   [Check and deploy an existing project](./developer-cli.md#check-and-deploy-an-existing-project) with separate approval for publishing.
-   [Configure scoped project keys](../reference/access-keys.md#scoped-cli-projects).

## New in 2.3.1

[Format amounts and dates](./dashflows.md#format-amounts-and-dates) on a Grasp card. Open **Behind the numbers** to check the full amount and inspect the original source value.

## New in 2.3.0

[Start a sales review](./dashflows-tutorials.md#lead-a-renewal-review), inspect the evidence and [copy a meeting brief](./dashflows.md#prepare-for-a-meeting). Workspace owners can [choose a Grasp AI designer](./dashflows.md#choose-a-workspace-ai-designer).

## New in 2.2.1

On the [Grasp canvas](./dashflows-tutorials.md#your-first-dashboard-on-the-canvas), choose **Inspect evidence** to check the calculation and source rows. The panel now opens above the canvas in both editing and preview modes.

## New in 2.2.0

[Create a dashboard on the canvas](./dashflows-tutorials.md#your-first-dashboard-on-the-canvas). Ask for a chart or an entire briefing, review the evidence and publish a snapshot for your audience.

## New in 2.1.5

[Add a chart in your own words](./dashflows.md#add-a-chart-in-your-own-words) from **Add card** or **Edit with AI**. Check the calculation and add the preview to your open dashboard.

## New in 2.1.4

Use [Grasp Dashflows](./dashflows.md) to review upcoming renewals, analyze past churn or prepare a list of next actions. Check the selected sources before saving. Harness owners can review [team SQL dataset access](./dashflows.md#reusable-sql-datasets) directly on the Postgres node.

## New in 2.1.3

[Lead a renewal review](./dashflows-tutorials.md#lead-a-renewal-review) with a Chromata team or [start with your data](./dashflows.md#start-with-your-data) in a private file dashboard. Check a risk signal, inspect the records behind a total and compare regions. The file designer works without a model and offers optional prompt assistance.

## New in 2.1.2

Build a Grasp dashboard from a harness and a prompt, or drop a card on the canvas and describe what it should show. Try the [Sales overview sample](./grasp-sales-demo.md) to see how the SQL-backed dashboard works. Native servers skip the Hermes warm-up. Operators can manage the Node.js heap budget under [Server Settings → Advanced → Memory](./server-settings.md).

## New in 2.1.1

A stopped Docker container or `npx cuttlely` install starts again in place, and `hash-password > owner.hash` writes only the hash during first-owner setup. [SQWD Server Metrics](./observability.md#server-metrics-in-sqwd) and the [Box connector](./box.md) are new. [Changelog](../../CHANGELOG.md).

## New in 2.1.0

Dashflows is on by default in Cuttlely 2.1. Administrators manage it under **Server Settings → Advanced**. An existing explicit off setting stays off. Build a dashboard with a visual wizard or a tested SQL dataset, edit it with AI, and publish a team snapshot. [Grasp Dashflows tutorials](./dashflows-tutorials.md) · [Dashflows guide](./dashflows.md).

## New in 2.0.4

Harness runs record success when the verified report is complete and the source lacks evidence for an optional interpretation. The run trace records the omission. This update also includes Gmail MIME encoding and dependency updates. [Changelog](../../CHANGELOG.md).

## New in 2.0.3

-   Enable **New UI** from the account menu or Appearance to use Cuttlely Home and the workspace views. Existing users start in Classic.
-   [Approve eligible saved queries without samples](./import-verify.md#approve-queries-without-samples) or choose a working connection when verifying an imported draft.

## New in 2.0.2

Create PDF, PowerPoint, Word, Excel, CSV and PNG downloads with the bundled native renderers. [Permissions, deployment and limits](../reference/kraken-native-runtime.md#create-downloadable-documents-and-images). Standard deployments use [on-demand native role checks](../reference/kraken-native-runtime.md#trying-a-mixed-team-on-demand); operators can explicitly require `strict` whole-team admission.

## New in 2.0.1

Background runs retain CSV downloads generated by native numeric code. [Upgrade and retry a failed download](../upgrading.md#upgrading-to-201).

## New in 2.0.0

-   [Upgrade an existing installation](../upgrading.md#upgrading-to-200). Back up first, rehearse saved teams with the native runtime and verify your worker and storage configuration.
-   [Run published teams](./harness-agent-mode.md). Inspect Agent Mode and Router Mode through the API and canvas.
-   [Configure isolated code and file output](../reference/kraken-native-runtime.md#run-saved-shell-and-python-workloads-offline). Standard images include Python, Bash and the pinned file libraries. Check saved permissions, sandbox readiness and actual downloads.

## New in 1.8.0

Use **Stop all jobs** in **Server Settings → Database → Upgrade storage** to pause new work and follow the live progress of a PostgreSQL cutover. [Storage upgrade and recovery](./postgres-side-stores.md#before-the-upgrade).

## New in 1.7.17

Use **Server Settings → Database → Upgrade storage** to move supported runtime data into PostgreSQL. Replacement containers recover committed messages, settings and memory notes using the original installation key. [Migration and recovery](./postgres-side-stores.md#chat-sessions-after-disk-loss).

## New in 1.7.16

-   Refresh the PostgreSQL storage inventory to distinguish bundled runtime skills from custom files. [Review operator-supplied files](./postgres-side-stores.md#operator-supplied-files).

## New in 1.7.15

-   Install on ephemeral disks, update an existing PostgreSQL service, or migrate a SQLite installation. Compare PostgreSQL-only with an optional S3-compatible bucket. [Upgrade and rollback](./postgres-side-stores.md).

## New in 1.7.14

-   Keep operator authority and saved settings when an ephemeral container is replaced. [Operator storage](./instance-operator.md#keep-authority-and-settings-when-a-container-is-replaced).
-   Stage a replacement encryption key on an isolated restore, then verify it before reopening traffic. [Key rotation](./server-settings.md#rotate-the-installation-encryption-key).
-   Configure the SQL attempt allowance for each specialist turn. [Server settings](./server-settings.md).

## New in 1.7.13

-   Run a chief directly and inspect its specialist steps. [Agent mode](./harness-agent-mode.md).
-   Manage agent time limits and review when a saved change takes effect. [Server settings](./server-settings.md#long-running-queries-and-tasks).
-   Review the one-time Analyst password migration before upgrading. [Upgrade guide](../upgrading.md#upgrading-to-1713).

## New in 1.7.12

-   **Connect roster over the runtime's stdio framing.** Roster now connects over the stdio framing the agent runtime uses; it had never connected since 1.0. Boot is about 60 seconds faster per mixed-model harness (about 2 minutes with two), and the chief's `run_specialist` tool now registers. Router traffic is unchanged. [Upgrade guide](../upgrading.md#upgrading-to-1712).
-   **Keep concurrent ETL controls consistent.** Starting, resuming, pausing and cancelling ETL runs at the same moment no longer leaves a cancelled or paused run running or starts a second run for one pipeline. [ETL](./etl.md).

## New in 1.7.11

-   **Let the agent runtime finish a cold start.** The startup tool list is no longer refused while the runtime status is `restarting`, so the runtime can answer health and come up. Tool calls and chat completions are still refused until then. [Upgrade guide](../upgrading.md#upgrading-to-1711).

## New in 1.7.10

-   **Point health checks at liveness.** The image, Compose and Render probe `/api/v1/ping/live`; keep strict `/api/v1/ping` for readiness. [Health checks](./reverse-proxy.md#health-checks).
-   **Recover the agent runtime in place.** Backoff, cooldown and in-place stack restart, with `503 RUNTIME_UNAVAILABLE` and `Retry-After` while it is down. [Agent runtime recovery](./server-settings.md#agent-runtime-recovery).
-   **Store Dash Flows on Postgres (preview).** Default-off `CUTTLELY_APP_DATABASE_STORES` switch. [Storage on Postgres](./dashflows.md#storage-on-postgres-preview).

## New in 1.7.9

-   **Trace a single Harness node.** Use LangSmith Analytics without a Tool Agent wrapper. [LangSmith tracing](../reference/langsmith-tracing.md#harness-chatflows).
-   **Resume ETL work.** Scans yield to requests, interrupted repository files resume correctly and error-limit failures retain their first cause. [ETL](./etl.md).
-   **Create the first owner from host configuration.** Bootstrap an empty local-password installation without the setup link. Existing accounts are preserved. [Sign in](./sign-in.md#from-host-configuration).
-   **Review dropped import edges.** Missing source outputs and target inputs are reported instead of reassigned. [Bring your flows](../bring-your-flows.md).
-   **Read operator request errors.** Active-code guidance and neutral limit messages appear as errors when a request is refused. [Instance operator](./instance-operator.md).

## New in 1.7.8

-   **Choose a GitHub branch for version history.** Select a repository, then a branch. Existing connections keep working, and named environment chains retain their mappings. [Version History](./versioning.md).

## New in 1.7.7

-   **Cancellation stays within one chat.** Stopping an agent-team chat leaves other chats using the same specialist running. [Harnesses](./harnesses.md).

## New in 1.7.6

-   **Import and verify with automatic inputs.** Required dates, calendar periods and numeric inputs are selected from defaults, the query and bounded samples of selected tables. Optional filters without defaults stay unset. A query that cannot be tested safely stays unverified. [Import and verify](./import-verify.md).
-   **Try an imported team before Publish.** Signed-in canvas chat can run an unpublished harness. Its draft conversation state stays separate from runnable profiles, so a preview does not block the first Publish. External runs still need a published team. [Harnesses](./harnesses.md).
-   **Reset local passwords.** Generate a one-time reset link in User Management, copy it privately, or have configured mail deliver it. The server still checks team, permission, identity-provider and owner restrictions. [Users without AuthKit](./users-without-authkit.md#reset-a-local-users-password).
-   **Manage people across teams.** View each person's teams, roles, status and last login; disable or reactivate a local account; and change or cancel a pending invitation. Role assignments are preserved, and disabled sessions, links and keys are not restored on reactivation. [Manage users and teams](./users-without-authkit.md).

## New in 1.7.5

-   Version History can connect a GitHub repository that already has files or commits. The first copy adds its versions on top of the existing history, and a GitHub change to a path this server copied stops the copy instead of overwriting it. [Version History](./versioning.md).
-   Import & verify reports skipped or untested output contracts as not tested, tests every saved query in a large flow, and checks each output contract against its own fresh result. PDF checks use the bundled agent runtime's Python libraries. A PostgreSQL card whose saved queries need a retest returns that error instead of an empty success.
-   Follow-up prompts omit blank or invalid temperature values and omit temperature for OpenAI reasoning models that do not accept one.

## New in 1.7.4

-   An analyst specialist stays ready after another specialist lists tools. Unset Analyst storage is Auto. [Analyst mode](./analyst.md).
-   Importing a harness attaches a credential that already exists here with the same name and type, including a nested credential id next to an empty credential slot. [Bring your existing flows](../bring-your-flows.md).
-   **Import & verify** retests saved queries on this server before Publish. A stamp in the file is not trusted. Live stays as it is until the checks pass.
-   Try the demo on a fresh install saves the staged team. [Try the demo](./try-the-demo.md).

## New in 1.7.3

-   A request that gets no answer no longer replaces the page with **Something went wrong**. The page says the server could not be reached. Reload after a failed page load or read; for a failed save or settings update, use Save or Retry so unsaved edits are not discarded. See [What does "The server could not be reached" mean?](../faq.md#what-does-the-server-could-not-be-reached-mean). Importing a chatflow keeps a connection when only the handle type name changed.
-   Brief connection drops while you edit are retried quietly for reads and option loads. A save no longer marks later edits as saved. A canvas whose draft status cannot be loaded stays closed with Retry. [Canvas cards](./canvas.md).
-   Self-hosted installs behind a reverse proxy keep idle connections open for 65 seconds by default. See the [reverse proxy guide](./reverse-proxy.md). [Install with Docker](./docker.md).
-   Draft and Live saves of an existing flow, without new file data, are kept and retried quietly when a request gets no answer. If that still fails, the canvas keeps the edits and offers Retry. A save with new file data is attempted once per Save and is not resent automatically. After an unanswered create, check your flows in another tab before trying again.
-   [Pending invitations](./users-without-authkit.md). An active owner or an Admin (`users:manage`) can cancel a pending invitation from User Management, including another pending owner invite, and revoke its links. Removing an active or disabled person from every team stays limited to an active owner.

## New in 1.7.2

-   [Choose what chat shows](./share-and-embed.md#what-the-chat-shows) with **Show tool events**. Chatflows start with it Off; Harness run cards stay visible. The shared link and website embed show answers, sources, attachments and Harness run cards, without other live tool or step status cards.
-   Access-key and Publish dialogs have clearer labels and controls. Calls between flows and agent teams keep the caller's access permissions, including calls from an external worker. [Access keys](./access-keys.md).
-   The [first-account setup steps](../../README.md#your-first-10-minutes) explain that the setup code needs local sign-in already enabled at the host, and that [claiming the instance operator](./instance-operator.md) is a separate step. [Upgrade notes](../upgrading.md).

## New in 1.7.1

-   [Create a working access key](./access-keys.md) with flow-first presets, automatic Harness prerequisites, a server check and copyable examples. Private copies and saved API access fail closed. [Upgrade notes](../upgrading.md).

## New in 1.7.0

-   [Designate the instance operator](./instance-operator.md). Only actual host bindings grandfather; legacy installs claim in the panel with one host-log code. Routine lifecycle is in the panel; the CLI is emergency recovery. Overrides, revocation and recovery. Read the [1.7.0 upgrade warnings](../upgrading.md) before deployment.

-   [Create and manage access keys](./access-keys.md). Create a scoped key, restrict callers, call a private flow, rotate and revoke it. Enforcement defaults to `off`; follow operator rollout first. [Policy and route reference](../reference/access-keys.md).
-   [Pending owner invitations](./users-without-authkit.md). An active owner can cancel another pending owner invite and revoke its links; active owners remain read-only in the Users UI.

## New in 1.6.1

-   **Dashflows in 1.6.1** was an opt-in beta with searchable account lists, executive hover summaries, a six-hour cache for pipeline date-range presets, and optional public snapshot links with account-scoped health reports. [Current Dashflows guide](./dashflows.md).

## New in 1.6.0

-   **Dashflows in 1.6.0** debuted as an opt-in beta for building dashboards from tested PostgreSQL queries, with weekly or on-demand draft refreshes. [Current Dashflows guide](./dashflows.md).
-   **Updated:** [Runtime warm-up](./harnesses.md#runtime-warm-up). Choose Off, Probe periodically (the default), or Timed full warmup, then save and restart.
-   **Updated:** [Version history](./versioning.md#keep-a-copy-in-github). Connect a GitHub Enterprise host, and use **Back** from an open version without returning to it again.
-   **Updated:** [Share and embed](./share-and-embed.md). Public chat and embedded chat show the paperclip for File Upload, and public PDF downloads work in a signed-in browser session.
-   **Updated:** [Context and tokens](./context-and-tokens.md). File-capable specialists receive complete recent answers within the documented limit for follow-up report exports.

## New in 1.5.2

-   **New:** [Sort answer tables](./answer-tables.md). Click a column header in a chat answer's table to sort it, in the app chat and the embedded widget.
-   **Updated:** [While a run works](./harnesses.md#while-a-run-works). A running harness card shows a live status line, a status per specialist and a timer, with optional playful lines you can turn off per chatflow.
-   **Updated:** [Template variables insert values exactly](./canvas.md#template-variables-insert-values-exactly). Agentflow variables keep `$` characters as written.

## New in 1.5.1

-   **New:** [Set the evidence budget](./evidence-budget.md). **Evidence budget (bytes)** in **Admin** sets how much protected source detail specialists get for analysis, with an optional value per specialist.

## New in 1.5.0

-   **New:** [SCIM provisioning](./auth-sso.md#scim-provisioning). Okta or Entra ID creates, updates and deactivates Cuttlely users, and group mappings give them a team and a role, with a preview first.
-   **New:** [Tidy the layout](./harnesses.md#tidy-the-layout). **Tidy layout** on the harness canvas puts Harness Prime first and one row per specialist; **Undo** puts the cards back.
-   **New:** [Read web pages as source text](./harnesses.md#read-web-pages-as-source-text). The Web Browser card can return bounded excerpts of the real page and record the exact address it read.
-   **New:** [Trusted outputs](../reference/trusted-outputs.md). The CSV contract's opt-in `escapeFormulas` setting, and `renderWhen` with `otherwisePath` for lookups that end unresolved.
-   **Updated:** [Set up generic OIDC](./auth-sso.md#set-up-generic-oidc) and [Set up local login](./auth-sso.md#set-up-local-login). The sign-in methods added in 1.4.9, now on one page with SCIM and [WorkOS](./auth-sso.md#set-up-workos).
-   **Updated:** [Analyst mode](./analyst.md#recent-changes). The regrouped Postgres (MCP) panel, and the **Not connected.** note a harness shows when this server has no database for its analyst.

## Build agent teams

-   [Harnesses](./harnesses.md). Build an agent team, connect a chat model, try it, publish it and call it from your app.
-   [Run a harness in agent mode](./harness-agent-mode.md). Call the chief on the agent runtime and let it delegate through `run_specialist`.
-   [Tune and publish an agent team](./tune-agent-team.md). Choose how a team reads data and answers, then check a draft before Publish.
-   [Analyst mode](./analyst.md). A specialist with its own database that creates tables and answers from them.
-   [Pinned queries](./pinned-queries.md). Saved, tested SQL with typed parameters on the Postgres (MCP) node.
-   [Query Lab](./query-lab.md). Opt-in Harness Studio workbench for mapping PostgreSQL, Snowflake, Salesforce, BigQuery and Databricks sources to specialists. Live BigQuery and Databricks checks are outstanding.
-   [Import and verify](./import-verify.md). Import a flow or harness file, retest its saved queries on this server, and publish only after the checks pass.
-   [Set the evidence budget](./evidence-budget.md). How much protected source detail a specialist gets for analysis, for the server or one specialist.
-   [Context and tokens](./context-and-tokens.md). How a team keeps each prompt short, and where a run shows the tokens it used.
-   [How the customer care demo works](./customer-care-demo.md). The specialists, data and rules behind the demo team.
-   [Try the demo](./try-the-demo.md). Watch a customer care team resolve a late-order complaint in about a minute.

## Build flows and pipelines

-   [Use the Grasp visual canvas](./dashflows-tutorials.md#your-first-dashboard-on-the-canvas). Ask for a dashboard, [verify renewal risk](./dashflows-tutorials.md#check-the-renewal-total) and [choose an audience](./dashflows.md#sharing-a-snapshot).
-   [Import the GRASP sales dashboard](./grasp-sales-demo.md). Load Sales overview with six SQL-backed panels and synthetic training data.

-   [Canvas cards](./canvas.md). Chatflows, agentflows and the cards on the canvas, compact or classic.
-   [Edit canvas JSON](./edit-canvas-json.md). Edit the live canvas JSON in a popup, apply it locally, then Save.
-   [ETL](./etl.md). Pipelines that load, clean, split, embed and store your data for search.
-   [Optional node packs](./node-packs.md). Load more nodes and credentials from a directory or a package.
-   [Share and embed a chat](./share-and-embed.md). A public link for a chatflow, or a chat on your website.
-   [Sort answer tables](./answer-tables.md). Sort the rows of a table in a chat answer by any column.

## Test and ship changes

-   [Version history](./versioning.md). Drafts and Publish, compare and restore versions, and move a flow from Dev to Prod.
-   [A/B test a change with Compare](./ab-testing.md). Ask the same questions of Live and your draft and see what changed.
-   [Evaluations](./evaluations.md). Datasets and checks that score answers, and a Publish that waits for them.
-   [Turn real answers into tests](./tests-from-answers.md). Make a test row from a rated answer in the message viewer.
-   [Fail a build when answers change](./ci-gate.md). Run the Publish check from CI with `cuttlely check`.
-   [Run traces](./observability.md). Optional OpenTelemetry traces for predictions, agentflow runs and harness runs.

## Install and run

-   [Self-host in one command](./self-host.md). Start the stable release, create the first account and keep data between stops.

-   [Docker](./docker.md). The install most people want: SQLite, one container.
-   [Render](./render.md). A hosted install with Postgres, from the Blueprint in the repository.
-   [Build from source and run the dev server](./from-source.md). Build Cuttlely yourself and change it with live reload.
-   [Run behind a reverse proxy](./reverse-proxy.md). Keep reused upstream connections and streaming chats reliable.
-   [Server settings](./server-settings.md). Change how the server runs from **Admin** > **Server Settings**.

## Sign in and manage people

-   [Choose the sign-in method](./auth-sso.md). Local login, generic OIDC or WorkOS, owner recovery, and SCIM provisioning.
-   [Sign in](./sign-in.md). Create the first account, sign in and invite people.
-   [Users without AuthKit](./users-without-authkit.md). Email and password accounts, with one-time invite and reset links.
-   [Roles and permissions](./roles-and-permissions.md). Teams, built-in and custom roles, and what each permission allows.
-   [Audit log](./audit-log.md). Who signed in, changed a role or a setting, and when.

## Connect other platforms

-   [Call a chatflow from Orchestrate](./orchestrate.md). Register a published chatflow as an external agent that a native agent calls.
-   [Use a chatflow as an Orchestrate toolkit](./orchestrate-mcp.md). Import a flow's MCP endpoint as a remote toolkit.
