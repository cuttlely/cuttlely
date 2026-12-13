## Change and risk

What changed, who is affected, and what could fail? Include a linked issue or reproducer when available.

## Evidence

-   Verified head SHA and base
-   Command, result and CI run or report
-   Regression covered and behavior on the base
-   Skips, failures, retries and remaining risk

Run `pnpm verify --quick` and focused tests on Node 24. Review full verification for code changes and the [documentation rules](../CONTRIBUTING.md#verify-before-a-pull-request). Refresh affected project notes and recheck the latest commit after edits.

## Rollout

Describe compatibility, migration, rollback and any separate acceptance needed. Omit sensitive data.
