# Forced cold sqlite3 source build for issue #708.
# Proves the patched deps/extract.js removes VERSION on tar 7 (and stays ready for tar 8).
FROM mirror.gcr.io/library/node:24-trixie-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
        python3 \
        make \
        g++ \
        build-essential \
        pkg-config \
        ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && npm install -g pnpm@10.33.4

WORKDIR /usr/src/cuttlely
COPY . .

SHELL ["/bin/bash", "-c"]
RUN set -euxo pipefail; \
    pnpm install --frozen-lockfile --ignore-scripts; \
    rm -rf /root/.cache/node-gyp; \
    npm_config_build_from_source=true pnpm -r rebuild sqlite3 2>&1 | tee /tmp/sqlite3-build.log; \
    echo "assert: gyp compile output present in /tmp/sqlite3-build.log"; \
    grep -q 'gyp info ok' /tmp/sqlite3-build.log || { echo "FAIL: missing 'gyp info ok' (build looked like a prebuild)"; exit 1; }; \
    grep -E -q 'CXX\(target\)|CC\(target\)|[[:space:]]g\+\+[[:space:]]' /tmp/sqlite3-build.log \
      || { echo "FAIL: missing CXX/CC compile line in sqlite3 source-build log"; exit 1; }; \
    echo "assert: node scripts/check-sqlite-driver.mjs"; \
    node scripts/check-sqlite-driver.mjs; \
    echo "assert: sqlite-autoconf-3520000 exists under sqlite3 build/ with no VERSION file"; \
    found=0; \
    for autoconf in $(find node_modules/.pnpm -type d -path '*/sqlite3@6.0.1*/node_modules/sqlite3/build/*/sqlite-autoconf-3520000' -o -type d -path '*/sqlite3@6.0.1*/node_modules/sqlite3/build/sqlite-autoconf-3520000' 2>/dev/null); do \
      found=1; \
      echo "checked: $autoconf"; \
      if [ -e "$autoconf/VERSION" ]; then \
        echo "FAIL: VERSION still present at $autoconf/VERSION"; \
        exit 1; \
      fi; \
      echo "ok: VERSION absent under $autoconf"; \
    done; \
    [ "$found" -eq 1 ] || { echo "FAIL: no sqlite-autoconf-3520000 directory under sqlite3 build/"; exit 1; }; \
    echo "assert: patched extract.js contains typeof tar.extractSync"; \
    matched=0; \
    for extract in node_modules/.pnpm/sqlite3@6.0.1*/node_modules/sqlite3/deps/extract.js; do \
      [ -f "$extract" ] || continue; \
      echo "checked: $extract"; \
      grep -q 'typeof tar.extractSync' "$extract" || { echo "FAIL: missing typeof tar.extractSync in $extract"; exit 1; }; \
      matched=1; \
    done; \
    [ "$matched" -eq 1 ] || { echo "FAIL: no sqlite3 deps/extract.js found"; exit 1; }; \
    echo "sqlite3-source-build: all assertions passed"
