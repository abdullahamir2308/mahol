#!/usr/bin/env bash
# Restore from your own computer. Run it in **Git Bash** (on Windows; any bash elsewhere) from the repository:
#   bash scripts/backup/restore-windows.sh
# It asks for what it needs, then: shows the backup's migration level, loads the backup into the new project
# and deletes again what the ledger lists. Needs Docker Desktop running. docs/runbooks/restore.md.
# `--replay-only` skips the load, to repeat the deletions after a restore that worked.
# The password is typed at a hidden prompt and reaches the container by name only.
set -euo pipefail

say() { printf '\n%s\n' "$*"; }
die() { printf 'Stopped: %s\n' "$*" >&2; exit 1; }
# ask VARIABLE "question" [default]
ask() {
  local answer
  read -r -p "$2${3:+ [$3]}: " answer || die "no answer"
  answer=${answer#\"}
  answer=${answer%\"}
  printf -v "$1" '%s' "${answer:-${3:-}}"
}
# A path as Docker wants it (C:/... on Windows; typed with either kind of slash).
host_path() {
  if command -v cygpath >/dev/null 2>&1; then cygpath -m -a "$1"; else printf '%s/%s\n' "$(cd "$(dirname "$1")" && pwd)" "$(basename "$1")"; fi
}

here=$(cd "$(dirname "$0")" && pwd)
ask folder "Folder with the downloaded backup (mahol-*.tar.gz.age) and the folder ledger/"
folder=$(host_path "$folder")
[ -d "$folder" ] || die "no folder $folder"
files=("$folder"/mahol-*.tar.gz.age)
[ -f "${files[0]}" ] || die "no mahol-*.tar.gz.age in $folder"
newest=${files[${#files[@]} - 1]} # the names sort by time
ask file "Backup file" "$(basename "$newest")"
[ -f "$folder/$file" ] || die "no file $folder/$file"
[ -d "$folder/ledger" ] || die "no folder $folder/ledger. Download every file of ledger/ (if the bucket has none, make it empty)."
ask key "Your age key file (mahol-backup.key)"
key=$(host_path "$key")
[ -f "$key" ] || die "no key file $key"

image=mahol-backup
docker build -q -t "$image" "$(host_path "$here")" >/dev/null || die "the tools could not be built (is Docker running?)"
# Git Bash would rewrite the paths inside the container into Windows paths.
export MSYS_NO_PATHCONV=1
tools() { docker run --rm --tmpfs /work -v "$folder:/b:ro" -v "$key:/key:ro" "$@"; }

replay_only=""
[ "${1:-}" != "--replay-only" ] || replay_only=yes
tools "$image" /opt/backup/restore.sh --migrations "/b/$file" /key || die "see above"
say "The NEW project must have exactly the migrations up to that one (restore.md, step 6)."
ask ready "Type yes when it has"
[ "$ready" = yes ] || die "nothing was changed"

say "The new project: Supabase dashboard, Connect, Session pooler."
ask PGHOST "Host (aws-...pooler.supabase.com)"
ask PGPORT "Port" 5432
ask PGUSER "User (postgres.<project ref>)"
read -r -s -p "Database password of the new project (hidden): " PGPASSWORD || die "no password"
echo
export PGHOST PGPORT PGUSER PGPASSWORD
export PGSSLMODE=${PGSSLMODE:-verify-full} PGSSLROOTCERT=/opt/backup/supabase-ca.crt
pg=(-e PGHOST -e PGPORT -e PGUSER -e PGPASSWORD -e PGSSLMODE -e PGSSLROOTCERT)

if [ -z "$replay_only" ]; then
  say "Loading the backup."
  tools "${pg[@]}" "$image" /opt/backup/restore.sh "/b/$file" /key || die "nothing was restored, see above"
fi
say "Deleting again what was deleted after the backup."
tools "${pg[@]}" "$image" /opt/backup/replay.sh /key /b/ledger || die "fix the cause, then run: bash scripts/backup/restore-windows.sh --replay-only"
say "Done. Go on with restore.md step 8 (files that are gone)."
