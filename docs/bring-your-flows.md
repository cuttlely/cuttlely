# Bring your existing flows

Built flows in another tool? Cuttlely can open many of them, so you don't start from zero. This page lists what works today, what works in part, and what is not supported yet.

Two things are true for every import:

-   **Keys never travel in a file.** API keys, passwords and saved credential ids are removed before the canvas opens. Save your keys under **Credentials** and select one on each card that needs it.
-   **An import is a new flow.** Nothing is saved until you select **Save**. Every import's first Save creates the published flow. The next canvas save is a draft. See [Drafts and Publish](./how-to/versioning.md#drafts-and-publish).

Install and sign in first: [Docker](./how-to/docker.md) and [Sign in](./how-to/sign-in.md).

## Import and verify

For a Cuttlely flow or harness file, use **Import & verify** on the canvas gear menu. The queries are kept and tested again on this server. A stamp in the file does not make a query ready. Publish stays a separate step. [Import and verify](./how-to/import-verify.md).

## From Flowise

### Import a chatflow or agentflow file

Import runs in the browser wizard only for now. There's no import API or CLI yet.

1. In Flowise, export the flow to a JSON file. A file that holds one flow's `nodes` and `edges`, or a saved flow whose `flowData` holds them, both work. Template files with `nodes` and `edges` work the same way.
2. In Cuttlely, open **Chatflows**, select **Import** at the top right, then **Import Cuttlely JSON**. On a canvas, select **Load Cuttlely JSON** from the gear menu.

    ![Chatflows with the Import menu open beside Start from a template and Add New. The menu lists two JSON import items and What carries over.](./images/bring-your-flows/chatflows-import-buttons.png)

3. The **Import Cuttlely JSON** dialog opens. Select **Choose JSON file** and pick your Cuttlely or compatible Flowise export.

    ![The migration wizard on Upload, the first of five steps: Upload, Scan, Credentials, Nodes and Result. The text says API keys are not copied. A button below chooses the JSON file. Cancel is at the right.](./images/bring-your-flows/wizard-upload.png)

4. **Scan** counts the nodes and edges and lists what the wizard fixed, such as a credential it cleared. Select **Next**.

    ![The Scan step for Bakery helper. An amber note reads Ready to open, with items to finish. Below it: 3 nodes, 2 edges, 2 import with nothing to change, and Cleared the credential on ChatOpenAI. The saved value was not copied.](./images/bring-your-flows/wizard-scan.png)

5. **Credentials** lists each card that needs a credential. Note them, then select **Next**.

    ![The Credentials step. It reads Select a credential saved in this app for each slot. Nothing from the file was copied. One slot is listed: ChatOpenAI — Connect Credential.](./images/bring-your-flows/wizard-credentials.png)

6. **Nodes** lists older nodes that still work but are on their way out, and nodes Cuttlely cannot place. Select **Next**.
7. **Result** is green when nothing is left to do, and amber when the canvas can open but something still needs you. Select **Open migrated canvas**.

    ![The Result step. An amber note reads Ready to open, with items to finish. The line says the canvas will open and to finish the credential slots on the graph. Open migrated canvas is at the bottom right.](./images/bring-your-flows/wizard-result.png)

8. The flow opens on the canvas that fits it: a chatflow on the chatflow canvas, and an agentflow on the agentflow canvas. Select a credential on each card the wizard named, then select **Save**.

    ![Bakery helper, not saved yet, drawn with classic cards. ChatOpenAI has an empty Connect Credential box and Model Name gpt-4.1-mini. Buffer Memory has Memory Key chat_history. Conversation Chain has a system message starting Answer the bakery counter. The three cards are connected.](./images/bring-your-flows/wizard-opened-canvas.png)

This picture shows classic cards, with every setting on the card. With the default compact cards, select a card to set its credential in the side panel. See [Canvas cards](./how-to/canvas.md).

What the scan checks, rule by rule: [Canvas JSON import](./flowise-migration-wizard.md).

### What carries over

