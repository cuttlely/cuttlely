# CHROMATA native runtime: compatibility and upgrades

CHROMATA is Cuttlely’s native agent harness. Cuttlely 2.0.0 and later use the CHROMATA native runtime. Cuttlely 1.8.0 and earlier use the Hermes Agent Runtime. Confirm the deployed Cuttlely version before choosing runtime diagnostics, configuration, or tests. Use this guide for CHROMATA compatibility and upgrades from earlier releases.

Cuttlely owns the execution loop, scheduling, tool permissions and session storage. The native file worker carries selected MIT-licensed routines for text extraction, output formatting and redaction. Their copyright and license notices accompany the worker.

## Guided upgrade for a targeted release

1. Back up the application database, managed files and installation key. Record the deployed image and storage settings. On ephemeral hosts, finish the [PostgreSQL side-store upgrade](../how-to/postgres-side-stores.md) and verify recovery on the existing deployment.
2. Export the published teams and run the upgrade report on the candidate build.

    ```sh
    node scripts/kraken-preflight.mjs --upgrade ./teams.json
    ```

    Resolve each `admissionGaps` finding. The report suggests `strict` for teams without deferred grants and `on-demand` for teams that need representative requests. Exit 0 means the export can proceed to a runtime test. Exit 1 means there are admission gaps, exit 2 means the input is invalid, and exit 3 means host checks or deferred grants need rehearsal. The report reads the export without modifying the installation.

    To check a saved search credential after publication, run this on the installation serving the team.

    ```sh
    node scripts/kraken-preflight.mjs --upgrade --installed-search saved-team-name
    ```

    The check verifies credential ownership and the published binding. Use a signed request to confirm the provider works.

