# Start here

<a id="how-to-guides"></a>

New to Cuttlely? Use the workspace you were invited to or [self-host Cuttlely](./self-host.md), then [sign in](./sign-in.md). For your first visit, follow a tutorial using sample data.

The tutorials and task guides below use the Cuttlely 2.7.3 interface. If your workspace runs 2.7.2, use the [Cuttlely 2.7.2 guides](https://github.com/cuttlely/cuttlely/blob/v2.7.2/docs/how-to/README.md).

## Tutorials

-   [Sign in for the first time](./first-sign-in.md) and take a workspace tour.
-   [Build your first Agent Team](./first-agent-team.md) and ask it about the sample note.
-   [Set up Query Lab from scratch](./query-lab-from-scratch.md) and choose the tables a specialist can read.
-   [Build your first Dashflow](./dashflows-tutorials.md) from sample sales.
-   [Find your way around the New UI](./new-ui-tour.md) and switch back when you’re ready.

## Video walkthroughs

Open a guide to watch its walkthrough in the 2.7.3 interface, with English captions.

-   [First sign-in](./first-sign-in.md#first-sign-in-video) and [New UI tour](./new-ui-tour.md#new-ui-tour-video).
-   [Build an Agent Team](./first-agent-team.md#agent-team-video) and [connect an Analyst node](./analyst.md#analyst-node-video).
-   [Set up Query Lab, map tables, and test the scope](./query-lab.md#video-tutorials-and-usage-guides).
-   [Build a Dashflow from sample sales](./dashflows-tutorials.md#dashflow-video) and [explore Grasp](../products/grasp.md#watch-demonstrations).
-   [Turn an answer into a test](./tests-from-answers.md#testing-walkthrough), [run the Publish check](./evaluations.md#testing-walkthrough), [compare drafts with Live](./ab-testing.md#testing-walkthrough), and [publish a checked version](./versioning.md#testing-walkthrough).

## Task guides

| I want to…                             | Start with…                                                                                       |
| -------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Build a team of AI specialists         | [Agent Teams](./harnesses.md). Start from a template, connect a model and try a question.         |
| Give a specialist a database           | [Analyst nodes](./analyst.md). Attach Postgres (MCP) and select tables on a read-only connection. |
| Choose which tables a specialist reads | [Query Lab](./query-lab.md). Review and save a table list for a specialist in an existing team.   |
| Make a dashboard                       | [Dashflows](./dashflows.md). Open the sample sales dashboard without a database or model key.     |

For a single chat or a fixed workflow, see [Canvas cards](./canvas.md). For data loading, start with [ETL](./etl.md).

In 2.7.3 Classic, start under **Build** or **Data & Dashboards**. In New UI, look under **Studio** and **Grasp**. Both 2.7.3 layouts have **Help → Docs** and **Help → Tutorials**. Switch layouts with **Use the New UI** in the account menu or Appearance. In 2.7.2 Classic, open **Harness · Agent Team** or **Dashflows** directly in the sidebar. The layout switch is **Classic / New UI**.

See [release highlights](../release-highlights.md) for feature changes and [Upgrading](../upgrading.md) before moving an existing installation to a newer release.

## Enterprise evaluation

-   [Run the self-serve renewal evaluation](./enterprise-evaluation.md): local PostgreSQL checks, a JSON receipt and interactive Query Lab approval.

## Cuttlely CLI

-   [Use Claude Code, Codex or Grokbot](./cli-coding-agents.md). Try a local edit and connect to a workspace from your agent’s terminal.
-   [Download the primer and validate your first project](./cli-primer.md).
-   [Connect to your workspace](./connect-cli.md). Sign in through Studio on compatible builds. For 2.4.0, use a scoped key and verify one project.
-   [Make a small edit and review the diff](./developer-cli.md#make-a-reviewable-change).
-   [Create a private draft from scratch](./developer-cli.md#create-a-project-from-scratch) with workspace-approved components.
-   [Check and deploy an existing project](./developer-cli.md#check-and-deploy-an-existing-project) with separate approval for publishing.
-   [Configure scoped project keys](../reference/access-keys.md#scoped-cli-projects).

## Build agent teams

-   [Run a harness in agent mode](./harness-agent-mode.md). Call the chief on the agent runtime and let it delegate through `run_specialist`.
-   [Tune and publish an agent team](./tune-agent-team.md). Choose how a team reads data and answers, then check a draft before Publish.
-   [Pinned queries](./pinned-queries.md). Saved, tested SQL with typed parameters on the Postgres (MCP) node.
-   [Import and verify](./import-verify.md). Import a flow or harness file, retest its saved queries on this server, and publish only after the checks pass.
-   [Set the evidence budget](./evidence-budget.md). How much protected source detail a specialist gets for analysis, for the server or one specialist.
-   [Context and tokens](./context-and-tokens.md). How a team keeps each prompt short, and where a run shows the tokens it used.
-   [How the customer care demo works](./customer-care-demo.md). The specialists, data and rules behind the demo team.
-   [Try the demo](./try-the-demo.md). Watch a customer care team resolve a late-order complaint in about a minute.

## Build flows and pipelines

-   [Use the Grasp visual canvas](../reference/dashflows.md#design-on-the-canvas). Ask for a dashboard, [verify renewal risk](./dashflows-tutorials.md#check-the-renewal-total) and [choose an audience](./dashflows.md#sharing-a-snapshot).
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

## New in 2.7.3

-   Follow the [short task guides](#task-guides) or try the [first-run tutorials](#tutorials) for sign-in, Agent Teams, Query Lab, Dashflows and the New UI. In either layout, **Help → Tutorials** opens the [captioned walkthrough index](#video-walkthroughs).
-   Find tools in grouped navigation and nodes through search suggestions. New canvases offer working examples and a dismissible starter guide. [Tour the New UI](./new-ui-tour.md) or [connect an Analyst node](./analyst.md).
-   Get clearer [SQL dataset setup](./dashflows.md#reusable-sql-datasets) and [Query Lab table review](./query-lab.md#configuring-query-lab), with visible table actions and a Cancel button. [Dashflows](./dashflows.md) adds one-click templates and simpler card settings. Empty chart boxes stay on the canvas while you edit, and filled cards are saved to the dashboard.
-   Let signed-in team readers [change permitted dashboard filters](../reference/dashflows.md#let-readers-change-filters) when the publisher opts in. Public links stay frozen. Search tested sources and edit exact parameters with [schema-aware card controls](../reference/dashflows.md#build-with-a-wizard-a-visual-measure-or-sql).
-   Cuttlely [restarts automatically](./postgres-side-stores.md#coordinator-connection-health) when PostgreSQL is reachable again after the storage coordinator loses its connection.
-   [Review GitHub copy clashes](./versioning.md#review-version-file-changes) before approving Version History copy recovery. Run the [self-serve enterprise renewal evaluation](./enterprise-evaluation.md) with synthetic PostgreSQL data and traceable dashboard evidence.
-   Review [capability maturity and operational proof](../reference/capability-maturity.md), the [model catalog updates](../reference/model-list.md) and [fixes and dependency security updates](../../CHANGELOG.md).

## New in 2.7.2

See the [2.7.2 release highlights](../release-highlights.md#new-in-272).

## Previous release highlights

<a id="new-in-271"></a>[2.7.1](../release-highlights.md#new-in-271) · <a id="new-in-270"></a>[2.7.0](../release-highlights.md#new-in-270) · <a id="new-in-260"></a>[2.6.0](../release-highlights.md#new-in-260) · <a id="new-in-257"></a>[2.5.7](../release-highlights.md#new-in-257) · <a id="new-in-256"></a>[2.5.6](../release-highlights.md#new-in-256) · <a id="new-in-255"></a>[2.5.5](../release-highlights.md#new-in-255) · <a id="new-in-254"></a>[2.5.4](../release-highlights.md#new-in-254) · <a id="new-in-253"></a>[2.5.3](../release-highlights.md#new-in-253) · <a id="new-in-252"></a>[2.5.2](../release-highlights.md#new-in-252)

<a id="new-in-251"></a>[2.5.1](../release-highlights.md#new-in-251) · <a id="new-in-250"></a>[2.5.0](../release-highlights.md#new-in-250) · <a id="new-in-240"></a>[2.4.0](../release-highlights.md#new-in-240) · <a id="new-in-231"></a>[2.3.1](../release-highlights.md#new-in-231) · <a id="new-in-230"></a>[2.3.0](../release-highlights.md#new-in-230) · <a id="new-in-221"></a>[2.2.1](../release-highlights.md#new-in-221) · <a id="new-in-220"></a>[2.2.0](../release-highlights.md#new-in-220) · <a id="new-in-215"></a>[2.1.5](../release-highlights.md#new-in-215) · <a id="new-in-214"></a>[2.1.4](../release-highlights.md#new-in-214) · <a id="new-in-213"></a>[2.1.3](../release-highlights.md#new-in-213)

<a id="new-in-212"></a>[2.1.2](../release-highlights.md#new-in-212) · <a id="new-in-211"></a>[2.1.1](../release-highlights.md#new-in-211) · <a id="new-in-210"></a>[2.1.0](../release-highlights.md#new-in-210) · <a id="new-in-204"></a>[2.0.4](../release-highlights.md#new-in-204) · <a id="new-in-203"></a>[2.0.3](../release-highlights.md#new-in-203) · <a id="new-in-202"></a>[2.0.2](../release-highlights.md#new-in-202) · <a id="new-in-201"></a>[2.0.1](../release-highlights.md#new-in-201) · <a id="new-in-200"></a>[2.0.0](../release-highlights.md#new-in-200) · <a id="new-in-180"></a>[1.8.0](../release-highlights.md#new-in-180) · <a id="new-in-1717"></a>[1.7.17](../release-highlights.md#new-in-1717)

<a id="new-in-1716"></a>[1.7.16](../release-highlights.md#new-in-1716) · <a id="new-in-1715"></a>[1.7.15](../release-highlights.md#new-in-1715) · <a id="new-in-1714"></a>[1.7.14](../release-highlights.md#new-in-1714) · <a id="new-in-1713"></a>[1.7.13](../release-highlights.md#new-in-1713) · <a id="new-in-1712"></a>[1.7.12](../release-highlights.md#new-in-1712) · <a id="new-in-1711"></a>[1.7.11](../release-highlights.md#new-in-1711) · <a id="new-in-1710"></a>[1.7.10](../release-highlights.md#new-in-1710) · <a id="new-in-179"></a>[1.7.9](../release-highlights.md#new-in-179) · <a id="new-in-178"></a>[1.7.8](../release-highlights.md#new-in-178) · <a id="new-in-177"></a>[1.7.7](../release-highlights.md#new-in-177)

<a id="new-in-176"></a>[1.7.6](../release-highlights.md#new-in-176) · <a id="new-in-175"></a>[1.7.5](../release-highlights.md#new-in-175) · <a id="new-in-174"></a>[1.7.4](../release-highlights.md#new-in-174) · <a id="new-in-173"></a>[1.7.3](../release-highlights.md#new-in-173) · <a id="new-in-172"></a>[1.7.2](../release-highlights.md#new-in-172) · <a id="new-in-171"></a>[1.7.1](../release-highlights.md#new-in-171) · <a id="new-in-170"></a>[1.7.0](../release-highlights.md#new-in-170) · <a id="new-in-161"></a>[1.6.1](../release-highlights.md#new-in-161) · <a id="new-in-160"></a>[1.6.0](../release-highlights.md#new-in-160) · <a id="new-in-152"></a>[1.5.2](../release-highlights.md#new-in-152)

<a id="new-in-151"></a>[1.5.1](../release-highlights.md#new-in-151) · <a id="new-in-150"></a>[1.5.0](../release-highlights.md#new-in-150)
