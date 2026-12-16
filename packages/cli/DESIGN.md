# Developer CLI contract review

Implementation baseline for 2.4.0, reviewed against Cuttlely 2.3.1 at `91f6c255` and the [self-host and demo handoff](../../.projects/cuttlely/STATUS.md#self-host-and-starter-acceptance-for-developer-cli-work) at `bdebbf36`. The local launcher and legacy check suite passed 49 tests on both Node 20.20.2 and 24.15.0. The original tarball had the binary, three library modules, license, package manifest and README. Keep the dependency-free ESM package, port 43117, matching image and existing check exit codes.

## Client boundary

The CLI calls the same server as Studio. It owns transport, output and local canvas files. The server owns policy, authorization, state, verification and execution. There is no workspace scan, second execution engine or stored account profile.

| Under `/api/v1`                                  | Wire contract and checks                                                                                                                                                                                                                                           |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET `/ping`, `/version`, `/verify/apikey`        | Plain pong, JSON version, JSON string OK. Verify only the bearer. A successful doctor check says nothing about resource grants.                                                                                                                                    |
| GET `/chatflows/:id`, `/flow-versions/:id`       | Exact resource, view permission and api:read. Item includes serialized flowData. Project safe metadata for inspection. History includes enabled, versions, liveSha and lastPublished.                                                                              |
| POST `/prediction/:id`                           | question, optional chatId, streaming boolean. Requires predict and stream for SSE. Enforce referenced harness grants. Accept JSON or a framed event stream. Fail on an error or missing end. Direct Harness answers also carry harness.final and harness.recorded. |
| POST `/harnesses/:name/runs/async`               | question, optional chatId. Requires harness:run and the saved canvas grant. A 202 yields runId, never proof of completion.                                                                                                                                         |
| GET `/harnesses/:name/runs/:runId` and `/result` | Requires harness:read and run ownership. Status carries id. Result carries runId, finished and result. Use local path construction. Preserve terminal failure and partial states.                                                                                  |
| GET `/flow-drafts/:id`                           | Read the saved draft's serialized canvas. Preserve layout, handles and IDs. Fail on a missing draft or unresolved credential reference.                                                                                                                            |
| Draft, check and publish                         | Scoped keys use dedicated Agentflow operations for draft changes, verification and publication. The legacy check stays separate.                                                                                                                                   |

See [access policy](../server/src/services/accessKeys/routes.ts), [draft controller](../server/src/controllers/flow-drafts/index.ts), [Anchor](../server/src/services/flow-check/index.ts), [version history](../versioning/src/index.ts) and [Studio](../ui/src/api/flowDrafts.js). Rehearse the item and execution routes with scoped credentials on an isolated server. Keep one Node CI matrix and the existing release qualification.

## Offline project boundary

`project` operates on Studio JSON without a runtime dependency. Chatflow and Harness share classic node metadata, typed handles and instance references. Dashflow supports native definitions, layout templates and layouts bound to a Harness. The catalog provides examples from the packaged node definitions. Schema checks and local graph validation cannot establish component installation, model availability, authorization or query results. Verify those in Studio.

`project pull` reads an explicitly granted Chatflow or Harness through the two existing GET routes above. It accepts a canvas UUID, explicit server and optional saved draft. Opaque credential IDs require an operator-provided local map to unique display names and credential types. `project portable` applies the same transformation offline. Neither command fetches credential values.

## Scoped projects

`project catalog` reads the creator's allowed profiles or tested sources before a target exists. `project init --catalog` uses one explicit selection offline. The server rechecks operator policy and dependencies on creation. `project create` sends one POST with the caller's stable request UUID. A matching response binds the local definition digest, the new ID and the initial revisions. Both initial and recovered receipts can start a check. The creator key has no publication scope.

`project discover` returns named connections, installed model choices and tested source metadata for the exact private target. Operational traces select only owned, canvas-bound Live Harness runs. `project diagnose` turns fixed codes into local guidance. `project repair` requires matching input evidence, a constrained patch and an unused output path. The local digest identifies the portable file. Only the server can establish publication evidence.

The [project routes](../server/src/routes/flow-drafts/projects.ts) require explicit operation and target grants. The server validates the submitted Studio design against the Live authority and binds its named credentials. It rechecks contributors under lock before accepting a separate publication key. Chatflows and Harnesses use an approved Anchor gate and PostgreSQL history. Team Dashflows retain approved Harness bindings and publish a checked snapshot on the application PostgreSQL store. Existing project deployment and new Agentflow creation use separate policies and evidence. See the [rehearsal](../../docs/how-to/developer-cli.md#check-and-deploy-an-existing-project).

## Agentflow write boundary

The remote authoring contract covers the deterministic AGENTFLOW Start to Direct Reply from the [upgrade fixture](../../scripts/upgrade-fixture.mjs). Keep Chatflow, Harness and Dashflow outside this write path.

-   Require a named, nonlegacy scoped principal, explicit server and target, exact workspace grants, current RBAC and quotas at admission and commit. Fail closed with enforcement disabled or in shadow mode. Give creator, draft author, tester, publisher and runtime principals separate authority. A new resource grant activates other existing scopes, so prohibit wildcard grants and unsafe combinations for creation.
-   Validate exact node types, inputs, edges and resources server-side, including credential type and workspace. Reject runtime overrides, embedded secrets, indirect execution and unrecognized settings. Never use a plan file as authority.
-   Require a server-issued Live generation and draft generation under one lock. Existing content hashes and missing-draft checks do not protect against delete and recreate. Reject stale edits including intervening Studio saves. Log actor, resource, revision and outcome without content.
-   Bind the current passing Anchor receipt to this draft, Live base, credential, gate, dataset and policy generations. Require complete case coverage and zero execution or grading errors. Recheck on dispatch and deployment. Prevent cross-owner access to checks. Keep legacy check behavior separate.
-   Create private targets with idempotency scoped to actor, workspace, operation and request digest. Commit grants, policy, receipt and initial draft atomically. Refuse changed retries. Block every execution transport until first verified publication.
-   Use one guarded publication operation for publish and deploy. Current history writes follow Live saves. Require a durable recoverable history commit before making a new version executable. Test races, revocation, failure injection and replay before enabling publication. Never substitute a generic Live update.

These are implementation requirements, not permission grants. Local development does not authorize releasing or changing a running installation.
