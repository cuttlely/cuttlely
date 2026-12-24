# Cuttlely FAQ (2.7.2)

**CUTTLELY — Native Agentic Application Platform.** The Anatomy of Intelligence. Cuttlely is open source under Apache-2.0.

Try it in a few minutes:

```
git clone https://github.com/cuttlely/cuttlely && cd cuttlely && docker compose up -d
```

Or, with Node 20+ and Docker: `npx cuttlely start`. Open http://localhost:43117 and add one model key. Follow the [Grasp Dashflows tutorials](./docs/how-to/dashflows-tutorials.md) to build the regional sales dashboard from the homepage. That exercise needs a read-only PostgreSQL connection. With only a model key, pick **Try the demo** (all the data is made up). If it's useful, a star on [GitHub](https://github.com/cuttlely/cuttlely) helps other builders find it.

## Where can I check service health in the New UI?

Open **SQWD** and select **Check again**. The status cards show service readiness, the runtime, the application database and the analyst service. An unknown status means the check did not report a value. The tools you see depend on your role.

## What can I build with Grasp Dashflows?

Dashflows is on by default in Cuttlely 2.1. Administrators manage it under **Server Settings → Advanced**. An existing explicit off setting stays off. [Dashflows settings](./docs/how-to/dashflows.md#getting-started).

On a harness dashboard, choose **Add card** or **Edit with AI** and describe the chart. For example, ask for a donut chart of revenue at risk by region. Check the preview, then choose **Add to dashboard**. [How the preview works](./docs/how-to/dashflows.md#add-a-chart-in-your-own-words).

Use tested sources for charts, tables and key metrics. Create a dashboard with a visual wizard or ask the AI designer for a draft and review its changes. Publish a snapshot for the team and let readers inspect the records behind each figure. [Dashflows tutorials](./docs/how-to/dashflows-tutorials.md).

## What is Query Lab?

Query Lab is an opt-in Harness Studio mode, off by default. Turn on **Enable Query Lab** under **Harness Configuration → Advanced → Query Lab**, choose **Enable without AI** or **Use workspace assistant**, then open **Query Lab** beside **Canvas**. The workspace assistant option appears after the owner sets the default in Server Settings. You can browse table metadata without a model, map relations to each specialist, and request bounded model suggestions when an assistant is configured. PostgreSQL, Snowflake and Salesforce are supported sources; 2.7.2 adds BigQuery and Databricks catalog discovery and bounded reads, with live checks for both outstanding. Suggestions stage locally; **Preview sync**, **Apply mapping changes** and **Save harness** persist them. Existing harnesses keep their current table scopes until you enable Query Lab. [Query Lab](./docs/how-to/query-lab.md).

## Can I make a dashboard without writing SQL or choosing an AI model?

Yes. In Dashflows, choose [Build from PostgreSQL](./docs/how-to/dashflows.md#build-from-postgresql) and pick a table, measure and breakdown. The organization owner can import a private summary. For refreshable data use a published team connection with SQL author access. Query Lab can also browse table metadata without a model.

## How do I know the query counted the right orders?

A successful test proves a saved statement ran. Query Lab 2.7 lets a reviewer define what counts, assign an owner and compare results with an approved example. Two different orders worth $12 each should contribute $24. Summing distinct amounts counts only $12. [Reproduce the difference](./docs/how-to/query-lab.md#test-a-revenue-total), then inspect the metric revision and available sources on a private Dashflow.

## Does every connector support result checks?

PostgreSQL supports saved-query comparisons and execution evidence. Snowflake and Salesforce offer catalog discovery and bounded reads of selected fields. 2.7.2 adds BigQuery and Databricks catalog discovery and bounded reads; live BigQuery and Databricks checks are outstanding. Advisory checks and expected-result evaluation remain PostgreSQL-only. [Review the connection requirements](./docs/how-to/query-lab.md#connect-snowflake-salesforce-bigquery-or-databricks).

## Can Cuttlely survive losing its application disk?

If bundled skills block the PostgreSQL storage upgrade in 1.7.15, keep the original disk and refresh the inventory after installing 1.7.16. The updated inventory identifies unchanged bundled files. [Storage upgrade steps](./docs/upgrading.md#upgrading-to-1716).

In 1.7.15, a new PostgreSQL install with application database storage enabled, or an existing install that has completed the verified migration, can recover on empty web and worker disks. Supply its durable database, original installation key and host settings. A private S3-compatible bucket is optional for application uploads. SQLite installations need a persistent volume or a complete off-host backup. Runtime-only conversations can start again at the same endpoint. [Choose your storage mode and verify recovery](./docs/how-to/postgres-side-stores.md).

## The basics

### How do you say Cuttlely?

Like "cuddly".

### What is Cuttlely?

Cuttlely 2.6.0 is the current release of the Native Agentic Application Platform. It unites STUDIO — Design, CHROMATA — Execute, ANCHOR — Verify, GRASP — Understand and SQWD — Scale. Cuttlely 2.0.0 introduced this native platform, and CHROMATA has been the execution runtime since then. Cuttlely 1.8.0 and earlier use the Hermes Agent Runtime in the [cuttlely-hermes](https://github.com/cuttlely/cuttlely-hermes) repository. Choose the capabilities your application needs. [Explore the platform](./docs/reference/brand-architecture.md).

Cuttlely 2.1 brings application design, agent execution, trusted intelligence, business insight and infrastructure together. Dashflows, in Grasp, is on by default. Administrators manage it under **Server Settings → Advanced**. An existing explicit off setting stays off. Its capabilities include:

-   **Governance.** Every edit waits in a draft while Live keeps serving. Before you publish, replay recent real questions on Live and the draft, side by side. Gate Publish on a test set and roll Live back in one step. Roles, an audit log, and access keys with explicit resource grants when [enforcement is enabled](docs/reference/access-keys.md).
-   **Lean context.** Each specialist gets a self-contained task, not the whole chat, and the analyst sees only the tables you tick. Fewer tokens in our internal benchmarks, and every run shows what it used.
-   **Build agent teams.** Describe a team and Build with AI puts a first version on the canvas, with every part and connection checked. Call it from your app with a scoped API key, or put it on a schedule.

Try it: `git clone https://github.com/cuttlely/cuttlely && cd cuttlely && docker compose up -d`, then open http://localhost:43117. Build the [regional sales dashboard](./docs/how-to/dashflows-tutorials.md) when you have a read-only PostgreSQL connection, or select **Try the demo** with only a model key.

### How do I install it?

`git clone https://github.com/cuttlely/cuttlely && cd cuttlely && docker compose up -d` runs one container on SQLite. `npx cuttlely start` (Node 20+ and Docker) pulls the same image. There's also a Render Blueprint. Then open http://localhost:43117.

### Is it really open source?

Cuttlely is open source under Apache-2.0. Cuttlely maintains the native execution runtime. Other packages keep their own licenses. See [CREDITS.md](CREDITS.md).

### Does it send telemetry?

Nothing by default, and no key ships in the repo. If you set your own `POSTHOG_PUBLIC_API_KEY`, usage events go to your PostHog project, and `DISABLE_CUTTLELY_TELEMETRY=true` turns that off.

### What's new in 2.6.0?

Query Lab is an opt-in Harness Studio mode for mapping PostgreSQL tables, views and materialized views to specialists, with bounded model suggestions. Harnesses can test every pinned query in one run. Dashflow **Back to Dashflows** opens **My dashboards**. [Query Lab](./docs/how-to/query-lab.md) · [Changelog](./CHANGELOG.md#260---2026-12-22).

### What's new in 2.1.2?

Describe a dashboard or an individual card in Grasp and preview the results from a harness. Native servers skip the legacy Hermes warm-up. Operators can set a heap target under **Server Settings → Advanced → Memory**. [Release notes](https://github.com/cuttlely/cuttlely/releases/tag/v2.1.2) · [Dashflows tutorials](./docs/how-to/dashflows-tutorials.md).

### What's new in 2.1.1?

A stopped Docker container or `npx cuttlely` install starts again in place, and `hash-password > owner.hash` writes only the hash. It adds SQWD Server Metrics and a Box connector. Dashflows stays on by default. Administrators manage it under **Server Settings → Advanced**, and an existing explicit off setting stays off. [Changelog](./CHANGELOG.md#211---2026-12-13).

### What's new in 2.1.0?

Cuttlely 2.1.0 made Dashflows on by default in Grasp. Administrators manage it under **Server Settings → Advanced**. An existing explicit off setting stays off. The release adds the visual dashboard wizard, versioned read-only PostgreSQL datasets, and AI-assisted design. [Changelog](./CHANGELOG.md#210---2026-12-11) · [Dashflows tutorials](./docs/how-to/dashflows-tutorials.md).

### What changed in 2.0.0?

Cuttlely 2.0.0 introduced the native platform. CHROMATA runs agent teams from that release on. Cuttlely 1.8.0 and earlier use the Hermes Agent Runtime, maintained in the [cuttlely-hermes](https://github.com/cuttlely/cuttlely-hermes) repository. Later 2.0 patches are in the changelog. [2.0.0 changelog](./CHANGELOG.md#200---2026-11-29) · [Upgrade to 2.0.0](./docs/upgrading.md#upgrading-to-200).

### What's new in 1.7.13?

The chief can delegate to specialists in agent mode. Try chats reuse an isolated profile, and long-running replies keep their chat lock. Operators can set runtime limits in Server settings. See [agent mode](./docs/how-to/harness-agent-mode.md) and the [upgrade guide](./docs/upgrading.md#upgrading-to-1713).

### What changed in 1.7.12?

Roster now connects over the stdio framing the agent runtime uses; it had never connected since 1.0. Boot is about 60 seconds faster per mixed-model harness (about 2 minutes with two), and the chief's `run_specialist` tool now registers. Router traffic is unchanged. Starting, resuming, pausing and cancelling ETL runs at the same moment no longer leaves a cancelled or paused run running or starts a second run for one pipeline. Use matching 1.7.12 server and widget packages. No schema migration is added. [ETL](./docs/how-to/etl.md) · [Upgrade guide](./docs/upgrading.md#upgrading-to-1712).

### What changed in 1.7.11?

The agent runtime no longer deadlocks on a cold start: its startup tool list is no longer refused while the runtime status is `restarting`, so it can answer health and come up. Tool calls and chat completions are still refused until then. Use matching 1.7.11 server and widget packages. No schema migration is added. [#542](https://github.com/cuttlely/cuttlely/issues/542) · [Upgrade guide](./docs/upgrading.md#upgrading-to-1711).

### What changed in 1.7.10?

The Docker image, Compose files and Render Blueprint health checks now probe `/api/v1/ping/live`, so the UI and operator recovery stay reachable while the agent runtime recovers; strict readiness stays at `/api/v1/ping`. The runtime supervisor backs off, cools down and restarts the stack in place, agent calls answer `503 RUNTIME_UNAVAILABLE` with `Retry-After` while it is down, and a descriptor leak in repeated agent-team runs is fixed. In 1.7.10, Dash Flows could keep its data in the application Postgres database behind a default-off switch. That switch is historical. In Cuttlely 2.1, Dashflows is on by default, administrators manage it under **Server Settings → Advanced**, and an existing explicit off setting stays off. The runtime cold-start deadlock is fixed in 1.7.11 ([#542](https://github.com/cuttlely/cuttlely/issues/542)). No schema migration is added. [Health checks](./docs/how-to/reverse-proxy.md#health-checks) · [Upgrade guide](./docs/upgrading.md#upgrading-to-1710).

### What changed in 1.7.9?

A standalone Harness chatflow now uses its LangSmith Analytics settings without a Tool Agent wrapper. Imports drop edges whose inputs or outputs are gone, operator request failures show clear error messages, and the XML parser dependency includes a security fix. ETL scans yield to requests and interrupted repository files resume correctly. Empty local-password installations can create their first owner from host configuration; existing accounts remain unchanged. [ETL](./docs/how-to/etl.md) · [First owner](./docs/how-to/sign-in.md#from-host-configuration). Use matching 1.7.9 server and widget packages. No schema migration is added. [LangSmith tracing](./docs/reference/langsmith-tracing.md) · [Upgrade guide](./docs/upgrading.md).

### What changed in 1.7.8?

Version History lets you select the GitHub branch for copies and reads, including branch names with slashes. Existing connections keep working, and repository protection still applies. The homepage release notice is shorter. Use matching 1.7.8 server and widget packages. No schema migration is added. [Version History](./docs/how-to/versioning.md) · [Upgrade guide](./docs/upgrading.md).

### What changed in 1.7.7?

Stopping an agent-team chat cancels only that chat. Other chats using the same specialist keep running. Use matching 1.7.7 server and widget packages. This patch adds no schema migration or configuration change. [Harnesses](./docs/how-to/harnesses.md) · [Upgrade guide](./docs/upgrading.md).

### What changed in 1.7.6?

-   **Import and verify with automatic inputs.** Required dates, calendar periods and numeric inputs are selected from defaults, the query and bounded samples of selected tables. Optional filters without defaults stay unset. A query that cannot be tested safely stays unverified. [Import and verify](./docs/how-to/import-verify.md).
-   **Try an imported team before Publish.** Signed-in canvas chat can run an unpublished harness. Its draft conversation state stays separate from runnable profiles, so a preview does not block the first Publish. External runs still need a published team. [Harnesses](./docs/how-to/harnesses.md).
-   **Reset local passwords.** Generate a one-time reset link in User Management, copy it privately, or have configured mail deliver it. The server still checks team, permission, identity-provider and owner restrictions. [Users without AuthKit](./docs/how-to/users-without-authkit.md#reset-a-local-users-password).
-   **Manage people across teams.** View each person's teams, roles, status and last login; disable or reactivate a local account; and change or cancel a pending invitation. Role assignments are preserved, and disabled sessions, links and keys are not restored on reactivation. [Manage users and teams](./docs/how-to/users-without-authkit.md).

Use matching 1.7.6 server and widget packages. This patch adds no schema migration and does not change sign-in configuration or the enforcement mode. The [upgrade guide](./docs/upgrading.md) covers earlier preview leftovers and the existing operator requirements.

### What changed in 1.7.5?

-   Version History can connect a GitHub repository that already has files or commits. The first copy adds its versions on top of the existing history, and a GitHub change to a path this server copied stops the copy instead of overwriting it.
-   Import & verify now reports output contracts for skipped saved queries as not tested, and PDF checks use the bundled agent runtime's Python libraries. A PostgreSQL card whose saved queries need a retest now returns that error instead of an empty success. Cards with no available actions or saved queries report that configuration instead.
-   Import & verify now tests every saved query in a large flow and checks each output contract against its own fresh result.
-   Follow-up prompts no longer send blank or invalid temperature values, or a temperature for OpenAI reasoning models that do not accept one.

Use matching 1.7.5 server and widget packages. The [changelog](./CHANGELOG.md) lists the patch fixes; the [1.7.0 upgrade requirements](./docs/upgrading.md#170-security-exception-upgrade) still apply.

### What changed in 1.7.4?

-   An analyst specialist stays ready after another specialist lists tools. A later empty or failed list does not clear a recorded query or pinned query.
-   Unset Analyst storage is Auto on a fresh start and on an upgrade that never set it. An explicit Off stays off.
-   Importing a harness attaches a credential that already exists on this server with the same name and type, including a nested credential id next to an empty credential slot. If none matches, or more than one matches, the import stops and does not create or choose a credential.
-   **Import & verify** retests every saved query on this server before Publish. A test stamp in the file is not trusted. The result is **Ready to publish**, **Needs attention**, or **Could not fully verify**. Live stays as it is.
-   Try the demo on a fresh install saves the staged team. The specialist folders prepared for that demo are part of the demo, not leftovers.

Use matching 1.7.4 server and widget packages. The [changelog](./CHANGELOG.md) lists the patch fixes; the [1.7.0 upgrade requirements](./docs/upgrading.md#170-security-exception-upgrade) still apply.

### What changed in 1.7.3?

-   A request that gets no answer no longer replaces the page with **Something went wrong**. The page stays put and says the server could not be reached. After quiet retries for a read or a failed page load, check your connection and reload. If a save or settings update was unanswered, keep the edits on the canvas and use Save or Retry when the connection is back; don't reload, or you may lose unsaved work. See [What does "The server could not be reached" mean?](./docs/faq.md#what-does-the-server-could-not-be-reached-mean).
-   Importing a chatflow keeps a connection that still points at the same input when only the handle type name changed. A connection is still dropped when either end is gone.
-   Brief connection drops while you edit are retried quietly for reads and option loads. A **Reconnecting…** chip can appear while Cuttlely tries again. A save that finished while you kept editing no longer marks the later edits as saved. Opening a saved flow stays closed with Retry until its draft status is known, instead of showing Live.
-   Self-hosted installs behind a reverse proxy keep idle server connections open for 65 seconds by default, so the proxy does not reuse a connection the server already closed. Tune this with `HTTP_KEEP_ALIVE_TIMEOUT_MS` and `HTTP_HEADERS_TIMEOUT_MS`. See the [reverse proxy guide](./docs/how-to/reverse-proxy.md).
-   Draft and Live saves of an existing flow, without new file data, are kept and retried quietly when a request gets no answer. If the connection stays down, the canvas keeps the edits and offers Retry. A save with new file data is attempted once per Save and is not resent automatically. After an unanswered create, check your flows in another tab before trying again. An unanswered name or starter-question update stays unsaved and needs another Save.

Use matching 1.7.3 server and widget packages. The [changelog](./CHANGELOG.md) lists the patch fixes; the [1.7.0 upgrade requirements](./docs/upgrading.md#170-security-exception-upgrade) still apply.

### What changed in 1.7.2?

-   **Show tool events** lets you choose live tool and step status in the app chat. Chatflows start Off; agentflows, multiagent flows and Harness canvases start On. Answers, sources, attachments and Harness run cards stay visible. Shared links and website embeds keep those results and Harness run cards, without live tool or step status cards. See [Share and embed a chat](./docs/how-to/share-and-embed.md#what-the-chat-shows).
-   Publish and access-key dialogs have clearer labels, duration controls and Advanced settings.
-   Calls between flows and agent teams on the same server keep the caller's permissions, including concurrent chats and calls from an external worker. Access keys need permission for each target. See [Access keys](./docs/how-to/access-keys.md).
-   The README explains that a setup code creates only the first account, with local sign-in already enabled at the host. Claiming the instance operator is a separate step. See [Sign in](./docs/how-to/sign-in.md) and [Designate the instance operator](./docs/how-to/instance-operator.md).

Use matching 1.7.2 server and widget packages. The [changelog](./CHANGELOG.md) lists the patch fixes; the [1.7.0 upgrade requirements](./docs/upgrading.md#170-security-exception-upgrade) still apply.

### What changed in 1.7.1?

Flow-first access-key presets, automatic prediction prerequisites, a server check with one-click fixes, copyable examples, correct saved Private access and private copies. PostgreSQL flow deletion removes grants and private bindings atomically. See [Access keys](./docs/how-to/access-keys.md). Use matching 1.7.1 server and widget packages.

### What changed in 1.7.0?

Scoped access keys and host-backed service administration. This security-exception release requires upgrade action: back up the database, encryption key and settings, then arrange [operator onboarding and recovery](./docs/how-to/instance-operator.md) before deployment. Only verified host CLI bindings grandfather; legacy installs without one claim in Server settings with a code from the hosting dashboard or Docker/Compose logs. Only the designated operator can change service-wide settings. Routine lifecycle is in the panel; the CLI is emergency recovery. Enforcement stays Off by default. Read the [upgrade warnings](./docs/upgrading.md) and [changelog](./CHANGELOG.md). To select 1.7.0, pin image `ghcr.io/cuttlely/cuttlely:1.7.0` or install `cuttlely@1.7.0`.

### What changed in 1.6.1?

-   **Dashflows in 1.6.1** was an opt-in beta. That beta is historical. In Cuttlely 2.1, Dashflows is on by default. Evidence inspection in 1.6.1 added account names, executive hover summaries, and searchable risk-filtered source lists (up to 100 records). Pipeline period and region changes automatically saved and refreshed, with a six-hour workspace-scoped durable cache for date-range presets. Optional public snapshot links exposed frozen published data and account-scoped health reports. Team-only sharing was the default. [Current Dashflows guide](./docs/how-to/dashflows.md).
-   No breaking changes; read the [1.6.1 changelog](./CHANGELOG.md#161---2026-11-06). That release used image `ghcr.io/cuttlely/cuttlely:1.6.1` and package `cuttlely@1.6.1`.

Full notes: [v1.6.1 release](https://github.com/cuttlely/cuttlely/releases/tag/v1.6.1).

### What's new in 1.6.0?

-   **Dashflows in 1.6.0** debuted as an opt-in dashboard beta backed by tested PostgreSQL queries and saved typed snapshots. Drafts refreshed weekly or on demand. That beta is historical. In Cuttlely 2.1, Dashflows is on by default. [Current Dashflows guide](./docs/how-to/dashflows.md).
-   **Experimental restart** confirms and applies startup-setting changes through the existing in-place restart or manual steps path. Agent runtime warm-up now offers Off, Probe periodically (the default), and Timed full warmup. See [Runtime warm-up](./docs/how-to/harnesses.md#runtime-warm-up).
-   **Version History** connects to a GitHub Enterprise host. **Back** from an open version returns to history or the page that opened it. See [Keep a copy in GitHub](./docs/how-to/versioning.md#keep-a-copy-in-github).
-   Shared and embedded chats show the paperclip when File Upload is on. Public PDF downloads work in a signed-in browser session that also holds the public chat token. See [Share and embed](./docs/how-to/share-and-embed.md).
-   File-capable specialists receive complete recent answers within the documented limit for follow-up report exports, including long tables and final sections.
-   No breaking changes; read the [1.6.0 changelog](./CHANGELOG.md#160---2026-11-06). To upgrade, pull image `ghcr.io/cuttlely/cuttlely:1.6.0`, or run `npm i cuttlely@1.6.0`.

Full notes: [v1.6.0 release](https://github.com/cuttlely/cuttlely/releases/tag/v1.6.0).

### What's new in 1.5.2?

-   While a harness run works, the run card in the app chat and the embedded widget shows what it is doing right now, a status on each running specialist and a ticking timer. Optional playful lines fill long steps; turn them off per chatflow under **Configuration** > **Chat** > **Enhanced Status Messages**. See [Read the run card](./docs/how-to/harnesses.md#read-the-run-card).
-   Tables in chat answers sort by column: click a header to sort ascending, then descending. See [Sort answer tables](./docs/how-to/answer-tables.md).
-   Agentflow template variables insert values exactly, including text with `$` characters.
-   No breaking changes; read the [1.5.2 changelog](./CHANGELOG.md#152---2026-11-03). To upgrade, pull image `ghcr.io/cuttlely/cuttlely:1.5.2`, or run `npm i cuttlely@1.5.2`.

Full notes: [v1.5.2 release](https://github.com/cuttlely/cuttlely/releases/tag/v1.5.2).

### What's new in 1.5.0?

-   **SCIM v2 provisioning.** Identity providers such as Okta and Entra ID can create, update and deactivate Cuttlely users and push groups. On **Admin** > **Auth / SSO**, create the SCIM credential, map a provider group to a Cuttlely team, optionally with a role, after previewing exactly what will change, and watch request counts and recent errors in Operations. Deactivating a SCIM-provisioned person in the identity provider ends their Cuttlely sessions and disables the API credentials and personal tokens they own; API credentials created before 1.4.9 have no recorded owner and stay usable. See [Choose the sign-in method](./docs/how-to/auth-sso.md#scim-provisioning) and the [SCIM API](./docs/reference/scim-api.md).
-   **Tidy layout** on the harness canvas lines the cards up: Harness Prime and its chat model first, then one row per Harness Specialist. Save to keep the new layout, or **Undo** to put the cards back. See [Tidy the layout](./docs/how-to/harnesses.md#tidy-the-layout).
-   Trusted-output CSV reports have an opt-in `escapeFormulas` setting that keeps spreadsheet apps from treating a cell as a formula. It is off by default, so files are unchanged until you turn it on. See [Trusted outputs](./docs/reference/trusted-outputs.md).
-   Agent teams keep more source-backed evidence across follow-ups and repairs, keep citation links intact, and no longer drop a completed report after a refused retry. When Harness Prime routes a turn, it can ask a specialist that interprets protected evidence for a short self-contained summary. The [changelog](./CHANGELOG.md#150---2026-11-01) lists every fix.
-   Read the upgrade notes in the [1.5.0 changelog](./CHANGELOG.md#150---2026-11-01) before you upgrade. Back up first. For SCIM-provisioned users, the identity provider decides who is active; other accounts stay managed in Cuttlely. Coming from 1.4.8, also read the [1.4.9 upgrade notes](./CHANGELOG.md#149---2026-10-31).
-   To upgrade, pull image `ghcr.io/cuttlely/cuttlely:1.5.0`, or run `npm i cuttlely@1.5.0`.

Full notes: [v1.5.0 release](https://github.com/cuttlely/cuttlely/releases/tag/v1.5.0).

### What's new in 1.4.10?

-   If you're on 1.4.9, upgrade. A JSON setting on a node, credential or document store whose saved value is blank or cut off partway no longer crashes the page. The JSON editor opens it as `{}` and writes nothing back until you edit it; valid values open as before.
-   If a page still fails to load or render, Cuttlely shows a short error page with **Reload**, **Go home** and collapsible error details instead of the default router error screen.
-   Trusted-output CSV reports are delivered with their source tables: complete rows, up to the contract limit.
-   The **Postgres (MCP)** node's settings panel is redesigned, with clearer labels and a panel you can resize or expand. When the server's analyst settings turn it on (off by default), its pinned query list can be searched.
-   This release has no upgrade notes of its own. Coming from 1.4.8, read the [1.4.9 upgrade notes](./CHANGELOG.md#149---2026-10-31) first.
-   The [changelog](./CHANGELOG.md#1410---2026-11-01) lists every change.
-   To upgrade, pull image `ghcr.io/cuttlely/cuttlely:1.4.10`, or run `npm i cuttlely@1.4.10`.

Full notes: [v1.4.10 release](https://github.com/cuttlely/cuttlely/releases/tag/v1.4.10).

### What's new in 1.4.9?

-   If you're on 1.4.8, upgrade. **Admin** > **Auth / SSO** shows the sign-in method and adds **Generic OIDC** sign-in, which you configure, test and activate there. **Owner recovery** on the sign-in page lets an active owner with a local password sign in whatever method is selected. All sign-in methods share one Cuttlely session, and disabling a user refuses their next request.
-   Chatflow import, including the migration wizard, keeps edge references in node inputs, fills missing defaults and refreshes older nodes. If you imported flows with the migration wizard in 1.4.8, open each one. If **Sync Nodes** is shown, click it. If it is not, select **Export Chatflow** in the canvas settings menu, then choose the import item in the same menu and select the exported file, or the original file you imported in 1.4.8; the migration wizard rebuilds each connection's reference from its edge on the same canvas, and you select credentials and fill password, file and folder fields again. Then select **Save** and **Publish**. See the [1.4.9 upgrade notes](./CHANGELOG.md#149---2026-10-31).
-   On a WorkOS install, give the earliest active owner a local password: from source, run `pnpm user --email <owner email>` in the repository root; with Docker Compose, run `docker compose exec -u node -it cuttlely pnpm user --email <owner email>`. For another existing owner, add `CUTTLELY_LOCAL_ADMIN=true` (with Docker Compose, `-e CUTTLELY_LOCAL_ADMIN=true` after `exec`). See [In a terminal](./docs/how-to/sign-in.md#in-a-terminal). Until then, administrators see a banner that owner recovery is not ready. WorkOS users sign in again once after the upgrade.
-   Chat model nodes no longer pass `NaN` as the temperature when the field is empty; the model library's default applies.
-   The [changelog](./CHANGELOG.md#149---2026-10-31) lists every change and the upgrade notes.
-   To upgrade, pull image `ghcr.io/cuttlely/cuttlely:1.4.9`, or run `npm i cuttlely@1.4.9`.

Full notes: [v1.4.9 release](https://github.com/cuttlely/cuttlely/releases/tag/v1.4.9).

### What's new in 1.4.8?

-   If you're on 1.4.7, upgrade: **Admin** > **Server Settings** has two new owner settings. **Allow HTTP building blocks to call localhost** is off by default and marked high risk; when it is on, any flow author can reach any service on the server's own localhost, and entries in `HTTP_DENY_LIST` stay blocked. **Maximum concurrent agent runs** defaults to 10, accepts 1 to 50 or 0 for unlimited, and applies after a restart.
-   Pinned and SQL fast-path answers no longer fall back to the slower handoff on long results that contain URLs or ellipses.
-   HTTP building blocks that call a host name, such as **HTTP** and **Execute Flow**, connect again on Node 20 and later; before, they failed with `Invalid IP address: undefined`.
-   Publishing a specialist again with changed pinned-query parameters gives the agent the new tool schema on its next start.
-   The UI HTML sanitizer uses dompurify 3.4.17.
-   1.4.8 also adds Harness Specialist **Trusted outputs**, **Pin first** and **Answer direct**, and an **Agent run time** setting in Admin. The [changelog](./CHANGELOG.md#148---2026-10-30) lists every change.
-   To upgrade, pull image `ghcr.io/cuttlely/cuttlely:1.4.8`, or run `npm i cuttlely@1.4.8`.

Full notes: [v1.4.8 release](https://github.com/cuttlely/cuttlely/releases/tag/v1.4.8).

### What's new in 1.4.7?

-   If you're on 1.4.6, upgrade: Add User now lets you pick an existing user, or enter their email, and adds that account to the team with the chosen role instead of failing with "A user with this email already exists". Their other teams are kept and no second account is created. Adding someone who is already on the team says so, and new users are still created as before.
-   The Harness Specialist **Handoff limit** accepts `-1` for no limit: Harness Prime reads the specialist's whole answer, and a full context still shortens it.
-   To upgrade, pull image `ghcr.io/cuttlely/cuttlely:1.4.7`, or run `npm i cuttlely@1.4.7`.

Full notes: [v1.4.7 release](https://github.com/cuttlely/cuttlely/releases/tag/v1.4.7).

### What's new in 1.4.6?

-   If you're on 1.4.5, upgrade: with **Return Source Documents** on, the Retriever Tool now puts a numbered `[n]` line before each chunk it shows the model, with the chunk's title and its http(s) URL when the metadata has them (`[n] title - url`), so a harness specialist can cite the page it read. An absolute file path in the metadata shows as the file name only. Harness Prime's `Sources:` list also adds a source's http(s) URL next to its name when the name is not already that URL. With the option off, the tool's output is unchanged.
-   **Start a new session** (formerly Clear chat history) now clears the chat on screen and starts a new session; past messages are kept.
-   To upgrade, pull image `ghcr.io/cuttlely/cuttlely:1.4.6`, or run `npm i cuttlely@1.4.6`.

Full notes: [v1.4.6 release](https://github.com/cuttlely/cuttlely/releases/tag/v1.4.6).

### What's new in 1.4.5?

-   If you're on 1.4.4, upgrade: the PostgreSQL MCP node's read-only check now accepts read-only helper functions written as string-body SQL or PL/pgSQL (for example date, number and timestamp parsing helpers used in views) without adding them to **Allowed functions**; functions that write are still refused. Only helpers that pass every condition of the [user function rule](./docs/how-to/analyst.md#user-functions) qualify; for example a `VOLATILE` helper, or one that reads a table or view, still needs an entry, and a function you add to Allowed functions runs without this check, as before.
-   To upgrade, pull image `ghcr.io/cuttlely/cuttlely:1.4.5`, or run `npm i cuttlely@1.4.5`.

Full notes: [v1.4.5 release](https://github.com/cuttlely/cuttlely/releases/tag/v1.4.5).

### What's new in 1.4.4?

-   If you're on 1.4.3, upgrade: changing a model could make MCP calls fail with Unauthorized until a restart. Harness tool calls now pick up the refreshed gateway token after a profile recompile.

Full notes: [v1.4.4 release](https://github.com/cuttlely/cuttlely/releases/tag/v1.4.4).

### What's new in 1.4.3?

-   **Allowed functions** on the PostgreSQL MCP node lists your own SQL helpers, one `schema.fn(argtypes)` or `schema.fn(*)` per line. Since 1.4.5, string-body SQL and PL/pgSQL helpers that pass the [user function rule](./docs/how-to/analyst.md#user-functions) run without an entry. While a table selection is set, text search types `regconfig` and `regdictionary` are refused unless they are passed directly as constants to the built-in text-search functions, such as `to_tsvector`. Other object-identifier types, such as `regclass`, are refused only while a table selection is set.
-   At startup, harness profiles compiled by an older version are compiled again. The harness gateway health check and `GET /api/v1/ping` return 503 during that wait. Once the wait cap passes, ping can return 200 while the compile is still running; chat and prediction stay at 503 until it finishes. `CUTTLELY_GATEWAY_STARTING_WAIT_SECONDS` defaults to 180 seconds and is capped at 300.
-   Chat answers keep a slash between words, including a fraction or a date, and still hide server paths, except in a short JSON answer, which is returned unchanged.
-   A lone Harness card on an agent keeps `harness`, so existing flows that call `tool:harness` still run. When two or more Harness cards are on one agent, each gets its own tool name with a unique suffix.
-   The Current Date Time tool formats the local date and time in an IANA timezone. Set **Timezone** on the node, or `CUTTLELY_DEFAULT_TIMEZONE` when that field is empty; a call can pass `timezone`, which wins.
-   A LangSmith credential with no key does not use the server's key. Tracing for that flow stays off. A failed upload log records the credential id and the key length.
-   Deleting a harness removes its agent runtime profile and its specialists' profiles after their gateway tokens are revoked.
-   The assets preset downloads a file only from public addresses, with a browser-like user agent, and a failed tool call shows as failed.

Full notes: [v1.4.3 release](https://github.com/cuttlely/cuttlely/releases/tag/v1.4.3).

### What's new in 1.4.2?

-   LangSmith traces from flow runs upload with the LangSmith credential and project set in the flow's Analytics settings, instead of no credential and the `default` project.
-   Model calls a harness makes in process during a harness tool run show as child runs of that tool run in LangSmith. Agent-loop specialist calls through the harness gateway and jobs run by another worker are not attached.
-   A failed LangSmith upload is logged with its status, path and flow id.
-   Editing a credential keeps its saved values instead of replacing them with the placeholders the dialog shows.

Full notes: [v1.4.2 release](https://github.com/cuttlely/cuttlely/releases/tag/v1.4.2).

### What's new in 1.4.1?

-   A harness called as an agent tool runs one default specialist when Harness Prime's routing reply cannot be read, instead of the whole roster. Set it in **Default Specialist** on Harness Prime.
-   The Harness node's **Tool Input** chooses whether Harness Prime routes the person's message (the default) or the agent's task.
-   Images and files a run stored reach watsonx Orchestrate and A2A answers as signed links. `EXTERNAL_FILE_LINK_TTL_SECONDS` sets their lifetime (default 3600, from 60 to 86400).

Full notes: [v1.4.1 release](https://github.com/cuttlely/cuttlely/releases/tag/v1.4.1).

### What's new in 1.4.0?

-   Harness specialists can send PPTX presentations as chat downloads.
-   Harness answers show file names only, never folder paths, and Harness Prime attaches files once.
-   ChatOpenAI and Azure ChatOpenAI honor the **Reasoning** toggle, and **Reasoning Effort** has a **None** option.
-   PNG and JPEG images in the chat can be downloaded.

Full notes: [v1.4.0 release](https://github.com/cuttlely/cuttlely/releases/tag/v1.4.0).

### What's new in 1.3.1?

-   Every flow an MCP server: turn on **MCP Server** for a flow and other agents call its Live version over MCP. The flow's Rate Limit applies, and request bodies over 1 MB are refused.
-   Published chatflows answer watsonx Orchestrate native agents. In 1.3.1 this required a bound API key; the current setup is described under Access keys and owner invitations below.
-   A new install opens one `/setup` page. The server log prints the link and a setup code that lasts 60 minutes and works once.
-   `npx cuttlely start` on Node 20 waits until the health check answers.
-   Two security fixes for versions up to and including 1.3.0: [GHSA-2v98-33pc-jj6f](https://github.com/cuttlely/cuttlely/security/advisories/GHSA-2v98-33pc-jj6f) (setup code) and [GHSA-4p9j-8j59-gwr7](https://github.com/cuttlely/cuttlely/security/advisories/GHSA-4p9j-8j59-gwr7) (public config endpoints).

Full notes: [v1.3.1 release](https://github.com/cuttlely/cuttlely/releases/tag/v1.3.1).

### What's new in 1.3.0?

-   Run a harness (an agent team) from your app with an API key, synchronously or async with a run id.
-   Cron schedules with time zones.
-   New audit log types for harness runs, key access and schedules.
-   The analyst's **Tables and views** picker, a `describe` tool and a **Rules** box.
-   Several analysts in one team.
-   A security pass.

Full notes: [v1.3.0 release](https://github.com/cuttlely/cuttlely/releases/tag/v1.3.0).

## Bringing your flows

### Where does the code come from?

Cuttlely is its own project. It is licensed under Apache-2.0. The chatflow canvas, node catalog and prediction API incorporate open-source code, and the canvas UI uses React Flow. Each is credited in [NOTICE](./NOTICE) and [CREDITS.md](./CREDITS.md). Cuttlely is built around governance (drafts, side-by-side replay, gates, rollback, roles, audit, scoped keys), lean context and agent teams.

### Can I bring flows I already built?

Yes, and you're welcome here. On **Chatflows**, the **Import** menu checks an exported chatflow or agentflow and opens it on the right canvas, node for node; about 300 nodes open with their settings. A chatflow's prediction API takes the same request body, so your app changes only the host and the flow id. API keys, passwords and credential ids are removed from the file, so you pick a credential on each card.

Key limits:

-   Old embed scripts. Copy the new snippet.
-   Whole-workspace exports. Import one flow at a time.
-   LlamaIndex nodes.

The Arize, LangFuse, LangSmith, LangWatch, Lunary, Opik, Phoenix and AssemblyAI configuration cards are dropped with a note, and the file still opens. The full list of limits is in [Bring your flows](docs/bring-your-flows.md). The import page, linked from the home page, also covers the security advisories we checked against the code that Cuttlely includes. If a flow doesn't open the way you expect, [open an issue](https://github.com/cuttlely/cuttlely/issues/new?template=bug_report.yml) with a made-up export.

## The analyst

### Does the analyst stop a model from reading data it shouldn't?

With tables or views ticked, the server refuses a query that:

-   reads anything else,
-   calls a function, operator or type outside `pg_catalog`,
-   calls a denied built-in,
-   or isn't a read.

Accepted statements run read-only with a timeout. A database with a risky domain check refuses every scoped query and names the domain. Rules can't widen any of that. It doesn't replace a least-privilege database login, so still use one. Tested on Postgres 14 to 18; the credential needs `TEMP`. With nothing ticked, the analyst works as before.

### Which databases does the analyst support?

Postgres databases you connect, plus Cuttlely's own isolated SQLite analyst store (`CUTTLELY_ANALYST=auto`). No MySQL yet, and no connecting an outside SQLite file.

### How many tokens does it save?

On a made-up bakery database, ticking 6 of 20 relations took the analyst's prompt from 2,562 to 663 tokens. You can rerun it with [`scripts/analyst-schema-tokens.mjs`](scripts/analyst-schema-tokens.mjs). More broadly, lean context means fewer tokens in our [internal benchmarks](docs/how-to/analyst.md#how-many-tokens-it-saves).

## Upgrading to 1.3.0

### After upgrading, my API key gets `403 This API key may not run harness "…"`. Why?

That message describes the legacy Harness-name list. With `INBOUND_ACCESS_V2=off` (the default), existing keys retain legacy authorization. Migration preserves existing bindings and resolves Harness names to stable canvas IDs; it does not force rotation or grant every Harness.

With enforcement `on`, open **Access Keys** and grant the Harness resource plus `harness:run` (and `harness:read` for polling), with the corresponding workspace permissions. A flow that calls a Harness needs both resources. New keys start with no scopes or resources. The `harnesses` name array is migration input, not the new management body. [Access keys](docs/reference/access-keys.md) covers rollout and API fields.

### I'm behind nginx, Caddy, Traefik or a load balancer. What do I need to do?

Set `TRUST_PROXY` before you upgrade. 1.3.0 rate-limits sign-in and a few other routes per client address. Without `TRUST_PROXY`, every request looks like it comes from the proxy, so all clients share one count and sign-in can be blocked for everyone.

Check `/api/v1/ip` to see the address Cuttlely sees. The Render Blueprint already sets `TRUST_PROXY=1`. The budget is **Page loads a minute** (`CUTTLELY_UI_PAGE_LIMIT_MAX`, 3000 by default).

### My script passed the API key in the URL and now gets 400.

1.3.0 no longer accepts keys in URL paths, because proxies and logs keep URLs. Send `Authorization: Bearer <key>` to `GET /api/v1/chatflows/apikey` or `GET /api/v1/verify/apikey`. Then consider rotating any key that was sent in a URL.

### A raw MCP server on a specialist stopped starting.

Raw entries in a specialist's `mcpServers` now pass the same checks as the Custom MCP node. Set `CUSTOM_MCP_ALLOWED_COMMANDS` and `CUSTOM_MCP_ALLOWED_ABSOLUTE_SCRIPT_PATHS`, plus `CUSTOM_MCP_ALLOWED_ENV_VARS` for any `env`. Both lists are empty by default. `CUSTOM_MCP_SECURITY_CHECK=false` keeps the old behavior. The server log names each refused server.

### Anything else that changed for API callers?

`GET /api/v1/flow-config/:id` now needs `chatflows:view`, `chatflows:update`, `agentflows:view` or `agentflows:update`. `POST /api/v1/internal-prediction`, the in-app draft chat, answers `401` to every API key; apps use `POST /api/v1/prediction/:id`.

### How do invites work now?

A pending invite joins only through its own one-time link: single use, 72 hours by default, tied to that person and email. An email match alone never activates it.

Links issued before the upgrade keep working until they expire. With AuthKit on, they go through **Accept invite with WorkOS**, not a password. Someone added with **Add User** before 1.3.0 was stored as active and can still join by email match. To require the link, remove them and invite them again.

## Access keys and owner invitations

### Are SDK keys different from flow keys?

No. **Access Keys** is one list of inbound keys per workspace. You can create many keys, each with expiry, a per-key RPM limit, daily and monthly UTC quotas, exact-origin and IP/CIDR allowlists, and explicit Chatflow, Agentflow, Harness and Dashflows grants plus API operation scopes. New keys grant nothing. New secrets have `ctu_live_` or `ctu_test_` prefixes, are shown once, and can be rotated with a grace period of 0 to 24 hours (one hour by default). Revoke a whole key or one credential. The list shows usage counters; lifecycle and aggregate usage events appear in the audit log. Provider credentials and public share/embed links stay separate.

### Is enforcement enabled automatically when I upgrade?

No. `INBOUND_ACCESS_V2=off` is the default. On a restored backup, validate the migration with `node scripts/access-keys-migration-report.cjs` using the built server and normal database configuration. Then use `shadow` to compare legacy and scoped flow decisions before setting `on`. Shadow does not charge quotas or simulate all route and limit decisions. Existing bearer values keep working without rotation. [Rollout and migration](docs/reference/access-keys.md#rollout-and-migration).

### Which access-key features are still missing?

Redis/multi-instance limiting, browser delegation, usage exports/alerts, asynchronous telemetry batching, legacy-adapter removal, and termination of already-admitted runs are not implemented. Minute counters are per process and reset on restart; accepted streams and background runs may finish. Daily/monthly counters persist in SQL. Admission requires one API instance.

### Can I cancel a pending owner invitation?

In **Admin > Users** (`/users`), an active organization owner, or an Admin (the built-in Admin role or a role with `users:manage`), can use the trash action on a pending invitation, including another pending owner invitation. Confirmation names the email; cancellation revokes invite links across the organization's teams. Removing an active or disabled person from every team stays limited to an active organization owner. An accepted invitation, self-removal, or removal of the last active owner is refused. Active owners remain **Super User, read-only** in this UI. [Users guide](docs/how-to/users-without-authkit.md).

## Running harnesses from your app

### What are the run limits on the API?

The Harness API has process-local caps of 60 starts and 600 reads a minute per caller. With access-key enforcement on, the key’s configured RPM and daily/monthly UTC quotas also apply, including polling. Rotation shares the same counters. A key only sees the runs it started. [Current limits](docs/reference/access-keys.md#caller-policies-and-counters).

### Can an API key change a schedule?

No. New scoped keys use only the Harness runs API and cannot read schedules either. Legacy keys retain schedule reads for a Harness on their list, with the owner's name only and the question redacted. Saving, pausing, resuming and deleting need a signed-in person. The schedule runs Live with the permissions of whoever last saved or resumed it, checked again at every due time.

Time zones are IANA place names such as `Europe/Paris`, or `UTC`. Offsets and abbreviations are refused.

### Who can run a harness that isn't on any key's list?

There are two known limits:

-   An explicitly public flow can run its referenced Harnesses in its team without a caller key. For private API access with enforcement on, set **API Endpoint** to **Private (selected access keys)** and grant both the flow and its referenced Harnesses. A resource grant alone does not make a flow private.
-   On the same server, Execute Flow, Chatflow Tool, Agent as Tool, and Harness tools run the target as the parent caller. A signed-in parent can reach a Private target in the same workspace; an access key needs its own grant on that target. A remote Base URL still uses only the credential on the card. Public share/embed access remains a separate transport. [Calls between flows and Harnesses](./docs/how-to/access-keys.md#calls-between-flows-and-harnesses).

---

Questions, bugs or an import that didn't work? Open an issue on [GitHub](https://github.com/cuttlely/cuttlely/issues). And if Cuttlely is useful to you, a star helps.
