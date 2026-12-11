#!/usr/bin/env bash
# Runs the Supabase CLI against this repo's supabase/ directory, same version everywhere.
#   .github/scripts/supabase.sh db reset
# Uses the `supabase` devDependency of @mahol/db (docs/DECISIONS.md) once it exists;
# until then falls back to the pinned npm release so CI works on any commit.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

if grep -q '"supabase"' packages/db/package.json 2>/dev/null; then
  exec pnpm --filter @mahol/db exec supabase "$@" --workdir "$root"
fi
exec npx --yes supabase@3.6.0 "$@" --workdir "$root"
