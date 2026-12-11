# Agent instructions for Cuttlely

The Cuttlely 2.0 messaging follows the [canonical brand architecture](./docs/reference/brand-architecture.md): CUTTLELY is the Native Agentic Application Platform powered by CHROMATA, the Scalable Native Agent Harness. CUTTLELY unites STUDIO, CHROMATA, ANCHOR, GRASP and SQWD. Preserve the official identities, actions and taglines. Use `website/src/data/brands.mjs` for shared website definitions and `brand-artwork.mjs` for existing mascot assets. Keep lifecycle capabilities composable and use the approved Cuttlely 2.0 launch messaging. Preserve feature-specific availability and operating limits, including Experimental BETA flags. The reference includes the visual and messaging rollout checklist.

Cuttlely 2.0.4 is the current stable release. Agent teams (harnesses) serve applications through the API and people through chat. They use ETL pipelines, chatflows and agentflows. Dashflows is available by default and respects the instance setting and team permissions. Cuttlely 2.0 executes agents through CHROMATA. Package names follow [ARCHITECTURE.md](./ARCHITECTURE.md). Path, environment variable and data names stay stable. See [CREDITS.md](./CREDITS.md), [NOTICE](./NOTICE) and [LICENSE.md](./LICENSE.md).

## Before any work

For runtime work, confirm the exact Cuttlely version in the checkout or deployment. Cuttlely 1.8.0 and earlier use the Hermes Agent Runtime. Cuttlely 2.0.0 and later use the CHROMATA native runtime. Use the matching configuration, diagnostics, and tests.

1. Read [README.md](./README.md), [CONTRIBUTING.md](./CONTRIBUTING.md), and [SECURITY.md](./SECURITY.md).
2. Read [`.projects/cuttlely/README.md`](./.projects/cuttlely/README.md) and [`.projects/cuttlely/STATUS.md`](./.projects/cuttlely/STATUS.md). Those are the project notes: where the work stands, the plan, open questions, settled decisions, and the runbook. A new person runs the `take-over` skill to continue from them. If a checkout is missing the directory, follow this file, the README, and CONTRIBUTING.md, and do not invent a replacement.
3. Run `pnpm install` once. For harness changes, run `pnpm harness:check` before and after.

The 1.7.0 security-exception upgrade requires [upgrade warnings](./docs/upgrading.md), backups and [operator onboarding/recovery](./docs/how-to/instance-operator.md). Only the designated operator changes service settings; proof comes from the hosting dashboard or Docker/Compose logs. Enforcement remains default Off. Release preparation is separate from publication and activation.

## While working

-   Inbound API/SDK authorization changes follow [Access keys](./docs/reference/access-keys.md). Keep provider credentials and public share transports separate. New principals grant nothing; run the access-key execution fixtures and route tests alongside the full verification gate. Rollout defaults to `INBOUND_ACCESS_V2=off`.

-   Before a push or a pull request, run `pnpm verify` on Node 24. A change that is only docs or markdown can use `pnpm verify --fast`.
-   When project state changes, update `.projects/cuttlely/` in the same change. Before a push or a pull request, run the `refresh-project-handoff` skill once. Read all ten required files completely in contiguous pages before editing handoff files; retain observed page text and coverage evidence. The notes are public: no secrets, personal names, private hosts, machine paths, customer data, or business notes.
-   Never commit or print secrets: model keys, tokens, `.cuttlely/`, or any `.env` file.
