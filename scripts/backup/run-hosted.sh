#!/usr/bin/env bash
# Runs backup.sh or ledger.sh in the tools container against the hosted project. On the runner only:
# it checks the settings by name and hands them over by name, so no value is on a command line.
set -euo pipefail
script=${1:?usage: run-hosted.sh backup.sh|ledger.sh}

missing=""
for name in BACKUP_AGE_RECIPIENT BACKUP_R2_BUCKET BACKUP_PG_HOST BACKUP_PROJECT_REF SUPABASE_DB_PASSWORD \
  BACKUP_R2_ENDPOINT BACKUP_R2_ACCESS_KEY_ID BACKUP_R2_SECRET_ACCESS_KEY; do
  [ -n "${!name:-}" ] || missing="$missing $name"
done
if [ -n "$missing" ]; then
  echo "::error title=Backup not set up completely::missing settings:$missing. Nothing was stored."
  exit 1
fi

# Supabase's session pooler (port 5432): the direct address is IPv6 only, which runners don't have.
export PGHOST=$BACKUP_PG_HOST PGPORT=5432 PGUSER="postgres.$BACKUP_PROJECT_REF" PGPASSWORD=$SUPABASE_DB_PASSWORD
# verify-full: the server must show a certificate of Supabase's own authority for this host name.
export PGSSLMODE=verify-full PGSSLROOTCERT=/opt/backup/supabase-ca.crt BACKUP_DEST="r2:$BACKUP_R2_BUCKET"
export RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
export RCLONE_CONFIG_R2_ENDPOINT=$BACKUP_R2_ENDPOINT RCLONE_CONFIG_R2_ACCESS_KEY_ID=$BACKUP_R2_ACCESS_KEY_ID
export RCLONE_CONFIG_R2_SECRET_ACCESS_KEY=$BACKUP_R2_SECRET_ACCESS_KEY

# Plaintext exists only in the container's memory (tmpfs /work) and dies with it.
args=(--rm --tmpfs /work)
for name in PGHOST PGPORT PGUSER PGPASSWORD PGSSLMODE PGSSLROOTCERT BACKUP_AGE_RECIPIENT BACKUP_DEST \
  BACKUP_HEARTBEAT_URL LEDGER_HEARTBEAT_URL \
  RCLONE_CONFIG_R2_TYPE RCLONE_CONFIG_R2_PROVIDER RCLONE_CONFIG_R2_NO_CHECK_BUCKET RCLONE_CONFIG_R2_ENDPOINT \
  RCLONE_CONFIG_R2_ACCESS_KEY_ID RCLONE_CONFIG_R2_SECRET_ACCESS_KEY; do
  args+=(-e "$name")
done
exec docker run "${args[@]}" mahol-backup "/opt/backup/$script"
