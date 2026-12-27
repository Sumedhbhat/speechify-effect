#!/usr/bin/env bash
set -euo pipefail

repo="$1"
run="$2"
attempt="${3:-1}"
dry_run="${DRY_RUN:-0}"
upstream_steps="${UPSTREAM_CHECK_STEPS:-}"

run_data="$(gh api "repos/$repo/actions/runs/$run")"
if [ "$(jq -r .event <<<"$run_data")" = "pull_request" ]; then
  tested="$(jq -r .head_sha <<<"$run_data")"
  branch="$(jq -r '"repos/\(.head_repository.full_name)/git/ref/heads/\(.head_branch)"' <<<"$run_data")"
  newest="$(gh api "$branch" --jq .object.sha 2>/dev/null)" || newest="no commit"
  if [ "$newest" != "$tested" ]; then
    echo "Run $run tested $tested, but its branch is now at $newest. Not retrying, because that would cancel the newer run."
    exit 0
  fi
fi

jobs="$(gh api --paginate "repos/$repo/actions/runs/$run/attempts/$attempt/jobs?per_page=100" --jq '.jobs[]' | jq -s .)"
bad="$(jq -c '[.[] | select(.conclusion == "failure" or .conclusion == "cancelled" or .conclusion == "timed_out" or .conclusion == "startup_failure")]' <<<"$jobs")"

if [ "$(jq length <<<"$bad")" -eq 0 ]; then
  echo "Run $run attempt $attempt has no failed jobs. Nothing to retry."
  exit 0
fi

never_started() {
  local job="$1" id runner steps
  id="$(jq -r .id <<<"$job")"
  runner="$(jq -r '.runner_name // ""' <<<"$job")"
  steps="$(jq '.steps // [] | length' <<<"$job")"
  [ "$steps" -eq 0 ] || return 1
  [ -z "$runner" ] && return 0
  gh api "repos/$repo/check-runs/$id/annotations" --jq '.[].message' | grep -q "was not acquired by Runner"
}

failed_only_on_upstream_check() {
  local job="$1" failed
  [ -n "$upstream_steps" ] || return 1
  [ "$(jq -r .conclusion <<<"$job")" = "failure" ] || return 1
  failed="$(jq -r '[.steps // [] | .[] | select(.conclusion == "failure") | .name] | .[]' <<<"$job")"
  [ -n "$failed" ] || return 1
  while IFS= read -r step; do
    grep -qxF -- "$step" <<<"$upstream_steps" || return 1
  done <<<"$failed"
}

unstarted=0
real=0
while IFS= read -r job; do
  name="$(jq -r .name <<<"$job")"
  conclusion="$(jq -r .conclusion <<<"$job")"
  if never_started "$job"; then
    echo "never got a runner: $name ($conclusion)"
    unstarted=$((unstarted + 1))
  elif failed_only_on_upstream_check "$job"; then
    echo "failed only because an earlier job did not pass: $name ($conclusion)"
  else
    echo "real failure: $name ($conclusion)"
    real=$((real + 1))
  fi
done < <(jq -c '.[]' <<<"$bad")

if [ "$real" -gt 0 ] || [ "$unstarted" -eq 0 ]; then
  echo "Run $run has a real failure or no job that missed a runner. Not retrying."
  exit 0
fi

if [ "$dry_run" = "1" ]; then
  echo "Dry run: would retry the failed jobs of run $run."
  exit 0
fi

echo "Every failed job never got a runner or only failed because of one. Retrying the failed jobs of run $run once."
gh api -X POST "repos/$repo/actions/runs/$run/rerun-failed-jobs" --silent
