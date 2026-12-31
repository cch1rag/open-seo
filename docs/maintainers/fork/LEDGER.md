# Fork ledger

New entries go at the top; past entries are not edited. One entry per sync,
fix, deploy or cleanup. Link PRs and commits; keep secrets and `.env` values
out.

## 2026-12-31

- **v0.1.38 deployed to the Cloudflare self-host** from `03c99b67`, second try.
  App Worker version `4195b47e-578b-4559-99a2-361d710bd910`, 41 values. Roll
  back to `ead73be6-40d9-46ae-b89e-ede31eb00632` (v0.1.36); migrations stay.
  `OPENROUTER_API_KEY` and `OPENAI_SIWC_CLIENT_SECRET` are unset in the env
  file but still listed on the Worker. MCP reads work on the new version. The
  AI provider has not been called live.
- **First v0.1.38 deploy stopped at the app Worker.** Workers Free allows 64
  vars and secrets per Worker; the stack sent 67, because every unset optional
  value was deployed as `""`. D1 migrations 0085 to 0095, the audit Worker and
  the `seo` Worker had already gone out. `setDataEnv` in `alchemy.run.ts` now
  leaves unset values out on every stage but prod; the app reads `""` and a
  missing value the same way.
- **AI visibility and Prompt Explorer unblocked on `AI_PROVIDER`.** Since
  v0.1.36 the setup screen asked for an OpenRouter key by itself, so any
  project without a tracker stayed on "Add an OpenRouter API key" and Confirm
  did nothing. Projects set up before that (Workflo) skipped the check. The
  screen now asks `getAgentModel()`, which knows `AI_PROVIDER`.
- **Upstream sync to v0.1.38 (`326d0561`)** from v0.1.36. Conflicts:
  - Upstream moved to AI SDK 7: `@ai-sdk/anthropic` to 4.x,
    `@ai-sdk/openai-compatible` to 3.x, fork models on specification v4.
  - The fork's provider code moved to `ownAiProvider.ts`. `getAgentModel` and
    `getResearchModel` use it, which replaces `requireServerChatAgent`; the
    prompt and website research files are upstream's again. The new Agent chat
    uses the provider too.
  - `alchemy.run.ts`: union. Upstream's queue consumer sits before the fork's
    short-address return.

## 2026-12-15

- **Upstream sync to v0.1.35 (`e00d5d6a`)** from `95642186` (v0.1.33).
  Branch `merge-upstream-v0.1.35`, merge `33a73dcf`. Conflicts:
  - Upstream renamed SAM to Sam in user-facing text. Took it in
    `selfhost-preflight.ts`, `samAccess.ts`, `openrouter.ts` (kept
    `buildSamChatModel` non-exported) and `samChatTools.test.ts`, and carried
    it into the fork's own strings (`samToolPolicy`, `samToolErrors`,
    `samChatTools`, `SamChatAgent`, `SamSetupGate`, `samContextBlocks.ts`).
  - `SamChatAgent.ts`: upstream's `buildSoulPrompt`/`renderProjectContext`
    conflict against the fork's move to `samContextBlocks.ts`; kept the
    fork's side (upstream only renamed text in them). Kept 24 / 4000 budgets
    and the four-argument `buildSamMcpTools` call.
  - `.agents/PAPERCUTS.md`: kept both entries.
  - No new direct OpenRouter callers. New upstream env values
    (`STRIPE_PROJECTS_API_KEY`, `LOOPS_WEEKLY_REPORT_EVENT_NAME`,
    `LOOPS_WEBHOOK_SECRET`) are optional and hosted-only.
  - `ci:check` and `test:ci` (2,302 tests) green.
- **Deployed** the Cloudflare self-host at `33a73dcf` from the merge branch,
  before the PR merged: D1 migrations 0076–0080 applied, new
  `weekly-report-workflow-selfhost` created, both Workers updated. Still
  Workers Free. `.env.selfhost` is now a 1Password-mounted pipe, which
  Alchemy's `--env-file` rejects ("Path is not a file"), so
  `pnpm deploy:selfhost` fails at the deploy step; deployed by copying it to
  a temporary `0600` file, running `pnpm alchemy deploy ... --env-file` on
  the copy, then deleting it. Local Docker image not rebuilt.

## 2026-12-04

