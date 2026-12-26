# shellcheck shell=sh
# Copies the ids of accounts deleted since the last run out of the database, encrypted, so that a restore can
# delete them again even when the database is gone. Hourly (deletion-ledger.yml). Ids only.
#
# Environment: as backup.sh, without the heartbeat. Entries older than 30 days are removed from storage.
TITLE="Deletion ledger"
. "$(dirname "$0")/common.sh"

WORK=""
trap '[ -z "$WORK" ] || rm -rf "$WORK"' EXIT
require PGHOST PGUSER PGPASSWORD BACKUP_AGE_RECIPIENT BACKUP_DEST
require_recipient
export PGDATABASE="${PGDATABASE:-postgres}" PGCONNECT_TIMEOUT=30
make_work
cd "$WORK"

psql -X -v ON_ERROR_STOP=1 -At -o ids.txt \
  -c "select user_id from private.deleted_accounts where exported_at is null order by user_id" \
  || fail "the list of deleted accounts could not be read"
if [ ! -s ids.txt ]; then
  echo "Nothing new."
  exit 0
fi
age -r "$BACKUP_AGE_RECIPIENT" <ids.txt >ids.age || fail "encryption failed"
store ids.age "$BACKUP_DEST/ledger/deleted-$(date -u +%Y%m%dT%H%M%SZ).txt.age"
# Marked only after the file is stored. The ids come back from the file, so a later deletion isn't marked.
{
  echo "create temp table copied (user_id uuid);"
  echo "\\copy copied from 'ids.txt'"
  echo "update private.deleted_accounts a set exported_at = now() from copied c where a.user_id = c.user_id;"
} >mark.sql
psql -X -q -v ON_ERROR_STOP=1 -f mark.sql || fail "stored, but the rows could not be marked (the next run stores them again)"
rclone delete --min-age 30d "$BACKUP_DEST/ledger" || echo "::warning title=$TITLE::old entries could not be deleted"
echo "Stored the newest deletions."
