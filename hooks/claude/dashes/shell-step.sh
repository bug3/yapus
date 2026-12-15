#!/usr/bin/env bash
set -u

# The dashes check's shell step, which run.sh reads before Node. It exits 0
# alone on a payload of at most 65535 bytes (the count takes in the dot after
# it) that holds no judged dash and no JSON \u escape, which could decode to
# one; it hands any other on to Node as read. It matches bytes, in the C
# locale, and gives Node the LC_ALL it was given. A read whose cat fails ends
# the step, so Node gets the stdin left.
#
# It unsets p and q first, so a p the environment exports carries no payload
# into the environment of Node, which a large payload would stop from
# starting. The dashes are those of findings/get-dash-lines.ts, written out.

unset -v p q

if p=$(cat && echo .); then
  q=${LC_ALL+.}${LC_ALL-}
  LC_ALL=C

  [ ${#p} -gt 65536 ] || case $p in
    *'\u'* | *֊* | *־* | *᐀* | *᠆* | *‐* | *‑* | *‒* | *–* | *—* | *―* | *⸗* | *⸚* | *⸺* | *⸻* | *⹀* | *⹝* | *〜* | *〰* | *゠* | *︱* | *︲* | *﹘* | *﹣* | *－* | *𐵮* | *𐺭*) ;;
    *) exit 0 ;;
  esac

  p=${p%.}

  case $q in
    .*) LC_ALL=${q#.} ;;
    *) unset -v LC_ALL ;;
  esac

  printf '%s' "$p" | start_node "$@"
  exit $?
fi
