#!/usr/bin/env bash
# burrow - reproduce the SonarQube Cloud CI analysis locally before opening a pull request.
#
#   SONAR_TOKEN=... scripts/sonar-local.sh
#   SONAR_TOKEN=... SONAR_PULL_REQUEST=123 scripts/sonar-local.sh
#   SONAR_REUSE_COVERAGE=1 SONAR_TOKEN=... scripts/sonar-local.sh
#
# The scan is uploaded to SonarQube Cloud as a feature-branch analysis. It refuses to overwrite the
# main-branch analysis unless SONAR_ALLOW_MAIN=1 is set.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

SONAR_HOST_URL="${SONAR_HOST_URL:-https://sonarcloud.io}"
SONAR_PROJECT_KEY="${SONAR_PROJECT_KEY:-anudeepd_burrow}"
SONAR_BASE_BRANCH="${SONAR_BASE_BRANCH:-master}"
SONAR_WAIT_SECONDS="${SONAR_WAIT_SECONDS:-180}"
SONAR_DRY_RUN="${SONAR_DRY_RUN:-0}"

say() { printf '\n\033[1;36m▸ %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

if [ -z "${SONAR_TOKEN:-}" ] && command -v security >/dev/null 2>&1; then
  SONAR_TOKEN="$(security find-generic-password -s sonarcloud-token -w 2>/dev/null || true)"
fi
if [ "$SONAR_DRY_RUN" != "1" ] && [ -z "${SONAR_TOKEN:-}" ]; then
  die "SONAR_TOKEN is required. Set it in the environment or store it in Keychain with:
  security add-generic-password -a \"\$USER\" -s sonarcloud-token -w"
fi

command -v sonar-scanner >/dev/null || die "sonar-scanner is required. Install it with 'brew install sonar-scanner'."
command -v bun >/dev/null || die "bun is required."
command -v cargo >/dev/null || die "cargo is required."

BRANCH="${SONAR_BRANCH:-}"
[ -n "$BRANCH" ] || BRANCH="$(git branch --show-current)"
[ -n "$BRANCH" ] || die "detached HEAD: set SONAR_BRANCH to the branch name to analyze."

PULL_REQUEST="${SONAR_PULL_REQUEST:-}"
SCAN_SCOPE=()
if [ -n "$PULL_REQUEST" ]; then
  SCAN_SCOPE+=(
    "-Dsonar.pullrequest.key=$PULL_REQUEST"
    "-Dsonar.pullrequest.branch=$BRANCH"
    "-Dsonar.pullrequest.base=$SONAR_BASE_BRANCH"
  )
  SCOPE_LABEL="pull request #$PULL_REQUEST"
  QUERY_BRANCH=""
else
  if [ "$BRANCH" = "$SONAR_BASE_BRANCH" ] && [ "${SONAR_ALLOW_MAIN:-0}" != "1" ]; then
    die "refusing to overwrite the $SONAR_BASE_BRANCH analysis. Switch to a feature branch or set SONAR_ALLOW_MAIN=1 for a deliberate main-branch scan."
  fi
  SCAN_SCOPE+=("-Dsonar.branch.name=$BRANCH")
  SCOPE_LABEL="branch $BRANCH"
  QUERY_BRANCH="$BRANCH"
fi

if [ "$SONAR_DRY_RUN" = "1" ]; then
  say "dry run for $SCOPE_LABEL"
  printf '  sonar-scanner -Dsonar.projectKey=%q' "$SONAR_PROJECT_KEY"
  printf ' %q' "${SCAN_SCOPE[@]}"
  printf '\n'
  exit 0
fi

if [ "${SONAR_REUSE_COVERAGE:-0}" != "1" ]; then
  say "running web tests with coverage"
  (cd web && bun run test:coverage)

  say "building web assets for the Rust tests"
  (cd web && bun run build)

  say "running Rust tests with coverage"
  mkdir -p coverage
  cargo llvm-cov --workspace --lcov --output-path coverage/rust.lcov
else
  [ -f web/coverage/lcov.info ] || die "web/coverage/lcov.info is missing; run without SONAR_REUSE_COVERAGE=1."
  [ -f coverage/rust.lcov ] || die "coverage/rust.lcov is missing; run without SONAR_REUSE_COVERAGE=1."
fi

say "normalizing web coverage paths"
node scripts/normalize-sonar-lcov.mjs

say "uploading the $SCOPE_LABEL analysis"
SONAR_TOKEN="$SONAR_TOKEN" SONAR_HOST_URL="$SONAR_HOST_URL" \
  sonar-scanner \
    -Dsonar.projectKey="$SONAR_PROJECT_KEY" \
    "${SCAN_SCOPE[@]}"

report_rc=0
SONAR_TOKEN="$SONAR_TOKEN" SONAR_HOST_URL="$SONAR_HOST_URL" SONAR_PROJECT_KEY="$SONAR_PROJECT_KEY" \
  SONAR_BRANCH="$QUERY_BRANCH" SONAR_PULL_REQUEST="$PULL_REQUEST" SONAR_WAIT_SECONDS="$SONAR_WAIT_SECONDS" \
  node scripts/sonar-report.mjs || report_rc=$?

guard_rc=0
SONAR_TOKEN="$SONAR_TOKEN" SONAR_HOST_URL="$SONAR_HOST_URL" SONAR_PROJECT_KEY="$SONAR_PROJECT_KEY" \
  SONAR_BRANCH="$QUERY_BRANCH" SONAR_PULL_REQUEST="$PULL_REQUEST" \
  node web/scripts/check-sonar-quality.mjs || guard_rc=$?

if [ "$report_rc" -ne 0 ] || [ "$guard_rc" -ne 0 ]; then
  die "SonarCloud check failed for $SCOPE_LABEL"
fi

say "SonarCloud check passed for $SCOPE_LABEL"
