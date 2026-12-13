# SQWD — Scale

Managed Agent Infrastructure. Where intelligence reaches its full operational potential.

SQWD is part of CUTTLELY, the Native Agentic Application Platform. Its visual personality is **Reliable, distributed**.

## Cuttlely 2.0

SQWD is the optional managed infrastructure direction. The deployment guides cover self-hosting. Managed service availability and commercial terms are pending confirmation.

## What this domain brings

Bring deployment, durable state, scoped access, observability and recovery together under infrastructure you control. Govern service changes through the designated operator and plan how applications continue through upgrades and replacement.

## Capability highlights

### Choose how to run the platform

**Available today.** Use the packaged Docker installation, a Render deployment or a source checkout. Follow the requirements for the selected host and storage mode.

[Implementation guide](../how-to/docker.md).

### Keep committed state durable

**Available today.** Supported PostgreSQL storage can recover committed application and runtime data after disk replacement. Preserve the original installation key and follow the verified migration procedure.

[Implementation guide](../how-to/postgres-side-stores.md).

### Operate services deliberately

**Available today.** A designated instance operator controls service-wide settings, connection tests and restart or recovery actions. Tenant roles remain separate from service authority.

[Implementation guide](../how-to/instance-operator.md).

### Protect application access

**Available today.** Keep teams, resource permissions and inbound keys scoped. Review enforcement rollout, quotas and replica requirements before enabling stricter admission.

[Implementation guide](../how-to/access-keys.md).

### Observe and diagnose runs

> **Available after 2.1.0 (on `main`; not in a tagged release yet).**

**Available today.** Use documented health probes, runtime status and optional traces. The internal Server Metrics dashboard brings together serving traffic, usage and question history for the instance operator. Configure a collector deliberately and decide whether conversation content belongs in traces.

[Implementation guide](../how-to/observability.md).

### Coordinate operational growth

**Operational guidance.** Coordinate deployment, access policies, observability and recovery as applications grow. Use the deployment and operator guides to manage the infrastructure your applications depend on.

[Implementation guide](./sqwd.md).

## Watch demonstrations

Explore the application-delivery and integration workloads your infrastructure serves. Pair these recordings with the deployment, operator and recovery tutorials to plan a dependable installation.

-   [Share and embed an application](https://cuttlely.com/learn/#watch-share-and-embed) — Open a shared chat and an embedded widget, then inspect a returned answer table.

-   [Call a team from IBM watsonx Orchestrate](https://cuttlely.com/learn/#watch-orchestrate) — An external application delegates an order question to a published Cuttlely flow.

## Start with a tutorial

### Start a self-operated installation and plan recovery

You need: A supported Docker host, a model credential and access to the host logs for initial setup.

1. Start the packaged installation and create the first account through its setup flow.
2. Follow the instance-operator guide before changing service-wide settings, then configure the intended database and file storage.
3. Back up the installation key and required state, inspect health, and rehearse recovery before depending on the deployment.

[Complete tutorial](../how-to/docker.md).

## More tutorials

-   [Install with Docker](../how-to/docker.md) — Start the packaged service and understand volumes and upgrades.

-   [Deploy on Render](../how-to/render.md) — Configure the hosted installation and PostgreSQL connection.

-   [Onboard an instance operator](../how-to/instance-operator.md) — Establish service administration and retain a recovery route.

-   [Choose durable storage and verify recovery](../how-to/postgres-side-stores.md) — Migrate supported stores and rehearse an empty-disk replacement.

-   [Run behind a reverse proxy](../how-to/reverse-proxy.md) — Configure streaming, timeouts and health probes.

-   [Set up run observability](../how-to/observability.md) — Send opt-in traces through a collector you control.

## Connected by design

Provide infrastructure for the domains an application composes, from STUDIO development and CHROMATA execution to ANCHOR verification and GRASP insight.

Choose the domains your application needs. The five actions do not prescribe an execution sequence.

[Platform overview](../reference/brand-architecture.md) · [All implementation guides](../README.md) · [Videos and tutorials](https://cuttlely.com/learn/)

**United by Cuttlely.**
