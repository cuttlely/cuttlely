# docker build -t cuttlely .
# Debian trixie provides the glibc and libstdc++ versions needed by the SQLite prebuild.
# Node stays on 24 for the harness queue and its node:sqlite storage.
FROM node:24-trixie-slim AS build

# Retain the old native-only build argument for existing deployment files.
ARG INCLUDE_BUNDLED_RUNTIME=0
RUN test "$INCLUDE_BUNDLED_RUNTIME" = 0

RUN echo "Cuttlely image, step 1 of 4: build tools (a few minutes on the first build)" \
    && apt-get update && apt-get install -y --no-install-recommends \
        bash \
        ca-certificates \
        curl \
        python3 python3-pip \
        make \
        g++ \
        build-essential \
        pkg-config \
        git \
        libcairo2-dev \
        libpango1.0-dev \
        libjpeg62-turbo-dev \
        libgif-dev \
        librsvg2-dev \
    && rm -rf /var/lib/apt/lists/* \
    && npm install -g pnpm@10.33.4

ENV PUPPETEER_SKIP_DOWNLOAD=true
ENV CYPRESS_INSTALL_BINARY=0
# The image build needs a large heap. The runtime stage sets its own value.
ENV NODE_OPTIONS=--max-old-space-size=8192

WORKDIR /usr/src/cuttlely

COPY . .
RUN bash scripts/native-build-context.sh check . \
    && python3 -I scripts/build-native-executor-devices.py --check
RUN python3 scripts/install-native-file-decoder.py /opt/cuttlely-file-decoder \
    && python3 scripts/install-native-report-assets.py /opt/cuttlely-report-assets \
    && python3 scripts/install-native-analysis-assets.py /opt/cuttlely-analysis-assets

# After the build, node_modules is installed again from the store with production packages only. That install
# skips install scripts (the root one sets up git hooks), so the native drivers are built again and the sqlite3
# check confirms the server can open a database.
# The package-owned recovery helper reads durable data saved by older releases.
RUN test -s packages/etl/runtime-recovery/cuttlely_session_store.py \
    && printf '%s\n' '{"engine":"native"}' > packages/harness/native-distribution.json \
    && chmod 755 scripts/render-entrypoint.sh scripts/start-cuttlely.sh \
    && echo "Cuttlely image, step 2 of 4: installing packages" \
    && pnpm install --frozen-lockfile \
    && echo "Cuttlely image, step 3 of 4: building Cuttlely" \
    && pnpm build:docker \
    && echo "Cuttlely image, step 4 of 4: keeping production packages only" \
    && rm -rf node_modules packages/*/node_modules \
    && CI=true pnpm install --frozen-lockfile --prod --offline --ignore-scripts \
    && pnpm -r rebuild sqlite3 faiss-node \
    && node scripts/check-sqlite-driver.mjs \
    && node scripts/check-static-ui-image.mjs

# Opt-in slim build. false (the default) keeps the IP geolocation database.
ARG CUTTLELY_OMIT_GEOIP=false
RUN if [ "$CUTTLELY_OMIT_GEOIP" = "true" ]; then \
        echo "Cuttlely image: leaving out the IP geolocation database" \
        && node scripts/omit-geoip-database.mjs; \
    fi

# The shipped application tree must be readable by an arbitrary container UID, including builds from a private checkout.
# Opt-in slim build. 1 (the default) keeps every node pack. 0 leaves them out.
ARG INCLUDE_NODE_PACKS=1
RUN if [ "$INCLUDE_NODE_PACKS" != "0" ] && [ "$INCLUDE_NODE_PACKS" != "1" ]; then \
        echo "INCLUDE_NODE_PACKS must be 0 or 1" >&2; \
        exit 1; \
    fi \
    && node scripts/build-node-pack-index.mjs --check \
    && mkdir -p packages/server/dist/utils \
    && cp packages/server/src/utils/node-pack-index.json packages/server/dist/utils/node-pack-index.json \
    && if [ "$INCLUDE_NODE_PACKS" = "0" ]; then \
        echo "Cuttlely image: leaving out optional node packs" \
        && INCLUDE_NODE_PACKS=0 node scripts/omit-node-packs.mjs; \
    fi

FROM node:24-trixie-slim

# 1 (the default) installs Chromium. 0 leaves it out. Browser document loaders then fail with a clear error.
ARG INCLUDE_BROWSER=1
# 1 (the default) keeps node packs. 0 leaves them out and writes /etc/cuttlely/no-node-packs.
ARG INCLUDE_NODE_PACKS=1

