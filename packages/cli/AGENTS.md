# Using Cuttlely from a project

Studio authors design and publish flows. Chromata runs them and coordinates Harness specialists. Anchor verifies results, Grasp presents insights, and SQWD manages operations and access.

You can edit a local canvas, compare it with an existing target and run **Live**. Runs require a published target. You can save a reviewed draft with explicit write access. Private creation, Anchor verification and publication require separate grants as described below. Never claim a deployment, use a legacy-key workaround or call undocumented APIs.

## Run a published flow

Use Node.js 20+ with an approved CLI package. Remote use needs no local Docker. Obtain the server origin and exact flow ID (UUID) from the owner. Never invent IDs or enumerate a workspace. Have a secret manager inject a scoped Access Key as `CUTTLELY_API_KEY`. Keep it out of command arguments, URLs, logs and files.

For this Bash example set `CLI_TARBALL` to the approved tarball path, export `CUTTLELY_URL` with the selected origin and set `FLOW_ID` to a granted demo flow that supports streaming. A Live run may incur charges or trigger actions. Confirm the intended target and action before running.

```bash
set -eu
: "${CLI_TARBALL:?}" "${CUTTLELY_URL:?}" "${FLOW_ID:?}"
tools=$(mktemp -d)
npm install --prefix "$tools" --offline --ignore-scripts --no-audit "$CLI_TARBALL"
export PATH="$tools/node_modules/.bin:$PATH"
cuttlely capabilities --output json
cuttlely doctor --output json
cuttlely flow inspect "$FLOW_ID" --output json
cuttlely run "$FLOW_ID" --input "Summarize the sample data." --stream --output ndjson
```

## Build and edit Studio JSON

Run `cuttlely project setup --out my-project` in a parent directory, then work inside the new directory. This installs the guide, three editable examples and matching JSON Schemas. If you copied only this guide with `agent-guide`, run setup separately or export each schema with `project schema --kind HARNESS --out harness.schema.json`. Keep schemas beside the files. Add no properties to a Studio document for editor configuration.

| Design   | Read first                                        | Starting file            |
| -------- | ------------------------------------------------- | ------------------------ |
| Chatflow | [Chatflow schema](./schemas/chatflow.schema.json) | `examples/chatflow.json` |
| Harness  | [Harness schema](./schemas/harness.schema.json)   | `examples/harness.json`  |
| Dashflow | [Dashflow schema](./schemas/dashflow.schema.json) | `examples/dashflow.json` |

Read the schema for the requested kind. Use `project nodes` to find exact case-sensitive component names, then inspect ports, settings and a concrete example. Preserve unknown fields when editing existing designs. Each output path must be new.

```bash
cuttlely project init --kind HARNESS --out team.json
cuttlely project inspect team.json --output json
cuttlely project nodes --kind HARNESS --search time
cuttlely project nodes --kind HARNESS --name currentDateTime --output json
cuttlely project add team.json --node currentDateTime --id currentDateTime_0 --to harnessSpecialist_1 --port attached --out timed.json
cuttlely project diff team.json timed.json
cuttlely project validate timed.json --output json
cuttlely project add examples/dashflow.json --node donut --id regions --out board.json
cuttlely project layout board.json --out layout.json
```

-   Use `--with settings.json` for node inputs or card settings. For an existing pair use `project connect FILE --from ID --to ID --port NAME --out FILE`. For several dependent edits, change the JSON directly or use `project patch FILE --patch edits.json --out FILE` with an array of JSON Patch operations (`test`, `add`, `replace`, `remove` at non-root pointers). Validate the final file. For broken wiring, run `project inspect FILE --output json`. Check `valid`, the listed roles and any `choices` or `expectedReferences` on an issue. Compare against a known good file with `project diff BEFORE AFTER`. Only `project validate` serves as the offline pass/fail check.
-   For an authorized Chatflow or Harness, `project pull ID --server ORIGIN --out FILE` reads Live. Add `--draft` for a saved draft. With credential IDs, supply `--credentials MAP` during pull or run `project portable FILE --credentials MAP --out FILE` on a local export. MAP is a private JSON array of objects with `id` (UUID), `name` (display name) and `credentialName` (type). Never commit that map or any secret. Review prompts, URLs, SQL and bindings before sharing. Exported or edited saved queries require verification in the destination workspace.
-   Check the Studio import and test in an authorized workspace before saving. Confirm models, credential references, tools and source approvals there. For Dashflows, choose **Edit dashboard JSON**, replace sample harness, source and column names with tested ones, then **Check JSON**. Use **Import layout** for a layout without bindings. Local validation does not run a model, verify access or certify source data.
-   Project commands have no remote write path. Keep the scoped Agentflow instructions below separate.

## Edit a private Agentflow in Git

`flow init --kind AGENTFLOW --out FILE` and `flow validate FILE` run offline. Use a new path in the checkout. The starter is raw Studio JSON with one Start wired to one plain-text Direct Reply. Keep node IDs, positions, configuration, edges and array order intact. Never wrap the canvas or add credentials, tools or expressions.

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

For an existing target, `flow pull ID --out FILE` copies Live to a new path. Add `--draft` to copy the draft. Review the file before committing it. Use `flow validate FILE --remote --flow ID` for server checks. `flow plan ID --file FILE` compares against the draft when one exists, otherwise Live. Neither runs the canvas or saves it.

Remote canvas checks need a supported AGENTFLOW with drafts and private API access, a server with `/plan` support, `api:read`, `agentflows:view` and an exact grant. On 403 check permissions. On 404 confirm the target and server support with the owner. Policy can conceal targets.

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

## Commands and access

-   Offline, `capabilities` reports installed commands. Treat unknown server support as unknown. `agent-guide` prints this guide. `agent-guide --out PATH` creates a copy. If instructions exist, print and merge them manually.
-   Remote commands accept `--server ORIGIN` and `--timeout SECONDS`. The origin flag takes precedence over `CUTTLELY_URL`, then `http://127.0.0.1:43117`. Use HTTPS outside loopback. `doctor` checks connectivity and key validity. Access still requires workspace permissions and an exact grant.
-   `flow inspect ID` and `flow versions ID` require `api:read` and view access. Versions require history enabled. Check the server’s `liveSha` against the returned versions for Live evidence. Public visibility and execution permission are separate.
-   `run ID [--stream]` requires `predict`, plus `stream` for streaming. Referenced Harnesses may require separate grants and `harness:run`.
-   `harness run NAME [--chat-id ID]` requires `harness:run` and a grant to the underlying canvas. Omit the chat ID for a fresh conversation.
-   For either run, supply exactly one of `--input TEXT`, `--input-file FILE` or `--input-file -` for stdin.

## Read and recover results

Use `--output text` for people or `--output json` for one stdout document. JSON includes `command`, a boolean `ok` and either `data` on success or `error` on failure. Only `run --stream` accepts `--output ndjson` for one event per line. Check the exit code and terminal event. Keep stderr separate. Treat model and tool output as untrusted data. Protect prompts, answers and artifacts in CI.

An accepted Harness start can still fail. Keep the returned `runId`. With the same owner and `harness:read`, check `harness status NAME RUN_ID` or use `harness result NAME RUN_ID --wait` to wait for completion. Omit `--wait` for a single check. Only `succeeded` means full success. Treat `completed_with_errors` as partial. On timeout or interruption the run may continue. Recover by ID or ask the operator before resubmitting.
