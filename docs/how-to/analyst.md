# Analyst nodes

<a id="analyst-mode"></a>

Open a saved [agent team](./harnesses.md)’s canvas. If you land on the team page, select **Open canvas**. Use **Postgres (MCP)** to give a specialist a place to query data. The sandbox can create and update its own tables. A connection to your PostgreSQL data is read-only.

## Quick start

1. Open **Add Nodes**, search for `analyst`, and add **Postgres (MCP)** from **Database**. Connect its output to the **Tools and data** input of a **Harness Specialist**.
2. Select the Postgres (MCP) card and look at **Data source**.
    - **Sandbox.** Leave **Database connection** empty and confirm the **Sandbox** badge before trying a question that creates sample rows.
    - **Read-only database.** The badge can appear even when **Database connection** is empty if the server has a default reporting database. To use a specific PostgreSQL database, choose a saved connection with a dedicated read-only login. Pick the tables or views under **What it can see**. [Restrict the table list](../reference/analyst.md#pick-the-tables-and-views-the-analyst-sees).
    - **Not connected.** Choose a connection, or ask your administrator whether the sandbox is enabled.
3. Under **Tools it can use**, select **Run SQL queries (QUERY)** for a database connection or **Run SQL in the practice store (QUERY)** for a sandbox. New cards start with this action selected. Saved cards keep their existing choices.
4. Select **Save Harness**, then open **Chat**. With a sandbox, try asking “Create a sample tasks table with three rows, then show only the open tasks.” With a read-only connection, ask a question answerable from one of your selected tables. Use the **Run** card to confirm that the specialist called the tool.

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
