#!/bin/bash
# Proves the storage safety net (spec 160, E3): every deliberate fault of
# src/__tests__/helpers/app-faults.ts over every group of the tests, and how
# many of the group's tests it makes fail. A group no fault fails is useless.
# Not a part of CI: run it after a change of the tests or of the storage.
cd "$(dirname "$0")/.." || exit 2
faults=${*:-"lost-person doubled-link incomplete-write two-transactions silent-full shared-undo greedy-cleanup deaf-window"}
printf '%-18s' ''
for g in today random-edits interrupted released remains; do printf '%-16s' "$g"; done
echo
for f in $faults; do
    printf '%-18s' "$f"
    for g in today random-edits interrupted released remains; do
        out=$(NO_COLOR=1 STROM_E3_FAULT=$f npx vitest run --maxWorkers=1 "src/__tests__/e3-$g.test.ts" 2>&1)
        printf '%-16s' "$(echo "$out" | grep -E '^ +Tests ' | grep -oE '[0-9]+ failed' || echo 'all passed')"
    done
    echo
done