3. Rehearse on an isolated restore using the 2.0 image and a representative request for every required specialist or tool. Check new and existing chats, each client entry point, credential bindings and the contents of any downloads. Check the [bundled offline executor](#run-saved-shell-and-python-workloads-offline) for general Python or shell, and provision the [interactive browser](#open-an-interactive-offline-browser-session) for browser roles. Adapt unsupported assignments before moving those teams.
4. Stop admitting jobs on the old deployment and let active work drain. Deploy the same release image to the API and workers with the verified database, file provider and installation key. Repeat the canary and include a worker replacement.
5. Keep the previous image and backup available until the rehearsal passes. [Roll back](#rollback) if a required path fails.

### Clean native install

Use the native-only image for the API and any external workers. Configure PostgreSQL and the same persistent installation key for every process on an ephemeral host. Choose PostgreSQL for managed files or configure the same private S3-compatible store on every process. If using SQLite, retain the data volume. Rehearse imported teams with each specialist and tool they need.

Create the first operator and workspace, add a test model credential, publish a simple team, and send a real signed request. Verify the answer and the native trace. With an external worker, also submit a named run and read its completed result. On ephemeral hosts, repeat after replacing the API and worker disks, using the same database and key.

## Checking a team before cutover

Export the saved harness canvas, then run the following command inside a built Cuttlely checkout or image. The command accepts a single export, a JSON array, or `-` for standard input.

```sh
node scripts/kraken-preflight.mjs ./team.canvas.json
```

Exit code 0 means the graph passed the capability check and is ready for a runtime test. Exit code 1 lists specialists and assignments that need a native-compatible configuration. Exit code 2 identifies an unreadable or invalid export or an input containing no harness. Exit code 3 means the export needs an installation check for a playbook or file-enabled role. The export cannot prove which generation owns host files. A valid saved team name lets the preflight report matching local workspace files as observations. Run the saved team on the target installation and exercise the assigned file or playbook before cutover. Public Live prediction can use the published team's verified read-only playbook companions. A saved draft uses that caller's separate Try profile, including when its graph matches Live.

Run the check on the target worker image. It reads the exported assignments and probes local prerequisites for workspace files. Live credentials, host permissions, stored memory and destination-specific query stamps still need a rehearsal on the target installation.

The v1.7.15 Field Team sample has an interactive browser specialist and a Python specialist. The Upload sample grants both Python and shell execution. Preflight reports those grants even for a question that the chief could answer alone. Provision the native browser for interactive browsing. The 2.0.2 standard image includes general Python and shell execution; verify its sandbox on the target host. The on-demand policy below lets operators test eligible paths through an unchanged published team.

On demand, Field Team’s API specialist can run its saved GET card. The card keeps its public URL, tool name, description and output limit. Router mode exposes the saved tool name and its optional string query parameters. Agent mode exposes the same specialist bridge name and text input fields as v1.7.15. The unchanged Field Team sample uses `httpbin_json` in router mode and `mcp__api__requestsGet` in agent mode. Because the saved team also includes a file specialist, install the managed file worker before enabling it. Redirects must stay on the saved origin. This compatibility path supports the saved public GET contract. Adapt cards with custom headers, path templates or a custom query schema before moving the team.

## Enabling a canary

1. Use the same Cuttlely build on the API and every harness worker in the canary deployment. Start with a backup of the application database, managed files and installation key.
2. Submit known questions through the chat or API clients use. Check each answer, its expected sources, any generated downloads and the run trace. The trace includes `engine: native`. Rehearse both existing and new chats.
3. Repeat a named run and a published prediction after replacing a worker. Complete or cancel jobs from the previous image before cutover.

The `strict` policy checks every saved specialist before a model or tool runs. The runtime can return `native_unsupported` with the affected specialists and grants. The on-demand policy below keeps mixed teams available for supported paths. Review provider access and destination-specific query tests on the candidate installation.

### Running several published chats with one key

For a private, published team, a scoped access key can issue concurrent `POST /api/v1/prediction/:id` requests for different chats. Each specialist must be able to run without a private profile on disk. Model-only specialists, Calculator and Current Date Time qualify. A specialist can also read its saved Markdown playbooks directly and search a fixed Pinecone collection with saved OpenAI embeddings. The default Pinecone namespace qualifies. A published team can combine these configurations. Each request holds the team's existing lock for its own chat. Credentials, caller permissions and the saved publication are checked as usual. Changing the publication while a request is running can fail that request before its answer is delivered.

On two physical CPU cores, a cold wave of 32 distinct signed chats using one scoped key completed 32/32 on Kraken `5245ced7`. Tagged v1.7.15 (`bb119132`) completed 1/32 and returned HTTP 409 to the other 31. The real published prediction endpoint ran the Calculator canvas in agent mode with a 450 ms simulated model. The chief answered directly. The first wave after restart reached 32 simultaneous model calls on Kraken and one on the tag. Both used the default key rate limit; immediately repeated waves can also receive HTTP 429.

Start each new conversation without a previous session token. Keep the returned `chatId` and `sessionToken` together and send both when continuing that chat. Starting a second turn in the same chat while the first is active returns HTTP 409. Wait for the first turn before retrying. Another key presenting that token receives a separate conversation. An existing signed conversation can continue after API replacement with its original owner and history.

A playbook that needs a companion file, a session or skill-directory substitution, inline processing or a host file manifest keeps the exclusive profile for that canvas and caller. A retriever with chat uploads, metadata filters or a custom embedding endpoint also keeps that profile. The same rule covers preset roles, file access, MCP, pin-first, trusted interpretation or outputs, shell, browser, code execution and other canvas tools. The same applies to draft and authoring previews and anonymous predictions. Check the actual request route when planning capacity. A direct published canvas prediction runs in the API process even when named team runs use an external worker.

### Trying a mixed team on demand

The Cuttlely images, Render Blueprint and source environment template set `CUTTLELY_NATIVE_ROLE_POLICY=on-demand` for eligible published teams. For a source install using an existing configuration, set the same variable on the API and worker processes. To require whole-team checks, set it to `strict` in the deployment configuration and restart the affected processes. With the standard Compose file, set the override in `.env`. Queued native turns retain the policy recorded at admission.

The on-demand policy keeps every specialist on the saved roster. The chief may answer directly or select roles whose saved permissions and operator grants cover the request. A router plan or one agent delegation batch that selects a blocked role fails before it starts that batch. Earlier completed work keeps its receipts. Check the reported specialist and grant when a request returns `native_unsupported`.

A specialist assigned code execution without a shell or browser can use a limited, stateless `execute_code` tool. For example, `print(sum([125, 250, 476]))` returns `851` with a successful tool receipt. The single-line integer form is `print(operation([integer, ...]))` with `sum`, `len`, `min`, `max`, or `sorted`. For ranked values, `print(sorted([3, -5, 3], reverse=True)[:2])` returns `[3, 3]`. Ascending and descending order preserve duplicate values. A prefix limit from 0 through 128 selects that many entries. Each call accepts up to 128 signed decimal integers, 64 digits per integer, and 8,192 source characters. An empty `min` or `max` produces the corresponding tool error. The stateless tool counts captured stdout in UTF-8 bytes before stripping terminal control sequences and masking recognized credentials in the text sent to the model. Downloaded files retain their original contents. A specialist can also summarize a literal table in one call, as shown below.

```python
rows = [{"item": "A", "amount": 12}, {"item": "B", "amount": 8}]
amounts = []
for row in rows:
    amounts.append(row["amount"])
print(sum(amounts))
```

This returns `20`. To aggregate the current caller’s verified CSV upload, replace the literal table assignment with the following two lines. Use `int(row["amount"])` or `float(row["amount"])` when accumulating numeric CSV fields.

```python
import csv
rows = list(csv.DictReader(open("uploads/sales.csv")))
```

For JSON text in a cell, declare `import json` and use `json.loads(text)` or `json.dumps(value)`. JSON output supports literal `sort_keys` and `ensure_ascii` flags, indentation of zero through four spaces, and standard comma and colon separators. Each string is limited to 1,024 UTF-8 bytes. A data cell can declare both JSON and CSV.

A specialist with **Code Execution** and **File Access** can turn the caller’s verified CSV upload into one downloadable CSV per cell. Start with the CSV input declaration above. Write a new filename under `output/` with `csv.writer` or `csv.DictWriter`. The writer supports `writerow`, `writerows` and dictionary headers. Output uses UTF-8 and the standard CSV dialect, including quoting, embedded newlines and CRLF record endings. Each file can contain up to 8,192 bytes. Chat delivery skips zero-byte files. Write a header to return an empty table. For example, to preserve the two selected columns and their order:

```python
import csv
rows = list(csv.DictReader(open("uploads/orders.csv")))
with open("output/orders.csv", "w", newline="", encoding="utf-8") as result:
    writer = csv.DictWriter(result, fieldnames=["SKU", "Units"])
    writer.writeheader()
    writer.writerows([{"SKU": row["SKU"], "Units": row["Units"]} for row in rows])
```

The processor reads the bytes attached to this turn. It accepts UTF-8 CSV or TSV up to 64 KiB, 64 columns and 128 rows, subject to the cell’s working-data limit. Use `delimiter="\t"` for tab-separated data. A CSV with a UTF-8 byte order mark can use `encoding="utf-8-sig"` in the input declaration. The row processor accepts lists, tuples, dictionaries, field lookup, per-key totals, conditions, single-loop list comprehensions, bounded loops, `append`, `extend`, scalar conversions, and simple numeric arithmetic. Use bounded `range`, `zip`, `enumerate` or dictionary `items()` in a loop or materialize them with `list`. One cell permits 128 items per collection, 64 local names, 8,192 evaluation steps and 8,192 bytes of output. Each materialized value has a budget of 8,192 units. Each visited item and each UTF-8 byte of string data uses one unit. Each serving process runs up to four row processors and queues up to 64 waiting calls. Each chat has independent cell data. Cancelling a queued call frees that place immediately. The worker uses the host's standard `/usr/bin/python3`. A request outside the supported scope fails the turn. The bundled offline executor below runs stock Python for saved roles that need a broader standard library. Workflows that require ambient filesystem access or outbound calls continue to use their existing execution environment.

A saved data cell can normalize a date in an uploaded CSV with `datetime.strptime(value, "%m/%d/%Y").date()`. Import `datetime` with `from datetime import datetime` and use the returned date for comparisons, grouping, or `isoformat()`. Use `%Y-%m-%d`, `%d-%m-%Y`, `%m-%d-%Y`, or the corresponding slash-delimited format. Invalid dates fail the parse.

A mixed team can calculate a total from integers supplied in the current message. For example, ask `Sum units and count the rows in this inline table: [{"units":9},{"units":-4},{"units":9}]`. For an on-demand agent, a single completed code delegation must sum those exact integers and count the matching rows. The resulting answer is `14 units from 3 rows.` A request to compare the supplied rows with a database still goes through the team’s protected analyst.

Authorization, canvas ownership, file bindings, MCP grants and credential checks still apply. Only a saved team or its verified published canvas qualifies. Unpublished Try runs retain strict admission. If a published team changes after an on-demand job enters the queue, submit a new authorized turn against the updated version. The export preflight always reports the full saved grants, including general code, shell and browser.

For a canary, exercise a chief-only request, a request invoking a known supported tool, and one selecting each blocked specialist. Check the real tool receipt for the supported request, the error and failed run status for the blocked requests, and the result of the same calls through any saved calling chatflow. Repeat after replacing a worker. Resolve deferred capabilities required by the team before moving production traffic.

## Create downloadable documents and images

An authorized specialist with **Code Execution** and **File Access** can create a requested PDF, PowerPoint (`.pptx`), Word (`.docx`), Excel (`.xlsx`), CSV or PNG using the bundled renderers. For example, ask “Create a one-page PDF briefing about namespaces. Give me the PDF download.” The specialist can use retrieved content and current-turn source references to author headings, paragraphs, bullets and tables. Explicit file requests qualify under strict policy when the team's only unavailable grant is ordinary code execution on these file-enabled roles. Shell, browser and other unsupported grants retain their checks. The on-demand policy keeps its existing behavior.

The model supplies bounded text and cells to `render_pdf` or `render_file`. PowerPoint slides and Word tables remain editable. Excel supports named worksheets, numeric and boolean cells, literal strings, frozen headers and filters. CSV retains the rectangular table and escapes spreadsheet commands while preserving plain signed numbers. PNG produces a readable text-and-table image. Source dates come from the supplied evidence; rendering does not replace them with today's date. File creation must succeed before the turn can offer the download. Named background runs retain the bytes and expose the caller-scoped artifact download URL.

Use the offered `render_pdf` or `render_file` operation for bounded text and tables. Blocks are JSON arrays such as `["p", "Verified text"]` or `["table", [["Item", "Amount"], [["Example", 10.5]]]]`; PDF table cells use strings. Renderer names are bare filenames, without an `output/` prefix. Omit PDF references to include the actual current-turn source URLs automatically. When the role also has an admitted `execute_code` tool, its existing Python file workflows can use the bundled libraries below and write to `output/`. Runtime guidance preserves that choice instead of forcing a renderer after the role requests Python. Both paths require actual generated files before delivery; Python output keeps its separate worker limits. Invalid renderer arguments receive at most two correction turns before dispatch; the rejected batch executes no tools and earlier completed work is retained. Permission changes, tool limits and errors after dispatch still fail closed.

Once a request only for files has complete, validated attachments, an empty final model message can use an acknowledgment built from their actual names. A requested number, program result, JSON response or supporting explanation still needs its own valid answer. Files left by a failed Python cell require a successful write before delivery; reading the old bytes or running a no-op does not register them.

PNG table blocks keep wrapped text inside distinct cells with visible row and column boundaries. The bounded PDF component initializes its built-in Symbol font fallback at build time so supported arrows and mathematical symbols remain intact. Both paths retain their existing size and layout limits.

The official Docker image contains the pinned libraries, fonts and isolation components. The npm launcher uses that same versioned image, GitHub publishes it, and Render pulls the same published image. Upgrade the API and serving workers together; no per-team worker enrollment is needed for this path. Source deployments must install the native file, report and analysis assets using the repository installers and provide the supported Linux sandbox prerequisites. General model-authored Python and shell use the bundled offline executor below.

The bounded authoring path accepts up to 128 text/table blocks, ten table columns, 128 rows per table, 768 total cells and 32 KiB of input per operation. PDFs enforce the caller's page ceiling, up to 20 pages and 256 KiB. Presentations allow up to 20 slides; split long content across headings rather than clipping it. Request at most four document or CSV downloads in one turn; a PNG can accompany them. Other files retain the normal attachment limits. Ask for large or custom layouts through a provisioned general Python role. Existing protected SQL exports, uploaded-data reports, ordinary text editing and caller-defined JSON keep their existing execution and validation paths.

## Run saved shell and Python workloads offline

Starting with 2.0.2, the standard application and queue-worker images include a deployment-owned offline executor. The npm launcher runs the same Docker image, GitHub releases publish it, and Render pulls the same published image. Upgrade the API and workers together. General Python source, Bash scripts and pipelines no longer require a separate Docker daemon, a worker-image setting or enrollment for each saved role on these deployments.

Use **Code Execution** for `execute_code`, **Shell** for `terminal`, and **File Access** for Python downloads. A direct signed prediction or named run must already be authorized for the saved team. Caller identity, workspace, publication and current role permissions are checked before dispatch and again before delivery. Current verified uploads are copied into the job. Host configuration cannot be supplied through tool arguments or a saved canvas.

The image provides fixed, validated null and entropy device entries through its image layers; its build commands do not create devices. The image entrypoint starts a root-owned broker, which links those entries into private job roots and physically checks isolation and process retirement before dropping the application to the serving user. The broker accepts only local Unix-socket requests from that user. Each job runs as a distinct unprivileged user in a private filesystem containing public Python libraries and shell utilities. Application files, configuration, credentials and procfs are absent. Landlock, seccomp and dropped privileges block outbound sockets, namespace creation and starting executable files from writable directories. The broker reaps detached descendants and removes private files before retiring a job. Startup fails if the standard sandbox cannot be enforced; it never executes model code as the application user.

A requested file is checked before the specialist finishes. If the model stops after a skill listing or a description, the runtime offers up to two correction turns to create the missing download. Actual successful output from an existing writer also satisfies this check. A missing file still fails without publishing a download.

The default environment includes CPython's standard library, ReportLab, pypdf, python-docx, openpyxl, XlsxWriter, python-pptx, Pillow and their pinned dependencies. Bash supports ordinary pipelines, redirects and the bundled text/file utilities. It cannot install packages from the network. For libraries or programs outside that environment, build a custom execution image using the optional worker path below.

A Python interpreter retains variables, functions and files for its signed caller, chat, publication and saved role. Reset replaces it and restores the original verified inputs. A role with both Python and Shell shares `uploads/` and `output/` between its Python cells and foreground Bash commands. Each Bash command starts a fresh shell; shell variables do not continue. Mixed roles use one foreground interpreter and do not offer background shell jobs. Use Python to inspect files created in its execution workspace; the managed `read_file` tool has its own workspace.

Python with File Access can attach successful files written directly under `output/`. PNG and JPEG display inline. PDF, DOCX, XLSX, PPTX and CSV retain their verified types. Other supported bytes keep their filename as downloads. Failed cells do not publish new files, and later successful no-ops, reads or metadata changes do not publish files left by a failed cell. A successful in-place rewrite can recover the same bytes; replacing a file with an identical new inode does not qualify for this recovery. For a requested download, mixed Python/Bash roles must register the actual file before finishing. They can complete a missing output step without replaying successful cells; a filename alone does not produce a download. Routine PDF, Office and image requests can still use the bounded `render_pdf` and `render_file` tools.

Inputs and retained outputs are limited to 16 flat paths of at most 256 KiB each. There are four physical jobs per deployment broker. Each job has at most 16 processes, a 256 MiB address-space limit and 20 CPU seconds per process, and a 256 KiB file-size limit. The broker also monitors aggregate resident memory at 384 MiB and mutable storage at 16 MiB/2,048 entries. Shell calls run for at most 30 seconds. Python cells have a 20-second wall-time limit; a kernel has at most 32 cells and a 180-second lifetime. A serving process retains at most two idle kernels, each for 30 seconds. Busy capacity is reported for retry. Cancellation, timeout and uncertain execution are never silently replayed.

A shell-only role on a signed published chat can set `background: true` on `terminal` and receive a process ID. Use `process_manage` to list, poll, wait, read the final log or cancel. Up to two active jobs for the same caller, chat and role run for at most 30 seconds. Finished logs expire after two minutes. Foreground commands publish supported files; background commands return text logs.

The standard executor requires Linux Landlock ABI 3, libseccomp, pidfds and startup capabilities for chroot and the privilege drop, including four mapped unprivileged user/group IDs. Standard image assets avoid a runtime device-creation capability. Trusted controllers use verified process handles and a temporary effective identity to retire their reserved guests; model code keeps only its fully unprivileged identities. Startup verifies actual isolated execution and child retirement before advertising readiness. A host or builder that cannot retain the image's character-device entries fails validation. Render’s standard Blueprint pulls a published prebuilt image. If a source builder refuses device extraction, deploy a qualified prebuilt image and verify actual startup and execution on the target host. [Render image setup and upgrades](../how-to/render.md#upgrade-the-image). A restricted deployment that starts directly under an arbitrary UID or drops the startup capabilities keeps the existing file tools but needs the optional isolated worker for general code. `CUTTLELY_NATIVE_EXECUTOR=off` explicitly disables the bundled executor. `CUTTLELY_NATIVE_EXECUTOR_SOCKET` is an internal host-only transport set by the entrypoint. Source installations must prepare immutable, root-owned executor assets with `scripts/install-native-executor.py` and use the supervised entrypoint. The installer leaves the device directory empty, so this compatibility path requires the host to permit creation of the two private character-device entries at runtime. Standard images already contain the validated entries and do not need that permission. If the source host cannot meet these prerequisites, use the standard image or an optional isolated worker.

The root-only startup probe gives full asset preparation a fixed 30-second limit and waits at most 35 seconds for its acknowledgment. The following execution check keeps its two-second guest limit and ten-second response window. An asset acknowledgment alone does not establish readiness: actual isolated execution and confirmed retirement must still pass. Setup logs report fixed phases, numeric errors and elapsed time; these engineering bounds do not replace qualification on the actual host.

For a rehearsal, run a real Bash pipeline, create and download each required file type, continue a Python calculation on another turn, cancel a job and repeat under another caller with a different upload. Confirm actual execution receipts and role revocation as well as answer text. Browser roles retain their separate configuration below.

### Optional custom Docker execution worker

Use this path for custom libraries, restricted source deployments or an execution host managed separately from the serving image. Set `CUTTLELY_NATIVE_WORKER_IMAGE` on the API and workers to a locally installed, digest-pinned Linux image with CPython at `/usr/local/bin/python3`, Bash at `/bin/bash` and the programs required by the saved workflow. Match the architecture to the host. Cuttlely invokes the local Docker client; `CUTTLELY_NATIVE_WORKER_DOCKER` selects an operator-provided client. The explicit image setting takes precedence over the bundled executor.

Enroll Code Execution roles with `CUTTLELY_NATIVE_OFFLINE_PYTHON` and shell-only roles with `CUTTLELY_NATIVE_OFFLINE_TERMINALS`. Each host-only setting accepts this exact array shape:

```json
[
    {
        "workspaceId": "<workspace ID>",
        "flowId": "<published canvas ID>",
        "generation": "<saved team createdAt>",
        "role": "<saved specialist name>"
    }
]
```

The custom Docker worker keeps its read-only, network-free container boundary and existing role/session limits. Install required packages while building the image. Explicit enrollment lists also restrict bundled execution when present; an empty list denies all roles for that setting. Protected SQL outputs and browser roles do not gain general execution from this configuration.

### Keep signed offline turns on one execution owner

Keep a continuation on the same Cuttlely serving process. When named runs use an external worker and published predictions run on the API process, each route owns a different Python interpreter and background-job registry. For a dedicated execution owner, route both APIs to one upstream and use `CUTTLELY_HARNESS_QUEUE=off` there.

Published prediction clients continue with the returned `chatId` and `sessionToken`. Named runs can continue the same signed caller's `chatId`. Changed uploads, a new publication or a process replacement start a new kernel. For state that must cross workers or restarts, save an output and supply it later as a verified input. Drain active sessions before replacing the execution owner.

### Open an interactive offline browser session

An operator can enroll a published Browser role for a specific authorized caller. Set `CUTTLELY_NATIVE_BROWSER_SESSIONS` on the API and workers. Each entry contains the workspace, published canvas, generation, role, exact actor, entry URL, and approved HTML pages. Page URLs use one HTTPS origin whose hostname ends in `.invalid`. Set `query` on a destination page to list the field names it accepts from a form. Use an actor such as `api:<key ID>` or `user:<user ID>`. A caller starts the turn with `/browser_session https://fixture.example.invalid/index`.

The browser can run page JavaScript, type into fields, click controls, submit to approved fixture pages, scroll and go back. It opens Chromium in a new Linux network namespace and keeps Chromium's sandbox enabled. Each page must be supplied by the operator. Browser state lasts for that delegation. A serving process must be able to start both sandboxes. For Docker Compose on a Linux container host, enable the browser security profile from the checkout that matches your image:

```sh
docker compose -f docker-compose.yml -f docker-compose.browser.yml up -d
```

This runs Cuttlely as UID and GID 1000, drops container capabilities, and allows only the additional sandbox syscalls Chromium needs. Use a named volume writable by UID 1000. Before enabling the overlay on an existing install that uses a bind mount or a custom application UID, confirm that UID 1000 can write the app data directory and any mounted configuration it needs to update. Apply the same security settings to services that execute browser turns when you use external workers. The browser host must support unprivileged Linux user namespaces.

### Read live pages in an interactive session

Set `mode` to `live` on a `CUTTLELY_NATIVE_BROWSER_SESSIONS` entry and list each reviewed page as an object containing only `url`. Use exact HTTPS URLs from one public host. The signed caller starts the session with `/browser_session` and the exact entry URL. The serving process fetches each approved main-page navigation. Chromium runs the returned page inside the same browser sandbox and independent network namespace as offline sessions.

The live session supports reading, clicking approved links, using local page controls, scrolling, and going back. It fetches HTML with read-only GET and blocks redirects, query strings, credential forwarding, frames, subresources, and form submissions to the public site. Use an offline fixture for form previews and synthetic values.

## Supported configurations

| Saved configuration                         | Behavior to check                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Prime, model-only specialist and Calculator | Prime delegates to the assigned roster. Primary and fallback models use their saved credential bindings. The trace records the model that answered.                                                                                                                                                                                        |
| Saved Markdown playbooks                    | The specialist can list its assigned playbooks, read them in pages, resolve the session and skill directory templates, and open verified read-only companion files.                                                                                                                                                                        |
| Current Date Time                           | The saved timezone and the tool call’s timezone use the existing node implementation.                                                                                                                                                                                                                                                      |
| Retriever Tool                              | Supported saved Pinecone retrievers use the assigned OpenAI embeddings node, stored credentials and the admitted chat’s upload scope. Source documents returned by the card accompany the API result.                                                                                                                                      |
| SerpAPI                                     | A bound card searches using its saved credential. A missing credential appears in the cutover report. With no host search key, agent mode can use another tool and the inline router reports a specialist failure when preparing the missing tool. For a published, unbound card, use a saved workspace credential as described below.     |
| Packaged Ops MCP example                    | The specialist can discover and call the saved read-only action. The host’s stdio policy and command/script grants still apply. Cancellation closes the tool process.                                                                                                                                                                      |
| PostgreSQL Analyst                          | Eligible URL-backed cards expose their configured guarded actions and verified saved queries. Destination-specific stamps, selected relations, secure parameters, query budgets and chat-scoped paging remain in force. A trusted report requires evidence from the actual query. Check the content and owner of each returned attachment. |

The Web Browser card’s **Return source text** mode reads a public HTTP(S) page whose URL the caller includes in the current message. The reader follows same-site redirects, checks every network destination and returns bounded text and source metadata. The link must be present in the original message even when Prime rewrites the specialist’s task. Use an [enrolled browser role](#open-an-interactive-offline-browser-session) for interactive controls and approved navigation.

### Bind an existing SerpAPI credential to a published card

For a legacy unbound SerpAPI card, the operator can configure a credential while preserving the published canvas. First create or choose a **Serp Api** credential owned by the canvas workspace. Read the published team with an authorized `GET /api/v1/harnesses/:name`. Copy its `workspaceId`, `chatflowId`, `createdAt` and `updatedAt`, then find the specialist name and the SerpAPI module’s `nodeId`.

Set `CUTTLELY_NATIVE_SEARCH_CREDENTIALS` to a JSON array on the API and each serving worker. Each entry holds identifiers only. Keep the actual provider key in the saved credential.

```json
[
    {
        "workspaceId": "<workspaceId>",
        "flowId": "<chatflowId>",
        "generation": "<createdAt>",
        "revision": "<updatedAt>",
        "role": "<specialist name>",
        "nodeId": "<SerpAPI module nodeId>",
        "credentialId": "<workspace-owned Serp Api credential UUID>"
    }
]
```

Restart those processes and rehearse a search through the published team with a scoped access key or signed-in session. The setting applies to direct named runs and published predictions in both routing modes. Editing the saved credential rotates its key. Removing that credential disables the binding. After republishing or replacing the team, review the card and update the entry before using search again. Under native on-demand selection, a browser specialist with this search card and an optional saved clock can answer using an actual search result. The tool list for this task contains only the saved search and clock. Interactive browsing uses the separate browser enrollment below. Each card needs exactly one matching entry. The graph-only cutover report continues to identify the unbound card so the operator can verify setup on the target installation.

### Render a reviewed static page with a saved browser specialist

An operator can enable a limited page read for an existing specialist whose only work capability is Browser. The published team must use native **on-demand** role selection. On a stripped host, this route stays unavailable until the matching Playwright Chromium build and its system libraries are installed. The browser must be able to start with its sandbox enabled. Set `PLAYWRIGHT_BROWSERS_PATH` before starting each serving process if the browser installation uses a shared location. Strict compatibility inventory continues to list the complete Browser capability as unsupported.

Create an explicit grant in `CUTTLELY_NATIVE_STATIC_PAGES` on the API and each worker that will serve the team. Obtain the workspace ID, canvas ID and server-issued generation from the saved team record. The generation is its `createdAt` value. A replacement team needs a new grant. For example:

A published browser specialist with saved read-only clock, retrieval, search or web page cards can follow one explicitly requested link between two reviewed pages. For example, ask `Follow the link from SOURCE to DESTINATION and report its text.` Only the static browser tools are offered for that task. A separate search request continues to use its saved search grant. A request mixing a link visit with another service needs separate turns.

```json
[
    {
        "workspaceId": "<workspace ID>",
        "flowId": "<published canvas ID>",
        "generation": "<saved team createdAt>",
        "role": "<saved specialist name>",
        "url": "https://catalog.example.org/shipping",
        "redirects": ["https://catalog.example.org/shipping-hours"]
    }
]
```

For a single-page read, the caller names one reviewed public HTTP(S) URL in the original message. A repeated copy of the same URL is allowed. The endpoint uses a standard port and a URL without credentials, query parameters or a fragment. The reader pins a public address for each request and follows up to three explicitly listed same-origin redirects per page. Direct authenticated published predictions and named runs use the saved generation and current caller. Model-generated nested-flow arguments cannot authorize a page. `browser_navigate` returns the title. `browser_snapshot(full=true)` returns the page text and accessible structure.

To read one linked destination, add a second entry for its exact URL with the same workspace, canvas, generation and role. The source and destination need separate redirect lists with no shared URL. The caller can ask `Follow the link from https://catalog.example.org/shipping to https://catalog.example.org/hours and report the hours.` An explicit source and destination must appear together in the current message. The source HTML must contain a named ordinary anchor whose resolved URL matches the destination. Navigation returns link references. `browser_click` accepts the matching reference, such as `@e2`, and confirms the selected link. A subsequent `browser_snapshot(full=true)` returns the destination text. The compact snapshot shows referenced elements and their hierarchy. After reading the destination, `browser_back` restores the source page for another snapshot. It uses the page already read by this delegation and makes no additional network request. References belong to the current delegation. Other links on the page have no navigation grant.

On a reviewed FAQ page, ask `Open https://catalog.example.org/shipping and expand "Delivery hours" and "Holiday hours" and report their text.` Use the same page grant and name up to four distinct disclosure labels in quotes. The page must define ordinary HTML `<details>` and `<summary>` elements for those labels. The browser expands the requested sections through the current snapshot references and reads their text after all requested sections are open. The approved page is fetched once, and Chromium renders the disclosure changes offline.

Each page may contain up to 64 KiB of simple static HTML, 1,500 elements and 32 levels of nesting. The reader renders headings, paragraphs, lists, tables and plain text. Link-following accepts anchors with only an `href` attribute. JavaScript, forms, CSS, images and frames are unsupported. Chromium processes a sanitized document offline with its sandbox enabled. Cuttlely retrieves the approved pages without cookies or provider credentials. A snapshot can contain up to 20,000 characters. For plain source text and citations, the Web Browser card’s **Return source text** setting uses the HTTP reader and requires no Chromium installation.

Budget for the renderer independently of model and database memory. Each serving process can launch two concurrent Chromium instances. A third simultaneous render receives HTTP 409. In a local two-chat rehearsal, two browsers with 20 operating-system processes together showed about 1.7 GiB of summed RSS. This figure counts shared pages once per process and excludes the application and database. Measure the memory limit on the intended host with representative documents; a 512 MiB service has no qualification from this rehearsal. Each read has a 10-second deadline. Streaming disconnect cancels the read and closes its browser. An accepted non-streaming prediction can finish after the client disconnects. Editing the published role during a read prevents further approved fetches and answer delivery. Operators can run `bash scripts/kraken-static-page-check.sh` on a disposable Linux test host with the browser, the Field Team file dependencies, iproute2 and util-linux installed. The fixture binds its synthetic catalog in a new network namespace and checks the signed named, agent and router entry points.

A saved **Retriever Tool** named `catalog` on a specialist named `research` is offered as `mcp__research__catalog` in agent mode. Router mode uses the same qualified name when the specialist runs through the agent bridge. The inline router offers `catalog` with the card’s own input schema. A bridge call accepts a lookup string in `input` or `query`. An existing native instruction can still call the short name when it identifies one assigned retriever unambiguously.

On a bridge-backed role, use the distinct names in the model’s tool list when two cards share a name. Each resolves to its own card, saved credential, namespace and result limit. A foreign role’s name or an ambiguous short name fails before retrieval. If two names normalize to the same qualified identifier, give the cards distinct names before cutover.

### Testing a team that searches local documents

The Chief of Staff example builds an in-memory index from its saved Plain Text note using Local Hash Embeddings. On a replacement worker the saved canvas supplies the note, source metadata and embedding settings. Ask which embeddings built the vectors. Router mode returns the retrieved document in `sources`. Agent mode passes the note to the researcher as a tool result and returns the answer with an empty outer `sources` list, matching the released team.

The Research example uses a Custom Retriever with text output. Ask when the example archive opens and check for **09:00 UTC** and **Research Handbook** in the answer. The saved format places the citation in the text. An older Research canvas can have an empty **Vector Store** input. Connect the operator's intended store on that canvas before cutover. The updated first-party example contains its own note.

AI Builder also includes the Research example. Its plan preserves the selected output and document metadata when it rebuilds the canvas. After saving a generated team, run the sample question through its prediction endpoint to check the answer and citation.

Other local Custom Retriever cards can select **Document** or **Retriever** output. With Document selected, the researcher gets the formatted note. With Retriever selected, it gets the raw matching note. Router mode includes structured sources for both selections. Agent mode returns the answer without an outer source list. The prediction fixture exercises both selections after a PostgreSQL host loses its application disk. [Public prediction fixture](../../scripts/kraken-local-research-prediction.test.mjs)

For a new template imported through the API, supply a valid harness name and select a saved credential on its chat model. For a published team, exercise its existing binding. A PostgreSQL Analyst card with no selected actions or saved pins grants no queries. With the isolated Analyst disabled and no supplied destination, a direct attempt to invoke that card reports its missing configuration. A team that needs SQL must have an eligible configured Analyst action.

### Playbook references on replacement workers

The normal `skill_view` call expands `${HERMES_SESSION_ID}` for the current specialist turn and `${HERMES_SKILL_DIR}` to `/skills/harness-playbooks/<book>`. Reading `SKILL.md` by its explicit file path returns the original Markdown. A saved canvas carries the playbook body. For an operator-provided companion, put the same immutable file on each worker and include its digest and assignment in the host manifest selected by `CUTTLELY_HOST_FILE_MANIFEST`.

```json
[
    {
        "path": "runtime/profiles/demo--reader/skills/harness-playbooks/handbook/references/guide.md",
        "sha256": "<64 lowercase hexadecimal digits>",
        "playbook": {
            "workspaceId": "<saved workspace id>",
            "chatflowId": "<saved harness canvas id>",
            "generation": "<createdAt from the saved harness record>"
        }
    }
]
```

The example assigns `references/guide.md` to the `handbook` playbook of specialist `reader` on team `demo`. An owned draft also needs its exact `tryId` and draft profile path. Older manifest rows containing only a path and digest need a separate matching digest for the compiled parent harness-roster.json, with the same canvas generation and saved assignment. Rehearse on a replacement worker with the same manifest and files. Preflight reports unresolved dependencies. Run general shell commands only through an authorized [offline shell role](#run-saved-shell-and-python-workloads-offline). If the saved team changes during a run that uses a playbook, the worker checks the revision again before sending more answer text or attachments. A client can retry on the new revision.

### Workspace MCP status endpoint

A saved Custom MCP Server Tool can use Streamable HTTP or SSE for the read-only `ops_status` action. Register its exact workspace, saved server ID, URL and action on the API and the workers using `CUTTLELY_NATIVE_MCP_ENDPOINTS`. An example configuration follows.

```json
[{ "workspaceId": "<workspace>", "serverId": "<saved-server-uuid>", "url": "https://ops.example.org/mcp", "actions": ["ops_status"] }]
```

For SSE, add `ssePostUrl` with the exact same-origin message endpoint. Keep the Authorization or X-API-Key header in the existing encrypted server credential. The runtime checks the server record, grant and tool schema before dispatch. A missing grant, revoked credential or changed schema stops the action. An offline export needs its saved workspace ID to match this grant during preflight.

### Specialist workspace files

On a supported Linux host, a file-enabled specialist can read, write, search and patch its own workspace and return files saved under `output/` to the chat. Use a signed-in account or an identified API key. Upload a representative file through the chat, ask the specialist to transform it, download the result and check the bytes. Repeat under the original identity after replacing a worker. Other users and keys may choose the same chat ID and retain separate workspaces.

Each workspace is limited to 256 files and 64 MiB of decoded content. It uses the selected harness session store. PostgreSQL preserves these workspaces across empty-disk replacements. SQLite requires a retained data volume. The image ships a fixed document decoder and search binary. The worker requires Linux Landlock ABI 3 or later and libseccomp. If the host cannot enforce the file boundary, preflight reports a required dependency. Move the team to a supported host or adapt the assignment. A configured hosted OCR service or language server is a separate dependency. Rehearse with the documents the team processes, including scanned PDFs.

When a published file-enabled team runs, native admission checks the specialist’s shared legacy workspace and the Try workspace for the signed-in user or API key making the request. Files in the shared workspace block native use of that specialist’s team for every caller. Files in a caller’s Try workspace block that caller. Other callers can continue when their own checks pass. Cuttlely leaves the original files in place.

When such files need an owner-scoped upload, the native availability check can return HTTP 503 (`RUNTIME_UNAVAILABLE`) before the team runs. It keeps filenames, file contents and host paths private. If a caller reports a 503, the operator should check runtime readiness first. If the deployment is healthy, check the team’s shared workspace and that caller’s Try workspace with the owner before retrying. The export preflight can identify a matching shared workspace. To locate a caller’s private workspace in a backup, match the saved flow and caller IDs to the `harness-try-flow` and `harness-try-owner` markers. If the backup is incomplete, confirm ownership before assigning files to a chat.

Before switching engines, back up the affected workspace and verify that the backup opens. Have each owner identify which files belong in each chat. Archive the original files outside the live legacy workspace, then retry native prediction and re-upload only the needed copies through the intended chat using that owner’s account or scoped key. Keep the backup until each owner has opened the uploaded files and checked the required outputs.

### Sampling a CSV or TSV upload

The native distribution can run a saved Tool Agent whose tool inputs are connected directly to named Harness cards, with an installed chat model and Buffer Memory or Buffer Window Memory. The original Upload chatflow uses this arrangement. Each named team must be available in the workspace and authorized for the caller. If the saved flow has API overrides disabled, a request containing only a literal `harnessName` override still runs the team selected on the card. When node overrides are enabled or their saved settings cannot be verified, the native availability check refuses that request before dispatch. Dynamic tool or team selection requires a separate compatibility check.

The saved Upload team’s Python specialist can sample a verified CSV or TSV up to 4 MiB in on-demand mode. Attach the file to the current prediction and ask for a sample. The specialist uses the packaged sampler to return the row count, headers, first and last five rows and, when the columns are present, amount totals and means for the five leading regions. Output is capped at 4,000 characters. Each caller sees only the upload admitted for that chat. Resend the attachment if its stored bytes change before the worker reads it.

### Sampling an Excel workbook

For a saved role with file access, code, shell and browser grants together, on-demand mode can run one CSV report from a fresh, authenticated upload. Use an upload-enabled calling chatflow and attach one CSV of up to 4 MiB. For example, ask `Create a report from the attached CSV, summing "Net" by "Region" with a bar chart.` The same form supports counting rows, averaging, minimizing and maximizing. For the complete tool options, send `/analyze_csv_report {"source":"uploads/sales.csv","operation":"sum","valueColumn":"Net","groupBy":"Region","format":"table","documentFormats":["xlsx"]}` with the file. The fixed document renderer must be installed for PDF, DOCX or XLSX. The role can read its assigned playbooks and return the verified aggregate and downloads. A later turn needs a fresh upload. Strict preflight continues to list the general code, shell and browser grants. Other selected requests keep the unsupported-role response.

Attach an XLSX workbook of up to 4 MiB and ask the Upload specialist to sample a named sheet or the first visible sheet. It returns visible sheet names, headers, the row count and previews of the first and last five data rows. A numeric `amount` column produces a sum. The preview shortens wide or long values to keep the report within 4,000 characters. The selected worksheet can have up to 5,000 rows and 64 columns. The reader refuses external relationships, macros and formula cells on the selected sheet. Export a values-only copy if the workbook relies on those features. Workers need the native report assets for the XLSX reader. [Native report setup](#reporting-on-an-uploaded-csv)

### Plot individual rows from an uploaded CSV

In on-demand mode, attach one CSV to the published prediction chatflow and ask `Create a line chart of "Net" by "Region" from the attached CSV.` Use `bar` for vertical bars. An API client may send `/plot_csv {"kind":"line","x":"Region","y":"Net"}` as the original question with the upload. The download is a single `chart.png`. Categories follow the input row order, including when the labels look like dates or numbers.

Select a specialist with saved File Access and Code Execution. It may have playbooks or the combined shell and browser grants supported for explicit upload reports. A pinned source, trusted-output contract, or assigned external service needs its own execution path. Supply two distinct CSV columns and 1–32 unique, nonempty category labels up to 80 characters each. Line charts need at least two rows. Numeric values accept signed decimals with up to 12 integer and 8 fractional digits. Missing values, repeated labels and malformed rows require a corrected upload. The upload limit is 4 MiB.

The specialist receives a fixed `execute_code` recipe for the approved chart. It uses `csv.DictReader`, `plt.subplots()`, `ax.bar` or `ax.plot`, axis labels and `fig.savefig("chart.png")`. The native renderer uses its own 1024 × 480 layout. Add `"title":"Weekly volume"` or `"layout":"tight"`, or use both fields, to the JSON command for a left-aligned bold title and margins fitted to the uploaded labels and axis values. Titles accept up to 80 printable characters. Layout uses the native renderer’s measured font widths within its fixed image size. For a horizontal grid at quarter intervals use `"grid":"y"`. Add `"legend":"upper left"` for a frameless key labeled with the selected numeric column. As in the saved automatic legend recipe, choose a legend column whose name begins with a character other than an underscore. For a line chart, `"marker":"o"` adds a circular marker at each uploaded value. These fields are optional and can be combined with title and layout. Custom styles, multiple series, horizontal bars, in-memory streams, persistent figure state and additional Python statements fall outside this operation. The signed-in owner downloads the PNG after the service verifies the saved team at delivery.

The published chatflow containing the Harness card served 32 simultaneous uploads in distinct chats under one scoped key in the PostgreSQL test. Each downloaded chart contained its caller’s expected data. Direct predictions on the harness canvas use the admission rules in [Running several published chats with one key](#running-several-published-chats-with-one-key).

For an API client using a scoped access key, the prediction and the file download each count toward the key’s requests-per-minute setting. The default is 60. If an attachment download returns HTTP 429, keep the returned file reference and chat token, wait the number of seconds in `Retry-After`, then repeat the download. The original answer and file are already saved. [Access keys](./access-keys.md)

### Reporting on an uploaded CSV

A direct request to repeat a short caller-supplied literal can complete without invoking an Analyst. A conditional answer, request for data, or request for a verified report still needs source evidence.

An authenticated chat or API client can attach a CSV and ask for a table or bar chart. Use a specialist with File Access and an eligible PostgreSQL Analyst query grant. An on-demand code specialist with File Access can also process the verified upload directly. The CSV operation uses the uploaded bytes and requires no database grant for that path. The report tool reads the verified original upload, including small CSVs that the chat displays inline. Each worker must be able to reopen the original stored bytes. PostgreSQL and hybrid installations use their configured file store. A changed file fails verification and the caller can send it again.

For example, ask “From the attached CSV, group by Region, sum Net, and return the table and a bar chart.” The response identifies the source, counted rows and groups, and includes a downloadable CSV and optional PNG. Supported operations are count, sum, mean, minimum and maximum. Means round to eight decimal places. The calculation supports 4 MiB, 50,000 rows and 250 groups, with up to 40 groups in a chart. A database request still needs its own database result. Protected saved-query outputs keep their existing verification rules.

For a PDF, Word document, Excel workbook or PowerPoint presentation, ask for the format by name. For example, ask “Create a PowerPoint report from the attached CSV, summing "Net" by "Region".” This request downloads the presentation. To receive the CSV alongside documents, use the structured report command. The report tool accepts up to three distinct formats in `documentFormats`, chosen from `pdf`, `docx`, `xlsx` and `pptx`. A PowerPoint download contains editable tables, repeats the column headings on each slide and preserves exact values. If a label exceeds the available slide space, request a workbook or Word document. Each document uses the same verified rows and totals as the CSV. Excel freezes the header row and enables filters across the complete result table. It preserves high-precision decimal values as text. Each specialist can return up to four report files per turn plus its chart. If the fixed PDF font cannot display a label, request the Word or Excel version.

The Docker image includes the Linux document renderer. Cuttlely pins its native document and workbook libraries in `scripts/native-report-assets/requirements.txt`. Update this lock with the native report-renderer tests and release it with the image. For a source installation, install its pinned dependencies with `/usr/bin/python3 scripts/install-native-report-assets.py /opt/cuttlely-report-assets` and provide the DejaVu Sans regular and bold fonts. If the operator selects another dependency directory, set `CUTTLELY_NATIVE_REPORT_ASSETS` to the same absolute path on each worker. Rehearse an actual download after replacement.

### Request a PowerPoint from a saved database report

A signed caller can ask a published team, “Run the saved inventory count. Create a PowerPoint with the original columns and counts.” Send the request directly to the named team or its published harness prediction endpoint. The specialist needs its saved Code Execution grant, a protected Analyst role with verified-query passthrough, and a current operator-tested PostgreSQL pin. Instructions inside an upload or a delegated task cannot authorize this attachment.

The native runtime builds an editable table from the completed query in the current turn. It supports up to 100 rows with a text label and a nonnegative integer count. The answer must disclose each label and count. The deck preserves the column names, row order and integer values, including large PostgreSQL counts. The team returns its usual sourced answer and a generated filename for the presentation. An ordinary request for the counts returns the sourced answer alone.

An in-place upgrade can reuse a valid pin approval on the same destination. If an operator changes the database destination, use the existing **Test** and **Save** procedure before running the report.

### Primary and fallback model responses

When a provider returns several tool calls in one reply, the runtime pairs each result with its original request and preserves their order. A reused or omitted pairing ID receives a stable replacement before dispatch. When a model uses the Responses API, Kraken also pairs tool calls across successive replies and shortens overlong IDs when sending the conversation history. An operator can switch a saved chat between Responses and Chat Completions without rewriting the stored messages.

Responses calls retain all required provider continuation groups in their original order, with streaming enabled or disabled. This state remains private to the model that produced it and counts toward the turn's context limit. Existing zero-data-retention settings remain in effect. A caller's valid JSON projection from a verified source query keeps its requested keys and value types after source validation; the source-row presenter does not replace it or append a report footer. Ordinary business reports retain their existing source and presentation checks.

A specialist with a single model streams text as it arrives. When a primary and fallback can compete, the native runtime waits for a winner before sending that specialist’s text. A slow primary or backup may already have generated a different draft. The client receives the selected answer once. Inspect the run trace to see which model answered and its token usage. If the provider omits usage, the count is unknown. A reported zero for cached prompt tokens is retained.

For custom streaming clients, `harness.final` contains the complete answer. Replace the displayed answer with that text and ignore any later answer deltas for the same turn. In agent mode, both v1.7.15 and Kraken can flush a buffered `harness.partial` after the final event. A one-word answer can arrive entirely in that last delta. Both engines send `harness.recorded` when conversation metadata is available.

On the streaming prediction endpoint, a native Analyst with verified output delivers its attachments before the protected answer. If the source check fails or the verified attachments cannot be delivered, the stream reports an error and withholds the protected answer. On `POST /api/v1/harnesses/:name/runs`, successful streaming clients receive the verified answer events followed by `artifacts`. The server checks that every required attachment is available before sending those events. A failed delivery returns a stream error or an HTTP error for JSON callers.

### Conversation search

Signed-in users and identified API keys can use `session_search` on a saved agent-mode team for user/assistant exchanges whose ownership the installation recorded. Test with an existing chat, switch engines, then ask for a specific earlier answer. Verify a second caller and a different chat cannot retrieve it. A successful v1.7.15 queued turn can establish ownership when its saved caller, workspace, canvas generation and chat agree. To find an earlier question followed by a long report, pass `role_filter: "user"` with the search query. Only messages in the requested roles count toward the per-message search limit. A matching turn can include a bounded preview of the report. The turn-count limit still applies. An old bundled transcript can also exist without that association. Keep the previous image and its backup for older transcripts or profile-wide memory awaiting operator review. The application’s stored chat messages, search index and legacy private transcripts have different recovery and access rules.

### If a worker stops during a tool call

Each external worker runs one queued job at a time by default. An operator can enable two concurrent retrieval turns for eligible teams as described below. With PostgreSQL side stores, budget one additional database connection per worker for `LISTEN`. A notification carries no payload and wakes an idle worker to check the queue. If the database or connection pooler does not support notifications, denies them, or drops the connection, the worker continues polling. The database claim still decides which worker can run a job. A second turn for the same session receives HTTP 409 while the first turn holds it.

Workers check the saved team again during a run so a change to its permissions takes effect. With the usual PostgreSQL table grants, concurrent readers share a lock on the saved-team table. A pending edit can briefly delay lookups for other teams. An execution role with column-level update permission can lock an individual row. A role with read-only access, or a row policy allowing the role to read a team it cannot lock, can load that team under its existing PostgreSQL permissions. All three paths wait for a publication or revocation made through Cuttlely. For direct SQL edits, a read-only role sees the last committed version until the edit commits. PostgreSQL continues to enforce its SELECT privileges and row policies at each lookup.

Queued native calls record their selection, dispatch and acknowledgement in the application queue. If a worker disappears before acknowledgement, the job reports an uncertain outcome and retains the call ID for investigation. Check the destination before retrying an external action. A call still queued has not reached its tool. A confirmed call has already returned to the worker. The public event stream keeps its existing event types. Call arguments and tool results are excluded from these receipts.

For an asynchronous submission, keep its run ID. After an API restart, poll `GET /api/v1/harnesses/:name/runs/:runId/result` with the original caller. A worker that retained its lease can finish and save the answer for the replacement API. If the worker died, polling after its lease expires reports `worker_lost` and identifies an unconfirmed action. An operator who stops jobs for a storage upgrade can also see an unconfirmed action on a cancelled run.

With PostgreSQL harness storage outside BullMQ queue mode, polling can also report `worker_lost` before expiry or with expiry disabled. At startup the web server or a harness worker checks the advisory lease on the claiming process’s reserved coordinator session. If PostgreSQL confirms that lease is gone, startup fails the `running` job, records any unconfirmed tool actions and releases only that job’s turn. It never replays the failed job. Check the destination before retrying an unconfirmed action.

A synchronous inline request waits for a free slot in the web process that accepted it. The queue stores the job, but only that process has the waiting caller’s context. With PostgreSQL harness storage outside BullMQ queue mode, only that process can claim the request. If it stops before dispatch and PostgreSQL confirms the loss of its coordinator lease, the next web or harness worker startup marks the request `failed` with `worker_lost`. The failure appears in run history under the reserved run ID. No turn has started, so recovery releases no turn and never dispatches the request. A new request can use the chat again.

Queued external worker jobs and background runs with a previously issued run ID remain available for another worker. Recovery leaves live and unverifiable owners alone. SQLite (including local harness storage with a PostgreSQL application database), MySQL/MariaDB, BullMQ/queue mode, document loaders and ownerless rows remain open under [#907](https://github.com/cuttlely/cuttlely/issues/907).

For a PostgreSQL application database outside BullMQ queue mode, web startup checks the same lease for each recorded direct owner. If PostgreSQL confirms that the lease is gone, the server marks the owner’s `INPROGRESS` Agentflow executions as `TERMINATED` and its `RUNNING` schedule occurrences as `FAILED`. It leaves paused executions and rows without a verifiable owner alone. Recovery never replays a run or changes the schedule.

An admitted PostgreSQL background run records its answer and usage in the same transaction. If the worker returned an answer while a usage write was failing, the caller can receive HTTP 503 while polling. Restore the database write path and poll the same run ID. The API can then deliver the saved answer and credit its workspace once. Submitting the question again starts a new run.

The history keeps 100 settled runs per team. Active runs and accepted results awaiting accounting survive that limit. A healthy inline or external worker revisits pending PostgreSQL completions after the database recovers. It can publish the original result and record usage even if the caller has gone away.

When a caller waits for a queued PostgreSQL run, each poll reads its public events and job status together. If completion and the wait deadline coincide, the queue checks which operation committed first. A completed job returns its saved result and final events. An active job receives a cancellation request and the caller receives `worker_timeout`.

The PostgreSQL queue groups pending stream reads on a shared polling timer within each API process. Each waiting request reads from its own job and event cursor. Independent chats can acquire or release their turn leases concurrently. Admission and expired-lease recovery still serialize conflicting turns. Cancellation checks read committed state, and a tool call still requires its durable dispatch receipt. These changes require no new worker or database setting.

Workers check cancellation every 25 ms during an active turn. While waiting on a provider, each worker renews the job timestamp about twice a second. A disconnect is recorded on the job so another worker can stop it. If the database loses the acknowledgement, the waiter checks the saved flag before retrying.

To let one external worker overlap two independent retrieval chats, set `CUTTLELY_NATIVE_RETRIEVAL_SLOTS=2` on that worker host and restart the worker. The default is one. This option requires the PostgreSQL harness queue. The API’s inline concurrency and the number of worker processes have their own settings.

The second slot can take the oldest queued job when both turns are authenticated named-team API calls in native agent mode. Set `CUTTLELY_NATIVE_ROLE_POLICY=strict` on the API that admits these jobs so they can use the second slot. Each saved team must have one OpenAI chat model and one specialist using the fixed, read-only Pinecone Retriever Tool with OpenAI embeddings. Assigned literal playbooks are supported. Other grants, fallback models, uploads, nested runs, on-demand role pins and router jobs run alone in that worker. A job waiting at the front keeps its place. The same chat keeps its existing lease. A worker receiving SIGTERM finishes accepted turns before it exits. To return to one slot, remove the setting and restart the worker.

The native MCP cooldown applies to one conversation owner, team generation, specialist and tool server in the process serving the call. Three consecutive failures pause that scope for 60 seconds. Another owner can use the same chat ID and tool server independently. A turn without a verified conversation owner has its own cooldown scope.

If the PostgreSQL storage coordinator loses its connection, the affected process exits immediately. The Cuttlely launcher restarts it automatically. During a server restart, both health probes may fail to connect. Wait for `/api/v1/ping` to return HTTP 200 before routing traffic. A standalone harness worker exits with status 77 on coordinator loss. Configure its service supervisor to restart it on failure. A normal SIGTERM shutdown exits with status 0. See [coordinator connection health](../how-to/postgres-side-stores.md#coordinator-connection-health).

A successful preflight establishes that the runtime recognizes the saved configuration. Exercise the actual question and tools. A direct Prime answer alone does not test specialist execution.

### Inspecting a caller’s text upload

With on-demand admission, the Upload sample’s shell-only specialist can inspect a verified CSV, TSV or TXT file attached to the current authenticated prediction. The model receives the `terminal` tool and a logical name such as `uploads/sales.csv`. It can count bytes with `wc -c`, count LF newline characters with `wc -l`, or request both with `wc -lc`. Use `head -n 2 uploads/sales.csv` or `tail -n 2 uploads/sales.csv` for a short UTF-8 sample. Counts include the original line endings and any unterminated last line contributes bytes but no LF. One upload can be up to 4 MiB. Filenames use ASCII letters, numbers, spaces, periods, underscores and hyphens and begin with a letter or number. Quote a name containing spaces.

Use `sha256sum uploads/sales.csv` to verify an upload against a published checksum. The terminal returns the digest of the original bytes from the current signed upload receipt. Use `sha256sum -- "uploads/june report.pdf"` for a verified file with spaces in its name. The checksum also works for a verified binary upload accepted by the calling flow.

The inspector returns up to ten lines or 4 KiB per sample and always leaves a middle line unread. A small file can support counts even when the requested sample would reveal too much. Retry with a smaller line count. Each call selects one admitted file and can use the default workspace or `workdir: "."`. An unsupported operation fails explicitly. Switching conversations or callers requires attaching the file again. This option leaves the strict preflight finding for a full shell grant in place.

<a id="previewing-an-installation-without-the-bundled-runtime"></a>

## Native distribution and workers

Use the same current Cuttlely image, 2.0.0 or later, for the API and external workers. From a matching source checkout, build with:

```sh
docker build -t cuttlely-native .
```

The image includes the native runtime and pinned file, analysis and report helpers. Start the API with the normal image entrypoint. To run workers separately, use `node packages/harness/worker.mjs` and set `CUTTLELY_HARNESS_QUEUE=external` and `CUTTLELY_HARNESS_WORKERS=0` on the API. Supply the same database, installation key and managed file provider on every host. Verify strict readiness at `/api/v1/ping` and check the answer and tool trace from an actual signed run.

An empty replacement disk can serve after a verified PostgreSQL storage cutover when it receives the same installation key, database settings and managed file configuration. SQLite requires a retained volume. Keep any operator-provided dependencies available on replacement hosts.

The Cuttlely recovery helper reads encrypted runtime settings and SQLite session images previously stored in PostgreSQL. Recovery requires the original installation key. Run `bash scripts/check-kraken-package.sh` from a built checkout to verify a packaged install with disposable PostgreSQL. That gate needs the pinned Node and pnpm and a Python interpreter with SQLite serialization, pg8000 and cryptography. Set `CUTTLELY_RECOVERY_PYTHON` to the interpreter when it differs from `python3`.

## Rollback

Drain active 2.0 jobs. Redeploy the previous released image on the API and all workers using the verified database, managed file provider and installation key. If the previous version cannot safely open the current storage, restore the pre-upgrade backup with that image. Retain newer work separately before restoring the backup. A binary rollback and a storage rollback are separate operations.

Verify a caller’s existing chat, earlier attachments, and a specialist turn that actually invokes a tool. For a rollback to an earlier release on an empty disk, follow that release’s recovery steps. Keep the previous image and its storage available until this rehearsal succeeds.

## Verification

Run `pnpm harness:check` and `pnpm verify` on the Node version in `.nvmrc`. Configure the disposable PostgreSQL fixtures as described in the repository test setup. The Kraken suites exercise saved chatflow prediction, external workers, cancellation, PostgreSQL queries, trusted outputs, managed attachments, empty-disk replacement and rollback. Provider calls in these compatibility fixtures are simulated.

### Preserve the standalone gateway’s hosted rooms

Older gateways kept rooms in the runtime root `state.db`. The tagged gateway’s first read imports those rooms into `shared-state.db` and records a one-time marker. Subsequent changes and deletions live in the shared file. When only the old root database exists, the ordinary PostgreSQL session image preserves it. After an empty-disk restore, restarting the tagged gateway imports that history once.

If the shared file or its SQLite sidecars already exist, preflight lists them. If only sidecars remain, retain them and recover the complete SQLite store from a consistent backup first. Stop the bundled gateway and all Cuttlely API and worker instances before capture. With the intended PostgreSQL connection, installation key and `CUTTLELY_HERMES_HOME` (or `CUTTLELY_DATA_DIR`) configured, run the command from the installation using its recovery Python with `pg8000` and `cryptography` installed.

```sh
python3 -I packages/etl/runtime-recovery/room_archive.py capture
```

Record the resulting SHA-256. The command verifies the SQLite snapshot and the encrypted PostgreSQL copy. Back up the original runtime home, then move the stopped shared database and all its sidecars together to a retained directory outside that home before cutover. Keep its `.cuttlely-room-archive-receipt` beside the retained database. For PostgreSQL backups include the `cuttlely_room_archive` schema. The archive covers the installation's complete room log. Restoring it requires access to the archive database and the installation encryption key.

On a replacement host, restore the ordinary runtime state, stop Cuttlely and restore the frozen room store **before starting the tagged gateway**. Use a fresh disk or an identical existing shared database. An existing database with different contents is preserved.

```sh
python3 -I packages/etl/runtime-recovery/room_archive.py status
python3 -I packages/etl/runtime-recovery/room_archive.py restore "$ROOM_ARCHIVE_SHA256"
```

Capture reserves SQLite against concurrent writers. An idle standalone gateway can write again after capture, so keep it stopped throughout the handoff. The tagged gateway needs persistent storage while actively accepting room changes. After further changes, stop it and the application again, then run `capture --replace "$ROOM_ARCHIVE_SHA256"` from the disk holding the current receipt. Save the new digest. An older disk cannot replace a newer generation. If a previously archived room database disappears, restore on a fresh disk. Rollback preserves the gateway’s own roster and authority. Native session search uses a Cuttlely turn receipt or an admitted historical queue ticket tied to the authenticated caller, workspace, published team and chat.

<a id="rebuilding-the-bundled-gateway-on-a-replacement-host"></a>

### Restore a 1.x gateway after rollback

After rolling back to a 1.x image on a replacement host, restore the backed-up application database and runtime data with the original installation key. Use the recovery procedure for the exact target release. Continue a chat as its original owner, verify its saved history, and run a specialist that calls a tool before reopening traffic.

If you roll the server binary back to stock v1.7.15 on a blank disk with warm-up off, the child model gateway can return HTTP 401 even though the conversation and its owner are present in PostgreSQL. A tested recovery is to let the child profiles regenerate and restart the owning API process. Other tested options are startup Probe or an authorized save of the unchanged Live canvas before serving traffic. Repeat the signed specialist turn after recovery.

### Concurrency acceptance for a release

The release goal is to serve at least as many simultaneous authenticated chats as v1.7.15 with a measurable overall improvement in completion latency and verified throughput. Record every route, workload and worker count separately. An isolated slower timing can be accepted when the broader comparison improves. Report its magnitude, how many callers it affects and any known cause. Dropped turns, wrong answers and ownership failures still block promotion. For streaming clients, count distinct connections held open at the same time and confirm each stream delivers its own result. In the per-round report, `peakRequestsOnWire` counts overlapping sent requests awaiting completion. `peakOpenSseResponses` counts overlapping streams from receipt of their response headers through end of stream.

Compare the candidate with tagged v1.7.15 (`bb1191321688de52a405dfb88ab43826250c814f`) through the same authenticated streaming endpoint. The direct team comparison uses `POST /api/v1/harnesses/:name/runs` with streaming enabled. Measure the saved chatflow’s `/prediction` path separately when that is the client entry point. Use the same saved graph, simulated provider settings, caller permissions, PostgreSQL snapshot, worker concurrency, hardware limits and client. Run each implementation against its own fresh restore. Pair a cold wave on newly started processes with a warm wave that reuses the running services and chats. Give each turn a distinct input and expected answer.

In the full PostgreSQL test, the stock v1.7.15 Ops sample returned no verified status across 18 fresh and warm requests at one and eight concurrent callers. A separate control on Kraken `5245ced7` and the same release tag used the same newline-compatible Ops MCP server on both engines, with PostgreSQL for the application database and local storage for side stores. Its timings measure successful calls in that configuration.

In a matched hosted run on Kraken `e6c38d20` and v1.7.15, each API shared one CPU core and 2 GiB of memory with two external workers. At 32 concurrent authenticated connections, all 512 Calculator turns across eight deployments produced the expected answer and saved run. Fresh-chat p95 was 23.82 seconds on Kraken and 31.41 seconds on v1.7.15, with 1.35 and 1.00 verified turns per second respectively. Continuing-chat p95 was 24.13 and 30.29 seconds, with 1.32 and 1.05 verified turns per second. Both engines used the same HTTPS client, private PostgreSQL 16 and a fixed Calculator shortcut that made zero model calls. In the separate five-configuration local comparison, Kraken met both targets in nine of ten fresh or continuing chat comparisons. The single fresh-chat cohort missed both.

A subsequent local run on Kraken `53dcf188` verified all 1,616 Calculator turns across both engines. At one, eight and 32 concurrent clients with one worker, and 32 clients with two and four workers, Kraken met both performance targets for fresh and continuing chats in all ten comparisons. With 32 clients and four workers, fresh-chat p95 was 2.08 seconds on Kraken and 2.84 seconds on v1.7.15. Verified throughput was 15.00 and 11.09 turns per second. Continuing-chat p95 was 3.13 and 3.15 seconds and verified throughput was 11.82 and 10.24 turns per second. These local runs used the same Calculator shortcut and made zero model calls.

Kraken `3e880cec` completed all 1,616 signed Calculator turns. Eight clients with one worker and 32 clients with one, two or four workers met both targets for fresh and continuing chats. At one client with a fresh chat, native p95 was 552 ms versus 335 ms on v1.7.15, with 3.08 versus 3.59 verified turns per second. The continuing-chat p95 in the same configuration was 155 ms versus 244 ms. The fresh single-client timing was the slower case in that comparison.

When an owned chat first reads a missing PostgreSQL transcript, the runtime checks for existing storage and any verified prior turns. The first durable append creates the schema. A paired single-client diagnostic measured first answer at 150–159 ms with this change, compared with 217–240 ms before it. Completion ranged from 248–275 ms and 251–290 ms respectively. These eight deployments used the same simulated Calculator workload. The five-configuration release gate measures complete turns.

For a repeatable client probe, publish the unmodified Calculator sample as `qa-calculator` on a disposable install with a simulated model binding. Enable inbound access v2 and supply a QA bearer key with `chatflows:view`, the `harness:run` scope and access to this single published harness. Set `CUTTLELY_QA_ORIGIN` and `CUTTLELY_QA_TOKEN` in the client environment. Run `node scripts/kraken-calculator-load.mjs 32` from the checkout. The probe checks fresh and warm chats, distinct connections, the Calculator result in each stream and concurrent health pings. Pass `1` or `8` to exercise the other loads. Use an HTTPS origin for hosted tests.

Save each invocation’s two JSON output lines to a separate file. Run `node scripts/kraken-calculator-parity.mjs manifest.json` for each load and worker count. The manifest’s `rounds` array lists each deployment in run order. Each entry has the following fields.

| Field        | What to record                                                                                                                                                                                        |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `engine`     | `bundled` or `native`. Use bundled, native, native, bundled or the reverse. Repeat that block for four paired trials.                                                                                 |
| `revision`   | The tagged commit above for bundled and the tested commit or `sha256:` image digest for native.                                                                                                       |
| `deployment` | A unique identifier for the freshly started services and database restore.                                                                                                                            |
| `report`     | The client’s two-line JSON report path, relative to the manifest.                                                                                                                                     |
| `config`     | Numeric `clients` and `workers` plus identical descriptions of `resources`, `database`, `seed`, `ingress`, `provider`, and `settings`. Record deployment evidence when provisioning each environment. |

The comparison verifies the client version, execution engine, number of connections, completed chats and matching run receipts. It reports cold and warm results separately. A missing receipt, incomplete wave, slower pooled p95 or lower verified throughput makes the command exit unsuccessfully. The client measures concurrent connections at ingress. Use worker and provider traces to confirm execution overlap.

For the strict timing comparison, pass all five configuration manifests to `node scripts/kraken-calculator-parity.mjs --matrix <1x1.json> <8x1.json> <32x1.json> <32x2.json> <32x4.json>`. The first number is the client count and the second is the external worker count. Supply the same candidate revision and load client for every configuration. The command retains each configuration’s cold and warm results and exits unsuccessfully if any configuration is missing, duplicated or below either threshold. Read the per-configuration results before deciding whether a slower timing affects release readiness. An incomplete or invalid comparison still needs a valid run.

1. Compare 1, 8 and 32 concurrent requests at a fixed worker count. At a load of 32, repeat with fleets of 1, 2 and 4 external workers. Record peak open connections, overlapping model calls and verified tool calls separately. For queued runs, record queue wait, active jobs and completed jobs per worker. Record the retrieval slot setting on every worker. The default is one active job per worker. Compare the two-slot retrieval option in a separate run with the same worker count. For an inline queue, hold `CUTTLELY_HARNESS_WORKER_CONCURRENCY` fixed across engines. It defaults to four active jobs in the server. Public `/prediction` runs directly in the API process. Include a lightweight API ping during each wave.
2. Alternate release and candidate order. Run at least two balanced repetitions per configuration. Use four when variation is large enough to change a close decision. Pool the per-turn samples within each matched load, worker count and temperature. Report each repetition so the spread remains visible.
3. Report admission latency, end-to-end p50 and p95, successful completions per second, and API ping latency and failures. List request errors, timeouts and cancellations. At each matched load, the candidate must equal or exceed the tag’s fraction of requests with a correct result and its verified completions per second, with end-to-end p95 no higher. Record HTTP 409 chat conflicts and HTTP 429 rate limits separately, and include both in the submitted request count. Report the highest tested simultaneous connection count that met all criteria for each worker configuration.
4. Require every successful answer to match its own input, caller, chat and saved run. For a tool workload, verify the expected specialist actually invoked its tool and the final answer contains the result for that request. Reconcile submitted requests with terminal jobs, confirmed tool calls and delivered events. A dropped or duplicated turn, an incorrect answer, a crossed owner or an unexpected timeout fails the comparison even when timings meet the thresholds.

The Calculator client records request start, response headers, first answer and EOF on the same client clock. First answer is the arrival of the complete SSE frame containing the first nonblank answer-phase partial or the verified final answer, whichever appears first. The report includes the count of each event type and request-to-first-answer p50/p95 for cohorts with complete observations. Frames received in one chunk share a timestamp. Older captures can report headers and EOF only. The capacity thresholds continue to use end-to-end p95 and verified completions per second.

For CPU and memory, repeat representative cold and warm workloads with resource sampling enabled. Record the image, CPU quota, sample interval, observation window and successfully completed turns. Capture cumulative CPU seconds before and after each wave for the API, workers and bundled runtime, using process or dedicated cgroup counters. Include workers that exit during the wave. Sample per-process RSS at the same instants and report the peak observed fleet sum. RSS counts shared pages in each process; use proportional set size (PSS) or a dedicated cgroup memory peak when reporting those measures. List database, provider and client resources separately. Capture idle, startup and active memory for the same process boundaries on each engine.

For model-assisted runs, reconcile each verified turn's model calls with provider-reported input, output and cached tokens, including retries. Report measured calls and usage-covered calls. Preserve missing token fields as unavailable. A confirmed zero-call Calculator fast path has no model usage for that workload. For a cost estimate record the model, dated rates, currency and cache billing rules. Simulated usage remains a fixture measure.

Repeat a representative run with an existing long conversation. Compare the recent messages, summary and pins with their original values. Verify that the stored transcript is intact and another caller cannot retrieve the conversation through session recall. Record the original transcript length and the end-to-end timing separately from fresh chats.

Record the exact revisions, fixture and measured configurations. A result for one workload, temperature or worker count establishes performance only for those conditions. Acceptance also requires the functional and recovery checks above.

### v1.7.15 runtime patch coverage

The [v1.7.15 tagged vendor ledger](https://github.com/cuttlely/cuttlely/blob/v1.7.15/hermes/CUTTLELY_VENDOR.txt) records the older runtime changes. Verify your required saved-team behavior using the current runtime checks above and rehearse rollback with the exact older image.
