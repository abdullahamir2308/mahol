# Mahol state
Updated: 2026-12-11 PKT by Orchestrator
Current phase: 1 — in progress (Wave 1 merging, Wave 2 starting)
Last tag: none   Staging: Supabase hhptefoldwnxcgdwmewy (ap-south-1), no web deploy yet   Prod: not yet
Repo: https://github.com/abdullahamir2308/mahol (private, free GitHub)
## Done (by workstream, PR links)
- Bootstrap scaffold + plan (#1), Supabase staging MCP + decisions (#2).
- W1.1 platform foundation: CI, deploy-staging, release (software gate), Terraform, runbooks (#4).
## In progress / parked (why)
- W1.2 DB (#3): CI green including the real pgTAP job; awaiting reviewer.
- W1.3 design system: agent still running (worktree agent-ab168b86850c3bb6a).
- W1.7 observability: started early; no-ops until accounts exist.
- W1.4–W1.6: start (fresh agents) after #3 and W1.3 merge.
## Decisions since last phase (link DECISIONS.md entries)
- 2026-12-11 entries: bootstrap, TS 5.9, Supabase CLI via npm, free GitHub, Supabase staging on Free, logged-out plan access, Women's circles = women_only, tooling pins, config.jsonc.
## Known issues
- No branch protection (free GitHub); release.yml uses a software gate.
- GitHub MCP doesn't connect (OAuth DCR unsupported); `gh` is used.
- Vercel workflow steps are UNVERIFIED until the Vercel project exists.
## Needs from Abdullah
- Open: Vercel Pro, Twilio, Sentry, PostHog, Better Stack, HCP Terraform, domain/Cloudflare, prod Supabase (Pro or a free slot).
- Done: Supabase login, SUPABASE_ACCESS_TOKEN (staging).
## Next step
- Merge #3 after review, then W1.3 PR; then spawn W1.4, W1.5, W1.6 fresh.
