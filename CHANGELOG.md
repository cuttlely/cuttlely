# Changelog

This file records every notable change to Cuttlely. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and Cuttlely uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html). [Releases and support](./docs/releases.md) explains what counts as a breaking change and which versions get fixes.

## [Unreleased]

### Added

-   Opt-in interactive Dashflows for signed-in team publications: typed dashboard and card filters, inclusive date ranges, temporary reader selections, explicit freshness and refresh controls, prior-result labels and displayed-result evidence. Published rows keep their default labels through unavailable responses, failed updates and republish conflicts. Invalid text or number drafts preserve submitted updates. Cancel and Escape discard unapplied edits while preserving the last applied selection and active updates. Each manual Apply closes evidence for the previous result. Builders can test filters and save server-resolved defaults before refreshing and republishing. Publications remain frozen by default, public links remain frozen, and CSV export reflects the published snapshot (#663).

-   Dashflows adds a searchable tested-source picker, schema-aware field and parameter controls, exact-number JSON checks and Advanced nested-row settings in both card editors. Visual Studio stages Data-tab changes until validation succeeds, supports discarding incomplete edits and resumes autosave on the next edit after a failed save. Source validation uses current eligible metadata, including private-upload column metadata (#659).

-   Self-serve enterprise renewal evaluation runner, synthetic PostgreSQL fixtures and guide with reference contract checks and traceable dashboard evidence.
-   Capability maturity reference with CI coverage, preview live-check limits and operational practices, linked from Enterprise, Platform, releases and the docs index.

### Changed

-   Dashflows simplifies the card settings dialog, card wizard, start screen, Shape dialog and toolbar tooltips, keeps multiple empty chart boxes and non-overlapping cards on the canvas, and adds one-click dashboard templates (Executive KPI overview, Sales and revenue breakdown, Operations table and trends) that fill every box from one ready dataset in one undo step or carry into spreadsheet and sample-data dashboards (#887, #888, #895, #897).

-   Refresh the bundled model catalog for December 28, 2026: add Claude Opus 5.6 and Claude Sonnet 5.6 to the Anthropic, Amazon Bedrock, Vertex AI, OpenRouter and CometAPI lists, update the OpenRouter prices for `deepseek/deepseek-v4.1-flash`, `deepseek/deepseek-v4-pro-0813`, `moonshotai/kimi-k3` and `z-ai/glm-5.3` to the public OpenRouter model API, and show Adaptive Thinking for Claude Opus 5.6, Claude Sonnet 5.6 and Claude Fable 5.2 in the Anthropic chat node. Always-on thinking models (Claude Fable 5, Fable 5.1, Fable 5.2, Opus 5.5, Opus 5.6, Sonnet 5.5 and Sonnet 5.6) use adaptive thinking by default and ignore saved manual thinking budgets; explicit effort still requires Adaptive Thinking to be enabled.

### Fixed

-   Vertex AI chat nodes with Region left blank use the global endpoint for newer Claude models, including custom model names. Older regional Claude models keep the provider default, and explicit Region selections take precedence.
-   Version History GitHub copying offers explicit review and comparison of proven version-file clashes, with final queued outcomes and overwrite acknowledgement before copying resumes (#774). Foreign files remain protected. The duplicate-message fix (#772) first ships in this release.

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
