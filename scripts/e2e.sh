#!/bin/sh
# Heavy test runs, one at a time on this computer.
#
# Several checkouts (Strom, strom-beta) and Strom Research run their suites on
# the same machine. Run together they overload it (load 60-160) and tests time
# out at random. Every heavy run takes a shared lock first and waits for the
# one already running.
#
#   scripts/e2e.sh [playwright args]   build, then the browser suite (all args go to Playwright)
#   scripts/e2e.sh --quick [specs]     before a beta push: typecheck, vitest, build, the @smoke
#                                      set and the specs touched since github/beta (plus [specs]),
#                                      without their @smoke tests already run
#   scripts/e2e.sh --rest <specs>      the specs without their @smoke tests, for a run whose
#                                      @smoke set ran just before (same build and config);
#                                      nothing left is skipped, a wrong spec fails (scripts/e2e-rest.mjs)
#   scripts/e2e.sh --run <command...>  any command under the lock, in the caller's folder
#                                      (e.g. Strom Research's suite)
#
# A failed run ends with the error of each failed test: the path of its
# error-context.md and that file's "Error details" (at most 30 lines a test,
# 150 in all), so the failure is read here and not piece by piece from the
# artifacts.
#
# The lock is a directory (mkdir is atomic): $STROM_TEST_LOCK, default
# /tmp/strom-heavy-tests.lock, holding who has it. A lock whose process is
# gone is taken over. Nested calls (STROM_TEST_LOCK_HELD=1) do not wait.
# As in the dirigent's testy.sh: the lock is taken under the short shared
# allocation lock $STROM_TEST_LOCK.prideleni, then the light runs already
# going ($STROM_TEST_SLOTS_DIR, but not this run's own slot STROM_TEST_SLOT_HELD)
# finish first. Waiting has a ceiling (STROM_TEST_CEKANI_MAX 7200 s for the
# lock, STROM_TEST_VYPRAZDNENI_MAX 1800 s for the light runs); past it the run
# does not start and exits 5.
set -eu

LOCK="${STROM_TEST_LOCK:-/tmp/strom-heavy-tests.lock}"
SLOTS_DIR="${STROM_TEST_SLOTS_DIR:-/tmp/strom-test-slots}"
ALLOC="$LOCK.prideleni"
in_alloc=""
# The app's own runs work in this checkout; --run stays where it was called.
[ "${1:-}" = --run ] || cd "$(dirname "$0")/.."

owner() { sed -n 's/^pid=//p' "$1/owner" 2>/dev/null || true; }
mtime() { stat -f %m "$1" 2>/dev/null || stat -c %Y "$1" 2>/dev/null || echo 0; }
# A dead lock (as testy.sh's stale): its owner is gone, or a folder with no
# owner written older than 30 s (a process that died between mkdir and writing it).
dead() {
    p=$(owner "$1")
    if [ -n "$p" ]; then ! kill -0 "$p" 2>/dev/null; return; fi
    [ -d "$1" ] && [ ! -f "$1/owner" ] && [ $(( $(date +%s) - $(mtime "$1") )) -gt 30 ]
}
# A dead owner's lock is renamed (atomic: one process wins) and dropped only
# when it still is that dead owner's; one a live run took meanwhile goes back.
take_over() {
    p=$(owner "$1"); t="$1.dead.$$"
    mv "$1" "$t" 2>/dev/null || return 0
    if [ "$(owner "$t")" = "$p" ] && { [ -z "$p" ] || ! kill -0 "$p" 2>/dev/null; }; then rm -rf "$t"
    elif [ ! -e "$1" ]; then mv "$t" "$1"
    else rm -rf "$t"; fi
}
# The short allocation lock shared with testy.sh (held for milliseconds).
alloc() {
    i=0
    until mkdir "$ALLOC" 2>/dev/null; do
        if dead "$ALLOC"; then take_over "$ALLOC"; continue; fi
        i=$((i + 1)); [ "$i" -gt 200 ] && return 1
        sleep 0.1
    done
    in_alloc=1; echo "pid=$$" > "$ALLOC/owner"
}
alloc_done() { rm -rf "$ALLOC"; in_alloc=""; }

# $1 since when, $2 ceiling (s), $3 what for: past the ceiling exit 5.
waited() {
    if [ $(( $(date +%s) - $1 )) -ge "$2" ]; then
        echo "e2e.sh: waited $2 s ($3); the run does not start (exit 5)" >&2
        exit 5
    fi
}

acquire() {
    [ "${STROM_TEST_LOCK_HELD:-}" = 1 ] && return 0
    said=""; got=""; since=$(date +%s)
    while :; do
        why="another heavy test run"
        if alloc; then
            if dead "$LOCK"; then
                echo "e2e.sh: the lock of a finished run ($(owner "$LOCK")) is taken over"
                take_over "$LOCK"
            fi
            if mkdir "$LOCK" 2>/dev/null; then
                printf 'pid=%s\nwhere=%s\nwhat=%s\nsince=%s\n' "$$" "$(pwd)" "$*" "$(date '+%Y-%m-%d %H:%M:%S')" > "$LOCK/owner"
                got=1
            fi
            alloc_done
        else
            why="the allocation lock $ALLOC"
        fi
        [ -n "$got" ] && break
        waited "$since" "${STROM_TEST_CEKANI_MAX:-7200}" "$why"
        if [ -z "$said" ]; then
            echo "e2e.sh: waiting for another heavy test run:"
            sed 's/^/    /' "$LOCK/owner" 2>/dev/null || true
            said=1
        fi
        sleep 5
    done
    trap cleanup EXIT
    trap 'exit 130' INT
    trap 'exit 143' TERM
    STROM_TEST_LOCK_HELD=1
    export STROM_TEST_LOCK_HELD
    # The light runs of testy.sh already going finish first (new ones wait for
    # the lock); this run's own slot (e2e.sh inside a light testy.sh run) not.
    said=""; since=$(date +%s)
    while :; do
        busy=""
        if alloc; then
            for d in "$SLOTS_DIR"/s*; do
                [ -d "$d" ] && [ "$d" != "${STROM_TEST_SLOT_HELD:-}" ] || continue
                if dead "$d"; then take_over "$d"; else busy=$d; fi
            done
            alloc_done
        else
            busy=$ALLOC
        fi
        [ -z "$busy" ] && break
        waited "$since" "${STROM_TEST_VYPRAZDNENI_MAX:-1800}" "light test runs still going"
        [ -z "$said" ] && { echo "e2e.sh: waiting for the light test runs already going"; said=1; }
        sleep 5
    done
}

