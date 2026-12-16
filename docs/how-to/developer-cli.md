# Build and verify a private Agentflow from an empty Git repository

**Feature-branch preview.** Use a CLI tarball and a test server built from the same reviewed branch revision. Treat these commands as unreleased. An existing 2.3.x installation may report the same version without supporting the preview routes.

You'll write one Studio canvas, import it as a private draft and ask Anchor to check every answer. After separate approval, a release principal can publish the exact checked draft on **the same server**. You'll then verify its history and call Live. No local Docker or model credential is needed for this example.

The preview accepts a raw `AGENTFLOW` canvas up to 64 KiB with a chat-message Start connected to a single static Direct Reply. Keep the template's IDs, handles and node metadata. Leave out tools, credentials, expressions, file references, schedules, webhooks, API overrides, analytics and chatbot settings, including post-processing. Existing Harnesses can run separately. Harness and Chatflow authoring are outside this walkthrough.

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

Use Bash, Git, jq and Node.js 20 or newer. A maintainer can run `npm pack --ignore-scripts` from the reviewed branch’s `packages/cli` directory to supply the tarball. Set `CLI_TARBALL` to the absolute path of the approved package and `CUTTLELY_URL` to the selected HTTPS origin, with no path or query. HTTP is allowed only on loopback. Keep the same shell and origin for the exercise. Disable command tracing and inject only the current step's secret as `CUTTLELY_API_KEY`. Keep keys out of Git, flags, URLs and logs.

```bash
set -euo pipefail
umask 077
: "${CLI_TARBALL:?}" "${CUTTLELY_URL:?}"
work=$(mktemp -d)
npm install --prefix "$work/tools" --offline --ignore-scripts --no-audit "$CLI_TARBALL"
export PATH="$work/tools/node_modules/.bin:$PATH"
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
