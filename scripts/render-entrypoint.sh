#!/usr/bin/env bash
# The persistent disk is mounted as root. Cuttlely runs as the node user.
set -euo pipefail

DATA="${CUTTLELY_DATA_DIR:-/var/cuttlely}"
if [[ -f "$(dirname "$0")/../packages/harness/native-distribution.json" || "${CUTTLELY_TEST_LEGACY_RUNTIME:-}" != 1 ]]; then
    export CUTTLELY_DATA_DIR="$DATA"
    export LOG_PATH="${LOG_PATH:-$DATA/logs}"
fi
# App data is $DATA/data. An old $DATA/flowise stays put until an operator moves it.
# versions starts empty; the server runs git init on first use.
mkdir -p \
    "$DATA/data" \
    "$DATA/versions" \
    "$DATA/hermes" \
    "$DATA/storage" \
    "$DATA/etl" \
    "$DATA/logs" \
    "$DATA/harnesses"

if [ "$(id -u)" -eq 0 ]; then
    chown -R node:node "$DATA"
    if ! command -v setpriv >/dev/null 2>&1; then
        echo "setpriv is required to drop root before starting Cuttlely" >&2
        exit 1
    fi
    # setpriv keeps this environment. The image starts as root, so HOME would
    # stay /root and the node user cannot create files there.
    node_home="$(getent passwd node | cut -d: -f6)"
    if [ -z "$node_home" ] || [ ! -d "$node_home" ]; then
        echo "The node user has no home directory" >&2
        exit 1
    fi
    # A local broker owns the privilege drop and each private execution root.
    # It inherits no application environment and dies with this serving process.
    # Never fall back to running model code as the serving uid.
    if [[ "${CUTTLELY_NATIVE_EXECUTOR:-on}" != off && -f /opt/cuttlely-executor/executor.json ]]; then
        executor_scripts="$(dirname "$0")/../packages/harness/runtime/managed-files"
        # Keep private job roots on the assets' filesystem so even hosts with a
        # separate /run tmpfs can link immutable libraries and device entries.
        export CUTTLELY_NATIVE_EXECUTOR_SOCKET=/opt/cuttlely-executor-state.sock
        env -i PATH=/usr/bin:/bin LANG=C.UTF-8 /usr/bin/python3 -I -B "$executor_scripts/executor_broker.py" \
            /opt/cuttlely-executor /opt/cuttlely-executor-state "$(id -u node)" "$$" &
        executor_pid=$!
        for _ in {1..100}; do
            [[ -S "$CUTTLELY_NATIVE_EXECUTOR_SOCKET" ]] && break
            if ! kill -0 "$executor_pid" 2>/dev/null; then break; fi
            sleep 0.05
        done
        if ! env -i PATH=/usr/bin:/bin /usr/bin/python3 -I -B "$executor_scripts/executor_probe.py" \
            "$CUTTLELY_NATIVE_EXECUTOR_SOCKET"; then
            kill -TERM "$executor_pid" 2>/dev/null || true
            wait "$executor_pid" || true
            echo 'The bundled Python and shell sandbox could not start. Check host isolation support or explicitly disable CUTTLELY_NATIVE_EXECUTOR.' >&2
            exit 1
        fi
        echo 'Bundled Python and shell execution is ready.'
    fi
    export HOME="$node_home"
    export USER=node
    export LOGNAME=node
    exec setpriv --reuid=node --regid=node --init-groups -- "$@"
fi

# A restricted container can start under an arbitrary UID with a read-only application directory.
# oclif otherwise asks the OS for a login shell, which requires a passwd entry for this UID.
export SHELL="${SHELL:-/bin/bash}"
if [ ! -w "$PWD/packages/server" ]; then
    export LOG_PATH="${LOG_PATH:-$DATA/logs}"
fi
if [ -z "${CUTTLELY_DATA_DIR:-}" ] && [ ! -w "$PWD" ] && [ ! -w "$PWD/.cuttlely" ]; then
    export CUTTLELY_DATA_DIR="$DATA"
fi
if [ -z "${HOME:-}" ] || [ ! -w "$HOME" ]; then
    install -d -m 0700 "$DATA/home"
    export HOME="$DATA/home"
fi
exec "$@"
