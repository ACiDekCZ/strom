/** The check of the open tree is counted once for its state and read by all that show it (src/tree-check.ts). */
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { DataManager } from '../data.js';
import { checkTree, checkTreeCounts, checkTreeInParts, treeCheckGoing } from '../tree-check.js';
import { setHouseResearchSource, validateTreeData, type HouseResearchOf } from '../validation.js';
import { SettingsManager } from '../settings.js';
import { setLanguage } from '../strings.js';
import type { StromData } from '../types.js';

const person = (id: string, birthDate: string, deathDate: string): object =>
    ({ id, firstName: 'Ann', lastName: `Berg${id}`, gender: 'female', birthDate, deathDate, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [] });
const tree = (): StromData => ({ version: 24, persons: { a: person('a', '1900', '1850'), b: person('b', '1800', '1850') }, partnerships: {}, sources: {} }) as unknown as StromData;

describe('the shared check of the tree', () => {
    let open: StromData, revision: number, walks: number;
    beforeEach(() => {
        walks = 0;
        revision = 1;
        open = tree();
        open.persons = new Proxy(open.persons, { ownKeys(of) { walks++; return Reflect.ownKeys(of); } });
        vi.spyOn(DataManager, 'getData').mockImplementation(() => open);
        vi.spyOn(DataManager, 'getContentRevision').mockImplementation(() => revision);
    });
    afterEach(() => { vi.restoreAllMocks(); setHouseResearchSource(null); setLanguage('en'); });

    /** Passes over the people while `run` runs. */
    const passes = (run: () => unknown): number => { const from = walks; run(); return walks - from; };

    it('the open tree is counted once, its counts from the same result', () => {
        const first = checkTree(open);
        expect(first).toEqual(validateTreeData(tree()));
        expect(first.stats.errors).toBeGreaterThan(0);
        expect(passes(() => {
            expect(checkTree(open)).toBe(first);
            expect(checkTreeCounts(open)).toMatchObject({ errors: first.stats.errors, warnings: first.stats.warnings });
        })).toBe(0);
    });

    it('a change of the tree, of the language, of the names or of the research\'s houses is counted anew', () => {
        checkTree(open);
        revision++;
        open.persons['a' as never] = person('a', '1800', '1850') as never;
        expect(checkTree(open).stats.errors).toBe(0);
        setLanguage('cs');
        expect(passes(() => checkTree(open))).toBeGreaterThan(0);
        vi.spyOn(SettingsManager, 'isShowTitles').mockReturnValue(!SettingsManager.isShowTitles());
        expect(passes(() => checkTree(open))).toBeGreaterThan(0);
        let rows: object = {};
        const source = (): HouseResearchOf => () => null;
        setHouseResearchSource(source, () => rows);
        expect(passes(() => checkTree(open))).toBeGreaterThan(0);
        expect(passes(() => checkTree(open))).toBe(0);
        rows = {};
        expect(passes(() => checkTree(open))).toBeGreaterThan(0);
    });

    it('nothing is kept for a tree that is not the open one', () => {
        const other = tree();
        const first = checkTree(other);
        other.persons['a' as never] = person('a', '1800', '1850') as never;
        expect(first.stats.errors).toBeGreaterThan(0);
        expect(checkTree(other).stats.errors).toBe(0);
        expect(checkTreeCounts(other).errors).toBe(0);
    });

    it('a check going in parts is waited for, and one the tree changed under is not kept', async () => {
        const going = checkTreeInParts(open);
        expect(checkTreeInParts(open)).toBe(going);
        const result = await going;
        expect(treeCheckGoing(open)).toBe(null);
        expect(passes(() => expect(checkTree(open)).toBe(result))).toBe(0);
        revision++;
        const before = checkTreeInParts(open);
        revision++;
        const old = await before;
        expect(checkTree(open)).not.toBe(old);
    });
});
