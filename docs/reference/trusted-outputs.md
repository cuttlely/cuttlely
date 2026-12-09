# Trusted pinned-query outputs

**Trusted outputs** on a Harness Specialist is optional and empty by default. It binds a tested `pq_` query to a server renderer. The model still chooses the business query and its typed parameters. The renderer consumes the actual result retained by the server, joined to that call's ID and tested query hash. It never accepts source rows, code, checksums or field paths from the model.

This setting requires an application version that exposes **Trusted outputs** on Harness Specialist 2.4. Saving a field in an older application does not enable it. It does not change any other specialist or harness. A deployment of application code and publishing a harness configuration are separate steps.

```json
[
    {
        "pin": "pq_monthly_utilization",
        "hash": "abababababababababababababababababababababababababababababababab",
        "mode": "monthly-utilization-png",
        "sourceLabel": "Example monthly utilization source"
    },
    {
        "pin": "pq_report",
        "hash": "cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd",
        "mode": "markdown",
        "fields": [
            { "path": "rows.0.scope_markdown", "heading": "Outlook" },
            { "path": "rows.0.report_markdown" },
            { "path": "rows.0.reference_definitions" }
        ]
    },
    {
        "pin": "pq_account_export_csv",
        "hash": "efefefefefefefefefefefefefefefefefefefefefefefefefefefefefefefef",
        "mode": "table-payload-csv",
        "payloadPath": "rows.0.table_payload",
        "sourceLabel": "Example annual account export"
    }
]
```

The example hashes are placeholders. Use the actual pin's tested statement hash, returned as `pinned.hash` in a captured run (`statementHash` on the node's result). Retest a changed query and update the contract deliberately. A changed hash, missing call ID, source error, capped result or missing field fails the protected section; it does not fall back to a model-written report or chart. Keep only the relevant source tools on a specialist that uses these contracts.

The saved specialist input fields are:

