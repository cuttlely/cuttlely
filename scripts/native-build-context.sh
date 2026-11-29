#!/usr/bin/env bash
# The same exclusions apply to the release archive and to a production install tested from working-tree files.
set -euo pipefail

legacy=(hermes scripts/setup-hermes.sh scripts/vendor-hermes.mjs scripts/hermes-assets)
paths=(.)
for entry in "${legacy[@]}"; do paths+=(":(exclude)$entry"); done

archive() { git archive --format="${2:-tar}" "${1:?Pass the release revision}" -- "${paths[@]}"; }

case "${1:-}" in
    archive) archive "${2:-}" ;;
    files) git ls-files -z -- "${paths[@]}" ;;
    check)
        root=${2:-.}
        for entry in "${legacy[@]}"; do
            if [[ -e "$root/$entry" || -L "$root/$entry" ]]; then
                echo "Unexpected bundled runtime input: $entry" >&2
                exit 1
            fi
        done
        pin="$root/scripts/native-report-assets/requirements.txt"
        if [[ ! -f "$pin" || ! -s "$pin" || -L "$pin" ]]; then
            echo 'Missing independent native report requirements' >&2
            exit 1
        fi
        ;;
    build)
        revision=${2:?Pass the release revision}
        shift 2
        archive "$revision" tar.gz | docker "$@"
        ;;
    *) echo 'Expected archive, files, check, or build.' >&2; exit 2 ;;
esac
