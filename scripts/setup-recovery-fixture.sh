#!/usr/bin/env bash
# Install the published 1.x writer outside the 2.0 worktree for upgrade tests only.
set -euo pipefail

fixture="${1:?Pass a new temporary directory for the 1.8.0 fixture}"
ref=7275304c9bcf7f2a7b6c4ba3d2fdf42cede102fe
if [[ -e "$fixture" ]]; then
    echo 'The recovery fixture destination must be new.' >&2
    exit 1
fi
mkdir -m 700 -- "$fixture"
fixture="$(cd "$fixture" && pwd -P)"
git -C "$fixture" init -q
git -C "$fixture" fetch -q --no-tags --depth 1 https://github.com/cuttlely/cuttlely.git "$ref"
git -C "$fixture" checkout -q --detach "$ref"
[[ "$(git -C "$fixture" rev-parse HEAD)" == "$ref" ]]
CUTTLELY_HERMES_ASSETS=0 bash "$fixture/scripts/setup-hermes.sh"

if [[ -n "${GITHUB_ENV:-}" ]]; then
    printf 'CUTTLELY_LEGACY_RUNTIME_DIR=%s/hermes\n' "$fixture" >> "$GITHUB_ENV"
else
    printf 'CUTTLELY_LEGACY_RUNTIME_DIR=%s/hermes\n' "$fixture"
fi
