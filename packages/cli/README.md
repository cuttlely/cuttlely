# cuttlely

Build [Cuttlely](https://cuttlely.com) agent teams, conversations and dashboards as JSON. Start with a working example, review changes in Git and save a draft in Studio. You can also run a published application or launch a local server.

Use Node.js 20 or newer. Install the CLI once to use the commands in this guide. Docker is needed only to [launch a local server](#run-a-server).

```bash
npm install -g cuttlely
cuttlely --version
```

Prefer to try it without a global install? Use the [starter ZIP and pinned commands](https://cuttlely.com/docs/how-to/cli-primer/).

## Review Query Lab metrics

With a 2.7 server and CLI, export the definitions behind a private harness, compare your edits and save a draft with the reviewed receipt. A person approves the revision in Studio. [Walk through a revenue check](https://cuttlely.com/docs/how-to/query-lab/#test-a-revenue-total) or [review a contract in Git](https://cuttlely.com/docs/how-to/developer-cli/#review-a-query-lab-contract-in-git).

## Start with an example

[Download the CLI primer ZIP](https://cuttlely.com/downloads/cuttlely-cli-primer-2.5.0.zip) to try three editable projects and a one-field practice patch. Or generate the examples and schemas that match this installed CLI.

```bash
cuttlely project setup --out studio
cd studio
cuttlely project validate examples/harness.json
cuttlely project validate examples/chatflow.json
cuttlely project validate examples/dashflow.json
cuttlely project inspect examples/harness.json
```

The example team has five nodes and four connections. Open `AGENTS.md` to try a change with a coding agent. A local check validates the project structure. Test the real connections and model in your workspace.

## Connect to an existing workspace

**Check your version first.** The published 2.4.0 CLI uses [scoped access keys](https://cuttlely.com/docs/how-to/connect-cli/). Browser sign-in requires version 2.5.0 or later on both the CLI and server. Check for `login` in `cuttlely --help`. Use a shell without `CUTTLELY_API_KEY` set, since that variable selects key-based project access.

Replace the example origin with your server’s HTTPS address. Leave off `/api/v1` and the workspace path.

```bash
cuttlely login --server https://studio.example.com
```

Sign in through your usual browser. Confirm the account and workspace and enter the code from your own terminal. Choose the projects to share. Leave draft editing off for a first look. For a remote terminal, add `--no-browser` and open the printed link yourself.

```bash
cuttlely whoami
cuttlely project state "City guide" --kind HARNESS
```

Replace `City guide` with an exact Harness name from `whoami`. If two names match, use the project ID. A successful check returns `liveRevision` and `draftHash`. You can also choose `CHATFLOW` or `DASHFLOW`.

Use the displayed ID for `project discover`, `project plan` and, with draft editing approved, `project apply`. The session remembers the server. Run `cuttlely logout` when finished or before switching workspaces. Use separate scoped keys for unattended automation, execution, creation, tests or publishing.

| What you see                                                 | What to check                                                                                                                                    |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| No browser opens                                             | Open the terminal link yourself. Verify the origin before entering the code.                                                                     |
| The project is missing                                       | Check the active workspace and approved projects in `cuttlely whoami`. Sign out and reconnect to change your selection.                          |
| Your key works but a project command says `Missing --server` | Key-based access needs an explicit server origin and a project ID. Follow the [connection guide](https://cuttlely.com/docs/how-to/connect-cli/). |

## Prepare a local installation

By default the launcher stores SQLite and files in a Docker volume. Back up the database, encryption key, settings and files before upgrading. If local storage is temporary, [move persistent data to PostgreSQL or object storage](https://github.com/cuttlely/cuttlely/blob/main/docs/how-to/postgres-side-stores.md) before replacing the existing server.

For tasks that create documents, charts and other files, check [Code Execution and File Access](https://cuttlely.com/docs/reference/kraken-native-runtime/#create-downloadable-documents-and-images) for each role.

## Run a server

```bash
npx cuttlely start
```

That pulls `ghcr.io/cuttlely/cuttlely`, tagged with the same version as the `cuttlely` package you ran, keeps data in the Docker volume `cuttlely-data`, publishes port **43117**, waits until `http://127.0.0.1:43117/api/v1/ping` answers `pong`, prints `http://localhost:43117`, and opens it.

Use `--tag` to pin the server image. The numeric example below requires the matching image to be published. Before updating an existing installation, review the [upgrade warnings](https://cuttlely.com/docs/upgrading/) and [operator recovery guide](https://cuttlely.com/docs/how-to/instance-operator/). Only the instance operator can change service settings. Scoped access-key enforcement is off by default and must be on for project access, including browser sign-in.

```bash
npx cuttlely start --port 8080 --tag 2.7.3 --env-file .env --no-open
```

| Flag         | Meaning                                                                  |
| ------------ | ------------------------------------------------------------------------ |
| `--port`     | Host and container port. Default `43117`.                                |
| `--tag`      | Image tag. Default is this package's version. `latest` is allowed.       |
| `--env-file` | Passed through to `docker run`. The port and data paths above still win. |
| `--no-open`  | Print the URL and skip the browser.                                      |

With a global install, run `cuttlely start`.

If Docker is missing or not running, the command says so and links to the [install guide](https://github.com/cuttlely/cuttlely/blob/main/docs/how-to/docker.md).

## Other commands

```bash
cuttlely stop      # stop the container; running answers get up to 35 seconds to finish
cuttlely status
cuttlely logs
cuttlely logs --follow
cuttlely upgrade   # pull the image and start it again
cuttlely --help
cuttlely --version
```

## Operate an existing application

Remote commands need Node.js 20+ and an existing Cuttlely server. You can leave Docker off. With the CLI installed, run `cuttlely capabilities --output json` offline to check available commands. Print the [coding agent guide](./AGENTS.md) with `cuttlely agent-guide` or save a new copy with `cuttlely agent-guide --out AGENTS.md`. Existing files are protected.

Ask the Studio owner for the published flow ID and a scoped key with read and prediction grants. Export `FLOW_ID` and `CUTTLELY_URL` in your shell, and supply `CUTTLELY_API_KEY` through a secret manager. Use an HTTPS origin outside loopback. A Live prediction may incur costs or trigger actions.

```bash
cuttlely doctor
cuttlely flow inspect "$FLOW_ID"
cuttlely run "$FLOW_ID" --input "Summarize the sample data." --output json
```

Use `flow versions ID` for history. For streaming, add `--stream` and replace `--output json` with `--output ndjson`. Both flow and Harness runs accept `--input-file FILE` or `--input-file -` instead of inline text.

For a granted Harness, `cuttlely harness run NAME --input TEXT` starts work asynchronously. Use the returned ID with `cuttlely harness status NAME RUN_ID` or `cuttlely harness result NAME RUN_ID --wait`. A timeout can leave work running. Check the existing run before starting another.

## Build Chatflow, Harness and Dashflow JSON

**Available in 2.4.** Use a matching Cuttlely server for remote operations. Start offline with a new directory and Node.js 20 or newer. For a coding agent, `project setup` includes `AGENTS.md`, schemas and editable examples.

```bash
cuttlely project setup --out studio
cd studio
cuttlely project nodes --kind CHATFLOW --search memory --output json
cuttlely project inspect examples/harness.json
cuttlely project add examples/harness.json --node currentDateTime --id clock \
  --to harnessSpecialist_0 --port attached --out team.json
cuttlely project validate team.json
cuttlely project diff examples/harness.json team.json
cuttlely project layout examples/dashflow.json --out layout.json
```

Use fresh output paths. The CLI validates the resulting document before saving. Review the JSON in Git, including prompts, tool permissions and parameter values. Check the chosen components, models, credentials and tested data sources in Studio before running anything.

| Goal                                       | Command                                                                                                                                    |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Start a single example or extract a schema | `project init --kind KIND --out FILE` or `project schema --kind KIND --out FILE` with `CHATFLOW`, `HARNESS` or `DASHFLOW`                  |
| Inspect a component or extract its JSON    | `project nodes --kind KIND --name NAME --output json` or replace `--output json` with `--out FILE`                                         |
| Add settings to a new component            | Pass `--with FILE` to `project add` with a JSON object of inputs or card settings. Dashflow cards use bindings and have no ports.          |
| Connect existing nodes                     | `project connect FILE --from ID --to ID --port INPUT --out NEW` writes the edge and input reference.                                       |
| Change several fields at once              | `project patch FILE --patch OPS --out NEW` reads an array of JSON Patch `test`, `add`, `remove` or `replace` operations at non-root paths. |

`project pull ID --server ORIGIN --out FILE` reads the granted Chatflow or Harness by canvas UUID. Add `--draft` for a saved draft. Use a scoped `CUTTLELY_API_KEY` with `api:read`, `chatflows:view` and a grant for that resource. For credential IDs, pass `--credentials MAP` or convert a local Studio file with `project portable FILE --credentials MAP --out NEW`. Keep the mapping outside Git. Supply an array of `{id, name, credentialName}` records with no secret values. Every ID needs an explicit match to produce a named `$credential` reference. Review the target bindings in Studio.

### Diagnose and repair locally

Save `project inspect FILE --output json` or a failed project check receipt. `project diagnose` returns safe suggestions from known failure codes and structural locations. If the result is repairable, review the proposed change and supply your own JSON Patch. The [coding agent guide](./AGENTS.md#diagnose-and-repair-a-local-copy) includes an example with a precondition.

```bash
cuttlely project inspect design.json --output json > report.json
cuttlely project diagnose report.json --output json
cuttlely project repair design.json --report report.json --patch edits.json --out candidate.json
cuttlely project diff design.json candidate.json
```

Repair checks the matching local content digest, restricts edits to role or prompt instructions, routing, connections and layout, and validates a new file. Review and rerun the failed checks separately. Traces, stale checks and infrastructure errors are diagnostic only.

### Create a project draft

On a compatible server, get the approved catalog before choosing components. The creator key needs one kind-specific creation scope such as `project:create:chatflow`, plus `project:read`, `project:write` and `project:check`. Keep all-resources access disabled. For a Chatflow, choose an approved chat model's `data.nodes[].example.id` as `PROFILE_ID`.

```bash
umask 077
receipts=$(mktemp -d)
cuttlely project catalog --kind CHATFLOW --server "$CUTTLELY_URL" --output json > "$receipts/catalog.json"
cuttlely project init --kind CHATFLOW --catalog "$receipts/catalog.json" --profile "${PROFILE_ID:?}" --out candidate.json
cuttlely project validate candidate.json
```

Review and edit the candidate. Follow the [creation guide](./AGENTS.md#create-an-unpublished-project-from-an-approved-catalog) to select a Harness model or a tested Dashflow source, save a request UUID once, then create the approved draft.

```bash
cuttlely project create --kind CHATFLOW --name "${PROJECT_NAME:?}" --file candidate.json \
  --request-id "${REQUEST_ID:?}" --server "$CUTTLELY_URL" --output json > "$receipts/saved.json"
```

Use the returned `data.id` and complete creation receipt directly with `project test`. A lost response requires the same request ID and identical inputs for recovery. Chatflows and Harnesses start private. Dashflows start as unpublished team designs. Publication requires a separate key and a passing check.

### Check and publish an existing project

These commands require a compatible server, explicit `--kind CHATFLOW|HARNESS|DASHFLOW`, `--server ORIGIN`, workspace permissions and an exact resource grant. Agentflow grants do not carry over. Target an existing private Chatflow or Harness, or an eligible team dashboard without a public link. Referenced Harnesses can require separate grants.

| Scope             | Action                                                                                                                                                    |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `project:read`    | `project discover ID` lists authorized metadata. `project state ID` reads revisions. `project plan ID --file FILE` compares the proposal.                 |
| `project:write`   | `project apply ID --file FILE --expect-live REV --expect-draft HASH` saves the reviewed draft using the plan revisions. Use `none` for a null draft hash. |
| `project:check`   | `project test ID --receipt saved.json` starts a check. `project check ID --receipt test.json --wait` follows it. Both accept `--wait`.                    |
| `project:trace`   | `project trace ID --run-id RUN` reads a sanitized owned Harness trace for diagnosis.                                                                      |
| `project:publish` | `project deploy ID --receipt checked.json` publishes the verified draft with a separate release principal and explicit approval.                          |

Keep each step’s complete `--output json` receipt private and use it as input for the next step. Check failures return nonzero and can include diagnostic data. Only a completed passing test or check can supply a publication receipt. Review the [target and receipt workflow](./AGENTS.md#work-on-an-existing-project-target) before any remote change.

## Review a private Harness contract

With matching 2.7 builds, use [the contract workflow](./AGENTS.md#review-a-private-harness-contract) to export a private semantic contract, compare an edited JSON file and save the reviewed draft. Use a dedicated key with `project:contract:read`, an exact Harness grant and both `chatflows:view` and `chatflows:update`. Saving also requires `project:contract:write` and `chatflows:config`. The file records the saved specialist mappings for review. Writers with `project:contract:narrow` and `credentials:view` may remove relations from a managed draft. Expanding scope and approving contracts require Studio.

## Edit a local Agentflow and compare it with Studio

Start in a Git checkout with a new filename. These two CLI commands work offline. The Node example edits only the reply in the bundled Start → Direct Reply template.

```bash
set -eu
cuttlely flow init --kind AGENTFLOW --out flow.json
node --input-type=module <<'NODE'
import { readFileSync, writeFileSync } from 'node:fs'
const canvas = JSON.parse(readFileSync('flow.json', 'utf8'))
const reply = canvas.nodes.find(node => node.data.name === 'directReplyAgentflow')
reply.data.inputs.directReplyMessage = 'Thanks for contacting support.'
writeFileSync('flow.json', JSON.stringify(canvas, null, 2) + '\n')
NODE
cuttlely flow validate flow.json
```

Keep the raw Studio JSON in Git. Preserve node IDs, connections, order and coordinates. Remote Agentflow edits support only this deterministic two-node shape with plain reply text. Review the file for sensitive text before committing.

To start from an existing flow instead, use `cuttlely flow pull "$FLOW_ID" --out flow.json` in a fresh directory. Add `--draft` to pull the draft instead of Live. With the remote setup above, check the edited file against the target and review the differences.

```bash
cuttlely flow validate flow.json --remote --flow "$FLOW_ID"
cuttlely flow plan "$FLOW_ID" --file flow.json
```

The plan compares your file with the existing draft, or Live if there is no draft. It reports changes to nodes, edges and the viewport. Neither command runs the flow, saves a draft or changes Live.

Choose a private AGENTFLOW with private API access and drafts enabled. You need an exact grant, `api:read` and `agentflows:view`. For a 403 check permissions. For a 404 confirm the ID, workspace and server support for `/plan` with the owner.

## Save a reviewed draft

Use `flow apply ID --file FILE --expect-live REVISION --expect-draft HASH` only with approval to edit this private target. Request an exact grant with `draft:write` and `agentflows:update` in addition to plan access. The server must enforce scoped keys. Studio must have drafts enabled and Publish instantly off.

1. Review `cuttlely flow plan "$FLOW_ID" --file flow.json --output json`. Stop if the file is unchanged.
2. Copy the returned `liveRevision` to `LIVE_REVISION`. Copy `draftHash` to `DRAFT_HASH`, using the literal `none` only for JSON null.
3. Save the reviewed file once.

```bash
cuttlely flow apply "$FLOW_ID" --file flow.json --expect-live "$LIVE_REVISION" --expect-draft "$DRAFT_HASH"
```

Reopen the draft in Studio. The revision protects the combined Live and draft state, so a save advances it even though Live stays unchanged. Runs still use Live. After a conflict or lost response, pull the current draft into a new file and compare it. Replan before deciding whether another save is needed. Never force or replay a write.

## Verify a saved draft with Anchor

A workspace administrator must configure a deterministic text test set with an expected output for each input, a single matching StartsWith evaluator and a 100% passing threshold. Use a scoped `draft:check` key with an exact grant, Agentflow view and update, dataset view and evaluator view. Plan again after saving and use the returned non-null draft hash and new base revision.

```bash
cuttlely test --server "$CUTTLELY_URL" --flow "$FLOW_ID" --expect-draft "$DRAFT_HASH" --expect-live "$LIVE_REVISION" --gate --output json
```

The server rechecks authority before each replay. Every answer must match exactly. A stale, incomplete or failed check is never a pass. Keep the check ID for follow-up. Interrupting requests cancellation when the ID is known. No publication takes place.

## Create a private target and verify the first publication

Use this path only on a server with the scoped authoring routes, PostgreSQL application storage and PostgreSQL version history. The operator must approve the creator key and its test policy in advance. All commands here use the same explicit server. The initial Live canvas is empty and cannot run.

Start with a validated local file. Choose a unique name. Generate a request UUID once with `node -p "require('node:crypto').randomUUID()"` and retain it as `REQUEST_ID` before the first attempt.

```bash
set -eu
cuttlely flow import flow.json --kind AGENTFLOW --name support-greeting \
  --request-id "$REQUEST_ID" --server "$CUTTLELY_URL" --output json
```

Use the returned `flowId`, `draftHash` and `liveRevision` for the Anchor test above. Alternatively, `flow create --kind AGENTFLOW --name support-greeting --request-id UUID --server ORIGIN` reserves a new empty target. Plan and apply with `--expect-draft none` before testing. Choose one path. An identical retry with the original request ID recovers the initial result while the target and policy remain unchanged. If the target has changed, inspect the existing ID and plan again. Never invent a replacement ID after losing a response. A deleted target's request ID remains reserved.

### Publish a verified revision

Obtain separate release approval for the exact target. Have the secret manager switch to the dedicated release principal, with an exact grant for this flow and `draft:publish`. Record `CHECK_ID` from the successful test. Keep both revisions from that test unchanged.

```bash
cuttlely deploy --flow "$FLOW_ID" --server "$CUTTLELY_URL" \
  --expect-live "$LIVE_REVISION" --expect-draft "$DRAFT_HASH" \
  --check-id "$CHECK_ID" --output json
```

`flow publish ID` is the same operation as `deploy --flow ID`. Use it only once. Verify the returned version against `flow versions ID` with read permission. If the response is lost, compare Live and version history before taking further action. After approval, use a granted prediction key to run `cuttlely run "$FLOW_ID" --input "Hello"` and verify the result separately. Publication leaves the flow private.

## Check a draft

This command needs an existing legacy key. Newly issued scoped keys cannot call the legacy draft check. For those installations, use the signed-in Publish dialog.

`check` runs the Publish check on a flow's draft and waits for it. It reads the API key from `CUTTLELY_API_KEY` and calls the server you name. It does not start Docker.

```bash
export CUTTLELY_API_KEY=<key>
npx cuttlely check --flow <flow id> --server http://127.0.0.1:43117 --timeout 300 --json check.json --fail-on-changed
```

| Flag                | Meaning                                                                                                                                 |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `--flow`            | Flow id from the canvas address bar. Required.                                                                                          |
| `--server`          | Server origin. Default `http://127.0.0.1:43117`.                                                                                        |
| `--timeout`         | Seconds to wait for the check. Default 300. The final confirmation read after a `--gate` pass has its own window of at most 30 seconds. |
| `--json`            | Write the full check JSON to this path.                                                                                                 |
| `--fail-on-changed` | Exit 1 when any answer is Changed. Without it, a finished check exits 0 and the summary still lists them.                               |

`pnpm dev` serves the API on port 3000. `scripts/start-cuttlely.sh` and `npx cuttlely start` listen on port 43117.

| Code | When                                                                                                                                     |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | The check finished. No answer was Changed, or `--fail-on-changed` was off.                                                               |
| 1    | `--fail-on-changed` was set and at least one answer was Changed.                                                                         |
| 2    | The check timed out, the server returned an error, `CUTTLELY_API_KEY` was missing, the flow has no draft, or the command was used wrong. |

A check the server marks stopped or failed also exits 2. If the draft is saved, published, or discarded while the check runs, the command exits 2, because the answers may be for a draft that is already gone. After the check has started, a timeout, a 403, or any other failure asks the server to stop it. Cancelling the command stops that server-side check too. That stop is best effort: if it fails, the exit code is still 2.

The key needs both permissions for the flow: `chatflows:view` and `chatflows:update`, or `agentflows:view` and `agentflows:update`. Update starts the check. View is what reading the result uses. The guide is [Fail a build when answers change](https://github.com/cuttlely/cuttlely/blob/main/docs/how-to/ci-gate.md).

## Score a test set

`--dataset` or `--gate` asks a dataset instead of the four recent questions. The command exits on the server verdict. It does not score the answers itself.

```bash
npx cuttlely check --flow <flow id> --dataset <dataset id> --evaluator <evaluator id> --threshold 80
npx cuttlely check --flow <flow id> --gate
```

| Flag          | Meaning                                                                                   |
| ------------- | ----------------------------------------------------------------------------------------- |
| `--dataset`   | Dataset id. Selects scored mode.                                                          |
| `--evaluator` | Evaluator id. Repeat for another evaluator.                                               |
| `--threshold` | Pass mark from 0 to 100. Omit it and the server uses 100.                                 |
| `--gate`      | Dataset, evaluators, and threshold saved on the flow. Do not combine it with `--dataset`. |

Do not combine those flags with `--fail-on-changed`. The gate covers Publish of the current draft only. Roll back, Promote, and `PUT /api/v1/chatflows/:id` can still change Live. A harness cannot store a passing test set. `--dataset` can score a harness for that run only. `--gate` on a harness exits 2 before any check.

| Code | When                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | The server verdict is passed. With `--gate`, a second read of the flow still stores this check as passed with an empty `block` (`publishGate.enabled` is true, `publishGate.result.checkId` is this check, and `publishGate.result.verdict` is `passed`).                                                                                                                                                                                                                                                                                                                                                           |
| 1    | The server verdict is failed. With `--gate`, the command does not read the flow again.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 2    | The same failures as the question check, a missing verdict, a usage error, or a withheld dataset or evaluator id. `--gate` also exits 2 when the confirmation read fails: a non-empty block, a different checkId, or a missing passed. Turning the passing test set off during a `--gate` check, after the server verdict is `passed`, exits 2. The message is `The saved test set changed during the check. Run it again.` when the server sends no `block` text. Changing the dataset, the evaluators, or the pass mark during that check exits 2 the same way, and a `block` from the server is printed instead. |

A 403 names the flow view and update permissions, plus `datasets:view` and `evaluators:view`. The summary prints the pass rate, the threshold, and the cases whose draft scores are not Pass. `--json` writes the full check, including each score.

The container name is `cuttlely`. `start` leaves it running when it is already on the same image and port. `upgrade` always pulls and starts it again. The volume is `cuttlely-data`, mounted at `/var/cuttlely`.

Compose uses the volume name `cuttlely_cuttlely-data`. This launcher uses `cuttlely-data`.

The first account is created from the one-time setup link in `cuttlely logs`.

The start, stop, status, logs and upgrade commands make no network call of their own. Docker pulls the image, and start waits on the local health check. `check` calls the Cuttlely server named with `--server`.
