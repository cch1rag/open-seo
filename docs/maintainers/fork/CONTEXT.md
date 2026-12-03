# Fork context board

_Last updated: 2026-12-04_

## Current state

| Item            | Value                                                               |
| --------------- | ------------------------------------------------------------------- |
| Upstream synced | `every-app/open-seo` `95642186` (v0.1.33)                           |
| Code on `main`  | `0ef9a70c` — v0.1.33 sync (PR #9); later commits are fork docs only |
| CI on `main`    | Green: `ci`, `standalone-image`, `docker-build`, `everyapp release` |
| Remote branches | `main`, `dulse` only                                                |
| Working branch  | `dulse` (Orca worktree); behind `main` since the v0.1.33 sync       |

## Deployments

| Target                      | How it is deployed                                                                              | Running                                                                        |
| --------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Cloudflare self-host        | `pnpm deploy:selfhost --yes` from the main checkout (`.env.selfhost`, Alchemy stage `selfhost`) | `0ef9a70c` (version `ce660417`), behind Cloudflare Access, Workers Free limits |
| Local Docker (legacy image) | `docker compose up -d --build` from the main checkout (`.env`)                                  | Built at `dc298cbb`; container stopped                                         |

Merging to `main` deploys nothing: `deploy-production.yml` is manual and
upstream's, and the Docker publish job only runs on `every-app/open-seo`.

## What the fork changes

See `docs/FORK_SYNC.md` → "What the fork changes". In short: your own AI
provider (`AI_PROVIDER`, optional `AI_VPC_SERVICE`), SAM tool hardening,
tighter SAM budgets (24 steps / 4000 tokens), `compose.yaml` builds the
checkout, and one-off AI calls use the same provider as SAM.

## Open items

- `.env.selfhost` sets `AI_PROVIDER` on two lines; the later one wins.
  Remove the duplicate when convenient.
- Live check of SAM on the Cloudflare self-host (sign in, send one message)
  has not been done since the 2026-12-04 deploy.
- The self-host is on Workers Free: site audits and AI visibility need
  Workers Paid (upstream #1347).
