# Synthetic renewal risk evaluation

Six synthetic accounts reproduce the [website renewal example](../../../website/src/data/renewal-run.mjs). All six renew within 30 days. All ACV totals $3,200,000; the Critical-only draft returns $640,000, while High plus Critical returns $1,600,000. The $960,000 gap is Larkspur.

-   `renewal-postgres.sql` creates an idempotent disposable schema with renewals, account owners and two dummy compensation audit rows outside the specialist scope.
-   `contract.renewal-risk.json` defines the reference metric, allowed join and four synthetic expected-result cases. `eval-revops-owner` is an offline synthetic owner ID; replace it with an authorized workspace person in Studio before human approval.
-   `harness.renewal-risk.graph.json` supplies the PostgreSQL source, pipeline specialist, connecting edge and four saved pins. It is a graph fragment for a saved harness; add your own Prime, model and local credential for interactive use. It carries no credentials or test stamps.
-   `dashflow.renewal-risk.setup.json` supplies two SQL datasets and card bindings; `dashflow.renewal-risk.layout.json` supplies their portable Grasp layout. Test datasets in your workspace before importing the layout.

Run [the local evaluation](../../../scripts/eval-renewal-enterprise.mjs) with a disposable PostgreSQL database. Follow [the self-serve guide](../../../docs/how-to/enterprise-evaluation.md) for setup, interactive approval and cleanup. Offline validation is labeled `validated_reference_fixture`. It does not record human approval. Advisory warnings remain advisory, including manual review of these integer casts and evidence projections.
