#!/usr/bin/env bash
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
if [[ "$(git remote get-url --push --all origin)" != https://github.com/cch1rag/open-seo.git ||
      "$(git remote get-url upstream)" != https://github.com/every-app/open-seo.git ]]; then
  echo 'Expected the OpenSEO fork as origin and every-app/open-seo as upstream.' >&2
  exit 1
fi

branch=$(git symbolic-ref --quiet --short HEAD)
dirty=$(git status --porcelain | sed '/^?? scripts\/update-selfhost\.sh$/d')
if [[ -n "$dirty" ]] || git rev-parse --quiet --verify MERGE_HEAD >/dev/null; then
  echo 'Finish the current merge or clear working-tree changes first.' >&2
  exit 1
fi

git fetch --no-tags origin refs/heads/main:refs/remotes/origin/main
if [[ "$branch" == main ]]; then
  git merge --ff-only origin/main
fi
if ! git merge-base --is-ancestor origin/main HEAD; then
  echo "Bring $branch up to date with origin/main before deploying." >&2
  exit 1
fi

release=$(gh api repos/every-app/open-seo/releases/latest --jq .tag_name)
if [[ ! "$release" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Expected a stable OpenSEO version, got: $release" >&2
  exit 1
fi
git fetch --no-tags upstream "refs/tags/$release"
if [[ "$branch" == main ]]; then
  branch="sync/upstream-$release"
  git switch -c "$branch"
fi
if ! git merge --no-ff --no-edit FETCH_HEAD; then
  echo 'Resolve the merge using docs/FORK_SYNC.md, commit it, then rerun this command.' >&2
  exit 1
fi

pnpm install --frozen-lockfile
pnpm ci:check
pnpm test:ci
git -c push.followTags=false push --dry-run origin "HEAD:refs/heads/$branch"

umask 077
deploy_env=$(mktemp "${TMPDIR:-/tmp}/openseo-selfhost.XXXXXXXX")
trap 'rm -f -- "$deploy_env"' EXIT
cat .env.selfhost > "$deploy_env"
test -s "$deploy_env"
node scripts/selfhost-deploy-preflight.mjs "$deploy_env"
pnpm build:report-widgets
pnpm exec vite build --mode selfhost
pnpm alchemy deploy deploy/alchemy/alchemy.run.ts --env-file "$deploy_env" --stage selfhost --yes
git -c push.followTags=false push -u origin "HEAD:refs/heads/$branch"
