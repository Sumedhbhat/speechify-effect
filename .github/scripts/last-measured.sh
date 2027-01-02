#!/usr/bin/env bash
set -euo pipefail

repo="$1"
pr="$2"

pull="$(gh api "repos/$repo/pulls/$pr")"
branch="$(jq -r '.head.ref | @uri' <<<"$pull")"
from="$(jq -r '.head.repo.full_name' <<<"$pull")"
opened="$(jq -r .created_at <<<"$pull")"

runs="$(gh api "repos/$repo/actions/workflows/ci.yml/runs?event=pull_request&status=completed&branch=$branch&per_page=30" |
  jq -r --arg from "$from" --arg opened "$opened" '
    .workflow_runs[]
    | select(.conclusion == "success" or .conclusion == "failure")
    | select(.head_repository.full_name == $from and .created_at >= $opened)
    | "\(.id) \(.head_sha)"' | head -10)"

while read -r run sha; do
  [ -n "$run" ] || continue
  settled="$(gh api "repos/$repo/actions/runs/$run/jobs?per_page=100" | jq '
    [.jobs[] | select(.name == "Find what changed")] as $changes
    | [.jobs[] | select(.name | startswith("Performance ("))] as $performance
    | ($changes | length > 0 and all(.conclusion == "success"))
      and ($performance | length > 0 and all(.conclusion == "success" or .conclusion == "skipped"))')"
  if [ "$settled" = true ]; then
    echo "$sha"
    exit 0
  fi
done <<<"$runs"
