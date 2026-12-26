# shellcheck shell=sh
# After a restore: deletes again the accounts that were deleted after the backup was made, as the app does it
# (delete_my_account, then the account), so bans and blocks are written and hosted plans cancelled.
#
#   replay.sh <age identity file> <ledger directory>     the files of BACKUP_DEST/ledger
# Environment: PG* of the restored database. Safe to run twice.
TITLE="Replay deletions"
. "$(dirname "$0")/common.sh"

[ $# -eq 2 ] || fail "usage: replay.sh <identity file> <ledger directory>"
[ -f "$1" ] || fail "there is no key file at $1"
[ -d "$2" ] || fail "there is no ledger folder at $2"
require PGHOST PGUSER PGPASSWORD
export PGDATABASE="${PGDATABASE:-postgres}"
WORK=""
trap '[ -z "$WORK" ] || rm -rf "$WORK"' EXIT
make_work
: >"$WORK/all"
for file in "$2"/*.age; do
  [ -e "$file" ] || continue
  age -d -i "$1" "$file" >>"$WORK/all" || fail "a ledger file could not be decrypted"
done
sort -u "$WORK/all" >"$WORK/sorted"
# grep: 1 means no line matched, which is fine; anything higher is a failure.
grep -E '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' "$WORK/sorted" >"$WORK/ids" || [ $? -eq 1 ] \
  || fail "the ledger could not be read"
{
  while read -r id; do
    cat <<SQL
begin;
select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, true),
       public.delete_my_account() from auth.users where id = '$id';
with gone as (delete from auth.users where id = '$id' returning 1) select count(*) from gone;
-- Members were told when the account was first deleted: what this transaction queued is not sent again.
update public.notifications set delivery_status = 'skipped', last_error = 'skipped: told before the restore'
 where delivery_status = 'pending' and created_at = now();
commit;
SQL
  done <"$WORK/ids"
} >"$WORK/replay.sql"
psql -X -q -At -v ON_ERROR_STOP=1 -o "$WORK/result" -f "$WORK/replay.sql" || fail "stopped. Run it again after fixing the cause."
echo "$(wc -l <"$WORK/ids" | tr -d ' ') ids in the ledger, $(grep -c '^1$' "$WORK/result" || true) accounts deleted again."
