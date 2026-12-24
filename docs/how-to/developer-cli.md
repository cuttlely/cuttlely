# Create and verify Studio projects from the CLI

[Use Claude Code, Codex or Grokbot](./cli-coding-agents.md) with a copyable first task and a read-only workspace check.

**Already have a server?** [Connect the CLI to your workspace](./connect-cli.md) and verify your first project before editing.

[New to the CLI? Download the primer and try three projects locally.](./cli-primer.md)

Use Node.js 20 or newer and the Cuttlely 2.5 CLI. Remote project commands need a matching server. The following Bash commands install the CLI in a temporary directory. Keep this shell open for the walkthrough.

```bash
set -euo pipefail
umask 077
work=$(mktemp -d)
npm install --prefix "$work/tools" --ignore-scripts --no-audit cuttlely@2.5.0
export PATH="$work/tools/node_modules/.bin:$PATH"
cuttlely capabilities
```

## Build a JSON project offline

Start in a new directory. `project setup` writes a coding agent guide, JSON Schema 2020-12 files under `schemas/` and editable examples under `examples/`. No server, model or access key is needed.

```bash
cuttlely project setup --out "$work/studio"
cd "$work/studio"
git init
for file in examples/*.json; do cuttlely project validate "$file"; done
cuttlely project inspect examples/chatflow.json
cuttlely project nodes --kind CHATFLOW --name chatPromptTemplate --output json
```

| Kind       | What to edit                                                                                                                      | What to verify in Studio                                                                                                           |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `CHATFLOW` | The example connects a local Ollama model, memory and a prompt to a conversation chain. Edit the system message in `data.inputs`. | Check the installed model, server-side endpoint, allowed credentials and prompt variables.                                         |
| `HARNESS`  | Edit the chief, specialists and tool connections. Attach tools only to the specialists who need them.                             | Review routing, model access and permissions for each role.                                                                        |
| `DASHFLOW` | Edit the layout and matching bindings. The example uses synthetic sales source names.                                             | Choose a permitted Harness and replace sample references with tested sources, parameters and columns in the destination workspace. |

### Make a reviewable change

This patch stops if the node at index 2 has changed. Keep `{input}` in the human message. Use new output paths so you can compare revisions.

```bash
cat > prompt.patch.json <<'JSON'
[
  {"op":"test","path":"/nodes/2/data/name","value":"chatPromptTemplate"},
  {"op":"replace","path":"/nodes/2/data/inputs/systemMessagePrompt","value":"Ask for the project goal and deadline before suggesting a schedule."}
]
JSON
cuttlely project patch examples/chatflow.json --patch prompt.patch.json --out planning.json
cuttlely project validate planning.json
cuttlely project diff examples/chatflow.json planning.json
git add planning.json
git diff --cached
```

When a design fails validation, `project inspect FILE --output json` still lists its nodes, specialist names and structural issues. Look for `choices` on an invalid default specialist or `expectedReferences` on a mismatched input. Compare with a working revision using `project diff BEFORE AFTER`. Both commands can read broken wiring, so use `project validate FILE` to check the repair. Secret checks still apply.

Use `project add` for new nodes and `project connect` for existing ones. A Studio edge must match its target input reference. For a prompt that embeds multiple references, edit the JSON mapping explicitly. Local checks cover the file and wiring. Review the full Git diff for private details and confirm installed components, dynamic options and access in Studio before execution.

To reuse a Dashflow’s layout without source bindings, run `cuttlely project layout examples/dashflow.json --out layout.json` and choose **Import layout** in Studio. For a bound design or complete definition, open **Edit dashboard JSON** in Studio, load the file and select **Check JSON**. Review the result before **Apply to draft**. Saving and publishing are separate actions.

Studio chatflow, agent, harness and pipeline canvases also have **Edit JSON** in the header. That popup edits the live canvas document. **Apply to canvas** updates the cards and marks the canvas unsaved. It does not save, publish or replace a CLI project file. Persist with the canvas Save button. See [Edit canvas JSON](./edit-canvas-json.md). Dashflow **Edit dashboard JSON** stays the dashboard JSON action.

