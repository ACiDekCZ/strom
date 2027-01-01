#!/bin/bash
# Proves the storage safety net (spec 160, E3): every deliberate fault of
# src/__tests__/helpers/app-faults.ts over every group of the tests, and how
# many of the group's tests it makes fail. A group no fault fails is useless;
# a fault no group catches ends the script with an error.
# Not a part of CI: run it after a change of the tests or of the storage.
cd "$(dirname "$0")/.." || exit 2
faults=${*:-"lost-person doubled-link incomplete-write two-transactions silent-full shared-undo greedy-cleanup forgotten-place deaf-window"}
groups="today random-edits interrupted released remains"
files=$(for g in $groups; do echo "src/__tests__/e3-$g.test.ts"; done)
report=$(mktemp -t e3-faults) || exit 2
trap 'rm -f "$report"' EXIT
code=0
printf '%-18s' ''
for g in $groups; do printf '%-16s' "$g"; done
echo
for f in $faults; do
    : > "$report"
    # One run for all the groups: starting the tests again for each took longer than most of them.
    # shellcheck disable=SC2086
    STROM_E3_FAULT=$f npx vitest run --maxWorkers=1 --reporter=json --outputFile="$report" $files > /dev/null 2>&1
    node -e '
        const [file, fault, ...groups] = process.argv.slice(1);
        let results;
        try { results = JSON.parse(require("fs").readFileSync(file, "utf8")).testResults; } catch { console.log(fault.padEnd(18) + "the tests did not run"); process.exit(1); }
        let caught = false, line = fault.padEnd(18);
        for (const g of groups) {
            const r = results.find(x => x.name.endsWith(`/e3-${g}.test.ts`));
            const tests = r ? r.assertionResults : [];
            const failed = tests.filter(t => t.status === "failed").length;
            if (failed) caught = true;
            line += (!tests.length ? "did not run" : failed ? `${failed} failed` : "all passed").padEnd(16);
        }
        console.log(line + (caught ? "" : "NOT CAUGHT"));
        process.exit(caught ? 0 : 1);
    ' "$report" "$f" $groups || code=1
done
exit $code
