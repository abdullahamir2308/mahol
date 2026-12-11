#!/usr/bin/env bash
# Software approval gate for release.yml (used until required reviewers exist on the
# `production` environment, which needs GitHub Pro). Inputs come from the environment:
#   ACTOR    github.actor
#   REF      github.ref
#   TAG      the tag being released or rolled back to
#   CONFIRM  the tag typed a second time
# Exits non-zero with a GitHub error annotation on the first violated rule.
set -euo pipefail

OWNER="abdullahamir2308"

fail() {
  echo "::error title=Release gate::$1"
  exit 1
}

[ "${ACTOR:-}" = "$OWNER" ] || fail "only $OWNER may run this workflow (actor: ${ACTOR:-unset})"
[ "${REF:-}" = "refs/heads/main" ] || fail "run this workflow from main (ref: ${REF:-unset})"
[[ "${TAG:-}" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] || fail "tag must look like v1.2.3 (got: ${TAG:-unset})"
[ "${CONFIRM:-}" = "$TAG" ] || fail "confirm must equal the tag ($TAG)"

echo "Release gate passed: $ACTOR, $REF, $TAG"