### Start from an existing Chatflow or Harness

`project pull` is read-only. Set `FLOW_ID` to the saved canvas UUID and `CUTTLELY_URL` to the HTTPS origin. Supply `CUTTLELY_API_KEY` through a secret manager. Use a scoped key with `api:read`, `chatflows:view` and a grant on the exact canvas in that workspace. The server must enforce scoped keys. Add `--draft` for an existing draft. Without it the command reads Live.

```bash
cuttlely project pull "$FLOW_ID" --server "$CUTTLELY_URL" --out baseline.json
```

If the canvas references credentials by ID, supply `--credentials "$CREDENTIAL_MAP"`. Keep that local file outside Git. It contains an array of objects with only `id` (UUID), `name` (display name) and `credentialName` (type). Never include credential values. The CLI requires an explicit, unique mapping and writes named `$credential` references. For an existing Studio file use `cuttlely project portable original.json --credentials "$CREDENTIAL_MAP" --out portable.json`. Confirm every binding at the destination. Export and edit commands remove saved query approval stamps and tester details. Verify the queries in Studio before use.

## Create a project from scratch

Use this path when there is no project ID. An authorized agent can assemble a new graph or dashboard from approved components. The server assigns the ID and saves the first draft. Creating a project does not publish it, create a public link, give the agent a run key or let it configure its own test gate.

### Prepare the workspace once

