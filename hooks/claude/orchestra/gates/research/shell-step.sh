#!/usr/bin/env bash
set -u

# The research gate's shell step, which run.sh reads before Node. The gate
# judges only the research writer, and JSON spells a name in other bytes only
# through a \u escape, so the step exits 0 alone on a payload that opens a
# JSON object and holds neither the writer's name nor a \u; it hands any other
# on to Node byte for byte. A read with no cat to run ends the step, so Node
# gets the stdin untouched; a cat that fails may have read part of it, so the
# step blocks the Write with the gate's deny at exit 0, which runs no retry.
# The deny blocks only while stdout takes it: with stdout broken too, the
# print fails and the step still exits 0, so the Write passes; no other exit
# would block it, since the command's fallback turns any other exit into 0.
#
# It unsets p first, so a p the environment exports carries no payload into
# the environment of Node, which a large payload would stop from starting.

unset -v p

if p=$(cat && echo .); then
  case "${p%.}" in
    *research-writer* | *'\u'*) ;;
    '{'*) exit 0 ;;
  esac

  printf '%s' "${p%.}" | start_node "$@"
  exit $?
elif [ $? != 127 ]; then
  printf '%s\n' '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"yapus orchestra research: cannot read the tool call (reading stdin failed); the write is blocked"}}'
  exit 0
fi
