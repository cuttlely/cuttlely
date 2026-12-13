# CHROMATA — Execute

Scalable Native Agent Harness. Where intelligence comes alive.

CHROMATA is part of CUTTLELY, the Native Agentic Application Platform. Its visual personality is **Adaptive, powerful**.

## Cuttlely 2.1

Execute agent teams with a native harness for coordinated specialists, tools and context. Cuttlely 2.0.0 and later use CHROMATA. Cuttlely 1.8.0 and earlier use the Hermes Agent Runtime in the [cuttlely-hermes](https://github.com/cuttlely/cuttlely-hermes) repository.

## What this domain brings

An agent team combines a lead with specialists that have their own instructions, models, tools and knowledge. Inspect who did the work, what each step used and how the answer reached your application. CHROMATA provides the native execution path for coordinated agent teams.

## Execution modes

**Router Mode.** Intelligent planning. Controlled execution. The runtime coordinates structured steps, dependencies and result delivery. Eligible direct tool and Pin First paths can skip model calls. Protected output delivery can skip another generative rewrite.

**Agent Mode.** Autonomous reasoning. Dynamic execution. The chief can delegate through the roster and decide what to do after each observation.

[Compare the execution modes](../reference/chromata-architecture.md#execution-modes) · [Choose a mode on the named runs API](../how-to/harness-agent-mode.md)

## Capability highlights

### Give each specialist a job

**Available today.** Choose a model, tools, playbooks and data for each role. The lead assigns a self-contained task instead of handing every specialist the entire conversation.

[Implementation guide](../how-to/harnesses.md).

### Choose an execution mode

**Available today.** Router mode sends tasks to selected specialists. In agent mode the chief can delegate directly while working through the request.

[Implementation guide](../how-to/harness-agent-mode.md).

### Keep context focused

**Available today.** Use per-role tasks, on-demand playbooks and paged data results so each model sees what its current job needs.

[Implementation guide](../how-to/context-and-tokens.md).

### See the run as it happens

**Available today.** Run cards show specialist progress, tool activity, timings and token usage. Inspect the completed trace and earlier runs when an answer needs investigation.

[Implementation guide](../how-to/harnesses.md#read-the-run-card).

### Connect applications and schedules

**Available today.** Call a published team through the API or a chatflow, start an asynchronous run when needed, and schedule recurring work with the appropriate permissions.

[Implementation guide](../how-to/harnesses.md#run-it-from-your-app-with-an-api-key).

### Upgrade from Hermes 1.8 and earlier

**Upgrade guidance.** Cuttlely 2.0.0 and later use CHROMATA. Cuttlely 1.8.0 and earlier use the Hermes Agent Runtime in the [cuttlely-hermes](https://github.com/cuttlely/cuttlely-hermes) repository. The compatibility guide covers checks and rollback for that move.

[Implementation guide](../reference/kraken-native-runtime.md).

## Watch demonstrations

Follow specialist coordination, data-backed answers and application integration. The compatibility guide is for installations moving from the Hermes runtime in 1.8.0 and earlier.

-   [Watch an agent team answer from data](https://cuttlely.com/learn/#watch-harnesses) — Harness Prime routes a bakery question to an analyst using the selected database tables.

-   [One complaint, three specialists](https://cuttlely.com/learn/#watch-customer-care) — Customer, operations and policy specialists investigate a late order and produce a decision, reply, actions and evidence.

-   [Call a team from IBM watsonx Orchestrate](https://cuttlely.com/learn/#watch-orchestrate) — An external application delegates an order question to a published Cuttlely flow.

## Start with a tutorial

### Follow one question through an agent team

You need: A model key and the built-in customer care demo, which uses made-up data.

1. Open Try the demo and ask the late-order starter question.
2. Watch the lead assign customer and operations work, then request the policy check.
3. Inspect each specialist’s tools, sources and final answer before adapting the team to your application.

[Complete tutorial](../how-to/try-the-demo.md).

## More tutorials

-   [Configure an agent team](../how-to/harnesses.md) — Build roles and inspect their runs.

-   [Run the chief in agent mode](../how-to/harness-agent-mode.md) — Use direct specialist delegation and review its limits.

-   [Tune a saved team](../how-to/tune-agent-team.md) — Choose answer modes, source access and appropriate run budgets.

-   [Control context and tokens](../how-to/context-and-tokens.md) — Understand specialist tasks, paging and per-run usage.

-   [Connect IBM watsonx Orchestrate](../how-to/orchestrate.md) — Call a published flow from an external agent.

-   [Trace application runs](../how-to/observability.md) — Configure opt-in traces and inspect execution spans.

## Connected by design

Execute teams designed in STUDIO, use ANCHOR evidence where the application needs it, and serve GRASP experiences on self-hosted infrastructure or with the optional SQWD managed infrastructure direction.

Choose the domains your application needs. The five actions do not prescribe an execution sequence.

[Platform overview](../reference/brand-architecture.md) · [All implementation guides](../README.md) · [Videos and tutorials](https://cuttlely.com/learn/)

**United by Cuttlely.**
