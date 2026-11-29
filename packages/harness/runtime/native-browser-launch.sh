#!/bin/sh
# No route or Playwright setting can substitute for a distinct kernel network namespace.
set -eu
exec /usr/bin/unshare --user --map-current-user --net -- /bin/sh -ec '
    namespace=$(/usr/bin/readlink /proc/self/ns/net)
    [ -n "$namespace" ] && [ "$namespace" != "$CUTTLELY_BROWSER_PARENT_NET" ] || exit 126
    exec /usr/bin/setpriv --no-new-privs --inh-caps=-all --ambient-caps=-all "$CUTTLELY_BROWSER_EXECUTABLE" "$@"
' chromium "$@"
