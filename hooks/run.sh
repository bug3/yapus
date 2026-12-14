#!/usr/bin/env bash
set -u

# Runs hooks/<name>/main.ts, the name a path such as claude/dashes. Claude
# Code lets a tool call through on any exit but 0 and 2, and git refuses on
# any exit but 0, so every other exit of the hook becomes 2.

readonly MINIMUM_MAJOR=24
readonly INSTALL_NODE="install Node $MINIMUM_MAJOR or newer"
readonly CACHE_DIR='node-compile-cache'

fail() {
  printf '%s\n' "yapus run.sh: $1" >&2
  exit 2
}

name=${1-}

case $name in
  '' | /* | */ | *//* | *[!a-z0-9/]*)
    fail "hook name $(printf '%q' "$name") is not segments of lowercase letters and digits joined by /; fix the hook command"
    ;;
esac

shift

if ! dir=$(cd -P "$(dirname "${BASH_SOURCE[0]}")" && pwd); then
  fail 'cannot find its own directory; reinstall it'
fi

entry="$dir/$name/main.ts"
node_check="$dir/node-check/main.ts"

if [ ! -f "$entry" ]; then
  fail "no hook at $entry; fix the hook command"
fi

# node-check/main.ts imports no file of its own, so this check covers all
# that runs before it writes to descriptor 3.
if [ ! -r "$node_check" ]; then
  fail "no readable node check at $node_check; reinstall it"
fi

if ! command -v node >/dev/null 2>&1; then
  fail "node not found; $INSTALL_NODE"
fi

# Node keeps its compile cache in the plugin's data directory when that is
# absolute and exists, unless the caller chose a cache; Node keeps none when
# NODE_DISABLE_COMPILE_CACHE is set. NODE_COMPILE_CACHE is set for node alone,
# before node-check/main.ts loads, so the preload's own strip of types is
# cached too. YAPUS_NODE_COMPILE_CACHE tells the preload the cache is run.sh's:
# it takes NODE_COMPILE_CACHE out of the hook's environment and empties the
# marker, so no command the hook starts writes there, and a run.sh one of them
# starts, such as a git hook under the afk finish check, keeps no cache.
cache=
case ${CLAUDE_PLUGIN_DATA-} in
  /*)
    if [ -d "$CLAUDE_PLUGIN_DATA" ] \
      && [ -z "${NODE_COMPILE_CACHE+set}" ] \
      && [ -z "${YAPUS_NODE_COMPILE_CACHE+set}" ]; then
      cache=$CLAUDE_PLUGIN_DATA/$CACHE_DIR
    fi
    ;;
esac

# One node runs the hook: node-check/main.ts, preloaded, checks its version
# before the hook loads and first writes to descriptor 3, so a node that
# writes nothing there stopped before the check. Descriptor 4 carries the hook's
# stdout past the capture. The assignments go on the command itself, as a list
# in the command substitution would cost bash 3.2 one more process.
if [ -n "$cache" ]; then
  { started=$(NODE_COMPILE_CACHE=$cache YAPUS_NODE_COMPILE_CACHE=$cache node --require "$node_check" "$entry" "$@" 3>&1 1>&4 4>&-); status=$?; } 4>&1
else
  { started=$(node --require "$node_check" "$entry" "$@" 3>&1 1>&4 4>&-); status=$?; } 4>&1
fi

# Node stopped before the preload: an old node that cannot load it, or what
# node loads first, such as a NODE_OPTIONS require. A second node, run here
# alone and without NODE_OPTIONS, tells the two apart by its version.
if [ -z "$started" ]; then
  version=$(NODE_OPTIONS='' node -p process.versions.node </dev/null 2>/dev/null)
  major=${version%%.*}

  case $major in
    '' | *[!0-9]*) fail "node did not report its version; $INSTALL_NODE" ;;
  esac

  if [ "$major" -lt "$MINIMUM_MAJOR" ]; then
    fail "node $major found; $INSTALL_NODE"
  fi

  fail "node $major failed with exit $status before its version check; fix what node loads first, such as NODE_OPTIONS"
fi

case $status in
  0) exit 0 ;;
  2) exit 2 ;;
esac

fail "hook $name failed with exit $status; fix the hook"
