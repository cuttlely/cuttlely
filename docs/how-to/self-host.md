# Self-host in one command

Install **Node.js 20 or newer** and **Docker**, and start Docker. Then run:

```bash
npx cuttlely@latest start
```

The published npm package is a Docker launcher. It pulls the image tagged with the same version as the npm package, waits for readiness and opens [http://localhost:43117](http://localhost:43117). The default port is **43117**; add `--port 8080` if it is busy. Without Docker, use [Build from source](./from-source.md), which requires Node 24.

To pin this checkout’s version once it is published, use `npx cuttlely@2.7.3 start` or `ghcr.io/cuttlely/cuttlely:2.7.3`. The install commands in this guide follow the [latest published release](https://github.com/cuttlely/cuttlely/releases/latest).

Data is kept in the **`cuttlely-data` Docker volume**, mounted at `/var/cuttlely`: the database and encryption key are under `data`, uploads under `storage`, and logs under `logs`. Back up the volume, including the encryption key, before upgrading an existing installation. See [Upgrade warnings](../upgrading.md).

## Create the first account

1. Run `npx cuttlely@latest logs` and wait for the ready block with its one-time setup link and code. Log timestamps and code expiry are in UTC.
2. Open the `/setup#code=...` link. After the code is accepted, enter your name, email, password and password confirmation. The password needs at least eight characters, including a lowercase letter, an uppercase letter, a digit and a special character.
3. Create the account. You are signed in and land on **Chatflows**. Next time, use [Sign in](http://localhost:43117/signin).

The launcher enables local sign-in by default. The setup code creates only the first account; it does not designate the instance operator. [Operator onboarding](./instance-operator.md) is a separate step.

### First owner from a password hash

For an empty installation managed from host configuration, generate the hash with the image's password command. Store the password in a private `password.txt` file on a trusted machine; do not put it on the command line:

```bash
umask 077
docker run --rm -i ghcr.io/cuttlely/cuttlely:latest \
  packages/server/bin/run hash-password < password.txt > owner.hash
```

`owner.hash` contains only the password hash. Mount it as a read-only secret readable by the container's `node` user (uid 1000), set `CUTTLELY_INITIAL_OWNER_EMAIL` to the owner's email and `CUTTLELY_INITIAL_OWNER_PASSWORD_HASH_FILE` to the mounted file's path, then start. Use exactly one password source. On an empty local-password installation this creates the first owner before listening; sign in with that email and password. It never changes an existing account. Remove the initial-owner configuration and password input file after setup. See [First owner from host configuration](./sign-in.md#from-host-configuration) for Compose secret configuration.

## Stop and start again

```bash
npx cuttlely@latest stop
```

Closing the terminal does not stop the detached container. The stop command keeps its volume. Run the same `start` command to return to your existing installation.

## If startup stalls

-   If Docker cannot connect, start Docker Desktop or the Docker service. Check that `docker info` shows a server before retrying.
-   If no browser opens, open the URL printed by the launcher. On a headless host, use `--no-open` and a private port forward to reach it.
-   If the container is running, check `/api/v1/ping/live` and then `/api/v1/ping` on that URL. The first checks the process. Wait for the second to return `pong` before creating an account. If readiness keeps failing, inspect `docker logs cuttlely` locally. The logs may include a setup link, so keep them private.
-   If the sign-in page appears after a restart, use the original owner's account. Keep the data volume and its encryption key in place.

## Container alternative

With Docker running, this command uses the published `latest` image and the same port, volume and environment paths as the npm launcher. Node is not needed on the host:

```bash
docker run -d --name cuttlely --restart unless-stopped --init --stop-timeout 35 \
  -p 43117:43117 -v cuttlely-data:/var/cuttlely \
  -e HOST=0.0.0.0 -e PORT=43117 \
  -e DATABASE_PATH=/var/cuttlely/data -e SECRETKEY_PATH=/var/cuttlely/data \
  -e BLOB_STORAGE_PATH=/var/cuttlely/storage -e LOG_PATH=/var/cuttlely/logs \
  -e CUTTLELY_DATA_DIR=/var/cuttlely \
  -e CUTTLELY_HERMES_HOME=/var/cuttlely/hermes -e HERMES_HOME=/var/cuttlely/hermes \
  -e CUTTLELY_ETL_DIR=/var/cuttlely/etl -e CUTTLELY_INSTALL=docker \
  ghcr.io/cuttlely/cuttlely:latest
```

The server sizes its own heap at startup (about 65% of the container's memory by default). To choose a size, set a memory target in **Admin → Server Settings → Advanced → Memory**. See [Server settings](./server-settings.md#server-heap-memory-target).

Use `docker logs cuttlely` for the setup link, `docker stop cuttlely` to stop, and `docker start cuttlely` to restart. The volume is kept. Choose either the launcher or this alternative for a new installation; both use the same container name and volume. For Compose, backups and storage configuration, see [Docker](./docker.md).

[Try the GRASP sales dashboard](./grasp-sales-demo.md).
