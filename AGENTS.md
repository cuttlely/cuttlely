# Agent instructions for Cuttlely

The Cuttlely 2.0 messaging follows the [canonical brand architecture](./docs/reference/brand-architecture.md): CUTTLELY is the Native Agentic Application Platform powered by CHROMATA, the Scalable Native Agent Harness. CUTTLELY unites STUDIO, CHROMATA, ANCHOR, GRASP and SQWD. Preserve the official identities, actions and taglines. Use `website/src/data/brands.mjs` for shared website definitions and `brand-artwork.mjs` for existing mascot assets. Keep lifecycle capabilities composable and use the approved Cuttlely 2.0 launch messaging. Preserve feature-specific availability and operating limits, including Experimental BETA flags. The reference includes the visual and messaging rollout checklist.

Cuttlely 2.7.3 is the version described in the [release guide](./docs/releases.md). Agent teams (harnesses) serve applications through the API and people through chat. They use ETL pipelines, chatflows and agentflows. Dashflows is on by default. Administrators manage it under Server Settings → Advanced, and an existing explicit off setting stays off. Agent teams run through CHROMATA. Package names follow [ARCHITECTURE.md](./ARCHITECTURE.md). Path, environment variable and data names stay stable. See [CREDITS.md](./CREDITS.md), [NOTICE](./NOTICE) and [LICENSE.md](./LICENSE.md).

## Before any work

For runtime work, confirm the exact Cuttlely version in the checkout or deployment. Cuttlely 1.x maintenance releases use the Hermes Agent Runtime in the separate `cuttlely/cuttlely-hermes` repository. Cuttlely 2.0.0 and later use the CHROMATA native runtime. Use the matching configuration, diagnostics, and tests.

1. Read [README.md](./README.md), [CONTRIBUTING.md](./CONTRIBUTING.md), and [SECURITY.md](./SECURITY.md).
2. Read [`.projects/cuttlely/README.md`](./.projects/cuttlely/README.md) and [`.projects/cuttlely/STATUS.md`](./.projects/cuttlely/STATUS.md). Those are the project notes: where the work stands, the plan, open questions, settled decisions, and the runbook. A new person runs the `take-over` skill to continue from them. If a checkout is missing the directory, follow this file, the README, and CONTRIBUTING.md, and do not invent a replacement.
3. Use the Node version in `.nvmrc` and run `pnpm install --frozen-lockfile` once. For harness changes, run `pnpm harness:check` before and after.

The 1.7.0 security-exception upgrade requires [upgrade warnings](./docs/upgrading.md), backups and [operator onboarding/recovery](./docs/how-to/instance-operator.md). Only the designated operator changes service settings; proof comes from the hosting dashboard or Docker/Compose logs. Enforcement remains default Off. Release preparation is separate from publication and activation.

## First change on Native

Confirm the repository, branch, source version and dirty files. Fetch the current base, check for overlapping work and create a topic branch. Preserve unrelated edits. Add a regression that fails on the old behavior and run it before the [merge checks](./CONTRIBUTING.md#verify-before-a-pull-request). Use synthetic fixtures and disposable services. The pinned legacy writer is an upgrade fixture only.

Check the exact commit and the merge result. A draft, cancelled run, partial report or older head provides insufficient evidence. Report the commit, commands, actual outcomes, skips and unresolved risks. Keep merge, release, deployment and customer acceptance separate. Never change production, permissions or branch rules as part of verification.

## Authoring Studio JSON

For interactive CLI work, see [workspace sign-in](./docs/how-to/connect-cli.md). If the CLI and server support login, the user approves specific projects in Studio. Confirm scope with `cuttlely whoami`. Never ask for a pairing code, browser session or key in chat. Keep separate scoped keys for automation and publishing.

Use the [CLI agent guide](./packages/cli/AGENTS.md) and the matching schema for [Chatflows](./packages/cli/schemas/chatflow.schema.json), [Harnesses](./packages/cli/schemas/harness.schema.json) or [Dashflows](./packages/cli/schemas/dashflow.schema.json). Run `cuttlely project setup --out DIR` to copy a matching guide, schemas and examples into a new project. Check available ports with `project nodes` and run `project validate FILE` after edits. To [create a new target](./docs/how-to/developer-cli.md#create-a-project-from-scratch), use a dedicated kind-specific creator key. Select approved components with `project catalog`, generate editable JSON with `project init --catalog`, and save a private draft with `project create`. Persist the request UUID before writing. A lost response permits only an identical retry. Pass the creation receipt to `project test`. For an approved existing target, follow the [scoped project workflow](./docs/how-to/developer-cli.md#check-and-deploy-an-existing-project). Use `project discover` and `project plan` before writing. Diagnose failures from the matching receipt, review any local repair and test the new revision. Deployment requires explicit approval and a separate key.

## While working

-   Inbound API/SDK authorization changes follow [Access keys](./docs/reference/access-keys.md). Keep provider credentials and public share transports separate. New principals grant nothing; run the access-key execution fixtures and route tests alongside the full verification gate. Rollout defaults to `INBOUND_ACCESS_V2=off`.

-   Use Node 24. Run focused tests and `pnpm verify --quick` before pushing. For the full local gate, run `node scripts/ci-gate.mjs preflight` followed by `pnpm verify` on compatible Linux. Ready code PRs require complete verification for the current head and separate merge integration. Only website and documentation changes in the [listed paths](./CONTRIBUTING.md#verify-before-a-pull-request) qualify for quick CI. Check all shard reports against the same run and head. See D138.
-   When project state changes, update `.projects/cuttlely/` in the same change. Before a push or a pull request, run the `refresh-project-handoff` skill once. Read all ten required files completely in contiguous pages before editing handoff files; retain observed page text and coverage evidence. The notes are public: no secrets, personal names, private hosts, machine paths, customer data, or business notes.
-   Never commit or print secrets: model keys, tokens, `.cuttlely/`, or any `.env` file.
