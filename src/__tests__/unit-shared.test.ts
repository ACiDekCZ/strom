import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { needsOwnProcess, sharedUnitFiles } from '../../scripts/unit-shared.mjs';

// Which unit files may share the app's modules (vitest.config.ts, project
// "shared"; 1225). The samples are put together here, so that this file does
// not name what it looks for.
describe('unit-shared: the files with no global state', () => {
    it('a page or node global, a mock, the environment, a stateful object or a measured time: a process of its own', () => {
        const says = (...parts: string[]) => needsOwnProcess(parts.join(''));
        expect(says('global', 'This.x = 1')).toBe(true);
        expect(says('win', 'dow.Strom')).toBe(true);
        expect(says('local', 'Storage.clear()')).toBe(true);
        expect(says('v', 'i.mock("../x.js")')).toBe(true);
        expect(says('v', 'i\n  .useFakeTimers()')).toBe(true);
        expect(says('process', '.env.TZ')).toBe(true);
        expect(says('Data', 'Manager.getData()')).toBe(true);
        expect(says('perf', '-budget')).toBe(true);
        expect(says("import { parse } from '../date.js'; // the document of a birth")).toBe(false);
        expect(says("setLanguage('cs')")).toBe(false);
    });

    it('a file is shared only with every helper it reads', () => {
        const shared = sharedUnitFiles();
        expect(shared.length).toBeGreaterThan(400);
        for (const f of shared) {
            const text = readFileSync(f, 'utf8');
            expect(needsOwnProcess(text), f).toBe(false);
            expect(/helpers\/(?:mini-dom|fake-opfs|perf)/.test(text), f).toBe(false);
        }
    });
});