-   **Nodes.** A node whose name is in Cuttlely's node catalog opens as it is, with its settings. The catalog has about 300 nodes. On a chatflow, a node saved with no version or an older one is refreshed to the current node, settings with no saved value get their defaults (a blank number, on/off or choice setting counts as no value; blank text is kept), and each connection into a node input is written into that input. A connection into a text field that accepts variables leaves the text as it is. Older nodes that are being retired still open, and the wizard lists them.
-   **Connections.** Every edge between two nodes that exist. An edge that points at a missing node, or at an input or output the refreshed node no longer has, is dropped, and the wizard says so. That still happens when the other end of the same edge only needed a type-name update. An edge that still points at the same input is kept when only the type name on that handle changed, such as the ChatOpenAI to Conversation Chain connection in `examples/imports/bakery-helper.json`.
-   **Chatflows and agentflows.** Both open on their own canvas. Older multi-agent and sequential-agent flows open on the legacy agentflow canvas. They run and save there, but the app no longer offers that canvas for new work.
-   **The prediction API.** A chatflow answers on `POST /api/v1/prediction/:id` with the same request body, so code that already calls that route keeps working once you point it at Cuttlely and use the new flow id.
-   **Website embeds.** An old embed script does not carry over. Copy the new snippet from the chatflow's **Embed** tab: it loads Cuttlely's own chat from your Cuttlely server (`/embed/chat.js`) and uses the flow's Share settings. See [Share and embed a chat](./how-to/share-and-embed.md).
-   **Custom tools.** On **Tools**, **Load** reads an exported tool JSON file and opens it in the **Add New Tool** dialog to save.
-   **Settings names.** Environment variables that start with `FLOWISE_`, such as `FLOWISE_SECRETKEY_OVERWRITE`, keep their names and meaning. `CUTTLELY_SECRETKEY_OVERWRITE`, `CUTTLELY_FILE_SIZE_LIMIT` and `DISABLE_CUTTLELY_TELEMETRY` are compatibility aliases for those settings. When both names are set, the `CUTTLELY_` name is used, except the encryption key: if those two values differ, Cuttlely refuses to start.

### Move a whole install

A Flowise `3.1.4` install from source keeps its database and encryption key in `~/.flowise`. Stop it, back that folder up, and move it to `~/.cuttlely` before you start Cuttlely for the first time:

```bash
mv ~/.flowise ~/.cuttlely
```

A Flowise Docker install keeps the same folder in the volume mounted at `/root/.flowise`. Copy its contents into Cuttlely's data volume at `/var/cuttlely/data` before Cuttlely starts.

Cuttlely upgrades the database when it starts. Your flows, credentials and the rest of that database come with it, as long as the encryption key in that folder comes too. A database that already has application data (flows, credentials, tools, document stores, variables, and the other tables that gain a workspace id) but not the Flowise `3.1.4` workspace schema stops with `unsupported upgrade path, upgrade via Flowise 3.1.4 first` before any migration runs, and that database is left unchanged. The log line includes a link to this section. Upgrade it in Flowise `3.1.4` first, then move it. A database with no application data, including a first start that stopped part way, continues migrating. More on where Cuttlely keeps its data: [From source](./how-to/from-source.md#where-your-data-lives).

Passwords from that install are kept too. Flowise stores bcrypt password hashes. Cuttlely accepts those at sign-in and, after the first successful sign-in for each account, rehashes the password to its current scheme automatically. No manual reset is needed. If a sign-in still fails after the move (wrong email, disabled user, or the owner email changed), reset the owner from a terminal with:

```bash
pnpm --filter @cuttlely/server user --email you@example.com
```

### Not yet supported

-   A whole-workspace export (several flows, tools and variables in one file). Import one flow at a time.
-   LlamaIndex nodes. Cuttlely removed them, and the wizard names each one and does not open the file.
-   The Arize, LangFuse, LangSmith, LangWatch, Lunary, Opik, Phoenix, and AssemblyAI configuration cards. Cuttlely removed them. The wizard drops each one, with a note on the Scan step, and still opens the file. Set up tracing in Analytics (Chatflow Configuration > Analytics) and transcription in Speech to Text instead.
-   A node Cuttlely does not have, or a node saved without its input and output lists. The wizard names it and does not open the file.
-   Matching or creating credentials inside the wizard. Select them on the canvas after it opens.
-   Rewriting an older completion model into the chat model of the same provider. The wizard keeps it as it is.
-   Keeping the saved zoom and position of the canvas.

## Other JSON exports

A simple-chat JSON export (one chat model, at most one prompt) is documented on its [import page](./langflow-import.md).

## After the import

-   Try the flow in the canvas chat. It runs your draft.
-   Select **Publish** when it is ready. On a chatflow or agentflow, the Publish dialog can ask a few questions on your draft first. See [Check recent questions before you publish](./how-to/versioning.md#check-recent-questions-before-you-publish).
-   Every save is kept in [Version history](./how-to/versioning.md).
-   To add a team of specialists behind the flow, see [Harnesses](./how-to/harnesses.md). To answer from your own files, see [ETL](./how-to/etl.md).
