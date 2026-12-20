#!/usr/bin/env bash
# Reject Markdown that points at files which do not exist.
#
# Three classes, because each breaks silently when a file moves:
#   1. Relative Markdown links, resolved from the linking file's own directory.
#   2. Links to this repository on GitHub, which the packages' README files need because npm shows
#      them too, resolved from the repository root.
#   3. Backticked paths that look repo-rooted (they contain a "/" and start with a real top-level
#      directory), resolved from the repository root. A bare `service.ts` in prose is not a path
#      claim and is never checked; `apps/api/src/service.ts` is.
#
# Targets resolve against the working tree, so a file move plus its documentation update pass in
# one commit, while a move without the update fails. Other URLs, anchors, fenced code blocks
# (both ``` and ~~~), and paths carrying an obvious placeholder segment are skipped. So is a target
# git ignores: it exists only on a machine that generated it, so its absence on a clean checkout
# says nothing about the document.
#
# The scanner is required, not optional: if it cannot run, this exits non-zero rather than
# reporting success, because a check that fails open is worse than no check at all.
#
# Called by the lefthook pre-commit hook with staged files. Run over everything with:
#   pnpm lint:docs
set -euo pipefail

if ! command -v perl >/dev/null 2>&1; then
  echo "paths-resolve: perl is required to scan Markdown and was not found on PATH." >&2
  exit 1
fi

roots='docs|packages|scripts|\.github'

bad=0
for f in "$@"; do
  [ -f "$f" ] || continue
  dir=$(dirname "$f")

  # Emit "line<TAB>target<TAB>base" for every path claim worth resolving. A scanner failure
  # propagates: the assignment runs under `set -e`, so it aborts instead of yielding no hits.
  hits=$(ROOTS="$roots" DIR="$dir" perl -ne '
    BEGIN { our $fence = ""; our $len = 0; our $roots = $ENV{ROOTS}; our $dir = $ENV{DIR}; }
    # Fence tracking: a block opens on ``` or ~~~ and closes only on the same character, at
    # least as long. A different delimiter inside an open block is content, not a fence.
    if (/^\s*(`{3,}|~{3,})/) {
      my ($d) = ($1); my $c = substr($d, 0, 1); my $l = length($d);
      if ($fence eq "") { $fence = $c; $len = $l; next; }
      if ($c eq $fence && $l >= $len) { $fence = ""; $len = 0; next; }
    }
    next if $fence ne "";
    # 1. relative markdown links, with an optional title in single or double quotes
    # 2. links to this repository on GitHub
    while (/\]\(\s*([^)#\s]+)(?:#[^)\s]*)?(?:\s+(?:"[^"]*"|\x27[^\x27]*\x27))?\s*\)/g) {
      my $t = $1;
      if ($t =~ m{^https://github\.com/Gamote/hopwalk/(?:blob|tree)/main/(.+)}) { print "$.\t$1\t.\n"; next; }
      next if $t =~ m{^(?:https?:|mailto:|#|/)};
      next if $t =~ /[<>*]|\bNNN\b/;
      print "$.\t$t\t$dir\n";
    }
    # 3. backticked paths that claim to be repo-rooted
    while (/`([A-Za-z0-9_.\/-]+\.(?:md|ts|tsx|rs|json|jsonc|toml|yml|yaml|sh|mjs))`/g) {
      my $t = $1;
      next unless $t =~ m{/};
      next unless $t =~ m{^(?:$roots)/};
      next if $t =~ /[<>*]|\bNNN\b/;
      print "$.\t$t\t.\n";
    }
  ' "$f")

  [ -n "$hits" ] || continue
  while IFS=$'\t' read -r line target base; do
    [ -n "$target" ] || continue
    if [ ! -e "$base/$target" ]; then
      git check-ignore -q -- "$base/$target" && continue
      [ "$bad" -eq 0 ] && echo "paths-resolve: Markdown points at files that do not exist."
      echo "  $f:$line -> $target"
      bad=1
    fi
  done <<< "$hits"
done

if [ "$bad" -ne 0 ]; then
  echo ""
  echo "Fix the path, or move the file it should point at. In a commit, bypass once with: git commit --no-verify"
  exit 1
fi
