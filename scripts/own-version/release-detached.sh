#!/bin/bash
# Runs `own-version.mjs release` in a session of its own, so it outlives the shell that started it,
# then waits for its end. Prints the log's milestones and exits with the release's exit code.
# A second start while one runs only waits for that one.
set -u
cd "$(dirname "$0")/../.." || exit 1
dir="packages/electron/.cache/own-release"
mkdir -p "$dir"
running() { [ -f "$dir/pid" ] && ps -o command= -p "$(cat "$dir/pid")" 2>/dev/null | grep -q "own-release-worker"; }

if ! running; then
  rm -f "$dir/exit"
  address="$(git log -1 --format=%ae)"
  case "$address" in *@users.noreply.github.com) ;; *) echo "The last commit does not use GitHub's private address."; exit 2;; esac
  export GIT_AUTHOR_EMAIL="$address" GIT_COMMITTER_EMAIL="$address"
  perl -e 'use POSIX; exit if fork; POSIX::setsid(); exec @ARGV' /bin/bash -c '
    echo $$ > "$1/pid"
    echo "started $(date)"
    caffeinate -i bun scripts/own-version/own-version.mjs release
    code=$?
    echo "ended $(date) with $code"
    echo $code > "$1/exit"' own-release-worker "$dir" > "$dir/log" 2>&1 < /dev/null
  sleep 2
fi
while [ ! -f "$dir/exit" ] && running; do sleep 5; done
sleep 1
grep -E '^\[own-version\]|^started|^ended' "$dir/log"
[ -f "$dir/exit" ] || { echo "The release died without an exit code. Log: $PWD/$dir/log"; exit 1; }
code="$(cat "$dir/exit")"
[ "$code" = 0 ] || tail -40 "$dir/log"
exit "$code"
