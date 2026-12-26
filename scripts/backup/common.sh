# shellcheck shell=sh
# Shared by backup.sh, ledger.sh, restore.sh and replay.sh. THE REPOSITORY'S LOGS ARE PUBLIC: print names of
# settings, sizes and outcomes; never a value, a row or a key.
set -eu
umask 077

fail() {
  echo "::error title=$TITLE::$*"
  exit 1
}

# require NAME...: stops and names every setting that is empty.
require() {
  missing=""
  for name in "$@"; do
    eval "value=\${$name:-}"
    [ -n "$value" ] || missing="$missing $name"
  done
  [ -z "$missing" ] || fail "missing settings:$missing. Nothing was stored."
}

# Only a public key may be here: GitHub must never hold the key that decrypts.
require_recipient() {
  case "$BACKUP_AGE_RECIPIENT" in
    age1*) ;;
    *) fail "BACKUP_AGE_RECIPIENT is not an age public key (age1...). Nothing was stored." ;;
  esac
}

# Plaintext lives only here. /work is a tmpfs in every documented run, so it never reaches a disk.
make_work() {
  WORK=$(mktemp -d "${BACKUP_WORK:-/work}/run.XXXXXX")
  WORK=$(cd "$WORK" && pwd) # absolute: the scripts change into it and remove it afterwards
}

# store FILE DESTINATION: uploads and compares the stored size with the local one.
store() {
  rclone copyto "$1" "$2" || fail "the upload failed. Nothing was stored."
  want=$(wc -c <"$1" | tr -d ' ')
  got=$(rclone lsl "$2" | awk 'NR == 1 { print $1 }')
  [ "$want" = "$got" ] || fail "the stored file is not as long as the one sent"
}

# beat URL [TEXT]: tells a Better Stack heartbeat (URL/fail reports a failure; TEXT is shown in the incident).
# Never prints the URL or the text.
beat() {
  for attempt in 1 2 3; do
    wget -q -T 10 -O /dev/null ${2:+--post-data "$2"} "$1" 2>/dev/null && return 0
    sleep "$attempt"
  done
  return 1
}
