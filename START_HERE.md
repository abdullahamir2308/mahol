# Mahol: start here (for Abdullah)

This folder replaces the single master plan file. Copy everything into the root of the `mahol` repo, including the hidden `.claude/` folder and `.mcp.json`.

## Why it's split
Claude Code loads `CLAUDE.md` in every session, so it stays short (rules, stack, doc map). Everything else is read on demand: the Orchestrator reads `docs/STATE.md`, `docs/orchestration.md` and the one phase file it's working on, and sends each subagent only the sections its task needs. As the project grows, you add files instead of making one file longer.

| File | What's in it | Who reads it |
|---|---|---|
| `CLAUDE.md` | Rules, stack, commands, doc map | Every session and agent, automatically |
| `docs/STATE.md` | Live handoff: current phase, done, blocked, next | Orchestrator, first thing |
| `docs/orchestration.md` | Phase loop, how many agents, hard gate, escalation, task template | Orchestrator, each phase |
| `docs/phases/phase-1.md` … `phase-3.md` | Workstreams, task prompts, acceptance criteria, Definition of Done | Orchestrator, only the current phase |
| `docs/00-overview.md` | Product scope, locked decisions, architecture, data model, security, environments, analytics | Agents, by § |
| `docs/design.md` | Design principles, brand (pending your answers), components, screens, flows | UI and web agents |
| `docs/ops.md` | CI/CD, testing, observability, releases, IaC and scaling, cost, connecting to services | Platform and QA agents |
| `docs/DECISIONS.md` | Decision log | Anyone, when a decision is made |
| `.claude/agents/*.md` | 7 subagent roles | Claude Code, when spawning |
| `.claude/settings.json` | Pre-approved safe commands; production actions blocked | Claude Code |
| `.mcp.json` | GitHub, Vercel, Supabase (staging), Sentry MCP servers | Claude Code |

## How to start
1. Create an empty private `mahol` repo, copy this folder in, commit.
2. Open Claude Code in the repo and type: `Start Phase 1.`
3. It reads `CLAUDE.md` → `docs/STATE.md` → `docs/orchestration.md` → `docs/phases/phase-1.md`, then checks which services it can reach. It sends you **one** "ENABLE REQUEST" message listing logins and keys it needs (for example `vercel login`, `supabase login`, Twilio keys). You do those and reply "done".
4. It builds the phase with subagents and stops at the gate with a report.
5. For the next phase: `/clear` (fresh session), then type `Start Phase 2.`

## Before Phase 1
Answer the 7 design questions so `docs/design.md` §2.2 can be marked CONFIRMED. Phase 1 can start without them (it uses neutral placeholders), but the UI workstream waits for your answers before applying any brand.