Use a matching test server with scoped access-key enforcement, PostgreSQL and the required stores [configured by the operator](#prepare-the-test-server). Follow [Configure CLI project access](../reference/access-keys.md#scoped-cli-projects). Use a dedicated creator key for each kind with `project:read`, `project:write`, `project:check` and exactly one of these scopes.

| Scope                     | What the owner approves                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------ |
| `project:create:harness`  | Model profiles, tools, specialist capabilities and an Anchor test set                            |
| `project:create:chatflow` | Model profiles, approved connections and an Anchor test set                                      |
| `project:create:dashflow` | Explicit `HARNESS_REF` grants to published private backing Harnesses with verified saved queries |

For a Chatflow or Harness, have the **operator** supply a JSON array in `CUTTLELY_PROJECT_CREATORS_FILE` (absolute path to a protected, read-only server file) or `CUTTLELY_PROJECT_CREATORS` (inline JSON). Set only one. Each entry binds the workspace and key principal IDs to one kind, a dataset, evaluator IDs, a passing percentage from 1 to 100 and a list of reviewed Studio nodes with unique IDs. This is separate from the static Agentflow example. No running project is required.

For example, generate one entry with Node from the installed starter directory. This example assumes an approved local Ollama endpoint and model on the server. Review the endpoint and model first. Supply real IDs from the test workspace. `PRINCIPAL_ID` identifies the key record, never the bearer value. Set `KIND` to `HARNESS` or `CHATFLOW`.

```bash
umask 077
: "${WORKSPACE_ID:?}" "${PRINCIPAL_ID:?}" "${DATASET_ID:?}" "${EVALUATOR_ID:?}" "${KIND:?}"
export WORKSPACE_ID PRINCIPAL_ID DATASET_ID EVALUATOR_ID KIND
node <<'JS' > "$work/operator-approval.json"
const { WORKSPACE_ID, PRINCIPAL_ID, DATASET_ID, EVALUATOR_ID, KIND } = process.env
if (!['HARNESS', 'CHATFLOW'].includes(KIND)) throw Error('Select a canvas kind')
const example = require('./examples/' + KIND.toLowerCase() + '.json')
const nodes = example.nodes.filter(n => n.id === 'chatOllama_0')
if (nodes.length !== 1) throw Error('Check the installed model example')
console.log(JSON.stringify([{
    workspaceId: WORKSPACE_ID, principalId: PRINCIPAL_ID, kind: KIND,
    datasetId: DATASET_ID, evaluatorIds: [EVALUATOR_ID], threshold: 100, nodes
}]))
JS
```

Keep operator files outside the authoring repository. Combine entries into one array when approving multiple creators. Use only reviewed node configurations. For a provider connection, the operator uses a workspace credential reference in the profile. The agent receives a named binding. Never embed tokens in an example. Give all replicas the same policy. Changing a profile or test policy invalidates first-draft approval. Restore the original approval or review a new draft under a new policy.

A Dashflow needs the PostgreSQL Dashflows store and an approved data source. It does not need a pre-existing dashboard or a creator file. If starting from an empty workspace, first publish the backing Harness with a verified source through the separate approval process, then grant its reference to the dashboard creator.

### Start with an approved model or source

Provide `CUTTLELY_URL` and inject the matching creator's `CUTTLELY_API_KEY` through your secret manager. Keep responses private. In Bash, set `KIND` and pick a unique `PROJECT_NAME`. Use letters, digits, hyphens or underscores for a Harness name, starting with a letter and keeping it within 64 characters. Choose one starter below.

```bash
umask 077
r=$(mktemp -d)
remote=(--kind "${KIND:?}" --server "${CUTTLELY_URL:?}" --output json)
cuttlely project catalog "${remote[@]}" > "$r/catalog.json"
```

For a Harness or Chatflow, select an approved chat model's `example.id` from `data.nodes`. This creates a local, editable canvas.

```bash
cuttlely project init --kind "$KIND" --catalog "$r/catalog.json" \
  --profile chatOllama_0 --out candidate.json
```

For a Dashflow, select the exact Harness name and query key from `data.sources`. Use the actual parameter and column names in your catalog. This example starts with a table. Omit `--with` for a parameterless source with at most twelve columns, or select columns explicitly.

```bash
printf '%s\\n' '{"params":{"region":"AMER"},"scope":"AMER renewals","columns":["account","renewal_acv"]}' > "$r/settings.json"
cuttlely project init --kind DASHFLOW --catalog "$r/catalog.json" \
  --harness "${HARNESS_NAME:?}" --source "${QUERY_KEY:?}" --with "$r/settings.json" --out candidate.json
```

### Save and verify the first draft

Edit the JSON to fit the task. For example, add a second specialist, connect an approved tool, change a prompt or build several cards. Use the installed schemas and `project nodes` for the available ports. Preserve the profile IDs, named credential bindings and source hashes. Local validation checks structure. Server checks also enforce the current policy, dependencies and workspace grants.

```bash
cuttlely project validate candidate.json --kind "$KIND"
node -p 'require("node:crypto").randomUUID()' > "$r/request-id"
cuttlely project create "${remote[@]}" --name "${PROJECT_NAME:?}" --file candidate.json \
  --request-id "$(cat "$r/request-id")" > "$r/saved.json"
TARGET_ID=$(node -p 'require(process.argv[1]).data.id' "$r/saved.json")
target=("$TARGET_ID" "${remote[@]}")
cuttlely project test "${target[@]}" --receipt "$r/saved.json" --wait > "$r/check.json"
```

If a creation response is lost, repeat only the `project create` command using the same saved UUID, principal, name and unchanged file. A recovered receipt has `created: false` and the original ID. An edited, deleted or published draft, changed approval or revoked grant can prevent recovery. Do not issue a new request ID to bypass that refusal.

The first Anchor check evaluates the draft without a Live baseline. A dashboard check refreshes the approved data into a snapshot. Tests can execute tools and incur provider costs. Use safe fixtures. For a failed test [diagnose and repair the draft](#correct-an-error). For later edits use [plan and apply](#review-save-and-test) on its assigned ID. After approval, grant the exact target and any required references to an independent release key and [publish the checked revision](#publish-the-checked-version).

## Review a Query Lab contract in Git

Use matching 2.7 builds with scoped key enforcement on and a private Harness with drafts enabled, Publish instantly off and no pending import. The application store must use PostgreSQL or persistent SQLite. In Studio, enable Query Lab and semantic contracts. Use a dedicated scoped key with the exact private Harness grant, its required Harness references and **All resources** off. Ordinary canvas keys and browser sign-in do not grant this access.

| Task                 | Required operations                                       | Required workspace permissions                           |
| -------------------- | --------------------------------------------------------- | -------------------------------------------------------- |
| Export and compare   | `project:contract:read`                                   | `chatflows:view`, `chatflows:update`                     |
| Save a private draft | Both `project:contract:read` and `project:contract:write` | `chatflows:view`, `chatflows:update`, `chatflows:config` |

To remove relations, the writer also needs `project:contract:narrow` and `credentials:view`.

Have a secret manager supply `CUTTLELY_API_KEY`. Set `CUTTLELY_URL` and `TARGET_ID` to the approved origin and Harness UUID. Start in a private directory.

```bash
umask 077
target=("${TARGET_ID:?}" --kind HARNESS --server "${CUTTLELY_URL:?}")
cuttlely project contract-export "${target[@]}" --out contract.json
cp contract.json candidate.json
```

Edit `contract` in the candidate. Keep all target and revision fields unchanged. A missing draft exports as `null`. To start one, use a version 1 contract with an authorized `ownerId`, `schemaVersion` set to 1 and arrays for `terms`, `metrics` and `joins`. Optional `expectations` hold synthetic cases. Review metric expressions, filters, identifiers and examples before committing any file to a private repository. The export omits credentials, saved query text, execution records and approval metadata.

The `specialistScopes` list shows saved mappings from the current draft canvas, falling back to Live. With the separate narrowing grant, you may remove entries from an inherited binding’s `relations` in an existing managed draft. Keep at least one relation and preserve order. For example, change `["sales.orders", "sales.events"]` to `["sales.orders"]`. This invalidates affected query stamps and the previous publish check. Retest in Studio. Use Studio’s catalog preview for additions, manual scopes and connection splits.

```bash
git diff --no-index -- contract.json candidate.json
cuttlely project contract-diff "${target[@]}" --file candidate.json --output json > review.json
```

Git exits with status 1 for a difference. Inspect the changed sections in the receipt and the actual values in the local diff. Keep receipts outside Git. After authorization to save that exact file, use the same origin and target.

```bash
cuttlely project contract-apply "${target[@]}" --file candidate.json --receipt review.json
cuttlely project contract-export "${target[@]}" --out saved.json
```

Compare the saved contract with the candidate. On stale revisions, an edited file or an uncertain response, export and review again before retrying. Apply saves the contract draft and any authorized removals together. A scope edit returns a new canvas draft hash and revision token because the draft generation changed. Live content stays unchanged. Remove dependent metric and join references in the same file. These commands cannot run SQL, evaluate results, expand scope, approve or publish. Approval requires a signed-in person in Studio.

## Check and deploy an existing project

A coding agent can use the same three JSON formats against an approved target. Work on a private Chatflow or Harness with drafts enabled, or a team Dashflow without a public link. Ask the owner to select the target and its backing Harness references in [Configure CLI project access](../reference/access-keys.md#scoped-cli-projects). This workflow preserves the target’s existing access. Create the initial resources, connect tools and approve sources in Studio.

### Prepare the target once

-   Run matching server and CLI builds with scoped key enforcement on. Keep the author and checker active until publication. Give the release key its own principal and exact grants. Store keys in a secret manager.
-   For Chatflows and Harnesses, use the PostgreSQL application and version history stores. Enable drafts and publish checks. Choose the approved Anchor dataset, evaluators and passing threshold. Checks can run models and tools against both Live and the draft. Choose safe test inputs and bindings.
-   For a Harness, the owner configures the project gate through the authenticated Studio settings endpoint, `PUT /api/v1/flow-drafts/:chatflowId/settings`. Replace the example IDs below. The `projectOnly` flag scopes this gate to CLI checks. For Chatflows, use the normal Studio gate without that flag.
-   For Dashflows, use the application PostgreSQL store and an existing team dashboard with verified Harness sources. Start from its portable design. Keep the same source hashes, parameters and scope. Check runs a fresh snapshot. A layout alone has no data to check.

```json
{
    "publishInstantly": false,
    "publishGate": {
        "enabled": true,
        "projectOnly": true,
        "datasetId": "approved-dataset-id",
        "evaluatorIds": ["approved-evaluator-id"],
        "threshold": 100
    }
}
```

### Review, save and test

Set `KIND` to `CHATFLOW`, `HARNESS` or `DASHFLOW`. Set `TARGET_ID` to its UUID. Use the named credentials already approved for that target. Save your edited design as `candidate.json`. The following Bash commands assume a key with read, draft and check access. Use a private temporary directory for receipts.

```bash
umask 077
r=$(mktemp -d)
target=("${TARGET_ID:?}" --kind "${KIND:?}" --server "${CUTTLELY_URL:?}" --output json)
cuttlely project discover "${target[@]}" > "$r/choices.json"
cuttlely project validate candidate.json --kind "$KIND"
cuttlely project plan "${target[@]}" --file candidate.json > "$r/plan.json"
```

Discovery lists approved model names, credential display names and types, and available source columns and parameter types. It excludes secrets, SQL text and sample data. Compare the choices with your file. Inspect the local diff and plan. If a change is intended, set `LIVE_REVISION` and `DRAFT_HASH` from `data.liveRevision` and `data.draftHash`. Use `none` for a null draft hash.

```bash
cuttlely project apply "${target[@]}" --file candidate.json \
  --expect-live "${LIVE_REVISION:?}" --expect-draft "${DRAFT_HASH:?}" > "$r/saved.json"
cuttlely project test "${target[@]}" --receipt "$r/saved.json" --wait > "$r/check.json"
```

On a running receipt, use `project check` with the same checker and `--receipt "$r/check.json" --wait`. Write the new report to a different file. After an uncertain write, inspect `project state` before any retry. A new Live version, changed draft, changed test set or stale approval requires a new review.

### Correct an error

Keep a failed report even when the command exits nonzero. Run `cuttlely project diagnose "$r/check.json"` for case indices and suggested fixes. For a separate Harness execution, use its own run key with `project:trace` and `cuttlely project trace "${target[@]}" --run-id "$RUN_ID"`. Only the owning key can read a matching recorded Live run. The trace includes stage status, timings and tool names. Run history alone cannot authorize an edit.

For a repairable result, have the agent propose a small JSON Patch, review it and save it as `fix.json`. Use the exact original design and report.

```bash
cuttlely project repair candidate.json --report "$r/check.json" --patch fix.json --out corrected.json
cuttlely project diff candidate.json corrected.json
```

Repair writes a new validated local file. Repeat the plan, save and test steps for that file. A repair cannot grant a new tool, bind another credential or approve SQL. If a dependency failed, resolve the access or provider issue before running a new check.

### Publish the checked version

Review the score and any failed cases allowed by the owner’s threshold. Only after approval, switch to the separate release key and supply the passing receipt for the same server and target.

```bash
cuttlely project deploy "${target[@]}" --receipt "$r/check.json" > "$r/release.json"
```

The server rechecks the current grants, participants, dependencies and tested revisions. Verify the resulting Live revision with `project state` using read access. A Harness or Chatflow publication includes a recoverable version SHA. A Dashflow publication freezes the checked snapshot with its existing team audience. No command in this workflow creates a public link.

## Archive, restore and delete a dashboard

These commands apply to a team dashboard. They are the CLI path for the same archive, restore and permanent delete steps in [Dashflows](./dashflows.md). Archive remains the reversible retirement step. Permanent delete is allowed only after the dashboard is archived.

`project state` still returns only the live and draft hashes and still refuses an archived dashboard. Use `project lifecycle` to read the title, whether the dashboard is archived, and the numeric revision, including after a dashboard was archived in Studio.

```bash
cuttlely project lifecycle "${TARGET_ID:?}" --kind DASHFLOW --server "${CUTTLELY_URL:?}"
cuttlely project archive "${TARGET_ID:?}" --kind DASHFLOW --revision "${REVISION:?}" --server "${CUTTLELY_URL:?}"
cuttlely project restore "${TARGET_ID:?}" --kind DASHFLOW --revision "${REVISION:?}" --server "${CUTTLELY_URL:?}"
cuttlely project delete "${TARGET_ID:?}" --kind DASHFLOW --revision "${REVISION:?}" --yes --server "${CUTTLELY_URL:?}"
```

`--revision` is required on archive, restore and delete. Take the value from `project lifecycle`, or from the revision returned by the previous archive or restore. After a stale-revision refusal, run `project lifecycle` again and retry with the new revision.

`delete` requires `--yes`. Without it, the command changes nothing and exits nonzero with `Pass --yes to permanently delete this archived dashboard.` There is no interactive prompt. Deleting a dashboard that is not archived fails and tells you to archive it first. On success the command prints the dashboard id and `deleted: true`.

Archive and restore need `project:publish` with `chatflows:view`, `dashflows:design`, `dashflows:publish` and an exact grant for that dashboard. Delete needs the separate `project:delete` scope, the same dashboard permissions, and an exact grant. Publish, write or create grants do not imply delete. A browser sign-in CLI session cannot archive, restore or delete. See [Access keys](../reference/access-keys.md#scoped-cli-projects).

## Verify a private Agentflow separately

The remote write workflow accepts a raw `AGENTFLOW` canvas up to 64 KiB with a chat-message Start connected to a single static Direct Reply. Keep the template's IDs, handles and node metadata. Leave out tools, credentials, expressions, file references, schedules, webhooks, API overrides, analytics and chatbot settings, including post-processing. You'll import a private draft and ask Anchor to check every answer. After separate approval, a release principal can publish the exact checked draft on **the same server**.

## Prepare the test server

The instance operator and workspace administrator do this before the developer starts.

1. Use a backed-up test installation. Confirm scoped access-key enforcement is **On**. The default is **Off**, and `INBOUND_ACCESS_V2=on` overrides the setting for the whole instance. Follow the [operator rollout](./access-keys.md#1-prepare-enforcement-with-the-instance-operator) before enabling it.
2. Verify `DATABASE_TYPE=postgres` and active [PostgreSQL application storage](./postgres-side-stores.md), including version history. For a fresh installation use `CUTTLELY_APP_DATABASE_STORES=1`. Existing installations may need the storage upgrade. Keep `CUTTLELY_DRAFTS`, `CUTTLELY_PUBLISH_CHECK` and `CUTTLELY_VERSIONS` enabled. Leave **Publish instantly** off. Keep check requests on one server process because running checks live in memory.
3. In the target workspace, prepare a synthetic [dataset and evaluator](./evaluations.md). Use two rows with inputs `Hello` and `Can you help?`. Set both expected answers and the single **Text → Starts With** evaluator value to `Thanks for contacting support.` including the period. The gate requires 100% and compares the full reply exactly. A suffix, case change, missing answer, error, clipped row or skipped question fails verification. Keep inputs unpadded, at most 2,000 characters, answers at most 4,000 characters, and the row count within [the server limit](../reference/versioning-settings.md#publish-check-limits).
4. In **Access Keys → Create Key → What will this key do?**, select **Create private Agentflows with the CLI**. Start without a flow grant. Review the permissions below, select **Add** and store the one-time secret in a secret manager. Give the operator the displayed **Principal ID**. The operator needs only IDs for the next step.
5. Set `CUTTLELY_CLI_CREATORS` in the server process environment to a JSON array. Replace the four placeholders with the approved workspace, creator principal, dataset and evaluator IDs. Use one entry per workspace and principal pair. Apply the environment change before starting the exercise.

```json
[
    {
        "workspaceId": "WORKSPACE_ID",
        "principalId": "CREATOR_PRINCIPAL_ID",
        "datasetId": "DATASET_ID",
        "evaluatorId": "EVALUATOR_ID"
    }
]
```

### Review the key permissions

Keep **All resources** off. Each key needs its operations, the corresponding workspace permissions and an exact Agentflow grant. Creation adds the new grant to the creator automatically. The key owner's current access is also checked.

| Purpose                                   | Operations                                                      | Workspace permissions                                                                           |
| ----------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Creator, including authoring and checking | Exactly `flow:create`, `api:read`, `draft:write`, `draft:check` | `agentflows:create`, `agentflows:view`, `agentflows:update`, `datasets:view`, `evaluators:view` |
| Read the plan, canvas and versions        | `api:read`                                                      | `agentflows:view`                                                                               |
| Save an existing draft                    | `draft:write`                                                   | `agentflows:update`                                                                             |
| Start, read and stop an owned check       | `draft:check`                                                   | `agentflows:view`, `agentflows:update`, `datasets:view`, `evaluators:view`                      |
| Separate release principal                | `draft:publish`, optionally `api:read`                          | `agentflows:update`, plus `agentflows:view` for reads                                           |
| Call the published flow                   | `predict`                                                       | `agentflows:view`                                                                               |

For this exercise the creator also handles the read, save and check steps. Keep its grant, operator approval, test inputs and an active credential in place through first publication. The release principal must differ from the creator, current draft author and tester. Key rotation alone does not change the principal.

## Start with an empty repository

Use the Bash session from the installation step, Git and jq. Set `CUTTLELY_URL` to the selected HTTPS origin, with no path or query. HTTP is allowed only on loopback. Keep the same shell and origin for the exercise. Disable command tracing and inject only the current step's secret as `CUTTLELY_API_KEY`. Keep keys out of Git, flags, URLs and logs.

```bash
: "${CUTTLELY_URL:?}"
git init "$work/greeting"
cd "$work/greeting"
cuttlely capabilities
cuttlely flow init --kind AGENTFLOW --out flow.json
node --input-type=module <<'NODE'
import { readFileSync, writeFileSync } from 'node:fs'
const canvas = JSON.parse(readFileSync('flow.json', 'utf8'))
const reply = canvas.nodes.find(node => node.data.name === 'directReplyAgentflow')
reply.data.inputs.directReplyMessage = 'Thanks for contacting support.'
writeFileSync('flow.json', JSON.stringify(canvas, null, 2) + '\n')
NODE
cuttlely flow validate flow.json
git add flow.json
git diff --cached
```

These steps are offline. Review the diff before committing. `cuttlely agent-guide` prints the packaged instructions for a coding agent. `capabilities` describes the installed client. `doctor` checks connectivity and the current key. Access to a specific flow is checked on each request.

## Import a private draft

Inject the **creator key**. Pick a name unused in this workspace. Generate and retain one request UUID **before** sending the request. Store receipts outside Git. In CI, preserve them in protected job storage across retries.

```bash
cuttlely doctor --server "$CUTTLELY_URL"
node -p "require('node:crypto').randomUUID()" > "$work/request-id"
REQUEST_ID=$(cat "$work/request-id")
cuttlely flow import flow.json --kind AGENTFLOW --name support-greeting \
  --request-id "$REQUEST_ID" --server "$CUTTLELY_URL" --output json > "$work/import.json"
FLOW_ID=$(jq -er '.data.flowId' "$work/import.json")
printf 'Review Agentflow %s\n' "$FLOW_ID"
```

Import creates an unpublished target and its draft. Live cannot run yet. Pull a separate copy to compare the full canvas, including layout. For an optional Studio check, open that ID without saving and confirm the two nodes, reply and [passing test set](./evaluations.md#set-the-pass-mark-and-turn-on-the-gate).

```bash
cuttlely flow pull "$FLOW_ID" --draft --out "$work/draft.json" --server "$CUTTLELY_URL"
diff -u <(jq -S . flow.json) <(jq -S . "$work/draft.json")
cuttlely flow validate flow.json --remote --flow "$FLOW_ID" --server "$CUTTLELY_URL"
cuttlely flow plan "$FLOW_ID" --file flow.json --server "$CUTTLELY_URL" --output json > "$work/plan.json"
jq -e '.ok and .data.source == "draft" and .data.changed == false' "$work/plan.json"
```

### If you start with an empty target or edit an existing flow

As an alternative to import, `cuttlely flow create --kind AGENTFLOW --name support-greeting --request-id "$REQUEST_ID" --server "$CUTTLELY_URL" --output json` reserves an empty target. Use its `data.flowId`. For an existing private Agentflow, obtain its exact ID and confirm its saved gate with the owner.

Run `flow plan` as above and review `data.changes`. When a change is intended, save it with `cuttlely flow apply "$FLOW_ID" --file flow.json --server "$CUTTLELY_URL" --expect-live "$LIVE_REVISION" --expect-draft "$DRAFT_HASH"`. Use the plan's `data.liveRevision` and `data.draftHash`, substituting the literal `none` only for a null draft hash. The revision covers both Live and draft state. **Plan again after saving** and confirm the saved draft matches before testing. A Studio save changes the author. Verified publication requires a draft written by an authorized CLI principal.

## Verify the saved draft

Use the creator key for the check. Before first publication, Anchor runs only the draft against the approved dataset. Later checks also run Live. Neither needs prior traffic. A failed check, stale revision or missing final confirmation must stop the job.

```bash
LIVE_REVISION=$(jq -er '.data.liveRevision' "$work/plan.json")
DRAFT_HASH=$(jq -er '.data.draftHash' "$work/plan.json")
cuttlely test --flow "$FLOW_ID" --server "$CUTTLELY_URL" --gate \
  --expect-live "$LIVE_REVISION" --expect-draft "$DRAFT_HASH" --output json > "$work/test.json"
jq -e '.ok and .data.verdict == "passed" and .data.total == 2 and .data.passed == 2' "$work/test.json"
CHECK_ID=$(jq -er '.data.checkId' "$work/test.json")
unset CUTTLELY_API_KEY
```

Review the check ID, flow ID and both revisions with the release approver. Keep those exact values. A later check supersedes this result. The existing [`cuttlely check` CI guide](./ci-gate.md) covers a separate legacy workflow.

## Publish only after approval

An authorized key manager selects **Publish verified Agentflows with the CLI** in **Create Key**, then grants only this Agentflow. Inject that **release key**. The following command changes Live and records a version. `flow publish ID` performs the same operation as `deploy --flow ID`. Run one command once.

```bash
cuttlely deploy --flow "$FLOW_ID" --server "$CUTTLELY_URL" \
  --expect-live "$LIVE_REVISION" --expect-draft "$DRAFT_HASH" \
  --check-id "$CHECK_ID" --output json > "$work/release.json"
jq -e --arg hash "$DRAFT_HASH" '.ok and .data.liveChanged and .data.publishedHash == $hash' "$work/release.json"
VERSION=$(jq -er '.data.version' "$work/release.json")
unset CUTTLELY_API_KEY
```

The flow stays private. The server stores the Live change, cleared draft and version together. Inject a **read key** such as the creator key. Verify that the returned version is Live and appears as a published entry in [version history](./versioning.md).

```bash
cuttlely flow versions "$FLOW_ID" --server "$CUTTLELY_URL" --output json |
  jq -e --arg sha "$VERSION" '.ok and .data.liveSha == $sha and
    any(.data.versions[]; .sha == $sha and .kind == "publish" and .published == true)'
unset CUTTLELY_API_KEY
```

For the final smoke test, select **Call one chatflow/agentflow** for this exact ID and inject the **prediction key**. Confirm the actual Live reply.

```bash
cuttlely run "$FLOW_ID" --server "$CUTTLELY_URL" --input "Hello" --output json |
  jq -e '.ok and .data.text == "Thanks for contacting support."'
unset CUTTLELY_API_KEY
```

## Recover safely

-   **Lost creation response.** Repeat only the identical create or import with the saved request ID, original inputs and same principal. Do not regenerate the UUID. A changed target or policy can prevent recovery. A deleted target's request ID stays reserved.
-   **Conflict or failed test.** Inspect the current draft and gate. Review changes, plan again and retest the intended revision. If the original creation policy changed before first publication, involve the operator. A new check alone cannot restore that approval.
-   **Lost publication response.** Check Live and history before taking any further action. A matching version alone cannot identify the publishing request. If `historyRefreshPending` is true, publication committed and the local history cache needs attention. Do not resend the write.
-   **403 or 404.** Confirm the server build, workspace, effective enforcement, exact grant and current key-owner permissions with the administrator. A hidden resource can return 404. Never substitute a legacy key or a workspace-wide grant.
