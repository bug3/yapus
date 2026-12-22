#!/usr/bin/env bash
set -u
# Off before run.sh names anything: an exported SHELLOPTS holding allexport
# would export every name and function below into Node's environment, and
# xtrace would trace a payload a step reads.
{ set +ax; } 2>/dev/null

# Runs hooks/<name>/main.ts, the name a path such as claude/dashes. Claude
# Code lets a tool call through on any exit but 0 and 2, and git refuses on
# any exit but 0, so every other exit of the hook becomes 2.

readonly MINIMUM_MAJOR=24
readonly INSTALL_NODE="install Node $MINIMUM_MAJOR or newer"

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

# Node's part, which a program's shell step may also call, with the bytes it
# read piped in. It ends in an exit on every path.
start_node() {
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
  # writes nothing there stopped before the check. Descriptor 4 carries the hook's
  # stdout past the capture.
  { started=$(node --require "$node_check" "$entry" "$@" 3>&1 1>&4 4>&-); status=$?; } 4>&1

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

  fail "hook $name failed with exit $status; tell the person"
}

# A program's shell step answers in the shell before Node starts. It is found
# from run.sh's path as given, not by the cd -P of BASH-4, whose subshell would
# cost every call that the step answers alone; start_node still finds dir by
# cd -P before Node.
case ${BASH_SOURCE[0]} in
  */*) dir=${BASH_SOURCE[0]%/*} ;;
  *) dir=. ;;
esac

if [ -f "$dir/$name/shell-step.sh" ] && [ -r "$dir/$name/shell-step.sh" ]; then
  # shellcheck source=/dev/null
  . "$dir/$name/shell-step.sh"
fi

start_node "$@"
