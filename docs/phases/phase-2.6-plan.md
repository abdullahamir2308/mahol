# Phase 2.6 plan and progress

Approved 2026-12-26 15:20 UTC. Work packages and acceptance: `phase-2.6.md`.

| Order | Package | Agent | Needs | Status |
|---|---|---|---|---|
| 1 | R1 Terraform and release pipeline | platform-engineer (opus) | nothing | building |
| 1 | R2 Accounts without a phone: gate, bans, invites, first admin | db-engineer (opus) | nothing | building |
| 2 | R8 Sign-in page: Google and e-mail code | web-engineer (opus) | R1, R2 | - |
| 3 | R7 All of Pakistan | web-engineer (opus) | R8 | - |
| 4 | R4 Alerts and backups | platform-engineer (sonnet) | R7 | - |
| 5 | Review of the whole phase | reviewer | all above | - |
| 6 | R5 First release, R6 phone test and invites | Orchestrator with Abdullah | accounts | - |

Sizing: two code agents at most. R1 owns `infra/`, workflows, `scripts/supabase/` and the deploy runbooks. R2 owns `supabase/migrations/`, `supabase/tests/`, `packages/db/`, admin screens. No overlap. R8, R7 and R4 all add migrations or change the same texts, so they run one after the other. Each PR that touches auth, access rules, admin, migrations, infra or workflows gets the read-only reviewer before merging.