# Runtime dependencies include the file tools, report fonts and PostgreSQL recovery adapter.
# INCLUDE_BROWSER=0 skips Chromium and the cuttlely-chromium symlink, and writes /etc/cuttlely/no-browser.
RUN if [ "$INCLUDE_BROWSER" != "0" ] && [ "$INCLUDE_BROWSER" != "1" ]; then \
        echo "INCLUDE_BROWSER must be 0 or 1" >&2; \
        exit 1; \
    fi \
    && apt-get update && apt-get install -y --no-install-recommends \
        bash \
        ca-certificates \
        curl \
        fontconfig \
        fonts-dejavu-core \
        fonts-inter \
        fonts-noto-core \
        git \
        graphviz \
        python3 libseccomp2 ripgrep python3-ruamel.yaml python3-pg8000 python3-cryptography \
        $(if [ "$INCLUDE_BROWSER" = "1" ]; then echo chromium; fi) \
        util-linux \
    && rm -rf /var/lib/apt/lists/* \
    && npm install -g pnpm@10.33.4 \
    && npm cache clean --force \
    && if [ "$INCLUDE_BROWSER" = "1" ]; then \
        CHROME="$(command -v chromium || command -v chromium-browser)" \
        && test -n "$CHROME" \
        && ln -sfn "$CHROME" /usr/local/bin/cuttlely-chromium; \
    else \
        mkdir -p /etc/cuttlely \
        && : > /etc/cuttlely/no-browser; \
    fi \
    && if [ "$INCLUDE_NODE_PACKS" = "0" ]; then \
        mkdir -p /etc/cuttlely \
        && : > /etc/cuttlely/no-node-packs; \
    fi

COPY --from=build /opt/cuttlely-analysis-assets/ /opt/cuttlely-analysis-assets/
COPY --from=build /opt/cuttlely-report-assets/ /opt/cuttlely-report-assets/
COPY --from=build /opt/cuttlely-file-decoder/ /opt/cuttlely-file-decoder/
COPY scripts/install-native-executor.py /tmp/install-native-executor.py
RUN python3 -I /tmp/install-native-executor.py /opt/cuttlely-executor /opt/cuttlely-report-assets \
    && rm /tmp/install-native-executor.py
# ADD restores fixed device metadata through the builder's file operation. RUN
# and the serving container do not need permission to create device nodes.
ADD scripts/native-executor-devices.tar /opt/cuttlely-executor/dev/
RUN python3 -I -c 'import os, stat; from pathlib import Path; root=Path("/opt/cuttlely-executor/dev"); directory=root.lstat(); expected={"null":(3,0o666),"urandom":(9,0o444)}; assert stat.S_ISDIR(directory.st_mode) and directory.st_uid==0 and directory.st_gid==0 and not directory.st_mode&0o022 and set(os.listdir(root))==set(expected), "Image builder must restore a real root-owned executor device directory"; assert all(stat.S_ISCHR((m := (root/name).lstat()).st_mode) and m.st_uid==0 and m.st_gid==0 and stat.S_IMODE(m.st_mode)==mode and m.st_rdev==os.makedev(1,minor) for name,(minor,mode) in expected.items()), "Image builder must restore real root-owned executor character devices"'
# Files remain root-owned so the serving UID cannot replace the native marker or the recovery helper.
RUN --mount=type=bind,from=build,source=/usr/src/cuttlely,target=/opt/cuttlely-build \
    mkdir -p /usr/src/cuttlely \
    && cp -a /opt/cuttlely-build/. /usr/src/cuttlely/ \
    && node /usr/src/cuttlely/scripts/build-node-manifests.mjs \
    && node /usr/src/cuttlely/scripts/build-node-manifests.mjs --check \
    && chmod -R go=rX /usr/src/cuttlely \
    && bash /usr/src/cuttlely/scripts/native-build-context.sh check /usr/src/cuttlely \
    && python3 -I -c 'import pg8000.native, sqlite3; from cryptography.hazmat.primitives.ciphers.aead import AESGCM; assert hasattr(sqlite3.Connection, "serialize")'

ENV PUPPETEER_SKIP_DOWNLOAD=true
ENV PUPPETEER_EXECUTABLE_PATH=/usr/local/bin/cuttlely-chromium
# Plotly static export (kaleido) drives this Chromium. With INCLUDE_BROWSER=0 the path is missing and only that export fails.
ENV BROWSER_PATH=/usr/local/bin/cuttlely-chromium

# OpenShift assigns an arbitrary UID in group 0. Only the mutable data root needs group write access.
RUN install -d -m 0770 -o node -g 0 /var/cuttlely
WORKDIR /usr/src/cuttlely

LABEL org.opencontainers.image.title="cuttlely" \
      org.opencontainers.image.description="Build, run and improve AI applications on infrastructure you control." \
      org.opencontainers.image.source="https://github.com/cuttlely/cuttlely" \
      org.opencontainers.image.licenses="Apache-2.0"

# Runtime starts from a fresh base; the build heap above is not inherited.
# scripts/memory-target.mjs sizes the serving heap at startup.
ENV HOST=0.0.0.0
# Check deferred capabilities when a saved team selects the role.
ENV CUTTLELY_NATIVE_ROLE_POLICY=on-demand

EXPOSE 43117

# Application liveness keeps the UI reachable during runtime recovery. Strict readiness is /api/v1/ping.
# --start-period applies only to the container's first start. After a restart in place /api/v1/ping/live answers as
# soon as the server listens (readiness waits for the recompile), so the down gap stays far below 15s x 20 = 300s.
HEALTHCHECK --interval=15s --timeout=5s --start-period=300s --retries=20 \
    CMD curl -fsS "http://127.0.0.1:${PORT:-43117}/api/v1/ping/live" || exit 1

# Root at start so the persistent disk can be chowned, then the entrypoint drops to node.
ENTRYPOINT ["bash", "scripts/render-entrypoint.sh"]
CMD ["bash", "scripts/start-cuttlely.sh"]
