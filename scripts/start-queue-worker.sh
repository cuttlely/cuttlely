#!/usr/bin/env bash
# The shared image entrypoint starts the sandbox and drops to the serving user.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
node "$ROOT/docker/worker/healthcheck/healthcheck.js" &
health_pid=$!
(
    cd "$ROOT/packages/server/bin"
    exec node ./run worker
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