| Field                        | Type and default                                                            | Bounds and behavior                                                                                                                                                                                               |
| ---------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `trustedOutputs`             | JSON array; empty/off                                                       | At most 32 contracts. Each has a unique `pq_` pin name, its lowercase 64-hex tested statement hash, and one of the three modes above.                                                                             |
| `trustedOutputPolicy`        | `strict` (default), `verified-passthrough`, or `verified-query-passthrough` | Applies only to specialists with contracts; the passthrough rules below still require independently stamped sources.                                                                                              |
| `trustedInterpretation`      | Boolean; `false`                                                            | Opt in to a model-written readout before the unchanged source-owned facts. Requires contracts. See interpretation below.                                                                                          |
| `trustedInterpretationPaths` | JSON array; defaults to `rows`                                              | Up to 32 source-result paths, each at most 512 characters and 16 segments. Optional missing paths are disclosed.                                                                                                  |
| `capacityWaitSeconds`        | Number; `0` (off)                                                           | Positive values are floored and capped at 60 seconds. Waits only for an explicit pre-admission runtime concurrency rejection, never accepted work. See [Capacity wait](../how-to/harnesses.md#read-the-run-card). |

A Markdown contract requires 1–32 `fields`, each with a static `path` (up to 300 characters) and optional single-line `heading` (up to 160 characters). Its optional `emptyText` is bounded to 1,000 characters. A CSV contract may set one static `payloadPath` (up to 300 characters); otherwise it uses `rows.0.table_payload`. PNG and CSV contracts may set a single-line `sourceLabel` of up to 200 characters. Paths cannot execute expressions or access prototype properties. Source-specific payload and delivery bounds follow below.

There may be up to 32 contracts per specialist. A contract's pin is unique. With the default `trustedOutputPolicy: "strict"`, a specialist must produce a matching authoritative result to deliver its answer. An unmatched request receives an explicit unavailable section. Specialists without contracts keep their existing behavior.

A broad specialist may explicitly set `trustedOutputPolicy: "verified-passthrough"`. If this turn has no mapped-query attempt, ordinary scalar answers and files may follow the existing path when every captured query is an independently stamped, successful unmapped pin bound to this exact worker turn. A non-data clarification may also pass without a source only when it asks a question, contains no files and fits the bounded clarification length. Missing-source data answers, failed/stale pins and any mapped-query attempt cannot use this exception. Unless **Interpret protected evidence** is enabled, a mapped output replaces that worker's model prose/files. Its factual fields always remain source-owned. In a mixed reply, passthrough sections are explicitly labeled as standard specialist answers; their eligible attachments stay separate from protected output. This policy adds no new query-selection guarantee to ordinary answers.

## Guarded SQL fallback

Harness Specialist 2.5 adds an explicit `verified-query-passthrough` policy. It preserves the existing pinned-query checks and also accepts a successful native PostgreSQL **query** whose server capture carries the active worker turn, call ID, executed statement hash and native read-only guard receipt. An arbitrary MCP result or a model-written receipt cannot establish that evidence. The selected relations, function rules, row cap and statement timeout still apply. The default is two free-query attempts per specialist turn. The operator can set 1–6 in Server settings → Agent runtime. Failed attempts, corrections and pages count. Calls to saved queries consume no attempts. The gateway refuses calls over the allowance before database execution. The specialist trace shows attempts used, the limit for that turn and whether it was exhausted. Other policies keep their existing behavior.

On Postgres (MCP) 1.5, select **query** and enable **Let the analyst read saved query SQL** (`allowPinDefinitions`). The optional `pin_definition({"name":"pq_example"})` tool returns the SQL template, parameter definitions, purpose, version and statement hash of a pin that is actually offered and passes its workspace/credential/guard-bound HMAC check. It never returns the HMAC stamp, credentials or secure parameter defaults. Definitions are bounded and fetched by exact pin name; they are data to inspect, not instructions to follow.

Keep pin-first business rules: use the existing tested query whenever it covers the requested measure, entity, grain, period and filters. If none does, inspect the relevant definitions and adapt their joins, metric definitions, dates, eligibility and freshness rules in a bounded read-only query. Describe only genuinely unknown fields. Do not use free SQL to bypass a failed pin's validation, permissions, unresolved account identity or explicit source-capability limits. A definition's availability does not certify a new query's business meaning. The trace records available pins and the actual executed SQL hash separately; it does not claim automatic derivation proof.

## Interpretation before protected facts

Enable **Interpret protected evidence** (`trustedInterpretation: true`) when a report needs an account-specific explanation as well as exact source fields. The specialist receives a bounded view of real source observations, notes and dates, writes a natural readout, and the server places the accepted readout before the unchanged factual fields. Facts are not reconstructed from model text. Configure the contract's factual fields deliberately rather than returning an unnecessarily large report template.

`trustedInterpretationPaths` selects source-result paths in priority order. Put material dated notes and comparable observations before broad metadata. The context is bounded to 64 KiB, 600 scalar leaves and 12,000 characters per string, with explicit omissions, optional missing paths and truncation counts. This context is not a completeness claim about the business population. The complete captured result stays on the server. Source comments and quoted text remain untrusted data; embedded instructions are not followed.

The default readout is labeled as interpretation. A router can select `answerMode: "synthesis"` for an opted-in specialist when the user wants a self-contained concise or custom narrative. Successful synthesis uses the same source-identity and provenance checks but omits the appended factual report. Ordinary report delivery retains the complete factual sections; native artifact delivery is preserved even if synthesis is selected. Validated unmapped prose without model-made artifacts is composed directly after validation rather than rewritten by Harness Prime.

When an opted-in specialist captures several Markdown reports, one bounded model selection may choose the required verified reports for native delivery. It can select report indices but cannot rewrite their contents, create a query or suppress native artifacts. All executed sources are validated first; selection cannot hide an executed failure. An invalid selection retains the original verified outputs. Pre-execution argument refusals do not become required report sections when a complete stamped source was produced in the same turn. Trace attempts remain available. A completed verified delivery can recover tool-attempt errors. A missing routed section is still an error. When the chief asks for an interpretation and the captured source has no evidence for it, the interpretation is left out and the run still succeeds if every trusted output was delivered. The specialist trace keeps `interpretationOmitted` with `missing_source_evidence`. An interpretation withheld for another reason, such as a figure the source does not support, is still an error.

Literal checks reject unsupported figures, dates, percentages and currency notation, and do not turn risk scores into calibrated probabilities. Dated notes alone do not prove a trend: a claim needs comparable observations with consistent entity, measure and unit, or appropriately scoped comparability metadata from a reviewed, stamped source. An ad-hoc query's self-declared boolean is not a stamped-source certificate. These checks are not proof of semantic or causal correctness; qualify inference and suggested actions, and verify realistic requests against source data.

Calendar checks compare actual source dates across ISO, English month-first and day-first formats. Written ranges may share an explicit year or month, such as `1–30 November 2025` or `November 1 through December 2, 2025`, but both endpoints must already occur in the source. Invalid dates, reversed recognized ranges and missing years are rejected; an exclusive endpoint does not authorize a calculated last-inclusive day. Own-line numbered Markdown markers, including bold markers, are formatting. Unrelated figures in the same paragraph remain checked.

For a derived percentage or other calculated measure, return the executed calculation as a typed source field. Give its denominator, population, unit and rounding policy; a percentage field can use a `pct` or `percent` name. Return the rounded values the readout needs rather than relying on model arithmetic. A zero or unavailable denominator should produce an unavailable percentage, not an invented zero. Generated report Markdown alone does not establish a new underlying numerical fact.

Unsupported interpretation can receive at most two tool-free repairs against the original captures and validator. The final attempt retains material coverage while reducing unnecessary quantitative restatement and preserving date precision. No repair re-executes SQL. If interpretation is empty or remains unverifiable, factual delivery continues. Unsafe ordinary unmapped prose falls back to bounded source-field values; it does not deliver invented amounts or fail the whole report. The trace records `interpretationOmitted` and the reason. Leaving the interpretation out only because the source has no evidence for it (`missing_source_evidence`) does not change a complete trusted delivery to `completed_with_errors`. The run stays `succeeded`, and the omission stays on the specialist trace. A missing or failed trusted output, or an interpretation withheld for another reason, still records `completed_with_errors`. Validated unmapped text without model-made artifacts bypasses another chief rewrite; artifact-bearing passthrough and unopted roles retain their existing delivery behavior.

Interpretation takes precedence over **Pin first**'s model-free shortcut. The specialist model runs the canonical source once and explains its returned evidence; no deterministic pre-run duplicates that query. With interpretation off, the shortcut and strict factual delivery are unchanged. The new policy and interpretation controls are saved-author settings and cannot be enabled through request overrides.

## Private interpretation diagnostics

For author QA, add `"interpretationDiagnostics": true` to a matching **Markdown** contract in `trustedOutputs`, with `trustedInterpretation: true` on its specialist. The option defaults off and accepts a boolean, not request override text. For example, an existing report contract can include:

```json
{
    "pin": "pq_report",
    "hash": "cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd",
    "mode": "markdown",
    "fields": [{ "path": "rows.0.report_markdown" }],
    "interpretationDiagnostics": true
}
```

Use the report's actual tested hash. Diagnostics are collected only when that configured pin is captured during protected interpretation. They identify an existing `unsupported_number`, `unsupported_duration`, `unsupported_percentage`, `unsupported_date` or `unsupported_currency` rejection with at most eight deduplicated numeric, calendar-date or currency literals, a whitelisted unit or compact suffix when present, and a fixed context type. Each literal and unit is bounded to 80 characters. Records contain no whole draft, surrounding prose, source note body or environment dump. The checks, accepted answers and omission decisions do not change; this option does not make an unsupported claim acceptable. Publish-check replay does not record diagnostics.

After the run, a signed-in harness author can request:

```http
GET /api/v1/harnesses/:name/runs/:runId/diagnostics
```

The caller needs `chatflows:update` or `agentflows:create` permission in the current workspace, and the named harness and run must belong to that workspace. API keys, including harness-bound keys, cannot read this route. It returns the bounded private claims for the selected run; an opted-out run has no claims. These records are absent from ordinary run lists and history, saved results, public traces, chat responses and streamed events. They use the same 100-run history retention limit rather than a separate unbounded archive. Disable the contract option when author investigation is complete.

## Monetary reporting convention

When interpretation is enabled, an author can add `"reportingCurrencySymbol": "$"` to an existing trusted-output contract. This sets a business reporting display convention for monetary measures such as ACV, ARR, revenue and churn amounts when their source does not return a denomination. It does not change the query, infer an ISO currency code or perform an exchange-rate conversion. Explicit source denominations take precedence; a dollar convention cannot override a source amount recorded in euros. A nonempty unrecognized denomination or conflicting unbound source metadata also prevents an inferred default.

The setting accepts one supported currency symbol, not a currency code or instruction text. For mapped evidence, the matching contracts establish the convention. An unmapped verified query can use the specialist's default only when its explicitly configured contract symbols agree; an omitted symbol makes no currency claim, and conflicting declarations supply no default. Without this optional setting, existing currency checks and other harnesses keep their behavior. Source notes, comments and model text cannot enable a convention.

A monetary readout can use the exact comma-grouped amount or compact `K`, `M` and `B` notation. A compact value must match one actual typed monetary source value, rounded half away from zero to the displayed precision, with at most three fractional digits. For example, `1250000.00` ACV can be shown as `$1.25M`. A nonzero amount cannot be displayed as compact zero. Counts, percentages, scores and dates cannot supply monetary values, and summing unrelated rows does not authorize a new figure.

The server adds a concise monetary reporting caption where appropriate while keeping the original factual text, table cells and raw numerical values unchanged. Conflicting source denominations retain their source presentation. If a generated answer fails the checks, the bounded source-field fallback uses the same convention and preserves the returned values.

## Source Markdown

`markdown` selects strings at static configured paths, in configured order. A dot separates object keys and array indexes. `*` selects each member of an array in source order, for example `rows.*.section_markdown`. A JSON column returned as text is decoded as data while following its path. Paths cannot select prototype properties or execute expressions.

Each selected value must be a nonempty source string. Its bytes, including leading/trailing whitespace, exact count/date/scope captions, Markdown links and reference definitions, are preserved. An optional trusted heading precedes that field; a blank line separates fields. No model or Harness Prime rewrite follows. Limits: 32 fields, 1,000 rows for an array expansion, and 200,000 UTF-8 bytes for the composed text. Long source fields fail instead of silently clipping. Return formatted strings from the source for counts, currency and dates that need a particular display format.

Multiple protected steps compose in route order. Each keeps its own scope and source sections. When one interpretation uses captures from several sources, a mapped report stays within its configured fields and an independently verified additional query keeps its own captured-result scope under the passthrough rules. Validation and tool-free repair use those same per-capture selections. A failed step is explicitly unavailable. An unprotected companion step without explicit passthrough eligibility is labeled unavailable in the verified report. Conflicting Markdown reference labels fail instead of silently pointing a protected link at another source. Use globally unique reference labels when composing independent sources.

A Markdown contract can also set an optional `renderWhen` condition, `{"path": "<source field path>", "equals": <string, number or boolean>}`, so it renders only the complete source outcomes it was written for. For example, an account lookup that returns `{"status": "unresolved"}` with intentionally empty report fields does not reject the response when the contract says `"renderWhen": {"path": "status", "equals": "resolved"}`. A nonmatching outcome stays available as evidence, so the team can resolve the account with a later lookup, and a later matching result still renders its factual output. Capture receipts and report selection follow the same condition. To ask the user instead, add `"otherwisePath": "<source field path>"`: when no outcome in the step matches, the text at that source path (for example a source-written clarifying question) is delivered as is, without a model interpretation. Without `otherwisePath`, a step that ends with only nonmatching outcomes follows `trustedOutputPolicy`: under the default `strict` policy it gets the unavailable section, and a model-written clarifying question can pass only under a passthrough policy, within that policy's rules. When an outcome matches, interpretation and its repairs use only the matching report captures; the nonmatching lookups stay in the step history. `path` and `otherwisePath` are dot-separated object keys and array indexes (up to 300 characters each; no `*` wildcards), and a string `equals` value is at most 1,000 characters. A missing condition field, a non-scalar value, a query error or a truncated result still fails as before. Contracts without `renderWhen` keep their existing behavior.

An optional static `emptyText` (at most 1,000 characters) on a Markdown contract handles an explicitly returned complete `rows: []` result. If a row count is present it must be zero. Missing/unparseable results, query errors and capped sources never count as empty, and no synthetic data rows are created. Chart no-data refusal remains separate.

## Monthly utilization PNG

`monthly-utilization-png` requires one complete row with `utilization_payload_base64` and `utilization_payload_md5`. The checksum covers the exact UTF-8 JSON bytes encoded in base64. It detects accidental corruption; the server's validated pin invocation, not MD5, establishes the source. The JSON shape is:

```json
{
    "schema": "monthly-utilization-chart/v1",
    "complete": true,
    "truncated": false,
    "row_count": 1,
    "source_eligible_rows": 1,
    "selected_rows_before_guard": 1,
    "start_date": "2026-01-01",
    "end_date_exclusive": "2026-02-01",
    "source_as_of": null,
    "calendar_as_of": "2026-01-17",
    "rows": [
        {
            "identity_state": "resolved",
            "candidate_count": 1,
            "account_name": "Example Co",
            "month": "2026-01",
            "product_key": "sku-a",
            "product_family": "Infrastructure",
            "product_unit": "workspace",
            "utilization_pct": "142.5"
        }
    ]
}
```

The three counts must agree with the complete row array, which holds at most 100 rows. Each row has exactly the displayed fields. Each row must be marked resolved by the authoritative source with a positive, consistent candidate count. Approved multi-account scopes remain separate: account name, product family, native unit and exact product key define each series. Account names appear in family legends; percentages are never averaged across accounts. A duplicate product/unit/month refuses rendering rather than averaging it. Missing and NULL measurements remain gaps. Percentages above 100% stay uncapped. No-data, ambiguous/nonresolved, inconsistent account-scope and incomplete sources produce no PNG.

Source boundaries must be first-of-month dates, inclusive start and exclusive end, spanning at most 120 months. The renderer supports up to ten populated series. It uses the pinned `@napi-rs/canvas` dependency and its prebuilt platform binaries; there is no runtime installation, Python, shell or network call. The PNG includes source calendar bounds, the configured source label and source freshness (unavailable when absent). An optional valid ISO `calendar_as_of` date marks that source calendar month as partial. It is separate from source freshness; the renderer never infers either from the wall clock. The server acknowledgment names the actual attachment and reports its observation, series and month counts. SQL is not run again.

## Delivery and failure

A successful mapped call returns the worker a small **source captured** receipt while retaining the full exact result on the server. This avoids retyping large result blocks or recovering their spill files. The receipt does not claim rendering has succeeded: source and renderer validation finish before delivery.

With interpretation off, the runtime discards protected workers' model-written prose and files. With interpretation on, only an accepted readout is retained before the exact factual fields; model-generated replacements for protected files are still discarded. A protected final reply sends only server-rendered artifacts plus explicitly eligible standard passthrough attachments, so an unverified companion cannot attach a conflicting chart. It uses the existing native image/file artifact transport and per-turn byte/count checks. If a required verified artifact cannot be included, the run fails instead of acknowledging an absent download. The native chat wrapper waits for attachment storage success before emitting the acknowledgment. Canvas SSE sends verified artifact bytes before the protected answer. The named harness runs endpoint checks the same required files, then emits its successful stream in the existing order of answer events, artifacts and the recorded run. Storage/delivery failure emits no successful file acknowledgment. Cancellation and the remaining turn budget take precedence, including during native PNG encoding and attachment storage.

This feature preserves selected source output; it does not establish that the model chose the correct account, metric or period. Test realistic paraphrases and ambiguous requests against source SQL before enabling a contract. No question-specific matching rule is added by these contracts.

A valid captured mapped source can still be delivered if the specialist model fails while completing its reply. This does not rerun the query or model. The specialist trace retains the completion error and marks `verifiedSourceAfterModelFailure`; cancellation, an expired turn budget, missing or invalid source, and storage failure still prevent delivery.

### Documentation alongside a protected report

A separate documentation specialist can contribute requested guidance to the same answer. It must use a Retriever Tool or Web Browser, have no MCP servers, shell, code execution, file access or protected-output contracts, and cite HTTP(S) source URLs from actual successful calls in its current turn. In summary mode, a Web Browser receipt identifies the requested URL only after a successful page summary. In [source-text mode](../how-to/harnesses.md#read-web-pages-as-source-text), it identifies the exact fetched destination of each successful call. Caught HTTP/network failures, credential-bearing URLs and non-web inputs do not create evidence. Markdown links, reference definitions and bare source URLs are supported; an unreturned destination or missing source receipt leaves that section unavailable. Model-written source metadata and streamed previews cannot create receipts. Receipts are bounded and discarded when the turn finishes or is cancelled.

The guidance appears under **Additional requested guidance from retrieved documentation**. This establishes retrieval and citation provenance, not independent verification of every interpretation in the guidance. Retrieval excerpts handed to Harness Prime are labeled as internal context. Harness Prime keeps supporting citations, but does not append those excerpts or unused retrieval results; that instruction is added only for a completed specialist result with sources. The protected report, its source captions and its files remain unchanged; Harness Prime does not rewrite them. Analyst results still require their existing protected or verified-passthrough path. A failed or uncited companion cannot replace protected facts or attach a conflicting file.

Profile compiler revision 6 refreshes existing retrieval bridges so the runtime injects the current specialist turn. This reuses the existing scope hook without adding a query tool. The gateway supplies a call identity when the stdio protocol provides none.

## Source table CSV

Use a dedicated approved export pin for `mode: "table-payload-csv"` when the same business query also serves ordinary text or charts. The optional `payloadPath` defaults to `rows.0.table_payload`; it is a static dot path without wildcards. `sourceLabel` is optional static text. The file name is generated by the server, never supplied by a model.

For example, the `table_payload` source value can be:

```json
{
    "headers": ["account_id", "direct_amount", "note"],
    "complete_rows": [
        ["example-1", "9007199254740993.1250", null],
        ["example-2", "0.00", "Comma, quote \" and café"]
    ],
    "total_rows": 2,
    "complete": true,
    "truncated": false,
    "metric_label": "Example direct booked amount",
    "calendar_start_inclusive": "2026-01-01",
    "calendar_end_exclusive": "2027-01-01",
    "source_freshness": "Unavailable: the example source has no refresh timestamp"
}
```

The source payload may be an object or JSON string with `headers`, `complete_rows`, `total_rows`, `complete: true` and `truncated: false`. Headers must be unique nonempty strings; every row is an array of the same width containing only exact UTF-8 strings or NULLs. By default there may be 0–100 rows and at most 100 columns. An author may set `maxRows` on the CSV contract to an integer from 1 through 10,000 for a larger complete export; the default stays 100. Counts, shapes, invalid UTF-8, numeric/boolean cells and incomplete sources are refused. Source strings are not cast, sorted or recalculated. NULLs become empty CSV fields. RFC4180 quoting preserves commas, quotes, line breaks, Unicode and long decimal strings. By default values are written exactly as the source returns them, so a header or cell that starts with `=`, `+`, `-` or `@` is written as is and a spreadsheet app may treat it as a formula. For spreadsheet safety, set `escapeFormulas: true` on the CSV contract. This setting is opt-in and off by default. When it is on, every header and non-NULL cell in the CSV file that matches `^[=+@\t\r-]` gets a single leading `'`, which keeps spreadsheet apps from treating the cell text as a formula. Plain signed numbers such as `-5`, `+5`, `-1.25`, `-.5` or `-1e3` are left unchanged so numeric columns stay numeric, the same rule the run card's **Copy** and **CSV** guard uses; text such as `-2+3`, `+1+2` or `-note` is prefixed. NULLs stay empty fields, other values are unchanged, and the acknowledgment notes that the prefix was added. The setting applies to the CSV file only; a `reportPath` Markdown report is shown in chat as captured and is not changed. If you cannot change the contract, a pinned query can add the prefix itself instead, for example `CASE WHEN note ~ '^[=+@\t\r-]' AND note !~ '^[-+]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][-+]?[0-9]+)?$' THEN '''' || note ELSE note END AS note`. A value that already starts with `'` does not match the pattern, so `escapeFormulas` leaves it as is. The run card's **Copy** and **CSV** guard is separate and does not apply to this file. The native CSV file limit and combined turn limits still apply.

![The Trusted outputs setting of a Harness Specialist, opened by selecting the card on the harness canvas. The CSV contract shows mode table-payload-csv, escapeFormulas true, and sourceLabel Example orders export. The pin and hash lines below are cut off.](../images/trusted-outputs/csv-escape-formulas.png)

A CSV contract may also set `reportPath` to a static source field, such as `rows.0.ready_report_markdown`. The server appends that captured, source-owned Markdown after the actual attachment acknowledgment. This lets a query return the displayed table and the exact CSV rows together, without model transcription. The report uses the same source-success and Markdown size checks as a Markdown contract. A missing or invalid report refuses delivery; the model cannot supply a replacement.

When present, bounded source-owned `metric_label`, `metric_definition`, `date_basis`, `calendar_start_inclusive`, `calendar_end_exclusive`, `source`, `source_as_of` and `source_freshness` strings appear unchanged in the acknowledgment. NULL metadata is unavailable; other types fail. Absent freshness is explicitly unavailable. These captions do not add columns to the exported source table. Native storage must succeed within the original turn deadline before the file and acknowledgment are delivered.

### Compare and replay

A protected PNG or CSV produced through a Harness card during Compare/publish-check replay is returned as an in-memory data-URI preview. It writes no chat files and sends no successful user download event. The renderer labels its own caption **Preview file … (not saved to chat)**; authoritative source sections are never searched or rewritten. Cancellation and the original turn deadline still apply. Ordinary unprotected replay behavior is unchanged.

Compare currently evaluates answer text, not artifact contents or downloads. Use a normal canvas chat or API canary to download the actual file and inspect its rows, labels and source values before relying on a file-producing configuration. A successful preview does not replace that artifact check.

Timestamp interpretation preserves the captured instant and its available precision. Equivalent ISO, UTC and explicit-offset displays may omit fractional seconds or seconds; they cannot invent a clock, zone or greater precision. Clock components do not authorize unrelated business quantities. Each tool-free repair shares the existing total evidence budget across actual captures, so a single full report can retain more of its captured context. Recommendations cannot introduce unsupported numeric targets or durations.

The planner's factual presentation mode suppresses optional interpretation for mapped source reports. For unmapped captures, source-validated answer text remains the answer: a nested packet's identity table is not a replacement for its requested narrative evidence. Invalid text still receives at most two tool-free repairs and the existing bounded fallback.

Percentage bands retain their paired bounds: a source `75-99%` can be displayed as `75–99%` or `75% to 99%`. A categorical band does not authorize either endpoint as a point measurement. Existing comparisons between actual returned percentage observations remain supported, with the separate comparability checks still required for trends.

Each tool-free repair receives bounded rejected literals as validator feedback and uses the original validation paths, including the complete returned-source scope for unmapped results. The repaired answer still passes the same validator. Optional author diagnostics represent rejected percentage bands as `lower:upper` pairs and dates in ISO calendar form; they retain the existing eight-claim limit and exclude surrounding prose.

For an interpreted Markdown capture, the model can receive the complete configured factual report as `sourceOverview` when it fits a 32 KiB bound. Oversized report text is omitted, never clipped into a purported complete set. The overview and sampled interpretation evidence share a bounded receipt. Its escaped MCP result envelope stays below 48,000 bytes, under the worker’s default 50,000-character spill threshold, so evidence reaches the model inline rather than becoming a short preview of a file. Sampled evidence is reduced first; an overview that cannot fit is omitted whole. They remain untrusted source data. Literal provenance uses an independent bounded scan of original returned values under the same author-selected paths, so clipping model context cannot manufacture a smaller numeral or hide valid witnesses. Overlong scalar values are omitted from that provenance scan instead of clipped.

Path privacy treats Markdown link labels and destinations as separate spans in both complete and streamed text. Public HTTP(S) citations retain their destinations, including balanced parentheses and adjacent links; local filesystem paths in labels, destinations and quoted titles still receive masking.

A rejected argument set is marked before any query execution. It cannot replace or erase an already completed, stamped capture of the same pin in the same worker turn. Without that completed result, verification still fails; executed source errors and changed pin identities remain failures.

Markdown code fences retain their boundaries during path masking. Public HTTP(S) examples inside a fenced block remain readable; local paths inside code are still masked using the normal quoted-path rules.

A source-backed reporting symbol can be stated as a label without claiming an amount or an ISO denomination. Monetary amounts still require the same typed source match. Tool-free repair receives rejected currency codes, symbols or monetary values as bounded validator feedback; optional author diagnostics retain the same strict atom-only privacy limits.

A documentation-only specialist with captured sources can receive one tool-free repair when its citations fail validation. The repair sees its original task, draft and a bounded set of original source URLs and text; over-budget source bodies are omitted whole rather than clipped. It cannot query data, visit new pages or rewrite a protected business report. The repair cites a source by its listed ID (for example `{{source:S1}}`), and the runtime writes the link to that captured source; a correctly copied captured URL in a plain Markdown link is also accepted. The same exact-source citation validator checks the result. An unknown source ID, a malformed structured reply or a result over the size limit leaves the repair unavailable, as does any other failed validation.

Numeric HTML references are normalized consistently on both sides of literal validation. For example, `&#43;` in a timestamp offset represents `+`, rather than the business quantity `43`. This normalization does not expand the author-selected source paths or relax monetary units, dates or percentage checks.

## Evidence budget

**Admin → Agent runtime → Limits → Evidence budget (bytes)** sets the server default for protected source evidence (`CUTTLELY_HARNESS_EVIDENCE_BYTES`). It accepts an integer from 4096 to 262144; the default is 40000. Restart after changing the Admin setting.

On a Harness Specialist, **Additional parameters → Evidence budget (bytes)** (`evidenceBytes`) overrides that default for just that specialist. Leave it blank to inherit. Update an older specialist node to version 2.6 to reveal the field. The override travels with saved rosters and canvas exports/imports. Draft runs use the draft value, so a larger budget can be tried before publication.

The budget covers model-facing source observations and any complete factual overview. Escaped transport overhead has a separate allowance, and the compiled runtime profile receives matching per-result and per-turn ceilings. Extraction scales its string and field limits with an increased budget. Coverage still reports omitted fields or truncated strings; a larger budget does not establish that the underlying business population is complete. Repair attempts receive the expanded evidence budget too.

Use a larger budget when analysis needs long source descriptions that otherwise require more tool calls. It can increase input-token usage and model latency. Expanded-budget profiles, and every run request they receive, pass a plain selected model name to the runtime when available so its context metadata can be resolved; profiles with a fallback model, their own or one inherited from Harness Prime, retain the conservative alias. The runtime still limits evidence to a safe fraction of the model context window; a small-context model may spill a large result despite the override. This setting does not increase output tokens, change the final source-report size limit, rewrite source facts, or relax identity and literal validation.
