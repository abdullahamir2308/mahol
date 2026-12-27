# shellcheck shell=sh
# Loads a backup into a FRESH database that has exactly the backup's migrations and no accounts, all in one
# transaction. Run it by hand, never in CI. docs/runbooks/restore.md.
#
#   restore.sh <backup.tar.gz.age> <age identity file>
# Environment: PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE of the NEW database.
# `restore.sh --migrations <backup> <identity>` only prints the backup's newest migration.
TITLE="Restore"
. "$(dirname "$0")/common.sh"

only_migrations=""
if [ "${1:-}" = "--migrations" ]; then
  only_migrations=yes
  shift
fi
[ $# -eq 2 ] || fail "usage: restore.sh [--migrations] <backup.tar.gz.age> <identity file>"
[ -f "$1" ] || fail "there is no backup file at $1"
[ -f "$2" ] || fail "there is no key file at $2"
WORK=""
trap '[ -z "$WORK" ] || rm -rf "$WORK"' EXIT
make_work
age -d -i "$2" "$1" >"$WORK/backup.tar.gz" || fail "the backup could not be decrypted: this is not its key, or the file is damaged"
tar -xzf "$WORK/backup.tar.gz" -C "$WORK" || fail "the decrypted archive is damaged"
cd "$WORK"
if [ -n "$only_migrations" ]; then
  echo "Newest migration in the backup: $(tail -n 1 migrations.txt)"
  exit 0
fi

require PGHOST PGUSER PGPASSWORD
export PGDATABASE="${PGDATABASE:-postgres}"
psql -X -v ON_ERROR_STOP=1 -At -o target.txt \
  -c "select version from supabase_migrations.schema_migrations order by version" \
  || fail "the target has no migrations: apply them first"
cmp -s migrations.txt target.txt \
  || fail "the target's migrations differ from the backup's (newest in the backup: $(tail -n 1 migrations.txt)). Apply exactly those."
accounts=$(psql -X -v ON_ERROR_STOP=1 -At -c "select count(*) from auth.users")
[ "$accounts" = "0" ] || fail "the target already has accounts. Restore only into a fresh project."

# Every table of the dump, and the number of rows it must have afterwards. A COPY block ends with "\.".
awk '/^COPY [a-z_]+\./ { table = $2; rows = 0; inside = 1; next }
     inside && $0 == "\\." { print table, rows; inside = 0; next }
     inside { rows++ }' data.sql >counts.txt

{
  # Triggers and foreign keys are off while loading: the rows are already what the triggers made of them.
  echo "set session_replication_role = replica;"
  awk '{ print "delete from " $1 ";" }' counts.txt
  echo '\i data.sql'
  echo "select pg_catalog.set_config('search_path', 'public, extensions', false);"
  cat cron.sql
  echo '\set phone_key `cat phone_hash_key`'
  echo "select case when exists (select 1 from vault.secrets where name = 'phone_hash_key')"
  echo "  then (select vault.update_secret(id, :'phone_key')::text from vault.secrets where name = 'phone_hash_key')"
  echo "  else vault.create_secret(:'phone_key', 'phone_hash_key')::text end is not null as key_restored;"
  awk '{ printf "do $$ begin if (select count(*) from %s) <> %d then raise exception '\''%s does not have the %d rows of the backup'\''; end if; end $$;\n", $1, $2, $1, $2 }' counts.txt
  # Notifications that were waiting when the backup was made are old news: most were sent since.
  echo "update public.notifications set delivery_status = 'skipped', last_error = 'skipped: restored from a backup'"
  echo " where delivery_status in ('pending', 'failed');"
  # A backup holds no sessions, so people who were using the app may look long gone. Give them 30 days to sign in
  # again before unfinished accounts are deleted. In this transaction: the job can't run in between. A backup
  # from before that job has no such column.
  echo "do \$\$ begin if exists (select 1 from information_schema.columns where table_schema = 'public'"
  echo "  and table_name = 'app_settings' and column_name = 'unfinished_accounts_paused_until') then"
  echo "  update public.app_settings set unfinished_accounts_paused_until = now() + interval '30 days'; end if; end \$\$;"
  echo "set session_replication_role = origin;"
} >restore.sql

psql -X -q -v ON_ERROR_STOP=1 --single-transaction -o result.txt -f restore.sql \
  || fail "nothing was restored (one transaction)"
echo "Restored $(wc -l <counts.txt | tr -d ' ') tables, each with the backup's number of rows, the cron jobs and the Vault key."
echo "Now delete again the accounts that were deleted after the backup (replay.sh)."
