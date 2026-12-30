<p align="center">
<picture>
<source media="(prefers-color-scheme: dark)" srcset="../assets/brand/logo/cuttlely-logo-horizontal-dark.svg">
<img src="../assets/brand/logo/cuttlely-logo-horizontal.svg" alt="Cuttlely" width="200">
</picture>
</p>

# Cuttlely docs

Cuttlely orchestrates teams of AI agents and controls what context each one sees, using the tables, tools and rules you choose. It gives your applications their own intelligent capabilities and coordinated agent teams. A team is a lead agent, Harness Prime, that splits each question among specialists, and in Cuttlely it is called a harness. Your app calls a team through the API, and people can chat with it on a share link or a website embed. Knowledge pipelines (ETL), visual workflows (chatflows and agentflows) and Build with AI give the teams what they need. It all runs on infrastructure you control.

The first save of a runnable agent team goes Live. With drafts enabled and **Publish instantly** off, later saves stay in a draft until you select **Publish**. With **Publish instantly** on or drafts disabled, saving updates Live directly. See [Agent Team save and publish rules](./reference/harnesses.md#drafts-and-publish).

Use [Start here](./how-to/README.md) to choose your first task or follow [Your first 10 minutes](../README.md#your-first-10-minutes) to set up Cuttlely. [Check the renewal total](./how-to/dashflows-tutorials.md#check-the-renewal-total) on the Grasp canvas or [try a sample spreadsheet](./how-to/dashflows-tutorials.md#try-the-sample-file). Follow the [customer care demo](./how-to/try-the-demo.md) when you only have a model key. To connect a published team to your application, use the [API guide](./api.md).

## Cuttlely CLI

-   [Use Claude Code, Codex or Grokbot](./how-to/cli-coding-agents.md). Try a local edit and connect to a workspace from your agent’s terminal.
-   [Connect the CLI to your workspace](./how-to/connect-cli.md). Verify access to an existing project in two read-only checks.
-   [Start with the CLI primer](./how-to/cli-primer.md). Download three editable projects and validate them locally with your coding agent.
-   [Create and verify Studio projects](./how-to/developer-cli.md). Discover approved components, create a private draft and test it before publication.

## The Anatomy of Intelligence

Chromata is the native execution foundation for agent workloads in Cuttlely 2.0.0 and later. Cuttlely 1.8.0 and earlier use the Hermes Agent Runtime, maintained in the [cuttlely-hermes](https://github.com/cuttlely/cuttlely-hermes) repository. Applications integrate through the Cuttlely server. [Chromata architecture and deployment boundary](./reference/chromata-architecture.md).

-   [STUDIO — Design](./products/studio.md): design, develop and govern applications with canvases, drafts and version history.
-   [CHROMATA — Execute](./products/chromata.md): run and orchestrate agents and inspect runs. Cuttlely 2.0.0 and later use this runtime.
-   [ANCHOR — Verify](./products/anchor.md): verify evidence and analytical outputs with source-bound results, import checks and evaluations.
-   [GRASP — Understand](./products/grasp.md): understand business data with analysts, tables, reports and dashboards.
-   [SQWD — Scale](./products/sqwd.md): plan deployment, operations and recovery. SQWD is optional for self-hosted installations.

_Specialized by design. United by Cuttlely._ CUTTLELY is the Native Agentic Application Platform that unites STUDIO — Design, CHROMATA — Execute, ANCHOR — Verify, GRASP — Understand and SQWD — Scale. The Cuttlely Agentic Application Lifecycle (AALC) lets teams compose the capabilities they need and feed production results, evaluations, evidence and insights into future Studio work.

[Explore the platform](./reference/brand-architecture.md) to see what each product does and how they work together.

## Build

-   [Tune and publish an agent team](./how-to/tune-agent-team.md). Choose tested SQL, direct answers, pin-first rules or source-preserved reports and files, coordinate limits, call Live through the API, and check a draft before publishing.
-   [Run a harness in agent mode](./how-to/harness-agent-mode.md). Use the runs API to run the chief on the agent runtime and delegate through `run_specialist`.
-   [Agent Teams](./how-to/harnesses.md). Start from a template, connect a model and try the team in chat.
-   [How the customer care demo works](./how-to/customer-care-demo.md). Specialists that each own one system, a step that waits for another's finding, and amounts that come from code, so you can build the same kind of team on your own data.
-   [Context and tokens](./how-to/context-and-tokens.md). How a team keeps each prompt to the job in front of it, where a run shows the tokens it used, and [usage over time](./how-to/context-and-tokens.md#usage-over-time).
-   [Build a Grasp dashboard](./how-to/dashflows-tutorials.md). Practice with a tested sales dataset, edit the dashboard with AI, and inspect the evidence behind a chart.
-   [Dashflows](./how-to/dashflows.md). Open sample sales data or create a chart from PostgreSQL.
-   [Analyst nodes](./how-to/analyst.md). Give a specialist read-only access to selected PostgreSQL tables and views.
-   [Pinned queries](./how-to/pinned-queries.md). Saved SQL with typed parameters on the Postgres (MCP) node, off unless `CUTTLELY_PINNED_QUERIES` is `1` or `true`. Tested is not an approval.
-   [Query Lab](./how-to/query-lab.md). Choose which tables a specialist can read and review the selection before saving.
-   [Import and verify](./how-to/import-verify.md). Retest an imported flow on this server without typing sample values, then publish when the checks pass.
-   [ETL](./how-to/etl.md). Pipelines that load, clean, split, embed and store your data for search, on a schedule if you like.
-   [Box](./how-to/box.md). Connect a Box account, search and read files inside chosen folders, ingest them into a pipeline, and upload only when writes are turned on.
-   [A/B test a change with Compare](./how-to/ab-testing.md). Ask the same questions on Live and on your draft, see each Changed answer before you publish, and make Publish wait for a passing test set.
-   [Evaluations](./how-to/evaluations.md). Create a dataset, add text, JSON, numeric, and model checks, run them, and refuse Publish until that test set passes. [Turn real answers into tests](./how-to/tests-from-answers.md) starts from a rated answer in the message viewer.
-   [Canvas cards](./how-to/canvas.md). Chatflows and agentflows, compact or classic cards (`CANVAS_CARD_LOOK=classic` sets classic for everyone), Build with AI, and [older V1 agentflows](./how-to/canvas.md#older-v1-agentflows).
-   [Edit canvas JSON](./how-to/edit-canvas-json.md). Open the live canvas JSON, apply it locally, then Save.
-   [Optional node packs](./how-to/node-packs.md). Vector store nodes, tool and MCP server nodes that call an outside service, cache nodes, memory backends that use an outside service, completion model nodes, and the chain nodes that carry the DEPRECATING badge ship as packs. Load more nodes from a directory or a package, and open a flow whose node is not installed.
-   [Version history](./how-to/versioning.md). Drafts and Publish, the [check before Publish](./how-to/versioning.md#check-recent-questions-before-you-publish), restore and roll back, a [copy in GitHub](./how-to/versioning.md#keep-a-copy-in-github), and [Dev to Prod](./how-to/versioning.md#move-a-flow-from-dev-to-prod).
-   [Fail a build when answers change](./how-to/ci-gate.md). `cuttlely check` runs the Publish check and can fail the build when an answer comes back Changed, or when the server's verdict is failed. The example workflows are in `examples/ci/`.
-   [Share and embed a chat](./how-to/share-and-embed.md). A public link for any chatflow, a chat button or full-page chat on your website, how the share settings change the look, and the [`@cuttlely/chat`](./how-to/share-and-embed.md#embed-with-cuttlelychat) package.
-   [Sort answer tables](./how-to/answer-tables.md). Click a column header in a chat answer's table to sort by numbers, amounts, dates or text, in the app chat and the embedded widget. The answer itself does not change.
-   [Create and manage access keys](./how-to/access-keys.md). Operator prerequisites, scopes and resources, expiry, quotas, private calls, rotation, revocation and recovery.
-   [Use the API in your own web app](./api.md). API keys, calling chatflows, agentflows and harnesses, streaming, conversation memory, uploads, errors and allowed origins, with a runnable [example app](../examples/web-app). [Call a chatflow from Orchestrate](./api.md#call-a-chatflow-from-orchestrate), [Call a chatflow over A2A](./api.md#call-a-chatflow-over-a2a), and the [MCP endpoint](./api.md#mcp-endpoint).
-   [Call a chatflow from IBM watsonx Orchestrate](./how-to/orchestrate.md). Register a published chatflow as the `external_chat` collaborator `cuttlely_orders` for native agent `larkfield_router`. Copy the sample YAML, fill it in, and import that copy. A2A 0.3.0 samples are included but not yet tested.
-   [Use a chatflow as an Orchestrate toolkit](./how-to/orchestrate-mcp.md). Register `/api/v1/mcp/:id` as a remote MCP toolkit in IBM watsonx Orchestrate.

## Install and sign in

-   [Docker](./how-to/docker.md). The install most people want. SQLite, one container. [npm](./how-to/docker.md#install-with-npm) starts that image with `npx cuttlely`.
-   [Build from source and run the dev server](./how-to/from-source.md). Build Cuttlely yourself, run it, change the code with live reload, and run the tests and `pnpm verify`.
-   [Render](./how-to/render.md). A hosted install with Postgres.
-   [Run behind a reverse proxy](./how-to/reverse-proxy.md). Configure upstream connection reuse, streaming timeouts, uploads, and trusted proxy hops.
-   [Server settings](./how-to/server-settings.md). Change how the server runs from **Admin** > **Server Settings**: sign-in and AuthKit, the database, storage, the analyst and more, with a review step, safe boot and History. Testing and security runtime limits apply on the next use; Agent run time and startup settings need the restart described in the guide. The routes are the [Server settings API](./reference/server-settings-api.md).
-   [Sign in](./how-to/sign-in.md). Turn on the local account, create the first account in a terminal or the browser, and sign in. [Users without AuthKit](./how-to/users-without-authkit.md) is email and password, including the Reset password dialog, per-team access, Disable/Reactivate and cancellation of a pending invitation, including another pending owner invitation, by an active owner or an Admin (`users:manage`). An invited person joins only through their own invite link: [Invite people](./how-to/sign-in.md#invite-people). [Set up WorkOS AuthKit](./identity/workos-authkit-setup.md) when a team signs in.
-   [Roles and permissions](./how-to/roles-and-permissions.md). Teams, the built-in roles, how to add a role and assign it, and every permission key with the pages and API routes that check it.
-   [Audit log](./how-to/audit-log.md). Sign-in, lockout, invite, reset, role change, user disable, settings changes, access-key lifecycle and aggregate usage/refusal events, and pinned query changes. Passwords, tokens, secret values, and question text are not stored.

## Reference

-   [Agent Teams reference](./reference/harnesses.md). Run cards, API calls, schedules and runtime behavior.
-   [Analyst nodes reference](./reference/analyst.md). Storage, query guards, limits and developer setup.
-   [Query Lab reference](./reference/query-lab.md). Supported sources, shared nodes and semantic contracts.
-   [Dashflows reference](./reference/dashflows.md). Data sources, card settings, access and operating limits.
-   [Release highlights](./release-highlights.md). Feature guides by release.

-   [Capability maturity and operational proof](./reference/capability-maturity.md). CI-tested capabilities, preview live-check limits, planned hosting and verification practices.
-   [Chromata architecture](./reference/chromata-architecture.md). Native execution, API integration and worker and storage requirements.

-   [Access keys](./reference/access-keys.md). One inbound API/SDK key list per workspace, resource and operation grants, expiry, rotation/revocation, caller allowlists, quotas, counters and audit events. Enforcement is default-off; restored-backup diagnostics and shadow comparison precede opt-in.

-   [History settings](./reference/versioning-settings.md), [History API](./reference/versioning-api.md), [Drafts API](./reference/drafts-api.md) ([question history](./reference/drafts-api.md#question-history) and a check started with `questionIds`) and [Version files](./reference/version-files.md).
-   [Server settings API](./reference/server-settings-api.md). Read and save server settings, including the runtime limits for the publish check, rated answers, and UI page loads, the publish check switch, the limits that apply without a restart, paged change history, invite and reset link expiry, and read-only status for values that stay on the host. [Startup options](./reference/startup-options.md) is the full list.
-   [Usage API](./reference/usage-api.md). Daily input and output token totals for a workspace, by flow and model, with an estimated cost. The Usage page shows the same figures.
-   [Local users, roles, and sessions](./reference/local-directory-api.md). People, fixed roles, and sign-in sessions when local password sign-in is on.
-   [Auth API](./reference/auth-api.md). Local password sign-in, sign-out, a user's own password change, one-time invite and reset links (and the invite rule for AuthKit sign-in), which sign-in methods are on, and the status when AuthKit is turned on.
-   [SCIM API](./reference/scim-api.md). SCIM v2 discovery, User provisioning, filters, credential rotation, and deactivation behavior.
-   [Audit API](./reference/audit-api.md). `GET /api/v1/audit` for an owner or `audit:view`, with type, user, and cursor filters. Login activity stays closed.
-   [Datasets API](./reference/datasets-api.md). Save the questions ticked in Choose questions as a dataset with empty expected answers. A hand-picked check does not unblock Publish.
-   [Startup options](./reference/startup-options.md). Every option the settings API exposes, with the default, the range, where it can be set, and whether a restart is needed. Secret values are not shown.
-   [LangSmith tracing](./reference/langsmith-tracing.md). A flow credential with no API key turns that flow's LangSmith tracing off; it never falls back to the server's LangSmith key or profile.
-   [Trusted pinned-query outputs](./reference/trusted-outputs.md). Bind a tested query to exact source Markdown, a monthly utilization PNG or a complete table CSV, with native attachment delivery and explicit source limits.
-   [Analyst tools](./reference/analyst-tools.md). The Postgres (MCP) node fields, the `query` and `describe` tools, the one-line relation summary, and the refusals a table selection returns.
-   [Current date and time](./reference/current-date-time.md). The CurrentDateTime tool's IANA timezone: the node field, `CUTTLELY_DEFAULT_TIMEZONE`, and the per-call `timezone` that wins.
-   [FAQ](./faq.md). Common questions, including enabling local (stdio) MCP servers safely.
-   [Override configuration](./reference/override-config.md). What a prediction request may change with `overrideConfig`, and what it never can.
-   [Upgrading Cuttlely](./upgrading.md). Back up, upgrade, check and roll back, for Docker, Render and source installs.
-   [Changelog](../CHANGELOG.md) and [Releases and support](./releases.md). What changed in each release, what counts as a breaking change, and which versions get fixes.
-   [Run traces](./how-to/observability.md). Optional OpenTelemetry traces for chatflow predictions, agentflow runs, and harness runs, off unless you turn them on. The local collector config is [examples/otel/collector.yaml](../examples/otel/collector.yaml).
-   [What Cuttlely connects to](../SECURITY.md#what-cuttlely-connects-to). Every outbound connection, when it happens, and how to turn it off.
-   [Credits](../CREDITS.md). The open-source projects Cuttlely builds on, with their licenses and links.
-   [Updating the model list](./reference/model-list.md). For maintainers: the model dropdowns and prices come from `packages/components/models.json`, kept by hand in this repository.
-   [Native runtime upgrades](./reference/kraken-native-runtime.md). Check saved teams, provision workers and rehearse rollback.
-   [Health baseline](./reference/health-baseline.md). For maintainers: the dependency, image and node figures recorded on 2026-10-11. CI prints the current figures and does not fail on them.

## Bring your existing flows

-   [Bring your existing flows](./bring-your-flows.md). What opens today, and what is not supported yet. The rule-by-rule details are in [Canvas JSON import](./flowise-migration-wizard.md).

[Designate the instance operator](./how-to/instance-operator.md): host-controlled service administration, upgrade setup and recovery.
