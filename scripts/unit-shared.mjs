/**
 * The unit test files that may share one module graph (vitest.config.ts,
 * project "shared", isolate: false).
 *
 * A file of its own (vitest's default) reads the app's modules anew, about a
 * second of work each: over half of the whole suite. A test that only calls
 * functions and compares what they give does not need that. What a file must
 * NOT hold to be shared, by what it says itself and its helpers say:
 * a global of the page or of node, vi (mocks, spies, timers), the environment,
 * the app's stateful objects (DataManager, the UI, …) and a measured time.
 *
 * The choice is made from the files at each run, so a test that starts to
 * mock something goes back to a process of its own by itself. The language is
 * the one state allowed: src/__tests__/helpers/shared-setup.ts puts it back
 * to English before every file.
 *
 * Proof that the order does not matter: npx vitest run --project shared --sequence.shuffle
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const NOT_SHARED = [
    /\bglobalThis\b|\bglobal\.|\b(?:window|document|navigator)\s*[.[]|\b(?:local|session)Storage\b|\bindexedDB\b/,
    /\bvi\s*\./,
    /\bprocess\s*\.\s*(?:env|chdir|argv|on)\b/,
    /@vitest-environment/,
    /\b(?:SettingsManager|DataManager|TreeManager|StorageManager|TreeRenderer|UI)\b/,
    /\bperformance\s*\.|perf-budget/,
];

/** What the text says keeps the test file in a process of its own. */
export const needsOwnProcess = text => NOT_SHARED.some(p => p.test(text));

/** The relative imports of a test file that lead to a helper (under __tests__). */
function helpersOf(file, text) {
    const out = [];
    for (const m of text.matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g)) {
        const path = resolve(dirname(file), m[1].replace(/\.js$/, '.ts'));
        if (path.includes('__tests__') && existsSync(path)) out.push(path);
    }
    return out;
}

/** The test file and every helper it reads, or false at the first that needs a process of its own. */
export function canShare(file, seen = new Map()) {
    if (seen.has(file)) return seen.get(file);
    seen.set(file, true); // helpers in a circle
    const text = readFileSync(file, 'utf8');
    const ok = !needsOwnProcess(text) && helpersOf(file, text).every(h => canShare(h, seen));
    seen.set(file, ok);
    return ok;
}

/** The shared files of the repository, relative to its root, sorted. */
export function sharedUnitFiles(root = process.cwd()) {
    const seen = new Map();
    return readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' })
        .filter(f => /(^|[\\/])__tests__[\\/].*\.test\.ts$/.test(f))
        .map(f => join(root, 'src', f))
        .filter(f => canShare(f, seen))
        .map(f => relative(root, f).replaceAll('\\', '/'))
        .sort();
}