release() {
    if [ "$(sed -n 's/^pid=//p' "$LOCK/owner" 2>/dev/null || true)" = "$$" ]; then rm -rf "$LOCK"; fi
}

cleanup() {
    rm -f "$STAMP"
    [ -z "$in_alloc" ] || rm -rf "$ALLOC"
    release
}

# The error-context.md files Playwright wrote in this run (newer than $STAMP),
# each with its "Error details" section; the whole extract stays within 150 lines.
failures() {
    [ -d test-results ] || return 0
    list=$(find test-results -name error-context.md -newer "$STAMP" 2>/dev/null | sort)
    [ -n "$list" ] || return 0
    n=$(printf '%s\n' "$list" | wc -l | tr -d ' ')
    echo "e2e.sh: $n failed test(s); the error of each (the whole context in its error-context.md):"
    left=148
    printf '%s\n' "$list" | while IFS= read -r f; do
        if [ "$left" -lt 3 ]; then
            echo "e2e.sh: more in: find test-results -name error-context.md"
            break
        fi
        max=30
        [ "$left" -le "$max" ] && max=$((left - 1))
        echo "--- $f"
        # The test's place, its error (fences left out) and the source line marked ">" where it failed.
        out=$(awk -v max="$max" '
            /^- Location:/ { loc = $0; next }
            /^# Error details/ { on = 1; next }
            /^# / { on = 0; next }
            on && NF && !/^```/ { err[++e] = $0; next }
            /^> *[0-9]+ +\|/ && at == "" { at = $0 }
            END {
                if (loc != "") { print loc; max-- }
                if (at != "") max--
                for (i = 1; i <= e && i <= max; i++) print err[i]
                if (at != "") print at
            }' "$f")
        [ -n "$out" ] || out=$(head -n "$max" "$f")
        printf '%s\n' "$out"
        left=$((left - 1 - $(printf '%s\n' "$out" | wc -l)))
    done
}

# Runs a command; when it fails, the extract of the failures follows and the
# command's exit code is kept.
run() {
    rc=0
    "$@" || rc=$?
    if [ "$rc" -ne 0 ]; then failures; exit "$rc"; fi
}

# Specs touched since the last push (committed or not, new ones too), and the
# specs using a touched e2e helper.
touched_specs() {
    base=$(git rev-parse --verify -q github/beta 2>/dev/null || git rev-parse HEAD)
    changed=$( { git diff --name-only "$base" -- e2e; git ls-files --others --exclude-standard -- e2e; } | sort -u)
    for f in $changed; do
        [ -f "$f" ] || continue
        case "$f" in
            *.spec.ts) echo "$f" ;;
            e2e/*.ts) helper=$(basename "$f" .ts); grep -l "from './$helper.js'" e2e/*.spec.ts 2>/dev/null || true ;;
        esac
    done | sort -u
}

# The touched specs without their @smoke tests, which ran in the @smoke set
# just before. Only @smoke tests in them (e2e/smoke.spec.ts alone): nothing to
# run, where a bare --grep-invert would end in "No tests found". A missing
# spec, one that does not load or collects no test fails (scripts/e2e-rest.mjs).
rest() {
    rc=0
    node scripts/e2e-rest.mjs "$@" || rc=$?
    case "$rc" in
        0) run npx playwright test --grep-invert @smoke "$@" ;;
        3) ;;
        *) exit "$rc" ;;
    esac
}

STAMP=$(mktemp "${TMPDIR:-/tmp}/strom-e2e-stamp.XXXXXX")
trap cleanup EXIT

case "${1:-}" in
    --run)
        shift
        acquire "$*"
        run "$@"
        ;;
    --quick)
        shift
        start=$(date +%s)
        # The typecheck is light (one core) and stays out of the lock: a type
        # error ends the run before it waits, and the lock is held shorter.
        npm run typecheck
        acquire "quick suite"
        npx vitest run
        npm run build
        run npx playwright test --grep @smoke
        specs=$( { touched_specs; for s in "$@"; do echo "$s"; done; } | sort -u)
        if [ -n "$specs" ]; then
            echo "e2e.sh: touched specs:" $specs
            # Their @smoke tests just ran in the set above (same build, same config): not twice.
            # shellcheck disable=SC2086
            rest $specs
        fi
        echo "e2e.sh: quick suite passed in $(( $(date +%s) - start )) s"
        ;;
    --rest)
        shift
        [ $# -gt 0 ] || { echo "e2e.sh: --rest needs specs" >&2; exit 2; }
        acquire "e2e --rest $*"
        rest "$@"
        ;;
    *)
        acquire "e2e $*"
        npm run build
        run npx playwright test "$@"
        ;;
esac
