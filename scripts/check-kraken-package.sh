#!/usr/bin/env bash
# Exercise a separate production install built without a bundled runtime source tree.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
scratch="$(mktemp -d)"
trap 'rm -rf -- "$scratch"' EXIT
install="$scratch/native"
mkdir "$install"
cd "$root"
node --input-type=module -e 'const {skipReason}=await import("./packages/etl/check/pg-source.mjs"); if(skipReason) throw Error(skipReason)'
"${CUTTLELY_RECOVERY_PYTHON:-python3}" -I -c 'import pg8000.native, sqlite3; from cryptography.hazmat.primitives.ciphers.aead import AESGCM; assert hasattr(sqlite3.Connection, "serialize")'
# Read the tracked working tree, including edits under test. Private data, old build outputs, and the entire vendor are absent.
bash scripts/native-build-context.sh files | tar --null -T - -cf - | tar -xf - -C "$install"
bash scripts/native-build-context.sh check "$install"
test -s "$install/packages/harness/runtime/managed-files/NOTICE"
test -s "$install/packages/harness/runtime/managed-files/LICENSE-hermes"
# A lazy import inside a tool can escape a startup-only check.
python3 -I - "$install" <<'PYTHON'
import ast
import sys
from pathlib import Path

root = Path(sys.argv[1])
for directory in ("packages/harness/runtime/managed-files", "packages/etl/runtime-recovery"):
    for file in (root / directory).rglob("*.py"):
        for node in ast.walk(ast.parse(file.read_bytes(), filename=str(file))):
            if isinstance(node, ast.Import):
                names = [entry.name for entry in node.names]
            elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
                names = [node.module]
            else:
                continue
            for name in names:
                top = name.partition(".")[0]
                if top in {"agent", "gateway", "tools", "hermes"} or top.startswith("hermes_"):
                    raise SystemExit(f"{file.relative_to(root)}:{node.lineno} requires bundled module {name}")
PYTHON
# Ship the offline analysis engine alongside the installed harness. On an image
# build the fixed asset directory already contains the hash-locked installer output.
analysis="$install/packages/harness/runtime/analysis-assets"
python3 -B "$install/scripts/native-analysis-install.test.py"
python3 "$install/scripts/install-native-analysis-assets.py" "$analysis" --reuse-image
export CUTTLELY_TEST_NATIVE_ANALYSIS_REQUIRED=1
test -s "$analysis/current/LICENSE.cpython"
test -s "$analysis/current/THIRD-PARTY-NOTICES"
test -s "$install/packages/etl/runtime-recovery/cuttlely_session_store.py"
test -s "$install/packages/etl/runtime-recovery/room_archive.py"
printf '%s\n' '{"engine":"native"}' > "$install/packages/harness/native-distribution.json"
export HUSKY=0 CI=true PUPPETEER_SKIP_DOWNLOAD=true CYPRESS_INSTALL_BINARY=0
(
    cd "$install"
    pnpm install --frozen-lockfile
    pnpm build:docker
    rm -rf node_modules packages/*/node_modules
    pnpm install --frozen-lockfile --prod --offline --ignore-scripts
    pnpm -r rebuild sqlite3 faiss-node
    node scripts/check-sqlite-driver.mjs
    node scripts/check-static-ui-image.mjs
)
export CUTTLELY_TEST_NATIVE_PACKAGE="$install"
node --test "$install/packages/harness/runtime/native-wasm-analysis.test.mjs" "$install/packages/harness/runtime/native-playbook-pdf.test.mjs" "$install/packages/harness/runtime/native-pdf.test.mjs" "$install/packages/harness/runtime/native-authoring.test.mjs" "$install/packages/harness/runtime/native-pdf-admission.test.mjs"
# Use the separately pinned 1.x fixture to write room data and the installed native package to archive it.
node --test --test-name-pattern="offline room archive" scripts/storage-replacement.test.mjs
node --test --test-concurrency=1 scripts/kraken-ops.test.mjs scripts/kraken-public-transports.test.mjs scripts/kraken-managed-files.test.mjs scripts/kraken-upload-sampler.test.mjs scripts/kraken-upload-workbook.test.mjs scripts/kraken-upgrade.test.mjs scripts/kraken-local-research-prediction.test.mjs packages/harness/test/pinned/native-analyst.test.mjs packages/harness/runtime/native-numeric-code.test.mjs
node --test --test-name-pattern="a signed chart request" scripts/kraken-tabular-report.test.mjs
node --test scripts/kraken-authoring.test.mjs
