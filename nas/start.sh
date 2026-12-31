#!/bin/bash
# Starts the base image's Chrome, VNC and CDP forward, and the MCP server that
# agents connect to.
#
# chrome-common.sh is the base image's launcher, so the browser gets what
# that has tuned: the pinned Chrome, its flags (no automation marker, WebRTC
# leak guard, no background throttling), the viewport picked from common
# screen sizes, Chrome running as the image's `browser` user with its sandbox, and
# the managed policy (no file:, chrome:// or loopback addresses, no downloads,
# no file dialogs, no extensions but those the user adds on their page).
set -e

CHROME_RUN_AS="browser"

# Chrome's own user stays inside this container.
#
# Chrome sends every request to the proxy below because it is started that
# way. A page that takes Chrome over is held by no flag: as Chrome's user it
# connected straight to a device next to this container and to the internet,
# past the proxy (tried). So the kernel refuses that user everything but this
# container's own loopback, where the proxy is: a rule in the container's own
# network, by the user that sends. Docker's name server answers on loopback
# too and is refused as well: Chrome asks the proxy for names.
#
# Setting a rule takes the NET_ADMIN capability, which the app's YAML gives
# (cap_add). With it this script sets the rule and starts again without the
# capability: all it starts runs with no more than it had before that line
# was in the YAML. After that, or without the capability, it tries as
# Chrome's user whether anything gets out, for IPv4 and IPv6
# (direct-check.mjs), and the log says what came of it.
#
# NET_ADMIN is the capability numbered 12.
again=() # what this script starts itself again with, when it has something to give up or to put on
keeps_net_admin=""
if (( (16#$(awk '$1 == "CapEff:" { print $2 }' /proc/self/status) >> 12) & 1 )); then
  chrome_uid=$(id -u "$CHROME_RUN_AS" 2>/dev/null || echo none)
  # $1 is what happens to the rest. `reject` answers at once; where the kernel
  # has no part for that, `drop` leaves the sender waiting in vain.
  set_rule() {
    printf '%s\n' \
      'table inet cobrowser' \
      'delete table inet cobrowser' \
      'table inet cobrowser {' \
      '  chain out {' \
      '    type filter hook output priority 0; policy accept;' \
      "    meta skuid $chrome_uid ip daddr 127.0.0.11 $1" \
      "    meta skuid $chrome_uid oifname \"lo\" accept" \
      "    meta skuid $chrome_uid $1" \
      '  }' \
      '}' | nft -f - 2>&1
  }
  if rule_said=$(set_rule reject) || rule_said=$(set_rule drop); then
    DIRECT_RULE=set
  elif [ "${DIRECT_RULE:-}" != set ]; then # it is, when only the filter below started this script again
    DIRECT_RULE="not taken"
    echo "[own network] The rule that keeps Chrome's own user inside this container was not taken: $(echo "$rule_said" | head -n 1)"
  fi
  if setpriv --bounding-set -net_admin --inh-caps -net_admin true 2>/dev/null; then
    again+=(--bounding-set -net_admin --inh-caps -net_admin)
  else
    keeps_net_admin=1
  fi
fi

# Chrome's sandbox, and the filter of system calls it takes.
#
# With its sandbox Chrome keeps each page's process in namespaces of its own,
# without files, network or other processes, so a page that takes its process
# over has taken nothing else. Docker's filter refuses to make those, and the
# app's YAML can only take that filter off as a whole (security_opt:
# seccomp=unconfined). So when it is off, this script puts on one of its own
# before it starts anything: what Docker refuses is refused again, all but
# those namespaces (syscall-filter.mjs). No program it starts can take it off,
# nor get more rights than it was started with (no_new_privs, which a filter
# asks for). Whether the sandbox then works is up to the launcher, which asks
# Chrome.
#
# Without that line in the YAML, Docker's filter is on and Chrome runs without
# its sandbox, as it always did.
if [ "$(awk '$1 == "Seccomp:" { print $2 }' /proc/self/status)" = 0 ]; then
  if ! filter_said=$(setpriv --seccomp-filter /cobrowser/container.bpf true 2>&1); then
    echo "[FATAL] Docker's filter of system calls is off here and this container's own could not be put on: $filter_said"
    exit 1
  fi
  echo "[own filter] Docker's filter of system calls is off here (seccomp=unconfined); this container's own goes on in its place"
  again+=(--seccomp-filter /cobrowser/container.bpf)
  OWN_FILTER=on
fi

if [ ${#again[@]} -gt 0 ]; then
  export DIRECT_RULE OWN_FILTER
  exec setpriv "${again[@]}" "$0" "$@"
fi
if [ -n "$keeps_net_admin" ]; then
  echo "[own network] This container may not give the NET_ADMIN capability up again (no SETPCAP): what it starts as root keeps it"
fi

# Only for what the log says: the rule is set above whenever it can be, and
# what gets out is tried here, whatever this says.
rule_is=${DIRECT_RULE:-}
own_filter=${OWN_FILTER:-}
unset DIRECT_RULE OWN_FILTER
if tried=$(setpriv --reuid="$CHROME_RUN_AS" --regid="$CHROME_RUN_AS" --clear-groups node /cobrowser/direct-check.mjs 2>&1); then
  if [ "$rule_is" = set ]; then
    echo "[own network] Chrome's own user sends nothing out of this container by itself, only through the proxy (a rule refuses it; tried: $tried)"
  else
    echo "[own network] No rule keeps Chrome's own user inside this container, though what was tried did not get out ($tried)"
  fi
else
  echo "[own network] NOT closed: Chrome's own user can connect out by itself, past the proxy (tried: $tried)"
  if [ "$rule_is" = set ]; then
    echo "[own network] The rule that refuses it was taken and does not hold."
  fi
fi
if [ -z "$rule_is" ]; then
  echo "[own network] A rule that keeps it inside takes cap_add: [NET_ADMIN] in the app's YAML (see the README): this container may not set one."
fi
# Of what this script starts only Chrome needs a namespace. The proxy and the
# MCP server get a second filter, which refuses them, as Docker's does.
NO_NAMESPACES=()
if [ "$own_filter" = on ]; then
  NO_NAMESPACES=(setpriv --seccomp-filter /cobrowser/no-namespaces.bpf)
fi

# The MCP token, the page's password and the updater's token are for the MCP
# server alone, and your VNC password is for the VNC server alone: out of the
# environment before anything else starts, so Chrome and the proxy never
# carry them. The launcher's own names for a VNC password go too: only this
# script fills them in, as plain variables that nothing it starts inherits.
MCP_TOKEN_ONLY_FOR_MCP="${MCP_TOKEN:-}"
PAGE_PASSWORD_ONLY_FOR_MCP="${PAGE_PASSWORD:-}"
UPDATE_TOKEN_ONLY_FOR_MCP="${UPDATE_TOKEN:-}"
VNC_PASSWORD_ONLY_FOR_VNC="${VNC_PASSWORD_OWN:-}"
unset MCP_TOKEN PAGE_PASSWORD UPDATE_TOKEN VNC_PASSWORD_OWN VNC_PASSWORD VNC_LAN_PASSWORD

# This server's own name is blocked in the browser it drives: if the user ever
# logged in to its page in there, an agent could allow itself (or others).
if [ -n "${PUBLIC_URL:-}" ]; then
  own_host="${PUBLIC_URL#*://}"
  own_host="${own_host%%[/:?#]*}"
  export BLOCKED_SITES="${BLOCKED_SITES:+$BLOCKED_SITES,}$own_host"
fi

CDP_PORT=9222
# One VNC server, the launcher's first, with your own password (VNC reads its
# first 8 characters). The viewer on your page reaches it through the MCP
# server, so it is for this container only. The launcher's second server is
# for a network, so it is never asked for.
VNC_OWN_PORT=5901
VNC_BIND_ADDR="localhost"
if [ -n "$VNC_PASSWORD_ONLY_FOR_VNC" ]; then
  VNC_PORT=$VNC_OWN_PORT
  VNC_PASSWORD="$VNC_PASSWORD_ONLY_FOR_VNC"
else
  echo "[VNC] VNC_PASSWORD_OWN is not set: no VNC for you, so no way to take over a page"
  # The launcher starts its server anyway, with "secret" for a password. So it
  # gets one nobody knows, on a port the MCP server does not look at.
  VNC_PORT=5900
  VNC_PASSWORD="$(head -c 18 /dev/urandom | base64)"
fi
# The profile. It keeps what the user signs in to over VNC, as a person's own browser would.
SESSION_DIR="/data/sessions/chrome-user-data"
# CDP listens inside the container only: agents get the MCP server's tools,
# never CDP itself.
SOCAT_BIND_ADDR="127.0.0.1"
CHROME_SANDBOX="${CHROME_SANDBOX:-auto}"

# Every request Chrome makes goes through the egress proxy, which refuses
# anything that is not the public internet (egress-proxy.mjs). `<-loopback>`
# takes away Chrome's own exception for localhost, so that goes to the proxy
# and is refused too. It runs as a user of its own: not root, and not Chrome's,
# whose processes the launcher ends before each launch.
PROXY_AS=(setpriv --reuid=egress --regid=egress --clear-groups --no-new-privs)
if ! "${PROXY_AS[@]}" true 2>/dev/null; then
  PROXY_AS=()
  echo "[egress] this container may not switch user (no SETUID/SETGID capability); the proxy runs as root"
fi
"${NO_NAMESPACES[@]}" "${PROXY_AS[@]}" node /cobrowser/egress-proxy.mjs &
PROXY_PID=$!
for _ in $(seq 1 20); do
  (exec 3<>/dev/tcp/127.0.0.1/3128) 2>/dev/null && break
  sleep 0.25
done
EXTRA_CHROME_ARGS=(
  --proxy-server=http://127.0.0.1:3128
  "--proxy-bypass-list=<-loopback>"
)
# This container's own filter keeps Chrome from asking the kernel which networks
# there are (syscall-filter.mjs), so its list of them is empty. The first WebRTC
# connection of a page can then wait for that list for ever. With this flag the
# container's own loopback is on it, which is enough. Pages do not get to see
# the list either way: the launcher's setting for WebRTC keeps it from them.
if [ "$own_filter" = on ]; then
  EXTRA_CHROME_ARGS+=(--allow-loopback-in-peer-connection)
fi

# The time zone and languages of someone at home on this connection, which the
# user sets: a Dutch address with a browser in UTC is one of the mismatches
# fingerprint checks look for. The launcher gives Chrome both,
# and puts the languages in the profile too (Chrome keeps the ones it chose
# when it made a profile). BROWSER_LANGUAGES is taken in either form,
# nl-NL,nl or nl_NL:nl as this script once took it.
export TZ="${BROWSER_TIMEZONE:-UTC}"
languages="${BROWSER_LANGUAGES:-en-US,en}"
languages="${languages//_/-}"
export CHROME_LANGUAGES="${languages//:/,}"

# A fresh profile, asked for on the user's page (/browser): the MCP server
# writes a new profile's name to the launcher's switch file, and the launcher
# restarts Chrome on it. The file is the MCP server's to write and nothing
# else of /data/sessions is; the launcher only takes a name under
# chrome-profiles from it. Only the profile it names is kept: the others,
# with their cookies and sign-ins, are deleted here, before Chrome starts.
DESIRED_PROFILE_FILE=/data/sessions/.desired-profile-dir
mkdir -p /data/sessions
[ -L "$DESIRED_PROFILE_FILE" ] && rm -f "$DESIRED_PROFILE_FILE"
desired=$(head -c 256 "$DESIRED_PROFILE_FILE" 2>/dev/null | tr -d '\r\n' || true)
if [[ $desired =~ ^/data/sessions/chrome-profiles/profile-[0-9]+$ ]]; then
  for old in /data/sessions/chrome-profiles/profile-* "$SESSION_DIR"; do
    if [ -e "$old" ] && [ "$old" != "$desired" ]; then
      echo "[profile] deleting $old: Chrome uses $desired"
      rm -rf -- "$old"
    fi
  done
fi
touch "$DESIRED_PROFILE_FILE"
chown agent:agent "$DESIRED_PROFILE_FILE"
chmod 644 "$DESIRED_PROFILE_FILE"
export DESIRED_PROFILE_FILE

# Extensions, added and removed by the user on their page (/browser). The MCP
# server keeps them in a file of its own, a line each: the Web Store ID, and
# after a space the name it shows. This script, as root, turns them into a
# policy that has Chrome install them from the Web Store and keep them. The
# base's policy still refuses every other extension, so nothing else can be
# installed, by anyone. Only the IDs are taken from the file (32 letters a to
# p at the start of a line, at most 20), so what else is in it reaches no
# policy. While the policy is there, the launcher leaves Chrome's background
# networking on, which installs and updates need (BACKGROUND_NETWORKING_FILE).
# A change restarts Chrome, which reads its policy only as it starts (tried:
# it took none of a new file in 45 seconds).
install -d -o agent -g agent -m 700 /data/extensions
EXTENSIONS_FILE=/data/extensions/wanted
EXTENSIONS_POLICY=/etc/opt/chrome/policies/managed/cobrowser-extensions.json
BACKGROUND_NETWORKING_FILE="$EXTENSIONS_POLICY"
wanted_extensions() {
  [ -f "$EXTENSIONS_FILE" ] && [ ! -L "$EXTENSIONS_FILE" ] || return 0
  timeout 2 head -c 8192 "$EXTENSIONS_FILE" | sed -nE 's/^([a-p]{32})( .*)?$/\1/p' | head -n 20 | sort -u
}
# Writes the policy for the IDs on stdin, or takes it away when there are
# none. Says whether it changed: 0 when it did.
write_extension_policy() {
  local ids new
  ids=$(cat)
  if [ -z "$ids" ]; then
    [ -e "$EXTENSIONS_POLICY" ] || return 1
    rm -f "$EXTENSIONS_POLICY"
    return 0
  fi
  new=$(jq -Rn '{ExtensionInstallForcelist: [inputs | . + ";https://clients2.google.com/service/update2/crx"]}' <<< "$ids")
  [ "$new" != "$(cat "$EXTENSIONS_POLICY" 2>/dev/null)" ] || return 1
  printf '%s\n' "$new" > "$EXTENSIONS_POLICY.new"
  chmod 644 "$EXTENSIONS_POLICY.new"
  mv -f "$EXTENSIONS_POLICY.new" "$EXTENSIONS_POLICY"
}
wanted_extensions | write_extension_policy || true
if [ -e "$EXTENSIONS_POLICY" ]; then
  echo "[extensions] Chrome installs and keeps these, from the Web Store: $(wanted_extensions | paste -sd ' ' -)"
else
  echo "[extensions] none"
fi

# Chrome's own Mode, light or dark, as the device the user watches on. Their
# page tells the MCP server, which writes it to a file of its own when no agent
# has access (appearance.ts). This copies it, checked, to where the launcher
# reads it at each launch (COLOR_SCHEME_FILE), and Chrome restarts on a
# change. No file is light, Chrome's own.
install -d -o agent -g agent -m 700 /data/appearance
SCHEME_WANTED_FILE=/data/appearance/color-scheme
install -d -m 755 /run/cobrowser
export COLOR_SCHEME_FILE=/run/cobrowser/color-scheme
wanted_scheme() {
  [ -f "$SCHEME_WANTED_FILE" ] && [ ! -L "$SCHEME_WANTED_FILE" ] || return 0
  timeout 2 head -c 16 "$SCHEME_WANTED_FILE" | tr -d '[:space:]' | grep -xE 'light|dark' || true
}
# Writes the scheme on stdin, if it is one and not the one there. Says whether
# it changed: 0 when it did.
write_scheme() {
  local scheme
  scheme=$(cat)
  [ -n "$scheme" ] && [ "$scheme" != "$(cat "$COLOR_SCHEME_FILE" 2> /dev/null)" ] || return 1
  printf '%s\n' "$scheme" > "$COLOR_SCHEME_FILE.new"
  chmod 644 "$COLOR_SCHEME_FILE.new"
  mv -f "$COLOR_SCHEME_FILE.new" "$COLOR_SCHEME_FILE"
}
wanted_scheme | write_scheme || true
echo "[appearance] $(cat "$COLOR_SCHEME_FILE" 2> /dev/null || echo light)"

# The languages, chosen on the user's page (/browser): the MCP server writes
# the list to a file of its own (languages.ts); this copies it, checked, to
# where the launcher reads it at each launch (LANGUAGES_FILE), and Chrome
# restarts on a change. No file: BROWSER_LANGUAGES, above.
install -d -o agent -g agent -m 700 /data/languages
LANGUAGES_WANTED_FILE=/data/languages/wanted
export LANGUAGES_FILE=/run/cobrowser/languages
wanted_languages() {
  [ -f "$LANGUAGES_WANTED_FILE" ] && [ ! -L "$LANGUAGES_WANTED_FILE" ] || return 0
  timeout 2 head -c 512 "$LANGUAGES_WANTED_FILE" | tr -d '[:space:]' |
    grep -xE '[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*(,[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*)*' || true
}
# Writes the list on stdin, or takes the file away when there is none. Says
# whether it changed: 0 when it did.
write_languages() {
  local list
  list=$(cat)
  if [ -z "$list" ]; then
    [ -e "$LANGUAGES_FILE" ] || return 1
    rm -f "$LANGUAGES_FILE"
    return 0
  fi
  [ "$list" != "$(cat "$LANGUAGES_FILE" 2> /dev/null)" ] || return 1
  printf '%s\n' "$list" > "$LANGUAGES_FILE.new"
  chmod 644 "$LANGUAGES_FILE.new"
  mv -f "$LANGUAGES_FILE.new" "$LANGUAGES_FILE"
}
wanted_languages | write_languages || true
echo "[languages] $(cat "$LANGUAGES_FILE" 2> /dev/null || echo "$CHROME_LANGUAGES, the app's own")"

# Chrome itself, which is not in the image (install-chrome.sh says why).
/install-chrome.sh

# shellcheck source=/dev/null
source /chrome-common.sh

# A stop of the container comes here as SIGTERM. It ends the launcher's loop,
# so that Chrome is not started again, and with that the wait at the end of
# this script, which closes Chrome. Nobody can have used Chrome before this.
stopped=""
trap 'stopped=1; kill "$CHROME_PID" 2> /dev/null || true' TERM INT

# The launcher has said whether Chrome runs with its sandbox. When it does not,
# what it takes.
if [ "$CHROME_SANDBOX" != off ] && pgrep -u "$CHROME_RUN_AS" -f -- ' --no-sandbox' > /dev/null; then
  if [ "$own_filter" = on ]; then
    echo "[sandbox] This container lets Chrome make the namespaces its sandbox takes, and it still did not start with it. The machine itself may refuse them (sysctl kernel.unprivileged_userns_clone, user.max_user_namespaces)."
  else
    echo "[sandbox] Chrome's sandbox takes security_opt: [seccomp=unconfined] in the app's YAML (see the README). This container then puts a filter of its own in the place of Docker's."
  fi
fi

# Has Chrome close, so that it saves what sites stored (close-chrome.mjs). When
# it does not answer it is only just starting, and the interrupt ends it, or it
# is closing already, and the interrupt changes nothing (tried).
close_chrome() {
  "${NO_NAMESPACES[@]}" runuser -u agent -- node /cobrowser/close-chrome.mjs "$INTERNAL_CDP_PORT" || pkill -INT -o -x chrome || true
}

# A change to the extensions, the appearance or the languages while the app
# runs: the new policy, Mode or languages, and Chrome restarts on it (the
# launcher starts it again within a second, on the same profile, and sets the
# Mode and the languages as it does).
(
  while sleep 2; do
    restart=""
    if wanted_extensions | write_extension_policy; then
      ids=$(wanted_extensions | paste -sd ' ' -)
      echo "[extensions] changed, Chrome restarts: ${ids:-none}"
      restart=1
    fi
    if wanted_scheme | write_scheme; then
      echo "[appearance] $(cat "$COLOR_SCHEME_FILE"), Chrome restarts"
      restart=1
    fi
    if wanted_languages | write_languages; then
      echo "[languages] $(cat "$LANGUAGES_FILE" 2> /dev/null || echo "the app's own"), Chrome restarts"
      restart=1
    fi
    if [ -n "$restart" ]; then
      close_chrome
    fi
  done
) &
WATCHER_PID=$!

# Only the MCP server, which starts below, is for outside this container.
# Stop if anything listens on more than the container's own loopback by now,
# as x11vnc once did on IPv6 whatever address it was given, rather than run
# with VNC open to the Docker network. (In /proc/net/tcp the state 0A is listening, and the
# address is in hex.)
open_ports=$(awk 'FNR > 1 && $4 == "0A" && $2 !~ /^(......7F|00000000000000000000000001000000):/ { print $2 }' /proc/net/tcp /proc/net/tcp6 2>/dev/null |
  while IFS=: read -r _ port; do printf ' %d' "$((16#$port))"; done)
if [ -n "$open_ports" ]; then
  echo "[FATAL] something in this container listens to the outside, on port$open_ports; only the MCP server may"
  exit 1
fi

# The MCP server (MCP_TOKEN), on :8930: the one port this container
# publishes, for the reverse proxy. It also serves noVNC and bridges it to the
# VNC server above. It runs as its own user, and only drives Chrome over CDP.
# Its settings go in its environment, not on its command line, which every
# user in the container (Chrome's too) can read.
# Site notes agents save (site-notes.ts): the MCP server's alone, not Chrome's.
install -d -o agent -g agent -m 700 /data/notes
export SITE_NOTES_FILE=/data/notes/site-notes.json
# What agents did, with pictures of pages the user is signed in to (history.ts):
# the same.
install -d -o agent -g agent -m 700 /data/history
export HISTORY_DIR=/data/history
export COBROWSER_CDP="http://127.0.0.1:$CDP_PORT"
export VNC_OWN_PORT
export MCP_PATH_TOKEN="${MCP_PATH_TOKEN:-}"
export PAGE_URL_HINT="${PUBLIC_URL:+${PUBLIC_URL%/}/}"
BROWSER_LANGUAGES_DEFAULT="$CHROME_LANGUAGES" MCP_TOKEN="$MCP_TOKEN_ONLY_FOR_MCP" PAGE_PASSWORD="$PAGE_PASSWORD_ONLY_FOR_MCP" UPDATE_TOKEN="$UPDATE_TOKEN_ONLY_FOR_MCP" "${NO_NAMESPACES[@]}" runuser -u agent -- node /cobrowser/mcp/src/server.ts &
MCP_PID=$!

echo "cobrowser: CDP on :$CDP_PORT (inside), MCP and noVNC on :8930, egress through the proxy"

# This waits until the container is stopped, or until any part stops for good:
# then the container ends too, and Docker starts it again. (Chrome itself is
# respawned by the launcher's own loop.)
wait -n "$CHROME_PID" "$XVFB_PID" "$SOCAT_PID" "$PROXY_PID" "$MCP_PID" "$WATCHER_PID" || true
[ -n "$stopped" ] || echo "[FATAL] a part stopped; exiting so the container restarts"

# The end of the container kills what still runs, so Chrome is closed first.
# With a stop Docker gives a container 10 seconds for this.
kill "$CHROME_PID" "$WATCHER_PID" 2> /dev/null || true # neither starts it again
closing_until=$((SECONDS + 8))
if pgrep -x chrome > /dev/null; then close_chrome; fi
while pgrep -x chrome > /dev/null && [ "$SECONDS" -lt "$closing_until" ]; do sleep 0.1; done
if pgrep -x chrome > /dev/null; then
  echo "[Chrome] did not close in time; what sites saved in the last half minute may be lost"
else
  echo "[Chrome] closed, with what sites saved"
fi
[ -n "$stopped" ] || exit 1
