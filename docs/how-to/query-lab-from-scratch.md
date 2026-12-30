# Set up Query Lab from scratch

Give one specialist access to the bakery’s products table. You’ll load the sample bakery, connect it to an Agent Team and check that Query Lab saves the specialist’s table selection.

[Sign in](./first-sign-in.md) as the owner on a fresh Cuttlely install using the 2.7.3 interface. You need a disposable PostgreSQL server that Cuttlely can reach, permission to create a database and login there, and the PostgreSQL client tools `createdb` and `psql`. You can finish the catalog and scope exercise without a model key.

## Load the bakery sample

1. Open the built-in [bakery sample SQL file](../../samples/demo/bakery/bakery-postgres.sql) on GitHub and select **Download raw file**. Save it as `bakery-postgres.sql`. In a terminal in the folder where you saved it, set the host, port and administrator username for your disposable PostgreSQL server. Replace the example values with the settings your PostgreSQL client uses to connect.

    ```bash
    export PGHOST=your-postgres-host PGPORT=5432 PGUSER=your-admin-user
    createdb bakery
    psql -X -v ON_ERROR_STOP=1 -d bakery -f bakery-postgres.sql
    ```

2. In the same terminal, run `psql -X -d bakery` to connect as the database owner. Create a dedicated read-only login for two sample tables. Set its password when `\password` prompts, then keep the resulting connection URL private.

    ```sql
    CREATE ROLE bakery_reader LOGIN;
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    GRANT CONNECT ON DATABASE bakery TO bakery_reader;
    GRANT USAGE ON SCHEMA public TO bakery_reader;
    GRANT SELECT ON public.products, public.stores TO bakery_reader;
    \password bakery_reader
    ```

    In the disposable `bakery` database, the `REVOKE` prevents the login from inheriting permission to create objects in the `public` schema. Use the database host and port reachable **from the Cuttlely server** when you make the connection URL. With Docker, `localhost` inside Cuttlely points to its own container. See [Use a dedicated read-only login](../reference/analyst.md#use-a-dedicated-read-only-login) for connection details.

## Connect the sample team

1. In Classic, open **Build → Harness · Agent Team**. In New UI, open **Studio → Harness · Agent Team**.
2. Select **Start from template**, open **Chief of Staff Harness**, and select **Use Template**. The **Postgres (MCP)** card is already connected to the `analyst` specialist.
3. Select the model card connected to **Harness Prime** and use **Delete** on that card. It may be **xAI Grok** or a model that the template picked for a saved credential. Removing the model keeps this exercise in **Draft** while you set the scope.
4. Select **Postgres (MCP)**. Under **Data source → Database connection**, choose **Create New**. Set **Credential Name** to `Bakery read-only`, enter the **Postgres URL** for `bakery_reader`, and select **Add**. Check for the **Read-only database** message.
5. Under **Tools it can use**, select **Run SQL queries (QUERY)**. Close the card settings. Select **Save Harness**, name the team `bakery-query-lab`, and select **Save**. Check for **Draft** in the header.

## Choose and verify the table

1. Select **Set Up Query Lab**, turn on **Enable Query Lab**, then select **Enable Without AI**. Close **Harness Configuration** and select **Query Lab** beside **Canvas**.
2. Under **Specialists**, select **analyst**. Under **Databases**, select **Refresh**. Look for `public.products` and `public.stores`. Tick only `public.products`. Query Lab calls the list of allowed tables a _scope_.
3. Select **Review changes**. Check that the plan gives the analyst one table, then select **Apply changes** and **Save**.
4. Reload the page. Open **Query Lab** again, select **analyst**, and check that `public.products` is selected and `public.stores` is clear. **Using saved tables** and **1 table** confirm the analyst’s saved scope.

![Query Lab with the analyst selected, the products table checked and the stores table unchecked](../images/tutorials/query-lab-saved.png)

See the [Query Lab guide](./query-lab.md) for existing teams, other sources and publishing. For the database card and its permissions, see [Analyst nodes](./analyst.md).
