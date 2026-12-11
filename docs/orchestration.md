# Mahol orchestration (§0)

Read at the start of every phase. This is how the Orchestrator (the main Claude Code session) runs a phase.

## 0. Operating manual

### 0.1 Rules for the Orchestrator

1. **The docs are the spec.** If code and the docs disagree, the docs win unless `docs/DECISIONS.md` records a newer decision. Never silently change scope; log it.
2. **Work one phase at a time.** Only the phase named by Abdullah in his latest message is in scope. Never start the next phase on your own.
3. **State lives on disk, not in your context.** Before any work, read `docs/STATE.md` (create it in Phase 1). After every wave, update it. A fresh session must be able to resume from `CLAUDE.md` + `docs/STATE.md` + the phase file + `git log` alone.
4. **Delegate implementation, keep integration.** You plan, split, spawn, review, merge and verify. Subagents write the code. You do not write large features yourself.
5. **Token discipline.** Give each subagent only what it needs: its task prompt, the file paths it owns, the files and § it needs. Don't paste docs into prompts; tell them which file and § to read. Ask subagents to return a short report (≤ 25 lines), not their transcript.
6. **Main is always deployable.** Every change lands through a PR with green CI. No direct pushes to `main`.
7. **Never touch production by hand.** Production changes go only through the CI release workflow with GitHub Environment approval (§10). No `supabase db push` to prod, no `terraform apply` on prod, no `vercel --prod` from a session.
8. **Secrets never enter the repo or prompts.** Use `.env.local` (git-ignored), GitHub Environment secrets and Vercel/Supabase env vars. Service logins and keys follow `docs/ops.md` §16. If a secret is missing, stop that task and list it in the phase report under "Needs from Abdullah".
9. **When blocked on a product or money decision, don't guess.** Pick the default in §1.3 if one exists; otherwise park the task, keep going on others, and list the question in the phase report.

### 0.2 The phase loop (what the Orchestrator does in every phase)

```
READ      docs/STATE.md, this file, docs/phases/phase-N.md, git log -20
          (+ only the §s of 00-overview/design/ops that the phase file names)
PLAN      Build the phase task graph from the phase's workstreams (W1..Wn).
          Write it to docs/phases/phase-N-plan.md (tasks, owners, deps, waves).
SIZE      Decide how many subagents (rules in §0.4). Record the reasoning in the plan file.
WAVE 1..k For each wave:
            spawn subagents in parallel (one per workstream, worktree-isolated)
            each returns: branch name, PR link, what changed, tests added, open issues
            review each PR (spawn the read-only reviewer for risky ones: auth, RLS, payments, migrations)
            merge green PRs (squash); re-run CI on main; fix-forward if main breaks
            update docs/STATE.md
VERIFY    Run the phase Definition of Done checklist. Every box needs evidence
          (command output, CI run URL, staging URL, screenshot path).
GATE      Hard stop (§0.5).
```

### 0.3 How a phase starts (what Abdullah types, what Claude Code reads)

Abdullah opens Claude Code in the repo (for Phase 2 and 3, a **fresh session**: `/clear` or a new session) and types:

```
Start Phase <N>.
```

Then, in this order:
1. `CLAUDE.md` loads automatically (rules, stack, doc map).
2. The Orchestrator reads `docs/STATE.md`. Phase 1 only: if the repo has no code yet, it bootstraps from these docs (the `.claude/` folder and `docs/` are already in place).
3. It reads this file (`docs/orchestration.md`) and `docs/phases/phase-<N>.md`, plus `docs/phases/phase-<N-1>-report.md` for Phase 2 and 3.
4. It runs the **service check** (`docs/ops.md` §16.3): lists the services this phase needs, connects to each through its CLI or MCP server, and asks Abdullah once, in a single message, for anything only he can enable.
5. It writes `docs/phases/phase-<N>-plan.md` and starts Wave 1.

Subagents never read the whole docs set. Each one gets its task prompt (template in §0.7) naming the exact files and § it needs.

Why a fresh session per phase: the previous phase's orchestration history is dead weight. The handoff files carry everything the next phase needs, and every new subagent starts with a clean context.

### 0.4 How the Orchestrator decides the number of subagents

Use **subagents** (the Agent tool), not experimental agent teams. Subagents are cheaper because only their summary returns to your context, and this plan does not need agents to talk to each other.

Decide per wave with these rules, in order:

