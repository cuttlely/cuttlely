#!/usr/bin/env bash
# The shared image entrypoint starts the sandbox and drops to the serving user.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [[ -z "${CUTTLELY_QUEUE_INNER:-}" ]]; then
    export CUTTLELY_QUEUE_INNER=1
    exec node "$ROOT/packages/server/bin/coordinator-supervisor.cjs" "$ROOT/scripts/start-queue-worker.sh" "$@"
fi

# Load host and saved Server settings before sizing this worker.
SETTINGS_ENV_CLI="$ROOT/packages/server/dist/settings/env-cli.js"
if [[ -f "$SETTINGS_ENV_CLI" ]]; then
    exec {settings_fd}< <(node "$SETTINGS_ENV_CLI" worker)
    settings_pid=$!
    while IFS= read -r -d '' pair <&"$settings_fd"; do
        if [[ "${pair%%=*}" =~ ^[A-Z][A-Z0-9_]*$ ]]; then
            export -- "$pair"
        fi
    done
    exec {settings_fd}<&-
    if wait "$settings_pid"; then
        :
    else
        settings_status=$?
        if [[ "$settings_status" -eq 77 ]]; then exit 77; fi
        if [[ "$settings_status" -eq 3 || -n "${CUTTLELY_SERVER_SETTINGS_POSTGRES_URL:-}" ]]; then exit 1; fi
    fi
fi

# Server heap target. Keep the computed options out of settings loaders and runtime helpers.
server_node_options="${NODE_OPTIONS:-}"
if memory_target_options="$(node "$ROOT/scripts/memory-target.mjs")"; then
    server_node_options="$memory_target_options"
else
    echo 'Warning: Cuttlely heap helper failed. Leaving NODE_OPTIONS unchanged.' >&2
fi
# End server heap target.

node "$ROOT/docker/worker/healthcheck/healthcheck.js" &
health_pid=$!
(
    cd "$ROOT/packages/server/bin"
    NODE_OPTIONS="$server_node_options" exec node ./run worker
) &
worker_pid=$!
stop() {
    kill -TERM "$worker_pid" "$health_pid" 2>/dev/null || true
}
trap stop TERM INT
status=0
wait "$worker_pid" || status=$?
while kill -0 "$worker_pid" 2>/dev/null; do
    status=0
    wait "$worker_pid" || status=$?
done
kill -TERM "$health_pid" 2>/dev/null || true
wait "$health_pid" || true
exit "$status"
