# Cuttlely worker image

Cuttlely does not pull a worker image. Harness turns run in the Cuttlely process. The install is the repository root `docker-compose.yml` (SQLite, port 43117). See the root [README](../../README.md).

`docker-compose.yml` in this folder builds [Dockerfile](./Dockerfile) from this repository and tags it `cuttlely-worker:local`. The worker uses the application's native build and pinned assets, starts the bundled Python/Bash executor, drops to the serving user, and starts the BullMQ worker with its health endpoint. It retains `/home/node/.cuttlely` for its data, including existing volume mounts.

The worker Dockerfile is generated from the root Dockerfile with `node scripts/sync-worker-dockerfile.mjs`. Native source checks reject drift. Compose uses the image entrypoint so it cannot bypass execution startup. See [execution permissions and limits](../../docs/reference/kraken-native-runtime.md#run-saved-shell-and-python-workloads-offline).

This is the legacy BullMQ layout, not the normal install. Physical native-execution checks cover the shared assets and application routes; the complete Redis/BullMQ layout has not been rehearsed for this change.
