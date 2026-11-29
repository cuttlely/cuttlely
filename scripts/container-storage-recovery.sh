#!/usr/bin/env bash
# Exercise signed team workloads on the native image with a disposable PostgreSQL instance.
set -euo pipefail

image="${1:?Pass the locally built Cuttlely image tag}"
fixture="cuttlely-storage-$(openssl rand -hex 8)"
database="$fixture-db"
web="$fixture-web"
export POSTGRES_PASSWORD DATABASE_PASSWORD CUTTLELY_SECRETKEY_OVERWRITE
POSTGRES_PASSWORD="$(openssl rand -hex 32)"
DATABASE_PASSWORD="$POSTGRES_PASSWORD"
CUTTLELY_SECRETKEY_OVERWRITE="$(openssl rand -hex 32)"

cleanup() {
    docker rm -fv "$web" "$database" >/dev/null 2>&1 || true
    docker network rm "$fixture" >/dev/null 2>&1 || true
}
docker network create --internal "$fixture" >/dev/null
trap cleanup EXIT
docker run -d --name "$database" --network "$fixture" --tmpfs /var/lib/postgresql/data \
    -e POSTGRES_DB=cuttlely -e POSTGRES_PASSWORD postgres:16-alpine >/dev/null

wait_for() {
    local deadline=$((SECONDS + 180))
    until "$@" >/dev/null 2>&1; do
        if (( SECONDS >= deadline )); then
            echo "Timed out waiting for $1 $2 $3" >&2
            return 1
        fi
        sleep 2
    done
}
wait_for docker exec "$database" pg_isready -h 127.0.0.1 -U postgres -d cuttlely

export PGPASSWORD="$POSTGRES_PASSWORD"
docker run --rm --name "$web" --network "$fixture" --user 1000:0 --cap-drop ALL \
    --security-opt no-new-privileges --read-only --tmpfs /tmp:rw,mode=1777 \
    --tmpfs /home/node:rw,uid=1000,gid=0 --tmpfs /var/cuttlely:rw,mode=0770,gid=0 \
    -e PGPASSWORD -e CUTTLELY_TEST_PG_HOST="$database" -e CUTTLELY_TEST_PG_REQUIRED=1 \
    -e CUTTLELY_TEST_NATIVE_FILES_REQUIRED=1 -e CUTTLELY_TEST_NATIVE_REPORTS_REQUIRED=1 -e CUTTLELY_TEST_NATIVE_PACKAGE=/usr/src/cuttlely "$image" bash -ec '
        bash scripts/native-build-context.sh check .
        test ! -w packages/harness
        test -f packages/harness/native-distribution.json
        node --test --test-concurrency=1 scripts/kraken-ops.test.mjs scripts/kraken-public-transports.test.mjs scripts/kraken-managed-files.test.mjs scripts/kraken-upload-sampler.test.mjs scripts/kraken-upload-workbook.test.mjs scripts/kraken-remote-mcp.test.mjs scripts/kraken-team-parity.test.mjs scripts/kraken-field-team.test.mjs scripts/kraken-canvas-book.test.mjs scripts/kraken-inline-upload.test.mjs scripts/kraken-tabular-report.test.mjs scripts/kraken-local-research-prediction.test.mjs packages/harness/test/pinned/native-analyst.test.mjs packages/harness/runtime/native-numeric-code.test.mjs packages/harness/runtime/native-upload-plot.test.mjs
        node --test --test-name-pattern="PostgreSQL queue poll snapshots|concurrent PostgreSQL waiters" scripts/kraken-upgrade.test.mjs'
