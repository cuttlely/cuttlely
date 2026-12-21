# Changelog

This file records every notable change to Cuttlely. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and Cuttlely uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html). [Releases and support](./docs/releases.md) explains what counts as a breaking change and which versions get fixes.

## [Unreleased]

### Added

-   Dashflow summary-to-detail card `drilldown`: `table`, `bar`, `donut`, `trend` and `stacked` cards can link to a detail `table` card on the same dashboard with equality matching, `dateBuckets`, `valueMap`, `where` conditions, custom drawer `columns`/`label`, and full stored-row pagination without adding sources or invalidating saved snapshots.

### Changed

-   Refresh the bundled model catalog for December 21, 2026: add Gemini Helium and Azure GPT-6.3 Astra, remove retired xAI, Together AI, Fireworks and SambaNova endpoints, and select available Fireworks and SambaNova models for new nodes. Saved flows keep their selected model IDs.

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
