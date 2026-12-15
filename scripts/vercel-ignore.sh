#!/usr/bin/env bash
# Vercel "Ignored Build Step": exit 0 = skip the build, exit 1 = build.
# Owner, Dec 2026: no automatic preview builds for work branches; production
# builds only when something besides tests / notes / CI workflows / read-only
# reports (scripts/sql) changed since the last one.
if [ "$VERCEL_ENV" != "production" ]; then
  echo "Preview build skipped"
  exit 0
fi
base="${VERCEL_GIT_PREVIOUS_SHA:-}"
if [ -z "$base" ] || ! git cat-file -e "$base^{commit}" 2>/dev/null; then
  echo "No previous build to compare with: building"
  exit 1
fi
if git diff --quiet "$base" HEAD -- . ':(exclude)tests' ':(exclude)CLAUDE.md' ':(exclude).claude' \
    ':(exclude).github' ':(exclude)scripts/sql' ':(exclude)scripts/vercel-ignore.sh'; then
  echo "Only tests / notes / workflows / reports changed: build skipped"
  exit 0
fi
exit 1
