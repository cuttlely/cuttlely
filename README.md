English | [日本語](./README.ja.md) | [한국어](./README.ko.md) | [繁體中文](./i18n/README-TW.md) | [简体中文](./i18n/README-ZH.md)

<p align="center">
<picture>
<source media="(prefers-color-scheme: dark)" srcset="./assets/brand/readme/cuttlely-readme-header-dark.png">
<img src="./assets/brand/readme/cuttlely-readme-header-light.png" alt="CUTTLELY 2.0. The native platform for agentic applications. Powered by Chromata. Built for developers. Engineered for enterprise." width="880">
</picture>
</p>

# Cuttlely

[![Release](https://img.shields.io/github/v/release/cuttlely/cuttlely)](https://github.com/cuttlely/cuttlely/releases/latest)
[![License](https://img.shields.io/github/license/cuttlely/cuttlely)](https://github.com/cuttlely/cuttlely/blob/main/LICENSE.md)
[![Docker image](https://img.shields.io/badge/ghcr.io-cuttlely%2Fcuttlely-2496ED?logo=docker&logoColor=white)](https://github.com/cuttlely/cuttlely/pkgs/container/cuttlely)
[![npm](https://img.shields.io/npm/v/cuttlely)](https://www.npmjs.com/package/cuttlely)
[![CI](https://github.com/cuttlely/cuttlely/actions/workflows/main.yml/badge.svg?branch=main)](https://github.com/cuttlely/cuttlely/actions/workflows/main.yml)

**CUTTLELY 2.0 — Native Agentic Application Platform**

**The native platform for agentic applications. Powered by Chromata.**

Built for developers. Engineered for enterprise.

Chromata is the scalable native agent harness at the foundation of Cuttlely 2.0.0 and later. Cuttlely 1.8.0 and earlier use the Hermes Agent Runtime in the [cuttlely-hermes](https://github.com/cuttlely/cuttlely-hermes) repository. Chromata coordinates models, specialists, tools and durable conversation state through the Cuttlely server. [Architecture and deployment boundary](./docs/reference/chromata-architecture.md).

## Self-host in one command

With Node.js **20 or newer** and **Docker installed and running**:

```bash
npx cuttlely@latest start
```

Open [http://localhost:43117](http://localhost:43117). The npm CLI launches the same-version Docker image. Data stays in the `cuttlely-data` volume at `/var/cuttlely` inside the container. Run `npx cuttlely@latest logs`, open the one-time setup link, and enter your name, email and password to create the first account. Stop with `npx cuttlely@latest stop`; run the same `start` command to resume with your saved data. For first-owner setup from a password hash (`hash-password > owner.hash`), see the setup guide below.

[Setup details and container alternative](./docs/how-to/self-host.md) · [Try the GRASP sales dashboard](./docs/how-to/grasp-sales-demo.md)

### Developer CLI preview

Run a flow, stream an answer or trace a Chromata Harness run from the terminal. Starting in 2.4, `cuttlely project setup --out studio` gives a coding agent editable examples, schemas and an agent guide. An authorized agent can [create a project from scratch](./docs/how-to/developer-cli.md#create-a-project-from-scratch) using approved models, tools and sources. The [project walkthrough](./docs/how-to/developer-cli.md#check-and-deploy-an-existing-project) covers approved models and data sources, draft checks, repair and verified deployment for existing private Chatflows, Harnesses and team Dashflows. A separate [Agentflow tutorial](./docs/how-to/developer-cli.md#verify-a-private-agentflow-separately) starts with a static Direct Reply.

Remote authoring needs a matching server and scoped keys. Publication requires PostgreSQL, a passing check and a separate release key. The published launcher above still targets the stable release.

**The Anatomy of Intelligence.**

_Specialized by design. United by Cuttlely._

**DESIGN · EXECUTE · VERIFY · UNDERSTAND · SCALE**

| Brand        | Product identity                    | Action     |
| ------------ | ----------------------------------- | ---------- |
| **CUTTLELY** | Native Agentic Application Platform | Unite      |
| **STUDIO**   | Agent Development Platform          | Design     |
| **CHROMATA** | Scalable Native Agent Harness       | Execute    |
| **ANCHOR**   | Trusted Intelligence Engine         | Verify     |
| **GRASP**    | Agentic Business Intelligence       | Understand |
| **SQWD**     | Managed Agent Infrastructure        | Scale      |

**United by Cuttlely. Powered by Chromata.**

Cuttlely unites interconnected lifecycle capabilities. Choose the capabilities your application needs and bring production feedback back into Studio. [Brand architecture and product availability](./docs/reference/brand-architecture.md). The command below installs the current stable release. Cuttlely is open source under Apache-2.0.

Cuttlely lets you build AI agent teams visually, and each agent gets only the context it needs, so you see what every run uses and costs before you publish. Replay real questions on Live and a draft, side by side, before anything changes.

```bash
npx cuttlely start
```

Node 20+ and Docker

[Get started in 10 minutes](https://cuttlely.com/quickstart/) · [Star on GitHub](https://github.com/cuttlely/cuttlely) · [Already have flows? Bring them over](https://cuttlely.com/flowise/)

**2.7.3 adds starter guides and videos, opt-in dashboard filters, and automatic PostgreSQL coordinator recovery.** Find short [task guides](./docs/how-to/README.md#task-guides), [first-run tutorials](./docs/how-to/README.md#tutorials) and [captioned walkthroughs](./docs/how-to/README.md#video-walkthroughs), also available from **Help → Tutorials**. Grouped navigation, separate setup instructions, searchable node suggestions and working canvas examples make it easier to start. SQL datasets and Query Lab explain table access and next steps, and Dashflows adds dashboard templates and simpler card settings. After losing its PostgreSQL coordinator connection, Cuttlely [restarts when the database is reachable](./docs/how-to/postgres-side-stores.md#coordinator-connection-health). Signed-in team readers can [change permitted filters](./docs/reference/dashflows.md#let-readers-change-filters) while public links stay frozen. Search tested sources and enter exact parameters with [schema-aware card controls](./docs/reference/dashflows.md#build-with-a-wizard-a-visual-measure-or-sql). [Review GitHub copy clashes](./docs/how-to/versioning.md#review-version-file-changes) before resuming Version History copying. Run the [self-serve renewal evaluation](./docs/how-to/enterprise-evaluation.md) and review [capability maturity](./docs/reference/capability-maturity.md). The [model catalog](./docs/reference/model-list.md) adds Claude Opus 5.6 and Sonnet 5.6, refreshed OpenRouter prices and adaptive thinking support. [Other fixes and security updates](./CHANGELOG.md) cover Vertex AI global endpoints and four dependencies.

**2.7.2 expands Query Lab and dashboard lifecycle controls.** [Connect BigQuery or Databricks](./docs/how-to/query-lab.md#connect-snowflake-salesforce-bigquery-or-databricks) in Query Lab; live BigQuery and Databricks checks are outstanding. Query Lab is easier to find and explains mapping, scopes and saving. [Archive, restore or permanently delete an archived dashboard](./docs/how-to/dashflows.md#archive-restore-and-permanently-delete-a-dashboard) in Studio or the [CLI](./docs/how-to/developer-cli.md#archive-restore-and-delete-a-dashboard). Open [Schedule in Settings on a saved harness canvas](./docs/how-to/harnesses.md#run-it-on-a-schedule). Bulk [Test pinned queries](./docs/how-to/pinned-queries.md#testing-all-pinned-queries-in-a-harness) can ask the saved Harness Prime model for missing sample dates, numbers and booleans before testing against PostgreSQL.

**2.7.1 turns a PostgreSQL connection into a guided dashboard.** Choose a table, preview a count or sum and save a [private Dashflow](./docs/how-to/dashflows.md#build-from-postgresql). Set one [Query Lab assistant per workspace](./docs/how-to/server-settings.md#query-lab-assistant) as the workspace model choice. Specialist scopes stay the relations a specialist may read. You can also browse tables without AI.

**2.7.0 brings approved metrics and result checks to Query Lab.** Define what counts as revenue, test a saved PostgreSQL query against known orders and trace the number in a private dashboard. Specialists can also read selected Snowflake tables and Salesforce objects. [Try the three-order tutorial](./docs/how-to/query-lab.md#test-a-revenue-total) · [Review contracts with the CLI](./docs/how-to/developer-cli.md#review-a-query-lab-contract-in-git).

**2.6.0 adds Query Lab and bulk Test pinned queries.** In Harness Studio, opt in to Query Lab to inspect a live PostgreSQL catalog, map tables and views to each specialist, and request bounded model suggestions before you apply and save. Test every untested pinned query in one run, then use the cleaned Saved queries palette in Dashflows. [Query Lab](./docs/how-to/query-lab.md) · [Pinned queries](./docs/how-to/pinned-queries.md) · [Dashflows](./docs/how-to/dashflows.md).

**2.5.7 adds the Saved queries palette and edit-in-place inspector in Dashflows.** Browse tested harness queries with scaled mini-previews, instant full-catalog search, ready-first ordering, and a resizable, expandable Components rail, then drag or click to place and customize pre-bound cards directly in Visual Studio. [Dashflows](./docs/how-to/dashflows.md).

**2.5.6 adds summary-to-detail card drilldown in Dashflows.** Click a summary bar, donut, trend, stacked or table card to inspect matching rows from a detail table card on the same dashboard, plus the December 21 model catalog refresh. See [Dashflows](./docs/how-to/dashflows.md).

**2.5.5 opens published dashboards and public dashboard links in Reading view.** In Reading view, donut legends show every slice without scrolling, and trendline charts are taller. See [Dashflows](./docs/how-to/dashflows.md).

**2.5.4 lets you protect public chatflows and website embeds with a password.** Dashflows can hold 72 cards across 24 pages, with search and filters across tables and [related dashboard links](./docs/how-to/dashflows.md).

**2.5.3 lets you protect public Dashflow links with a password.** Visitors unlock the link with the password, and source tables show 100 rows per page with [Previous and Next](./docs/how-to/dashflows.md#public-dashboard-links).

**2.5.2 lets operators review missing GitHub copies.** [Recover missing flow files](./docs/how-to/versioning.md#review-missing-github-files) while internal version history keeps working.

**2.5.1 checks linked Harnesses before you select projects for CLI sign-in.** [Connect a coding agent](./docs/how-to/cli-coding-agents.md) and review eligible projects in your workspace.

**2.5.0 lets you sign in to the CLI with your Studio account.** [Connect your terminal](./docs/how-to/connect-cli.md), select a workspace and approve individual projects. Start with read access and allow draft edits when needed.

**2.4.0 brings agent teams, chats and dashboards to the CLI.** [Try the CLI primer](./docs/how-to/cli-primer.md) to edit JSON, check your work locally and create a private draft with a scoped key.

**2.3.1 shows full currency amounts in Grasp evidence.** Keep compact figures on cards and inspect the amount down to the cent. Choose **Display formatting** to adjust a field without running the query again.

**2.3.0 turns Grasp dashboards into meeting briefs.** Start with renewal risk, churn or action items. Check the evidence behind each figure and copy your notes.

**2.2.1 fixes the Grasp evidence panel.** Open a chart’s calculation and check the source rows without leaving the canvas.

**2.2.0 brings a visual canvas to Grasp.** Drag a chart onto the dashboard and ask a question. Check the numbers, undo changes and choose who can see the result.

**2.1.5 fixes the Dashflows add-card loop.** Describe a chart once, preview it against approved data and add it to your dashboard.

**2.1.4 adds guided churn and renewal reports and a redesigned workspace.** Find the tools for each task, check service health in SQWD and recover interrupted dashboard saves.

**2.1.3 brings spreadsheet dashboards and guided renewal reviews to Grasp.** Start with a question or import a file. Inspect the deals behind a risk signal and revise the dashboard in plain language. [Try the tutorials](./docs/how-to/dashflows-tutorials.md).

**2.1.2 improves Grasp authoring and idle memory use.** Choose a harness to describe a dashboard, or drop a card on the canvas and describe what it should show. Native servers skip the Hermes warm-up, and operators can set a server memory target. [Dashflows tutorials](./docs/how-to/dashflows-tutorials.md) · [Server settings](./docs/how-to/server-settings.md).

**2.1.1 fixes in-place restarts and the documented first-owner setup.** A stopped Docker container or `npx cuttlely` install starts again without crash-looping, and `hash-password > owner.hash` writes only the hash. It also adds SQWD Server Metrics and a Box connector, and updates glob, minimatch and the MongoDB driver for security advisories. [Changelog](./CHANGELOG.md).

**2.1.0 expands Grasp with visual dashboards, tested SQL datasets and AI-assisted design.** Build, edit and publish team dashboards with inspectable evidence. [Dashflows tutorials](./docs/how-to/dashflows-tutorials.md).

**2.0.4 corrects harness run status when a verified report is delivered and its optional interpretation has no supporting evidence.** It also updates dependencies and Gmail MIME encoding. [Changelog](./CHANGELOG.md).

**2.0.3 adds an opt-in workspace layout and manual import verification for missing samples.** Switch layouts from the account menu or Appearance. [Import and verify](./docs/how-to/import-verify.md#approve-queries-without-samples).

**2.0.2 restores native PDF, PowerPoint, Word, Excel, CSV and PNG authoring with bundled isolated renderers.** Standard deployments use on-demand native role checks. Standard images also include isolated general Python and Bash execution using saved role permissions, without per-role worker enrollment. [Configuration and limits](./docs/reference/kraken-native-runtime.md#create-downloadable-documents-and-images) · [Mixed-team checks](./docs/reference/kraken-native-runtime.md#trying-a-mixed-team-on-demand) · [Python and shell](./docs/reference/kraken-native-runtime.md#run-saved-shell-and-python-workloads-offline).

**2.0.1 restores CSV downloads from background agent runs that use native numeric code.** [Upgrade guide](./docs/upgrading.md#upgrading-to-201).

**2.0.0 brings native agent execution to Cuttlely through CHROMATA.** [Upgrade guide](./docs/upgrading.md#upgrading-to-200).

**1.8.0 lets instance operators stop jobs and follow PostgreSQL storage upgrade progress.** [Upgrade guide](./docs/upgrading.md#upgrading-to-180).

**1.7.17 restores saved agent chats, runtime settings and memory notes from PostgreSQL when a container is replaced.** [Upgrade guide](./docs/upgrading.md#upgrading-to-1717).

**1.7.16 fixes a PostgreSQL storage migration warning for unmodified bundled skills.** [Upgrade guide](./docs/upgrading.md#upgrading-to-1716).

**1.7.15 can recover your installation on empty application disks using PostgreSQL, with an optional S3-compatible bucket for uploaded files. Back up existing installations before migrating.** [Upgrade and disk requirements](./docs/upgrading.md#upgrading-to-1715).

**1.7.14 adds staged installation-key rotation and durable operator settings.** Tune the Analyst SQL attempt limit and keep simultaneous pipeline stop and resume operations consistent. [Upgrade guide](./docs/upgrading.md#upgrading-to-1714).

**1.7.13 lets a chief delegate directly to specialists in agent mode.** Router mode stays the default. Try chats reuse a profile per flow and owner, and supervised installations apply saved runtime limits once work is idle. [Agent mode](./docs/how-to/harness-agent-mode.md) · [Upgrade guide](./docs/upgrading.md#upgrading-to-1713).

**1.7.12 connects roster over the stdio framing the agent runtime uses.** Roster had never connected since 1.0. Boot is about 60 seconds faster per mixed-model harness (about 2 minutes with two), and the chief's `run_specialist` tool now registers. Router traffic is unchanged. Starting, resuming, pausing and cancelling ETL runs at the same moment no longer leaves a cancelled or paused run running or starts a second run for one pipeline. [ETL](./docs/how-to/etl.md) · [Upgrade guide](./docs/upgrading.md#upgrading-to-1712).

**1.7.11 no longer deadlocks the agent runtime on a cold start.** The startup tool list is no longer refused while the runtime status is `restarting`, so the runtime can answer health and come up. Tool calls and chat completions are still refused until then. [#542](https://github.com/cuttlely/cuttlely/issues/542) · [Upgrade guide](./docs/upgrading.md#upgrading-to-1711).

**1.7.10 keeps the UI reachable during agent runtime recovery.** The image, Compose and Render health checks now probe `/api/v1/ping/live`; update custom gateway and load-balancer probes. [Health checks](./docs/how-to/reverse-proxy.md#health-checks) · [Upgrade guide](./docs/upgrading.md#upgrading-to-1710).

**1.7.9 traces standalone Harness chatflows in LangSmith.** Enable LangSmith in the chatflow’s Analytics settings; a Tool Agent wrapper is no longer required. [LangSmith tracing](./docs/reference/langsmith-tracing.md). ETL stays responsive during scans and resumes interrupted repository files. New local-password installations can create their first owner from host configuration. [ETL](./docs/how-to/etl.md) · [First owner](./docs/how-to/sign-in.md#from-host-configuration).

**1.7.7 fixes cancellation across agent-team chats.** Stopping one chat leaves other chats using the same specialist running. [Harnesses](./docs/how-to/harnesses.md).

**1.7.6 improves imported agent teams and local user administration.** **Import & verify** chooses safe date, calendar and numeric samples for saved queries, and you can test an unpublished harness before its first Publish. **User Management** adds password reset links, Disable/Reactivate controls and **View team access**. Pending invitations show their real status and their team role can be changed without inviting the person again. [Import and verify](./docs/how-to/import-verify.md) · [Manage users and teams](./docs/how-to/users-without-authkit.md). [Model cost estimates](./docs/reference/model-list.md) include the current Together AI Kimi K3 standard rates.

Release notes for **2.7.3**. Once published, pin image `2.7.3` or install `cuttlely@2.7.3`. [Latest published release](https://github.com/cuttlely/cuttlely/releases/latest) · [Changelog](./CHANGELOG.md).

**1.7.0 is a security-exception release. If you're upgrading from an earlier version, it needs action.** Back up the database, encryption key and settings, then read [operator onboarding and recovery](./docs/how-to/instance-operator.md) before you deploy, so you don't lock yourself out of browser administration. The full checklist, including the host-log claim, `CUTTLELY_INSTANCE_OPERATOR`, and access-key enforcement staying off by default, is in [Upgrade warnings](./docs/upgrading.md) (section "1.7.0 security-exception upgrade") and the [changelog](./CHANGELOG.md). The setup code creates only the first account, and only when local sign-in is already on at the host (Docker and `npx cuttlely start` turn this on by default). It cannot configure the service, and it does not designate the instance operator. [Sign in](./docs/how-to/sign-in.md) · [Your first 10 minutes](#your-first-10-minutes).

## Contents

-   [Watch a team resolve a complaint](#watch-a-team-resolve-a-complaint)
-   [Replay every change before it goes live](#replay-every-change-before-it-goes-live)
    -   [Drafts, tests, and version history](#drafts-tests-and-version-history)
-   [Made for real teams](#made-for-real-teams)
-   [Agent teams that power your apps](#agent-teams-that-power-your-apps)
-   [Use a team from your app](#use-a-team-from-your-app)
-   [Every flow an MCP server](#every-flow-an-mcp-server)
-   [Call a flow from IBM watsonx Orchestrate](#call-a-flow-from-ibm-watsonx-orchestrate)
-   [Small context, big answers](#small-context-big-answers)
-   [Tools your teams use](#tools-your-teams-use)
-   [Your first 10 minutes](#your-first-10-minutes)
-   [Guides](#guides)
-   [Bring your existing flows](#bring-your-existing-flows)
-   [Contributing](#contributing)
-   [About and credits](#about-and-credits)
-   [Contact](#contact)

## Watch a team resolve a complaint

<p align="center">
<a href="https://cuttlely.com/media/customer-care-demo.mp4?v=8ec56722"><img src="./website/public/media/customer-care-demo-poster.webp" alt="Watch the customer care team's narrated run. The title card shows the Cuttlely mascot waving beside the logo, the line Your applications deserve agents, the line The open-source agent platform for applications, and a Meet Cuttlely! button." width="880"></a>
<br>
<a href="https://cuttlely.com/media/customer-care-demo.mp4?v=8ec56722">Watch the narrated run (78 seconds, sound on)</a>
</p>

In this earlier recording, a customer writes in about a late order. A customer specialist reads the account, an operations specialist finds that the parcel never left the warehouse, and a policy specialist checks the written policy once operations is done, each with its own data and tools. Harness Prime writes the decision, the reply and the actions, with the evidence. [Try the demo](./docs/how-to/try-the-demo.md) opens the customer care team on your own model key. New demos use read-only playbooks for the sample facts.

## Replay every change before it goes live

<a id="ab-test-every-change-before-it-goes-live"></a>
<a id="test-every-change-before-it-goes-live"></a>
<a id="ship-changes-safely-draft-compare-publish-roll-back"></a>

Every edit saves to a draft while Live keeps serving your app. Compare, in the Publish dialog, asks real questions on Live and on the draft and marks each answer Same, Changed, or Error before you publish. Turn on the passing test set and Publish waits until the draft passes. Test with up to 100 question-and-answer pairs.

<p align="center">
<a href="https://cuttlely.com/media/products/testing.mp4?v=d1873063"><img src="./website/public/media/products/testing-poster.webp" alt="Watch the testing run. The title card shows the Cuttlely mascot holding a checklist clipboard and a magnifying glass beside the Cuttlely logo, the word Testing, and the line Compare, score, then publish." width="880"></a>
<br>
<a href="https://cuttlely.com/media/products/testing.mp4?v=d1873063">Watch the testing run (56 seconds, sound on)</a>
</p>

![Passing test set in the Bakery helper configuration. Require a passing test set before Publish is on, the dataset is Saturday hours, Pass at is 100, and Mentions rye and Short answer are ticked.](./docs/images/evaluations/publish-gate-settings.png)

[A/B test a change with Compare](./docs/how-to/ab-testing.md) walks through it. [Drafts, tests, and version history](#drafts-tests-and-version-history) lists what else is covered.

### Drafts, tests, and version history

-   **Drafts never touch Live.** On chatflows, agentflows, harnesses, and pipelines the canvas saves to a draft. The API, embeds, shared links, schedules, webhooks, a harness's external runs route, and a pipeline's scheduled runs keep serving Live until you publish. The canvas test chat runs your draft, including a harness canvas chat and Try it. **Preview** on a pipeline runs the draft and does not write to the store.
-   **Compare before you publish.** Recent questions run on Live and on the draft, and each answer is marked Same, Changed, or Error.
-   **Real answers become tests.** Add one answer with [Add to test set](./docs/how-to/tests-from-answers.md), or thumbs-up or thumbs-down answers from a time window, up to 500 new rows at a time.
-   **Score the draft.** Text, JSON, numeric and model evaluators give Pass, Fail or Error and a pass rate for Live and the draft. [Evaluations](./docs/how-to/evaluations.md)
-   **Publish waits for a pass.** The Passing test set gate is off until you turn it on, for a chatflow or an agentflow that starts from chat. Once on, Publish stays disabled until the current draft passes. [`cuttlely check --gate`](./docs/how-to/ci-gate.md) runs the same check in CI.
-   **Every version is kept.** Open an old version as your draft or roll Live back in one step, and promote from Dev to Prod, which goes Live only when its owner selects **Promote to Live**.
-   Chatflows, agentflows, harnesses and pipelines keep each saved version, with what changed and who changed it.
-   Dev and Prod connect to the same GitHub repository. Prod lists what Dev published, shows what would change and which credentials it needs, and can run the same side-by-side check. Each server keeps its own credentials; only their names travel.

The gate covers Publish of the current draft only. Roll back Live, Promote from Dev, and `PUT /api/v1/chatflows/:id` still change Live: [see which](./docs/how-to/versioning.md#require-a-passing-test-set-before-you-publish).

On a chatflow, an agentflow, or a harness, the Publish dialog can replay recent questions (4, 10, 25, 50, or 100; 4 is selected first), once on Live and once on your draft, and show both answers side by side with the tokens and time each one took. **Choose questions** hand-picks stored questions instead, still up to that admin cap. **Save as dataset** keeps the ticked questions, with blank expected answers to fill in on Datasets. An agentflow that starts from a form, a webhook, or a schedule replays that many recorded inputs instead. A pipeline lists what changed and does not run that check. The check never changes Live or your draft and leaves nothing in chat history. A flow with steps that post or write for real is skipped unless you choose to run it anyway. On a chatflow or a chat-started agentflow, under **Questions from**, choose **A dataset**, pick the evaluators, and turn on the passing test set. A harness can score a dataset for that run only, and a form, webhook, or schedule start cannot. **Admin** > **Server Settings** > **Testing and Limits** turns the Publish check on or off. That switch applies on the next check and does not change Publish.

![The Publish dialog for Bakery helper after a check: 1 of 4 answered differently, 3 of 4 answered the same. Tokens: Live 235, draft 235. Typical time: Live 0.1 s, draft 0.1 s. Estimated cost: Live no price, draft no price. What time do you open on Saturday? is marked Changed: Live says We open at 8 AM on Saturdays, and Draft says We open at 7 AM on Saturdays. Do you have gluten-free bread today? is marked Same: Live and Draft both say No, we bake gluten-free bread only on Tuesdays. Each answer shows its tokens, 0.1 s, and no price.](./docs/images/versioning/publish-check-results.png)

[Version history guide](./docs/how-to/versioning.md) · [Check recent questions before you publish](./docs/how-to/versioning.md#check-recent-questions-before-you-publish) · [Move a flow from Dev to Prod](./docs/how-to/versioning.md#move-a-flow-from-dev-to-prod)

## Made for real teams

Roles, separate teams, sign-in and an audit log, on a server you run.

-   [Roles and permissions](./docs/how-to/roles-and-permissions.md). Teams, the built-in roles, and the permission key for each page and route.
-   [Sign in](./docs/how-to/sign-in.md). Create the first account. A team can sign in with local users (`CUTTLELY_LOCAL_USERS`) and no AuthKit. AuthKit can be turned on later, and a verified email links to an existing local user.
-   [Users without AuthKit](./docs/how-to/users-without-authkit.md). Local users, invite and reset links, the built-in Owner, Admin, Builder, and Viewer roles, and sessions. An active owner or an Admin (`users:manage`) can cancel a pending invitation, including another pending owner invitation, and revoke its links. Removing an active or disabled person from the organization stays owner-only. Active owners stay read-only. An invited person joins only through their own one-time invite link, with or without AuthKit: [Invite people](./docs/how-to/sign-in.md#invite-people).
-   [Audit log](./docs/how-to/audit-log.md). Sign-in, lockout, invite, reset, role change, user disable, and settings changes.
-   [Server settings](./docs/how-to/server-settings.md). Host-designate an [instance operator](./docs/how-to/instance-operator.md) to change sign-in, the database, storage and other service-wide settings from **Admin**. Without a valid designation browser service administration is closed; host/CLI recovery remains available. **Agent runtime** > **Limits** > **Agent run time** sets the specialist wait: four minutes by default, 300 seconds for five minutes, or 0 for unlimited; save and restart to apply. A shorter **Turn time limit** still applies. The [time limits and caps](./docs/how-to/server-settings.md#time-limits-and-caps) show their source; saved agent team limits take precedence over the host and the default. The turn budget, model-call cap and Analyst query timeout apply on the next use. Other agent runtime time limits say **Restart to apply**. Runtime settings apply without a restart: Testing and Limits, security limits, invite and reset expiry, the SMTP host, port, secure flag, and user, `SENDER_EMAIL`, invite delivery, the settings-history cap, and `CUTTLELY_AUDIT_RETENTION_DAYS`. Env-only values, including secrets, `PORT`, the data folder, and the SMTP password, show only Set or Not set. The list is [Startup options](./docs/reference/startup-options.md).

## Agent teams that power your apps

Give your app a team instead of a single prompt. An agent team is a lead agent with specialists. In Cuttlely, an agent team is called a harness. The lead, Harness Prime, reads the question, splits it into parts, sends each part to the right specialist, and writes one answer. Each specialist can have its own model, tools, playbooks and data. A chatflow calls the whole team by name, so your app, a share link or a website embed can reach it. Your app sends the team a question through the API and gets back one researched answer, a chart or an action. [Harnesses guide](./docs/how-to/harnesses.md)

-   **The Analyst** is a specialist with its own database. It creates tables, adds rows and answers questions about them with the real numbers, and it never reads Cuttlely's own tables. Long results come back in pages. A harness can have several analysts, each with its own database, and Harness Prime sends each question to the one that fits. Analyst storage is Auto when `CUTTLELY_ANALYST` is unset. [Analyst guide](./docs/how-to/analyst.md)

![The canvas chat after the database question, in the dark theme. The Run card says Harness Prime sent work to analyst, and the analyst row shows done, OpenAI gpt-5.6-luna, 3 tools. The answer is a table with title and status: draft agenda open, and send invites open.](./docs/images/harnesses/canvas-chat-analyst.png)

## Use a team from your app

Put the team behind a chatflow with one **Harness** card and publish it. With [access-key enforcement enabled](./docs/reference/access-keys.md), create a principal in **Access Keys** and grant that chatflow plus its referenced Harness, with `predict` and `harness:run` scopes. Set the flow private in **API Endpoint**. New keys start with no resource grants. Your app sends a question and gets the team's answer back. Here is a real call to a small bakery team with two specialists, `baker` and `orders`:

```bash
curl -s http://localhost:43117/api/v1/prediction/<chatflow-id> \
  -H "Authorization: Bearer $CUTTLELY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"question": "How much are two croissants and a sourdough loaf, and can I pick them up on Monday?"}' \
  | jq '{text, agents: [.agents[] | {name, task}]}'
```

```json
{
    "text": "Two croissants and a sourdough loaf cost $14.00. However, you cannot pick them up on Monday because the bakery is closed; pick up is possible Tuesday to Sunday from 7:00 to 15:00.",
    "agents": [
        {
            "name": "baker",
            "task": "How much are two croissants and a sourdough loaf?"
        },
        {
            "name": "orders",
            "task": "Can I pick up two croissants and a sourdough loaf on Monday?"
        }
    ]
}
```

Harness Prime split the question: `baker` priced the order and `orders` checked the pickup day. The full response also has the tokens, the timings, the sources and any images the team made. The [API guide](./docs/api.md) covers the rest: API keys, streaming, conversation memory, file uploads, errors, and a runnable example web app that keeps your key on your server. For a long turn, the same key can start the run in the background with `POST /api/v1/harnesses/<name>/runs/async` and fetch the answer later, and a harness can also run on a cron schedule: [Run it from your app with an API key](./docs/how-to/harnesses.md#run-it-from-your-app-with-an-api-key), [Run it on a schedule](./docs/how-to/harnesses.md#run-it-on-a-schedule). Reference: [Prediction API for harnesses](./docs/how-to/harnesses.md#prediction-api) and [Call the harness from a chatflow](./docs/how-to/harnesses.md#call-the-harness-from-a-chatflow).

**Access Keys** is one workspace list for SDK/Settings keys and per-flow API keys. With `INBOUND_ACCESS_V2=on`, each key has its own expiry, requests-per-minute limit, daily/monthly UTC quotas, exact-origin and IP/CIDR allowlists, and resource/operation grants. Rotate with up to 24 hours of grace, revoke, and inspect prefixes, counters and audit events. Provider credentials and public share/embed links stay separate. Enforcement defaults to `off`: validate migration on a restored backup and check shadow decisions before enabling it. Existing keys keep their values without forced rotation. [Create and manage a key](./docs/how-to/access-keys.md). [Controls, rollout and current limits](./docs/reference/access-keys.md)

## Every flow an MCP server.

Other agents can call your Live flow over MCP. Your edits wait in a draft until you publish, and side-by-side replay shows what changed first.

-   **Off until you turn it on.** Turn on **MCP Server** for a flow to get a Streamable HTTP endpoint (`/api/v1/mcp/<flow id>`) and a bearer token.
-   **Live or published flows only, each flow is one tool call.** Calls run the published version, never the draft, and a call keeps no memory of earlier calls. The flow's Rate Limit applies, and request bodies over 1 MB are refused.
-   **MCP clients via mcp-remote.** A client that starts MCP servers as local commands connects with `npx mcp-remote $CUTTLELY_URL/api/v1/mcp/<flow id> --header "Authorization: Bearer <MCP token>"`. [Connect with mcp-remote](./docs/api.md#connect-with-mcp-remote)

[MCP endpoint reference](./docs/api.md#mcp-endpoint)

## Call a flow from IBM watsonx Orchestrate

Register a published chatflow as an external agent, and an Orchestrate native agent hands it questions as a collaborator. The flow must be private and accept a key with prediction access; enforcement off uses its legacy binding. A documented path also imports a flow as a remote MCP toolkit. [Call a chatflow from Orchestrate](./docs/how-to/orchestrate.md) · [Use a chatflow as an Orchestrate toolkit](./docs/how-to/orchestrate-mcp.md)

## Small context, big answers

Long chats, big tables and long rule books don't have to mean long prompts. Each agent sees only what its job needs, and every run shows the tokens it used.

-   **Each specialist gets its own job.** A common pattern hands every agent the whole chat. Harness Prime writes each specialist a task that stands on its own, with a short recap of the recent turns.
-   **Data stays in the database.** A common pattern pastes query results into the prompt. The analyst hands back one page of rows. Say "show more" for the next page. Earlier pages stay out of the next prompt.
-   **Only the tables you tick.** A common pattern pastes the whole database schema into the prompt. On a database connected by URL, tick tables and views in **Tables and views** on the PostgreSQL MCP node, and the analyst's prompt gets one line for each, with its column names. A `describe` tool returns one table's columns, keys and sample text values when the analyst needs them. In our internal benchmarks, on a made-up bakery database, ticking 6 of 20 tables and views took the analyst's prompt from 2,562 to 663 tokens. Rerun it with `scripts/analyst-schema-tokens.mjs`. A **Rules** box under the list holds your own instructions for that analyst, up to 2,000 characters, such as which view answers which question. Rules guide the model; they cannot widen the ticked tables or allow writes. [Write your own rules](./docs/how-to/analyst.md#write-your-own-rules).
-   **Rules load when they're needed.** A common pattern puts every instruction in one giant system prompt. Long rules go in playbooks. A specialist opens one only when a question needs it.
-   **Short handoffs.** A common pattern pastes whole documents into the prompt that writes the final answer. Harness Prime reads a capped part of each specialist's answer, with the source names and a short snippet. The documents go back to your app in the response.
-   **See every token.** The run card shows input and output tokens, cached tokens when the model reports them, and the time each step took. The API response carries the same numbers. The Publish check shows Live and the draft side by side with the tokens and time each one used.

[How Cuttlely keeps context small](./docs/how-to/context-and-tokens.md)

## Tools your teams use

### Knowledge pipelines (ETL): answers from your own data

Load files, a CSV or a code repository, clean and split them, embed them and store them for search. A run only embeds what changed, can run on a schedule, and local embeddings work with no provider key. Teams and chatflows search the result with the **ETL Retriever**. [ETL guide](./docs/how-to/etl.md)

![Outdoor Catalog after a run. The run card says succeeded, with 33 embedded and 0 errors.](./docs/images/etl/etl-run-done.png)

### Chatflows: one assistant you can ship

A chat model, the agent or chain that answers, memory and tools, on one canvas. Each chatflow gets a prediction API, an embed for your website and a shareable link, and a chatflow with a **Harness** card puts a whole team behind them. [Canvas guide](./docs/how-to/canvas.md)

![The same chatflow after the first save, in the dark theme. The header reads Draft, not live yet. The test chat is open on the right: What is 18 times 24? is answered with a calculator chip and 18 times 24 is 432.](./docs/images/canvas/build-with-ai-chat.png)

### Agentflows: step-by-step workflows

Workflows that run step by step and can start from a chat message, a form, a webhook or a schedule. Selecting a card opens its settings in a side panel. [Canvas guide](./docs/how-to/canvas.md#workflows)

![The Bakery greeting workflow in the dark theme. Start connects to Reply. The Reply card is selected, and its Message field, reading Welcome to the bakery! Ask me about today's bread., is in a side panel docked on the right of the canvas.](./docs/images/canvas/canvas-workflow-panel.png)

### Built in everywhere

-   **Build with AI on every canvas.** Describe a team, an assistant, a pipeline or a workflow, and a first version lands on the canvas. Every part and connection is checked first. The building model is one of your own credentials. [Build a team](./docs/how-to/harnesses.md#build-a-team-with-ai), [a chatflow](./docs/how-to/canvas.md#build-a-chatflow-with-ai), [a pipeline](./docs/how-to/etl.md#build-a-pipeline-with-ai)
-   **An agent runtime in the box.** Specialists run in an agent runtime that ships with Cuttlely and starts with it, on the same server. There is nothing extra to install or host. [Harnesses guide](./docs/how-to/harnesses.md#agent-runtime-health)

## Your first 10 minutes

<a id="chat-with-a-team-in-minutes"></a>

The [Grasp visual canvas](./docs/how-to/dashflows.md#design-on-the-canvas) opens with a question box and chart library. Dashflows is on by default. An administrator manages it under **Server Settings → Advanced**. An existing explicit off setting stays off.

You need Docker, one model key, and a read-only PostgreSQL connection for the practice dataset. The model steps use OpenAI. Any chat model provider listed under **Credentials** works the same way. Without PostgreSQL yet, step 5 opens the made-up customer care team. That path needs only the model key. You do not need to write code.

1. Get Cuttlely and start it:

    ```bash
    git clone https://github.com/cuttlely/cuttlely.git
    cd cuttlely
    docker compose up -d
    ```

    Compose pulls the published Cuttlely image. If it cannot pull it, Compose builds the image from your checkout instead, which takes several minutes the first time, and each long build step says which of four it is. `docker compose ps` shows `(health: starting)` until Cuttlely is ready, then `(healthy)`. Opening [http://localhost:43117](http://localhost:43117) early shows a **Cuttlely is starting** page that opens Cuttlely by itself.

    With Node 20+ and Docker you can skip the clone: `npx cuttlely start` pulls the image and runs it:

    ```bash
    npx cuttlely start
    ```

    That pulls `ghcr.io/cuttlely/cuttlely` and opens [http://localhost:43117](http://localhost:43117) when it is ready. [Install with npm](./docs/how-to/docker.md#install-with-npm) has `stop`, `status`, `logs` and `upgrade`.

    No Docker? [Build from source](./docs/how-to/from-source.md) with Node 24 (`.nvmrc` pins 24.15.0). Native macOS and Windows source installs cannot save or compile agent profiles. Run Cuttlely with Docker there.

2. When it is up, the server prints a ready block with a one-time setup link and a setup code. That code creates only the first account, and only when local sign-in is already on at the host. Docker and `npx cuttlely start` turn this on by default. Show the code with:

    ```bash
    docker compose logs cuttlely | grep "Setup code"
    ```

    Started with `npx cuttlely start`? Run `npx cuttlely logs` instead. Times in the server log, including the setup code expiry, are in UTC.

    Nothing yet? It is still starting. Run the command again in a few seconds. `npx cuttlely logs` shows the boot log when you need to see why (Compose: `docker compose logs cuttlely`). If sign-in is not on at the host, see [Sign in](./docs/how-to/sign-in.md).

3. Open the link and create your account. The password needs at least 8 characters, including a lowercase letter, an uppercase letter, a digit and a special character. You are signed in and land on **Chatflows**. This creates only that first account; it does not designate the instance operator. Claiming the operator is a later, separate step: [Designate the instance operator](./docs/how-to/instance-operator.md).
4. Open **Grasp → Open Dashflows**. [Check a renewal dashboard](./docs/how-to/dashflows-tutorials.md#check-the-renewal-total) with a workspace source, or [use a sample spreadsheet](./docs/how-to/dashflows-tutorials.md#try-the-sample-file). To reproduce the regional SQL example, follow the [five-deal exercise](./docs/how-to/dashflows-tutorials.md#prepare-the-practice-dataset).
5. To try an agent team without PostgreSQL, find **Try the demo** on the empty **Chatflows** page or the empty **Harness · Agent Team** page. Pick a saved **Model key** or select **Add a model key**, choose **OpenAI API**, name the credential, paste the key and select **Add**. The key is stored encrypted. Select **Try the demo**, then choose the first starter question about a late espresso machine. Harness Prime asks customer and operations to investigate in parallel, then passes the parcel scans to policy. Check the decision, reply, actions and evidence. New demos use read-only playbooks with fictional data and need no Python grant. The screenshot shows an earlier run. [Try the demo](./docs/how-to/try-the-demo.md) covers both the customer care team and the bakery quickstart.

    ![The customer care team's chat after the first starter question. The run card says Harness Prime sent work to customer, operations and policy, each done, and the decision says the delay is Larkfield Home's fault, with a shipping refund, an Express reship arriving 2026-10-08, a recall, a store credit and a call from the Customer Care Lead.](./docs/images/try-the-demo/customer-care-run.png)

6. Build your own team: open **Harness · Agent Team**, select **New agent team**, then **Build with AI** (the sparkle button). Your model and key are already picked under **Chat model that builds**. Pick one of the examples and select **Build**, then open the chat and select a starter question.
7. Next time, sign in at [http://localhost:43117/signin](http://localhost:43117/signin) with **Sign in**.

Next: [put a pipeline behind your team](./docs/how-to/etl.md), [give a specialist its own tables](./docs/how-to/analyst.md), or [publish a chatflow](./docs/how-to/canvas.md#build-a-chatflow-with-ai). Docker settings, volumes and upgrades are in [Docker](./docs/how-to/docker.md). To change the code, use [Build from source and run the dev server](./docs/how-to/from-source.md).

## Guides

-   [Docker](./docs/how-to/docker.md). Install and run Cuttlely in one container on SQLite. `npx cuttlely` starts the same image.
-   [Build from source and run the dev server](./docs/how-to/from-source.md). Build Cuttlely yourself, run it, and change the code with live reload.
-   [Harnesses](./docs/how-to/harnesses.md). Build an agent team, try it, and call it from a chatflow.
-   Move a 1.8.0 or earlier installation onto CHROMATA. Those releases use the Hermes Agent Runtime. Cuttlely 2.0.0 and later already use CHROMATA. [CHROMATA compatibility guide](./docs/reference/kraken-native-runtime.md).
-   [Context and tokens](./docs/how-to/context-and-tokens.md). How a team keeps each prompt to the job in front of it, and where a run shows the tokens it used.
-   [Analyst mode](./docs/how-to/analyst.md). Give a specialist its own database.
-   [ETL](./docs/how-to/etl.md). Load, embed and search your own data.
-   [Canvas cards](./docs/how-to/canvas.md). Chatflows, agentflows and Build with AI.
-   [Version history](./docs/how-to/versioning.md). Drafts, the Publish check, restore and Dev to Prod.
-   [Evaluations](./docs/how-to/evaluations.md). Build a test set, score answers, and keep Publish waiting for a pass.
-   [Turn real answers into tests](./docs/how-to/tests-from-answers.md). Save one rated answer, or a window of them, as rows in a test set.
-   [Fail a build when answers change](./docs/how-to/ci-gate.md). Run the Publish check from a pipeline with `cuttlely check`.
-   [Share and embed a chat](./docs/how-to/share-and-embed.md). A public link or a chat on your website, served by your Cuttlely server.
-   [Use the API in your own web app](./docs/api.md). Call your flows from your own site or app, with a runnable example.
-   [Render](./docs/how-to/render.md). A hosted install with Postgres.

Full documentation, including running from source and the API reference: [docs/README.md](./docs/README.md).

## Bring your existing flows

Have flows from another tool? On **Chatflows**, the **Import** menu checks an export and opens it on the right canvas, one flow at a time. You pick your credentials again. What carries over, and what is not supported yet: [Bring your existing flows](./docs/bring-your-flows.md).

## Contributing

[CONTRIBUTING.md](./CONTRIBUTING.md) and [Build from source and run the dev server](./docs/how-to/from-source.md). Run `pnpm verify --quick` and focused tests on Node 24 before pushing. Ready code PRs require full verification. See the [merge checks and Markdown shortcut](./CONTRIBUTING.md#verify-before-a-pull-request). Security reports go to [SECURITY.md](./SECURITY.md). The module boundary map is in [ARCHITECTURE.md](./ARCHITECTURE.md).

## About and credits

Cuttlely is open source under Apache 2.0. What changed in each release is in the [changelog](./CHANGELOG.md), and which versions get fixes is in [Releases and support](./docs/releases.md). 1.3.1 carries two security fixes for versions up to 1.3.0: [GHSA-2v98-33pc-jj6f](https://github.com/cuttlely/cuttlely/security/advisories/GHSA-2v98-33pc-jj6f) and [GHSA-4p9j-8j59-gwr7](https://github.com/cuttlely/cuttlely/security/advisories/GHSA-4p9j-8j59-gwr7). The license text is in [LICENSE.md](./LICENSE.md), and attribution is in [NOTICE](./NOTICE).

Cuttlely includes open-source work from Flowise and React Flow. [CREDITS.md](./CREDITS.md) lists each project with its license and link.

## Contact

Questions, partnerships or press: [info@cuttlely.com](mailto:info@cuttlely.com). Bugs and feature ideas go to [issues](https://github.com/cuttlely/cuttlely/issues), and vulnerabilities go through [SECURITY.md](./SECURITY.md).
