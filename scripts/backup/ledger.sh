# shellcheck shell=sh
# Copies the ids of accounts deleted since the last run out of the database, encrypted, so that a restore can
# delete them again even when the database is gone. Hourly (deletion-ledger.yml). Ids only.
#
# Environment: as backup.sh; LEDGER_HEARTBEAT_URL instead of the backup's. Every run removes entries older
# than 38 days (longer than any backup lives, 35 at most), and prints the same line whether or not somebody deleted an account.
TITLE="Deletion ledger"
. "$(dirname "$0")/common.sh"

done_=""
WORK=""
finish() {
  status=$?
  [ -z "$WORK" ] || rm -rf "$WORK"
  if [ "$status" -ne 0 ] && [ -z "$done_" ] && [ -n "${LEDGER_HEARTBEAT_URL:-}" ]; then
    beat "${LEDGER_HEARTBEAT_URL%/}/fail" || true
  fi
}
trap finish EXIT
require PGHOST PGUSER PGPASSWORD BACKUP_AGE_RECIPIENT BACKUP_DEST
require_recipient
export PGDATABASE="${PGDATABASE:-postgres}" PGCONNECT_TIMEOUT=30
make_work
cd "$WORK"

psql -X -v ON_ERROR_STOP=1 -At -o ids.txt \
  -c "select user_id from private.deleted_accounts where exported_at is null order by user_id" \
  || fail "the list of deleted accounts could not be read"
if [ -s ids.txt ]; then
  age -r "$BACKUP_AGE_RECIPIENT" -o ids.age ids.txt || fail "encryption failed"
  store ids.age "$BACKUP_DEST/ledger/deleted-$(date -u +%Y%m%dT%H%M%SZ).txt.age"
  # Marked only after the file is stored. The ids come back from the file, so a later deletion isn't marked.
  {
    echo "create temp table copied (user_id uuid);"
    echo "\\copy copied from 'ids.txt'"
    echo "update private.deleted_accounts a set exported_at = now() from copied c where a.user_id = c.user_id;"
  } >mark.sql
  psql -X -q -v ON_ERROR_STOP=1 -f mark.sql || fail "stored, but the rows could not be marked (the next run stores them again)"
fi
rclone delete --min-age 38d --include "/ledger/**" "$BACKUP_DEST" || fail "old entries could not be deleted"
done_=yes
echo "Deletion ledger done."

if [ -z "${LEDGER_HEARTBEAT_URL:-}" ]; then
  echo "::warning title=$TITLE::LEDGER_HEARTBEAT_URL is not set: nobody is told when the ledger stops."
elif ! beat "$LEDGER_HEARTBEAT_URL"; then
  echo "::warning title=$TITLE::the ledger heartbeat could not be reached"
fi