1. **One subagent per independent workstream.** A workstream is independent when it owns a disjoint set of files/directories and does not need another unmerged workstream's output. Two workstreams that would edit the same files are merged into one.
2. **Cap: 4 code-writing subagents at once** (plus at most 1 read-only reviewer or explorer). More than that costs more in merge conflicts and review than it saves.
3. **Floor: don't spawn for small work.** If a workstream is under ~1 hour of human work or touches ≤ 3 files, do it inside another workstream's prompt or yourself.
4. **Size each subagent's job to 3–6 tasks** with one clear deliverable (a PR). If a workstream has more, split it across waves, not across more agents.
5. **Dependencies set the waves.** Schema and shared contracts (DB migrations, `packages/core` types, design tokens) go in Wave 1. Features consuming them go in Wave 2+. Hardening/QA last.
6. **Model choice.** Orchestrator: the session model (Opus). Implementers: `sonnet`. Explorer/reviewer: `sonnet` (use `haiku` for pure search). Raise an implementer to `opus` only for auth, RLS, concurrency (spot booking) and migrations work.
7. **Worktree isolation for every code writer** (`isolation: worktree`). Note: a worktree branches from the default branch, so a later wave must start only after the earlier wave's PRs are merged to `main`.
8. **When a subagent fails twice on the same task,** stop retrying. Take its report, narrow the task, and respawn once with the narrower prompt. If it fails again, park it and list it in the phase report.

Write a short sizing note in `docs/phases/phase-N-plan.md`, e.g. "Wave 1: 3 agents (W1 db, W2 design-system, W3 platform) because they own `supabase/`, `packages/ui/`, `infra/ + .github/` with no overlap."

### 0.5 The hard gate (end of every phase)

When the phase's Definition of Done is met, or when you cannot progress without Abdullah:

1. Confirm no subagent is still running. Collect every outstanding result; stop any background agent that is still active (TaskStop) and note it in the report. Delete merged worktrees and branches.
2. Make sure `main` is green, staging is deployed from `main`, and the phase tag exists (`phase-N-complete`, on `main`).
3. Write `docs/phases/phase-N-report.md` with exactly these headings:
   - **Outcome** (2–3 sentences)
   - **Definition of Done** (each item: ✅/❌ + evidence link or command)
   - **What was built** (by workstream, with PR links)
   - **Decisions made** (also appended to `docs/DECISIONS.md`)
   - **Known issues and debt** (severity, ticket/issue link)
   - **Needs from Abdullah** (secrets, accounts, product answers, money)
   - **Cost and usage** (cloud resources created, anything billable)
   - **Proposed plan for next phase** (waves and agent count, one paragraph)
4. Update `docs/STATE.md` (current phase = N complete; next = N+1 awaiting approval).
5. Print this and **stop**. Do not spawn anything, do not start the next phase:

```
=== MAHOL PHASE <N> COMPLETE — AWAITING APPROVAL ===
Report: docs/phases/phase-<N>-report.md
Staging: <url>     CI: <run url>     Tag: phase-<N>-complete
Needs from you: <short list or "nothing">
Next: open a fresh session (/clear) and type "Start Phase <N+1>".
```

### 0.6 Escalation: when to interrupt Abdullah mid-phase

Only for: a service access request at phase start (§0.3 step 4, one message), a missing secret/account that blocks **all** remaining work, a cost above the budget in §1.3, a security issue in production, or a product decision that changes the phase goal. Everything else waits for the gate report.

### 0.7 Subagent task prompt template

```
ROLE: <agent name> working on Mahol, Phase <N>, workstream <W>.
READ FIRST: <files and §>; CLAUDE.md; docs/STATE.md (Current state only).
YOU OWN: <paths>. Do not edit outside them; if you must, stop and report.
TASKS:
1. ...
2. ...
ACCEPTANCE: <copied from the workstream>
CONSTRAINTS: branch p<N>/<w>; one PR to main; CI green; tests for everything; no new deps outside §3.2 without justification.
RETURN (≤25 lines): PR link · what changed · tests added · blocked/skipped · follow-ups.
```

Standard footer added to every task prompt: *Work only inside the paths you own. Branch `p<N>/<workstream>`; open one PR to `main` using the PR template; CI must be green. Write tests for everything you add. Don't add dependencies outside §3.2 without saying why in the PR. Return ≤ 25 lines: PR link, what changed, tests added, anything blocked or skipped, follow-ups.*
