# Changelog

This file records every notable change to Cuttlely. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and Cuttlely uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html). [Releases and support](./docs/releases.md) explains what counts as a breaking change and which versions get fixes.

## [Unreleased]

### Changed

-   [Verification](./CONTRIBUTING.md#verify-before-a-pull-request) now retries a failed step once only if it detects a clock jump during that attempt. All verification modes fail if HEAD changes during the run.

-   Updated the [PostgreSQL storage guide](./docs/how-to/postgres-side-stores.md#resume-an-interrupted-first-startup) to explain that the pending marker can disappear after a restart while an upgrade is paused. The guide directs operators to confirm that PostgreSQL storage is active in Server Settings before starting workers (#927).

### Fixed

-   With PostgreSQL harness storage outside BullMQ queue mode, startup now fails a queued inline request when its web process has lost its coordinator lease. The request cannot run later, and the chat can accept a new turn (part of #907).

-   When a service manager stops both the supervisor and the server after a direct PostgreSQL start, Cuttlely now lets open requests finish and exits normally. A second stop through the supervisor still ends the server immediately (#909).

-   Outside BullMQ queue mode, PostgreSQL startup recovery now checks the recorded process’s advisory lease on its reserved coordinator session. If the lease is gone, startup fails running agent team jobs and releases only their turns, terminates active direct Agentflow executions and fails running direct schedule occurrences. It never replays work or changes schedules. Ownerless rows, document loaders and other storage drivers remain outside this fix (part of #907).

-   If a new PostgreSQL installation stops during its first storage setup, Cuttlely retries on restart or stops for operator review. It no longer opens local SQLite side stores after the interruption (#906).

### Security

-   Schedules now reject cron expressions longer than 256 characters with the message "Cron expression must be 256 characters or fewer". In BullMQ queue mode, a stored schedule whose expression is longer than that is skipped at startup with a warning instead of being registered. This removes an input that could exhaust server memory in cron-parser; the cron-parser advisory stays open until the BullMQ upgrade.

## [2.7.3] - 2026-12-30

### Added

-   [First-run tutorials](./docs/how-to/README.md#tutorials) cover first sign-in, a sample Agent Team, Query Lab with the bakery sample, a Dashflow from sample sales and a tour of the New UI (#893).

-   Captioned onboarding and walkthrough videos are embedded in the [task guides](./docs/how-to/README.md#video-walkthroughs). The in-app **Help → Tutorials** link opens the video index (#894).

-   Opt-in interactive Dashflows for signed-in team publications: typed dashboard and card filters, inclusive date ranges, temporary reader selections, explicit freshness and refresh controls, prior-result labels and displayed-result evidence. Published rows keep their default labels through unavailable responses, failed updates and republish conflicts. Invalid text or number drafts preserve submitted updates. Cancel and Escape discard unapplied edits while preserving the last applied selection and active updates. Each manual Apply closes evidence for the previous result. Builders can test filters and save server-resolved defaults before refreshing and republishing. Publications remain frozen by default, public links remain frozen, and CSV export reflects the published snapshot (#663).

-   Dashflows adds a searchable tested-source picker, schema-aware field and parameter controls, exact-number JSON checks and Advanced nested-row settings in both card editors. Visual Studio stages Data-tab changes until validation succeeds, supports discarding incomplete edits and resumes autosave on the next edit after a failed save. Source validation uses current eligible metadata, including private-upload column metadata (#659).

-   Self-serve enterprise renewal evaluation runner, synthetic PostgreSQL fixtures and guide with reference contract checks and traceable dashboard evidence.
-   Capability maturity reference with CI coverage, preview live-check limits and operational practices, linked from Enterprise, Platform, releases and the docs index.
-   Clearer navigation groups, area descriptions, Help links and next steps for empty pages; separate setup-code instructions. Starter examples are visible and support direct template links. The Chatflows examples start on OpenAI and fill in a single matching key. If you have no OpenAI key, they can switch to another supported provider you have a key for. The supported providers are OpenAI, Anthropic, xAI, Google Gemini, Mistral, Groq, DeepSeek and OpenRouter. Tool and evaluation dialogs have Cancel and close controls (#890, #891, #896, #898).

### Changed

-   [Start here](./docs/how-to/README.md) offers short task guides for Agent Teams, Analyst nodes, Query Lab and Dashflows. Technical details live in reference pages, and release highlights have their own page (#892).

-   The homepage adds a three-step walkthrough of connecting data, asking a scoped agent team a question and verifying its answer. The Enterprise page explains runtime enforcement, advisory checks and operating limits (#863).

-   Dashflows simplifies the card settings dialog, card wizard, start screen, Shape dialog and toolbar tooltips, keeps multiple empty chart boxes on the canvas during editing, and places new cards without overlap. One-click dashboard templates include Executive KPI overview, Sales and revenue breakdown, and Operations table and trends. With a ready dataset, **Fill this dashboard** saves the cards it verifies in one undo step and leaves boxes that need input open. Template layouts also carry into spreadsheet and sample-data dashboards (#887, #888, #895, #897).

-   Refresh the bundled model catalog for December 28, 2026: add Claude Opus 5.6 and Claude Sonnet 5.6 to the Anthropic, Amazon Bedrock, Vertex AI, OpenRouter and CometAPI lists, update the OpenRouter prices for `deepseek/deepseek-v4.1-flash`, `deepseek/deepseek-v4-pro-0813`, `moonshotai/kimi-k3` and `z-ai/glm-5.3` to the public OpenRouter model API, and show Adaptive Thinking for Claude Opus 5.6, Claude Sonnet 5.6 and Claude Fable 5.2 in the Anthropic chat node. Always-on thinking models (Claude Fable 5, Fable 5.1, Fable 5.2, Opus 5.5, Opus 5.6, Sonnet 5.5 and Sonnet 5.6) use adaptive thinking by default and ignore saved manual thinking budgets; explicit effort still requires Adaptive Thinking to be enabled.

### Fixed

-   Cuttlely restarts automatically after losing the PostgreSQL storage coordinator connection. Interrupted work follows the same recovery path as after a crash and restart.
-   ETL search suggestions find matching nodes. Postgres shows **Block all tables** in settings, including Custom Assistant tools. On the top-level Chatflow and Agentflow canvas, cards keep free drop points in both canvas looks, and sticky notes avoid overlapping nearby cards. Query Lab uses the current saved-table action names. Dashboard Back and **+ New dashboard** stay in the app after autosave, and browser Back can reopen the saved dashboard. Starter cards explain when the provider can switch. Template notes list each model change as its own entry when there are multiple destinations.
-   Add searchable node suggestions, clearer Postgres settings in both card looks, dismissible canvas starter guides with working examples, readable Query Lab setup guidance and open-space node placement (#886, #889). New harness Postgres cards in Studio and `project init --catalog` now start with team SQL datasets off; the switch stays disabled until a saved connection and selected tables exist. Existing saved settings stay unchanged.
-   Vertex AI chat nodes with Region left blank use the global endpoint for newer Claude models, including custom model names. Older regional Claude models keep the provider default, and explicit Region selections take precedence.
-   Version History GitHub copying offers explicit review and comparison of proven version-file clashes, with final queued outcomes and overwrite acknowledgement before copying resumes (#774). Foreign files remain protected.
-   The SQL datasets page labels its agent team picker, explains how SQL datasets differ from Dashflows and Datasets, offers a way to connect a database or open an agent team when there is nothing to choose, and keeps **Back to Dashflows** available in every state. When pinned queries are off, it says how a server owner turns them on and lets saved versions be read without previewing or saving. Query Lab explains its steps once, uses plain labels, keeps the table selection buttons visible, shows one clear next step including **Connect database credential**, and adds **Cancel**, which undoes table changes applied but not saved and leaves Query Lab without a reload (#884, #885).

### Security

-   Update `mysql2` from 3.24.5 to 3.25.0 for [GHSA-f763-mv98-7rv9](https://github.com/advisories/GHSA-f763-mv98-7rv9).
-   Update `axios` from 1.20.0 to 1.22.0 for [GHSA-6746-99mh-37fc](https://github.com/advisories/GHSA-6746-99mh-37fc) and [GHSA-26pv-57r2-4g6r](https://github.com/advisories/GHSA-26pv-57r2-4g6r).
-   Update `papaparse` from 5.4.1 to 5.7.1 for [GHSA-2m3w-6mh6-8j3w](https://github.com/advisories/GHSA-2m3w-6mh6-8j3w).
-   Update `sanitize-html` from 2.18.1 to 2.18.2 for [GHSA-8g6g-w2rq-xcmc](https://github.com/advisories/GHSA-8g6g-w2rq-xcmc).

## [2.7.2] - 2026-12-24

### Added

-   Archive a dashboard, restore it, or permanently delete it after archive, from **My dashboards**, the open dashboard menu, or the CLI `project lifecycle`, `project archive`, `project restore` and `project delete` commands. Delete requires `--yes`. CLI delete needs the `project:delete` scope and an exact dashboard grant.
-   BigQuery Query Lab source with explicit project, dataset and location opt-in, an encrypted service-account credential, selected read-only projections and a scan-byte budget. Tests use mocks; a live BigQuery check is outstanding.
-   Databricks Query Lab source with explicit SQL warehouse, catalog and schema opt-in, an encrypted service-principal credential, bounded read-only projections, result chunks, timeout and best-effort cancellation. Catalog discovery omits tables with unsupported table or column names or unsupported table types, lists shallow clones as tables and converts 0-based metadata ordinals to 1-based catalog ordinals. Unity Catalog `BAD_REQUEST` denials with a leading `[INSUFFICIENT_PERMISSIONS]` marker return an explicit permission error. Empty result fields and validated chunk-link row offsets are accepted. Tests use mocks; a live Databricks check is outstanding.
-   A saved harness canvas offers **Schedule** in Settings. The dialog reuses the existing schedule controls and the saved harness name. A draft-only harness asks you to finish and publish first. Unsaved canvases and other canvas types do not show Schedule.
-   Bulk **Test pinned queries** can ask the saved Harness Prime model for missing sample dates, numbers, and booleans before testing against PostgreSQL.

### Changed

-   Query Lab is easier to find from the agent team list and a new harness. The workbench names the ordered path, explains mapping, scope, semantic contracts and **Inherited**, and says when a specialist or a save is still missing. An applied empty managed scope means the specialist may read nothing. An older unrestricted connection with no checked tables can still read every readable table until a managed selection is applied. Query Lab stays optional and off unless enabled.
-   Releases, upgrading notes and the homepage next-steps label name the current package version. Query Lab docs distinguish the workspace assistant model from specialist table scopes.
-   Release preparation adds the next releases notice and Upgrading to heading above the current ones, keeps the previous sections, and points the new notice at the matching upgrade heading.

### Fixed

-   A refused delete on an open archived dashboard keeps the confirmation dialog open and shows the server message inside it. Cancel stays available.
-   Agent team cards keep Query Lab and the other card actions above a long harness name, including on narrow cards.
-   Query Lab on the agent team list and a saved harness page stays closed for a viewer without update permission, and says that changing Query Lab needs update permission.
-   After Query Lab mapping changes are applied, save and publish guidance keeps Live clear. When Publish instantly is on, Save updates Live. Otherwise save the harness, then publish from the header so Live uses the saved tables. After a draft Save, step 4 asks to publish from the header so Live uses the saved tables. Dashflows can use those published tables only for an eligible PostgreSQL source after team-dataset approval. Snowflake and Salesforce cannot.

## [2.7.1] - 2026-12-24

### Added

-   Start a Dashflow from a PostgreSQL login or an approved team connection. Choose a count or sum, preview the breakdown and save a private draft with a total and supporting table.
-   Set a workspace assistant for Query Lab in Server Settings, or browse and scope tables without a model. Existing harness model selections stay in place.

### Fixed

-   A text-only request from a caller without a file identity can reach an analyst even when a different specialist needs an unavailable file sandbox. Managed files still require an authorized caller and a working sandbox.

## [2.7.0] - 2026-12-23

### Added

-   Query Lab leaves Beta and stays off by default. Give a metric an owner, define its calculation and grain, choose allowed joins and assign specialists. A model can propose a contract. Only a signed-in person can approve it. Each approved revision is preserved, and changes to source credentials or the catalog can mark it stale.
-   Harness owners can optionally compare saved PostgreSQL queries with an approved metric and join definition for each specialist. Authorized editors can also see advisory warnings for successful PostgreSQL reads in local draft chat.
-   Query Lab can run approved synthetic cases against tested PostgreSQL pins. It compares unordered rows with duplicate counts and distinguishes incomplete results from mismatches. Private dashboard source details and eligible signed-in Harness responses can show the approved metric revision and source evidence.
-   CLI contract export, diff and apply support private draft review with dedicated grants. An optional additional grant allows removing relations from an existing managed draft. Approval and publication stay separate.
-   Snowflake and Salesforce tools support catalog discovery and bounded reads of explicitly selected relations through a native Harness specialist.
-   **Edit JSON** on editable chatflow, agent, harness and ETL canvases opens the current canvas JSON in a popup. Apply updates the local canvas and marks it unsaved. The normal canvas Save still persists. Invalid JSON stays in the editor with the errors. Marketplace previews stay read-only. Paste in the popup does not change the canvas. Connected agentflow v2 graphs apply with their rendered target handles. Missing node positions, null anchor entries, null nested option entries, a missing or null list that a parameter or anchor type needs, and a missing, null or non-object `data.inputs` are refused. Unapplied popup edits are included in the unsaved-changes guard.

### Fixed

-   Bulk **Test pinned queries** accepts a harness with a few hundred pins, including about 205 pins across 21 specialists. A request over the 25 MB size limit is refused as too large, and a run over 2,000 pins still reports the query-count limit.

## [2.6.0] - 2026-12-22

### Added

-   Harness-level bulk **Test pinned queries** in **Harness Configuration → Pinned queries**, and from the harness **Settings → Test pinned queries** menu. Test untested pinned queries, or re-test all, across every PostgreSQL MCP node in one run. Identical queries are deduplicated across specialists, sample values are discovered read-only when possible, and the server job can be cancelled. Closing the dialog keeps the run; reopening it reattaches. Passed pins apply to the live canvas as they finish, and pins edited or removed during the run are skipped. **Open pin** jumps to a pin that needs sample inputs or failed. (#824)
-   Query Lab (Beta) is an opt-in Harness Studio mode. Turn on **Enable Query Lab (Beta)** under **Harness Configuration → Advanced → Query Lab** and save a complete assistant model configuration. Query Lab then reads live PostgreSQL catalog metadata for tables, partitioned tables, views and materialized views, maps relations to each specialist, and inherits those scopes at runtime. An empty managed selection refuses access instead of falling back to unrestricted tables. Existing harnesses keep their manual `analystRelations`, pinned queries and runtime behavior until Query Lab is enabled. (#825)
-   Query Lab (Beta) includes a bounded LLM table-suggestion service and a workbench **Suggestion assistant**. Suggestions send catalog metadata only, validate citations against the catalog, and stage accepted proposals locally. Saving still requires **Preview sync**, **Apply mapping changes** and **Save harness**. (#826)
-   Query Lab (Beta) adds the Harness Studio workbench, the **Canvas | Query Lab** switch, and the [Query Lab (Beta) guide](./docs/how-to/query-lab.md). (#827)
-   The Query Lab (Beta) how-to guide covers enabling Beta, mapping scopes, bounded suggestions, scoped Q&A and Dashflows, with four narrated video tutorials. (#829)

### Changed

-   Dashflow Visual Studio **Saved queries** palette cleanup: the collapsed untested toggle is `Show untested (N)` and wraps at narrow rail widths, `+` placement uses real card dimensions so consecutive clicks do not overlap, same-title tiles show a differentiator tag, and switching a two-dimension stacked bar chart to a plain Bar chart sums duplicate category labels for additive measures. (#824)

### Fixed

-   Leaving a harness canvas with unapplied Query Lab relation selections asks to **Save**, **Discard** or **Cancel**. **Save** previews, applies and saves before leaving. **Discard** drops the selection edits. **Cancel** stays on the page. Reload or closing the tab while those edits are pending uses the browser leave warning. On a narrow screen, the suggestion assistant drawer has its own close button. (#831)
-   Dashflow editor **Back to Dashflows** opens **My dashboards**. `/dashflows?dashboards=1` with no dashboard id shows that list as the page. Plain `/dashflows` still starts a new dashboard. (#831, #832)

### Upgrade notes / breaking changes

-   Query Lab (Beta) stays off until you enable it on a harness. Existing harnesses, pinned queries and Dashflows keep working as before.
-   PostgreSQL application databases apply a migration that adds the `query_lab_lease` table used when more than one API instance shares Query Lab admission. SQLite installs do not use that table.

## [2.5.7] - 2026-12-21

### Added

-   Dashflow Visual Studio **Saved queries** palette polish: resizable and expandable Components rail (`240px`–`640px` with `localStorage` persistence and 2-column gallery toggle), readable 2-line tile titles with scaled mini-previews and footer badges, ready-first ordering with collapsed untested disclosure, metadata-only `GET /api/v1/dashflows/sources/:name/queries` for instant full-catalog search and visible-only preview batching, and canonical deduplication across specialists. (#821)
-   Dashflow Visual Studio **Saved queries** palette and edit-in-place inspector: browse tested harness queries with live bounded mini-previews (`POST /api/v1/dashflows/sources/:name/query-previews`), drag or click tiles to place pre-bound cards with deterministic chart inference and source-binding reuse, and customize scope, fields, chart type, sort order, parameters, and optional detail-table drill-down directly in the side inspector. (#820)

## [2.5.6] - 2026-12-21

### Added

-   Dashflow summary-to-detail card `drilldown`: `table`, `bar`, `donut`, `trend` and `stacked` cards can link to a detail `table` card on the same dashboard with equality matching, `dateBuckets`, `valueMap`, `where` conditions, custom drawer `columns`/`label`, and full stored-row pagination without adding sources or invalidating saved snapshots. (#817)

### Changed

-   Refresh the bundled model catalog for December 21, 2026: add Gemini Helium and Azure GPT-6.3 Astra, remove retired xAI, Together AI, Fireworks and SambaNova endpoints, and select available Fireworks and SambaNova models for new nodes. Saved flows keep their selected model IDs. (#816)

## [2.5.5] - 2026-12-20

### Changed

-   Published dashboards and public dashboard links open in Reading view on wide screens. Readers can switch to Canvas view, and that choice holds while they move between pages.

### Fixed

-   In Reading view, donut legends with up to about 8 slices show every slice without scrolling, and trendline charts are taller (240px).

## [2.5.4] - 2026-12-20

### Added

-   Public chatflows and website embeds can require a password. Under **Make Public**, enter a password (6 to 128 characters) under **Require password to view** and select **Save password**. Visitors see an unlock screen before any chat configuration, messages or files load. Changing the password or turning **Make Public** off revokes earlier unlocks. API key integrations and signed-in workspace sessions keep working as before. Existing public chatflows without a password keep working as before. No migration is required. (#806)
-   A dashboard can hold up to 72 cards across up to 24 pages, with at most 12 cards on each page and up to 48 annotations. Dashboards with more than 12 cards can reuse up to 24 distinct source and parameter combinations. Each saved snapshot is limited to 16 MiB; a refresh that would exceed it fails and keeps the last good snapshot. A **Pages overview** lists the pages with their card counts, with a page filter when there are more than 10 pages. (#807, #808)
-   Published dashboards and unlocked public links have a search box, **Search rows across tables…**, and filters for Tier / Risk, Theater, Segment and Owner when the rows carry those fields. Search and filters narrow the tables and charts, and metric cards keep showing the full snapshot. (#808)
-   The account evidence panel groups an account's records in tabs: **Details**, **Meeting notes**, **Tickets**, **Renewals & opps** and **Health report**. (#808)
-   **Meeting brief** is available on published dashboards and unlocked public links as well as drafts and previews. On multi-page dashboards, switch between **Current page** and **All pages**. The brief drawer can use a **Dark** (default) or **Light** style, chosen in dashboard **Settings**. (#807)
-   Publishers can let readers of a public link download cards as CSV with **Allow CSV export on this public link**. It is off by default. On an open link, the CSV has the visible columns and every stored table row. On a password-protected link, the CSV can include stored card fields that the page does not show, so turn it on there only when everyone who has the password may see those fields. (#808)
-   Dashboard **Settings** can list up to 8 related dashboards, shown as **Related dashboards** on the dashboard. A link is a path to another dashboard on the same server or an `https://` address without credentials. (#808)

### Changed

-   In viewer mode, a dense page that would shrink below a readable size opens in Reading layout instead. You can switch that page back to the canvas, and the choice resets when you change pages. (#807)
-   Table cells with long text show two lines and expand when clicked. The first column stays in view while scrolling sideways, and a **Compact / All** toggle switches between the priority columns and every column. (#807)

### Fixed

-   Health reports requested from a public Dashflow link no longer fail with a 403 error. (#807)
-   The Add Nodes search field now uses the accessible name "Search nodes" instead of "weight". (#689, #810)
-   Direct JSON import of the Calculator Harness sample now detects its required `xaiApi` model credential and holds publication until a credential is chosen. (#693, #805)

## [2.5.3] - 2026-12-19

### Added

-   Public Dashflow links can require a password. The publisher sets, changes or removes the password when sharing. A visitor enters the password on an unlock screen, and a locked link returns no snapshot, cards or rows. After unlocking, the visitor sees the full published snapshot. Repeated wrong passwords from the same visitor are slowed down for a while. Existing public links without a password keep working as before. No migration is required. (#803)

### Changed

-   Source tables on Dashflow cards and in the evidence panel show 100 rows per page in a scrollable area with a sticky header. Use **Previous** and **Next** to move through the pages, or choose 25, 50, 100 or 250 rows per page. Sorting or filtering returns to the first page. (#803)
-   Deleting an agent team from the list asks you to type the harness name. Delete stays off until that name matches. Leading and trailing spaces are ignored, and capitals matter.
-   CI checks that `npx cuttlely@latest` starts, stops and starts again, keeping its data and owner sign-in across the restart. (#801)

### Fixed

-   Export saves a flow when a credential id is not on this server. The slot is left empty, the id is left out of the file, and a notice counts how many credentials must be picked again after import. A credential list that does not load still stops the export. (#778)

### Security

-   The web UI's chart library `echarts` moves to 6.1.0, which fixes a cross-site scripting issue in earlier versions ([GHSA-fgmj-fm8m-jvvx](https://github.com/advisories/GHSA-fgmj-fm8m-jvvx)). (#786)
-   The web UI build tool `vite` moves to 6.4.6, which includes the fix for a development-server advisory ([GHSA-p4f5-76q4-ffq7](https://github.com/advisories/GHSA-p4f5-76q4-ffq7)). (#782)
-   `css-what` moves to 8.1.0 in the components package and the website build, which fixes regular expression denial of service issues in earlier versions ([GHSA-52r6-5r7r-w935](https://github.com/advisories/GHSA-52r6-5r7r-w935), [GHSA-c7x9-342x-7j2w](https://github.com/advisories/GHSA-c7x9-342x-7j2w), [GHSA-j666-8585-c6j3](https://github.com/advisories/GHSA-j666-8585-c6j3)). (#799, #800, #798)
-   The `minimatch` versions used by the test tooling move to 11.0.8 or later, which fixes regular expression denial of service issues ([GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249), [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4)). (#793)
-   Project draft checks for base64 data URIs and duplicate JSON keys now scan input in linear time, so crafted input cannot slow them down. (#783, #785)

## [2.5.2] - 2026-12-17

### Fixed

-   Version History now shows a single warning when GitHub copying stops. Operators can review missing files previously copied by this server, restore them from queued versions or keep a flow deleted when it is gone on both sides. A changed review requires another check. Existing conflicting files remain protected.

### Upgrade notes

-   Upgrade the server and choose **Try again** in Version History to check a paused copy. Internal history keeps saving published versions independently. No migration is required.

## [2.5.1] - 2026-12-17

### Fixed

-   CLI sign-in checks linked Harnesses before offering projects. Select all skips unavailable projects and lets you review the exclusions. If access changes, approval still checks the whole selection. You can correct a refused selection without losing the form.

### Changed

-   The homepage links directly to the [coding agent guide](https://cuttlely.com/docs/how-to/cli-coding-agents/) for Codex, Claude Code and Grokbot.

### Upgrade notes

-   Upgrade the server to update the browser approval screen. The 2.5.0 CLI remains compatible. No permission changes or database migration are needed.

## [2.5.0] - 2026-12-17

### Added

-   Sign in to the CLI with your Studio account. Run `cuttlely login --server https://your-server.example`, choose a workspace and approve specific projects. Check access with `cuttlely whoami` and revoke it with `cuttlely logout`. Sessions last up to eight hours. Reading is the default. Saving drafts requires explicit approval and current team permissions.
-   Try a [guided CLI exercise](https://cuttlely.com/docs/how-to/cli-primer/) for Harnesses, Chatflows and Dashflows. The downloadable starter includes JSON schemas, coding-agent instructions and a practice patch. Watch the examples take shape in the homepage terminal replay.

### Changed

-   Website and documentation pull requests get focused checks, including a site build and link checks. Application and workflow changes retain full CI. CI pulls official base images through a registry mirror.

### Upgrade notes

-   [Browser sign-in](https://cuttlely.com/docs/how-to/connect-cli/) requires a compatible CLI and server with scoped access-key enforcement on. Existing settings stay unchanged. Keep separate keys for automation, creation, execution, evaluations and publishing.

## [2.4.0] - 2026-12-16

### Added

-   Start a [new Harness, Chatflow or Dashflow](docs/how-to/developer-cli.md#create-a-project-from-scratch) with a coding agent or the CLI. Choose approved components with `project catalog`, generate editable JSON with `project init` and save the first draft with `project create`. A saved request ID makes a lost response recoverable without creating a second project.
-   The [scoped project CLI](docs/how-to/developer-cli.md#check-and-deploy-an-existing-project) discovers approved connections, diagnoses Harness runs and checks proposed repairs. Separate release keys can publish checked versions of existing private Chatflows and Harnesses and team Dashflows.
-   Coding agents can build and edit Chatflow, Harness and Dashflow JSON offline with `cuttlely project setup`, packaged schemas, node discovery and validation. Dashflow authors can check a design against workspace sources before applying it to a draft.
-   Developers and coding agents can inspect and run existing flows, recover background Harness runs and read a packaged guide with `cuttlely agent-guide`.
-   The [private Agentflow CLI preview](docs/how-to/developer-cli.md) supports a static Start → Direct Reply canvas. Import a draft, check the exact reply through Anchor and publish on the same server with separate release authority. Creation and publication require PostgreSQL, version history and explicitly enabled scoped access. Upgrade all writers before enabling the preview.

### Fixed

-   Studio shows private CLI targets as read-only until first verified publication. Version history can restore reviewed Studio selection and drag metadata.
-   Chat and webhook listeners stop repeated requests after a failed stream. Fresh starter teams use bundled playbooks for local customer care and sales examples.

### Upgrade notes

-   [Back up the stores and upgrade every writer](docs/upgrading.md#upgrading-to-240) before enabling remote authoring. The migration records flow revisions, unpublished drafts and creation receipts. Creation requires PostgreSQL and explicit per-kind access. A separate release key publishes a checked revision.

## [2.3.1] - 2026-12-15

### Added

-   Tar reach guard freezes the approved `tar` / `node-pre-gyp` / `cmake-js` reachability facts (#708, #709, #711).

### Fixed

-   Grasp shows renewal baselines and other monetary measures as currency across cards and evidence. Inspect a compact amount to see the full value with cents. Use **Display formatting** on a card to adjust units, precision, scale or dates without querying the source again.
-   sqlite3 source-build extract works on tar 7 and tar 8 (#708).

## [2.3.0] - 2026-12-15

### Added

-   Start a Grasp dashboard with **Renewal risk**, **Past churn**, **Action items**, or a spreadsheet. Edit the suggested question, then build a private draft.
-   Open **Meeting brief** on a saved canvas to review signals, check source dates and inspect the supporting evidence. Copy the notes for your meeting. Public links keep the brief private.
-   Workspace owners can test and save a dedicated [Grasp AI designer](https://cuttlely.com/docs/how-to/dashflows/#choose-a-workspace-ai-designer). Existing workspaces continue to use the selected harness model until an owner chooses another one. The harness still controls data access.

### Fixed

-   Answer follow-up questions in place without losing the original request. Grasp retains verified cards when a multi-card preview has gaps and identifies what is missing.
-   Regional Commit ACV requests distinguish past and upcoming close dates. Account details and report tables keep their evidence attached.

-   Dashflows renders complete structured reports as sortable evidence tables, including saved snapshots that previously showed one cell of report text.
-   Dashflows checks only the sources a card uses and gives other requests time to run during large source scans. Heavy previews and draft validation can now wait up to ten minutes in the editor.

## [2.2.1] - 2026-12-15

### Fixed

-   In Grasp Dashflows, **Inspect evidence** opens above the visual canvas. You can expand the calculation, review the source rows and close the panel in the editor and preview. The component library closes when the canvas switches to the narrow layout.

## [2.2.0] - 2026-12-15

### Added

-   Grasp Dashflows opens new dashboards on a visual canvas. Drag a chart and ask a question, or describe a complete dashboard. Check the evidence, undo changes and present the results in Reading view. New drafts save privately. [Design on the canvas](https://cuttlely.com/docs/how-to/dashflows/#design-on-the-canvas).
-   Set a friendly workspace source, publish a snapshot to selected workspace members and restrict rows on supported data. New public links show only display fields and disable live actions. Revoke or republish older links to apply these limits.

## [2.1.5] - 2026-12-14

### Fixed

-   In Grasp Dashflows, **Add card** and **Edit with AI** now accept the same chart request. The harness’s default model can reuse a measure and its filters or find an approved source. Answer follow-up questions in place and keep the checked chart visible in the draft. [Add a chart in your own words](https://cuttlely.com/docs/how-to/dashflows/#add-a-chart-in-your-own-words).
-   Chart preview tooltips no longer block the add button. Revenue fields display as currency, and Grasp checks for a specific at-risk amount before showing regional exposure.

### Changed

-   Source installs log whether SQLite uses a prebuilt binary (#719).

-   The root `pnpm.overrides` drops `canvas` (`"canvas": "-"`); it was only an unbuilt optional peer of jsdom that nothing imports, and it pulled `@mapbox/node-pre-gyp` into installs (#707).

## [2.1.4] - 2026-12-14

### Added

-   Start a Grasp report with upcoming renewal risks, past churn or follow-up actions. The guided reports show which approved sources can answer the question. Follow the [narrated walkthroughs](https://cuttlely.com/platform-tour/#guided-tour).
-   The New UI groups tools by task and adds workspace shortcuts, team search and a SQWD service overview with a manual health check.

### Fixed

-   Dashflows keeps the current snapshot after layout-only edits, helps recover interrupted draft saves and gives clearer feedback while an account health report runs.
-   The PostgreSQL editor shows the team SQL switch on older harness nodes. Dashflows groups duplicate table names, asks which connection to use when needed and loads the column list without fetching sample values.

### Changed

-   **Upgrade note.** New Postgres (MCP) nodes placed on a harness start with **Allow team SQL datasets in Dashflows** enabled. Before publishing, review the selected tables and views under **What it can see**. Existing grants and workspace permissions stay in place. See [SQL dataset setup](https://cuttlely.com/docs/how-to/dashflows/#reusable-sql-datasets).

-   Refresh the bundled model catalog for December 14, 2026: add current public models, update provider prices and retirement notes, remove retired endpoints, and select an available Together model for new nodes. Saved flows keep their selected model IDs.

## [2.1.3] - 2026-12-14

### Added

-   **Grasp Dashflows** can start with a business question, a sales pipeline or churn template, or a file. Import CSV, TSV, values-only XLSX or flat JSON records. Choose fields and calculations yourself or ask a model to propose editable cards. The file designer sends the request and selected field names and types to the model. The server calculates the results from the selected data.
-   Explore a measure by region, follow risk signals to the underlying records and prepare a meeting brief. Resize cards, organize pages, recover drafts and transfer layouts with export and import. Destination sources must be checked before use.
-   Follow four [narrated walkthroughs](https://cuttlely.com/platform-tour/#guided-tour) with captions and sample files, from a renewal review to designing a dashboard by prompt. See the [Dashflows tutorials](./docs/how-to/dashflows-tutorials.md).
-   Add editor comments, personal weekly email summaries and threshold notifications for eligible dashboards. Emails link recipients back to sign in.

### Changed

-   Dashboard design shows progress while a proposal is built. Chromata can keep verified cards and try another approved source for missing topics within the original read budget. Authors can revise or restore a proposal before saving.
-   **Upgrade note.** Back up application and Dashflows storage before upgrading. The new `dash_upload` table holds private file datasets scoped to the author and workspace. File dashboards use a saved copy and stay private. See [file handling and limits](./docs/how-to/dashflows.md#start-with-your-data).
-   Update the tar dependency override to pick up 7.5.24 ([#715](https://github.com/cuttlely/cuttlely/pull/715)).

## [2.1.2] - 2026-12-14

### Added

-   Add the GRASP **Sales overview** dashboard layout with six SQL-backed panels, synthetic training data and destination-tested import instructions. Add a pinned one-command self-host section to the English, Japanese and Korean READMEs and a separate setup guide with a container alternative.

### Changed

-   **Server Settings → Advanced → Memory** adds `CUTTLELY_MEMORY_TARGET_MB`: auto sizes the server heap to about 65% of detected container or machine memory, or operators can save an explicit MB target and restart. Host `NODE_OPTIONS` heap flags keep precedence; explicit targets are clamped to detected memory. Docker, Compose and the CLI now allow automatic sizing. The Render Blueprint retains its existing host override. Refs [#697](https://github.com/cuttlely/cuttlely/issues/697), [#699](https://github.com/cuttlely/cuttlely/pull/699).

-   Dashflows stays on by default, administrators manage it under Server Settings → Advanced, and an existing explicit off setting stays off. The first-run guide follows the Grasp sales dashboard. CHROMATA is the runtime from 2.0.0 on. The Hermes Agent Runtime remains the runtime for 1.8.0 and earlier, in the cuttlely-hermes repository.

### Fixed

-   **Grasp Dashflows** can build a dashboard from a harness and a plain-language request without requiring a dataset selection. The designer previews verified cards, can use an exploratory analyst model to reconsider missing coverage and keeps unverified items out of the draft. Saving an assisted draft can start the first refresh. You can also drop a single card onto the canvas and describe what it should show.
-   The GTM command center checks cards before adding them. Approved PostgreSQL queries saved without column metadata can supply it during execution. Updated pipeline and bookings reports retain their source validation. [Build with AI](docs/how-to/dashflows.md#propose-a-dashboard-with-grasp).
-   The API documentation package resolves `glob` 14.0.9 instead of 7.1.6 through `swagger-jsdoc`. This fixes an absolute `ignore` pattern that was silently bypassed when the search root contained braces ([GHSA-c6wh-w8c3-cv3g](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g)). Cuttlely sets no `ignore` option there.
-   Native runtime instances no longer accumulate Hermes warm-up work while idle; overlapping legacy warm-ups share one follow-up and back off when Hermes is unavailable. [#697](https://github.com/cuttlely/cuttlely/issues/697)

## [2.1.1] - 2026-12-13

### Added

-   **SQWD → Server Metrics** gives instance operators a workspace usage dashboard, filterable question history, access-key activity and installation health. API replicas sharing the application database retain up to 60 days of hourly traffic. Compare periods and export aggregate usage and traffic as CSV. Model cost estimates link to the published Cuttlely catalog and show its provenance. [Server Metrics](docs/how-to/observability.md#server-metrics-in-sqwd).

-   Box can be connected with user OAuth and used from a tool and a document loader. A flow can search, list, and read files inside the folders it is allowed to use. A read downloads the version it checked and returns that same version. A document loader can ingest those files into an ETL pipeline. A file whose id and version match the previous run is not downloaded again. Each file's pipeline fingerprint is the file id, the version, and the pipeline config, so a splitter or metadata change processes the file again. The run result includes the processed and unchanged counts. An incomplete listing, or a file that cannot be read, skips stale-file cleanup and leaves the existing index untouched. The run result counts processed, unchanged, skipped, failed, and removed files. A skipped file stays in the index. Search pages by offset and total count. The next offset is the current offset plus the page limit, including a short or empty page, while that offset is a canonical integer through 10000. A search that still has matches past that limit says it is truncated. A search response whose offset is missing or not a whole number at or after the requested offset stops the scan. A file that changed is not counted as removed when its older chunks are deleted. A pause or a crash after a cleanup batch has already deleted the vectors and the chunk rows still reports those file ids when the cleanup finishes. A crash inside that write leaves the ledger rows in place after the vectors were already deleted. Resume deletes those already-absent vectors again, then commits the ledger delete and the removal ids together. That resume checks each recorded vector when the store can look them up. An extra vector cannot hide a missing one. A store that cannot look up ids still finishes the cleanup if the run stops after the checkpoint is saved and before any vector is deleted. An empty action list allows none, and an empty file-type list skips every file without removing indexed documents. Cancelling a paused or failed Box run clears held fingerprints in that same write. Once a complete scan finishes, stale-file cleanup deletes missing files in batches. A read or upload checks again that the item is still inside the allowed folders. A version upload sends the etag from that check. An upload response that cannot be read, or that does not contain the uploaded file, is kept only when the SHA-1 digest matches. A missing or different digest is a conflict when a file or version is already there, and an uncertain result otherwise. A listing response without an entries array, or with an entry that is missing its type or ancestry, leaves indexed documents in place. A new file can be uploaded only into a folder id listed in Allowed folders. A subfolder id is refused before the upload. Search, list, read, and ingest still include subfolders. A new version stays guarded by the etag from the check before the write. Web links are not treated as files. Each Box request has a timeout, and a download stops once it passes the size limit. Uploads and new versions stay off until the tool turns them on. [Box](docs/how-to/box.md). [#665](https://github.com/cuttlely/cuttlely/issues/665)

### Fixed

-   A Docker container that already started once starts again in place. `docker restart`, `docker stop` then `docker start`, a restart policy after a host reboot, and `npx cuttlely stop` then `npx cuttlely start` no longer crash-loop with `Bundled executor startup failure {"errno": 111, "phase": "probe_transport"}`. The entrypoint removes the bundled executor socket an earlier run left behind before it starts the executor again. [#651](https://github.com/cuttlely/cuttlely/issues/651)
-   `hash-password > owner.hash` through the Docker image writes only the hash again. The entrypoint's "Bundled Python and shell execution is ready." line goes to standard error, so the documented first-owner setup works. [#650](https://github.com/cuttlely/cuttlely/issues/650)
-   Clearing every choice in a multi-select saves an empty list. The evaluation wizard treats that empty list as no selection, so Next and Start Evaluation stay off. A failed fingerprint write while cancelling a paused Box run rolls the status back and leaves the run paused.
-   Dashflows shows how to return from the canvas to the dashboard view and back to Dashflows. Leaving a draft through the return link asks before discarding unsaved edits.
-   The closed mobile navigation drawer no longer blocks taps on the page.
-   The file-matching libraries `glob` and `minimatch` used by the server command line and the database layer move to 14.0.9 and 11.0.12. This fixes a `minimatch.escape()` result that matched more or less than its literal input ([GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4)) and a `glob` walk that kept reading directories after its `AbortSignal` fired ([GHSA-3g3m-2fjr-6pw4](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4)). Cuttlely never calls `escape()`.
-   The MongoDB Node.js driver moves from 6.3.0 (and transitive 6.21.0) to 7.10.0 across the MongoDB Atlas vector store, MongoDB Atlas chat memory, and workspace overrides. This fixes SRV hostname validation ([GHSA-qmhq-mh7j-xr7c](https://github.com/advisories/GHSA-qmhq-mh7j-xr7c)), timeout response handling ([GHSA-77w5-j825-v4qm](https://github.com/advisories/GHSA-77w5-j825-v4qm)), and OIDC environment token handling ([GHSA-c5cf-gf4q-92vj](https://github.com/advisories/GHSA-c5cf-gf4q-92vj)). MongoDB driver 7 requires MongoDB server 4.4 or newer.

## [2.1.0] - 2026-12-11

### Added

-   Build team dashboards in Grasp with a visual card wizard, versioned read-only PostgreSQL datasets, or a plain-language AI designer. Review AI-proposed edits before applying them to a draft.
-   Explore bar, donut, scatter, trend and pipeline charts, compare periods, and trace figures to saved source evidence. Choose a dashboard theme and publish a frozen, team-scoped snapshot with optional reader filters.
-   Follow the [Grasp Dashflows tutorials](./docs/how-to/dashflows-tutorials.md) to build, edit and inspect a sample dashboard.

-   Set the harness execution mode to Router or Agent on the Harness Prime card. Try the saved draft, then publish to make the setting the live default.

### Changed

-   Dashflows is available by default in Grasp. Its instance switch moves to Advanced server settings. Existing explicit off settings are honored.
-   The new workspace UI opens its sidebar by default on screens 900 px and wider.
-   Refresh the bundled model catalog with GPT-6.2 Astra and Sol, GPT-6.1 Terra, Claude Fable 5.2, and Gemini 4 Neon, Hydrogen, and Carbon on supported providers. Update published token rates and retirement notices, and remove retired entries from the affected dropdowns.

## [2.0.4] - 2026-12-09

### Fixed

-   A harness run stays `succeeded` when every trusted output was delivered and an optional interpretation was left out because the source had no evidence for it. The omission stays on the specialist trace. A missing or failed trusted output, and an interpretation withheld for another reason, still record `completed_with_errors`. [#653](https://github.com/cuttlely/cuttlely/issues/653)

-   Gmail uses Node’s native Base64URL encoding for MIME messages, preserving Gmail’s encoding format. [#652](https://github.com/cuttlely/cuttlely/pull/652)

### Security

-   The web UI's `react-router` and `react-router-dom` move to 7.18.5, which fixes prototype pollution in the vendored turbo-stream deserializer ([GHSA-qhgm-jj2j-75wj](https://github.com/advisories/GHSA-qhgm-jj2j-75wj)) and a denial of service through unbounded route-manifest path expansion during server rendering ([GHSA-2rq8-3rm6-2w8f](https://github.com/advisories/GHSA-2rq8-3rm6-2w8f)).
-   The web UI's HTML sanitizer `dompurify` moves to 3.5.1, which fixes two SAFE_FOR_TEMPLATES bypasses where nested tags or orphaned end tags could reassemble template expressions when sanitized output is reparsed ([GHSA-hrxw-jjj6-2g2j](https://github.com/advisories/GHSA-hrxw-jjj6-2g2j), [GHSA-qm7q-q8h9-jg8q](https://github.com/advisories/GHSA-qm7q-q8h9-jg8q)).
-   The workspace process-spawning helper `cross-spawn` moves to 7.1.1, which fixes command injection on Windows when the command is not a plain program name or path ([GHSA-w3gc-668g-rf8f](https://github.com/advisories/GHSA-w3gc-668g-rf8f)).
-   The build-time JavaScript minifier `terser` (an optional peer of the web UI's Vite build) is constrained to 5.51.3 or later, which fixes a leak of the input source map's `sourcesContent` into generated output ([GHSA-6jpm-p5cq-9q44](https://github.com/advisories/GHSA-6jpm-p5cq-9q44)).

## [2.0.3] - 2026-12-04

### Added

-   The opt-in **New UI** brings Cuttlely Home, Studio, Chromata, Anchor, Grasp and SQWD to the signed-in workspace. Switch layouts in the account menu or Appearance settings. Existing accounts start in Classic. [#643](https://github.com/cuttlely/cuttlely/pull/643)
-   **Import & verify** can record explicit manual approval when saved queries lack test inputs or sample rows. The approval creates a destination-scoped verification stamp. Authentication and permission failures still block approval, and runtime guards remain enforced. [#639](https://github.com/cuttlely/cuttlely/pull/639)

### Fixed

-   **Import & verify** shows connection repair controls for failed reused PostgreSQL credentials. [#639](https://github.com/cuttlely/cuttlely/pull/639)
-   Pin `cross-spawn` to 7.1.0 across application packages. [#638](https://github.com/cuttlely/cuttlely/pull/638)

## [2.0.2] - 2026-12-02

### Fixed

-   Native PNG tables retain wrapped cells, shaded headers and visible row and column boundaries within the existing image limits.
-   Bounded PDF reports initialize the built-in Symbol font fallback during the component build, preserving supported arrows and mathematical symbols without removing or replacing the caller's text.
-   Native requests only for files retain their verified attachments when the model returns an empty final acknowledgment. Completion uses actual collected filenames after required source steps complete and the requested formats and current permissions pass validation; missing files and separate computation or structured-answer requirements keep their existing failure checks.
-   Native file authors can correct rejected PDF or Office renderer arguments within a bounded model turn. An invalid batch executes nothing; completed work is retained, and authority changes, exhausted limits and post-dispatch failures still stop the run.
-   File-enabled roles with admitted Python execution keep their selected file workflow. Runtime guidance and missing-download corrections no longer force a bounded renderer over the role’s Python instructions; both paths still require real registered artifacts.
-   Mixed Python and Bash roles verify that requested downloads were actually registered before finishing. A successful in-place rewrite can recover output left by a failed cell even when its bytes are unchanged; reads, metadata changes and no-ops do not publish failed output. Missing files trigger bounded completion steps or a clear failure instead of an invented download.
-   The PostgreSQL **Tables and views** picker keeps equivalent quoted identifier spellings as one selection across refresh and save. Quoted case, embedded quotes and dots stay significant; missing selections remain restricted until explicitly removed. Toggling and counts use the same identity rules as selected-relation lookup.
-   PostgreSQL storage coordinators keep their reserved connection active with a bounded SQL heartbeat every five minutes. Heartbeats share the coordinator's operation ordering, stop on closure or failure, and report only sanitized connection diagnostics. Connection loss still closes API admission and fails health probes until restart. [#628](https://github.com/cuttlely/cuttlely/issues/628)
-   Tests and verification runs clean their owned temporary folders after completion or failure. Linux verification also retires surviving test descendants before cleanup, including detached servers; other runs and existing temporary folders are preserved. [#468](https://github.com/cuttlely/cuttlely/issues/468)
-   Application and queue-worker images ship node manifests built from their final installed files. Starts and restarts reuse cached descriptors on read-only installations without changing application ownership or logging manifest permission warnings. [#620](https://github.com/cuttlely/cuttlely/issues/620)
-   Native model turns retain every private provider continuation group between tool calls, with streaming enabled or disabled. Discovery calls can proceed to reporting and file creation without losing the state required by the provider; the state stays out of run traces and caller responses.
-   Valid caller-requested JSON from verified source queries keeps its keys and value types instead of being replaced by the source-row presenter. Source and literal validation remain required; ordinary reports keep their existing formatting.
-   The root-only executor startup probe separates bounded asset preparation from its existing execution checks and reports fixed setup phases. An asset acknowledgment alone does not advertise readiness; guest limits, confinement and confirmed retirement remain required.
-   Standard Docker, npm-launcher, GitHub and Render deployments include isolated general Python and Bash execution using saved role permissions. Python and shell can share files in mixed roles. Fixed image-layer devices are linked into private jobs, and trusted controllers retire isolated descendants without a cross-user kill capability. Startup verifies confinement and actual child retirement; failures report a bounded setup phase and numeric error. Build commands do not create devices. The queue-worker image uses the same native assets as the application image. [Execution and operating limits](docs/reference/kraken-native-runtime.md#run-saved-shell-and-python-workloads-offline).
-   File-enabled Code Execution specialists can create requested PDF, PowerPoint, Word, Excel, CSV and PNG downloads with bundled isolated renderers. One-page PDF requests reach rendering, and generated files carry the byte counts needed for retained background downloads. The same runtime ships through Docker, the npm launcher, GitHub releases and Render. [File authoring](docs/reference/kraken-native-runtime.md#create-downloadable-documents-and-images).

### Changed

-   The Render Blueprint pulls a version-pinned published image instead of building application source on Render. Upgrades select an explicit version or digest and preserve the existing service’s database, disk, environment and encryption key. [Render deployment and upgrades](docs/how-to/render.md).
-   Standard application and worker images, Compose, the Render Blueprint and source environment template use on-demand native role checks. Unselected deferred roles no longer block supported requests for a mixed team; selected roles still require their saved permissions and runtime prerequisites. Set `CUTTLELY_NATIVE_ROLE_POLICY=strict` for whole-team admission. [Mixed-team deployment](docs/reference/kraken-native-runtime.md#trying-a-mixed-team-on-demand).
-   Canvas menus now use **Load Cuttlely JSON**, and the Chatflows list uses **Import Cuttlely JSON**. Both accept Cuttlely exports and compatible Flowise exports. [Canvas JSON import](docs/flowise-migration-wizard.md).

## [2.0.1] - 2026-11-29

### Fixed

-   Background agent runs now save and serve CSVs created by native numeric code, including files with multibyte text. [Upgrade notes](docs/upgrading.md#upgrading-to-201).

## [2.0.0] - 2026-11-29

### Added

-   CHROMATA, Cuttlely’s native agent harness, runs published agent teams in Router Mode and Agent Mode through the API and the canvas. It coordinates models, specialists, assigned tools, conversation state and background work. [Runtime compatibility and deployment](docs/reference/kraken-native-runtime.md).
-   Code Execution roles with File Access can attach charts, PDFs and other files produced by packages installed in the pinned offline worker image. Downloads are scoped to the caller. [Offline worker setup](docs/reference/kraken-native-runtime.md#run-saved-shell-and-python-workloads-offline).
-   The Cuttlely 2.0 website presents composable lifecycle capabilities: STUDIO, CHROMATA, ANCHOR, GRASP and SQWD. It includes product guides, examples, a platform tour and the learning library. [Brand architecture](docs/reference/brand-architecture.md).
-   PostgreSQL API replicas can share scoped access-key quotas and named harness request limits. Set the same `CUTTLELY_API_KEY_INSTANCES` value on every replica when enabling this mode. [Access-key deployment guide](docs/how-to/access-keys.md).

### Changed

-   Named runs and published predictions use native execution. The source checkout and image ship Cuttlely's own execution runtime. [Upgrade to 2.0.0](docs/upgrading.md#upgrading-to-200).
-   Native teams keep MCP failure cooldowns scoped to the affected caller, conversation and specialist. Queued turns use fewer worker heartbeats while waiting for a provider and record a client disconnect once after PostgreSQL confirms cancellation.

### Upgrade notes / breaking changes

-   Back up the application database, managed files and installation key. Rehearse required tool, browser and code paths with each team before moving traffic, and keep the previous release available for rollback. Existing workflows may need an explicit grant, provisioned worker image or an adapted tool. [Guided upgrade](docs/reference/kraken-native-runtime.md#guided-upgrade-for-a-targeted-release).
-   Imported Retriever Tool cards honor **Return Source Documents** when the saved value is the string `"false"`. To include document metadata, enable the switch and republish the flow. [Upgrade notes](docs/upgrading.md#upgrading-to-200).

## [1.8.0] - 2026-11-29

### Added

-   Instance Operators can select **Stop all jobs** in the storage upgrade panel to cancel active work, clear abandoned waits and pause new jobs through cutover. The panel shows what is still stopping, the live upgrade or restore step, and elapsed time. [Storage upgrade guide](docs/how-to/postgres-side-stores.md#before-the-upgrade)

### Fixed

-   API requests and health probes report when the PostgreSQL storage coordinator is unavailable. [Upgrade and recovery guidance](docs/upgrading.md#upgrading-to-180)

### Security

-   The agent runtime's OpenTelemetry SDK moves to 1.45.2, which fixes a quadratic traceparent parsing DoS ([GHSA-mf5v-w3w3-f6cg](https://github.com/advisories/GHSA-mf5v-w3w3-f6cg)).
-   The public website moves to Astro 7.4.12, which fixes attribute injection through dynamic tag names ([GHSA-mh32-jxcr-mh9f](https://github.com/advisories/GHSA-mh32-jxcr-mh9f)) and an image endpoint that could read a case-variant sibling of the output directory ([GHSA-r3h5-4585-7x3w](https://github.com/advisories/GHSA-r3h5-4585-7x3w)).
-   The workspace `basic-ftp` override moves from `^6.2.3` to `^6.2.4`, which fixes a crash in the FTP directory-listing parser when a server sends a `__proto__` fact name ([GHSA-5pm8-86m8-9m6r](https://github.com/advisories/GHSA-5pm8-86m8-9m6r)); the lockfile resolves 6.2.6.
-   The bundled agent runtime raises the tornado floor to 6.6.1 in `hermes/uv.lock`, which fixes an open redirect through triple-slash redirect paths ([GHSA-5cjw-f85j-cv6r](https://github.com/advisories/GHSA-5cjw-f85j-cv6r)).

## [1.7.17] - 2026-11-27

### Changed

-   **Upgrade storage** shows blockers beside the action and verifies a PostgreSQL copy of local profile prompts and runtime data. After cutover, saved runtime messages, settings and memory notes survive replacement of ephemeral web and worker disks. The container supports restricted UIDs. Local code-execution outputs and direct shell edits depend on the container disk. [Storage upgrade guide](docs/how-to/postgres-side-stores.md#chat-sessions-after-disk-loss).
-   The workspace `hono` override moves from `^4.12.25` to `^4.13.16`, which closes [GHSA-3gg2-335m-rxc6](https://github.com/advisories/GHSA-3gg2-335m-rxc6) (the `css` helper does not escape a closing tag split between the template and an interpolated value), [GHSA-h7mg-cq63-vhpq](https://github.com/advisories/GHSA-h7mg-cq63-vhpq) (RegExpRouter skips wildcard middleware for some route sets and for paths with an encoded line terminator), [GHSA-4m76-xfj5-7975](https://github.com/advisories/GHSA-4m76-xfj5-7975) (`mount()` and `app.mount()` can forward a path that bypasses middleware scoped inside the mount prefix), [GHSA-4h7h-rv7c-7m2v](https://github.com/advisories/GHSA-4h7h-rv7c-7m2v) (`validator('form')` skips validation for `multipart/form-data` requests with extra parameters), and [GHSA-46wx-v44x-9hh2](https://github.com/advisories/GHSA-46wx-v44x-9hh2) (`csrf()` does not check requests sent by hyperlink auditing); the lockfile resolves 4.13.22.

## [1.7.16] - 2026-11-26

### Fixed

-   The PostgreSQL storage upgrade recognizes unmodified bundled runtime skills and rebuildable skill metadata. Custom and changed skill files still appear in the disk-dependency warning.

### Changed

-   The workspace `@hono/node-server` override moves from `^1.19.15` to `^1.19.18`, which closes [GHSA-jpvv-r467-5p4w](https://github.com/advisories/GHSA-jpvv-r467-5p4w) (backslashes in request paths were treated as path separators, which could bypass path-based access control at a reverse proxy); the lockfile resolves 1.19.19.

## [1.7.15] - 2026-11-26

### Added

-   PostgreSQL installations can recover on empty web and worker disks, including saved users, credentials, settings, teams, current and older flow versions, ETL and managed files. Large application attachments can use a private S3-compatible bucket, including IBM Cloud Object Storage. [Storage modes](docs/how-to/postgres-side-stores.md#choose-a-storage-mode).
-   The Instance Operator can inventory file dependencies, migrate the original SQLite application and verify the side-store cutover. [Migration guide](docs/how-to/postgres-side-stores.md).

### Upgrade notes / breaking changes

-   **Back up before deploying on an ephemeral host.** Preserve the entire original data directory, database, installation key and any separate settings store. Deploying an image or changing environment settings can replace the only copy of local data.
-   **Existing Dashflows PostgreSQL pilot:** if `CUTTLELY_APP_DATABASE_STORES=1` is already set, supply the existing installation key and full PostgreSQL bootstrap settings on every host before updating. The flag now also selects durable server settings on a host-configured PostgreSQL installation. Missing host configuration can stop startup.
-   A new PostgreSQL installation can activate database storage at first boot. Existing PostgreSQL installations require a verified side-store upgrade. Existing SQLite installations also require the primary application copy before switching. An ordinary SQLite update still needs its persistent volume. [Choose the procedure for your installation](docs/upgrading.md#upgrading-to-1715).
-   After cutover, web servers and workers require the same durable services and host-provided key. Runtime-only sessions can restart empty. Missing legacy ETL inputs may require re-upload, and a SQLite Analyst workspace requires rerunning the analysis. Rollback restores the cutover snapshot. Preserve newer work separately before restoring. [Replacement test and rollback](docs/how-to/postgres-side-stores.md#prove-that-a-replacement-can-serve-traffic).

## [1.7.14] - 2026-11-25

### Added

-   Ephemeral deployments can keep Instance Operator authority and saved server settings in a dedicated PostgreSQL database. [#577](https://github.com/cuttlely/cuttlely/issues/577).
-   Installations can opt in to requiring a nonblank host encryption key and verifying it against the application database at startup. [#527](https://github.com/cuttlely/cuttlely/issues/527).
-   Operators can stage installation-key rotation on an isolated restore and cut over to authenticated, record-bound encryption. The staged copy retires modern access-key digests and requires fresh verification proofs. [Credential key rotation](docs/how-to/server-settings.md#rotate-the-installation-encryption-key).
-   The ETL store gained an internal Postgres backend and store gate that are not yet selectable. There is no change in behavior with the default SQLite store.

### Changed

-   Operators can set 1–6 ad hoc SQL attempts per specialist turn under Server settings → Agent runtime. The default is 2. The trace shows usage and exhaustion. Saved queries use no ad hoc attempts. [#566](https://github.com/cuttlely/cuttlely/issues/566).

-   Pausing, cancelling or resuming a knowledge pipeline run, and starting a queued run, now change the run's status only if it hasn't changed since it was read, the same way restart recovery already does. A stop or finish that lands at the same moment is kept, and the request reports the run's current status instead of overwriting it. There's no change in behavior with the default store.

### Fixed

-   The setup page shows `npx cuttlely logs` as a way to find the setup code, and the local sign-in page uses **Sign in** consistently. [#533](https://github.com/cuttlely/cuttlely/issues/533).
-   Import & verify shows the result status once in its alert. [#534](https://github.com/cuttlely/cuttlely/issues/534).

## [1.7.13] - 2026-11-23

### Changed

-   Analyst queries can use `CUTTLELY_ANALYST_STATEMENT_TIMEOUT_MS` up to 1 hour; the default stays 15 seconds. New `CUTTLELY_HARNESS_TOOL_TIMEOUT_MS` raises the specialist MCP tool-call limit, up to 3660000 ms; unset keeps the 300 s MCP default and 420 s Hermes per-tool default. When set, the stdio bridge wait and Hermes per-tool deadlines (`timeouts.tools.sequential_call` and `timeouts.tools.concurrent_batch`) follow the rounded tool timeout with a 60 s margin. This setting covers MCP tools. Shell and code timeouts have separate Server settings controls; the fixed 300 s code tool-call response wait still applies. A long-running remote HTTP MCP tool must use streamable HTTP (SSE) and send progress at least every 300 s; a server that replies with a single JSON response can't, so run that work as a pipeline job. The built-in Analyst and database tools run through the local bridge, not HTTP, so they're limited only by the tool and query settings. New `CUTTLELY_HERMES_HEALTH_TIMEOUT` sets the agent-runtime health probe wait (default 2 s, range 1–30 s). These limits are available in Admin, Server settings and through the host environment. [Long-running queries and tasks](./docs/how-to/server-settings.md#long-running-queries-and-tasks).

### Added

-   Agent team time limits and caps can now be set in Admin, Server settings; a saved value comes first, then the host variable, then the default. The code tool-call response wait and HTTP MCP data wait remain fixed display rows.
-   Saved agent runtime limits that need a restart now apply when idle on supervised installations, after a 10-second save debounce, without cutting off work in progress; other installations apply them at the next restart.

-   Release preparation checks current release notices and image/widget pins against the root package version in both full and fast verification, reporting stale versions and missing spots with file and line diagnostics.
-   The harness runs API accepts `"mode": "agent"` to run the chief on the agent runtime and delegate through `run_specialist`, with the existing authentication, permissions and rate limits. One harness run records the chief's final answer and its specialist steps. Router mode remains the default. [Run a harness in agent mode](./docs/how-to/harness-agent-mode.md).

### Fixed

-   Router-mode follow-ups now ask the chief for routing JSON even when the chat contains an earlier answer. This keeps a routable follow-up on its intended specialist. [#565](https://github.com/cuttlely/cuttlely/pull/565).

-   Chat lock renewal stops on finish, failure, cancellation and the earliest turn/run deadline; a second message gets a busy notice and stays available for retry (HTTP 409).
-   Harnesses recover from boot compile failures on the existing keep-warm tick, ping reports the number of unavailable teams and the runtime recovery state, stalled streams stop masking runtime hangs after 30 seconds without bytes, first-boot gateway timeouts retry runtime startup in the background, and in external queue mode harness workers are stopped with a bounded TERM then KILL and reaped before an in-place restart and are restarted with backoff when one dies.
-   Agent-runtime MCP discovery start and end lines now also go to stderr, so they appear in container and hosted logs. They already went to the runtime log files. Failed-server lines were already warnings on stderr.
-   Retiring a multiplexed agent-runtime profile now closes that profile's log files and MCP stderr handles, so temporary harness profiles no longer leave those descriptors open. A profile that is still served keeps writing its logs, and its MCP servers stay connected. If it had adopted a connection the retired profile owned, it is re-registered immediately so it can reopen or re-adopt that server. MCP shutdown and adopter re-registration run off the gateway event loop so health stays responsive. [#536](https://github.com/cuttlely/cuttlely/issues/536).
-   Agent mode now reaches the chief of a harness whose name has capitals; the chief’s runtime profile id is the lowercase name, an existing chief folder is renamed once on upgrade so router sessions and memory are kept, and a second name differing only in letter case is refused at compile with a clear error while the harness that already owns the profile keeps working.
-   A harness whose name has capitals no longer fails to compile after the upgrade with `profiles/<lowercase name> belongs to another harness` when that lowercase folder was left by a deleted harness of another spelling. Before the runtime starts, the leftover folder is moved to `.cuttlely-stale-chiefs/<id>-<suffix>` in the runtime home, outside `profiles/`, with a `.owner` note naming the deleted harness; nothing is deleted. The capitalised harness's own chief folder, router sessions and memory are kept. A leftover whose owner is still saved, or a try or linked folder, is left in place.
-   Missing model credentials now answer HTTP 422 with the card name for document-store upserts, including queue mode. In both default and queue modes, agentflow predictions return 422 for a missing credential, except inside an Iteration node, which keeps running and shows the error in that item's result. Remote Chatflow Tool and Agent as Tool calls, and remote V1 Execute Flow calls, can still consume a child prediction's HTTP error as a tool result instead of propagating it. If a prediction is already streaming, the HTTP response stays 200 and the same 422 status and message arrive in the stream's error event ([#239](https://github.com/cuttlely/cuttlely/issues/239)).
-   Harness runs: a client disconnect on a synchronous `POST /api/v1/harnesses/:name/runs` request now cancels the run (it already did for streamed requests), so an abandoned agent-mode request stops the chief and records `cancelled`.
-   Documentation removes the superseded 1.7.12 direct-chief limitation and corrects the Chinese translations of stdio framing.
-   Agent-mode follow-ups now give the chief the chat's bounded conversation history. Timeout and abort history retains in-flight specialist calls, recording unfinished calls as cancelled.
-   Agent mode accepts text only in 1.7.13: requests with images return HTTP 400 with guidance to use router mode, before any chief call. Agent mode reserves the compiled chief prompt's estimated size when fitting conversation context and records client-aborted traces as cancelled to match run history. The agent-mode guide shows API-key background starts and polling, and distinguishes the synchronous and background runs endpoints.
-   Agent-mode chief roster calls follow a non-default runtime port.
-   Chief profiles now bind to the gateway for single-model and mixed-model teams, including canvas try profiles, so direct chief calls reach the configured model without storing its credential in a profile. The gateway logs the resolved upstream provider node and model id for each completion attempt, including fallbacks, without keys or tokens.
-   The agent runtime answers health checks while MCP tools connect in the background. Up to four profiles discover tools at once, and a run waits only for its own profile, within the existing time limit. An unresponsive MCP server no longer delays runtime health or removes working tools from other servers.
-   A completed runtime shutdown now records a clean exit, so the next start does not falsely warn that it exited UNCLEANLY. The launcher now records the exit after shutdown returns, keeping its existing startup path and stop exit status. Runtime shutdown also allows up to 15 seconds after its stop signal before forcing the process to exit. Container shutdown caps this grace by the time left in a 28-second budget shared with application draining, with at least 2 seconds (or the configured grace if lower). `CUTTLELY_HERMES_STOP_GRACE_SECONDS` changes that wait, and every forced exit records the process, reason and wait used. [Runtime recovery](./docs/how-to/server-settings.md#agent-runtime-recovery).
-   Temporary Try it profiles are marked deleted before cleanup so concurrent runtime scans skip them. Leftovers are swept before each runtime start, and recompiling the same profile name clears its deletion marker.
-   Try it and playground reuse one fixed profile path per flow and user, overwrite configuration each turn, and reset that profile’s session state when a new Try chat starts, so runtime file handles and memory stay bounded and one session’s memory does not carry into another. A second turn on the same flow and user gets the existing “a harness turn is already in progress” busy notice immediately. Two users can Try the same flow at the same time. Deleting the flow still cleans up its try profiles. Saved and published profiles are unchanged.
-   Try it and playground turns no longer leave MCP server processes running. After every turn, Cuttlely stops that profile's MCP servers and their process groups (SIGTERM, a 2-second wait, then SIGKILL). Before each runtime start and every minute, it also stops try MCP servers whose profile folder is gone or whose runtime has exited, and removes empty try folders left for over 10 minutes. A try folder whose MCP servers still run is kept until they are stopped. Published harness profiles are never touched.
-   Orchestrate and A2A check the runtime before charging and answer 503 `RUNTIME_UNAVAILABLE` with `Retry-After` ([#540](https://github.com/cuttlely/cuttlely/issues/540)).
-   Analyst on Postgres keeps each role's encrypted password and legacy workspace mapping in the application database, so restarts and extra instances reuse the same password. Existing `.enc` files are imported without changing the password and left untouched. [#526](https://github.com/cuttlely/cuttlely/issues/526).
-   Analyst on Postgres names the missing grant when the application database user can create neither its private schema nor a table in `public` (PostgreSQL 15+ when that user does not own the database): grant CREATE on the database (`GRANT CREATE ON DATABASE`) or set `CUTTLELY_POSTGRES_URL` to a separate database. CREATE on schema `public` works instead only if that user also owns the Analyst schema (`analyst_<tag>`) or holds USAGE and CREATE on it WITH GRANT OPTION. The error keeps SQLSTATE `42501` and writes nothing.
-   ETL restart recovery and launch failures use conditional status writes through `updateRunIf` so a concurrent pause or cancel is not overwritten. A launch failure adds an error event only when it writes `failed`; stop handling ends the run paused or cancelled without duplicate stop events. `pnpm etl:check` also runs the Postgres READ COMMITTED race suite when a test server is available. [#539](https://github.com/cuttlely/cuttlely/issues/539).

### Upgrade notes / breaking changes

-   **One-time Analyst upgrade on ephemeral or unshared disks:** when the new instance has no `.enc` file to import, it sets a new Analyst role password once. While the old instance is still running, its Analyst queries fail authentication (`28P01`) until it exits. Only Analyst is affected; other features and stored credentials are not. This happens once per environment; after that, every restart and every extra instance reads the same password from the database. Stop the old instance before starting the new one to avoid it. Installs whose new instance sees the same `SECRETKEY_PATH` (single host, persistent volume) import the existing file and are not affected. [Upgrade guide](./docs/upgrading.md#upgrading-to-1713).

### Maintenance

-   Supervisor tests pass temporary paths through child-process environment variables instead of inserting them into shell commands, addressing the shell-command-injection scanning alert.

## [1.7.12] - 2026-11-21

### Fixed

-   Roster now connects over the stdio framing the agent runtime (Hermes) uses: the roster tool server that gives a mixed-model harness chief its `run_specialist` tool answers newline-delimited JSON and still accepts Content-Length framing. It had spoken only Content-Length framing since 1.0, so it never connected; this was not a regression. Each start had spent about 60 seconds per mixed-model harness waiting for roster before giving up, so boot is now about 60 seconds faster per mixed-model harness (about 2 minutes with two), and the chief's `run_specialist` tool now registers. Routing was unaffected: harness runs from the app, the prediction API and flows are planned by the harness router, which runs specialists itself and never uses roster. Before this fix, though, the startup delay could stop runs from starting: with three or more mixed-model harnesses, the roster wait could pass the 135-second start deadline. The direct chief model-binding limitation is fixed in 1.7.13, which adds agent mode on the runs API.
-   With ETL database calls now asynchronous, starting, resuming, pausing and cancelling ETL runs at the same moment does not leave a cancelled or paused run running or create a second run for one pipeline. A start during a pipeline delete returns HTTP 409 and a resume is refused, and a pause or cancel that reaches a finishing run returns HTTP 409 without overwriting its final status. [ETL](./docs/how-to/etl.md) · [#535](https://github.com/cuttlely/cuttlely/pull/535).

## [1.7.11] - 2026-11-21

### Fixed

-   The agent runtime no longer deadlocks on a cold start: its startup tool list is no longer refused while the runtime status is `restarting`, so it can answer health and come up. Tool calls and chat completions are still refused until then. [#542](https://github.com/cuttlely/cuttlely/issues/542).

## [1.7.10] - 2026-11-20

### Added

-   Dash Flows can keep its data in the application's Postgres database behind the default-off `CUTTLELY_APP_DATABASE_STORES` switch; on first start it copies and verifies `dashflows.sqlite` and keeps it as a read-only `dashflows.sqlite.migrated`. Turning the switch on again reuses the copy already in the application database and drops changes made in `dashflows.sqlite` while it was off. If `dashflows.sqlite` changes after the copy without the switch being turned off, the start refuses the move and serves `dashflows.sqlite`; the guide explains how to keep either copy. Changes made only by refreshes and report slots don't count: the start uses the copy and refreshes run again on schedule. Only while storage is mid-move (`dashflows.sqlite` already moved aside and the start has not yet set up the store) do Dash Flows requests answer 503 and the access-key resource list leave Dash Flows out; after a finished move, `dashflows.sqlite.migrated` on its own is the normal state. Dash Flows remains BETA. [Storage on Postgres (preview)](./docs/how-to/dashflows.md#storage-on-postgres-preview) · [#516](https://github.com/cuttlely/cuttlely/issues/516) · [#528](https://github.com/cuttlely/cuttlely/pull/528).

### Changed

-   The Docker image's default `HEALTHCHECK` now probes `/api/v1/ping/live` instead of `/api/v1/ping`. Container, Compose and Render health checks now use this application liveness route, keeping the UI and operator recovery routes reachable during agent runtime recovery. It waits for the boot profile compile only on the container's first boot; after a restart in place it answers once the server listens and has opened the database. An unreachable database fails it either way. Strict readiness at `/api/v1/ping` still refuses a down runtime. Operators with custom gateways or load balancers must verify and update their probe path after upgrading. Plain `docker run` should use `--restart unless-stopped`. [Health checks](./docs/how-to/reverse-proxy.md#health-checks) · [#536](https://github.com/cuttlely/cuttlely/issues/536) · [#537](https://github.com/cuttlely/cuttlely/pull/537) (`2d43158ac5ce2567d974d2dad22e1184e691e6f5`).
-   Traditional and Simplified Chinese README leads and poster image alt text are updated, and the testing-roadmap clause is removed. [#480](https://github.com/cuttlely/cuttlely/pull/480).

### Fixed

-   The agent runtime supervisor resets its failure burst after sustained successful health checks, retains lifetime restart totals, backs off between retries and records sanitized descriptor counts before termination. Exhausted recovery waits 300 seconds with the UI available, then resets its burst and restarts the server and runtime together in place, including with plain Docker and no restart policy. Only `CUTTLELY_EXIT_ON_EXHAUSTED=1` requests a non-zero container exit. The prediction and agent API return `503 RUNTIME_UNAVAILABLE` with `Retry-After` while the runtime is down or restarting. [Runtime recovery](./docs/how-to/server-settings.md#agent-runtime-recovery) · [#536](https://github.com/cuttlely/cuttlely/issues/536) · [#537](https://github.com/cuttlely/cuttlely/pull/537) (`2d43158ac5ce2567d974d2dad22e1184e691e6f5`).
-   Repeated agent-team runs using temporary profiles no longer retain database-header probe descriptors after their database connections close. Shared connections keep their SQLite locks during cleanup. [#536](https://github.com/cuttlely/cuttlely/issues/536). [#538](https://github.com/cuttlely/cuttlely/pull/538) (`df67384014be0b2ef6c6cb7a49710d43c9e6eb34`).
-   Harness profile cache now notices credential changes on Postgres and on SQLite hosts whose DATABASE_PATH differs from SECRETKEY_PATH. [#522](https://github.com/cuttlely/cuttlely/pull/522).
-   A cancelled Dash Flows refresh no longer starts its source again when a tool retries the call with another argument format. [#531](https://github.com/cuttlely/cuttlely/issues/531) · [#532](https://github.com/cuttlely/cuttlely/pull/532).
-   Cancelling a Dash Flows refresh also stops a source from starting when the cancel lands while a tool call is being prepared, and the Dash Flows storage docs are corrected. [#529](https://github.com/cuttlely/cuttlely/pull/529).

### Known issues

-   Orchestrate and A2A responses during an agent-runtime outage are unchanged from 1.7.9 (the key may be charged and the retry hint isn't carried in the protocol response); tracked in [#540](https://github.com/cuttlely/cuttlely/issues/540) for 1.7.11.
-   The agent runtime can deadlock on a cold start: its startup tool list is refused while the runtime status is `restarting`, so it does not answer health before the start deadline and the supervisor restarts it in a loop (`x-cuttlely-hermes: restarting`, agent calls answer `503 RUNTIME_UNAVAILABLE`). Raising `CUTTLELY_HERMES_HEALTH_GRACE` does not help. Fixed in 1.7.11. [#542](https://github.com/cuttlely/cuttlely/issues/542) · [#543](https://github.com/cuttlely/cuttlely/pull/543).

### Maintenance

-   The 1.7.9 publication record was refreshed in the project notes. [#525](https://github.com/cuttlely/cuttlely/pull/525). The cancelled-refresh test now runs through the real tool bridge. [#530](https://github.com/cuttlely/cuttlely/pull/530).

### Upgrade notes / breaking changes

-   This patch adds no schema migration or required configuration change. The default Docker `HEALTHCHECK`, Compose files and `render.yaml` `healthCheckPath` now probe `/api/v1/ping/live` instead of `/api/v1/ping`. Readiness stays `/api/v1/ping`. Plain `docker run` should use `--restart unless-stopped`. Operators with custom gateways or load balancers must verify and update their probe path after upgrading. The Dash Flows Postgres storage switch remains default-off. Back up the database, encryption key and settings before upgrading; operator onboarding and default-Off access-key enforcement remain in effect.

## [1.7.9] - 2026-11-17

### Added

-   Create the first owner from host configuration, without the setup link or a shell. On an empty database with local password sign-in on and no AuthKit, `CUTTLELY_INITIAL_OWNER_EMAIL` and one password source (a hash or password in a secret file, or in an environment variable) create the owner before the server listens, so no setup code is printed. It is create-only: once any account exists the variables are ignored with a warning. On an empty database an invalid configuration stops the start with exit code 1 instead of offering the setup link. The password and hash variables are removed from the server's environment once read and are not passed to the agent runtime. [From host configuration](./docs/how-to/sign-in.md#from-host-configuration) ([#521](https://github.com/cuttlely/cuttlely/pull/521), fixes [#479](https://github.com/cuttlely/cuttlely/issues/479)).
-   `pnpm hash-password` prints the password hash Cuttlely stores, or writes it to a new `0600` file, for `CUTTLELY_INITIAL_OWNER_PASSWORD_HASH_FILE`.
-   The audit log has a **First owner created** event (`owner_created`) whose `detail.source` says whether browser setup (`setup_code`), `pnpm user` (`cli`) or host configuration (`host_config`) created the first owner. It does not store the email.

### Changed

-   The workspace `fast-xml-parser` override moves from `^5.7.3` to `^5.12.0`, which closes [GHSA-474x-hrwr-fgx4](https://github.com/advisories/GHSA-474x-hrwr-fgx4) (quadratic CPU use on unterminated stop-node tags with non-default `stopNodes` in versions through 5.11.2). The lockfile resolves 5.12.1. [#492](https://github.com/cuttlely/cuttlely/pull/492).

### Fixed

-   ETL source scans and unchanged-source bookkeeping yield to the server loop so health and cancellation requests can proceed. Resuming a partially written repository file no longer rejects that file as a duplicate. Document-error-limit failures retain the first underlying error even when its batch never committed. Validation, error limits and publication guards remain enforced. [ETL](./docs/how-to/etl.md) · [#520](https://github.com/cuttlely/cuttlely/pull/520).
-   A chatflow containing only a Harness node now uses its LangSmith Analytics settings, with a parent run for the question and answer and child traces for in-process model calls. A Tool Agent wrapper is no longer required for this tracing path. [#517](https://github.com/cuttlely/cuttlely/pull/517).
-   **[#488](https://github.com/cuttlely/cuttlely/pull/488), fixes #457:** Importing a chatflow no longer reattaches an edge whose source output or target input is gone. Such an edge was moved to the node's first output, or to an input named by the last part of the edge id, so it stayed on the canvas and the import said nothing. It is now dropped and the import reports it, as [Bring your flows](./docs/bring-your-flows.md) says. A handle saved without its type, or with only the type changed, is still matched to the live one.
-   **Instance operator** shows refused code requests and confirmations as errors. Your own active-code message explains how to use it; shared limits use neutral wording. Proof, expiry and rate-limit safeguards remain enforced. [Instance operator](./docs/how-to/instance-operator.md) · [#490](https://github.com/cuttlely/cuttlely/pull/490).

### Upgrade notes / breaking changes

-   This patch adds no schema migration or required configuration change. Enable LangSmith in the standalone Harness chatflow’s Analytics settings to trace it. Review dropped-edge import reports before reconnecting ports. Back up the database, encryption key and settings before upgrading; operator onboarding and default-Off access-key enforcement remain in effect. [Upgrade guide](./docs/upgrading.md#upgrading-to-179).
-   No schema migration. `owner_created` fits the existing audit type column. Existing installs are not affected: the new variables are unset by default and are ignored once any account exists.

## [1.7.8] - 2026-11-17

### Changed

-   Version History GitHub setup lists repository branches and saves the selected branch for copying and reading versions, including branch names with slashes.
-   Shortened the website homepage release blurb to the latest fix and a linked upgrade reminder.

### Upgrade notes / breaking changes

-   This patch adds no schema migration. Existing GitHub connections keep their current branch; disconnect and reconnect to choose another branch. Named environment chains retain their configured mappings. Back up the database, encryption key and settings before upgrading. Operator onboarding requirements and default-Off access-key enforcement remain in effect.

## [1.7.7] - 2026-11-16

### Fixed

-   Cancelling an agent-team chat no longer cancels another chat using the same specialist. The stop targets only the cancelled runtime run and its model connection.

### Upgrade notes / breaking changes

-   This patch adds no schema migration or configuration change. Back up the database, encryption key and settings before upgrading. Existing operator onboarding requirements and default-Off access-key enforcement remain in effect.

## [1.7.6] - 2026-11-15

### Changed

-   Maintainers can run full verification and local release preparation on a fresh CI runner. The read-only workflow returns a checked Git bundle and report; publication still uses the release tool's normal resume path. [Release preparation](./docs/releases.md#prepare-on-a-fresh-ci-runner).

### Fixed

-   Together AI Kimi K3 standard token-price estimates now use $3 input and $15 output per million tokens in both chat and completion lists, matching the provider's published rates. Existing price overrides still take precedence. [Model prices](./docs/reference/model-list.md#176-price-review).
-   **#501 (`0f7b89a1`):** Local user administration now shows pending and disabled account states consistently inside teams. Users offers guarded Disable/Reactivate actions and a labeled team-access view with per-team role, status, last login and current-team scope. Pending invitation role edits update the existing assignment, and invitation cancellation keeps the acceptance-race guard. The Roles page labels assignment counts as current-team counts. Stored role assignments are preserved.
-   **#500 (`17d41830`):** User Management now offers **Reset password** for active non-owner accounts to callers with `users:manage`. The dialog uses the existing one-time reset link service, reports email delivery, and supports copying the link without mail configuration. Team, identity-provider, owner, and permission restrictions remain enforced by the server; sessions end when the user saves their new password.
-   **#499 (`a4588106`):** Previewing a newly imported unpublished Harness keeps its conversation state outside runnable profiles, so preview chat no longer creates an unowned profile that blocks its first Publish. Draft state is isolated by canvas and workspace and is removed after its canvas is deleted. Existing published session paths and profile ownership guards are preserved.
-   **#498 (`d8c7d095`):** Import & verify now normalizes date samples, generates required calendar and numeric test inputs, and samples parameters used through SQL expressions from referenced columns on selected tables. Optional filters stay unset unless they have an authored default. Existing query validation, output contracts, and publication gates remain in force.
-   **#498 (`d8c7d095`):** Signed-in users can test a new unpublished Harness canvas before it has a Live roster. Admission checks the canvas workspace and name ownership; external and access-key runs still require the published harness.

### Upgrade notes / breaking changes

-   This patch adds no schema migration and does not change the selected sign-in method, stored role assignments or access-key enforcement. Enforcement remains Off by default. Use matching 1.7.6 server and widget versions.
-   New unpublished previews no longer leave runnable-profile blockers. Unowned files left by an earlier build are not removed automatically; use a new unused harness name or ask the instance operator to inspect them. [Upgrade guide](./docs/upgrading.md#upgrading-to-176).
-   Disabling a local account ends its sessions, revokes invite/reset links and disables its owned access keys. Reactivation preserves roles but does not restore those sessions, links or keys. [Users and teams](./docs/how-to/users-without-authkit.md).
-   The narrow Version History GitHub-copy limitation documented in 1.7.5 remains: a remote edit to a copied path that exactly matches the next local version is not yet detected. This release does not claim that follow-up is fixed.

## [1.7.5] - 2026-11-14

### Changed

-   **#482 (`b22d9983`):** Version History can connect a GitHub repository that already has files or commits. The first copy adds its versions on top of the existing history and only fast-forwards, so files already on GitHub stay. The server records which paths it copied, and later versions update only those paths while GitHub still holds the bytes and mode it wrote. A version path that would replace a different existing file, or a GitHub change to a path this server copied, stops the copy with an error instead of overwriting it. Files added later on GitHub stay, and a branch reset behind the latest accepted tip stops the copy or read. One narrow case is a 1.7.6 follow-up: a GitHub edit to a copied path that exactly matches the next local version is not yet caught. [Version History](./docs/how-to/versioning.md).

### Fixed

-   **#495 (`04f95df5`):** Import & verify now reports output contracts for skipped saved queries as not tested, and PDF checks use the bundled agent runtime's Python libraries. A PostgreSQL card whose saved queries need a retest now returns that error instead of an empty success. Cards with no available actions or saved queries report that configuration instead. Missing test stamps are named in server logs and the run trace.

-   **#494 (`a22175c8`):** Import & verify now tests every saved query in a large flow and checks each output contract against its own fresh result.

-   **#491 (`f4edfc8c`):** Follow-up prompts no longer send blank or invalid temperature values, or a temperature for OpenAI reasoning models that do not accept one.

### Upgrade notes / breaking changes

-   This patch adds no schema migration and changes no configuration. It preserves the existing enforcement mode, which remains Off by default.

## [1.7.4] - 2026-11-13

### Added

-   **#484 (`c2e63f61`):** Import a flow or harness file and retest its saved queries on this server without typing sample values. A test stamp in the file is not treated as ready. One matching saved connection is reused; a missing, ambiguous, or required empty connection asks you to choose. Schema-qualified, quoted, and `BETWEEN` PostgreSQL parameters are included when test values are chosen. The canvas shows the imported draft, and a new canvas becomes that saved flow. A missing required connection, an empty report or CSV, a contract that does not name one tested query, or a check that stops early keeps Publish off. A check that was still running when the server stopped can be resumed. Choosing a connection requires permission to view credentials. The next Save stays on the imported draft, and the canvas is left unchanged when that draft's status cannot be loaded, including after Retry, Resume, or choosing a connection. A Save keeps an import hold that was already on the draft. The first save of an existing flow uses the draft hash this canvas loaded. A new import on the legacy agent canvas is stored as that canvas's flow type. Resume reuses a passed query only for that same draft and the same statement, parameters, connection, and guard settings. Publish from Import & verify sends that verified draft's hash as a strict check and does not publish a later draft. Closing the dialog leaves the canvas as it is when the check finishes. A single-table `column = :name` query can be sampled. The canvas shows the published flow after that Publish. An assistant flow uses the assistant update permission. Import & verify requires a signed-in session. A file imported through Import & verify cannot be published before the check records a result. Loading a file from the canvas menu keeps its saved queries untrusted, but a flow with no saved queries is not held; run Import & verify before publishing. A newer save during the check, including one by the same person, is kept. A new agent team saves the imported file as a draft. A contract with no query name is not ready. The result is **Ready to publish**, **Needs attention**, or **Could not fully verify**. The work stays on the draft, and the Live version is left as it is until you publish. [Import and verify](./docs/how-to/import-verify.md).

### Changed

-   **#483 (`9b4d8c90`):** Analyst storage is **Auto** when `CUTTLELY_ANALYST` is unset, including a fresh deploy and an upgrade that never set it. A host or saved value of `off`, `false`, `0`, or `no` stays off. Saving **Off** in Server settings stores `off`. A Postgres URL credential or `CUTTLELY_POSTGRES_URL` still uses the read-only path.

-   **#483 (`9b4d8c90`):** A canvas export names each credential by its name and type. The file omits secrets, password, file, and folder inputs, and every `FLOWISE_CREDENTIAL_ID`, including on a card whose pack is not loaded. That card stays in the file. An empty credential slot stays empty. Import, including **Import All**, attaches a credential that already exists on that server with the same name and type. If none matches, or more than one does, the import stops and names it. The import does not create a credential. A matched id is written back onto `FLOWISE_CREDENTIAL_ID` inside an agent, LLM, condition, or tool config, which is where that card reads it. An empty `credential` field next to that id does not drop it. When more than one credential has the same name and type, the import stops and does not choose one. Keep exactly one of those credentials, then import again. **QUERY** and other non-secret node inputs stay in the file.

### Fixed

-   **#483 (`9b4d8c90`):** Counting analyst tool names no longer uses a regular expression. A tools/list name that starts with `pq_` and repeats `__pq_` cannot stall the bridge. The count is still only `query` and pinned query (`pq_...`) tools.

-   **#483 (`9b4d8c90`):** Postgres (MCP) **Tools it can use** stays listed after an analyst specialist has offered a query or pinned query tool. A later tool list that returns nothing, fails, or lists only other tools no longer sets `X-Cuttlely-Analyst` back to `missing` or replaces that menu with **Analyst tool unavailable**. Refreshing the menu reads the status again.

-   **#484 (`c2e63f61`):** Import & verify does not mark a flow ready when a saved query has no id, or two saved queries on the same card share an id. A ready result also does not publish a draft that still has a saved query this server did not verify. A second start while the first check is still being admitted does not run a second check. Saved-query text that is not a list of queries, including the text `null` or a list with entries that are not queries, is left as stored and is not marked ready. A saved-query field that is missing, empty, or null means the card has no saved queries. A verified-output value that is not a list of contracts is left as stored and is not marked ready. A verified-output field that is missing, empty, or null means there is no contract. Turn off Publish instantly to verify an import into that flow. The file can still be imported as a new flow. A ready file that matches Live says **Matches Live; nothing to publish.** and does not offer Publish.

-   **#486 (`f9cb1123`):** **Try the demo** on a new install saves the customer care team. A pre-save removal runs only when every name-reuse blocker is a directory holding only that specialist's bundled file names (plus this demo's marker or temp sqlite). A folder with this demo's stage marker qualifies with any of those files. An unmarked folder (what 1.7.3 left) qualifies only when every bundled file is present and each non-sqlite file matches the shipped bytes; a leftover missing one, such as only `support.sqlite`, stays and the save is refused. An edited copy of one of those files still blocks the save. Any other file at those names still blocks the save, and any other blocker means nothing is removed. A team that was saved before its specialist files were copied is finished on the next Try the demo, and a file already there is not replaced. The README says policy runs after operations, and that the demo card stays on **Harness · Agent Team** once a flow is saved. `npx cuttlely logs` is named for diagnosing a quiet start.

### Upgrade notes / breaking changes

-   This patch adds one migration at startup: a nullable `importVerify` column on `flow_version_state`. Existing rows are unchanged and Publish behaves as before.

-   Analyst storage is **Auto** when `CUTTLELY_ANALYST` was never set. A host or saved value of `off`, `false`, `0`, or `no` stays off. Auto creates a private store. On Postgres that store is a schema and a login in the application database, created the first time the analyst runs. If that database user cannot create roles, the analyst tool fails and says so. Cuttlely still starts, and `GET /api/v1/ping` still returns `pong`. Set `off`, or set `CUTTLELY_POSTGRES_URL` to a separate database, before upgrading when you do not want that private store.

## [1.7.3] - 2026-11-12

### Changed

-   **#462 (`52e29426`):** Draft and Live canvas saves without new file data on an existing flow are kept and retried quietly when a request gets no answer. If the connection stays down, the canvas keeps the edits and offers a Retry action. A save with new file data makes one write attempt per explicit Save action. After an unanswered creation request, that canvas blocks later create attempts and asks the person to check their flows in another tab. An unanswered follow-up name or starter-question update remains marked as unsaved and asks for another Save. When creation answers but its status is still unknown, the queue makes only its four status-read attempts and offers Retry; the creation request is not repeated.

-   **#460 (`21e832e7`):** Brief connection drops while editing are retried quietly for reads and option loads. A non-blocking **Reconnecting…** chip can appear while Cuttlely tries again. A saved canvas is inactive until its own draft status is known; quick opens show no extra screen, while slower opens show **Opening the saved canvas**. A workflow field reused for another card clears the prior card's option state and follows the new card's saved value.

-   **#463 (`05701570`):** Node warnings and operator messages now use the product name Cuttlely. The ETL Pipeline panel says an embeddings model is called through its Cuttlely node. Server start, stop, worker, and blueprint-check messages use the same product name.

-   **#465 (`c47bf628`) and #473 (`05b71a12`):** The README leads with the tagline "Context-aware agent orchestration", its header image alt text reads "Cuttlely. Context-aware agent orchestration.", and the 1.7.0 note is shorter and points to the full checklist in the upgrade warnings. The Japanese and Korean READMEs follow the same lead. CONTRIBUTING names the packages a first change usually touches, asks for matching `docs/` and README updates in the same pull request, and points to good first issue and help wanted.

### Fixed

-   **#469 (`3c981e82`):** PostgreSQL MCP queries now work on databases with enabled event triggers, including Supabase and other managed Postgres services. The safety check prepares the query without planning or running it, reads relation locks and system catalogs, and performs no DDL, so event-trigger functions do not run during the check. Fixes #467.

-   **#462 (`52e29426`):** When the stored draft shows that a save already landed, a lost reply no longer makes that save appear to fail or write the same canvas twice, including when the next write attempt reports that the draft changed. Uploaded-file saves also compare the stored non-file graph and file names, so a nearby save from another tab is not accepted as this save. A file-bearing save is not sent again automatically: if the saved state cannot prove that it landed, the canvas stays unsaved and asks the person to check another tab before pressing Save again. A missing draft is not accepted as proof of a landed save just because Live matches the submitted canvas.

-   **#462 (`52e29426`):** Selecting Save again while a new flow is still being created now creates one flow and saves the latest canvas to its returned id.

-   **#462 (`52e29426`):** Starter questions from the canvas builder now stay queued with the canvas save and remain unsaved until their update is acknowledged. An acknowledgement that arrives after the builder's pending questions change settles its captured save without painting the older response over the newer questions.

-   **#462 (`52e29426`):** An inline name update that gets no answer now stays in the header and is included by the next canvas Save.

-   **#464 (`23aea50a`):** The Code Repository source on an ETL pipeline accepts a GitHub folder or file link, such as a `/tree/` or `/blob/` URL, including a full-commit permalink. It checks out the link's branch, tag, or commit and loads only that path while keeping repository ignore and filter rules. A non-empty Branch field overrides the link's revision while keeping its path. An unsupported or malformed link shows a short hint on the node; access and branch errors appear during a preview or run. Fixes #461.

-   **#458 (`4588a835`):** Self-hosted installs behind a reverse proxy or cloud gateway now keep idle server connections open for 65 seconds by default, instead of 5 seconds, so the proxy does not reuse a connection the server already closed. Tune this with `HTTP_KEEP_ALIVE_TIMEOUT_MS` and `HTTP_HEADERS_TIMEOUT_MS`; see the [reverse proxy guide](./docs/how-to/reverse-proxy.md). Follow-up to #455.

-   **#460 (`21e832e7`):** A canvas save that gets no answer or a 502, 503, or 504 gateway response after an earlier successful save no longer reports the old result as saved, clears the unsaved mark, starts the Live update after its change check failed, or replaces the canvas with reload guidance. The first draft save after **Build with AI** also falls back to Live only when the server specifically says drafts are off; gateway and other server errors keep the built cards unsaved on the canvas. Publish and draft-setting connection errors now name the action. A publish with one of those ambiguous failures is not sent again. Cuttlely reads the flow's publish status back: it refreshes the current Live flow and shows the usual success only when the status proves the publish landed, reports a landed publish separately if the Live canvas cannot refresh, and otherwise says the result is not confirmed and disables Publish until the flow is reopened.

-   **#460 (`21e832e7`):** A save that finished while you kept editing no longer marks the later edits as saved. If the mounted canvas moves to another flow while a create, draft, Live, name, or starter-question save is waiting, that completion no longer changes the new flow, clears its unsaved mark, or shows a success or failure for the earlier flow. This applies to the classic and agentflow canvases.

-   **#460 (`21e832e7`):** Canvas and node-configuration error notifications updated by this change now show "The server could not be reached" when a request gets no answer, instead of showing nothing. Canvas configuration saves ask you to try that setting again instead of advising a reload that could lose unsaved edits. Nested agentflow settings also keep a 502, 503, or 504 gateway page out of the panel and show the connection message with Retry.

-   **#460 (`21e832e7`):** Opening a saved flow when its draft status cannot be loaded no longer shows Live in place of its draft. The canvas stays inactive until its save mode is known. If that load fails, the page offers Retry and says whether the server could not be reached or answered with an error. Moving to another saved flow while one is still opening shows only the flow you moved to, and a late answer for the earlier flow is ignored.

-   **#456 (`932bd8df`), updated by #462 (`52e29426`):** A request that gets no answer from the server, for example after a dropped connection or a timeout, no longer replaces the page with **Something went wrong**. After quiet retries for a read request fail, the page says the server could not be reached and asks you to check your connection, then reload. An unanswered first save or follow-up settings update says that the edits remain on the canvas and asks you to press Save again when the connection is back. Existing draft and Live saves without new file data use the Retry notice described above. An error from a request on one page also stays with that page, so moving from the canvas back to a list shows that list instead of the canvas's old error. Fixes #455.

-   **#454 (`95c64dab`):** Importing a chatflow keeps an edge that still points at the same input when only the handle type name changed. The shipped Bakery helper example keeps the ChatOpenAI to Conversation Chain connection. A connection is still dropped when the input or output at either end is gone.

-   An organization Admin, or a caller whose active team role includes `users:manage`, can cancel a pending invitation from User Management (`/users`), including a pending owner invitation. The same removal revokes that organization's invite links. Removing an active or disabled person from every team stays limited to an active organization owner. Self-removal, the last active owner, and a current SCIM link are still refused.

## [1.7.2] - 2026-11-10

### Added

-   **Show tool events** in each flow's Configuration controls live tool and step status in chat. Chatflows default to Off; agentflows, multiagent flows and Harness canvases default to On. Saved choices override these defaults. Harness run cards remain visible.

### Fixed

-   The share-and-embed guide now says the shared link and website embed do not show live tool or step status cards. They still show the answer, sources, attachments and any Harness run card. The Cuttlely app chat is the view that follows **Show tool events** for those cards.

-   The README banner and “Your first 10 minutes” (#438) now say that the setup code creates only the first account, needs local sign-in already on at the host (Docker does this by default), and that claiming the instance operator is a separate step. See [Sign in](./docs/how-to/sign-in.md) and [Designate the instance operator](./docs/how-to/instance-operator.md).

-   **#450 (`76c5a7ee`):** Same-server calls between chatflows, agentflows, and Harnesses now run in process as the parent caller, including Harness specialists calling flows and flows calling Private Harnesses. Targets require the same workspace and, for access keys, their own grants and required scopes (including the same legacy replacement-binding rule as HTTP prediction); remote Base URL overrides keep their configured HTTP credential path.

-   Concurrent chats with the same agent team keep their own access permissions when calling another flow. A signed-in test chat cannot lend its permissions to an access-key run, and missing chat scope refuses the nested call without using a saved card credential.

-   Same-server calls made with migrated legacy keys enforce the owner's current target permissions, matching HTTP prediction. Agentflow iterations preserve nesting depth so cycles through an iteration stop at the eight-level limit.

-   Access-key calls to another flow from an external Harness worker recheck the key and permissions against the application database. Authorized same-server nested Harness canvas calls also run on the worker's own runtime instead of failing because the web process is separate.

-   Tool callbacks resolve real tool names from serialized metadata instead of showing `unknown-tool`. Disabling tool events hides live tool and status events and chat cards while preserving saved tool details, sources, attachments and actions.

-   With Show tool events Off, Post Processing no longer appends a transformed answer to terminal text that already streamed. Unstreamed Iteration answers still deliver their final content.

-   Access-key dialogs keep preset labels clear, retain the selected duration, show Custom for a manually edited expiry, and make Advanced controls easier to expand and collapse.

-   Publish dialog API access selector: the floating label no longer overlaps the selected value, and the saved-access line and key-action links use clearer spacing.

## [1.7.1] - 2026-11-09

### Added

-   Flow-first access-key presets for calling selected chatflows/agentflows or using the read-only API. Prediction includes required view permission and referenced Harness access. Advanced controls are collapsed for new keys. Server validation explains missing prerequisites and offers a one-click fix; creation reveals the secret once with copyable cURL and server JavaScript examples.

-   API Endpoint offers **Create key for this flow**, preselects the saved chatflow, agentflow or Harness and validates its prerequisites, and warns when workspace-wide prediction keys also have access. The controlled access selector follows saved state after reload.

### Fixed

-   Prediction keys require their flow's view permission, with missing permissions and Harness prerequisites named in refusal messages. Scoped workspace-list refusals explain the signed-in and resource-specific alternatives and link to the guide. Granted Harness execution uses view permission; editing still requires edit rights. Access-key errors explain how to recover and link to the guide.

-   Duplicated flows start Private and explicitly warn that access-key grants are not copied. API Endpoint refreshes saved access from the server, shows Private correctly after reload and confirms successful saves.

-   Deleting a private chatflow with access-key grants on PostgreSQL compares grant principal IDs with the existing UUID key IDs correctly. Grant cleanup and private bindings are removed with the flow in one transaction; failed cleanup rolls back deletion. No schema migration is needed.

### Upgrade notes / breaking changes

-   Existing keys keep their secrets and grants. If a prediction key lacks view permission, edit it in Access Keys and add the permission named by the refusal. Copies start Private with no copied key grants: explicitly select or create access for the new flow. Back up before upgrading; the 1.7.0 operator onboarding and recovery requirements still apply. Enforcement remains default Off.

## [1.7.0] - 2026-11-09

### Added

-   Private operator authority in `settings/instance-operator.json`, explicitly claimable from Server settings using host-log proof, atomically written with owner-only permissions and excluded from all settings writes/restores. Panel lifecycle and CLI recovery changes are audited without secrets. Provisioning failures exit nonzero with explicit credential status and bind-only recovery instructions.

-   An instance-operator-only **Access-key enforcement** selector in **Admin > Server settings > Security & network > Access keys**. The service-wide off/shadow/on choice persists and applies on the next request, with effective mode/source, host locking, explicit compatibility and single-instance warnings, and audited changes. Default remains off; host `INBOUND_ACCESS_V2` always wins, including a forced off for recovery. Invalid saved values fail safe to off; invalid host values retain 503. General restore actions preserve the current rollout choice. Inbound resource authorization, quota and admission rules are unchanged.

### Upgrade notes / breaking changes

-   1.7.0 uses the approved [security exception](./docs/releases.md#what-counts-as-a-breaking-change): this minor release closes previously allowed service access and requires upgrade action. Back up the application database, encryption key and settings before deployment, and retain host/CLI recovery. Legacy installations without a verified host binding need an explicit panel claim using one host-log code; the CLI is emergency recovery only. No account is inferred or automatically bound on upgrade. Database connection credential/TLS/path changes require reviewing and rebinding. Fresh setup requires host-configured sign-in; a setup code can create only an account, not configure the service. Compose forwards `INBOUND_ACCESS_V2` and `CUTTLELY_IGNORE_ADMIN_SETTINGS` for host recovery; recreate containers to apply host changes. Enforcement remains default Off and activation is separate. See [upgrade warnings](./docs/upgrading.md) and [operator recovery](./docs/how-to/instance-operator.md).

-   Legacy installs without an actual verified host binding explicitly claim the instance operator in Server settings using a one-time host-log code. Only actual host CLI bindings grandfather automatically; account role, login method and old CLI-password credentials never infer authority. Routine transfer/revoke and fresh host-proof recovery/rebind are in the panel, with recent authentication, durable revocation tombstones and audited atomic updates. The CLI is emergency recovery, run as the application OS user. Host JSON/none precedence remains immutable from the panel. [Operator onboarding](./docs/how-to/instance-operator.md).

### Fixed

-   Mixed WorkOS/local-users upgrades can disable obsolete local-login flags when selected WorkOS has matching active identity and exact tested AuthKit configuration. The informational upgrade warning stays recorded; unsafe or unknown warnings and missing identity/proof still refuse the transition.

-   Server settings saves on local-users-only and generic-OIDC installations no longer fail an unrelated login-method check. Anti-lockout validation applies only to effective sign-in transitions and requires persisted account/provider readiness; removing the last ordinary login still returns `409 NO_WAY_IN` without saving any part of the change. First-owner setup, host precedence and operator authorization remain intact.

-   Service-wide settings, restart, tests, restore/retry/discard, guided configuration, global authentication/OIDC and version-history host configuration require the designated instance operator. Other organization owners cannot switch databases to acquire authority. Settings history is operator-only through both Server settings and Audit log. Operator designation grants no cross-organization data access. Recovery writes retain previous settings on audit failure.

-   Prediction attempts refused by access-key preflight count toward the configured flow/IP rate limit; authorization refusals still consume no per-key quota.
-   Streaming prediction origin refusals use literal plain text when recognized by the prediction middleware/controller. The access-key reference now distinguishes access-key preflight refusals, which return JSON even for streaming callers.
-   Access-key policies show unavailable resource grants with an explicit remove-only action, so a deleted flow cannot block edits to the remaining grants. Flow deletion retires exact grants transactionally within its workspace, preventing same-ID recreation from reviving access.
-   Access-key quota admission waits for complete route authorization, including RBAC, canvas references and run/report ownership. Authorization refusals leave quota available; application errors after authorization remain charged.
-   The custom assistant API dialog preserves existing off/shadow bindings and removes unsupported add/replace choices, while ordinary Chatflow binding controls remain available.
-   Principal expiry edits cap modern credentials in the same transaction as the principal update. Extending a principal before or after the cutoff cannot extend or revive an issued bearer; rotation inherits the new expiry.

-   Granted Harness canvas item, draft and version API reads retain their read-authorized identity map through downstream canvas checks. `api:read` plus the exact grant and view permission suffices without Harness execution scope. The custom assistant API dialog and rollout guide now state that exact assistant grants are unsupported and existing private assistant integrations require off/shadow mode.

-   Enforced access-key Harness runs retain authorized canvas IDs through sync, streaming, async, Harness cards/tools and serialized workers; omitted IDs refuse execution. Stale ordinary flow saves and concurrent scoped Harness renames return conflicts. Key management refuses missing IDs and rechecks creation authority under its writer lock. Anonymous private prediction is refused before JSON parsing.

-   Dashflows account reports carry the authorized Harness canvas ID through runtime and queued execution, refusing same-name replacements before tools run. Bound flow type changes reconcile derived grants in the conditional row transaction. Flow writers match canvas ID and workspace, and access-key lifecycle writers recheck the current principal and grants under their mutation lock. SQLite quota admission refuses nesting inside a primary transaction and preserves sibling lock settings.

-   Access-key SQLite quota admission commits independently of unrelated outer transactions; Dashflows refresh also pins the authorized Harness canvas ID; legacy binding grant cleanup uses the locked former type; lead body UUIDs stay canonical after admission.

-   Access-key preflight covers retained bearers and adapter `X-API-Key` headers before parsers and file storage. Identity-store failures during resource authentication return sanitized unavailable responses, and shadow probes no longer emit enforced-denial events.
-   Dashflows refresh binds execution to the authorized revision. Key diagnostics and unpublished account reports are refused before quota admission; keyed refresh-status reads use view permission. Guard errors preserve dashboard statuses, published reads avoid draft loads, and lead bodies accept uppercase flow UUIDs.
-   Access-key lifecycle operations recheck each granted resource family. Creation refuses a missing workspace before minting a secret; post-commit lifecycle audit failures cannot hide that secret. Migration reports flag malformed Harness lists and unsupported bound flow types and return a review-required exit status.
-   Canceling an owner invitation that was accepted during confirmation refreshes the user list after the conflict response.

-   Access keys preserve session-only Dashflows access in off/shadow, refresh downstream route permissions before admission, and require retained bindings even on public flows. Resource-authentication store failures remain unavailable responses; the legacy verification handler retains its existing error contract outside enforcement preflight.
-   The flow API dialog waits for a known rollout mode before changing access and preserves the private label while scoped access is unavailable.
-   Access-key confirmation and success messages describe principal revocation, all credentials and affected resource grants.
-   Principal expiry edits cannot extend or revive retained legacy bearers. Full audit dedupe caches evict old entries rather than drop other principals’ events, and shadow audits identify the actual operation. Quota headers describe committed counts; existing minute buckets remain usable at capacity.
-   Flow updates refuse mixed API-access changes and canvas restoration before storing uploaded files. Malformed encoded Harness names return a client error before admission.

-   Usage API documentation correctly identifies owner login and model-price write examples as session-authenticated commands, without requiring a legacy bearer.

-   Orchestrate and A2A access-key preflight refusals preserve the documented adapter error envelope, including invalid credentials and caller-policy failures before JSON parsing.

-   Dashflows account-report keys authorize the published Harness, matching execution even when the draft references a different Harness. Refresh continues to authorize the editable definition.

-   With access-key enforcement on, lead creation requires access to its parent flow; anonymous creation is allowed only for explicitly public flows. Off and shadow preserve legacy anonymous collection.

-   Access-key admission revalidates credentials, principals and current owner access after preflight so retirement or revocation while the request body arrives prevents execution without consuming quota. Already-admitted operations may finish.

-   Internal vector upsert requires an interactive session before file storage. Harness prediction checks the target canvas's run authority, including current owner permissions, before quota admission or streaming. Migrated legacy keys retain their exact Harness allowlists with enforcement off or in shadow mode. Feedback and file operations require their own scope and parent-flow grant without requiring referenced Harness execution authority.
-   User Management (`/users`) lets an active organization owner cancel another person’s pending owner invitation and revoke its invite links across the organization’s teams. Active owners remain read-only in the UI; accepted invitations, self-removal and removal of the last active owner are refused.

### Added

-   Access Keys unifies SDK/Settings keys and per-flow inbound keys in one list per workspace, with multiple keys, explicit resource/operation grants, expiry, rotation with 0–24 hours of grace, revocation, display prefixes, exact-origin and IP/CIDR allowlists, per-key RPM and daily/monthly UTC quotas, usage counters and audit events. Multiple keys can access the same published flow, Harness or Dashflows report. New keys grant no resources.

### Upgrade notes / breaking changes

-   Existing bearer values migrate without forced rotation, and public embeds and share links remain available. Review the [Access keys rollout guide](./docs/reference/access-keys.md), validate a restored backup with `node scripts/access-keys-migration-report.cjs`, and compare flow decisions with `INBOUND_ACCESS_V2=shadow` before enabling `on`. Shadow does not charge quotas or simulate all routes/limits. The default is `off`. Scoped key management requires an interactive session, and new keys cannot reach unregistered API endpoints or change public-access settings. Admission supports one API instance; minute counters are per process and reset on restart, while UTC quota counters persist in SQL. Redis/multi-instance limiting, browser delegation, usage exports/alerts, asynchronous telemetry batching, legacy-adapter removal and termination of already-admitted runs are not implemented. Admitted streams/background runs may finish.

### Changed

-   Dependency update for an open Dependabot alert in the bundled agent runtime: `hermes/uv.lock` moves oauthlib to 4.0.1.

## [1.6.1] - 2026-11-06

### Fixed

-   Dashflows BETA (Experimental, default off): evidence inspection with searchable account lists and executive hover summaries, a six-hour durable cache for pipeline date-range presets, and optional public snapshot links with account-scoped health reports.

### Upgrade notes / breaking changes

-   No breaking changes. Dashflows BETA stays off and hidden until an administrator turns it on under **Admin** > **Server Settings** > **Experimental**.

## [1.6.0] - 2026-11-06

### Added

-   Dashflows is available as a BETA under **Admin** > **Server Settings** > **Experimental**. It is off by default and hidden until an administrator turns it on.

-   **Experimental** has a restart control for startup settings such as Dashflows BETA, with a warning and confirmation before the existing in-place restart or manual steps path.

-   Version history can copy to a GitHub Enterprise host. On **Admin** > **Version History**, **GitHub host** stays `github.com` unless you set the host you open in a browser. GitHub Enterprise Cloud with data residency (`example.ghe.com`) uses `https://api.example.ghe.com`. Any other host, including GitHub Enterprise Server, uses `https://<host>/api/v3`. The token is a personal access token from that host. A saved sign-in is not sent to a different host, redirects are not followed, and private-network addresses stay blocked by the outbound check. See [Which GitHub host](./docs/how-to/versioning.md#which-github-host).

### Changed

-   Dashflows schedules are weekly or on demand, and manual refresh returns immediately while the dashboard updates in the background.

-   Admin runtime settings offer Off, Probe periodically (default), and Timed full warmup. Both active modes use a configurable interval, defaulting to five minutes. Existing explicit false and true settings select Off and full warmup respectively. Save and restart to apply.

-   Agent runtime warm-up checks health, skips model calls during active work or after recent successful requests, and probes one specialist on idle cycles. Cold or changed profiles warm with at most two calls at once. Concurrent warm-up requests are serialized.

-   Release images are built and pushed by GitHub Actions from the release tag, with provenance and an SBOM, instead of being built on a maintainer machine by default.

-   Dependency updates for open Dependabot alerts: undici 6.29.1 and 7.30.1, follow-redirects 1.16.2, multer 2.5.0, body-parser 2.4.0, zod 4.6.6, and fast-uri 3.1.9 (through ajv).

-   Dependency update for an open Dependabot alert (#255) in the bundled agent runtime: `hermes/uv.lock` moves opentelemetry-api to 1.45.1. The optional `otlp` extra now pins opentelemetry-sdk and opentelemetry-exporter-otlp-proto-http 1.45.1, and the optional `mistral` extra pins mistralai 2.10.1, because 2.4.8 does not allow the newer OpenTelemetry packages.

### Fixed

-   Incomplete imported agent teams save as drafts only. When drafts are off, an incomplete first save is refused clearly. Publishing or saving an emptied live team is also refused, and every refusal leaves the prior Live canvas and roster unchanged.

-   **Back** on an open version now returns to version history or the page that opened it instead of trapping you between the chromeless version page and its canvas.

-   A public chat PDF download now works in a signed-in browser session that also holds the public chat token.

-   File-capable specialists receive complete recent answers for report exports within the documented two-answer, 1 MiB limit, so long tables and final sections are not cut to the ordinary conversation preview.

-   When a harness turn times out, completed research prerequisites no longer substitute for an unfinished deliverable. Independent completed work and completed final results remain available.

-   Harnesses stop admitted specialist runs when their status connection fails, including nested specialist calls. Stop requests retry transient failures and briefly check that the run ended instead of treating a stopping acknowledgment as completion. Shutdown-interrupted runs also finish polling immediately rather than waiting for the run timeout.

-   Table-row parsing is now linear-time on long input. Sorting a chat answer table no longer slows down on a very long cell with a long run of spaces or tabs before the last character; currency codes and symbols before or after an amount sort as before. Host-name checks for outgoing HTTP requests also trim trailing dots in linear time.

-   **Pinned queries** in Server settings now shows **On** when `CUTTLELY_PINNED_QUERIES` is `1`, the same as `true`, to match what the server runs. Other values still show **Off**, and other switches are unchanged.

-   A page left open across a deploy or a server restart no longer stays on **Something went wrong** with `Failed to fetch dynamically imported module` when it opens another part of the app. The browser keeps a failed page chunk for the life of the tab, so every visit failed again until a full reload. Now the page waits until the server answers `/api/v1/ping` (for up to about a minute) and then reloads once. If the server does not answer in that time, or the chunk still fails right after that reload, the error says the server may have just restarted or been updated. The server answers 404 for a missing file under `/assets/` instead of the app page, sends files under `/assets/` with `Cache-Control: public, max-age=31536000, immutable`, and sends the app page with `Cache-Control: no-cache`. See [Render](./docs/how-to/render.md#deploys-and-data) and [Server settings](./docs/how-to/server-settings.md#restart).

-   The shared chat link and the embedded chat widget now show the paperclip attach button when **File Upload** is on for a chatflow, agentflow or harness chatflow, and send the picked documents with the question. Before, the button showed only when the flow took images. The uploads config response (`GET /api/v1/chatflows-uploads/:id` and the `uploads` field of the public chatbot config) adds `isFullFileUploadAllowed` and `fullFileUploadTypes`. See [Share and embed](./docs/how-to/share-and-embed.md).

### Upgrade notes / breaking changes

-   No breaking changes. Dashflows BETA stays off and hidden until an administrator turns it on under **Admin** > **Server Settings** > **Experimental**.

## [1.5.2] - 2026-11-03

### Added

-   While a harness run is in progress, the run card in the app chat and in the embedded chat widget shows a live status line, such as `sql_analyst is running a SQL query…`, a status on each running specialist row, and a ticking timer. The line follows only the steps the run reports (route, specialist, tool and handoff). Screen readers hear a new status at most once every few seconds. Optional playful lines appear during long steps; turn them off per chatflow in **Configuration** > **Chat** > **Enhanced Status Messages** (on by default), which the widget also follows. The finished card is unchanged. See [Read the run card](./docs/how-to/harnesses.md#read-the-run-card). [#396](https://github.com/cuttlely/cuttlely/pull/396).

-   Tables in chat answers can be sorted by column. Click a column header, or press Enter or Space on it, to sort ascending, then again for descending. Numbers, amounts with a currency, percentages and unambiguous dates sort by value, ID and code columns sort as text, values such as `n/a` or `unknown` stay last, and rows keep their original order until you click. It works in the app chat and, once an answer finishes, in the embedded chat widget. Sorting changes only the view: the answer text and conversation memory are unchanged, and nothing is sent to the model or a database. See [Sort answer tables](./docs/how-to/answer-tables.md). [#398](https://github.com/cuttlely/cuttlely/pull/398).

### Changed

-   More varied playful status lines on the running harness card, with no repeats until each set has shown. [#399](https://github.com/cuttlely/cuttlely/pull/399).

### Fixed

-   Agentflow template variables now insert text containing dollar-sign sequences, such as `$'`, `$&`, `$$`, `$1` or `` $` ``, exactly as written. Before, a value such as `SELECT 'a$''b' AS x` in `{{ question }}`, `$flow`, `$vars`, `$form`, `$webhook`, `$iteration` or a node output could arrive changed. [#397](https://github.com/cuttlely/cuttlely/pull/397).

### Upgrade notes / breaking changes

-   No breaking changes. Enhanced status messages are on for every chatflow by default; turn them off per chatflow under **Configuration** > **Chat** > **Enhanced Status Messages**. Answer tables need no setting.

## [1.5.1] - 2026-11-02

### Added

-   **Admin → Agent runtime → Evidence budget (bytes)** controls how much protected source detail specialists receive for analysis. An optional specialist override is preserved in canvas exports and imports. The default remains 40000 bytes; larger budgets coordinate evidence extraction and runtime inline-result limits without changing source reports, output-token limits or validation. See [Set the evidence budget](./docs/how-to/evidence-budget.md). [#392](https://github.com/cuttlely/cuttlely/pull/392).

### Fixed

-   Specialist runs now use the selected context model, so the configured evidence budget cap applies, both for a routed turn and for `run_specialist`. Before, runs sent the profile alias, so large-context models got less evidence than the configured budget and small-context models missed their model-specific cap. Specialists on the default budget, or with a fallback model, keep their current behavior. [#395](https://github.com/cuttlely/cuttlely/pull/395).

-   Importing an exported chatflow, with or without the import wizard, and **Sync Nodes** now keep a connection whose saved output handle lists a single class, such as `chatOpenAI_0-output-chatOpenAI-ChatOpenAI`, or no class. Before, such connections were removed with "the output it came from is no longer on …", which left the chain without its chat model or memory so it could not chat. Handles that list several classes, and anchor names that contain dashes, match as before. Older exports that were already imported and saved without these connections need them connected again, or the export imported again. Refs [#362](https://github.com/cuttlely/cuttlely/issues/362). [#393](https://github.com/cuttlely/cuttlely/pull/393).

### Upgrade notes / breaking changes

-   No breaking changes. The evidence budget default stays at 40000 bytes, so answers are unchanged until you raise it. A new value applies after a restart. Flows imported before 1.5.1 that lost a chat model or memory connection need it connected again, or the export imported again.

## [1.5.0] - 2026-11-01

### Added

-   SCIM v2 User and Group provisioning is available at `/api/v1/scim/v2`, with discovery, case-insensitive name filters, paging, stable resource ids, and standards-shaped errors with correlation ids. User PATCH ignores well-formed unsupported attribute paths, including Entra ID's default `title` and enterprise-extension mappings, while refusing `id`, `password`, `roles`, and a malformed `path` value; pathless operations ignore keys they do not support. Pathless Add and Replace merge only attributes present in `value`, repeated query parameters return `400 invalidValue`, and `externalId` matching is case-sensitive on every database. User updates and recreation refuse global email collisions without regard to case. Group membership PATCH operations run in request order, and Remove on `members` without a value removes all members through the usual mapping reconciliation. Creating a previously deleted group restores its stable id. Bearer authentication precedes the bounded SCIM JSON parser, and parser failures appear in the 30-day Operations view. Operations counts and timestamps use database aggregates, with at most 20 recent errors returned. **Auth / SSO** manages the bearer lifecycle, group-to-team mapping previews and confirmations, and assignment ownership. Mapped roles cannot be changed into Owner or Auth / SSO administration roles or deleted, mapped teams cannot be deleted, and a person with a current SCIM link cannot be removed directly from the organization. Conflicting mappings remove mapping-owned access for the affected user and team, while manual membership stays unchanged. User deletion removes provider group memberships, and deactivation closes that user's open authentication links across organizations. Group names are case-insensitively unique per organization. Group, mapping, refused administration changes, and counted five-minute authentication-failure windows are audited without storing group labels. Recorded fixtures follow the providers' published request examples and do not claim certification. See [Configure SCIM](./docs/how-to/auth-sso.md#scim-provisioning) and the [SCIM API](./docs/reference/scim-api.md). [#361](https://github.com/cuttlely/cuttlely/pull/361).

-   **Tidy layout** on the harness canvas rearranges the cards: Harness Prime and its chat model first, one row per Harness Specialist with its wired cards to the right, and sticky notes and unwired cards in a last column. It moves cards only; connections, settings and card ids do not change. It rearranges the canvas; Save to keep it. **Undo** in the message, or Ctrl/Cmd+Z, puts the cards back until you move, add or remove a card, or save. See [Tidy the layout](./docs/how-to/harnesses.md#tidy-the-layout). [#374](https://github.com/cuttlely/cuttlely/pull/374).

-   Trusted-output CSV reports have an opt-in `escapeFormulas` setting on the CSV contract, off by default. When it is on, a header or cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'`, which keeps spreadsheet apps from treating the cell text as a formula. Plain signed numbers such as `-5`, `+5` or `-1e3` are left unchanged. With the setting off, files are exactly as before. See [Trusted outputs](./docs/reference/trusted-outputs.md). [#373](https://github.com/cuttlely/cuttlely/pull/373).

-   For a Harness Specialist with **Interpret protected evidence** on, the router can choose a self-contained synthesis (`answerMode: "synthesis"`) when the user asks for a concise or custom narrative. It uses the same source-identity and provenance checks and leaves out the appended factual report. Ordinary reports keep their complete factual sections, and native files are still delivered. For ordinary (non-synthesis) delivery with 2 to 12 captured Markdown reports, Cuttlely attempts one bounded selection of the verified reports the answer needs; it cannot rewrite them, add a query or hide an executed source failure, and a failed or invalid selection keeps all verified reports. [#382](https://github.com/cuttlely/cuttlely/pull/382).

-   A `renderWhen` outcome condition can set `otherwisePath`, so a lookup that ends unresolved delivers the source's own clarification text as is instead of failing, and the interpretation of a later resolved report uses only the matching report captures. See [Trusted outputs](./docs/reference/trusted-outputs.md). [#387](https://github.com/cuttlely/cuttlely/pull/387).

### Fixed

-   Harness Prime reviews a proposed missing-scope clarification once against the request, conversation, selection and documented defaults before asking it, so a supplied but unfamiliar or misspelled name goes to the specialist that can resolve it instead of prompting the user again. A corrected plan must quote that text; otherwise the fixed question is asked. See [Harnesses](./docs/how-to/harnesses.md). [#388](https://github.com/cuttlely/cuttlely/pull/388).
-   Duplicating a harness from the canvas settings now creates the copy as a harness, listed under Harnesses, instead of as a chatflow. A duplicated pipeline likewise stays a pipeline.
-   A Markdown trusted-output contract can set an optional `renderWhen` condition on a source field, so a complete lookup that returns an unresolved outcome with empty report fields no longer rejects the whole response. Nonmatching outcomes remain evidence for resolution or clarification, and a later matching result still renders its factual output. Missing condition fields, query errors and truncated results still fail. Contracts without the condition keep their behavior. See [Trusted outputs](./docs/reference/trusted-outputs.md). [#386](https://github.com/cuttlely/cuttlely/pull/386).
-   Protected renderers keep references to the captures that produced their factual output, so a list selection survives unrelated conversation turns even when an unused query returned the same displayed record IDs with extra metadata. All verified evidence and existing source checks still apply. The Web Browser tool gains an optional source-text mode that reads bounded excerpts of the real page and records the exact destination; the summary mode stays the default. [#385](https://github.com/cuttlely/cuttlely/pull/385).

-   Unsupported interpretation gets up to two tool-free repairs against the original captures and validator, with no SQL rerun; if it still cannot be verified, factual delivery continues. Validated unmapped prose without model-made files is delivered as written instead of being rewritten by Harness Prime. A run whose verified sections all completed is recorded as succeeded even when an earlier tool attempt failed; missing routed sections and failed specialists still count as errors. A refused argument retry no longer turns another pin's completed stamped report into a missing section. Application identifiers such as `api://default` are no longer hidden as local paths, and a Hermes connection failure shows its network error code. [#382](https://github.com/cuttlely/cuttlely/pull/382).

-   When one interpretation uses captures from several sources, each capture keeps its own evidence scope: a mapped report keeps the fields its author selected, and an additional authorized query result uses the verified-capture and passthrough rules. Valid facts from that additional result are no longer refused or dropped during repair. Retrieval excerpts handed to Harness Prime are labeled as internal context instead of a source list, and Harness Prime is told to keep the citations that support the answer without appending those snippets or unused retrieval hits. That instruction is added only when a completed specialist result carries sources. [#380](https://github.com/cuttlely/cuttlely/pull/380).

-   Literal provenance gives numeric HTML references the same meaning in answers and captured evidence. Escaped timestamp offsets, currency symbols and percentages no longer create false business quantities; unsupported quantities and denominations still fail validation. [#379](https://github.com/cuttlely/cuttlely/pull/379).

-   Documentation companions with invalid citations receive one bounded tool-free repair against their original captured sources. The same exact-URL validator checks the repair; a still-invalid result stays unavailable without changing the protected business report or requerying data. [#379](https://github.com/cuttlely/cuttlely/pull/379).

-   A documentation citation repair now names captured sources by their listed IDs, and the runtime writes the links to those sources. A repair that chose the right captured documents is no longer refused because a URL was copied inexactly. The citation validator, role restrictions and single bounded repair are unchanged; an unknown source ID, malformed structured reply or oversized result leaves the companion unavailable as before. [#384](https://github.com/cuttlely/cuttlely/pull/384).

-   Protected interpretation accepts a configured reporting symbol as metadata without an amount, while retaining typed amount and denomination checks. Currency rejections provide bounded literal feedback to the tool-free repairs and opt-in private author diagnostics. [#378](https://github.com/cuttlely/cuttlely/pull/378).

-   Successful Web Browser calls can supply turn-scoped visited-page receipts to a documentation-only companion of a protected report. HTTP/network failures and non-web or credential-bearing URLs cannot supply citation evidence; analyst and executable roles keep their existing restrictions. [#378](https://github.com/cuttlely/cuttlely/pull/378).

-   Path masking recognizes opening backtick code fences without treating the entire block as one quoted path. Public URL examples remain readable, while local paths inside code and inline spans retain masking in full text and streams. [#378](https://github.com/cuttlely/cuttlely/pull/378).

-   Source-capture receipts fit below the worker’s MCP spill threshold, including JSON envelope escaping. Complete report context stays inline; sampled evidence is reduced before omitting an oversized overview. [#377](https://github.com/cuttlely/cuttlely/pull/377).

-   A rejected pinned-query argument retry no longer discards a completed stamped report from the same source and turn. Missing results, changed stamps and executed query failures still fail verification. [#377](https://github.com/cuttlely/cuttlely/pull/377).

-   Markdown citations keep their HTTP(S) destinations during path masking, including streamed links, nested parentheses and adjacent links. Local paths in link labels, destinations and quoted titles remain hidden. [#377](https://github.com/cuttlely/cuttlely/pull/377).

-   Interpreted captures can expose a bounded complete factual overview alongside sampled notes, and literal provenance checks original values independently of context clipping. Protected analysis recognizes source percentage bands across equivalent dash and word displays without treating their endpoints as point measurements. Tool-free repair receives bounded rejected literals and uses the same source selection as the original validator. [#376](https://github.com/cuttlely/cuttlely/pull/376).

-   Unmapped factual answers retain validated narrative evidence instead of being reduced to a table of identifiers. Harness planning can ask a fixed question for essential missing scope before running a specialist. Protected interpretation recognizes equivalent source timestamp displays without accepting invented times or business quantities, and tool-free repair retains more evidence for a single captured report. [#375](https://github.com/cuttlely/cuttlely/pull/375).

-   Agent-team follow-ups can retain the exact source-backed record selection and order across shortened history and specialist changes. The shared router distinguishes factual presentation from analysis and recognizes shared query scopes when choosing an owner for a complete deliverable. Protected analysis gets tool-free, revalidated repairs for unsupported claims (up to two), and an unmapped source fallback presents bounded business records instead of nested field paths. Equivalent duration abbreviations and written monetary scales retain unit and denomination checks. See [team tuning](./docs/how-to/tune-agent-team.md#carry-intent-and-record-scope-between-turns). [#372](https://github.com/cuttlely/cuttlely/pull/372).

### Upgrade notes / breaking changes

-   **Back up first.** The first start of 1.5.0 adds the SCIM provisioning tables. Back up your data directory, including its encryption key, or your database before you upgrade. Existing users, sign-in methods, sessions and API credentials are unchanged, and the SCIM endpoint refuses every request until an administrator creates a SCIM credential on **Admin** > **Auth / SSO**.
-   **For SCIM-provisioned users, the identity provider decides who is active.** A manual disable in Cuttlely is reversed by the next provider update that sends `active: true`, so disable or unassign provisioned people in the identity provider instead. Accounts not linked through SCIM stay managed in Cuttlely.
-   **`TOKEN_HASH_SECRET` also covers the SCIM credential.** After rotating it, SCIM requests fail authentication until an administrator uses **Rotate** with no overlap, or **Revoke** and then **Create**, and enters the new value at the identity provider.
-   Coming from 1.4.8 or earlier, read the [1.4.9 upgrade notes](#149---2026-10-31) first.

## [1.4.10] - 2026-11-01

### Added

-   Trusted-output CSV reports are delivered with their source tables: complete rows, up to the contract limit. The CSV contract may set `maxRows` from 1 through 10,000 (the default stays 100) to attach a complete table of up to that many rows, and `reportPath` to append a source-owned Markdown report after the attachment note. Delivery is refused when the table is incomplete, over the contract limit, or the report is missing; the model cannot supply a replacement. A specialist can have up to 32 trusted-output contracts, up from 16. See [Trusted outputs](./docs/reference/trusted-outputs.md). [#369](https://github.com/cuttlely/cuttlely/pull/369).

### Changed

-   The settings panel of the **Postgres (MCP)** node is redesigned. It is listed as **Postgres (MCP)** in a **Database** group, and searching `postgres` or `mcp` still finds it. Its fields sit in **Data source**, **What it can see**, **Model**, **Limits** and **Advanced**, with clearer labels. A badge says where queries go, and a list that cannot load shows a note with **Retry**. Wired cards show **Used by:** and **Data:** notes. Run trace chips read like **Query · 4 rows**, and a result table has **Show SQL**, **Copy** and **CSV** (**Copy preview** and **Preview CSV** when the run card kept only part of the result). The settings panel is wider, can be resized by dragging its edge (the width is remembered in the browser) and has an **Expand** button. The analyst extras show only when the server's analyst settings turn them on, and those settings are off by default: the searchable pinned query list, where a long list starts folded and a pin opens in a dialog, needs `CUTTLELY_PINNED_QUERIES`, and the **Sandbox** badge needs `CUTTLELY_ANALYST=auto`. Labels are display only: saved harnesses, node names, field names and runs are unchanged. A new Postgres (MCP) card starts with **Query** ticked; saved cards keep their tools. See [Analyst mode](./docs/how-to/analyst.md#the-postgres-mcp-card). [#370](https://github.com/cuttlely/cuttlely/pull/370).

### Fixed

-   A JSON setting on a node, credential or document store whose saved value is only whitespace or is not valid JSON, for example a value cut off partway, no longer crashes the page with "Unexpected end of JSON input". The JSON editor opens it as an empty object (`{}`) and writes nothing back until you edit it; valid values open as before. An agentflow node whose saved built-in tool list cannot be read shows no built-in tools, and a multi-select field whose saved value cannot be read shows nothing selected, instead of crashing the page. [#367](https://github.com/cuttlely/cuttlely/pull/367).

-   When a page throws while it loads or renders, Cuttlely shows a short error page with **Reload**, **Go home** and collapsible error details instead of the default router error screen. [#367](https://github.com/cuttlely/cuttlely/pull/367).

## [1.4.9] - 2026-10-31

### Added

-   **Auth / SSO** in **Admin** shows which method ordinary sign-in uses, **Local login**, **Generic OIDC** or **WorkOS**, to an owner or a role with **Authentication: Manage**. Changing the method needs a recent sign-in, a review step and typing `END SESSIONS`, and it ends every interactive session; API credentials stay enabled. Until an active owner has a usable local password, the page and an application banner say that owner recovery is not ready, and activating WorkOS or generic OIDC is refused. See [Choose the sign-in method](./docs/how-to/auth-sso.md). [#352](https://github.com/cuttlely/cuttlely/pull/352), [#360](https://github.com/cuttlely/cuttlely/pull/360).

-   **Generic OIDC** sign-in can be configured, tested and activated from **Admin** > **Auth / SSO**. It uses guarded provider discovery, PKCE, one-time sign-in transactions stored in the database, identity links scoped to the provider, and the same Cuttlely database session as the other methods. The public callback address must use HTTPS, except on `localhost`, `127.0.0.1` and `::1`. Email and its assurance come from one response: the ID token when it carries both (a qualifying `xms_edov` claim counts), otherwise UserInfo after its subject matches the ID token. **Test sign-in** passes only when ordinary sign-in would accept the returned identity, and activation stays unavailable until a test passes. Invitations and password acceptance follow the active method, and the Audit log shows OIDC outcomes, configuration fingerprints, issuers, subjects when present and the assurance basis. Generic OIDC sign-out returns straight to Cuttlely. [#359](https://github.com/cuttlely/cuttlely/pull/359).

-   **Owner recovery** is always available from the sign-in page for any active owner with a usable local password, whatever sign-in method is selected. It creates a normal Cuttlely session marked as recovery use, has stricter per-address and per-account throttling, and records every attempt as a high-severity audit event. A successful recovery writes a structured warning and shows an administrator alert until someone with **Authentication: Manage** acknowledges it; when SMTP is configured, owners also get a best-effort email. `CUTTLELY_LOCAL_ADMIN` is not needed for recovery; it still controls the older owner sign-in route. [#360](https://github.com/cuttlely/cuttlely/pull/360).

-   Harness Specialist can explicitly allow verified native read-only SQL when no tested pin covers a request, with the existing database guards and at most two such calls per specialist turn, and the optional **Interpret protected evidence** adds a labeled, source-grounded readout before the unchanged source facts. Both are off by default. See [Trusted outputs](./docs/reference/trusted-outputs.md). [#355](https://github.com/cuttlely/cuttlely/pull/355).

-   Trusted-output contracts can declare a monetary reporting symbol, so a readout can show a value such as `$1.25M` when the source has no currency code. An explicit source denomination wins, compact K/M/B values must match the rounding of the actual monetary source fields, and counts and percentages keep their source units. [#356](https://github.com/cuttlely/cuttlely/pull/356).

-   Markdown trusted-output contracts can opt in to private diagnostics for rejected numeric interpretation claims (`interpretationDiagnostics: true`). A separate author-only endpoint returns them and refuses API credentials; answers, traces and validation decisions are unchanged, and collection is off by default. [#357](https://github.com/cuttlely/cuttlely/pull/357).

### Changed

-   WorkOS, generic OIDC, Local login and owner recovery use the same Cuttlely database session and browser cookie. Every session request and every owned API credential request checks the user's current status, so disabling a user refuses their next call. A new API credential records the signed-in user as its owner, and one created through another API credential inherits that owner. Deactivating a person only in WorkOS does not end an existing Cuttlely session; disable the user in Cuttlely as well, or wait for the session to expire. [#360](https://github.com/cuttlely/cuttlely/pull/360).

-   Every sign-in method switch increments the authentication epoch and ends all interactive sessions. A staged switch is a single-use database record that expires after ten minutes and can be applied by another server process. Staging and applying each allow 10 requests per client address in 15 minutes, counted in each server process. [#352](https://github.com/cuttlely/cuttlely/pull/352), [#360](https://github.com/cuttlely/cuttlely/pull/360).

-   A WorkOS sign-in never counts as recent authentication for a method change: **Auth / SSO** sends a WorkOS administrator to **Owner recovery**, and while Local login is active **Sign in again** opens the local password form. A local password or owner recovery session counts for ten minutes, also while generic OIDC is active; an OIDC sign-in counts only with a qualifying `auth_time`. [#359](https://github.com/cuttlely/cuttlely/pull/359), [#360](https://github.com/cuttlely/cuttlely/pull/360).

-   **Auth / SSO** shows when the sign-in method last changed and how many sessions that change ended. A changed saved WorkOS client identity pauses automatic email and invitation linking until an administrator signs in again and acknowledges the warning; the acknowledgment ends interactive sessions, is recorded, and restores linking. [#360](https://github.com/cuttlely/cuttlely/pull/360).

-   Creating the first owner on a fresh owner-only installation, through browser setup or `pnpm user`, selects Local login in the same database transaction, so `/signin` shows the owner password form. A sign-in method that is already selected is left unchanged. [#360](https://github.com/cuttlely/cuttlely/pull/360).

-   API credentials cannot be created or updated with `authentication:` permissions, and the `/api/v1/authentication-settings` routes need a signed-in session. WorkOS sign-out deletes the Cuttlely session first, then ends the hosted AuthKit session, and goes to `/signin` if the hosted logout address cannot be created. [#360](https://github.com/cuttlely/cuttlely/pull/360).

### Fixed

-   Chatflow import, including the migration wizard, now refreshes nodes saved with no version or an older version to the current node, fills settings that have no saved value with their defaults, keeps each connection's edge reference in the node input it feeds, and lists connections that need attention. **Sync Nodes** runs the same steps and is now offered for nodes saved with no version. Agentflow v2 nodes are not changed. Flows imported with the migration wizard in 1.4.8 need a one-time repair: **Sync Nodes** where it is shown, otherwise exporting the flow and importing it again; see the upgrade notes. [#364](https://github.com/cuttlely/cuttlely/pull/364).

-   Chat model nodes no longer pass `NaN` as the temperature when the **Temperature** field is empty or is not a number. ChatOpenAI and 26 other chat model nodes now leave the temperature out in that case, so the model library's default applies; AWS ChatBedrock used `0.7` for an empty field before and now also leaves it out. [#363](https://github.com/cuttlely/cuttlely/pull/363).

-   Mixed harness answers keep separately requested documentation guidance next to a protected business report when the guidance comes from a separate documentation specialist that uses a Retriever Tool, has no MCP servers, shell, code execution, file access or protected-output contracts, and cites HTTP(S) source URLs its retriever returned in the same turn. Protected facts and files keep their existing validation and are not rewritten. See [Documentation alongside a protected report](./docs/reference/trusted-outputs.md#documentation-alongside-a-protected-report). [#365](https://github.com/cuttlely/cuttlely/pull/365).

-   Protected interpretation accepts written dates and date ranges with an explicit year, in English day-first or month-first form, when both endpoints appear in the source, and treats bold numbered Markdown markers as formatting. Unsupported amounts, percentages and counts are still checked. [#358](https://github.com/cuttlely/cuttlely/pull/358).

### Upgrade notes / breaking changes

-   **Flows imported with the migration wizard in 1.4.8.** Open each one. If the canvas shows **Sync Nodes**, click it. If it does not, the flow's nodes are already at their current versions and Sync Nodes is not offered; instead, select **Export Chatflow** in the canvas settings menu, then choose the import item in the same menu and select the exported file, or the original file you imported in 1.4.8. The migration wizard opens the result on the same canvas and rebuilds each connection's reference from its edge. It does not carry credentials or password, file and folder fields, so select the credential again on each node the wizard lists and fill those fields in again. In either case, then select **Save** and **Publish**, so Live serves the repaired version. Sync Nodes and the import change only the open canvas until you save, and a save goes to the draft, so a flow served only through the API or an embed stays broken until all steps are done.
-   **WorkOS installs: give an owner a local password.** From source, in the repository root, run `pnpm user --email <owner email>` with the email of the earliest active owner and enter a password at the prompt. With Docker Compose, run `docker compose exec -u node -it cuttlely pnpm user --email <owner email>`. With `CUTTLELY_LOCAL_ADMIN` off, the command accepts only the earliest active owner; to set the password of another existing owner, add `CUTTLELY_LOCAL_ADMIN=true` (with Docker Compose, `-e CUTTLELY_LOCAL_ADMIN=true` after `exec`). Until an active owner has a usable local password, administrators see a banner that owner recovery is not ready, and **Auth / SSO** refuses to activate WorkOS or generic OIDC. See [In a terminal](./docs/how-to/sign-in.md#in-a-terminal).
-   **WorkOS users sign in again once.** On the first start of 1.4.9, Cuttlely ends the older WorkOS browser sessions once, so those users sign in again one time. Local-user sessions and API credentials are unchanged.
-   **API credentials from before 1.4.9 have no recorded owner.** They keep working but are not tied to a user, so disabling a user does not refuse them. The API credentials list marks them for review or rotation.
-   **Empty chat model temperature.** A chat model node with an empty **Temperature** now uses the model library's default; on AWS ChatBedrock that replaces the earlier `0.7`. Enter a value to keep a fixed temperature.

## [1.4.8] - 2026-10-30

### Added

-   **Allow HTTP building blocks to call localhost** (`HTTP_ALLOW_LOCALHOST`) in **Admin** > **Server Settings** > **Security & network** > **Building blocks** lets HTTP building blocks, such as **HTTP** and **Execute Flow**, call `127.0.0.0/8`, `::1` and `localhost`. It is off by default and applies on the next request without a restart. When on, any flow author can reach any service listening on the server's own localhost. Private ranges, link-local and cloud metadata addresses, `0.0.0.0`, `::`, and every `HTTP_DENY_LIST` entry stay blocked. With `HTTP_SECURITY_CHECK=false` the switch changes nothing. See [Server settings](./docs/how-to/server-settings.md#let-http-building-blocks-call-localhost). [#350](https://github.com/cuttlely/cuttlely/pull/350).

-   **Maximum concurrent agent runs** (`CUTTLELY_HERMES_MAX_CONCURRENT_RUNS`) in **Admin** > **Server Settings** > **Agent runtime** > **Limits** sets how many agent runs the agent runtime works on at once. It defaults to `10` and accepts `1` to `50`, or `0` for unlimited; negative values and values above 50 are refused. It applies after a restart. The page warns about memory and CPU above 25, and more strongly for unlimited. See [Server settings](./docs/how-to/server-settings.md#maximum-concurrent-agent-runs). [#350](https://github.com/cuttlely/cuttlely/pull/350).

-   Optional per-specialist **Trusted outputs** bind a tested query hash to exact source Markdown fields, a verified monthly-utilization PNG or an exact source table CSV (up to 100 rows). The server uses the actual captured result and native attachment transport, replaces conflicting model output, preserves source section captions and reference blocks, and skips Harness Prime rewriting. Empty remains off; failures and unsupported sections are explicit. See [Trusted pinned-query outputs](./docs/reference/trusted-outputs.md).

-   Harness Specialist **Capacity wait (seconds)** can wait up to 60 seconds when the agent runtime rejects a new run because all concurrent-run slots are busy. It defaults to `0`, off, honors `Retry-After` and the turn budget, and does not rerun accepted turns or tools.

-   The PostgreSQL MCP pinned-query editor adds typed parameters, **Test & save** stamps, and best-effort audit entries for query changes and successful tests.

-   Agent Team lists have card and table views, model/tool/MCP icons, category chips and editing, sorting, and search by name or category.

-   **Agent run time** in **Admin** > **Server Settings** > **Agent runtime** configures specialist and nested-task waits. It defaults to four minutes; set 300 seconds for five minutes or `0` for unlimited, then restart. The whole-turn budget and cancellation still apply.

-   Harness Specialist **Pin first** can run one matching pinned query and render its answer before any specialist model call. Rule patterns match with a 50 ms limit per pass, and a pattern that runs longer is a miss. The option defaults to off.

-   Harness Specialist **Answer direct** can return an eligible single-step answer without a Harness Prime write-up. The option defaults to off.

### Changed

-   HTTP building blocks also refuse the unspecified IPv6 address `::`, like `0.0.0.0`, and a host name listed in `HTTP_DENY_LIST` is now refused by name as well as by the addresses it resolves to. [#350](https://github.com/cuttlely/cuttlely/pull/350).

-   Guarded PostgreSQL queries run faster with fewer database round trips and JIT disabled for catalog checks; user statements retain the login JIT setting.

-   The Harness Specialist **Handoff limit** tooltip now says what each value does: default 4,000, empty or `0` means the default, `-1` means no limit, and other values are kept from 160 to 20,000.

-   Analyst run traces add `sqlHash`, plus `sql` and `sqlTruncated` when `CUTTLELY_ANALYST_TRACE_PREVIEW` is on; SQL previews are redacted and capped at 4 KB.

-   The PostgreSQL MCP node's read-only query checks make fewer round trips: their own catalog reads no longer each open and release a savepoint, the allowed-function list resolves in one query, evaluating every entry in order even when no user function matches so lookup errors preserve legacy refusals, and the ACCESS SHARE locks on the selected tables and views go out in one round trip as LOCK TABLE lists over the same relations in the same order, with ONLY before every name so a listed table's inheritance children and partitions are not locked through it, and SELECT 1 FROM ONLY ... LIMIT 0 kept in place for a materialized view or foreign table. The remaining catalog reads are sent ahead in transaction-local batches and consumed once by the same JavaScript checks, in the same order; post-lock rechecks and the post-statement comparison stay in place. Queries with no routine calls still skip allowlist resolution, so a malformed signature does not cause a new refusal.

-   Analyst Postgres queries (a Postgres URL credential, `CUTTLELY_POSTGRES_URL`, the PostgreSQL MCP node and auto storage on Postgres) whose first page holds every row run their statement once instead of four times: the row count, the column type probe and the row length pass now run only when the first page is full or cut, and a result that pages is unchanged. Each transaction the query opens starts in one round trip, the PostgreSQL MCP node reuses its table selection summary for 30 seconds instead of opening a connection on every call, and the run trace's query step records per-step timings (`timings`), with the database's share (`dbMs`, every round trip to Postgres) apart from the connect (`connectMs`) and Cuttlely's own time (`cuttlelyMs`).

-   The UI HTML sanitizer uses dompurify 3.4.17. [#349](https://github.com/cuttlely/cuttlely/pull/349).

### Fixed

-   HTTP building blocks that call a host name, such as **HTTP**, **Execute Flow**, the API loader and the request tools, connect again on Node 20 and later. The connection still goes only to the address that was checked; it failed with `Invalid IP address: undefined` before. [#350](https://github.com/cuttlely/cuttlely/pull/350).

-   Publishing a specialist again with changed pinned-query parameters, under the same name, now gives the agent the new tool schema on its next start instead of the old one, and a changed connection no longer leaves that specialist without tools. Unchanged connections are reused, and public tool names stay the same. A tool call that is running while such a change is published can fail; it is not retried. [#351](https://github.com/cuttlely/cuttlely/pull/351).

-   Trusted PNG/CSV replay through a Harness card returns real in-memory previews without persistent storage or successful chat-download events. Compare remains text-only; normal delivery still requires storage success within the turn deadline.

-   Pinned and SQL fast-path answers no longer fall back to the slower handoff on long results that contain URLs or ellipses. Tool details are masked by one JSON-aware step in every event, the returned payload and the trace, so they stay valid JSON, including a string that is itself JSON. A string in a tool detail that still holds an absolute path after text masking, such as `a|/srv/x.csv`, is replaced as a whole; a URL keeps `,` and `;` in its query or fragment, and the workspace folder or a `file://` address after it is still replaced. A label such as `Q3..Q4` is no longer read as a path. Answer text keeps the existing masking. [#345](https://github.com/cuttlely/cuttlely/pull/345).

-   A HARNESS canvas id now works on the public `POST /api/v1/prediction/:id` route. It runs the Live (published) canvas, returns a `sessionToken` bound to the chat id, and needs the bound API key to list the harness. File uploads there are refused with 400; send them to a chatflow with a Harness card.

-   Guarded PostgreSQL queries, pins and `describe` samples work for a login whose role sets `default_transaction_read_only = on`. Validation opens a short read-write transaction only to create a temporary view, which is always rolled back; queries run in a read-only transaction. A read-only standby and a login without `TEMP` now get separate, plain messages instead of one shared one.

-   On a PostgreSQL MCP node that offers only pinned queries, a call by the node's own name no longer runs the first pin with the wrong arguments and pauses the tool; it returns an expected error naming the pins and their parameters. The analyst retry names the pins instead of the query tool, and a miss is logged as a `pinned query` step that says the analyst did not run a pinned query.

-   User Management can change an existing user's role: **Change role** on a row lists that person's teams and changes the role on one. The team role route now refuses a change to your own role (403; was 409), and a change to an organization owner's role by anyone who is not an organization owner. Someone who is not the organization owner can no longer change the role of, or remove from a team, a person whose team role has a permission they do not hold. `GET /api/v1/role` now also accepts `workspace:update`, so a team lead can load the role picker.

-   A harness specialist with the PostgreSQL MCP node that is not named `analyst` (its query tool is `mcp__<name>__query`) now gets its chat scope on every query call, so the run trace and the saved run keep that query step's row preview and `timings`, and its "show more" cursor stays with its chat.

-   Saving a shared draft now asks before it replaces a draft someone else saved after you opened the canvas. Reload shows their changes. Save anyway replaces them. Saving twice yourself does not ask, and an API save that sends no `expectedDraftHash` still replaces the draft.

-   Publish now checks the shared draft the same way a save does. If someone else saved the draft after you opened the canvas, Publish stops before anything goes live and offers to review their changes or publish their draft anyway. The publish route accepts `expectedDraftHash` and `overwriteDraftChanges`; a publish that sends no `expectedDraftHash` works as before.

-   When a save or a publish finds a draft someone else saved, a review screen now compares their draft with yours card by card and connection by connection. Changes that do not overlap merge on their own. Where you both changed the same card, connection, or setting, you see the changed fields side by side and pick yours or theirs. **Apply merge** puts the result on your canvas without saving it. Reload and Save anyway are still there.

### Upgrade notes / breaking changes

-   **Localhost access is off by default.** After the upgrade, HTTP building blocks still refuse `localhost`, `127.0.0.0/8` and `::1`. An owner can turn on **Allow HTTP building blocks to call localhost** in **Admin** > **Server Settings** > **Security & network**; the page marks it high risk, because any flow author can then reach any service on the server's own localhost. Entries in `HTTP_DENY_LIST` stay blocked either way.
-   **Concurrent agent runs apply after a restart.** **Maximum concurrent agent runs** defaults to `10`, the same limit the agent runtime used before. A saved change takes effect only after Cuttlely restarts.

## [1.4.7] - 2026-10-26

### Added

-   The Harness Specialist **Handoff limit** accepts `-1` for no limit: Harness Prime reads the specialist's whole answer, and a full context still shortens it.

### Fixed

-   Adding a person who already has an account to another team no longer fails with "A user with this email already exists". Add User now lets you pick an existing user (or enter their email), and that account is added to the team with the chosen role; their other team memberships are kept and no second account is created. Adding someone who is already on the team says so. New users are still created as before. [#320](https://github.com/cuttlely/cuttlely/pull/320).

## [1.4.6] - 2026-10-26

### Fixed

-   With **Return Source Documents** on, the Retriever Tool now puts a numbered `[n]` line before each chunk it shows the model, with the chunk's title and its http(s) URL when the metadata has them (`[n] title - url`), so a harness specialist can cite the page it read. An absolute file path in the metadata shows as the file name only. Harness Prime's `Sources:` list also adds a source's http(s) URL next to its name when the name is not already that URL. With the option off, the tool's output is unchanged. [#317](https://github.com/cuttlely/cuttlely/pull/317).
-   Start a new session (formerly Clear chat history) now clears the chat on screen and starts a new session; past messages are kept. [#318](https://github.com/cuttlely/cuttlely/pull/318).

## [1.4.5] - 2026-10-26

### Fixed

-   The PostgreSQL MCP node's read-only check now accepts read-only helper functions written as string-body SQL or PL/pgSQL (for example date, number and timestamp parsing helpers used in views) without adding them to Allowed functions; functions that write are still refused. Only helpers that pass every condition of the [user function rule](./docs/how-to/analyst.md#user-functions) qualify; for example a `VOLATILE` helper, or one that reads a table or view, still needs an entry, and a function you add to Allowed functions runs without this check, as before. [#315](https://github.com/cuttlely/cuttlely/pull/315), [How the selection is enforced](./docs/how-to/analyst.md#how-the-selection-is-enforced).

## [1.4.4] - 2026-10-25

### Fixed

-   Harness tool calls recover after a profile recompile refreshes the gateway token, so changing a model no longer makes MCP calls fail with `Unauthorized` until a restart. On a 401 the bridge reads the current token from its profile and retries that request once; a second 401 still fails. [#311](https://github.com/cuttlely/cuttlely/pull/311).

### Changed

-   Docs, READMEs and home page match what shipped in 1.4.3. [#295](https://github.com/cuttlely/cuttlely/pull/295), [#296](https://github.com/cuttlely/cuttlely/pull/296), [#297](https://github.com/cuttlely/cuttlely/pull/297).

## [1.4.3] - 2026-10-25

### Added

-   **Allowed functions** on the PostgreSQL MCP node lists your own SQL helpers, one `schema.fn(argtypes)` or `schema.fn(*)` per line. [How the selection is enforced](./docs/how-to/analyst.md#how-the-selection-is-enforced).

### Changed

-   While the startup profile compile runs, the harness gateway `GET /health` and `GET /api/v1/ping` return 503, and the start script waits for it. Once the wait cap passes, ping can return 200 while the compile is still running; chat and prediction stay at 503 until it finishes. `CUTTLELY_GATEWAY_STARTING_WAIT_SECONDS` defaults to 180 seconds and is capped at 300. [Agent runtime health](./docs/how-to/harnesses.md#agent-runtime-health).

### Fixed

-   1.4.3 compiles harness profiles from an older compiler again at startup, before the agent runtime reads them. `GET /api/v1/ping` answers 503 `boot recompile` while that pass is the startup gate, then 200. A profile that cannot be read or set aside is logged once and taken off the path the runtime loads. A link inside the profiles root is moved aside to a sibling `.quarantine` name; the target stays. A path outside that root is refused and left in place, never quarantined. A file already at that name is left unchanged. If every suffix is taken, or the move fails, that path is logged once and the profile stays failed. Warm-up holds the profile lock only while it compiles, then waits for the runtime. The rest of the service still comes up. The start script waits at most 300 seconds.
-   A lone Harness card on an agent keeps `harness`, so existing flows that call `tool:harness` still run. When two or more Harness cards are on one agent, each gets its own tool name with a unique suffix.
-   The Current Date Time tool can format the local date and time in an IANA timezone. Set **Timezone** on the node, or `CUTTLELY_DEFAULT_TIMEZONE` when that field is empty. A call can pass `timezone`, and that value wins. With none set, the JSON string is unchanged. An unknown timezone returns `error` and does not crash the call. At `2026-10-24T01:30:00Z`, `America/Chicago` reports `2026-10-23`. [Current date and time](./docs/reference/current-date-time.md).
-   The assets preset fetch judges an IPv4-mapped IPv6 address by the IPv4 address it contains, so a public address written that way can be fetched. Private, loopback, link-local, carrier-grade NAT, multicast, reserved and unspecified addresses in that form stay refused. 6to4 and NAT64 addresses are judged the same way. The former 6to4 relay prefix and the IPv6 documentation prefix stay refused.
-   Analyst (scoped): `regconfig` and `regdictionary` are refused while a table selection is set, unless passed directly as constants to the built-in text-search functions (`to_tsvector`, `to_tsquery`, `plainto_tsquery`, `phraseto_tsquery`, `websearch_to_tsquery`, `ts_headline`, `ts_lexize`). All other occurrences are refused, including `get_current_ts_config()`, result columns, variables, nested expressions, and I/O coercions. The same rule reads view, materialized view and policy bodies. Unknown parse-node tags are refused on PostgreSQL 14 and 16.
-   Analyst (scoped): The user-function rule is recursive with a depth cap that memoization cannot skip, and it vets stored BEGIN ATOMIC SQL bodies and default arguments. A BEGIN ATOMIC function is allowed on its own only when it touches no relation, including a selected one and including when no table is selected. The walker fails closed on unknown node tags and vets aggregate helpers and a selected sort operator. A 40-deep chain is refused; a 20-deep chain passes. Allow-listed function bodies are trusted by design; the entry admits that function, while its defaults and callees are still vetted.
-   PostgreSQL MCP node: **QUERY** now checks the functions a query calls with or without a table selection. Before upgrading, check two things. The node's database login needs `TEMP` on the database (granted to every login by default; if it was revoked, run `GRANT TEMPORARY ON DATABASE <database> TO <role>`), and a read replica cannot run these checks, so every node query there is refused: point the credential at the primary. A user function that is not read-only by the [user function rule](./docs/how-to/analyst.md#user-functions) is refused until it is listed in the node's new **Allowed functions** field.
-   Native macOS and Windows source installs cannot save or compile agent profiles. Run Cuttlely with Docker there.
-   A harness fixed and republished from the canvas after a failed startup compile answers again without a restart, instead of staying at 503 `harness unavailable`. A failed republish keeps the 503.
-   Removing a harness profile stays inside the profiles or workspaces folder: if a folder is moved out of it while the removal runs, the removal stops and the moved files are left alone. [#306](https://github.com/cuttlely/cuttlely/issues/306).
-   Deleting a harness also removes its agent runtime profile, its specialist profiles and workspaces, and revokes its gateway tokens. Startup logs leftover profiles of deleted harnesses.
-   The Harness Prime profile no longer starts specialist bridges, so startup no longer logs `The harness gateway is not configured for this profile` for it. Each specialist still starts its own bridge.
-   The harness assets specialist downloads logos and images through one checked fetch helper with a browser-like user agent; every redirect must resolve to a public address, and size and time are capped. A tool call whose result reports an error shows as failed in the trace, and a failed tool preview keeps its end.
-   Chat answers keep a plain `/` between words or numbers (for example `2,499 consumed / 6,672 entitled`) instead of replacing it with `a server path`. Real server paths are still hidden.
-   Creating a team keeps you on your current team, and the team switcher is shown to anyone in more than one team. Deleting a team that still owns credentials, variables, API keys, document stores or other records returns 400 and names them; nothing is removed.
-   The LangSmith upload-failure log records the credential id and key length only, never part of the key. Masked connection-string passwords are detected more reliably, so editing a credential cannot save a masked value.

## [1.4.2] - 2026-10-23

### Fixed

-   LangSmith traces from flow runs upload again with the flow's configured LangSmith credential and project, instead of a client with no credential and the `default` project. Harness model calls made in process during a harness tool run appear as child runs of that tool run in LangSmith; agent-loop specialist calls through the harness gateway and jobs run by another worker are not attached. A failed LangSmith upload is now logged with its status, path and flow id.
-   Editing a credential no longer overwrites its saved values with the placeholders the dialog shows. The credential dialog asks for the full URL when a masked URL is edited.

### Removed

-   The credential reveal endpoint and the UI call that used it.

## [1.4.1] - 2026-10-23

### Fixed

-   A harness called as an agent tool no longer sends a follow-up turn to the whole roster when Harness Prime's routing reply is not JSON. In that case Cuttlely reads a fenced or embedded JSON plan, asks once more for JSON only, and otherwise runs one default specialist: the new optional Harness Prime field **Default Specialist**, or the first specialist on the roster. The trace records only the reply's length, a short hash and the parse result, never the reply text. A Harness node used as an agent tool now routes the message the person sent, as a direct run does; the new **Tool Input** field (Additional Parameters) switches it back to the agent's task. A reload keeps the run header and token totals of a harness run as a tool. [Harnesses](./docs/how-to/harnesses.md).
-   An empty routing plan, or one that names only unknown specialists, runs exactly one step on the default specialist instead of no specialist.
-   Image links in Orchestrate and A2A answers keep their alt text: they read `![Image: <name>](url)` with the file's original name, so the watsonx Orchestrate CLI shows the image instead of `!(url)`. Reference-style `[label][attachment:...]` links and a bare `[Download ...]` label with no link no longer appear in answers.
-   Images and file downloads now show in watsonx Orchestrate. `/api/v1/orchestrate` and A2A sent only the answer text, so a harness diagram or deck never reached Orchestrate. The answer now ends with a signed link for each image (`![Image: name](url)`) and file (`[Download name](url)`) the run stored, streaming (one extra delta) and non-streaming. Each link opens only that file in that chat; `EXTERNAL_FILE_LINK_TTL_SECONDS` sets the lifetime (default 1 hour, at most 24 hours). A Tool Agent's model is now told a tool's files are attached automatically, so it no longer writes `attachment:` links that open nothing; such links are also removed from Orchestrate and A2A answers, streamed or not. `GET /api/v1/get-upload-file` serves a PNG, JPEG, GIF or WebP inline (with its image type and `nosniff`) when `download=true` is not set, so image links show in place; every other file stays an attachment. [Orchestrate](./docs/how-to/orchestrate.md#images-and-files-in-orchestrate-answers).

## [1.4.0] - 2026-10-23

### Fixed

-   The ChatOpenAI and Azure ChatOpenAI nodes honor the **Reasoning** toggle. With it off, a Reasoning Effort saved earlier is no longer sent: gpt-5.1 to gpt-5.x get `reasoning_effort` `none`, and gpt-5, o-series, GPT-6 and other reasoning models get no reasoning effort (GPT-6 models refuse `none`). This fixes `400 Function tools with reasoning_effort are not supported for gpt-5.6-luna in /v1/chat/completions` on a Tool Agent, an Agent node or a harness driven by gpt-5.6. **Reasoning Effort** has a **None** option. gpt-5.6 with any effort other than None, and every GPT-6 model, use the Responses API, because chat completions does not accept their function tools. GPT-6 models now actually send their Reasoning Effort and Summary in the request's `reasoning` field (before, LangChain dropped them for GPT-6 names), and gpt-6.1-sol gets effort `low` in place of `minimal`, which it refuses. Azure ChatOpenAI sends its Responses API calls to the resource's `/openai/v1/responses` endpoint with the deployment name as the model, as Azure requires, instead of the deployment path, which has no Responses endpoint. Calls on the Responses API keep a forced tool choice: `required`, `auto` and `none` now reach `/responses` (before, LangChain left them out, so a harness or agent that requires a tool call could answer without one), and a named function goes out as `{type: function, name}`.
-   Harness specialists can send PPTX presentations to the chat as downloads, next to PDF, DOCX, XLSX and CSV files. A PPTX is checked by its bytes like the other Office files: a ZIP with `[Content_Types].xml` and `ppt/presentation.xml`. [Harnesses](./docs/how-to/harnesses.md#call-the-harness-from-a-chatflow).
-   Harness answers show only file names: a path anywhere in a specialist's working directory, not just its chat folder, is shown as the file name. This also covers a specialist's failure message, wherever it appears: the agents list and trace, live progress, stored chat messages, the harness run history and Harness Prime's prompt, and also tool details, streamed specialist and Harness Prime text, analyst results, retrieved sources, single-tool answers and the saved chat turn. A folder whose name only starts with the workspaces folder's name is left as it is, and quoted text keeps its words around each path.
-   Harness Prime no longer adds a note about a step that failed when the answer was still produced, and no longer repeats the specialist's file list or folder paths. Files are attached to the chat once, as downloads.
-   PNG and JPEG images in the chat can be downloaded. The app chat and the messages dialog show a download button on each image card, and the share link and the embed show a download link under each image. A stored image downloads with its file name, and the embed reads it with the chat's session token when it has one. Images from other sites get no download.

## [1.3.2] - 2026-10-22

### Added

-   Harness specialists can send PDF, DOCX, XLSX and CSV files to the chat as downloads, next to PNG and JPEG images. The app chat, the messages dialog, the share link and the embed show a download card. Each file is checked by its bytes, with up to 4 files of 10 MB each and 20 MB per turn for images and files together. [Harnesses](./docs/how-to/harnesses.md#call-the-harness-from-a-chatflow).
-   A Harness Specialist **Preset** with one choice, **Assets**: a specialist named `assets` by default that makes PDF, DOCX, XLSX, CSV and PNG files with a shared style kit (palette, fonts, table and chart themes). [Make files with the assets preset](./docs/how-to/harnesses.md#make-files-with-the-assets-preset).
-   The agent runtime's Python has pinned image and file libraries: matplotlib, seaborn, plotly with kaleido, numpy, pandas, networkx, graphviz, diagrams, reportlab, python-docx, openpyxl, xlsxwriter and python-pptx. The Docker image adds Graphviz `dot` and the Inter, Noto and DejaVu fonts, and the Docker build workflow runs a smoke test that renders a PNG, a PDF, a DOCX and an XLSX. `CUTTLELY_HERMES_ASSETS=0` leaves the libraries out of `scripts/setup-hermes.sh`. [Image and file libraries in the agent runtime](./docs/reference/hermes-assets.md).
-   Each card on the Agent Team list has a delete button for owners and editors. A confirm dialog names the team, and the delete removes the team's canvas, chat messages, roster, specialists, playbooks, schedule, API key grants and run history. Anyone without delete permission gets 403.

### Fixed

-   Deleting a harness canvas now deletes its agent team in the same transaction, so no card is left behind without a canvas. On start, Cuttlely removes agent teams whose canvas was already deleted. A team whose canvas is gone shows a clear message when opened, and its card says the canvas was deleted and can be deleted.

### Changed

-   The public website home page has a new hero ("Your applications deserve agents", with a copyable `npx cuttlely start`) and is grouped into Teams, Cost and context, and Safe deploys, then Every flow an MCP server and one Integrations section that calls your flows from IBM watsonx Orchestrate, with the 72-second narrated demo video.
-   The version examples in the `cuttlely` package README, the Docker guide and the embed guide name 1.3.2.
-   When `npx cuttlely start` gives up waiting for the health check, it says to check the logs with `npx cuttlely logs` and then open the address once it answers, instead of saying Cuttlely is still starting.

### Fixed

-   A specialist with several tool nodes of one type, such as two Retriever Tool nodes, offered them all under the same name and sent every call to the first one. Each node is now offered under its own name input (made a valid tool name; nodes that share a name each get `__` and their node id as a suffix), and each call reaches the node it names.

## [1.3.1] - 2026-10-21

### Added

-   Docs: how to register a published chatflow as a remote MCP toolkit in IBM watsonx Orchestrate (`POST /api/v1/mcp/:id`). The ADK sample is `samples/orchestrate/bakery-hours.toolkit.yaml`. [Use a chatflow as an Orchestrate toolkit](./docs/how-to/orchestrate-mcp.md).
-   Published chatflows answer IBM watsonx Orchestrate native agents on `POST /api/v1/orchestrate/:id` and `POST /api/v1/orchestrate/:id/chat/completions` (OpenAI-style chat completions, streaming `thread.message.delta` frames, Bearer or `X-API-Key`, optional `X-IBM-THREAD-ID`). A flow without a bound API key is refused. A second overlapping stream on the same replica is `409`; queue mode with several API replicas does not share that lease. [Call a chatflow from Orchestrate](./docs/api.md#call-a-chatflow-from-orchestrate).
-   How-to and Larkfield Home orders demo samples for calling a published chatflow from IBM watsonx Orchestrate (`external_chat` collaborator `cuttlely_orders` behind native agent `larkfield_router`, and A2A 0.3.0 samples, not yet tested). Copy the YAML, fill in the host, flow id and key, and import that copy. A2A registration path and whether live-chat memory comes from `X-IBM-THREAD-ID` or from Orchestrate resending earlier turns stay open until the A2A live test. [Call a chatflow from IBM watsonx Orchestrate](./docs/how-to/orchestrate.md), [Record the Orchestrate demo](./docs/how-to/orchestrate-demo.md).
-   The same keyed chatflow also answers A2A 0.3.0 on `GET /api/v1/a2a/:id/.well-known/agent-card.json` and `POST /api/v1/a2a/:id` (`message/send`, `message/stream`, `tasks/get`, `tasks/cancel`). `A2A_PUBLIC_BASE_URL` is the public origin written on the card (no path, no trailing slash). Tasks are in-memory on that process. Shipped, not yet tested live with Orchestrate. [Call a chatflow over A2A](./docs/api.md#call-a-chatflow-over-a2a).
-   The website has an FAQ at `/faq/`, linked from the header, the footer, and the docs sidebar.
-   The website has a Flowise migration page at `/flowise/`, with `/migrate/` as an alias. It is linked from the home hero.
-   After the first successful run on an install, Cuttlely may show a local-only "It worked!" prompt: one line in the server log and a dismissible UI toast with a link to the project on GitHub. It never calls out on its own — the link opens only when you click it — and it shows at most once per install or user. Set `CUTTLELY_DISABLE_IT_WORKED=true` to turn it off everywhere.

### Changed

-   A new install opens one `/setup` page. The server prints a ready block with that link (`/setup#code=`) and a setup code, and prints the block again every five minutes while setup is still open. After that block is printed, a replaced setup code is written to the server log. Docker and Render notes say where to read the code. Opening `/` with no account goes to `/setup`. The account form or the sign-in choice appears only after the code is accepted. Creating the owner signs that browser in on the same response. A page opened while signed out is carried as `next` and opened after that, when the address is a page on this server.
-   Installing with a Node version below `engines.node` (`^24`) now fails at `pnpm install` (`engine-strict=true` in the root `.npmrc`). CI and the Docker image already use Node 24.
-   A2A stored tasks cap each question and answer at 64 KB (`A2A_TASK_TEXT_MAX_BYTES`, default 65536; a shorter cap than the `[truncated]` marker keeps the default), keep a 64 MB per-flow byte budget (`A2A_TASK_BYTES_PER_FLOW`) next to the 1000-task cap and shorten a just-finished answer if it would still exceed that budget, store the answer once, and mark the task failed when a queue subscription fails. [Call a chatflow over A2A](./docs/api.md#call-a-chatflow-over-a2a).
-   MCP `initialize` reports a Cuttlely server name (`cuttlely-<flow>` when the flow name has a usable slug, otherwise `cuttlely`). The name is lowercase `[a-z0-9-]`, at most 64 characters. Clients such as IBM watsonx Orchestrate show it in tool metadata.
-   The version examples in the `cuttlely` package README, the Docker guide and the embed guide name 1.3.1.
-   The README intro and the public FAQ note that Cuttlely is said like "cuddly".
-   The public website leads with "The visual agent builder, ready for production." Home-page benchmark copy states the bakery analyst prompt sizes (2,562 to 663 tokens on a made-up bakery database) without score ratios. The Analyst guide's rules-check table says "all passed" instead of a score. Made for real teams names SQLite or Postgres; Server Settings still accepts only those two. The site changelog omits the 1.3.0 paper-page line.
-   The import page, the home hero link, and the FAQ import entry stay.
-   The home hero link to `/flowise/` reads Already have flows? Bring them over.
-   The project site home page shows a poster for each video until you click play, so the first load does not fetch the files. Product-tile silent loops start only after that click, one at a time, and not when Save-Data is on. A hero that was playing with sound returns to the poster when it ends or is scrolled off screen. The media files are smaller, hashed `/media`, `/social` and `/_astro` assets are cached for a year, the Open Graph image URL carries a content hash, and the site build uses Astro 7.4.0 (Node 22.22 or newer).
-   README, translated README, and docs links to `/media` files carry the same content hash the site uses, so a year-long cache still picks up a new encode.

### Fixed

-   Fixed: `npx cuttlely start` exiting silently on Node 20 (exit code 13, no ready message). The health wait now keeps the process alive, gives each try its own 5 s timeout, retries through connection resets while the container boots, and on the final failure prints which address did not answer and the last error, then exits with code 1.
-   Chatflow import: credentials stored on model and tool settings are listed before the canvas opens, sticky notes are not flagged as disconnected, a tool file points to Tools > Load, older tool-agent and embedding card names are updated when their connectors match, a custom tool that is only an id is listed so it can be created again, and a conversation chain keeps its system message.
-   The setup page shows the Docker command as code, with the service name from the server, including when the page was opened with a code link. A setup code that is not right says "setup code". A code that has expired says it expired and that a new code was printed in the server log.
-   Opening `/setup`, or the one-minute check, prints a new setup code when the current one has expired. Entering the old code then says it expired and that a new code was printed. A different code still says it is not right. The old code does not work. A code that was already used is not reported as expired. An expired attempt still counts toward the same failure limit.
-   The setup page removes the code and the return path from the address as soon as they are read. A failed account call does not leave the page spinning, and a missing error body does not throw. The first-success toast names share via API or embed, hides after about 10 seconds, stays inside a 1280 by 720 window, and records that it was shown only after it appears. The server log line is unchanged and is written after the run returns.
-   A MySQL or MariaDB setup-code write that hits a lock conflict waits with full jitter between tries (20 ms base, 250 ms cap, six tries) and then tries again, so the losing writer finishes with the stored row kept or with its own write. The setup issuer file lock waits on an async timer, so that wait does not stall the rest of the process. It still stops after two seconds, and a lock left untouched for more than five seconds is removed.
-   A chat model or embeddings card with no credential selected now answers `422` naming that card (`Pick a credential on the OpenAI node.`), instead of `500` telling the caller to set `OPENAI_API_KEY`, on chatflow prediction and on vector upsert (`POST /api/v1/vector/upsert/<flow id>`) in the default mode (not `MODE=queue`). Vector upsert now keeps a 4xx from the flow instead of turning it into `500`. Agent canvases, document-store upsert, and `MODE=queue` still answer `500` for this error ([#239](https://github.com/cuttlely/cuttlely/issues/239)). A key or token already on the node inputs (for example `cloudflareApiToken` or `watsonxAIBearerToken`) still counts. Optional credentials (Ollama, Cerebras, Azure when the process already has the provider variables) still fall back to the environment.
-   MCP `POST /api/v1/mcp/:chatflowId` applies that flow's **Rate Limit** from Configuration.
-   A2A, Orchestrate, and MCP JSON bodies over 1 MB are refused at that cap even though the global JSON parser uses the file-size limit (default 50 MB). A2A stays 413 `{ "error": { "code": "body_too_large" } }`; Orchestrate and MCP stay the global 413 body. [Call a chatflow over A2A](./docs/api.md#call-a-chatflow-over-a2a).
-   GET `/api/v1/mcp/:chatflowId` returns `405 Method Not Allowed` with `Allow: POST, DELETE, OPTIONS` and a JSON-RPC error body, instead of the UI page. This server does not offer MCP server-initiated streams.
-   A Flowise database older than `3.1.4` is refused before any migration, with `unsupported upgrade path, upgrade via Flowise 3.1.4 first`, and that database is left unchanged. That includes application data in document stores, variables, and the other tables that gain a workspace id, not only flows, credentials, and tools. An older enterprise identity schema is refused even when those application tables are empty. A database with no application data, including a first start that stopped part way, still migrates. Upgrade it in Flowise `3.1.4` first, then move it. [Move a whole install](./docs/bring-your-flows.md#move-a-whole-install).

### Security

-   `GET /api/v1/server-setup/hint` uses the same failure cap as exchanging a setup code: the socket address, and a cap for the whole server. A hint does not record a failure. `POST /api/v1/server-setup/begin` records a failure only when the code does not match, and a correct code still opens setup after that cap. Both send the setup response headers (`Referrer-Policy: no-referrer`, `Cache-Control: no-store`, `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`).
-   The agent runtime pins aiohttp 3.14.4, which closes GHSA-5wr8-gcqf-gqf3, GHSA-2g87-pp6c-29x5, and GHSA-494j-54xm-rwp3. The workspace pins ajv 8.18.0 for the 7.x and early 8.x range (eslint's ajv 6 is unchanged), which closes GHSA-2g4f-4pwh-qvx6.
-   The server uses sanitize-html 2.18.0, which closes GHSA-374f-7chj-9948.
-   Sign-in accepts bcrypt password hashes from a moved Flowise 3.1.4 install (`$2a$`, `$2b$`, `$2y$`, cost 4 to 12) and rehashes them to Cuttlely's scrypt scheme after the first successful login. A cost outside that range is refused without running the expensive compare. A failed rehash still issues the session and leaves the stored hash unchanged. While any accepted bcrypt hash remains stored, unknown and disabled sign-in misses pay the same dummy scrypt-then-bcrypt work as a wrong password on an already-migrated scrypt account, so those paths are not distinguishable by timing; after the last one is rehashed, misses use the scrypt dummy again. Looking for a remaining accepted hash walks rejected `$2x$` prefixes by id instead of an OFFSET page.
-   On Linux and macOS, a Windows drive path, UNC path, or extended-length path in a flow field is remapped to that path's basename under the application data directory, so the Agent Memory placeholder `C:\Users\User\.cuttlely\database.sqlite` from a Flowise import becomes `~/.cuttlely/database.sqlite`. A remap whose basename is empty, `.`, or `..` is refused. Traversal, encoding, and null-byte checks still run first, and the result must still fall inside the allowed directories. On Windows those absolute and UNC forms remain blocked. Unix absolute paths outside the allowlist remain refused.
-   The public chatbot config endpoint returns only the display settings the chat widget uses, plus the upload and speech flags, and never the flow graph. Each display setting is kept only when it matches the shape the chat widget expects. A colour must be a hex colour (`#rgb`, `#rrggbb`, or `#rrggbbaa`) or `rgb()` / `rgba()`. A flag must be a boolean and a number must be a number. An avatar or image address is parsed as a URL and kept only for http or https. It is written back as scheme, host, and path, with no user info, port, query, or fragment. Each path segment is percent-decoded once; the address is left out when a segment cannot be decoded or contains `@` or `:`. Each decoded path segment and each host label is also left out when it matches a token-shaped prefix or a long high-entropy run. An address whose host has a non-ASCII or punycode (`xn--`) label is left out. Display text must be a string within that field's length; a longer value is left out whole. Display text is not scanned for token shapes. A nested object keeps only the fields that object lists. Starter prompts stay a list of `{ prompt }`. The public flow endpoint returns only the flow's id, name, public flag, whether an API key is required, and the same display settings; it no longer returns `overrideConfig`, so the shared chat page no longer sends saved overrides with each question. A signed-in member of the owning workspace still gets the full chatflow there. A saved template keeps a node input only when that input's declared type allows it: a finite number, a boolean, an option or multi-option whose value is one of the declared choices, or an async option that is a plain string. The long-run check on an async option uses the same forms as other text, with spaces kept. A whole async option value that is only a UUID is kept even when that string would otherwise count as a long high-entropy run. A string input is kept only when its name is a prompt, system message, description, label, placeholder, template, or a tool or agent name or description. Text longer than 20,000 characters is left out before normalization, including a prompt, tool func, and schema text. An address longer than 8,192 characters is left out before it is parsed. Display fields keep their shorter limits, which are checked before any other work on that text. If Unicode NFKC makes a run more than four times longer, the value is left out. A shorter string is then normalized (Unicode NFKC, look-alike letters folded, percent-decoding, and JSON unwrapping). The same check is applied to the raw text, to the text with invisible characters (controls other than tab and line breaks, NBSP, and every Unicode format or default-ignorable character, such as zero-width characters, the soft hyphen, variation selectors, fillers, and tag characters) turned into spaces, to the text with those characters removed, and to the fully decoded text. Tab and line breaks stay, so a label and the next line are not read as a scheme-like word. After invisible characters are removed, percent-decoding and JSON unwrapping run again, so a percent sign, an invisible character, and two hex digits are part of the checked text. Hyphen characters U+2010 through U+2015 and the minus sign U+2212 are read as an ASCII hyphen for that check. The stored text stays as written. The whole value is left out if any of those forms contains `//`, an `@` with a non-space character on both sides, a scheme-like word (a letter, then letters, digits, `+`, `.`, or `-`, then `:`, then a letter, a digit, or `/`, so a markdown label such as `**Note:**` stays), a named scheme (`javascript`, `vbscript`, `data`, `file`, `blob`, `http`, or `https`) whose colon is followed by a tab or a line break, a token-shaped prefix (`sk-`, `pk-`, `ghp_`, `xai-`, or `xox` followed by a letter and `-`), or a long high-entropy run. A token-shaped prefix is also checked after every whitespace character is removed. A long high-entropy run is checked on the raw text, on the text with invisible characters turned into spaces, on the text with those characters removed, and on the fully decoded text, with spaces kept so ordinary words are not joined into one run. When the value is kept, the original text is stored. Nothing is partly rewritten. A base path or base URL uses the same http and https address rules as an avatar: scheme, host, and path only. It is left out when a path segment cannot be decoded or, once decoded, contains `@` or `:`, and when any decoded path segment or host label matches a token-shaped prefix or a long high-entropy run. An address whose host has a non-ASCII or punycode (`xn--`) label is left out. JSON, code, password, file, and folder inputs, header inputs, inputs the node does not declare, and credential references are left out. A canvas link is kept only when the value is exactly `{{nodeId.data.instance}}` for a node id of the form `name_0` that is present in the same flow. Any other value on that link is left out. Label, description, category, tags, input parameters, input anchors, output anchors, and output values are rebuilt from the node's registered component, including the anchor ids the canvas uses. The node itself keeps an id of the form `name_0`, a type of `customNode`, `stickyNote`, `agentFlow`, or `iteration`, a position made of two finite numbers, and a finite width and height. Style, extent, a parent node, absolute position, and every other field are left out. A value that is not an object is left out and recorded. Each connection is rebuilt as id, source, target, source handle, target handle, and type. It is kept only when both nodes were kept, the source handle is an output anchor id of the source, and the target handle is an input anchor or input parameter id of the target. The id and the type must be plain strings with no token-shaped prefix; the type is `buttonedge` or `agentFlow`. A saved chain still has its connections after the template is loaded, including the chat model link. A node whose component is not registered keeps no saved metadata and is included in the record of nodes that lost settings, with the node id as its label. The template records each node that lost a setting (node id, label, and input names). A saved custom tool template keeps func when the token-prefix, high-entropy, and decoding checks pass. An address, `//`, `@`, or a scheme-like word in func does not by itself leave func out. Func is left out whole when it has an address with a password in its user info, a query parameter named `api_key`, `apikey`, `key`, `token`, `access_token`, `secret`, `password` or `sig` (any case, any value), or `Bearer` or `Basic` followed by a literal value; an ALL_CAPS placeholder name such as `SPIDER_API_KEY` after `Bearer` is kept. These func checks run on the raw text, the decoded text, and both with invisible characters removed or turned into spaces, and a password in user info is found after `//` with or without a scheme, when any `:` comes before the last `@` of the address. `Bearer` and `Basic` match in any ASCII letter case, after any character other than an ASCII letter, digit or underscore, with invisible characters inside the word, and with any mix of whitespace, invisible characters and `\n`, `\t`, `\r`, `\v` or `\f` escapes between the word and the value. The address scan starts after `//` or after the colon of `http`, `https`, `ws`, `wss` or `ftp` (skipping any run of slashes or backslashes, or none), and runs until `/`, `?` or `#`, so quotes, spaces and line breaks inside user info are read too. These func checks also run with all whitespace removed, and with `\n`, `\t`, `\r`, `\v` and `\f` escapes removed. In func, a slash ends a high-entropy run, so a path is not one run. Schema still uses the full text check, including those address patterns, and is left out whole when it matches. A JSON schema is saved as the checked value written out again, not as the submitted text. Its icon address is rebuilt with the same http and https rules as an avatar (scheme, host, and path, with the path-segment and host-label checks) and is left out when the rebuild fails. The template records the name of each of those fields that was left out. The template preview and the canvas after import show which nodes need those settings entered again, with the note: connection settings are not included in templates; re-enter them after import. Prompt text is kept as written, so do not put credentials in prompts. A missing-credential error that reaches the prediction handler answers 422 without the credential id, including when a harness reports it; inside an Iteration node, execution keeps running and shows the error in that item's result.
-   The first-run setup code is stored as an HMAC with the time it was issued, when it expires, and when it was used. It lasts 60 minutes, works once, and is retired in the same database transaction that creates the owner. The printed link carries it in the fragment (`#code=`). Creating the first account and exchanging the code both require that code and the `x-request-from: internal` header, including a request from this machine. Only a failed code counts toward the limit, by socket address (10 in 15 minutes) and for the whole server (100 in an hour). A correct code still works after that cap, and the code is replaced at most once per hour window. An expired code is replaced with a new one when a setup request finds it, or on a one-minute check while setup is still open, and the new link is printed. Only one write wins, so a second copy does not replace a fresh live code. A restart or a second copy of the server does not replace a live code, so the link printed first keeps working. A second running copy logs that the code was printed by another copy. A restart of this install logs that the setup code from the last start is still valid, with the time it expires. The HMAC key is the persisted instance secret, created the same way as the other auth secrets. Creating the owner from the setup page, from the operator command, and from the first AuthKit account retires the code in that same transaction. The setup page checks that stored code, so the first printed link still works after a restart or on a second copy. Setup pages and those responses send `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, `X-Frame-Options: DENY`, and `Content-Security-Policy: frame-ancestors 'none'`. First-run setup and owner requests log only the method, the path, and the status. Other request logs mask `code`, `setupCode`, `token`, and the setup-session cookie `cuttlely-setup` after percent-decoding the parameter name, in the query string, the fragment, URL-bearing header values, and those cookie names. The setup-session cookie path is the setup API (`/api/v1/server-setup`) and the AuthKit test callback (`/api/v1/auth/callback`). The per-address failure list drops addresses with no failure in the window and keeps at most 10,000.
-   Security: hardened public config endpoints and the setup code; see [GHSA-4p9j-8j59-gwr7](https://github.com/cuttlely/cuttlely/security/advisories/GHSA-4p9j-8j59-gwr7) (public config endpoints) and [GHSA-2v98-33pc-jj6f](https://github.com/cuttlely/cuttlely/security/advisories/GHSA-2v98-33pc-jj6f) (setup code). Versions up to and including 1.3.0 are affected; upgrade to 1.3.1.

## [1.3.0] - 2026-10-18

### Added

-   **Run a harness from your app with an API key.** Each API key has a list of harnesses it may run, **Harnesses this key may run** in the API key dialog or `harnesses` on `POST` and `PUT /api/v1/apikey`. The list starts empty on every key, including keys made before this release, so a key runs no harness until one is ticked, and the refusal is the same `403` whether or not the harness exists. A key that creates or edits a key may grant only harnesses on its own list. A `harnesses` value that is not an array is `400`, and an edit that sends back a name whose harness is gone drops it. `POST /api/v1/harnesses/:name/runs/async` answers `202` with a run id, and `GET /api/v1/harnesses/:name/runs/:runId/result` returns the status and, once the run is done, the full answer. The run uses the published harness and shows under **Runs** as `api`, with the same run card, tokens, usage totals and traces as any other run. Each key, or each signed-in person, may start 60 runs (both run routes together) and read 600 times a minute (the run list, a run, and a result), counted in each server process. A key lists and reads only the runs it started, and a `chatId` that already has runs from another caller is refused with `403`. A restart or shutdown waits for a background run. At the next start, a run still queued or running that began more than the turn lock time plus 15 seconds earlier is marked failed with `interrupted`; a newer one is left to the process that may still own it, and is closed the same way that long after the start if it is still open. [Run it from your app with an API key](./docs/how-to/harnesses.md#run-it-from-your-app-with-an-api-key), [Run a harness in the background](./docs/api.md#run-a-harness-in-the-background).
-   **Run a harness on a schedule.** **Schedule** on the harness page takes a five-field cron, a time zone and the question for each run (`PUT /api/v1/harnesses/:name/schedule`, with pause, resume and delete routes). Day of month and day of week follow Vixie cron, a range needs exactly two ends (`1-2-59` is refused), and when the day-of-week field starts with `*`, a day of the month no chosen month has (`30 2`) is refused. The time zone is a place name such as `Europe/Paris`, or `UTC`; offsets and abbreviations are refused. A schedule runs Live with the permissions of the person who last saved or resumed it, checked again at each due time; a due time whose owner can no longer run the harness is recorded as `refused`. An API key can read a schedule for a harness on its list, with the owner's name only and the question redacted, and cannot change one: the save, pause, resume and delete routes refuse a key with `403` whatever the path spelling. Those writes are limited to 30 a minute per person. When the clocks spring forward over a fixed time, the schedule runs at the first minute after the change, as Vixie cron does; a `*` minute or hour schedule skips those minutes. When the clocks fall back, each wall time in the repeated hour runs once. A due time while the previous scheduled run is still going is skipped. Schedules are kept in the harness database, continue after a restart, run a missed due time once, start only after the server has started cleanly, and start nothing while a server restarts or shuts down: Restart stops the schedule timer as soon as it is accepted, and waits for a scheduled run that already started. A due time still starting after a minute shows as failed. **Delete schedule** asks first. Servers sharing the data claim each due time once. Scheduled runs show under **Runs** as `schedule`. [Run it on a schedule](./docs/how-to/harnesses.md#run-it-on-a-schedule), [Schedule a harness](./docs/api.md#schedule-a-harness).
-   Audit log types `harness_run` (a background run started with `POST /api/v1/harnesses/:name/runs/async`, or a harness run an API key was refused because the harness is not on its list), `harness_access` (a change to a key's harness list), and `harness_schedule` (schedule changes, every scheduled run start with its run id, and refused scheduled runs). [Audit API](./docs/reference/audit-api.md).
-   **Tables and views** on the PostgreSQL MCP node lists the connected database's tables, views and materialized views, materialized views first, then views, then tables, with a checkbox each. With any ticked, the analyst gets one line per ticked relation (name, kind, up to 12 column names, comment) instead of a schema in its instructions, a new **describe** tool returns one relation's columns, keys, relationships among ticked relations and view definition, and the server refuses a query that reads anything else, calls a function, operator or type outside `pg_catalog`, calls a built-in that reaches other data or reports on other objects, or is not a read. A query that fails on an undefined or ambiguous column gets the column list of each ticked relation it names in the error. A database with a domain whose `CHECK` calls a volatile function, a function outside `pg_catalog` or a denied built-in refuses every scoped query, naming those domains, because such a check can run while a statement is parsed. It is tested against Postgres 14 to 18. Postgres checks each statement through a temporary view in the query's own transaction before it runs read only, so the credential needs `TEMP` and a read replica refuses queries while a selection is set. Nothing ticked keeps the old behavior. On the bakery demo database the analyst's prompt drops from 2,562 to 663 tokens. [Pick the tables and views the analyst sees](./docs/how-to/analyst.md#pick-the-tables-and-views-the-analyst-sees), [Analyst tools](./docs/reference/analyst-tools.md).
-   A harness can have several analyst specialists. Harness Prime is told which tables each analyst has ticked and sends a database question to the analyst that fits, or to each one that fits. When the router returns no steps for a database question, one more short route call chooses among the analysts, and a choice it cannot use sends the question to every analyst instead of the first one. `show more` pages the analyst that returned the result. The dialect note is one line per analyst. With one analyst the prompts are unchanged. **describe** also returns up to 10 sample values for short text columns with few distinct values, from the described relation only, and every analyst is told to check distinct values or use `ILIKE` before reporting zero rows for a text filter. [Several analysts in one harness](./docs/how-to/analyst.md#several-analysts-in-one-harness).
-   **Rules** on the PostgreSQL MCP node, under **Tables and views**: a box for your own instructions to the analyst, such as which view answers which question or how names are written. The analyst gets them word for word at the end of its instructions, between `<analyst_rules>` tags, and an empty box adds nothing. Cuttlely adds no rules of its own. Rules cannot widen the table selection or allow writes: Postgres still refuses a query that reads an unticked relation, whatever the rules say. The box takes up to 2,000 characters with a counter under it, the Expand editor shows the same counter, and saving a harness refuses longer rules, from the canvas, **Import JSON** or the draft API. Rules from several PostgreSQL MCP cards on one analyst count together and are refused, not cut, when they pass the limit. Restoring, rolling Live back to, or promoting a version whose rules are over the limit is refused with 400 and changes nothing. That includes a version that already matches Live, which would otherwise be reported as unchanged; the message then says first that Live, or for a Restore into a draft the draft, is unchanged. Only a card wired straight to the analyst counts; rules on a card wired into another node are ignored. Rules are saved, exported and imported with the flow. Harness Prime does not get them. The node version is 1.3. [Write your own rules](./docs/how-to/analyst.md#write-your-own-rules).
-   `pnpm verify` ends with a timing table of the steps that ran, slowest first, with each step's time and share of the total. It prints on a pass and on a failure, and pass or fail is unchanged.
-   A media size check (`scripts/media-size.mjs`) fails when a tracked or staged image or video file is over 5 MB and is not listed in `scripts/media-size.allowlist`. The allowlist holds the large website videos already committed. It runs as a `pnpm verify` step, including `--fast` and the pre-push hook, and in the required `lint` CI job.
-   `CUTTLELY_OTEL_TRACES_CONTENT_MAX` sets how many characters of question, answer, prompt, and tool text each run trace span keeps when `CUTTLELY_OTEL_TRACES_CONTENT` is on. The default stays 4,000, so existing installs see no change. `0` is no limit and sends the full question and answer text to your OpenTelemetry collector, so use it only with a collector you trust. It is **Prompt and tool text limit** under **Admin** > **Server Settings** > **Integrations** > **Traces**, with **Default (4,000 characters)**, **No limit**, and **Another limit**. The page refuses anything that is not a positive whole number or `0`. A host value that is not a whole number keeps 4,000, and the server logs one warning about it at startup. [Run traces](./docs/how-to/observability.md#full-question-and-answer-text).
-   A Grafana dashboard for run traces and server metrics, `metrics/grafana/cuttlely-runs.json`. It reads traces from Tempo and `GET /api/v1/metrics` from Prometheus, with rows for runs, latency, tokens and an estimated cost from input and output price variables, errors, each flow and harness, and the Prometheus server metrics. [Run traces](./docs/how-to/observability.md).
-   Japanese and Korean READMEs (`README.ja.md`, `README.ko.md`). The English, Japanese, Korean and Chinese READMEs link to each other with an English | 日本語 | 한국어 | 繁體中文 | 简体中文 switcher, and the older `i18n/README-JA.md` and `i18n/README-KR.md` point to the new files.
-   The benchmark whitepaper is on the website at `/whitepaper/`, as a web page and a PDF.

### Changed

-   `pnpm dev` compiles the server when a file under `packages/server/src` changes and restarts on the new build. Before, it restarted on the last build, so a server change also needed `pnpm --filter @cuttlely/server build`.
-   The proprietary path check runs once, in the required `lint` CI job. The `proprietary-paths` step of `pnpm verify` and the separate Proprietary Path Guard workflow are removed. `node scripts/proprietary-paths.mjs` still runs the same check locally.
-   The Admin menu lists Users and Teams first, then Roles, Server Settings, Logs, Audit log, and Version History. The page you are on is still marked, including a team's members page under Teams. After sign-in, someone who is not the organization owner and has none of the earlier pages now lands on Users, then Teams, before Roles, in the same order as the menu.
-   The homepage shows the customer care demo right after the hero, then the "Not the obvious answer" case study, then A/B testing, then a new "Made for real teams" section with six cards that link to the roles, sign-in, audit log, server settings, and Docker guides. The light theme uses the logo colours on the home page. The dark theme is unchanged.
-   The **Watch with sound** video dialog on the homepage opens in the centre of the window.
-   **Include prompts and tool text** in Server Settings now points at **Prompt and tool text limit** instead of saying the text is cut at 4,000 characters.
-   The Node CI and Test Docker Build workflows run on pull requests into base branches whose names contain a slash.
-   **Add a model key** on Try the demo shows only for a role with `credentials:create`, the same as the other credential actions. Without it, the demo buttons say **Ask an admin to add a model key**.
-   Dark-theme contrast is higher in the app and on the website.
-   The home page sign-off line has icon links to Cuttlely on LinkedIn, Reddit, X, GitHub, Bluesky, DEV and Mastodon. The page loads no remote scripts for them.
-   Docs: the harness and Analyst screenshots that show no model answer are retaken from the current app, so the PostgreSQL MCP card shows **Tables and views**, and the Usage page screenshot no longer cuts off the **Model prices** heading.
-   The home page Harnesses section has an Analyst callout: ask your Postgres database in plain English, see only the tables and views you tick, and run one analyst per database in a team, with a link to a new real-model check on the bakery demo in the [Analyst guide](./docs/how-to/analyst.md#real-model-check).

-   [Releases and support](./docs/releases.md) adds a docs and site sync check list to every release, and a check that each published npm README matches its tag.

### Removed

-   The eight hidden configuration nodes the server already skipped at load: Arize, LangFuse, LangSmith, LangWatch, Lunary, Opik, Phoenix, and AssemblyAI. They never appeared in the node list. Analytics tracing (Chatflow Configuration > Analytics), Speech to Text, and their credentials are unchanged. On the Credentials page, seven of those credentials now show the generic key icon. The Langfuse credential keeps its icon because the Langfuse prompt node still uses it. A saved chatflow or agentflow that still holds one of these cards runs without it instead of returning 422 or "This chatflow cannot chat yet", in the prediction API, the streaming check, and canvas chat. Import JSON drops these cards with a note and still opens the file. On a saved canvas, such a card now says it was removed and can be deleted, instead of "not installed".

### Fixed

-   Deleting an ETL pipeline whose Local Vector Store has a blank Collection field now removes its vectors from the collection of every name the pipeline ran under. Before, a pipeline whose name changed and that ran again left the vectors in the collection under its old name. A paused run resumed after the name changed now writes every chunk to the new collection, instead of splitting them across both and failing the store count check.
-   A publish check whose last answer or grade is cut off by the check's time limit now ends stopped for time instead of done. Before, it could end done and, for a dataset check, store a verdict scored with that cut-off grade as Error. Now no publish gate result is stored for that check, so it cannot unblock Publish, and the next check runs as usual.
-   **Prompt and tool text limit** lists the 4,000-character default once, as **Default (4,000 characters)**, instead of also offering a separate **4,000 characters** item. A saved value of 4000 shows as that default item.
-   Docs: the Docker commands that create the first account or run `pnpm settings` name the `cuttlely` Compose service, and the first-account command sets `CUTTLELY_LOCAL_ADMIN=true`, which the command needs to create a user. The translated READMEs have the same fix.
-   Docs: the in-page links in the Japanese and Korean READMEs work on GitHub. The version examples in the `cuttlely` package README, the Docker guide and the embed guide name 1.3.0. The READMEs describe **Tables and views**, the `describe` tool and several analysts in one harness, and the home page Analyst callout also gives the two-analyst run (9 of 9). The English, Japanese and Korean READMEs follow the home page's section order: the demo, A/B testing, made for real teams, agent teams, the API, small context, tools, then getting started. The Chinese READMEs keep a shorter structure of their own. Every table-of-contents link resolves on GitHub. The home page and the Analyst guide no longer say each data question was answered on its first query.
-   Try the demo no longer asks for the saved credential list when the role lacks `credentials:view`, so a role with only `chatflows:view` sees no 403 in the browser console. Owners and roles with `credentials:view` still see their keys.

### Security

-   A harness run always names its caller: a signed-in person (checked by role), an API key (checked against its harness list), or a flow with no key. A call that names none is refused. A chatflow or agentflow bound to an API key runs its Harness cards and Agent harness tools only for harnesses on that key's list when it runs without a person: the prediction API, a webhook, its MCP endpoint, or its schedule. The in-app chat and Try it run them for the signed-in person. With an API key, a harness canvas off the key's list answers `403` on the chatflow, draft, publish check, version history, flow config, chat message, stats and schedule status routes, and on `GET /api/v1/chatflows/has-changed/:id/:time`, and is left out of `GET /api/v1/chatflows` and of `GET /api/v1/chatflows/apikey` for the key it names. The Harness card's picker (`POST /api/v1/node-load-method/harness`) lists only the key's harnesses. Names are read from the parsed canvas, so a key written with a JSON escape (`harness\u004eame`) is checked like any other. A key cannot save, publish, roll back, restore or promote a canvas that names a harness off its list anywhere in it, or change a flow's key while that flow names one. A harness name in a canvas must be text with no surrounding spaces; any other value is `400` on every save. The publish check replays each question for the caller that started it. [Run a harness in the background](./docs/api.md#run-a-harness-in-the-background).
-   With an API key, a flow's MCP server settings (including reading its token), its webhook secret, and its schedule switch answer `403` unless the flow is bound to that key or to no key and every harness it names is on the key's list.
-   `POST /api/v1/internal-prediction`, the in-app chat that runs the draft, refuses every API key with `401`, in the gate and in the route itself.
-   Deleting a harness (`DELETE /api/v1/harnesses/:name`) removes it from every key's harness list first, in one transaction, then removes its schedule, then the harness. If either step fails the delete answers `500` and the harness is kept, so a new harness with the same name never inherits the old key grants or schedule. [Delete a harness](./docs/api.md#delete-a-harness).
-   `GET /api/v1/chatflows/apikey` and `GET /api/v1/verify/apikey` read the API key from the `Authorization: Bearer` header. The older form with the key in the URL path (`/chatflows/apikey/<key>`, `/verify/apikey/<key>`) now answers 400 and does not check the key, because proxies, browser history and access logs keep URLs.
-   A Code Repository source refuses a branch that starts with `-`, and its git clone and fetch end options with `--`, so a branch or URL can never reach git as an option such as `--upload-pack`.
-   The sign-in (`/api/v1/auth`, `/api/v1/account`), API-key check (`/api/v1/verify`), OAuth credential, custom MCP server and node and credential icon routes are rate limited per client with the UI page-load budget (**Page loads a minute**, `CUTTLELY_UI_PAGE_LIMIT_MAX`, 3000 by default). Each router has its own count. A client over the budget gets 429. The node and credential icon routes add three times the number of loaded nodes or credentials to that budget, because the node palette and the credential dialogs ask for every icon at once, so a cold palette load does not get 429 at the lowest setting (100). Node and credential icons are sent with `Cache-Control: public, max-age=86400`, so a browser asks for each one at most once a day.
-   A `feedbackType` query value that is not a string or a list of strings is ignored instead of being passed on. `GET /api/v1/stats/:id` no longer answers 500 with the error object for such a value. Clearing chat messages (`DELETE /api/v1/chatmessage/:id`) with a `feedbackType` that names no known rating answers 400 instead of clearing every message.
-   The uploaded-file download refuses a repeated `chatflowId`, `chatId` or `fileName` with 400.
-   The `/api/v1` sign-in gate compares the decoded request path with the public list and the list of routes an API key cannot use after collapsing repeated slashes and ignoring ASCII letter case, the way Express routes it. An API key is refused on those routes in every spelling Express serves. `DENYLIST_URLS` entries are compared the same way, with surrounding spaces ignored. `/api/v1/chatflows/apikey/` and `/api/v1/verify/apikey/` are public for GET and HEAD only. Run counting for Restart and shutdown matches the decoded run path the same way.
-   An evaluation run refuses a chatflow id other than 1 to 64 letters, digits, `_` or `-` before it posts, and puts the id in the prediction URL encoded as a path segment.
-   Text parsing that code scanning reported as slow regular expressions now runs in linear time: the chat widget's host and link base, ETL number, JSON and whitespace handling, quota error detection and collection names, and in harnesses the analyst statement fingerprint, keyword connection strings, upload stubs, pin lines, closing source lines, numbered task lists and arithmetic questions. Answers are unchanged, with one exception: the first-run owner email is refused when a domain label is empty (`rosa@bakery..example`, `rosa@bakery.example.`).
-   Code scanning uses a CodeQL advanced setup (`.github/workflows/codeql.yml`) for GitHub Actions, JavaScript and TypeScript, and Python, and the repository's default setup is off. It skips the pinned upstream copy in `hermes/`, whose security releases are tracked weekly, and scans the `hermes/` files that Cuttlely's own patches touch in a separate Python analysis. Dependabot updates the workflow's pinned actions weekly. [Hermes upgrades](./docs/reference/hermes-upgrades.md#code-scanning).
-   Rating a message (`POST /api/v1/feedback`, `PUT /api/v1/feedback/:id`) and uploading a chat attachment (`POST /api/v1/attachments/:chatflowId/:chatId`) accept a signed-in session only with `x-request-from: internal`, which the app sends on every request and a cross-site form cannot. Without it the flow's API key decides as before, so embedded chats and keyless flows are unchanged.
-   A harness no longer compiles a tool schema's `pattern` as a regular expression, because the pattern can come from any MCP server and a backtracking pattern could stall the harness on short input. A one-field tool whose schema has a `pattern` now gets its arguments from the model instead of taking the typed text directly. A JSON object of the tool's fields is still taken as typed. When a model without native tool calling picks such a tool with a bare string, it is asked to send a JSON object of the field. No shipped tool is affected: the two that declare a pattern have more than one field.
-   The release script treats a CHANGELOG section that is only HTML comments as empty even when one comment hides inside another. The website build check drops a `<script>` or `<style>` block whose end tag has spaces or attributes, and decodes `&amp;` in a link once. The docs description text and the Pipedream user id strip tags until nothing changes. These clear the code-scanning results that had a code fix; the rest are dismissed with reasons in the pull request.
-   An invited person joins only through their own invite link. Before, a pending invite who signed in with AuthKit using a verified matching email was made active without the link. Now a new invite is stored as `invited`, and with AuthKit on it always returns or emails a one-time invite link (Add User shows it once). `/local-accept` offers **Accept invite with WorkOS**, which carries the token through AuthKit in a 15-minute httpOnly cookie (`POST /api/v1/auth/invite/start`). The callback activates the person and binds that AuthKit sign-in only when the token is unused, unexpired, made for that person and that email, and the invite still stands. An email match alone shows `You have a pending invite. Open the invite link from your email to join.` and leaves the person pending with no team access. With AuthKit on, `POST /api/v1/auth/local/accept` refuses an invite token, so a password cannot stand in for the AuthKit sign-in. `workspace:add-user` can send the invite link for an invite into the caller's own active team. Removing a pending person from the team or the organization, disabling them, or issuing a newer link (`POST /api/v1/users/:id/reset-link` now issues an invite link for a pending person) makes the old link invalid, and enabling a user never activates a pending invite. Active users sign in as before. A user created by an invite before this change, who has never signed in, is still stored as `active` and can still join by email match; remove and invite them again to require the link. [Invite people](./docs/how-to/sign-in.md#invite-people).
-   A raw MCP server listed in a specialist record's `mcpServers` now passes the same checks as a Custom MCP node (`CUSTOM_MCP_ALLOWED_COMMANDS`, `CUSTOM_MCP_ALLOWED_ABSOLUTE_SCRIPT_PATHS`, `CUSTOM_MCP_ALLOWED_ENV_VARS`, no `cwd`, no shell characters, no code-running flags) before the agent runtime starts it. One that fails is left out of the profile with a warning in the server log. `CUSTOM_MCP_SECURITY_CHECK=false` turns the checks off, as it does for the node.

### Upgrade notes / breaking changes

-   **API keys need their harnesses ticked.** An API key that calls `POST /api/v1/harnesses/:name/runs`, reads that harness's runs, or reads, saves or deletes the harness by name, now also needs the harness under **Harnesses this key may run**, and gets `403` `This API key may not run harness "<name>".` otherwise. Before, the role permission was enough. The same goes for a chatflow or agentflow bound to a key whose Harness card or Agent harness tool names a harness: that card fails until the harness is ticked on the flow's key. After upgrading, edit each such key and tick its harnesses. At startup the server logs each bound key that is missing a harness its flow names.
-   **Known limits of the harness list.** A flow with no API key still runs every harness it names, in its team, for anyone who has its id. Execute Flow, Chatflow Tool and Agent as Tool send the API key stored in their credential, so the flow they call runs under that key's list, whoever can use the credential: keep keys that list harnesses out of shared credentials. [Known limits](./docs/api.md#known-limits).
-   **Flow config needs a permission.** `GET /api/v1/flow-config/:id` now needs `chatflows:view`, `chatflows:update`, `agentflows:view` or `agentflows:update`; before, it checked none.
-   **Draft chat refuses API keys.** `POST /api/v1/internal-prediction` now answers `401` to every API key. An app uses `POST /api/v1/prediction/:id`.
-   **Database changes for harnesses.** At startup the app database adds a `harnesses` column to the API key table (migration `AddApiKeyHarnesses`), empty on every existing key, and the harness database adds a `harness_schedules` table.
-   **API keys are no longer accepted in a URL.** `GET /api/v1/chatflows/apikey/<key>` and `GET /api/v1/verify/apikey/<key>` now answer 400 without checking the key. Send the key as `Authorization: Bearer <key>` to `GET /api/v1/chatflows/apikey` or `GET /api/v1/verify/apikey` instead. A client or script that still puts the key in the path breaks until it is changed. Once it is, consider rotating any key that was sent in a URL, because proxy and access logs may still hold it.
-   **Rate limits on sign-in and a few other routes.** Sign-in, the API-key check, OAuth credentials, custom MCP servers, and node and credential icons now answer 429 past **Page loads a minute** (`CUTTLELY_UI_PAGE_LIMIT_MAX`, 3000 by default) per client address. Behind a reverse proxy, set `TRUST_PROXY` before you upgrade, or every client shares one count and sign-in can be blocked for everyone. [Server settings](./docs/how-to/server-settings.md).
-   **Raw MCP servers on specialist records.** A raw entry in a specialist's `mcpServers` (one that is not an MCP node connected on the canvas) now starts only if its command is in `CUSTOM_MCP_ALLOWED_COMMANDS` and its script path is in `CUSTOM_MCP_ALLOWED_ABSOLUTE_SCRIPT_PATHS`. Both are empty by default, so every such server is refused until you set them. A refused server is left out of the harness, and the server log has a warning that names it. If `packages/components` is not built, every raw server is refused. Before you upgrade, set those allow-lists (and `CUSTOM_MCP_ALLOWED_ENV_VARS` for any `env` the server passes), or set `CUSTOM_MCP_SECURITY_CHECK=false` to keep the old behavior.
-   **Pending invites need their invite link.** An invited person now joins only through their own one-time invite link: it is single use, expires (72 hours by default), works only for that person and the email it was sent to, and stops working when a newer link replaces it or the person is disabled or removed from the team or the organization. A sign-in whose email matches a pending invite never activates it, even with a verified email, and shows `You have a pending invite. Open the invite link from your email to join.` An invite link issued before the upgrade keeps working until it expires: without AuthKit it still sets a password, and with AuthKit on it is used through **Accept invite with WorkOS**, not a password. A user already stored as `invited` before the upgrade can use such a link; otherwise make one with `POST /api/v1/users/:id/reset-link` and send it. A person added with **Add User** before the upgrade was stored as `active`, not pending, and can still join by email match; to require the link, remove them and invite them again. With AuthKit on, every new invite returns or emails a link, and **Add User** shows it once. [Upgrading](./docs/upgrading.md#invites-after-130).
-   **Database changes.** At startup the ETL database moves to schema version 4 and gains a `run_names` table, which records the pipeline name each run ran under. Each run that started before the upgrade is recorded under the pipeline's name at upgrade time. Vectors written under a name the pipeline had before it was renamed, before the upgrade, are not removed when the pipeline is deleted.

## [1.2.0] - 2026-10-15

### Added

-   An audit log for sign-in success and failure, lockout, invite, reset, role change, user disable, and settings changes. `GET /api/v1/audit` is for the organization owner or `audit:view`. Passwords, tokens, secret values, and question text are not stored. Rows older than `CUTTLELY_AUDIT_RETENTION_DAYS` (90, from 1 to 3650) are left out. Settings changes are the existing settings history. Login activity stays closed. [Audit log](./docs/how-to/audit-log.md), [Audit API](./docs/reference/audit-api.md).
-   **Save as dataset** in Choose questions stores the ticked questions as a dataset with empty expected answers. The route is `POST /api/v1/datasets/from-questions`. A hand-picked check does not unblock Publish. Only a dataset can be the passing test set. Text, JSON, and numeric evaluators can score that blank answer. A model evaluator scores Error until the expected answer is filled in. [Datasets API](./docs/reference/datasets-api.md).
-   Turning AuthKit on links a verified email to one existing local user when the mailbox matches exactly, ends the local sessions that already exist, and leaves password sign-in off except the owner break-glass account. `GET /api/v1/auth/options` reports that status. [Users without AuthKit](./docs/how-to/users-without-authkit.md), [Auth API](./docs/reference/auth-api.md).
-   **Testing and Limits** on Server settings, and `CUTTLELY_PUBLISH_CHECK` (on by default). Turning it off stops the publish check on the next request and does not change Publish. A host value of `true` or `false` wins. [Server settings API](./docs/reference/server-settings-api.md), [Startup options](./docs/reference/startup-options.md).
-   Local password sign-in for every active user who already has a password, when `CUTTLELY_LOCAL_USERS=true` and AuthKit is not configured. The owner break-glass route is unchanged. Invited users still have no password until a sign-in link exists. [Users without AuthKit](./docs/how-to/users-without-authkit.md), [Auth API](./docs/reference/auth-api.md).
-   With that same mode on, the API can list people in the active team, assign a fixed or custom role, disable or enable a user, and list or end sessions. Owner, Admin, Builder, and Viewer are seeded permission sets and cannot be edited. The last enabled owner cannot be removed. [Local users, roles, and sessions](./docs/reference/local-directory-api.md).
-   Four server limits apply without a restart: `CUTTLELY_LOGIN_FAILURE_LIMIT` (10, from 3 to 50), `CUTTLELY_SESSION_IDLE_MINUTES` (720, from 15 to 1440), `CUTTLELY_SESSION_ABSOLUTE_HOURS` (168, from 1 to 720), and `CUTTLELY_DRAIN_TIMEOUT_MS` (25000, from 0 to 300000; 0 does not wait). A shorter session lifetime ends sessions that are already signed in, including an AuthKit session. An authenticated request records activity at most once a minute and sends the local session cookie again. An AuthKit session that has expired stays expired. `GET /api/v1/server-settings/history` pages the change history for the organization owner. A secret is recorded only as changed. The history keeps the newest `CUTTLELY_HISTORY_KEEP` rows (1000, from 100 to 10000). A value saved in Server settings wins over that environment variable. [Server settings API](./docs/reference/server-settings-api.md).

### Changed

-   The Publish check picker uses the question cap. Check setup sends `limits.counts`: 4, 10, 25, 50, and 100 when the cap is 100. A lower cap drops choices above it and adds the cap. A higher cap keeps those and adds the cap. Choosing questions by hand uses that same cap, and a refusal names the number in effect. [Drafts API](./docs/reference/drafts-api.md).
-   `CUTTLELY_DRAIN_TIMEOUT_MS` accepts 0 through 300000 milliseconds. 0 does not wait. A value outside that range is ignored, and the saved value or the default is used. The default is still 25 seconds. A wait that was already shorter than 5 seconds still applies.
-   Docs name the Run the test set button and the gate's scope.
-   Docs: the CI gate guide now covers harness checks and a test set changed during `--gate`.
-   Guides name the Build with AI control **Show all … models** (select **Only models for your keys** to return to the shorter list), the **Admin** menu item **Server Settings**, and 1.1.0 in the Docker image examples.
-   Docs: fresh screenshots for server settings, sign-in, roles, a first run from source, and imports.
-   Fresh screenshots for the knowledge pipeline guide and the Usage page.
-   Docs: fresh pictures of version history, the Publish check, and evaluations.
-   The README and homepage lead with testing before Publish, with a narrated video.
-   README and homepage follow one order: team, testing, API, tools, start; homepage adds three start steps.
-   The homepage start step says the first-account link is on the `No account yet` log line, from `docker compose logs cuttlely` or `npx cuttlely logs`.
-   The testing section says the gate covers Publish of the current draft only, and names Roll back, Promote from Dev, and `PUT /api/v1/chatflows/:id`. The homepage shows the Publish check screenshot at the width of the testing copy, with the Saturday and gluten-free rows in frame.

### Fixed

-   Dollar amounts in chat replies show as text. A reply with two amounts, such as `a store credit of $10 ... shipping ($5.99)`, no longer loses the text between them. In the app's chat a single `$` is never math. Math is `$$...$$` (inline or on its own lines), `\(...\)` or `\[...\]`. The embed widget and the shared chat page do not render math: `$$...$$` shows as written, and `\(...\)` and `\[...\]` lose their backslashes.

### Security

-   The agent runtime's MCP Python SDK is 2.2.0, which fixes unbounded session accumulation in the StreamableHTTP transport (GHSA-84m7-p3x7-pcfv).

### Upgrade notes / breaking changes

-   The old Analyst import paths are gone. Import the modules in `packages/harness/runtime/` instead of `scripts/analyst-store.mjs`, `scripts/analyst-postgres.mjs`, `scripts/analyst-page.mjs`, `scripts/analyst-sqlite-worker.mjs`, `scripts/analyst-mcp-status.mjs`, `scripts/hermes-stream.mjs`, and `harness/runtime/`.
-   Out-of-range host values for the publish check are no longer pulled into range. This applies to `CUTTLELY_CHECK_MAX_TOKENS`, `CUTTLELY_CHECK_MAX_SECONDS`, and `CUTTLELY_CHECK_CONCURRENCY`. A number outside the range used to be moved to the nearest bound. It is now ignored. A saved value inside the range is used, otherwise the default. `CUTTLELY_CHECK_MAX_SECONDS=5` now uses 180, not 10. The log line is `[server]: CUTTLELY_CHECK_MAX_SECONDS is not a usable runtime limit, so another value is used`. The same line names whichever of those variables was ignored. See [Upgrading](./docs/upgrading.md#publish-check-limits-set-outside-their-range).

### Docs

-   The testing guides link the narrated testing run.
-   Fresh screenshots for the canvas, share and embed, the API and Try the demo.
-   Fresh screenshots for the harness guide and Analyst mode, shot from the current app with synthetic bakery data.

## [1.1.0] - 2026-10-14

### Added

-   Scored mode for `cuttlely check`. `--dataset <id>` runs the dataset check on the flow's draft and exits on the server verdict: 0 when it passed, 1 when it failed, and 2 on a timeout, a server error or a usage error. `--evaluator <id>` repeats for each evaluator, and `--threshold` sets the pass mark from 0 to 100 (100 when omitted). `--gate` uses the dataset, evaluators and pass mark saved on the flow, and exits 0 only when a second read of the flow still stores that check as passed. Diff mode stays the default. Scored mode and `--gate` are in 1.1.0 and later. The 1.0.3 package has no `--gate`. [Fail a build when answers change](./docs/how-to/ci-gate.md).
-   Example GitHub Actions workflows for both check modes. `examples/ci/cuttlely-check.yml` replays recent questions with `--fail-on-changed`, and `examples/ci/cuttlely-check-gate.yml` installs `cuttlely@^1.1.0` and runs `--gate`. Both set `permissions: {}` and cancel an older run of the same workflow.
-   **Passing test set.** A chatflow or an agentflow can require a passing dataset check before Publish. The setting is off until it is turned on, and stores a dataset, its evaluators and a pass mark from 0 to 100. With it on, Publish returns 409 unless the latest stored result passed for the current draft, the same settings, the same test set and the same answer post-processing. Errored scores count as not passed. A harness cannot use the setting, and an agentflow that starts with a form, a webhook or a schedule cannot turn it on. A direct chatflow update, Restore straight to Live, Roll back and Promote from Dev still change Live. See [Evaluations](./docs/how-to/evaluations.md#set-the-pass-mark-and-turn-on-the-gate).
-   **Add to test set** on an answer in the message viewer saves that question and answer as a dataset row, with an editable expected answer. The row records the message, the flow and the date it came from. Saving the same answer into the same dataset again returns the existing row. The route is `POST /api/v1/datasets/rows/from-message`.
-   **Add rated answers to test set** in the message viewer copies thumbs-up or thumbs-down answers for a flow from the last 1 to 90 days into a dataset. A dry run shows how many rows would be added before anything is written. A thumbs-up row uses the answer as the expected output. A thumbs-down row leaves the expected answer empty and marks it as needing one. A message already in the dataset is skipped, and one add writes at most 500 new rows. The route is `POST /api/v1/datasets/rows/from-ratings`. Both routes need `datasets:create` or `datasets:update`, plus view permission for the flow's type.
-   Harness runs can send OpenTelemetry traces, with the same switch and attribute names as chatflow and agentflow runs. `harness.run` is the root, with a span for the route, each specialist, the handoff, each in-process model call and each tool call. A harness run from a chatflow Harness node is nested under that chatflow's trace. A canvas draft try and a Publish check replay send nothing. See [Run traces](./docs/how-to/observability.md#harness-runs).
-   An analyst query step on the run card shows how many rows the query returned and a short table preview, which starts closed. The preview is saved with the run trace and keeps only the first few rows and columns, with each value cut short. It does not store the SQL. `CUTTLELY_ANALYST_TRACE_PREVIEW=false` leaves the cell values out of new traces.
-   New guides. [Evaluations](./docs/how-to/evaluations.md) walks from a test set to a gated Publish. [Run traces](./docs/how-to/observability.md) sends chatflow, agentflow and harness traces to a collector you run, with `examples/otel/collector.yaml`. [Usage over time](./docs/how-to/context-and-tokens.md#usage-over-time) and the [Usage API](./docs/reference/usage-api.md) explain the Usage page, model prices and the check cost lines.

### Changed

-   Chatflow, harness, pipeline, marketplace and version cards take a colour accent: a tint, a border in the card's colour and a coloured ring around the icon, as workflow cards already had. Neighbouring categories use different hues, and title and summary text meet WCAG AA in the light and dark themes. Card size, layout, connection handles and saved flow data are unchanged.
-   The Docker Compose files pass `CUTTLELY_OTEL_TRACES`, `CUTTLELY_OTEL_TRACES_ENDPOINT`, `CUTTLELY_OTEL_TRACES_PROTOCOL`, `CUTTLELY_OTEL_TRACES_CONTENT` and `METRICS_SERVICE_NAME` from `.env`, on the server and on the queue worker. A blank value is unset.

### Fixed

-   The Flow and Model filter labels on the Usage page no longer cover the selected value.

### Upgrade notes / breaking changes

-   **Database changes.** Three migrations run at startup. They add columns to `flow_version_state` for the passing test set setting and its last result, and nullable source and rating columns to `dataset_row`. Existing rows are unchanged. Back up first, as [Upgrading Cuttlely](./docs/upgrading.md) describes.

## [1.0.3] - 2026-10-13

### Added

-   Drafts and Publish for harness canvases. After the first save, **Save Harness** writes a draft, and the canvas chat and **Try it** run that draft. Chatflows and `POST /api/v1/harnesses/:name/runs` keep using the Live team until you select **Publish**. An existing harness stays Live until its next edit on the canvas.
-   Drafts and Publish for pipeline canvases. Scheduled runs, a run you start and a full rebuild keep reading the published pipeline until Publish or Roll back. Preview runs the canvas, including edits not saved yet, and writes nothing to the store. The Publish dialog lists what changed in the same words as version history. An existing pipeline stays Live until its first canvas edit.
-   The Publish check runs on harness drafts. It asks recent prompts from that harness's saved chats on the Live team and on the draft team, and shows the answers, tokens and time side by side.
-   The Publish check can ask the rows of a saved dataset instead of recent questions, and score each answer with the evaluators you pick. Each side gets Pass, Fail or Error per answer and a pass rate.
-   The Publish check replays recorded inputs for agentflows that start from a form, a webhook or a schedule. The dialog calls this **Check recent runs**, shows a short preview of each input, and writes sensitive header and query values as `[REDACTED]`.
-   `cuttlely check --flow <id>` runs the Publish check on a flow's draft from a terminal or a CI job. `--fail-on-changed` exits 1 when any answer changed. The API key is read from `CUTTLELY_API_KEY`. See [Check answers in CI](./docs/how-to/ci-gate.md).
-   Datasets, Evaluators and Evaluations are in the sidebar for the organization owner and for roles that hold their permissions.
-   **Admin** > **Logs** shows recent server logs in the app, with a level filter and time ranges. The organization owner can open it, and so can a role with the new `logs:view` permission. An API key cannot hold that permission.
-   Token usage is recorded per flow, model and day for chatflows, agentflows, Multi Agents, Sequential Agents and harnesses. `GET /api/v1/stats/usage` returns the daily totals, plus totals per flow and per model, for 7, 30 or 90 days or a custom range.
-   Usage totals and the Publish check include an estimated cost. Defaults come from the model list. An organization owner can set or clear a model's price, in US dollars per million tokens. A model with no price is shown as no price, not as zero. The check total for a side prices each model once across that side's answers. A harness check prices the route, specialist, and handoff lines stored under the harness name. A line stored as the node label and a catalog id uses an override on that full string, or the catalog price. On MySQL and MariaDB the daily usage model name keeps case, so two names that differ only by case stay separate and are priced apart. The figure under one answer can differ from that total by one hundred-millionth of a dollar. The figures are estimates.
-   A **Usage** page in the sidebar shows daily input and output tokens and an estimated cost per flow, for 7, 30 or 90 days or a custom range, with flow and model filters. Models with no price are marked, and the organization owner can set or clear a model's price on the same page. People need `chatflows:view` or `agentflows:view` to see it.
-   Named environments for promotion. Version history can list more than two environments in promotion order, for example dev, staging and prod. A version moves one step at a time, the behavior check and the credential check run on each step, and the promote page shows the chain. An existing Dev and Prod setup keeps working as it is. [Versioning](./docs/how-to/versioning.md) has the setup guide.
-   Optional OpenTelemetry traces for chatflow, agentflow, Multi Agents and Sequential Agents runs, with a span for each step, model call and tool call, including token counts. Traces are off until `CUTTLELY_OTEL_TRACES=true` and `CUTTLELY_OTEL_TRACES_ENDPOINT` are set. Questions and answers stay out of traces unless `CUTTLELY_OTEL_TRACES_CONTENT=true`. See [Run traces](./docs/how-to/observability.md).
-   The analyst's row cap and query timeout can be changed in **Admin** > **Server settings** > **Analyst** (`CUTTLELY_ANALYST_ROW_CAP`, 1 to 1000 rows, and `CUTTLELY_ANALYST_STATEMENT_TIMEOUT_MS`, up to 120 seconds). The defaults stay 100 rows and 15 seconds. A PostgreSQL MCP card can set lower values for itself.
-   Optional node packs. Vector stores, outside-service tools and MCP servers, caches and memory backends, and the older completion model and chain cards now ship as node packs. Every install still loads them, so the card list is the same. `CUTTLELY_NODE_PACKS` loads more packs. A saved flow that uses a card that is not installed opens with a placeholder card that names its pack, keeps its lines, and answers 422 with a plain message if it is run. See [Node packs](./docs/how-to/node-packs.md).
-   Smaller Docker builds. `INCLUDE_BROWSER=0` builds an image without Chromium, `INCLUDE_NODE_PACKS=0` leaves the shipped node packs out, and `CUTTLELY_OMIT_GEOIP=true` leaves out the IP location database, so audit events have no country or region. The published image still includes all of them. In an image without Chromium, the Puppeteer and Playwright document loaders fail with `this image has no browser`, and the agent runtime's browser tool returns success: false while the server keeps running.
-   Product-named settings next to the existing ones: `CUTTLELY_SECRETKEY_OVERWRITE`, `CUTTLELY_FILE_SIZE_LIMIT` and `DISABLE_CUTTLELY_TELEMETRY`. If both encryption key variables are set to different values, Cuttlely refuses to start instead of picking one. Webhook callbacks also send an `X-Cuttlely-Signature` header with the same signature, and `METRICS_PREFIX` can prefix metric names.
-   [Roles and permissions](./docs/how-to/roles-and-permissions.md) explains teams, the built-in roles, and every permission key with the pages and API routes it opens.

### Changed

-   The image installs less. The server serves the prebuilt web app without installing the web app's libraries, the server drops dependencies it never loads, and the bundled agent runtime keeps only the code Cuttlely runs.

### Fixed

-   Cards on the chatflow, agentflow, harness and pipeline canvases show Duplicate and Delete on hover and while the card is selected, also while its settings panel is open. The card settings and edit panel has a Close button that stays visible in light and dark mode. Deleting a card or a line clears references to it on other cards, so nothing in the saved flow still points at it.
-   A model grade keeps text, JSON and numeric scores when the grading model cannot be started. Each model score is Error. Grading tokens count when a provider reports them only as an estimate. A provider that reports usage nowhere leaves the check bounded by the time limit. A model grade that is aborted still counts tokens already reported, and does not start another model evaluator.
-   A second row added to a dataset gets the next sequence number instead of repeating the first.
-   In the role dialog, Delete Chunk and Edit Chunk check the same permissions as the API routes they call, and checking Users or Roles no longer adds a view permission you did not pick.

### Security

-   Harness routes are scoped to the caller's workspace. Another team's harness, its runs and its run previews answer 404, the same as a missing name, and cannot be run or overwritten: saving a name that belongs to another team returns 409 and changes nothing. An API key is limited to the workspace bound to that key.
-   The agent runtime's automatic git calls no longer run commands that a repository's own git config names, such as an fsmonitor command, filters or hooks.
-   Reading a publish check no longer includes dataset row inputs, expected outputs, or evaluator ids and names unless the caller can view datasets and evaluators.
-   The usage and flow stats routes need `chatflows:view` or `agentflows:view`, and the evaluation outdated check needs `evaluations:view`.

### Upgrade notes / breaking changes

-   **Harness and pipeline drafts.** After the upgrade, the next edit to an existing harness or pipeline canvas saves a draft. Runs, schedules and the API keep using the published version until you select **Publish**. `CUTTLELY_DRAFTS=off` still turns drafts off for the whole server.
-   **Harness teams.** At startup, a harness saved before harnesses stored a team takes its canvas chat flow's team, otherwise the team named by `CUTTLELY_ETL_DEFAULT_WORKSPACE_ID`, otherwise the only team. A single-team install needs no action. On an install with several teams, a harness that still has no team is not run by a chatflow, webhook, schedule or embed. Set `CUTTLELY_ETL_DEFAULT_WORKSPACE_ID` to the team that should own such harnesses and restart.

## [1.0.2] - 2026-10-11

### Changed

-   The web app runs on React Router 7. Pages, links, sign-in and the unsaved-changes prompt on the canvas work as before.
-   The Word and PowerPoint loaders say so plainly when a file is not a .docx or .pptx. Older .doc and .ppt files were never supported.

### Security

-   Every open dependency security alert is fixed or reviewed. 1.0.1 had 120 open: 1 critical, 28 high, 76 medium and 15 low.
-   The agent runtime moves to PyJWT 2.15.1, which fixes the critical one. It also takes urllib3 2.8, httpx2 and httpcore2 2.13.1, tornado 6.5.9, oauthlib 4 and multidict 6.9.1.
-   The server and web app move to patched releases, among them express 4.22 (with body-parser, cookie, send and serve-static), qs, protobufjs, fast-xml-parser, prismjs, KaTeX, yaml, the MCP SDK 1.32, Google Cloud Storage 7.22, mammoth 1.11 and uuid 11.
-   Azure Blob uploads use the Azure Storage SDK directly. The upload package they used before is unmaintained, and it brought in the retired azure-storage SDK and the `request` library.
-   The canvas renders Markdown with marked, still sanitized, instead of showdown.
-   The Word and PowerPoint loaders refuse anything that is not a ZIP-based Office file before parsing it, so a crafted file can no longer hang the parser.
-   The example apps and the website use patched build tools.
-   The few alerts still open have no fix yet, or are in code Cuttlely never runs. Each one is dismissed on GitHub with the reason.

## [1.0.1] - 2026-10-11

### Added

-   The npm packages ship properly for the first time in 1.0.1, built and published from the v1.0.1 tag after the image and this release are public. `cuttlely` is the launcher: `npx cuttlely start` needs Docker, and it pulls and starts `ghcr.io/cuttlely/cuttlely` at the same version as the package. `@cuttlely/chat` is the embeddable chat widget.
-   `pnpm release X.Y.Z --npm` is how maintainers publish those packages. It runs only from the annotated tag, once the image and the GitHub release for that version are public, and `--dry-run` shows the checks without publishing. [Releases and support](./docs/releases.md#publish-the-npm-packages) lists every check.
-   The Publish check can replay 4, 10, 25, 50, or 100 past questions. 4 is the default. The server takes the most recent distinct questions, runs a few at a time, and the dialog shows progress, Stop, and the totals above the rows.
-   [How the customer care demo works](./docs/how-to/customer-care-demo.md) walks through the new demo team card by card, so you can build the same kind of team on your own systems.

### Changed

-   `LICENSE.md` is the standard Apache License 2.0 text, so GitHub and other license tools identify it. Copyright and attribution are in `NOTICE`.
-   **Try the demo** now opens a customer care team first. A late-order complaint comes in: a customer specialist reads the account from a support desk database, an operations specialist traces the parcel through warehouse and carrier scans, and a policy specialist decides whose fault the delay is from a written service policy once operations has found the cause, with the remedy for every tier. Harness Prime picks the remedy for the customer's tier and history and writes the decision, the reply to the customer, the actions and the evidence. Each specialist has its own made-up data and Python tools in its own folder. The bakery team stays as the quickstart, one click away on the same card.

### Deprecated

-   `cuttlely@1.0.0` and `@cuttlely/chat@1.0.0` on npm. They were built from a commit after the v1.0.0 tag, so they do not match it. Use 1.0.1 or later. They stay installable and are marked deprecated on npm.

### Security

-   Dependencies on patched releases: DOMPurify 3.4.16, sanitize-html 2.17.7, moment 2.31.0, `@langchain/mongodb` 1.3.1 and `@langchain/redis` 1.1.1.

## [1.0.0] - 2026-10-10

The first Cuttlely release. It covers everything on `main` up to the release tag.

Cuttlely is the open-source agent platform for applications: build an agent team on a canvas or from a description, chat with it in minutes, and call it from your app through the API. The README and docs lead with that, with a real API call to a small team and the chat-first path for newcomers.

### Harnesses

-   Build agent teams on the harness canvas. Harness Prime reads the question, routes each part to a specialist using a short summary of each one, and writes one answer. A chatflow calls the whole team by name.
-   Specialists run in the agent runtime that ships with Cuttlely and starts with it on the same server. Each turn starts a fresh session, and follow-up questions still work. Specialists get their tools directly, load playbooks only when needed, and their instructions name each playbook.
-   Harness Prime reads up to 4,000 characters of each specialist answer, and it sees images attached to the turn. Images a specialist writes during a turn show up in the chat.
-   A step can wait for an earlier step and use its result.
-   The run card shows the route, each specialist, and the tokens in and out. Specialist tokens count toward the turn total, and cached prompt tokens are shown separately.
-   Build with AI on the harness canvas: describe your team and a first version lands on the canvas.
-   **Try the demo** on a new install: pick or add one model key, and a ready-made bakery team (made-up sales data and a made-up handbook) opens with its chat open and three starter questions. The first one answers with a chart.
-   Charts and other images a team makes also show up in the harness canvas chat.
-   A question asked while the agent runtime is still starting waits for it, up to a minute (`CUTTLELY_HERMES_START_WAIT_MS`), instead of failing with "Hermes did not accept POST /v1/runs".
-   Harness templates open on your own model key: the sample xAI Grok card becomes the chat model you have a key for, or keeps xAI with your key filled in. A model card with no key picked picks your key when exactly one fits.

### Analyst

-   A specialist with its own database. It creates tables, adds rows and answers questions about them, and it never reads Cuttlely's own tables. Turn it on with `CUTTLELY_ANALYST=auto`. The analyst database is kept apart from the application database, including on Render.
-   Long results come back in pages ("show more"). The run card keeps every row a query returned, behind the query chip.
-   A read-only analyst fixes a failed SQL statement once by itself. The SQL dialect follows the PostgreSQL credential on its card.
-   A 15-second statement timeout applies to every analyst call, on Postgres and on SQLite.

### ETL pipelines

-   Pipelines load files, a CSV or a code repository, then clean, split, embed and store the data for search. A run embeds only what changed and can run on a schedule. Local embeddings need no provider key.
-   Harnesses and chatflows search a pipeline's output with the **ETL Retriever**.
-   Deleting a pipeline also deletes the vectors it wrote.
-   Build with AI on the ETL canvas: describe your data and a first pipeline lands on the canvas.

### Chatflows and agentflows

-   The new card look is the default: compact cards, with settings in a side panel. People can choose **Classic cards** for themselves, and `CANVAS_CARD_LOOK=classic` sets classic as the server default.
-   Typing in a card field or a document loader field keeps your cursor where it was.
-   Every bundled template opens cleanly. Nine templates whose cards overlapped were respaced.
-   Opening a canvas fits every card in view.
-   Older V1 agentflows are hidden from the app and keep running. New agentflows use the current workflow canvas.
-   The xAI Grok card's **Model** field is a list of current Grok models, starting at `grok-4.7`. Any other model name your xAI account offers can also be typed in, and model fields that allow typing keep what you typed.
-   Model lists are current as of October 9, 2026, for every chat model, LLM and embedding card that has one: new models and prices, models the provider has shut down removed, and current defaults on new cards (for example `gpt-5.6-luna` on OpenAI, `claude-haiku-5-5` on Anthropic, `gemini-3.8-flash` on Google Gemini and Vertex AI, `deepseek-flash` on DeepSeek, `mistral-small-latest` on Mistral, `voyage-4` on Voyage AI and `text-embedding-3-small` on OpenAI embeddings).
-   OpenRouter, Fireworks, Together AI, SambaNova, NVIDIA NIM, IBM watsonx, Alibaba Tongyi and CometAPI cards offer a **Model** list of popular current models. Every model list also takes a typed model name, so a flow saved with a model that has left the list still opens and runs with it. Cards for servers you run yourself, such as Ollama, LocalAI, LiteLLM and OpenAI Custom, keep a plain text field.
-   Claude Sonnet, Haiku, Fable and Mythos 5 and later get no temperature, top P or top K, which those models refuse, and the Anthropic card offers adaptive thinking and effort on the Claude 5 models. GPT-6 models are treated as reasoning models on the OpenAI and Azure OpenAI cards.
-   Bring flows from other tools with a checked import wizard, from the **Import** menu on Chatflows. See [Bring your existing flows](./docs/bring-your-flows.md).
-   **Deprecated:** the OpenAI, Azure OpenAI and Cohere LLM (text completion) cards no longer appear in the node list for new flows, not even when searched by name, because those providers no longer offer a completion model. Flows that already use one still open and run as before. For new flows, use the chat model card of the same provider. Other deprecated cards show again when you search their exact name.

### Build with AI

-   On the chatflow, harness, ETL and workflow canvases, describe what you want and a first version lands on the canvas. Every part and connection is checked first, problems get one repair round, and credentials are matched by name. The building model is one of your own credentials.
-   Build with AI starts on a model you have a key for, with your key picked when only one fits. The list shows models for your keys first, and advanced settings wait under **More settings**.

### Versioning, Publish and Dev to Prod

-   Version history is on by default. Each save records what changed and who changed it, with diff colors and secret-looking text hidden. Restore a version, or open it as your draft. `CUTTLELY_VERSIONS=off` turns history off.
-   Drafts are on by default for chatflows and agentflows. The canvas saves to a draft. The API, embeds, shared links, schedules and webhooks keep serving Live until you publish. History shows Published markers and offers **Roll back Live**. `CUTTLELY_DRAFTS=off` turns drafts off.
-   The Publish check runs up to 10 recent questions on Live and on the draft and shows the answers side by side, with the tokens and time each took. It works on chatflows and on agentflows that start with a chat message.
-   Keep a copy of every version in a GitHub repository, from Admin, Version History. First-run setup goes straight into the app; it does not stop at a GitHub page.
-   Dev to Prod: Prod reads what Dev published, shows what would change and which credentials it needs, can run the same check, and goes Live only when its owner selects **Promote to Live**.

### Install and operations

-   A published Docker image, `ghcr.io/cuttlely/cuttlely:X.Y.Z` and `:latest`. Compose pulls it by default and builds your checkout when it cannot pull. The image reports its health from `/api/v1/ping`.
-   `npx cuttlely` starts that image. The `cuttlely` package is a Docker launcher, and `@cuttlely/chat` is the embeddable chat widget. The server stays in the image.
-   The Docker image runs on Debian trixie with Node 24. It runs as the `node` user and keeps its data in `/var/cuttlely`. Compose passes `CUTTLELY_VERSIONS`, `CUTTLELY_DRAFTS` and `CUTTLELY_ANALYST` from `.env`.
-   A Render Blueprint runs one container with Postgres.
-   From source on Node 24 with pnpm.
-   Sign in with a local account, or with WorkOS AuthKit for a team. On a fresh install the server log prints a one-time setup link, so the first account can be created in the browser, including through Docker's published port.
-   One process and SQLite by default. Harness turns use a SQLite queue in the web process.
-   **Server settings, Restart**: a full-screen view follows the restart (saved, runs finishing, stopping, each start-up step, back). When chats or agent team runs are in progress, Restart asks whether to let them finish (up to the turn time limit) or restart now; new runs wait meanwhile. The manual restart steps have a copy button.
-   **Server settings, safe boot**: a start that can't open the database after a settings change stops (exit 76) instead of running half-started, the start script starts it again, and its settings never become the last good copy, so the third start puts back the settings that worked. The restart screen shows that outcome as **The new settings did not start**. `pnpm verify` checks it on the real server (`pnpm safeboot:check`). When the start script (Docker, Render, a source install) does the rollback, it now tells the server, so the safe boot banner and that restart screen outcome show there too.
-   **Server settings guide** ([docs/how-to/server-settings.md](./docs/how-to/server-settings.md)) with real screenshots. Polish: high-risk changes need RESTART typed in the review; the safe boot banner has See what changed and Try it again; All settings has Copy as .env (secrets left out); queue mode reminds you to restart the workers; Switch database warns about the encryption key for a database that already holds Cuttlely data. On a phone the sections sit in one sideways row and the save bar fits; dialog buttons are in sentence case; setting names and the search field read clearly in dark mode. The page always keeps room for the save bar: it scrolls fully clear of it, and a field you move to never ends up under it. The sidebar marks the page you are on, also when you open it from an address, a link or the back button, including the pages under Admin.
-   **A one-time setup link when nobody can sign in**: a server with no account, the password sign-in off and no AuthKit (for example Render without the WorkOS values) prints a link in its log that opens only Sign-in & identity. Create the owner with a password, or set up AuthKit after a test sign-in with the owner email. The link works once and stops working once the first account exists. When accounts exist but no sign-in method is on, the browser shows the Sign In page with Sign-in is not configured instead of an empty page, and the log says how to turn one back on.
-   **Health check knows about the database**: while Cuttlely can't reach its database, at startup or later, `GET /api/v1/ping` answers `503` with a plain reason (for example `database unreachable: connection refused`), so Docker shows the container unhealthy and Render keeps a deploy without its database from going live. The log has one line naming the host and port, never the password, and Cuttlely never says it is ready without its database. Ping answers `pong` again once the database does.
-   **Server settings, Set up your server**: three optional first steps at the top of Server settings (sign-in for your team, the analyst, a model key), each opening the same section. Skip for now hides them.
-   **Server settings, Switch database**: SQLite or Postgres from the Database section. The new database is always tested first (sign-in, can create tables, empty or Cuttlely data already, other tables refused), the dialog says how the owner gets back in afterwards, the switch needs RESTART typed, and the previous database is kept for Switch back. Data is not copied.
-   **Server settings, Set up AuthKit**: a four-step guide in Sign-in (WorkOS key and Client ID with Staging or Production detected from the key, redirect addresses filled in with copy buttons, Generate seal, first owner email), then a real test sign-in with the values on screen, bound to the owner's browser session, before anything is saved. Password sign-in cannot be turned off until a test sign-in with the exact AuthKit values passes.
-   **Server settings, Test connection**: Analyst, File storage and Models each have a Test connection card that tries the values on the page before you save (Postgres sign-in and read-only check; S3, Google Cloud or Azure find, write and remove a small test file; the model list is fetched and checked). Errors come back in plain words, never with a secret in them.
-   **Admin, Server settings** (owner only): sign-in, database, agent runtime, analyst, models, storage, security, integrations and advanced settings in one page, with search, plain-language help, a review step before saving, Locked for values set where Cuttlely is installed, All settings, and History. Secrets are write-only. Changes apply at the next restart.
-   `scripts/start-cuttlely.sh` restarts the server in place when it exits with code 75, which is how Server settings applies a change. Safe boot puts back the last settings that started after two starts in a row that did not finish, and `pnpm settings list|unset NAME|restore` is the way back in from a terminal. [Upgrading Cuttlely](./docs/upgrading.md) has the details.
-   `pnpm verify` is the local merge gate.
-   Upgrades are tested. The full `pnpm verify` starts the current server on data written by an older Cuttlely and checks that flows, version history, credentials and harnesses survive (`pnpm upgrade:check`). [Upgrading Cuttlely](./docs/upgrading.md) covers backup, upgrade and roll back.
-   Model dropdowns and prices come from a model list the Cuttlely maintainers keep in this repository. A server fetches it from `main` at most once a day (5 second timeout) and uses the copy bundled with its build when that fails. `MODEL_LIST_CONFIG_JSON=bundled` turns the fetch off; a file path or URL replaces the list.
-   A quieter first start: the agent runtime skips about ten "Nous Portal not configured (run: hermes auth)" warnings, since Cuttlely never uses Nous Portal. Set `CUTTLELY_HERMES_NOUS_WARNINGS=show` to see them.
-   Start-up never looks stuck: the image build names each long step (1 of 4 to 4 of 4), the start script and server log each boot step, the log ends with `✅ Cuttlely is ready. Open http://localhost:43117`, and a browser opened during boot gets a **Cuttlely is starting** page that opens Cuttlely when it is ready. Ping answers `503` with `"status":"starting"` until then, so the Compose health check reads `health: starting`, then `healthy`. `CUTTLELY_STARTING_PAGE=off` turns the page off.
-   **Graceful shutdown**: on SIGTERM or SIGINT (what Docker and Render send on every stop and deploy), Cuttlely stops taking new requests, which get `503` with `Retry-After` (ping too), and lets running answers and streams finish for up to 25 seconds (`CUTTLELY_DRAIN_TIMEOUT_MS`). A run still going after that gets a `503`, or an `error` event with status `503` and code `UNAVAILABLE` on a stream, instead of a cut connection. A second signal stops at once. The Compose files give the container 35 seconds to stop.

### Security and API

-   The agent runtime makes no request to models.dev unless `CUTTLELY_MODELS_DEV=1` is set. `SECURITY.md` lists every host Cuttlely connects to and how to turn each off.
-   The API-key chatflow list returns only the flows bound to that key, and only their `id`, `name`, `deployed`, `category` and `type`.
-   Refreshing an OAuth credential needs a session or an API key with credential permissions.
-   Server settings (`/api/v1/server-settings`) are for the owner's signed-in session only. API keys are refused, secret values are accepted but never returned or logged (request bodies stay out of debug logs), and every save, discard and restart goes into the settings history.
-   Prediction errors keep their real status. A streamed `error` event carries `status` and `code`.
-   A model provider that keeps answering 429 is reported as `429` with `Retry-After` (the provider's wait when it sends one, otherwise 30 seconds), not as `500`, and within about 20 seconds instead of about 95: chat models and LLMs make at most 3 tries and start no new try after 20 seconds. A one-off 429 still recovers on the next try. A streamed `error` event also carries `retryAfter`.
-   A prediction with `Origin: null`, or an Origin that is not a URL, is refused.
-   Override configuration never takes a port from a request.
-   A request value never runs as code. In Multi-Agent and Sequential Agent flows, an allowlisted variable referenced in a code input is inserted as escaped text, so it reads as the same text inside quotes and cannot become code anywhere else (covered by tests, including an injection attempt).
-   Dependencies are on patched releases: `pnpm audit` reports no critical advisory and three high ones, none with a fixed release (two in Puppeteer's browser download, which Cuttlely skips, and `braces` in the command-line file matcher and in dev tooling). `expr-eval` is not installed: the older community package that depended on it is gone, and that package has no fixed release. The UI no longer installs Create React App (every UI script already runs Vite), and the server no longer installs a mail library it never used. Excel files are read with SheetJS 0.20.3, the fixed release SheetJS publishes on its own download site. The UI, agentflow and observe builds run on Vite 6.
-   The Docker image is built in two stages: the image you run has production packages only and no compilers.
-   Prediction uploads stay per chat. An image, audio or other file sent again with the same name, in the same chat or another one, is stored under a new name and never replaces an earlier file. Deleting a chat also removes the documents it sent, not only its folder.
-   Deleting a flow also deletes its leads (the name, email and phone people left in its chat), in the same step as the flow, its messages, feedback and upsert history. If any part fails, nothing is deleted.
-   Override configuration never takes the Agent card's knowledge lists (`agentKnowledgeDocumentStores`, `agentKnowledgeVSEmbeddings`) from a request, nor any list whose items choose an embeddings, vector store or model card. A request could otherwise add a knowledge item with no saved credential, which some providers run on a key from the server's environment.
-   Override configuration never switches the model, embeddings or vector store card a step uses (`agentModel`, `llmModel`, `conditionAgentModel`, `humanInputModel`, `embeddingModel`, `vectorStore`, and any picker that loads a card's settings). The saved credential belongs to the owner's card, and another provider could fall back to a key in the server's environment. Settings on the owner's card, such as `modelName` and `temperature` in `agentModelConfig`, still apply when allowlisted.
-   File names stored with a flow can never read outside that flow's folder (covered by tests).
-   Prediction uploads follow the flow's upload settings on the server, not only in the chat. An image, recording, document or chat file the flow does not accept is refused before anything is stored: 403 when that kind of upload is off, 400 for a file type the flow does not take. The chat, the shared chat and the embed upload as before when uploads are on.
-   A file link in an Agent's answer is signed and opens for 15 minutes without the flow's API key, for that one file in that conversation of that flow. Before, a browser user of a key-protected flow got 401 from the link. A changed or expired link is refused, and the key and session checks are unchanged.

### Good to know

Back up your data directory, including its encryption key, before any upgrade. [Upgrading Cuttlely](./docs/upgrading.md) has the steps and how to roll back.

-   **Status codes.**
    -   A prediction with `Origin: null` (sandboxed iframes, `file://` pages) or an Origin that is not a URL gets 403. Server-to-server calls without an Origin are accepted.
    -   Uploading an attachment when uploads are off for the flow returns 403. A file type the flow does not allow returns 400.
    -   A harness that cannot run returns 422 `CANNOT_RUN`. Other 4xx errors keep their status: 402 `QUOTA_EXCEEDED`, 403 `FORBIDDEN`, 404 `NOT_FOUND`, 429 `RATE_LIMITED`. Anything else is 500 `INTERNAL_ERROR`.
    -   An OAuth credential refresh that the provider rejects with 401 returns 502.
-   **Streaming rule.** `/api/v1/prediction` and the canvas test chat route (`/api/v1/internal-prediction`) stream only for `streaming: true` or `streaming: "true"`. Values like `1`, `"1"` or `"TRUE"` get a JSON answer.
-   **Port overrides.** `port`, `*_port` and `*Port` settings are never taken from a request, even when allowlisted. Leave port entries out of your override configuration, and remove any that are already there. See [Override configuration](./docs/reference/override-config.md).
-   **Stream error events.** A streamed `error` event keeps the message in `data` and adds `status` and `code`.
-   **Image path.** The image's working directory is `/usr/src/cuttlely` (was `/usr/src/flowise`). Update any volume, script or shell command that used the old path. The data volume (`/var/cuttlely`) is not affected.
-   **Prediction uploads.** `POST /api/v1/prediction/:id` takes only the uploads the flow accepts. Documents sent in `files` or as uploads need file uploads on (**Configuration**, **File Upload**, **Enable Full File Upload**), images need a card with image uploads on, and audio needs Speech to Text. Others get 403 when that kind is off, or 400 for a type the flow does not take, and nothing is stored. A file for a document loader input allowed in Override Config is still taken. See [Send a file with the question](./docs/api.md#send-a-file-with-the-question).
-   **Knowledge list overrides.** `agentKnowledgeDocumentStores` and `agentKnowledgeVSEmbeddings` are never taken from a request, even when allowlisted. Remove them from your override configuration; the knowledge saved on the Agent card is used. See [Override configuration](./docs/reference/override-config.md).
-   **Card picker overrides.** `agentModel`, `llmModel`, `conditionAgentModel`, `humanInputModel`, `embeddingModel` and `vectorStore` are never taken from a request, even when allowlisted. Allowlist settings on the card instead (for example `modelName` in `agentModelConfig`). See [Override configuration](./docs/reference/override-config.md).
-   **Request variables.** Request `vars` reach `{{$vars}}` only in Multi-Agent and Sequential Agent flows. In chatflows and agentflows they reach code that reads variables, not `{{$vars}}` in a card's text. In Multi-Agent and Sequential Agent code inputs, a request value written as `{{$vars.name}}` is now inserted as escaped text: inside quotes it reads as before, outside quotes anything but a number stops that card's code with a syntax error. Read `$vars.name` in code instead. See [Request values in code inputs](./docs/reference/override-config.md#request-values-in-code-inputs).
-   **API-key chatflow list.** `GET /api/v1/chatflows/apikey/:apikey` lists only flows bound to that key, with five fields. An unknown key gets 401.
-   **OAuth refresh.** `POST /api/v1/oauth2-credential/refresh/:credentialId` needs a session or an API key with `credentials:create` or `credentials:update`. A credential in another workspace gets 404.
-   **Drafts on by default.** A canvas save starts a draft, and **Publish** makes it Live. Scripts that call `PUT /api/v1/chatflows/:id` write Live. `CUTTLELY_DRAFTS=off` makes the canvas save straight to Live.
-   **Version history on by default.** It needs `git` on `PATH`; the image includes it. `CUTTLELY_VERSIONS=off` turns it off.
-   **Model lists.** Models their providers have shut down, or shut down before November 2026, are not offered, among them `gpt-3.5-turbo`, `gpt-4`, `o1`, Claude 3 models, Gemini 1.5 and 2.0, `deepseek-chat`, `mistral-tiny` and Cohere v2 embeddings. A flow saved with one keeps that model name and still sends it, so it works for as long as the provider accepts it; pick a current model on the card to move off it.
-   **Card look.** The new card look is the default. `CANVAS_CARD_LOOK=classic` sets classic cards for everyone who has not chosen.
-   **V1 agentflows.** Existing V1 agentflows run and open from a direct link. You can't create, duplicate or save one as a template.
-   **Local account on by default.** `scripts/start-cuttlely.sh` turns the local password account on (`CUTTLELY_LOCAL_ADMIN=true`) unless you set it; a blank value counts as unset. In Docker it stays on even with WorkOS keys (Compose sets `CUTTLELY_INSTALL=docker`). From source, the start script leaves it off when `WORKOS_API_KEY` is set or `packages/server/.env` sets it. On Render it is left off. Set `CUTTLELY_LOCAL_ADMIN=false` in `.env` to keep it off.
-   **Node 24.** Running from source needs Node 24 (`.nvmrc`).
-   **Data directory.** Data lives in `~/.cuttlely`, or `/var/cuttlely/data` in Docker and on Render. Keep the encryption key with the database.

[Unreleased]: https://github.com/cuttlely/cuttlely/compare/v2.7.3...HEAD
[2.7.3]: https://github.com/cuttlely/cuttlely/compare/v2.7.2...v2.7.3
[2.7.2]: https://github.com/cuttlely/cuttlely/compare/v2.7.1...v2.7.2
[2.7.1]: https://github.com/cuttlely/cuttlely/compare/v2.7.0...v2.7.1
[2.7.0]: https://github.com/cuttlely/cuttlely/compare/v2.6.0...v2.7.0
[2.6.0]: https://github.com/cuttlely/cuttlely/compare/v2.5.7...v2.6.0
[2.5.7]: https://github.com/cuttlely/cuttlely/compare/v2.5.6...v2.5.7
[2.5.6]: https://github.com/cuttlely/cuttlely/compare/v2.5.5...v2.5.6
[2.5.5]: https://github.com/cuttlely/cuttlely/compare/v2.5.4...v2.5.5
[2.5.4]: https://github.com/cuttlely/cuttlely/compare/v2.5.3...v2.5.4
[2.5.3]: https://github.com/cuttlely/cuttlely/compare/v2.5.2...v2.5.3
[2.5.2]: https://github.com/cuttlely/cuttlely/compare/v2.5.1...v2.5.2
[2.5.1]: https://github.com/cuttlely/cuttlely/compare/v2.5.0...v2.5.1
[2.5.0]: https://github.com/cuttlely/cuttlely/compare/v2.4.0...v2.5.0
[2.4.0]: https://github.com/cuttlely/cuttlely/compare/v2.3.1...v2.4.0
[2.3.1]: https://github.com/cuttlely/cuttlely/compare/v2.3.0...v2.3.1
[2.3.0]: https://github.com/cuttlely/cuttlely/compare/v2.2.1...v2.3.0
[2.2.1]: https://github.com/cuttlely/cuttlely/compare/v2.2.0...v2.2.1
[2.2.0]: https://github.com/cuttlely/cuttlely/compare/v2.1.5...v2.2.0
[2.1.5]: https://github.com/cuttlely/cuttlely/compare/v2.1.4...v2.1.5
[2.1.4]: https://github.com/cuttlely/cuttlely/compare/v2.1.3...v2.1.4
[2.1.3]: https://github.com/cuttlely/cuttlely/compare/v2.1.2...v2.1.3
[2.1.2]: https://github.com/cuttlely/cuttlely/compare/v2.1.1...v2.1.2
[2.1.1]: https://github.com/cuttlely/cuttlely/compare/v2.1.0...v2.1.1
[2.1.0]: https://github.com/cuttlely/cuttlely/compare/v2.0.4...v2.1.0
[2.0.4]: https://github.com/cuttlely/cuttlely/compare/v2.0.3...v2.0.4
[2.0.3]: https://github.com/cuttlely/cuttlely/compare/v2.0.2...v2.0.3
[2.0.2]: https://github.com/cuttlely/cuttlely/compare/v2.0.1...v2.0.2
[2.0.1]: https://github.com/cuttlely/cuttlely/compare/v2.0.0...v2.0.1
[2.0.0]: https://github.com/cuttlely/cuttlely/compare/v1.8.0...v2.0.0
[1.8.0]: https://github.com/cuttlely/cuttlely/compare/v1.7.17...v1.8.0
[1.7.17]: https://github.com/cuttlely/cuttlely/compare/v1.7.16...v1.7.17
[1.7.16]: https://github.com/cuttlely/cuttlely/compare/v1.7.15...v1.7.16
[1.7.15]: https://github.com/cuttlely/cuttlely/compare/v1.7.14...v1.7.15
[1.7.14]: https://github.com/cuttlely/cuttlely/compare/v1.7.13...v1.7.14
[1.7.13]: https://github.com/cuttlely/cuttlely/compare/v1.7.12...v1.7.13
[1.7.12]: https://github.com/cuttlely/cuttlely/compare/v1.7.11...v1.7.12
[1.7.11]: https://github.com/cuttlely/cuttlely/compare/v1.7.10...v1.7.11
[1.7.10]: https://github.com/cuttlely/cuttlely/compare/v1.7.9...v1.7.10
[1.7.9]: https://github.com/cuttlely/cuttlely/compare/v1.7.8...v1.7.9
[1.7.8]: https://github.com/cuttlely/cuttlely/compare/v1.7.7...v1.7.8
[1.7.7]: https://github.com/cuttlely/cuttlely/compare/v1.7.6...v1.7.7
[1.7.6]: https://github.com/cuttlely/cuttlely/compare/v1.7.5...v1.7.6
[1.7.5]: https://github.com/cuttlely/cuttlely/compare/v1.7.4...v1.7.5
[1.7.4]: https://github.com/cuttlely/cuttlely/compare/v1.7.3...v1.7.4
[1.7.3]: https://github.com/cuttlely/cuttlely/compare/v1.7.2...v1.7.3
[1.7.2]: https://github.com/cuttlely/cuttlely/compare/v1.7.1...v1.7.2
[1.7.1]: https://github.com/cuttlely/cuttlely/compare/v1.7.0...v1.7.1
[1.7.0]: https://github.com/cuttlely/cuttlely/compare/v1.6.1...v1.7.0
[1.6.1]: https://github.com/cuttlely/cuttlely/compare/v1.6.0...v1.6.1
[1.6.0]: https://github.com/cuttlely/cuttlely/compare/v1.5.2...v1.6.0
[1.5.2]: https://github.com/cuttlely/cuttlely/compare/v1.5.1...v1.5.2
[1.5.1]: https://github.com/cuttlely/cuttlely/compare/v1.5.0...v1.5.1
[1.5.0]: https://github.com/cuttlely/cuttlely/compare/v1.4.10...v1.5.0
[1.4.10]: https://github.com/cuttlely/cuttlely/compare/v1.4.9...v1.4.10
[1.4.9]: https://github.com/cuttlely/cuttlely/compare/v1.4.8...v1.4.9
[1.4.8]: https://github.com/cuttlely/cuttlely/compare/v1.4.7...v1.4.8
[1.4.7]: https://github.com/cuttlely/cuttlely/compare/v1.4.6...v1.4.7
[1.4.6]: https://github.com/cuttlely/cuttlely/compare/v1.4.5...v1.4.6
[1.4.5]: https://github.com/cuttlely/cuttlely/compare/v1.4.4...v1.4.5
[1.4.4]: https://github.com/cuttlely/cuttlely/compare/v1.4.3...v1.4.4
[1.4.3]: https://github.com/cuttlely/cuttlely/compare/v1.4.2...v1.4.3
[1.4.2]: https://github.com/cuttlely/cuttlely/compare/v1.4.1...v1.4.2
[1.4.1]: https://github.com/cuttlely/cuttlely/compare/v1.4.0...v1.4.1
[1.4.0]: https://github.com/cuttlely/cuttlely/compare/v1.3.2...v1.4.0
[1.3.2]: https://github.com/cuttlely/cuttlely/compare/v1.3.1...v1.3.2
[1.3.1]: https://github.com/cuttlely/cuttlely/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/cuttlely/cuttlely/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/cuttlely/cuttlely/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/cuttlely/cuttlely/compare/v1.0.3...v1.1.0
[1.0.3]: https://github.com/cuttlely/cuttlely/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/cuttlely/cuttlely/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/cuttlely/cuttlely/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/cuttlely/cuttlely/releases/tag/v1.0.0
