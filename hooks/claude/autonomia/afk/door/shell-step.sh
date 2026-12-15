#!/usr/bin/env bash
set -u

# The afk door's and the afk prompt's shell step, which run.sh reads before
# Node; prompt/shell-step.sh is a link to this file. Outside a run it reads
# the stdin and exits 0 alone when the data directory is an absolute
# autonomia-<origin> that holds no marker, the configuration directory is
# absolute with no .. segment, the call opens with a session id, a prompt
# holds no afk, and the nearest of the session's run state and its
# directories that exists is a directory that can be searched; else it hands
# the call on to Node.
#
# Each path it tests stays within 255 characters, 1023 bytes in four-byte
# characters, the longest path macOS takes. A name past 255 bytes can only be
# in the data or the configuration directory, whose own test then fails, so
# the call is handed on. A limit: on macOS, a configuration directory that is
# a link to a path near 1023 bytes makes the run state's path too long once
# the link is followed, which no test of the path's text sees; the step then
# answers alone where Node fails, and outside a run that failure passes the
# call too, so only its line on stderr or in the stop's log is lost.
#
# It unsets its names first, so a name the environment exports carries no
# call into Node's environment. The characters of an origin and of a session
# id are written out, so that no locale widens a range.

unset -v afk_d afk_c afk_o afk_s afk_k afk_p afk_i afk_f afk_x
afk_d=${CLAUDE_PLUGIN_DATA-}
afk_c=${CLAUDE_CONFIG_DIR:-${HOME:+$HOME/.claude}}
afk_o=${afk_d##*/autonomia-}
afk_s=$afk_c/.yapus/state/$afk_o/sessions
afk_k=1
case $afk_d in /*) ;; *) afk_k= ;; esac
case $afk_c in /*) ;; *) afk_k= ;; esac
case /$afk_d/$afk_c/ in */../*) afk_k= ;; esac
case $afk_o in
  '' | [!0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_]* | *[!0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-]*) afk_k= ;;
esac

# shellcheck disable=SC2154 # run.sh sets name before it reads this step.
if [ -n "$afk_k" ] && [ ${#afk_d} -le 236 ] && [ -d "$afk_d" ] && [ -x "$afk_d" ] \
  && ! [ -e "$afk_d/afk-active" ] && ! [ -L "$afk_d/afk-active" ] && afk_p=$(cat && echo .); then
  afk_p=${afk_p%.}
  afk_i=${afk_p#'{"session_id":"'}
  afk_i=${afk_i%%'"'*}
  afk_f=$afk_s/${afk_i}_afk.json
  case $afk_p in '{"session_id":"'*'"'*) ;; *) afk_k= ;; esac
  case $afk_i in '' | *[!0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-]*) afk_k= ;; esac

  # A prompt that holds no afk can be no /afk prompt.
  if [ -n "$afk_k" ] && [ ${#afk_i} -le 128 ] && [ ${#afk_f} -le 240 ] \
    && ! [ -e "$afk_d/afk-active" ] && ! [ -L "$afk_d/afk-active" ] \
    && case $name in */prompt) case $afk_p in *afk*) false ;; esac ;; esac; then
    for afk_x in "$afk_f" "$afk_s" "${afk_s%/*}" "$afk_c/.yapus/state" "$afk_c/.yapus" "$afk_c"; do
      if [ -e "$afk_x" ] || [ -L "$afk_x" ]; then
        [ "$afk_x" != "$afk_f" ] && [ -d "$afk_x" ] && [ -x "$afk_x" ] && exit 0
        break
      fi
    done
  fi

  printf '%s' "$afk_p" | start_node "$@"
  exit $?
fi
