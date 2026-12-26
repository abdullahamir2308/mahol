# shellcheck shell=sh
# Dumps the database, encrypts it for BACKUP_AGE_RECIPIENT and stores it in BACKUP_DEST. Exits non-zero
# whenever no backup was stored: a green run of backup.yml is the release's proof. docs/runbooks/restore.md.
#
# Environment: PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE (session pooler), BACKUP_AGE_RECIPIENT, BACKUP_DEST
# (an rclone path such as r2:bucket, or a directory); optional BACKUP_HEARTBEAT_URL, BACKUP_MIN_BYTES,
# BACKUP_KEEP (age after which older backups are deleted), BACKUP_WORK.
TITLE="Backup"
. "$(dirname "$0")/common.sh"

stored=""
WORK=""
finish() {
  status=$?
  [ -z "$WORK" ] || rm -rf "$WORK"
  if [ "$status" -ne 0 ] && [ -z "$stored" ] && [ -n "${BACKUP_HEARTBEAT_URL:-}" ]; then
    curl -fsS -m 10 -o /dev/null "${BACKUP_HEARTBEAT_URL%/}/fail" 2>/dev/null || true
  fi
}
trap finish EXIT

require PGHOST PGUSER PGPASSWORD BACKUP_AGE_RECIPIENT BACKUP_DEST
require_recipient
export PGDATABASE="${PGDATABASE:-postgres}" PGCONNECT_TIMEOUT=30
make_work
mkdir "$WORK/content"
cd "$WORK/content"

# Tables of the platform that our role may read but not fill (Auth's and Storage's own bookkeeping) can't be
# restored, so they are left out. Never one of ours.
skip=$(psql -X -v ON_ERROR_STOP=1 -At -c "select n.nspname || '.' || c.relname from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('auth', 'storage') and c.relkind in ('r', 'p')
    and not (has_table_privilege(c.oid, 'insert') and has_table_privilege(c.oid, 'delete')) order by 1") \
  || fail "the database can't be read. Nothing was stored."
exclude=""
for table in $skip; do
  exclude="$exclude --exclude-table=$table"
done

# One pg_dump, so one snapshot. Data only: the schema comes from the migrations in the repository, and the
# restore applies the same ones. Sessions and one-time tokens stay out: after a restore people sign in again.
# shellcheck disable=SC2086
pg_dump --data-only --no-owner --no-privileges $exclude \
  --schema=auth --schema=public --schema=private --schema=storage \
  --exclude-table-data=auth.sessions --exclude-table-data=auth.refresh_tokens \
  --exclude-table-data=auth.mfa_amr_claims --exclude-table-data=auth.one_time_tokens \
  --exclude-table-data=auth.flow_state --exclude-table-data=auth.audit_log_entries \
  --exclude-table-data=auth.refresh_tokens_id_seq \
  --file=data.sql || fail "pg_dump failed. Nothing was stored."

psql -X -v ON_ERROR_STOP=1 -At -o migrations.txt \
  -c "select version from supabase_migrations.schema_migrations order by version" \
  || fail "the migration list could not be read"
psql -X -v ON_ERROR_STOP=1 -At -o cron.sql \
  -c "select format('select cron.schedule(%L, %L, %L);', jobname, schedule, command)
        || case when active then '' else format(E'\nupdate cron.job set active = false where jobname = %L;', jobname) end
      from cron.job order by jobname" || fail "the cron jobs could not be read"
# The key of the ban list. A new project makes its own, under which no old hash matches. It goes into the
# encrypted file and nowhere else.
psql -X -v ON_ERROR_STOP=1 -At -o phone_hash_key \
  -c "select decrypted_secret from vault.decrypted_secrets where name = 'phone_hash_key'" \
  || fail "the Vault key could not be read"

[ -s phone_hash_key ] || fail "the Vault has no phone_hash_key. Without it the ban list is worthless."
[ -s migrations.txt ] || fail "the database has no migrations"
bytes=$(wc -c <data.sql | tr -d ' ')
[ "$bytes" -ge "${BACKUP_MIN_BYTES:-20000}" ] || fail "the dump is too small ($bytes bytes)"
for table in auth.users auth.identities public.profiles public.app_settings private.phone_blocks; do
  grep -q "^COPY $table " data.sql || fail "the dump has no table $table"
done

tar -cf - . | gzip | age -r "$BACKUP_AGE_RECIPIENT" >"$WORK/backup.age" || fail "encryption failed"
[ -s "$WORK/backup.age" ] || fail "encryption produced nothing"

name="mahol-$(date -u +%Y%m%dT%H%M%SZ).tar.gz.age"
store "$WORK/backup.age" "$BACKUP_DEST/db/$name"
stored=yes
echo "Stored $name ($(wc -c <"$WORK/backup.age" | tr -d ' ') bytes, encrypted)."

# Seven files of nightly backups: nothing older than about seven days stays (the privacy text).
rclone delete --min-age "${BACKUP_KEEP:-156h}" "$BACKUP_DEST/db" \
  || echo "::warning title=$TITLE::old backups could not be deleted"

if [ -z "${BACKUP_HEARTBEAT_URL:-}" ]; then
  echo "::warning title=$TITLE::BACKUP_HEARTBEAT_URL is not set: nobody is told when backups stop."
elif ! curl -fsS -m 10 --retry 3 -o /dev/null "$BACKUP_HEARTBEAT_URL" 2>/dev/null; then
  echo "::warning title=$TITLE::the backup heartbeat could not be reached"
fi
