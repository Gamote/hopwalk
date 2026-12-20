#!/usr/bin/env bash
# Reject em-dashes, en-dashes, and horizontal bars in the given Markdown files.
# House rule: no em-dashes. Use commas, parentheses, colons, or separate sentences
# instead. Called by the lefthook pre-commit hook with the staged files, and by `pnpm lint:docs`
# with every tracked one.
set -euo pipefail

bad=0
for f in "$@"; do
  [ -f "$f" ] || continue
  # en-dash, em-dash, and horizontal bar are the raw UTF-8 bytes E2 80 93/94/95
  hits=$(perl -ne 'print "    line $.: $_" if /\xe2\x80[\x93\x94\x95]/' "$f" || true)
  if [ -n "$hits" ]; then
    [ "$bad" -eq 0 ] && echo "no-dashes: em-dash, en-dash or horizontal bar found in Markdown."
    echo "  $f"
    printf '%s\n' "$hits"
    bad=1
  fi
done

if [ "$bad" -ne 0 ]; then
  echo ""
  echo "Use commas, parentheses, colons or separate sentences instead."
  echo "In a commit, bypass once with: git commit --no-verify"
  exit 1
fi
