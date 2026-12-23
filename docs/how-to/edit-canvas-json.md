# Edit canvas JSON

Every editable chatflow, agentflow, harness and ETL pipeline canvas has **Edit JSON** in the header, next to Save. The button opens the current canvas as JSON, including cards you moved or edited and have not saved yet.

Marketplace template previews stay read-only. They do not use this editor. Dashflow **Edit dashboard JSON** is a separate dashboard action and is unchanged.

## Open the editor

1. Open a chatflow, agent canvas, harness or pipeline that you can save.
2. Select **Edit JSON**.
3. The popup shows that canvas's live JSON: nodes, edges, viewport and the credential ids already stored on the cards. It does not use the sanitized export file.

The node JSON editor on a card setting is a different control. **Edit JSON** edits the whole canvas.

## Apply or leave

-   **Apply to canvas** checks JSON syntax and canvas structure, then updates the cards on this page. The canvas is marked unsaved. Nothing is written to the server.
-   **Cancel**, **Back**, the close button, Escape and the backdrop leave the popup. If the JSON did not change, the canvas stays as it was.
-   If you changed the JSON, closing asks **Apply edits**, **Discard edits** or **Keep editing**. **Apply edits** validates and updates the canvas only. The prompt says the canvas will still need Save.
-   Invalid JSON stays in the editor with the errors. Fix it, or discard the edits.
-   Pasting canvas JSON into the popup edits the popup only. The canvas behind it does not change until Apply.
-   Browser Back, reload, or leaving the page with unapplied popup edits asks before those edits are dropped.

Use the normal canvas **Save** (Save Chatflow, Save Harness, Save Pipeline or Save Agents) to persist. Publish, import and export keep their existing behaviour.

If the canvas changes while the popup is open, Apply is disabled. Copy your JSON, then reopen from the current canvas.

On a harness with Query Lab, unapplied relation selections are reviewed first. Apply or discard those selections before Edit JSON opens. That review does not save the harness.

## What Apply checks

Apply refuses:

-   JSON that does not parse
-   a root that is not an object
-   missing `nodes` or `edges` arrays
-   duplicate node ids
-   edges whose source or target is not a node on this canvas
-   handles that do not match the card. Chatflow, agent, harness and ETL cards use listed parameter and anchor ids. Agentflow v2 source handles use output anchor ids, and target handles use the target node id
-   missing, null or non-finite node positions, or viewport values that are not finite numbers
-   `null` or non-object entries in `inputParams`, `inputAnchors` or `outputAnchors`, including nested `options`, `tabs`, `array` or `datagrid` lists those cards read while rendering
-   a missing or `null` `options`, `tabs`, `array` or `datagrid` list when the parameter or anchor type needs that list
-   a missing node type, a missing `data.id`, or a missing, `null` or non-object `data.inputs`
-   a `null` or non-object `data.outputs`, and a missing `data.outputs` when an output anchor type is `options`
-   an input parameter or input anchor without a string `type` and `name`
-   a sticky note without an `inputParams` entry, or an agentflow v2 card missing `inputParams`, `inputAnchors` or `outputAnchors`
-   an edge without a string id, or a non-string `sourceHandle` or `targetHandle`
-   a `parentNode` that is not a node on this canvas
-   keys named `__proto__`, `prototype` or `constructor`
-   JSON larger than 25 MB or nested deeper than 100 levels

Unknown fields, stable node ids and credential references stay in the document. A card whose pack is not loaded can still be edited.

## Related

-   [Canvas cards](./canvas.md)
-   [Harnesses](./harnesses.md)
-   [ETL](./etl.md)
-   [Create and verify Studio projects from the CLI](./developer-cli.md)
