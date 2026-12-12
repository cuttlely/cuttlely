#!/usr/bin/env bash
# Prepare the same native file and document assets used by the release image.
set -euo pipefail

assets="${1:?Pass a temporary directory for the verification assets}"
mkdir -m 700 -- "$assets"
assets="$(cd "$assets" && pwd -P)"
# GitHub's Ubuntu runners add vendor feeds. These packages only need Ubuntu's signed sources.
apt_sources=()
if [[ -r /etc/apt/sources.list.d/ubuntu.sources ]]; then
    apt_sources=(-o Dir::Etc::sourcelist=/etc/apt/sources.list.d/ubuntu.sources -o Dir::Etc::sourceparts=-)
fi
sudo apt-get "${apt_sources[@]}" update -q
sudo apt-get "${apt_sources[@]}" install -qy --no-install-recommends python3-pip python3-pg8000 python3-cryptography \
    postgresql-client libseccomp2 ripgrep poppler-utils fonts-dejavu-core fonts-inter fonts-noto-core
node scripts/ci-gate.mjs preflight
/usr/bin/python3 -I -c 'import pg8000.native, sqlite3; from cryptography.hazmat.primitives.ciphers.aead import AESGCM; assert hasattr(sqlite3.Connection, "serialize")'
/usr/bin/python3 scripts/install-native-file-decoder.py "$assets/files"
/usr/bin/python3 scripts/install-native-report-assets.py "$assets/reports"
/usr/bin/python3 scripts/install-native-analysis-assets.py "$assets/analysis"
sudo ln -s -- "$assets/analysis" /opt/cuttlely-analysis-assets
{
    printf 'CUTTLELY_RECOVERY_PYTHON=/usr/bin/python3\n'
    printf 'CUTTLELY_NATIVE_FILE_DECODER=%s/files\n' "$assets"
    printf 'CUTTLELY_NATIVE_FILE_SEARCH=/usr/bin/rg\n'
    printf 'CUTTLELY_NATIVE_REPORT_ASSETS=%s/reports\n' "$assets"
    printf 'CUTTLELY_TEST_NATIVE_FILES_REQUIRED=1\n'
    printf 'CUTTLELY_TEST_NATIVE_REPORTS_REQUIRED=1\n'
    printf 'CUTTLELY_TEST_NATIVE_ANALYSIS_REQUIRED=1\n'
} >> "${GITHUB_ENV:?The workflow supplies the verification environment file}"
