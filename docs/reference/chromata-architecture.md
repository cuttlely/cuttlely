# Chromata architecture and deployment boundary

Chromata is the native execution foundation for agent workloads in Cuttlely 2.0.0 and later. Cuttlely 1.8.0 and earlier use the Hermes Agent Runtime, maintained in the [cuttlely-hermes](https://github.com/cuttlely/cuttlely-hermes) repository. Studio can author harnesses, Cuttlely Anchor supplies configured evidence controls, and Grasp consumes analytical outputs. These product domains describe how the platform is used. A published application can use the execution API without exposing the Studio interface, and self-hosted deployments can operate independently of SQWD.

## Supported application boundary

The Cuttlely server admits callers and resolves published harnesses. The harness resolves the configured model, assembles turn context and delegates work to authorized specialists and tools. An application can use named runs, prediction on published canvases, supported streaming, asynchronous results, schedules or a published flow exposed over MCP. See the [Cuttlely API guide](../api.md) for payloads, ownership, events and authentication.

## Execution modes

**Let models reason. Let software orchestrate. Let evidence establish the facts.**

Set the harness default on the Harness Prime card. Older harnesses without a saved selection default to Router Mode. Named runs can override the default with `"mode": "router"` or `"mode": "agent"` on `POST /api/v1/harnesses/:name/runs` and `POST /api/v1/harnesses/:name/runs/async`. [Agent Mode request examples and limits](../how-to/harness-agent-mode.md).

| Mode        | Execution lifecycle                                                                                                                                                                           | Workloads                                                                                      |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Router Mode | A model can select specialists, tasks and dependencies. The runtime starts independent steps together, waits before starting dependent steps and applies scoped context and bounded handoffs. | Repeatable workflows and analytics with an inspectable execution structure.                    |
| Agent Mode  | The chief reasons, optionally delegates through the roster, observes results and chooses whether to continue. Applicable trusted output contracts can control final delivery.                 | Research and open-ended tasks where the next action depends on the answer to the previous one. |

Router Mode can skip model calls on specific paths:

-   A compatible single-tool harness can bypass model routing and final synthesis. If execution requires model-filled tool arguments, it still calls a model. The measured Calculator shortcut used zero model calls.
-   A lone specialist normally skips routing. A matching, eligible **Pin First** rule executes a tested query and renders its rows without a specialist model or chief handoff. **Answer Direct** can skip a chief rewrite after an eligible specialist step. See [specialist execution and handoff](../how-to/harnesses.md#read-the-run-card).
-   [Trusted output contracts](./trusted-outputs.md) can render verified source fields and files without a generative rewrite. Model-based tool selection and bounded interpretation may still run. Interpretation takes precedence over the Pin First model-free shortcut.

The runtime controls scheduling. Model planning, specialist reasoning and synthesis can still influence the answer. The [published runtime measurements](./kraken-native-runtime.md#concurrency-acceptance-for-a-release) compare native execution with the previous bundled runtime.

## Runtime and deployment requirements

<a id="runtime-dependencies-and-standalone-readiness"></a>

| Concern                    | Current implementation boundary                                                                                                                                                                                           |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity and configuration | Cuttlely resolves workspace access, caller permissions, published team definitions, runtime settings and credentials.                                                                                                     |
| Models and tools           | The harness uses configured model bindings and the Cuttlely tool registry, with native execution for supported assignments. Check the compatibility guide before upgrading an existing team.                              |
| Context and memory         | Specialist tasks, playbooks and conversation state support scoped work and follow-up turns. The installation and caller ownership define the persistence boundary.                                                        |
| Workers                    | The Cuttlely API coordinates eligible background work with configured external workers. Direct predictions run in the API process.                                                                                        |
| Durable state and files    | Supported PostgreSQL deployments preserve eligible state. Artifact handling uses configured Cuttlely storage and caller permissions. Recovery requires the matching installation key and supported storage configuration. |
| Distribution               | Applications use the Cuttlely API to call published harnesses on the Cuttlely server.                                                                                                                                     |

Follow the [native compatibility guide](./kraken-native-runtime.md) for assignment coverage, supported storage, rehearsal and rollback. See [performance methodology](./kraken-native-runtime.md#concurrency-acceptance-for-a-release) for matched workload tests, and [upgrade guidance](../upgrading.md) for prerequisites. The native runtime code retains applicable notices. [Upstream credits](../../CREDITS.md) document the projects Cuttlely builds on.
