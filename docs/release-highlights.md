# Release highlights

Find [what’s new in 2.7.3](./how-to/README.md#new-in-273) in Start here and feature guides for previous releases below. See the [changelog](../CHANGELOG.md) for the complete release notes and [Upgrading](./upgrading.md) for version-specific instructions.

## New in 2.7.2

The linked Query Lab guides use the 2.7.3 interface. In 2.7.2, use **1. Preview sync**, **2. Apply mapping changes**, then **3. Save harness** to save a scope.

-   [Connect BigQuery or Databricks](./reference/query-lab.md#connect-snowflake-salesforce-bigquery-or-databricks) in Query Lab. Live BigQuery and Databricks checks are outstanding.
-   [Find Query Lab](./how-to/query-lab.md#configuring-query-lab) from the agent team list or a new harness, with clearer mapping, scope and save guidance. Query Lab stays optional and off unless enabled.
-   [Archive, restore or permanently delete an archived dashboard](./reference/dashflows.md#archive-restore-and-permanently-delete-a-dashboard) in Studio or through the [CLI lifecycle commands](./how-to/developer-cli.md#archive-restore-and-delete-a-dashboard).
-   Open [Schedule in Settings on a saved harness canvas](./reference/harnesses.md#run-it-on-a-schedule). A draft-only harness asks you to finish and publish first.
-   Bulk [Test pinned queries](./how-to/pinned-queries.md#testing-all-pinned-queries-in-a-harness) can ask the saved Harness Prime model for missing sample dates, numbers and booleans before testing against PostgreSQL.

## New in 2.7.1

[Build from PostgreSQL](./how-to/dashflows.md#build-from-postgresql) or [check three sample orders](./how-to/dashflows-tutorials.md#check-three-orders). In Query Lab, a [workspace assistant](./how-to/server-settings.md#query-lab-assistant) is the workspace model choice in Server Settings. Specialist scopes remain the relations a specialist may read. You can also select tables without AI.

## New in 2.7.0

[Find the missing $12 in three orders](./reference/query-lab.md#test-a-revenue-total). Define revenue once, compare a saved query with an expected result and follow a dashboard total back to its source. Learn how to [connect Snowflake or Salesforce](./reference/query-lab.md#connect-snowflake-salesforce-bigquery-or-databricks) and [review a contract in Git](./how-to/developer-cli.md#review-a-query-lab-contract-in-git). The linked Query Lab steps use the 2.7.3 interface. In 2.7.2, use **1. Preview sync**, **2. Apply mapping changes**, then **3. Save harness**.

## New in 2.6.0

Opt in to [Query Lab](./how-to/query-lab.md) in Harness Studio, [test every pinned query in one run](./how-to/pinned-queries.md#testing-all-pinned-queries-in-a-harness), and use **Back to Dashflows** to return to [My dashboards](./how-to/dashflows.md).

## New in 2.5.7

Dashflows Visual Studio adds a **Saved queries** palette with scaled mini-previews, full-catalog search, a resizable Components rail, and an edit-in-place card inspector. [Start from saved queries](./reference/dashflows.md#start-from-saved-queries).

## New in 2.5.6

Add summary-to-detail card [drilldown](./reference/dashflows.md#summary-to-detail-card-drill-down) across Dashflow cards, plus the December 21 bundled model catalog refresh.

## New in 2.5.5

Published dashboards and public dashboard links open in [Reading view](./reference/dashflows.md#design-on-the-canvas), where donut legends show every slice and trendline charts are taller.

## New in 2.5.4

[Protect a public chatflow with a password](./how-to/share-and-embed.md#share-a-link), and build Dashflows with up to 72 cards across 24 pages, with search and filters across tables.

## New in 2.5.3

[Protect a public Dashflow link with a password](./reference/dashflows.md#public-dashboard-links) and page through source tables 100 rows at a time.

## New in 2.5.2

[Review missing GitHub files](./how-to/versioning.md#review-missing-github-files) and resume copying published versions.

## New in 2.5.1

[Connect a coding agent](./how-to/cli-coding-agents.md) and select eligible projects together. Review excluded projects before approval.

## New in 2.5.0

[Sign in to the CLI with Studio](./how-to/connect-cli.md). Approve specific projects in a workspace and use `cuttlely whoami` to check your selection.

## New in 2.4.0

Build a Harness, Chatflow or Dashflow from JSON with the Cuttlely CLI. The [private Agentflow preview](./how-to/developer-cli.md#verify-a-private-agentflow-separately) supports a simple static reply.

## New in 2.3.1

[Format amounts and dates](./reference/dashflows.md#format-amounts-and-dates) on a Grasp card. Open **Behind the numbers** to check the full amount and inspect the original source value.

## New in 2.3.0

[Start a sales review](./how-to/dashflows-tutorials.md#lead-a-renewal-review), inspect the evidence and [copy a meeting brief](./reference/dashflows.md#prepare-for-a-meeting). Workspace owners can [choose a Grasp AI designer](./reference/dashflows.md#choose-a-workspace-ai-designer).

## New in 2.2.1

On the [Grasp canvas](./how-to/dashflows-tutorials.md#your-first-dashboard-on-the-canvas), choose **Inspect evidence** to check the calculation and source rows. The panel now opens above the canvas in both editing and preview modes.

## New in 2.2.0

[Create a dashboard on the canvas](./how-to/dashflows-tutorials.md#your-first-dashboard-on-the-canvas). Ask for a chart or an entire briefing, review the evidence and publish a snapshot for your audience.

## New in 2.1.5

[Add a chart in your own words](./reference/dashflows.md#add-a-chart-in-your-own-words) from **Add card** or **Edit with AI**. Check the calculation and add the preview to your open dashboard.

## New in 2.1.4

Use [Grasp Dashflows](./how-to/dashflows.md) to review upcoming renewals, analyze past churn or prepare a list of next actions. Check the selected sources before saving. Harness owners can review [team SQL dataset access](./how-to/dashflows.md#reusable-sql-datasets) directly on the Postgres node.

## New in 2.1.3

[Lead a renewal review](./how-to/dashflows-tutorials.md#lead-a-renewal-review) with a Chromata team or [start with your data](./reference/dashflows.md#start-with-your-data) in a private file dashboard. Check a risk signal, inspect the records behind a total and compare regions. The file designer works without a model and offers optional prompt assistance.

## New in 2.1.2

Build a Grasp dashboard from a harness and a prompt, or drop a card on the canvas and describe what it should show. Try the [Sales overview sample](./how-to/grasp-sales-demo.md) to see how the SQL-backed dashboard works. Native servers skip the Hermes warm-up. Operators can manage the Node.js heap budget under [Server Settings → Advanced → Memory](./how-to/server-settings.md).

## New in 2.1.1

A stopped Docker container or `npx cuttlely` install starts again in place, and `hash-password > owner.hash` writes only the hash during first-owner setup. [SQWD Server Metrics](./how-to/observability.md#server-metrics-in-sqwd) and the [Box connector](./how-to/box.md) are new. [Changelog](../CHANGELOG.md).

## New in 2.1.0

Dashflows is on by default in Cuttlely 2.1. Administrators manage it under **Server Settings → Advanced**. An existing explicit off setting stays off. Build a dashboard with a visual wizard or a tested SQL dataset, edit it with AI, and publish a team snapshot. [Grasp Dashflows tutorials](./how-to/dashflows-tutorials.md) · [Dashflows guide](./how-to/dashflows.md).

## New in 2.0.4

Harness runs record success when the verified report is complete and the source lacks evidence for an optional interpretation. The run trace records the omission. This update also includes Gmail MIME encoding and dependency updates. [Changelog](../CHANGELOG.md).

## New in 2.0.3

-   Enable **New UI** from the account menu or Appearance to use Cuttlely Home and the workspace views. Existing users start in Classic.
-   [Approve eligible saved queries without samples](./how-to/import-verify.md#approve-queries-without-samples) or choose a working connection when verifying an imported draft.

## New in 2.0.2

Create PDF, PowerPoint, Word, Excel, CSV and PNG downloads with the bundled native renderers. [Permissions, deployment and limits](./reference/kraken-native-runtime.md#create-downloadable-documents-and-images). Standard deployments use [on-demand native role checks](./reference/kraken-native-runtime.md#trying-a-mixed-team-on-demand); operators can explicitly require `strict` whole-team admission.

## New in 2.0.1

Background runs retain CSV downloads generated by native numeric code. [Upgrade and retry a failed download](upgrading.md#upgrading-to-201).

## New in 2.0.0

-   [Upgrade an existing installation](upgrading.md#upgrading-to-200). Back up first, rehearse saved teams with the native runtime and verify your worker and storage configuration.
-   [Run published teams](./how-to/harness-agent-mode.md). Inspect Agent Mode and Router Mode through the API and canvas.
-   [Configure isolated code and file output](./reference/kraken-native-runtime.md#run-saved-shell-and-python-workloads-offline). Standard images include Python, Bash and the pinned file libraries. Check saved permissions, sandbox readiness and actual downloads.

## New in 1.8.0

Use **Stop all jobs** in **Server Settings → Database → Upgrade storage** to pause new work and follow the live progress of a PostgreSQL cutover. [Storage upgrade and recovery](./how-to/postgres-side-stores.md#before-the-upgrade).

## New in 1.7.17

Use **Server Settings → Database → Upgrade storage** to move supported runtime data into PostgreSQL. Replacement containers recover committed messages, settings and memory notes using the original installation key. [Migration and recovery](./how-to/postgres-side-stores.md#chat-sessions-after-disk-loss).

## New in 1.7.16

-   Refresh the PostgreSQL storage inventory to distinguish bundled runtime skills from custom files. [Review operator-supplied files](./how-to/postgres-side-stores.md#operator-supplied-files).

## New in 1.7.15

-   Install on ephemeral disks, update an existing PostgreSQL service, or migrate a SQLite installation. Compare PostgreSQL-only with an optional S3-compatible bucket. [Upgrade and rollback](./how-to/postgres-side-stores.md).

## New in 1.7.14

-   Keep operator authority and saved settings when an ephemeral container is replaced. [Operator storage](./how-to/instance-operator.md#keep-authority-and-settings-when-a-container-is-replaced).
-   Stage a replacement encryption key on an isolated restore, then verify it before reopening traffic. [Key rotation](./how-to/server-settings.md#rotate-the-installation-encryption-key).
-   Configure the SQL attempt allowance for each specialist turn. [Server settings](./how-to/server-settings.md).

## New in 1.7.13

-   Run a chief directly and inspect its specialist steps. [Agent mode](./how-to/harness-agent-mode.md).
-   Manage agent time limits and review when a saved change takes effect. [Server settings](./how-to/server-settings.md#long-running-queries-and-tasks).
-   Review the one-time Analyst password migration before upgrading. [Upgrade guide](upgrading.md#upgrading-to-1713).

## New in 1.7.12

-   **Connect roster over the runtime's stdio framing.** Roster now connects over the stdio framing the agent runtime uses; it had never connected since 1.0. Boot is about 60 seconds faster per mixed-model harness (about 2 minutes with two), and the chief's `run_specialist` tool now registers. Router traffic is unchanged. [Upgrade guide](upgrading.md#upgrading-to-1712).
-   **Keep concurrent ETL controls consistent.** Starting, resuming, pausing and cancelling ETL runs at the same moment no longer leaves a cancelled or paused run running or starts a second run for one pipeline. [ETL](./how-to/etl.md).

## New in 1.7.11

-   **Let the agent runtime finish a cold start.** The startup tool list is no longer refused while the runtime status is `restarting`, so the runtime can answer health and come up. Tool calls and chat completions are still refused until then. [Upgrade guide](upgrading.md#upgrading-to-1711).

## New in 1.7.10

-   **Point health checks at liveness.** The image, Compose and Render probe `/api/v1/ping/live`; keep strict `/api/v1/ping` for readiness. [Health checks](./how-to/reverse-proxy.md#health-checks).
-   **Recover the agent runtime in place.** Backoff, cooldown and in-place stack restart, with `503 RUNTIME_UNAVAILABLE` and `Retry-After` while it is down. [Agent runtime recovery](./how-to/server-settings.md#agent-runtime-recovery).
-   **Store Dash Flows on Postgres (preview).** Default-off `CUTTLELY_APP_DATABASE_STORES` switch. [Storage on Postgres](./reference/dashflows.md#storage-on-postgres-preview).

## New in 1.7.9

-   **Trace a single Harness node.** Use LangSmith Analytics without a Tool Agent wrapper. [LangSmith tracing](./reference/langsmith-tracing.md#harness-chatflows).
-   **Resume ETL work.** Scans yield to requests, interrupted repository files resume correctly and error-limit failures retain their first cause. [ETL](./how-to/etl.md).
-   **Create the first owner from host configuration.** Bootstrap an empty local-password installation without the setup link. Existing accounts are preserved. [Sign in](./how-to/sign-in.md#from-host-configuration).
-   **Review dropped import edges.** Missing source outputs and target inputs are reported instead of reassigned. [Bring your flows](bring-your-flows.md).
-   **Read operator request errors.** Active-code guidance and neutral limit messages appear as errors when a request is refused. [Instance operator](./how-to/instance-operator.md).

## New in 1.7.8

-   **Choose a GitHub branch for version history.** Select a repository, then a branch. Existing connections keep working, and named environment chains retain their mappings. [Version History](./how-to/versioning.md).

## New in 1.7.7

-   **Cancellation stays within one chat.** Stopping an agent-team chat leaves other chats using the same specialist running. [Harnesses](./how-to/harnesses.md).

## New in 1.7.6

-   **Import and verify with automatic inputs.** Required dates, calendar periods and numeric inputs are selected from defaults, the query and bounded samples of selected tables. Optional filters without defaults stay unset. A query that cannot be tested safely stays unverified. [Import and verify](./how-to/import-verify.md).
-   **Try an imported team before Publish.** Signed-in canvas chat can run an unpublished harness. Its draft conversation state stays separate from runnable profiles, so a preview does not block the first Publish. External runs still need a published team. [Harnesses](./how-to/harnesses.md).
-   **Reset local passwords.** Generate a one-time reset link in User Management, copy it privately, or have configured mail deliver it. The server still checks team, permission, identity-provider and owner restrictions. [Users without AuthKit](./how-to/users-without-authkit.md#reset-a-local-users-password).
-   **Manage people across teams.** View each person's teams, roles, status and last login; disable or reactivate a local account; and change or cancel a pending invitation. Role assignments are preserved, and disabled sessions, links and keys are not restored on reactivation. [Manage users and teams](./how-to/users-without-authkit.md).

## New in 1.7.5

-   Version History can connect a GitHub repository that already has files or commits. The first copy adds its versions on top of the existing history, and a GitHub change to a path this server copied stops the copy instead of overwriting it. [Version History](./how-to/versioning.md).
-   Import & verify reports skipped or untested output contracts as not tested, tests every saved query in a large flow, and checks each output contract against its own fresh result. PDF checks use the bundled agent runtime's Python libraries. A PostgreSQL card whose saved queries need a retest returns that error instead of an empty success.
-   Follow-up prompts omit blank or invalid temperature values and omit temperature for OpenAI reasoning models that do not accept one.

## New in 1.7.4

-   An analyst specialist stays ready after another specialist lists tools. Unset Analyst storage is Auto. [Analyst mode](./how-to/analyst.md).
-   Importing a harness attaches a credential that already exists here with the same name and type, including a nested credential id next to an empty credential slot. [Bring your existing flows](bring-your-flows.md).
-   **Import & verify** retests saved queries on this server before Publish. A stamp in the file is not trusted. Live stays as it is until the checks pass.
-   Try the demo on a fresh install saves the staged team. [Try the demo](./how-to/try-the-demo.md).

## New in 1.7.3

-   A request that gets no answer no longer replaces the page with **Something went wrong**. The page says the server could not be reached. Reload after a failed page load or read; for a failed save or settings update, use Save or Retry so unsaved edits are not discarded. See [What does "The server could not be reached" mean?](faq.md#what-does-the-server-could-not-be-reached-mean). Importing a chatflow keeps a connection when only the handle type name changed.
-   Brief connection drops while you edit are retried quietly for reads and option loads. A save no longer marks later edits as saved. A canvas whose draft status cannot be loaded stays closed with Retry. [Canvas cards](./how-to/canvas.md).
-   Self-hosted installs behind a reverse proxy keep idle connections open for 65 seconds by default. See the [reverse proxy guide](./how-to/reverse-proxy.md). [Install with Docker](./how-to/docker.md).
-   Draft and Live saves of an existing flow, without new file data, are kept and retried quietly when a request gets no answer. If that still fails, the canvas keeps the edits and offers Retry. A save with new file data is attempted once per Save and is not resent automatically. After an unanswered create, check your flows in another tab before trying again.
-   [Pending invitations](./how-to/users-without-authkit.md). An active owner or an Admin (`users:manage`) can cancel a pending invitation from User Management, including another pending owner invite, and revoke its links. Removing an active or disabled person from every team stays limited to an active owner.

## New in 1.7.2

-   [Choose what chat shows](./how-to/share-and-embed.md#what-the-chat-shows) with **Show tool events**. Chatflows start with it Off; Harness run cards stay visible. The shared link and website embed show answers, sources, attachments and Harness run cards, without other live tool or step status cards.
-   Access-key and Publish dialogs have clearer labels and controls. Calls between flows and agent teams keep the caller's access permissions, including calls from an external worker. [Access keys](./how-to/access-keys.md).
-   The [first-account setup steps](../README.md#your-first-10-minutes) explain that the setup code needs local sign-in already enabled at the host, and that [claiming the instance operator](./how-to/instance-operator.md) is a separate step. [Upgrade notes](upgrading.md).

## New in 1.7.1

-   [Create a working access key](./how-to/access-keys.md) with flow-first presets, automatic Harness prerequisites, a server check and copyable examples. Private copies and saved API access fail closed. [Upgrade notes](upgrading.md).

## New in 1.7.0

-   [Designate the instance operator](./how-to/instance-operator.md). Only actual host bindings grandfather; legacy installs claim in the panel with one host-log code. Routine lifecycle is in the panel; the CLI is emergency recovery. Overrides, revocation and recovery. Read the [1.7.0 upgrade warnings](upgrading.md) before deployment.

-   [Create and manage access keys](./how-to/access-keys.md). Create a scoped key, restrict callers, call a private flow, rotate and revoke it. Enforcement defaults to `off`; follow operator rollout first. [Policy and route reference](./reference/access-keys.md).
-   [Pending owner invitations](./how-to/users-without-authkit.md). An active owner can cancel another pending owner invite and revoke its links; active owners remain read-only in the Users UI.

## New in 1.6.1

-   **Dashflows in 1.6.1** was an opt-in beta with searchable account lists, executive hover summaries, a six-hour cache for pipeline date-range presets, and optional public snapshot links with account-scoped health reports. [Current Dashflows guide](./how-to/dashflows.md).

## New in 1.6.0

-   **Dashflows in 1.6.0** debuted as an opt-in beta for building dashboards from tested PostgreSQL queries, with weekly or on-demand draft refreshes. [Current Dashflows guide](./how-to/dashflows.md).
-   **Updated:** [Runtime warm-up](./reference/harnesses.md#runtime-warm-up). Choose Off, Probe periodically (the default), or Timed full warmup, then save and restart.
-   **Updated:** [Version history](./how-to/versioning.md#keep-a-copy-in-github). Connect a GitHub Enterprise host, and use **Back** from an open version without returning to it again.
-   **Updated:** [Share and embed](./how-to/share-and-embed.md). Public chat and embedded chat show the paperclip for File Upload, and public PDF downloads work in a signed-in browser session.
-   **Updated:** [Context and tokens](./how-to/context-and-tokens.md). File-capable specialists receive complete recent answers within the documented limit for follow-up report exports.

## New in 1.5.2

-   **New:** [Sort answer tables](./how-to/answer-tables.md). Click a column header in a chat answer's table to sort it, in the app chat and the embedded widget.
-   **Updated:** [While a run works](./reference/harnesses.md#while-a-run-works). A running harness card shows a live status line, a status per specialist and a timer, with optional playful lines you can turn off per chatflow.
-   **Updated:** [Template variables insert values exactly](./how-to/canvas.md#template-variables-insert-values-exactly). Agentflow variables keep `$` characters as written.

## New in 1.5.1

-   **New:** [Set the evidence budget](./how-to/evidence-budget.md). **Evidence budget (bytes)** in **Admin** sets how much protected source detail specialists get for analysis, with an optional value per specialist.

## New in 1.5.0

-   **New:** [SCIM provisioning](./how-to/auth-sso.md#scim-provisioning). Okta or Entra ID creates, updates and deactivates Cuttlely users, and group mappings give them a team and a role, with a preview first.
-   **New:** [Tidy the layout](./reference/harnesses.md#tidy-the-layout). **Tidy layout** on the harness canvas puts Harness Prime first and one row per specialist; **Undo** puts the cards back.
-   **New:** [Read web pages as source text](./reference/harnesses.md#read-web-pages-as-source-text). The Web Browser card can return bounded excerpts of the real page and record the exact address it read.
-   **New:** [Trusted outputs](./reference/trusted-outputs.md). The CSV contract's opt-in `escapeFormulas` setting, and `renderWhen` with `otherwisePath` for lookups that end unresolved.
-   **Updated:** [Set up generic OIDC](./how-to/auth-sso.md#set-up-generic-oidc) and [Set up local login](./how-to/auth-sso.md#set-up-local-login). The sign-in methods added in 1.4.9, now on one page with SCIM and [WorkOS](./how-to/auth-sso.md#set-up-workos).
-   **Updated:** [Analyst nodes](./reference/analyst.md#recent-changes). The regrouped Postgres (MCP) panel, and the **Not connected.** note a harness shows when this server has no database for its analyst.
