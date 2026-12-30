# Render

Use this guide to run Cuttlely on [Render](https://render.com) with the Blueprint in this repository. A Blueprint is a YAML file that describes services. Render creates them from the Dashboard. You get a public HTTPS address, a Postgres database, and a disk that keeps Cuttlely's files across deploys. People sign in with WorkOS.

Use Render when a team needs one shared Cuttlely on the internet. On your own computer, use [Docker](./docker.md) or [From source](./from-source.md). Both stay on SQLite.

For timeout and streaming concepts that also apply to managed gateways, see the [reverse proxy guide](./reverse-proxy.md). The Blueprint already sets its required proxy hop count.

The Blueprint in [`render.yaml`](../../render.yaml) pulls the published Cuttlely image from GitHub Container Registry. The repository supplies the infrastructure definition; Render does not build the application from its source. The standard Blueprint pins the image version for this checkout. During release preparation, deploy from the tag for a [published release](https://github.com/cuttlely/cuttlely/releases/latest). Custom deployments can pin a verified image digest. Verify the resulting deployment before moving traffic. [Render image deployment reference](https://render.com/docs/deploying-an-image).

## Deploying on ephemeral storage

The supplied Blueprint attaches a disk. To operate a diskless service with 1.7.15, use a durable PostgreSQL database and set the database connection, `CUTTLELY_APP_DATABASE_STORES=1` and a stable `CUTTLELY_SECRETKEY_OVERWRITE` on every web service and worker before first boot. Optionally configure a private S3-compatible bucket for application files. The service still needs writable temporary space.

For an existing service, back up the original volume and encryption key **before** changing environment variables or deploying an image. An ephemeral filesystem can disappear on that very deploy. Recover the backup onto temporary persistent storage if necessary, perform the applicable migrations there, and rehearse with empty web and worker directories. A new empty PostgreSQL database alone cannot recover an existing SQLite application. [Choose the matching migration and verify recovery](./postgres-side-stores.md).

## What the Blueprint creates

| Resource               | Value in `render.yaml`                                                                                                                                                                                                                                                      |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web service `cuttlely` | `runtime: image`, pulled from the version-pinned `image.url` in the Blueprint. It uses the image’s standard entrypoint and bundled runtime assets.                                                                                                                          |
| Web plan               | `1c-2g` (Standard): one CPU and 2 GB of RAM for light QA. Use `2c-4g` as a starting point for general use. Concurrent evaluations and browser specialists may need `2c-8g`.                                                                                                 |
| Instances              | `numInstances: 1`. A service with a disk can't be scaled out.                                                                                                                                                                                                               |
| Disk `cuttlely-data`   | 10 GB at `/var/cuttlely`. It can grow later and can't shrink.                                                                                                                                                                                                               |
| Health check           | `GET /api/v1/ping/live`. It returns 503 during the boot compile gate on the first boot only, or while the application database is unreachable. A runtime-only failure keeps UI traffic available. Strict `/api/v1/ping` is a separate monitoring and agent-readiness check. |
| Deploys                | `autoDeployTrigger: off` affects Git-based services, not image-backed services or Blueprint sync. Use Blueprint **Auto Sync: No** for controlled upgrades.                                                                                                                  |
| Database `cuttlely-db` | Postgres 16, plan `basic-1gb`, database and user `cuttlely`                                                                                                                                                                                                                 |
| Region                 | `oregon` for both, so the service reaches the database on Render's internal network                                                                                                                                                                                         |
| Preview environments   | Off (`previews.generation: off`)                                                                                                                                                                                                                                            |

The repository never calls the Render API. You apply the Blueprint in the Dashboard yourself.

## Before you start

-   A Render workspace that can create paid services. The web plan, the disk, and the database plan are all paid. Disks aren't available on the free plan.
-   Access to this repository from Render, through your Git provider.
-   A WorkOS AuthKit application. The values you need are in [WorkOS AuthKit setup](../identity/workos-authkit-setup.md). The redirect URIs come after the deploy, when you know the service's address.
-   The email of the first owner. It goes in `CUTTLELY_BOOTSTRAP_EMAIL`.

## Apply the Blueprint

1. In the Render Dashboard, select **New** > **Blueprint**.
2. Select **Connect** next to this repository.
3. Give the Blueprint a name and select the `main` branch. Leave **Blueprint Path** empty, so Render uses `render.yaml` at the repository root.
4. Render asks for a value for each variable marked `sync: false`:

    | Variable                   | Value                                                                                                             |
    | -------------------------- | ----------------------------------------------------------------------------------------------------------------- |
    | `WORKOS_API_KEY`           | From WorkOS.                                                                                                      |
    | `WORKOS_CLIENT_ID`         | From WorkOS.                                                                                                      |
    | `WORKOS_REDIRECT_URI`      | `https://<your-service>.onrender.com/api/v1/auth/callback`. Fix it after the first deploy if the address differs. |
    | `WORKOS_COOKIE_PASSWORD`   | A random value of at least 32 characters for the AuthKit setup test. Current sessions use the database.           |
    | `CUTTLELY_BOOTSTRAP_EMAIL` | The verified email of the first owner.                                                                            |

    Render asks only now, when the Blueprint is created. Later Blueprint syncs ignore `sync: false` variables. To change one, edit it on the service's **Environment** page.

    Configure sign-in on the host before browser setup. For WorkOS, supply its credentials, redirect URI and bootstrap email on **Environment**, then restart/redeploy. If you use local sign-in first, explicitly enable `CUTTLELY_LOCAL_ADMIN=true` on the host and restart; the log's setup link creates only the first account. A setup code cannot configure AuthKit or designate an operator. See [When nobody can sign in yet](./sign-in.md#when-nobody-can-sign-in-yet).

5. Confirm that the configured image is published and available, review the resources, then select **Deploy Blueprint**.

For controlled releases, set **Auto Sync** to **No** on the Blueprint’s **Settings** page after creation, before later image-pin changes reach its linked branch. Existing Blueprints need the same setting. Blueprint sync can redeploy affected services when `image.url` changes; the service’s `autoDeployTrigger: off` does not prevent this. [Blueprint sync controls](https://render.com/docs/infrastructure-as-code#disabling-automatic-sync).

Render creates the database, the disk, and the service, then pulls the configured image. Render shows the address on the service page, for example `https://your-service.onrender.com`. Wait for the deploy to become **Live**, then check strict readiness and a representative saved-team request. The liveness check alone does not establish that execution tools are ready.

The Blueprint uses application liveness so a runtime-only failure does not remove the UI and operator recovery routes from traffic. On an existing service, verify **Health Check Path** is `/api/v1/ping/live` after upgrading; also check any custom gateway or load balancer. Use strict `/api/v1/ping` separately for monitoring. Both endpoints remain unauthenticated and expose the existing runtime, Analyst and database headers. On exhaustion, recovery runs inside the image: Node keeps serving during the 300-second cooldown, then the whole stack restarts in place with a fresh burst. The Blueprint does not enable the optional container-exit mode. On a containment restart only, shutdown is capped at five seconds and the boot wait at ten seconds, leaving 45 seconds for Node/database startup before Render's [60-second running-instance restart threshold](https://render.com/docs/health-checks). The first cold startup keeps its existing compile gate; an unreachable database still fails liveness. [Health checks and restart timing](./docker.md#health-checks) · [Runtime recovery](./server-settings.md#agent-runtime-recovery).

**Stopping and deploys.** The persistent-disk Blueprint uses Render's default shutdown delay. Cuttlely stops admitting work and drains active requests for up to 25 seconds. After a replacement, wait for readiness and verify a representative run. If you change the Cuttlely drain timeout, make sure it fits the host's shutdown budget.

## Point WorkOS at the service

In WorkOS, set these URIs to the service's real address:

| WorkOS field       | Value                                                    |
| ------------------ | -------------------------------------------------------- |
| Redirect URI       | `https://your-service.onrender.com/api/v1/auth/callback` |
| Sign-out URI       | `https://your-service.onrender.com/signin`               |
| Initiate login URI | `https://your-service.onrender.com/api/v1/auth/login`    |

`WORKOS_REDIRECT_URI` on the service must match the redirect URI exactly. After you change it on the **Environment** page, save and redeploy the service.

## First sign-in

1. Open `https://your-service.onrender.com/signin`. The page shows **Sign in with WorkOS**.
2. Sign in with the email in `CUTTLELY_BOOTSTRAP_EMAIL`. You become the owner.
3. Add other people under **Admin** > **Users**, then send each person the one-time invite link **Add User** shows. They join only through that link. See [Invite people](./sign-in.md#invite-people).

Tenant ownership does not confer server-wide administration; use [operator onboarding](./instance-operator.md) for the explicit panel designation with host-log proof.

WorkOS is the durable selected method, so `/signin` has no ordinary password form. `CUTTLELY_LOCAL_ADMIN` is not in `render.yaml` and is not needed for [owner recovery](#recover-access).

Model keys are not environment variables here. The Blueprint has no `OPENAI_API_KEY` or `XAI_API_KEY`. Save keys under **Credentials** in the app.

## Settings in the Blueprint

The app database is Postgres. Cuttlely does not read `DATABASE_URL`. It reads the separate `DATABASE_*` variables, which the Blueprint fills from `cuttlely-db`.

| Variable                               | Blueprint value             | Notes                                                                                                                                                            |
| -------------------------------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                                 | set by Render               | Don't set it in the file.                                                                                                                                        |
| `HOST`                                 | `0.0.0.0`                   |                                                                                                                                                                  |
| `NODE_OPTIONS`                         | `--max-old-space-size=4096` | Host heap override; wins over the memory target. Remove it to enable the saved target or auto (65% of container memory).                                         |
| `DATABASE_TYPE`                        | `postgres`                  |                                                                                                                                                                  |
| `DATABASE_HOST`                        | from `cuttlely-db`          | The internal host.                                                                                                                                               |
| `DATABASE_PORT`                        | from `cuttlely-db`          | The server's default is `5432` when it's unset.                                                                                                                  |
| `DATABASE_NAME`                        | from `cuttlely-db`          |                                                                                                                                                                  |
| `DATABASE_USER`                        | from `cuttlely-db`          |                                                                                                                                                                  |
| `DATABASE_PASSWORD`                    | from `cuttlely-db`          |                                                                                                                                                                  |
| `DATABASE_SSL`                         | `false`                     | The internal host doesn't use TLS. An external address would need `true`.                                                                                        |
| `DATABASE_PATH`                        | `/var/cuttlely/data`        | A directory. App rows are in Postgres. The key files live here.                                                                                                  |
| `SECRETKEY_PATH`                       | `/var/cuttlely/data`        |                                                                                                                                                                  |
| `BLOB_STORAGE_PATH`                    | `/var/cuttlely/storage`     | Uploads.                                                                                                                                                         |
| `STORAGE_TYPE`                         | `local`                     | Files go on the disk.                                                                                                                                            |
| `CUTTLELY_DATA_DIR`                    | `/var/cuttlely`             | Harness records and version history (`/var/cuttlely/versions`).                                                                                                  |
| `CUTTLELY_HERMES_HOME`                 | `/var/cuttlely/hermes`      | Compatibility path for existing runtime state during an upgrade or rollback.                                                                                     |
| `CUTTLELY_ETL_DIR`                     | `/var/cuttlely/etl`         | ETL runs, local vector stores, and uploads. See [ETL](./etl.md#settings).                                                                                        |
| `LOG_PATH`                             | `/var/cuttlely/logs`        | Also shown under **Admin** > **Logs** for an owner or a role with `logs:view`. Presets use a range token on the server clock. Redaction runs on the joined text. |
| `TRUST_PROXY`                          | `1`                         | One Render proxy hop.                                                                                                                                            |
| `WORKOS_*`, `CUTTLELY_BOOTSTRAP_EMAIL` | `sync: false`               | Entered when you create the Blueprint.                                                                                                                           |
| `FLOWISE_SECRETKEY_OVERWRITE`          | generated                   | The credential encryption key. Render generates it once and keeps it.                                                                                            |
| `CUTTLELY_ANALYST`                     | not set                     | Unset is Auto. Set `off` on the Environment page to turn the private store off. See [Analyst database](#analyst-database).                                       |
| `CUTTLELY_POSTGRES_URL`                | not set                     | See [Analyst database](#analyst-database).                                                                                                                       |
| `CUTTLELY_LOCAL_ADMIN`                 | not set                     | WorkOS stays the ordinary method; owner recovery remains available.                                                                                              |
| `CUTTLELY_VERSIONS`                    | not set                     | Version history is on. Set `off` on the **Environment** page to turn it off.                                                                                     |
| `CUTTLELY_DRAFTS`                      | not set                     | Drafts are on. Set `off` on the **Environment** page to save to Live.                                                                                            |

A Blueprint sync sets every variable that has a value in the file back to that value. Change those in `render.yaml`. Variables the file doesn't list, such as `CUTTLELY_ANALYST`, stay as you set them in the Dashboard.

## Server heap memory target

The Blueprint keeps `NODE_OPTIONS=--max-old-space-size=4096` for existing installations. That host value wins over **Server heap memory target** (`CUTTLELY_MEMORY_TARGET_MB`). To enable automatic sizing, the instance operator must remove `NODE_OPTIONS` from the service configuration and its Blueprint, then restart. A later Blueprint sync restores any value still declared there.

With no host heap flag, **Admin → Server Settings → Advanced → Memory** accepts `auto` (default) or a whole number of MB at least 512. Save and restart to apply. Auto uses about 65% of container memory, with a 512 MB floor: a 2 GB plan gets 1331 MB, leaving room for the harness, executor broker, Python children and native allocations. Explicit targets are clamped to the detected memory limit and the boot line says when that happens. Invalid targets warn and use auto; a helper failure warns and preserves the original Node options. A host `CUTTLELY_MEMORY_TARGET_MB` wins over a saved value and locks the field. [Detection, worker budgets and heap limits](./docker.md#server-heap-memory).

## Analyst database

Analyst storage is Auto when `CUTTLELY_ANALYST` is unset. Set it to `off` on the service's **Environment** page to turn the private store off. The Blueprint leaves that variable and `CUTTLELY_POSTGRES_URL` out on purpose, so a later sync doesn't clear a Dashboard value of `off`.

With `auto`, Cuttlely creates an `analyst` schema in `cuttlely-db` and a login that can't read the app's tables. The `cuttlely-db` user has to be allowed to create roles, and Render's managed Postgres often doesn't allow it. When it can't, analyst mode stops. It doesn't fall back to the app's login. Then create a separate database and set `CUTTLELY_POSTGRES_URL` to it. Don't use the connection string of `cuttlely-db`: the tool refuses it. If that host requires TLS, add `sslmode` to the URL yourself. Cuttlely doesn't add it.

What auto mode creates, which URL wins, and the canvas steps are in [Analyst mode](./analyst.md).

## Deploys and data

-   Publishing another image under a tag does not itself trigger a deploy. Applying a Blueprint change can redeploy affected services, including an image-backed service. Update the saved image reference or select **Manual Deploy → Deploy latest reference** for the configured reference. [Image deploy triggers](https://render.com/docs/deploying-an-image#triggering-a-deploy).
-   With a disk attached, Render stops the old instance before it starts the replacement, so plan for a short outage. [Persistent disk limits](https://render.com/docs/disks#disk-limitations-and-considerations).
-   A browser tab left open across a deploy or a restart can fail to load part of a page, because the files it asks for were replaced or the server was not answering yet. The page then shows **Loading the latest version of this page…**, checks `/api/v1/ping` until the server answers (for up to about a minute), and reloads once. If the server does not answer in that time, or the part still fails right after that reload, the page says it could not be loaded and shows **Reload**; reload again once the service is live. Files under `/assets/` have content-based names and are sent with `Cache-Control: public, max-age=31536000, immutable`; a name that is not in the current build answers 404. The page itself is sent with `Cache-Control: no-cache`, so a browser checks for a new build on every load.
-   Everything Cuttlely writes outside Postgres is on the disk at `/var/cuttlely`: the key files, uploads, harness records, the agent runtime home, ETL files, logs, and version history. Render takes a snapshot of the disk every day, and you can restore one from the service's **Disk** page.
-   Render backs up paid Postgres databases continuously, for point-in-time recovery. The window depends on your workspace plan.
-   Keep `FLOWISE_SECRETKEY_OVERWRITE`. If it changes or is lost, stored credentials can't be read.

## Upgrade the image

1. Back up the application database, `/var/cuttlely` and the original installation encryption key. Record the current image reference so it remains available for rollback. Read the target release’s [upgrade notes](../upgrading.md).
2. Select a published `linux/amd64` Cuttlely image. The standard Blueprint pins `ghcr.io/cuttlely/cuttlely:<published-version>` to the repository’s released version. For a custom deployment, Render also accepts `ghcr.io/cuttlely/cuttlely@sha256:<verified-digest>`. A digest identifies exact bytes; keep that artifact available in the registry. Upcoming release notices do not establish that its image is published.
3. For a Blueprint-managed service, first set the Blueprint’s **Auto Sync** to **No** before changing its linked image pin. Once the chosen image is available and qualified, update the reference, review all resource changes and select **Manual sync** on the Blueprint page. For an independently managed service, update the saved reference under **Settings → Image**. Preserve the existing database bindings, disk, environment values and installation key. A one-off deploy override does not update the reference used by later deploys.
4. Wait for the selected deploy to become **Live**. Confirm the application version, strict `/api/v1/ping` readiness and actual execution through the saved teams that use the service. For file workflows, download and open a generated file through the original caller’s authenticated link.

Render pulls the image again for replacement instances and deploys. Keep the previous verified image available until the upgrade rehearsal succeeds. Changing an image does not reverse a database migration or restore stored data; use the [rollback procedure](../reference/kraken-native-runtime.md#rollback).

## Move an existing source service to the image

Render supports [changing an existing service’s source and runtime](https://render.com/docs/native-runtimes#changing-a-services-runtime). Keep the existing service so its database connection, disk and environment can be retained.

1. Before changing the source, record the existing service, database and disk identities, mount path, health check, environment and original encryption key privately, and verify the backups described above. Keep the disk mounted at `/var/cuttlely` and keep the same database and file-storage settings.
2. For a Blueprint-managed service, disable Blueprint auto-sync as above before editing the linked file. Keep its existing service name, database references, disk and environment configuration. Change `runtime` to `image`, set `image.url` to the chosen published version or verified digest, and remove Git/build fields such as `repo`, `branch`, `rootDir`, `dockerfilePath`, `dockerContext` and `buildFilter`. Use the image’s standard entrypoint. Once the image is available and qualified, review and manually sync the updates to the existing service; do not accept replacement database or disk resources.
3. For a service managed directly in the Dashboard, open **Settings → Build → Source → Edit**, choose the prebuilt image as the new source, then review and deploy. Keep the same service and retained settings. The Blueprint and Dashboard must agree if the service remains Blueprint-managed, or a later sync can replace the chosen reference.
4. Confirm the original disk and database are still attached, the encryption key is unchanged, the expected image is live, and the readiness and saved-team checks above pass.

A source builder can refuse extraction of the executor’s character-device entries with `operation not permitted`. Use a prebuilt image that passed the image execution checks, then verify it on the target service. Build completion or an accepted deploy request alone is not runtime verification. [Execution prerequisites](../reference/kraken-native-runtime.md#run-saved-shell-and-python-workloads-offline).

## Recover access

When WorkOS sign-in isn't working, use the always-available owner recovery page. It does not require `CUTTLELY_LOCAL_ADMIN`:

1. On the service's **Shell** page, in the app folder `/usr/src/cuttlely`, run recovery as the application OS user: `setpriv --reuid=node --regid=node --init-groups -- pnpm user --email you@example.com`, then type a password for the existing owner. A root invocation is refused when the data directory belongs to `node`; do not change its ownership to bypass the check.
2. Open `/owner-recovery` and sign in with that owner email and password. `/signin` continues to show **Sign in with WorkOS** and **Owner recovery** because WorkOS remains the durable selected method.
3. Fix the WorkOS configuration and restart. Environment settings configure the WorkOS candidate; they do not change the durable selection. The instance operator with active ownership can change the ordinary method, when needed, under **Admin** > **Auth / SSO**.

More about the local account: [Sign in](./sign-in.md).

## Troubleshooting

| You see                                                    | What to do                                                                                                                                                                                                                        |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The health check stays red                                 | Check the service logs. Usually the instance ran out of memory, or Postgres isn't reachable. A browser specialist starts Chromium on the same instance.                                                                           |
| `Sign-in is not configured.`                               | Configure WorkOS on **Environment**, restart/redeploy and sign in through WorkOS. For local first-account setup, host-enable `CUTTLELY_LOCAL_ADMIN=true` before opening the account-only setup link; it cannot configure AuthKit. |
| WorkOS shows a redirect URI error                          | The redirect URI in WorkOS and `WORKOS_REDIRECT_URI` must match exactly, including `https://` and `/api/v1/auth/callback`.                                                                                                        |
| `First-user setup is not available.`                       | On an empty database, `CUTTLELY_BOOTSTRAP_EMAIL` is unset or doesn't match the email you signed in with. Fix it on the **Environment** page.                                                                                      |
| A WorkOS variable is empty after you changed the Blueprint | Render asks for `sync: false` values only when the Blueprint is created. Set them on the **Environment** page.                                                                                                                    |
| A Dashboard change to a variable came back after a sync    | The variable has a value in `render.yaml`, and the sync set it back. Change it in the file.                                                                                                                                       |
| Analyst mode stops with a role error                       | `cuttlely-db` can't create roles. Set `CUTTLELY_POSTGRES_URL` to a separate database. See [Analyst database](#analyst-database).                                                                                                  |
| `Failed to fetch dynamically imported module`              | A file was asked for during a deploy or a restart. The page reloads once the server answers; if it stays, reload the tab once the service is live.                                                                                |
| Stored credentials stop working                            | `FLOWISE_SECRETKEY_OVERWRITE` changed. Put the original value back.                                                                                                                                                               |

WorkOS setup field by field: [WorkOS AuthKit setup](../identity/workos-authkit-setup.md).
