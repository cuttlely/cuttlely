## Change and risk

What changed, who is affected, and what could fail? Include a linked issue or reproducer when available.

## Evidence

-   Verified head SHA and base
-   Command, result and CI run or report
-   Regression covered and behavior on the base
-   Skips, failures, retries and remaining risk

Use Node 24 and `pnpm verify`. Only Markdown changes qualify for `pnpm build && pnpm verify --fast`. Refresh affected project notes and recheck the latest commit after edits.

## Rollout

Describe compatibility, migration, rollback and any separate acceptance needed. Omit sensitive data.
