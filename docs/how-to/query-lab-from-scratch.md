# Set up Query Lab from scratch

Give one specialist access to the bakery’s products table. You’ll load the sample bakery, connect it to an Agent Team and check that Query Lab saves the specialist’s table selection.

[Sign in](./first-sign-in.md) as the owner on a fresh Cuttlely install using the 2.7.3 interface. You need a disposable PostgreSQL server that Cuttlely can reach, a PostgreSQL account that can create a database and a login role, and the client tools `createdb` and `psql`. Have the administrator login details ready for those commands. You can finish the catalog and scope exercise without a model key.

## Load the bakery sample

1. Open the built-in [bakery sample SQL file](../../samples/demo/bakery/bakery-postgres.sql) on GitHub and select **Download raw file**. Save it as `bakery-postgres.sql`. In a terminal in the folder where you saved it, replace the example host, port and username below with the connection settings for your PostgreSQL administrator. If prompted, enter that account’s password.

    ```bash
    export PGHOST=your-postgres-host PGPORT=5432 PGUSER=your-admin-user
    createdb bakery
    psql -X -v ON_ERROR_STOP=1 -d bakery -f bakery-postgres.sql
    ```

2. In the same terminal, run `psql -X -d bakery` to connect as the database owner. Create a dedicated read-only login for two sample tables. Choose and save its password when `\password` prompts.

    ```sql
    CREATE ROLE bakery_reader LOGIN;
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    GRANT CONNECT ON DATABASE bakery TO bakery_reader;
    GRANT USAGE ON SCHEMA public TO bakery_reader;
    GRANT SELECT ON public.products, public.stores TO bakery_reader;
    \password bakery_reader
    \q
    ```

    In the disposable `bakery` database, the `REVOKE` prevents the login from inheriting permission to create objects in the `public` schema. See [Use a dedicated read-only login](../reference/analyst.md#use-a-dedicated-read-only-login) for more about these grants.

3. Assemble the URL for the `bakery_reader` login and the `bakery` database.

    ```text
    postgresql://bakery_reader:[encoded password]@HOST:PORT/bakery
    ```

    Replace `HOST` and `PORT` with the PostgreSQL address and port reachable **from the Cuttlely server**. For PostgreSQL on the Docker host, use `host.docker.internal` when it’s configured and the port the host exposes. If both services are on the same Docker Compose network, use the PostgreSQL service name and its container port (usually `5432`). Inside a container, `localhost` refers to that container.

    Replace `[encoded password]`, including the brackets, with the password you set in step 2 after percent-encoding it. For example, `@` becomes `%40`, `:` becomes `%3A`, `/` becomes `%2F`, and `%` becomes `%25`. To encode the password in a private terminal with Bash and Node.js, run the following and copy the output into the password part of the URL.

    ```bash
    IFS= read -r -s -p 'Reader password: ' reader_password
    printf '\n'
    printf '%s' "$reader_password" | node -e 'console.log(encodeURIComponent(require("node:fs").readFileSync(0, "utf8")))'
    unset reader_password
    ```

    Keep the password and complete URL private.

## Connect the sample team

1. In Classic, open **Build → Harness · Agent Team**. In New UI, open **Studio → Harness · Agent Team**.
2. Select **Start from template**, open **Chief of Staff Harness**, and select **Use Template**. The **Postgres (MCP)** card is already connected to the `analyst` specialist.
3. Select the model card connected to **Harness Prime** and use **Delete** on that card. It may be **xAI Grok** or a model that the template picked for a saved credential. Removing the model keeps this exercise in **Draft** while you set the scope.
4. Select **Postgres (MCP)**. Under **Data source → Database connection**, choose **Create New**. Set **Credential Name** to `Bakery read-only`, paste the URL you assembled into **Postgres URL**, and select **Add**. Check for the **Read-only database** message.
5. Under **Tools it can use**, select **Run SQL queries (QUERY)**. Close the card settings. Select **Save Harness**, name the team `bakery-query-lab`, and select **Save**. Check for **Draft** in the header.

## Choose and verify the table

1. Select **Set Up Query Lab**, turn on **Enable Query Lab**, then select **Enable Without AI**. Close **Harness Configuration** and select **Query Lab** beside **Canvas**.
2. Under **Specialists**, select **analyst**. Under **Databases**, select **Refresh**. Look for `public.products` and `public.stores`. Tick only `public.products`. Query Lab calls the list of allowed tables a _scope_.
3. Select **Review changes**. Check that the plan gives the analyst one table, then select **Apply changes** and **Save**.
4. Reload the page. Open **Query Lab** again, select **analyst**, and check that `public.products` is selected and `public.stores` is clear. **Using saved tables** and **1 table** confirm the analyst’s saved scope.

![Query Lab with the analyst selected, the products table checked and the stores table unchecked](../images/tutorials/query-lab-saved.png)

See the [Query Lab guide](./query-lab.md) for existing teams, other sources and publishing. For the database card and its permissions, see [Analyst nodes](./analyst.md).
