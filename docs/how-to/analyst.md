# Analyst nodes

<a id="analyst-mode"></a>

Open a saved, runnable [agent team](./harnesses.md)’s canvas. If you land on the team page, select **Open canvas**. You need permission to update the team, a **Harness Specialist** to connect, and a saved PostgreSQL reporting connection in the workspace with a dedicated read-only login. Selecting a saved reporting credential requires `credentials:view`. If you need a connection, ask someone who can create credentials or [add one if you have permission](../reference/analyst.md#the-postgres-mcp-card).

This guide uses the Cuttlely 2.7.3 interface. On 2.7.2, use the [Cuttlely 2.7.2 Analyst guide](https://github.com/cuttlely/cuttlely/blob/v2.7.2/docs/how-to/analyst.md).

<figure class="cl-doc-video" id="analyst-node-video">
  <video controls playsinline preload="metadata" width="1280" height="720" poster="/media/walkthroughs/analyst-nodes.webp?v=e7105ccc" aria-label="Connect a read-only PostgreSQL source to an analyst">
    <source src="/media/walkthroughs/analyst-nodes.mp4?v=42012401" type="video/mp4" />
    <track kind="captions" src="/media/walkthroughs/analyst-nodes.vtt?v=742a98c4" srclang="en" label="English" />
  </video>
  <figcaption>Connect a read-only PostgreSQL source to an analyst (51 s) · <a href="https://cuttlely.com/media/walkthroughs/analyst-nodes.mp4?v=42012401">Open video</a> · <a href="https://cuttlely.com/media/walkthroughs/analyst-nodes.vtt?v=742a98c4">English captions</a></figcaption>
</figure>

## Quick start

These steps use compact cards. The [Postgres (MCP) card reference](../reference/analyst.md#the-postgres-mcp-card) covers Classic cards, server-provided connections and connection statuses.

1. If the specialist already has a **Postgres (MCP)** card, start at step 2. Otherwise open **Add Nodes**, search for `analyst`, and add **Postgres (MCP)** from **Database**. Connect its output to the **Tools and data** input of the **Harness Specialist**.
2. Select the **Postgres (MCP)** card. If it needs a connection, choose the saved connection under **Data source → Database connection**. Wait for the **Read-only database** badge.
3. Check which tables the specialist can see.
    - For a manual scope, turn off **Advanced → Block all tables** if it’s on. In **What it can see → Tables and views**, select **Refresh**, then choose at least one table or view.
    - If the card shows **Inherited Query Lab scope** or **Saved mapped scope**, open **Query Lab** beside **Canvas** and select the connected specialist. If the tab is missing, [enable Query Lab](./query-lab.md#configuring-query-lab) first. If the credential changed, review the scope again even when the table list is the same. To review or update the scope, select **Refresh** under **Databases** and check the selection. Keep at least one table or view checked, then select **Review changes**, **Apply changes** and **Save**. Return to **Canvas** and select the card again.
4. Open **Tools it can use** (labeled **Allow free SQL (query + describe)** when pinned queries are enabled and the card has a pin). Make sure **Run SQL queries (QUERY)** is selected. New cards start with it selected. Saved cards keep their existing choices.
5. Save any remaining changes with **Save Harness**, then open **Chat**. Ask a question answerable from one of your selected tables. Expand the specialist’s row on the **Run** card to confirm it called the query tool.

Use [Query Lab](./query-lab.md) to review a specialist’s table list against a live catalog. For storage defaults, guard rules and limits, see the [Analyst nodes reference](../reference/analyst.md). [Developer setup](../reference/analyst.md#developer-setup) covers building from source and starting SQLite locally.

## Analyst nodes reference

-   <a id="credential"></a>[Credential](../reference/analyst.md#credential)
-   <a id="harness"></a>[Harness](../reference/analyst.md#harness)
-   <a id="the-postgres-mcp-card"></a>[The Postgres (MCP) card](../reference/analyst.md#the-postgres-mcp-card)
-   <a id="recent-changes"></a>[Recent changes](../reference/analyst.md#recent-changes)
-   <a id="sqlite"></a>[SQLite](../reference/analyst.md#sqlite)
-   <a id="postgres"></a>[Postgres](../reference/analyst.md#postgres)
-   <a id="workspaces"></a>[Workspaces](../reference/analyst.md#workspaces)
-   <a id="prompts"></a>[Prompts](../reference/analyst.md#prompts)
-   <a id="paging-through-large-results"></a>[Paging through large results](../reference/analyst.md#paging-through-large-results)
-   <a id="query-preview-on-the-run-card"></a>[Query preview on the run card](../reference/analyst.md#query-preview-on-the-run-card)
-   <a id="pick-the-tables-and-views-the-analyst-sees"></a>[Pick the tables and views the analyst sees](../reference/analyst.md#pick-the-tables-and-views-the-analyst-sees)
-   <a id="tick-tables-and-views"></a>[Tick tables and views](../reference/analyst.md#tick-tables-and-views)
-   <a id="what-the-model-sees"></a>[What the model sees](../reference/analyst.md#what-the-model-sees)
-   <a id="the-describe-tool"></a>[The describe tool](../reference/analyst.md#the-describe-tool)
-   <a id="how-the-selection-is-enforced"></a>[How the selection is enforced](../reference/analyst.md#how-the-selection-is-enforced)
-   <a id="checks-before-connecting"></a>[Checks before connecting](../reference/analyst.md#checks-before-connecting)
-   <a id="user-functions"></a>[User functions](../reference/analyst.md#user-functions)
-   <a id="write-your-own-rules"></a>[Write your own rules](../reference/analyst.md#write-your-own-rules)
-   <a id="how-many-tokens-it-saves"></a>[How many tokens it saves](../reference/analyst.md#how-many-tokens-it-saves)
-   <a id="real-model-check"></a>[Real-model check](../reference/analyst.md#real-model-check)
-   <a id="several-analysts-in-one-harness"></a>[Several analysts in one harness](../reference/analyst.md#several-analysts-in-one-harness)
-   <a id="safety"></a>[Safety](../reference/analyst.md#safety)
-   <a id="use-a-dedicated-read-only-login"></a>[Use a dedicated read-only login](../reference/analyst.md#use-a-dedicated-read-only-login)
-   <a id="row-cap-and-query-timeout"></a>[Row cap and query timeout](../reference/analyst.md#row-cap-and-query-timeout)
-   <a id="statement-timeout"></a>[Statement timeout](../reference/analyst.md#statement-timeout)
-   <a id="temporary-tables"></a>[Temporary tables](../reference/analyst.md#temporary-tables)
-   <a id="pinned-queries"></a>[Pinned queries](../reference/analyst.md#pinned-queries)
-   <a id="other-sql-tools"></a>[Other SQL tools](../reference/analyst.md#other-sql-tools)
-   <a id="which-setting-wins"></a>[Which setting wins](../reference/analyst.md#which-setting-wins)
-   <a id="fail-closed"></a>[Fail closed](../reference/analyst.md#fail-closed)
-   <a id="passwords-in-urls"></a>[Passwords in URLs](../reference/analyst.md#passwords-in-urls)
-   <a id="troubleshooting"></a>[Troubleshooting](../reference/analyst.md#troubleshooting)
-   <a id="use-a-tested-query-first-then-a-bounded-fallback"></a>[Use a tested query first, then a bounded fallback](../reference/analyst.md#use-a-tested-query-first-then-a-bounded-fallback)
