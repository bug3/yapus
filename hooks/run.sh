#!/usr/bin/env bash
set -u

# Runs hooks/<name>/main.ts, the name a path such as claude/dashes. Claude
# Code lets a tool call through on any exit but 0 and 2, and git refuses on
# any exit but 0, so every other exit of the hook becomes 2.

readonly INSTALL_NODE='install Node 24 or newer'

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

# One node runs the hook: node-check/main.ts, preloaded, checks its version
# before the hook loads and first writes to descriptor 3, so a node that
# writes nothing there could not start. Descriptor 4 carries the hook's
# stdout past the capture.
{ started=$(node --require "$node_check" "$entry" "$@" 3>&1 1>&4 4>&-); status=$?; } 4>&1

if [ -z "$started" ]; then
  fail "node did not report its version; $INSTALL_NODE"
fi

case $status in
  0) exit 0 ;;
  2) exit 2 ;;
esac

fail "hook $name failed with exit $status; fix the hook"
