# shellcheck shell=sh
# Dumps the database, encrypts it for BACKUP_AGE_RECIPIENT and stores it in BACKUP_DEST. Exits non-zero
# whenever no backup was stored: a green run of backup.yml is the release's proof. docs/runbooks/restore.md.
#
# Environment: PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE (session pooler), BACKUP_AGE_RECIPIENT, BACKUP_DEST
# (an rclone path such as r2:bucket, or a directory); optional BACKUP_HEARTBEAT_URL, BACKUP_MIN_BYTES,
# BACKUP_KEEP (age after which older backups are deleted, but never the newest 3), BACKUP_WORK.
# BACKUP_DEST/state/accounts holds the number of accounts of the last backup. It is never printed.
TITLE="Backup"
. "$(dirname "$0")/common.sh"

stored=""
alert=""
WORK=""
finish() {
  status=$?
  [ -z "$WORK" ] || rm -rf "$WORK"
  if [ "$status" -ne 0 ] && [ -z "$stored" ] && [ -n "${BACKUP_HEARTBEAT_URL:-}" ]; then
    beat "${BACKUP_HEARTBEAT_URL%/}/fail" "$alert" || true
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
# The ids of deleted accounts stay out too (the ledger carries them), and the health job's memory of the cron
# jobs, so that a restored database doesn't call them late before they had a chance to run.
# shellcheck disable=SC2086
pg_dump --data-only --no-owner --no-privileges $exclude \
  --schema=auth --schema=public --schema=private --schema=storage \
  --exclude-table-data=auth.sessions --exclude-table-data=auth.refresh_tokens \
  --exclude-table-data=auth.mfa_amr_claims --exclude-table-data=auth.one_time_tokens \
  --exclude-table-data=auth.flow_state --exclude-table-data=auth.audit_log_entries \
  --exclude-table-data=auth.refresh_tokens_id_seq \
  --exclude-table-data=private.deleted_accounts --exclude-table-data=private.health_jobs \
  --file=data.sql || fail "pg_dump failed. Nothing was stored."

psql -X -v ON_ERROR_STOP=1 -At -o migrations.txt \
  -c "select version from supabase_migrations.schema_migrations order by version" \
  || fail "the migration list could not be read"
psql -X -v ON_ERROR_STOP=1 -At -o cron.sql \
  -c "select format('select cron.schedule(%L, %L, %L);', jobname, schedule, command)
        || case when active then '' else
             format(E'\nselect cron.alter_job(jobid, active := false) from cron.job where jobname = %L;', jobname) end
      from cron.job order by jobname" || fail "the cron jobs could not be read"
# The key of the ban list. A new project makes its own, under which no old hash matches. It goes into the
# encrypted file and nowhere else.
psql -X -v ON_ERROR_STOP=1 -At -o phone_hash_key \
  -c "select decrypted_secret from vault.decrypted_secrets where name = 'phone_hash_key'" \
  || fail "the Vault key could not be read"

[ -s phone_hash_key ] || fail "the Vault has no phone_hash_key. Without it the ban list is worthless."
[ -s migrations.txt ] || fail "the database has no migrations"
bytes=$(wc -c <data.sql | tr -d ' ')
[ "$bytes" -ge "${BACKUP_MIN_BYTES:-20000}" ] || fail "the dump is too small"
for table in auth.users auth.identities public.profiles public.app_settings private.phone_blocks; do
  grep -q "^COPY $table " data.sql || fail "the dump has no table $table"
done

# An emptied database is not worth a backup, and must not push the good ones out. The number of accounts is
# compared with the last backup's: none although there were some, or fewer than half of 10 or more. Only
# confirmed accounts count (e-mail or phone): a burst of unconfirmed sign-ups that is cleaned up later is no loss.
# The columns are found by name in the dump's own header; a column is \N when empty.
accounts=$(awk -F '\t' '
  /^COPY auth\.users \(/ {
    names = $0; sub(/^[^(]*\(/, "", names); sub(/\).*/, "", names)
    total = split(names, column, ", ")
    for (i = 1; i <= total; i++) {
      if (column[i] == "email_confirmed_at") email = i
      if (column[i] == "phone_confirmed_at") phone = i
    }
    inside = 1; next
  }
  inside && $0 == "\\." { inside = 0 }
  inside && ($email != "\\N" || $phone != "\\N") { n++ }
  END { if (!email || !phone) exit 1; print n + 0 }' data.sql) || fail "the dump's accounts could not be read"
state=$(rclone lsf --files-only -R --include "/state/accounts" "$BACKUP_DEST") \
  || fail "the backup storage can't be read. Nothing was stored."
previous=0
if [ -n "$state" ]; then
  previous=$(rclone cat "$BACKUP_DEST/state/accounts") || fail "the last backup's record can't be read"
  case "$previous" in '' | *[!0-9]*) fail "the last backup's record is damaged (state/accounts)" ;; esac
fi
if { [ "$accounts" -eq 0 ] && [ "$previous" -gt 0 ]; } ||
  { [ "$previous" -ge 10 ] && [ $((accounts * 2)) -lt "$previous" ]; }; then
  # The log is public, so it says little; the reason goes to the alert.
  alert="Backup refused: most or all confirmed accounts are gone since the last backup. Nothing was stored or deleted (docs/runbooks/restore.md)."
  fail "the backup stopped at a safety check. Nothing was stored or deleted; the alert says why."
fi

# Separate steps, each checked: in a pipe only the last command's failure would be seen.
tar -czf "$WORK/content.tar.gz" -C "$WORK/content" . || fail "the archive could not be written"
members=$(tar -tzf "$WORK/content.tar.gz") || fail "the archive can't be read back"
for file in data.sql migrations.txt cron.sql phone_hash_key; do
  case "
$members
" in
    *"
./$file
"*) ;;
    *) fail "the archive has no $file" ;;
  esac
done
age -r "$BACKUP_AGE_RECIPIENT" -o "$WORK/backup.age" "$WORK/content.tar.gz" || fail "encryption failed"
[ -s "$WORK/backup.age" ] || fail "encryption produced nothing"

name="mahol-$(date -u +%Y%m%dT%H%M%SZ).tar.gz.age"
store "$WORK/backup.age" "$BACKUP_DEST/db/$name"
echo "$accounts" >"$WORK/accounts"
store "$WORK/accounts" "$BACKUP_DEST/state/accounts"
stored=yes
echo "Stored $name (encrypted)."

# About seven days of nightly files stay (the privacy text). The newest three stay however old they are, so
# failures or a quiet schedule never leave the bucket empty. A listing that fails deletes nothing.
if all=$(rclone lsf --files-only "$BACKUP_DEST/db") &&
  old=$(rclone lsf --files-only --min-age "${BACKUP_KEEP:-156h}" "$BACKUP_DEST/db"); then
  newest=$(sort <<LIST | tail -n 3
$all
LIST
  )
  for file in $old; do
    case "
$newest
" in
      *"
$file
"*) ;;
      *) rclone deletefile "$BACKUP_DEST/db/$file" || echo "::warning title=$TITLE::an old backup could not be deleted" ;;
    esac
  done
else
  echo "::warning title=$TITLE::old backups could not be listed, none deleted"
fi

if [ -z "${BACKUP_HEARTBEAT_URL:-}" ]; then
  echo "::warning title=$TITLE::BACKUP_HEARTBEAT_URL is not set: nobody is told when backups stop."
elif ! beat "$BACKUP_HEARTBEAT_URL"; then
  echo "::warning title=$TITLE::the backup heartbeat could not be reached"
fi