- **Upstream sync to v0.1.33 (`95642186`)** from `2df84ff9`. PR #9, merge
  `0ef9a70c`. Conflicts:
  - `openrouter.ts`: upstream removed the MiniMax region fallback (#1387) and
    deleted its `openrouter.test.ts`; dropped `wrapLanguageModel` and the
    three MiniMax tests from the fork's test file, kept the fork block.
  - `websiteResearch.ts`, `aiPromptSuggestions.ts`: upstream raised reasoning
    to `"high"` (#1386); kept `requireServerChatAgent("high")`. The reasoning
    effort type is now `max | high | low` across the fork functions.
  - `aiPromptResearch.ts`: kept `AppError`, not `requireOpenRouterCostUsd`.
  - `SamChatAgent.ts`: union of imports; upstream's new project-memory
    description with the fork's `renderProjectContext`; restored
    `type UIMessage` for upstream's `importTranscript`.
  - SAM UI moved to Optic: took upstream's UI, re-added the provider-aware
    setup gate copy and Approve/Reject (now `o-btn` buttons).
  - `compose.yaml`: added `TREG_API_TOKEN`, dropped the duplicate
    `OPENROUTER_API_KEY` again.
- **Deployed** the Cloudflare self-host at `0ef9a70c`
  (`pnpm deploy:selfhost --yes`); version `ce660417`. The deploy reports
  Workers Free, so it runs with the plan's default limits (upstream #1347:
  site audits and AI visibility need Workers Paid). Local Docker image not
  rebuilt.

## 2026-11-16

- **Upstream sync to `2df84ff9`** (v0.1.25 → v0.1.27 + 20 commits, 107
  commits). PR #7, merge `2a92c6f4`. Conflicts:
  - `aiPromptResearch.ts`, `aiPromptSuggestions.ts`: took upstream's
    `withResearchAdmission`; kept `requireServerChatAgent` and
    `chatAgent.stepCostUsd` inside it.
  - `SamChatAgent.ts` `beforeTurn`: union of the fork's turn reset and
    upstream's `releaseTurnHold()`.
  - `deploy/alchemy/alchemy.run.ts` hit lint complexity 41/40; the VPC bind
    moved to `bindAiVpc` in `deploy/alchemy/forkAiEnv.ts`.
- **Standalone build fix.** PR #8, merge `dc298cbb`. Upstream's
  lean-bundle check denied `@ai-sdk/openai|anthropic`, which the fork uses;
  the rule now applies only to code-split worker builds
  (`vite-plugin-lean-worker-bundle.ts`). This also turned `main` CI green,
  red since 2026-10-31.
- **Deployed** the Cloudflare self-host at `dc298cbb`
  (`pnpm deploy:selfhost --yes`); version `27eb53fd`. Rebuilt the local
  Docker image; container left stopped.
- **Branch cleanup.** Deleted `fix/standalone-ai-sdk-denylist` and six stale
  remote branches: `feat/selfhost-compatible-ai-providers` (merged, PR #1)
  and five copies of upstream branches already merged upstream or closed
  (`audit-fk-indexes`, `claude/mcp-tool-text-parity`,
  `codex/greptile-review-rules`, `docs/cloudflare-access-mcp-dcr`,
  `dosu/doc-update-123`).
- **Docs.** Added this ledger, the context board and an index under
  `docs/maintainers/fork/`; moved fork plans and specs there from
  `docs/superpowers/`.

## 2026-11-05

- Upstream sync to v0.1.24 (`c87e1cf0`). `stepCostUsd` may now return a
  promise; callers await it. `OpenRouterAccess` kept module-private for knip.

## 2026-10-31

- Upstream sync to v0.1.21 (`abecf8a9`).
- PR #6: Anthropic and OpenAI providers (Anthropic loaded lazily), private
  provider through a Workers VPC service, served-model shown on each SAM
  reply, website and prompt research routed through the configured provider.

## 2026-09-18

- Upstream sync to v0.1.9 (PR #4). Recorded the sync playbook
  (`docs/FORK_SYNC.md`, PR #5).

## 2026-08-23

- Upstream sync to v0.1.6 (PR #3).

## 2026-08-08

- PR #1: OpenAI-compatible self-hosted AI providers, setup validation,
  `compose.yaml` builds the local image.
- PR #2: SAM tool hardening (call and paid-call budgets, per-turn abort,
  active-tool allowlist).
