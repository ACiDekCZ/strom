/**
 * Spec 160 U2 (layer A): what reads the whole open tree at a render is worked
 * out once per state of the tree's content — the same result as before, and
 * not computed again while the content stays the same.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { AuditLogManager } from '../audit-log.js';
import { UndoManager } from '../undo.js';
import { StromData, TreeId, Gender, PersonId, PartnershipId } from '../types.js';
import { LAST_FOCUSED } from '../model-values.js';
import { anniversariesUiMethods, holdAnniversaryCount, releaseAnniversaryCount } from '../ui/anniversaries-ui.js';
import { daysInMonth, parseFlexDate } from '../dates.js';
import { upcomingAnniversaries } from '../anniversaries.js';
import { personMediaCount, personMediaCounts } from '../media.js';
import { selectSubgraph } from '../layout/pipeline/1-select-subgraph.js';
import { siblingGroups, firstUnionOfChild } from '../marriage-order.js';
import { presumedDeceasedSet } from '../privacy.js';

const TREE = 'once-per-revision-tree' as TreeId;

function reset(): void {
    vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => {});
    vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
    const dm = DataManager as unknown as {
        data: StromData; currentTreeId: TreeId | null; viewMode: boolean; pendingBefore: StromData | null;
    };
    dm.data = { persons: {}, partnerships: {} };
    dm.currentTreeId = TREE;
    dm.viewMode = false;
    dm.pendingBefore = null;
    UndoManager.setActiveTree(null);
    UndoManager.setActiveTree(TREE);
}

const person = (firstName: string, gender: Gender, birthDate?: string) =>
    DataManager.createPerson({ firstName, lastName: 'Rovná', gender, ...(birthDate ? { birthDate } : {}) });

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-04T10:00:00Z'));
    reset();
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('DataManager.derived', () => {
    it('computes once per state of the content; an edit, another tree or another key computes again', () => {
        person('Albína', 'female');
        const compute = vi.fn((d: StromData) => Object.keys(d.persons).length);
        expect(DataManager.derived('t', '', compute)).toBe(1);
        expect(DataManager.derived('t', '', compute)).toBe(1);
        expect(compute).toHaveBeenCalledTimes(1);

        person('Bořek', 'male');
        expect(DataManager.derived('t', '', compute)).toBe(2);
        expect(compute).toHaveBeenCalledTimes(2);

        expect(DataManager.derived('t', 'other', compute)).toBe(2);
        expect(compute).toHaveBeenCalledTimes(3);

        (DataManager as unknown as { data: StromData }).data = { persons: {}, partnerships: {} };
        expect(DataManager.derived('t', 'other', compute)).toBe(0);
        expect(compute).toHaveBeenCalledTimes(4);
    });

    it('a remembered focus or the default person is no change of the content: nothing computed again', () => {
        const a = person('Albína', 'female');
        const compute = vi.fn(() => ({}));
        const first = DataManager.derived('t', '', compute);
        DataManager.setDefaultPerson(LAST_FOCUSED);
        DataManager.saveLastFocus(a.id, 2, 2);
        expect(DataManager.derived('t', '', compute)).toBe(first);
        expect(compute).toHaveBeenCalledTimes(1);
    });

    it('slots are kept apart', () => {
        person('Albína', 'female');
        expect(DataManager.derived('a', '', () => 'A')).toBe('A');
        expect(DataManager.derived('b', '', () => 'B')).toBe('B');
        expect(DataManager.derived('a', '', () => 'X')).toBe('A');
    });
});

describe('the menu\'s anniversaries', () => {
    const ui = anniversariesUiMethods as unknown as { anniversaryBadgeCount(): number };

    it('the same count as the whole computation; asked again without a change, not computed again', () => {
        person('Albína', 'female', '1990-12-06');
        person('Bořek', 'male', '1985-12-09');
        person('Cecílie', 'female', '1970-03-01');
        const expected = upcomingAnniversaries(DataManager.getData(), new Date(), 7).length;
        expect(expected).toBe(2);
        expect(ui.anniversaryBadgeCount()).toBe(expected);
        const spy = vi.spyOn(DataManager, 'getData');
        expect(ui.anniversaryBadgeCount()).toBe(expected);
        // A hit of the stored value reads no data at all.
        expect(spy).not.toHaveBeenCalled();
        spy.mockRestore();
    });

    it('an edit and the next day count again', () => {
        const a = person('Albína', 'female', '1990-12-06');
        expect(ui.anniversaryBadgeCount()).toBe(1);
        DataManager.updatePerson(a.id, { birthDate: '1990-12-20' });
        expect(ui.anniversaryBadgeCount()).toBe(0);
        vi.setSystemTime(new Date('2026-12-14T10:00:00Z'));
        expect(ui.anniversaryBadgeCount()).toBe(1);
    });
});

describe('the menu\'s anniversaries at the start', () => {
    const ui = anniversariesUiMethods as unknown as { anniversaryBadgeCount(): number; anniversaryDotLit(): boolean };

    it('held until the first render; then counted when asked, and shown on the idle time', async () => {
        // Only the clock is fixed: the idle time's timer runs.
        person('Albína', 'female', '1996-12-05');
        holdAnniversaryCount();
        const spy = vi.spyOn(DataManager, 'derived');
        expect(ui.anniversaryBadgeCount()).toBe(0);
        expect(ui.anniversaryDotLit()).toBe(false);
        expect(spy).not.toHaveBeenCalled();
        const shown = new Promise<number>(resolve => releaseAnniversaryCount(() => resolve(ui.anniversaryBadgeCount())));
        expect(await shown).toBe(1);
        // Released: counted when asked, a second release shows nothing again.
        expect(ui.anniversaryBadgeCount()).toBe(1);
        const after = vi.fn();
        releaseAnniversaryCount(after);
        await new Promise(r => setTimeout(r, 5));
        expect(after).not.toHaveBeenCalled();
    });
});

describe('days of a month without a Date', () => {
    it('as new Date(year, month, 0) counts them, years 0–99 included', () => {
        for (let year = -500; year <= 2500; year++) {
            for (let month = 1; month <= 12; month++) {
                expect(daysInMonth(year, month)).toBe(new Date(year, month, 0).getDate());
            }
        }
    });

    it('a date\'s day checked against them', () => {
        expect(parseFlexDate('1900-02-29')).toBeNull();
        expect(parseFlexDate('2000-02-29')?.day).toBe(29);
        expect(parseFlexDate('1904-02-29')?.day).toBe(29);
        expect(parseFlexDate('1850-04-31')).toBeNull();
    });
});

describe('each person\'s number of files at once', () => {
    it('equals personMediaCount for every person', () => {
        const data = {
            persons: {},
            partnerships: {},
            media: {
                m1: { id: 'm1', name: 'a', mimeType: 'image/jpeg', dataUrl: '', places: [{ personId: 'p1' }, { personId: 'p2' }, { personId: 'p1', fact: 'birth' }] },
                m2: { id: 'm2', name: 'b', mimeType: 'image/jpeg', dataUrl: '', places: [{ personId: 'p1' }] },
                m3: { id: 'm3', name: 'c', mimeType: 'image/jpeg', dataUrl: '', places: [] },
                m4: { id: 'm4', name: 'd', mimeType: 'image/jpeg', dataUrl: '', places: [{ sourceId: 's1' }] },
            },
        } as unknown as StromData;
        const counts = personMediaCounts(data);
        for (const id of ['p1', 'p2', 'p3'] as PersonId[]) expect(counts.get(id) ?? 0).toBe(personMediaCount(data, id));
        expect(counts.get('p1' as PersonId)).toBe(2);
    });
});

describe('the parent partnership of an ancestor (selectSubgraph)', () => {
    it('the first partnership in the data\'s order that holds the child with one of its parents, as the pass over all partnerships found', () => {
        const p = (id: string, parentIds: string[] = [], partnerships: string[] = []) =>
            ({ id, firstName: id, lastName: 'X', gender: id.startsWith('m') ? 'male' : 'female', parentIds, childIds: [], partnerships });
        const u = (id: string, a: string, b: string, childIds: string[]) =>
            ({ id, person1Id: a, person2Id: b, childIds, status: 'married' });
        const data = {
            persons: {
                c: p('c', ['m1', 'f1']),
                m1: p('m1', [], ['u2', 'u3']), f1: p('f1', [], ['u2']), f2: p('f2', [], ['u3']),
                mx: p('mx', [], ['u1']), fx: p('fx', [], ['u1']),
            },
            partnerships: {
                // Holds the child, but none of its partners is the child's parent: passed over.
                u1: u('u1', 'mx', 'fx', ['c']),
                u2: u('u2', 'm1', 'f1', ['c']),
                // Later in the order: not the one.
                u3: u('u3', 'm1', 'f2', ['c']),
            },
        } as unknown as StromData;
        const sel = selectSubgraph({
            data, focusPersonId: 'c' as PersonId, ancestorDepth: 1, descendantDepth: 0,
            includeSpouseAncestors: false, includeParentSiblings: false, includeParentSiblingDescendants: false,
        });
        expect(sel.partnerships.has('u2' as PartnershipId)).toBe(true);
        expect(sel.persons.has('f1' as PersonId)).toBe(true);
        expect(sel.persons.has('mx' as PersonId)).toBe(false);
    });
});

describe('a person\'s sibling groups', () => {
    const p = (id: string, parentIds: string[] = [], partnerships: string[] = [], birthDate?: string) =>
        ({ id, firstName: id, lastName: 'X', gender: id.startsWith('m') ? 'male' : 'female', parentIds, childIds: [], partnerships, ...(birthDate ? { birthDate } : {}) });
    const u = (id: string, a: string, b: string, childIds: string[]) => ({ id, person1Id: a, person2Id: b, childIds, status: 'married' });
    const data = {
        persons: {
            m: p('m', [], ['u1', 'u2']), f1: p('f1', [], ['u1']), f2: p('f2', [], ['u2']),
            a: p('a', ['m', 'f1'], [], '1900'), b: p('b', ['m', 'f1'], [], '1902'), c: p('c', ['m', 'f2'], [], '1910'), d: p('d', ['m'], [], '1905'),
        },
        partnerships: { u1: u('u1', 'm', 'f1', ['a', 'b']), u2: u('u2', 'm', 'f2', ['c']) },
    } as unknown as StromData;

    it('the index of each child\'s partnership gives the groups the pass over the partnerships gave', () => {
        const index = firstUnionOfChild(data);
        for (const ids of [['b', 'c', 'd'], ['b'], ['c', 'd']] as PersonId[][]) {
            expect(siblingGroups(data, 'a' as PersonId, ids, index)).toEqual(siblingGroups(data, 'a' as PersonId, ids));
        }
        expect(siblingGroups(data, 'a' as PersonId, ['b', 'c', 'd'] as PersonId[], index).map(g => g.ids)).toEqual([['b'], ['c'], ['d']]);
    });

    it('no siblings: no groups, without reading the partnerships', () => {
        const partnerships = new Proxy(data.partnerships, { ownKeys: () => { throw new Error('read'); } });
        expect(siblingGroups({ ...data, partnerships }, 'a' as PersonId, [])).toEqual([]);
    });
});

describe('the persons presumed dead (the card\'s †)', () => {
    it('once per state of the tree and year, as presumedDeceasedSet', () => {
        const a = person('Albína', 'female', '1890');
        person('Bořek', 'male', '1990');
        const year = new Date().getFullYear();
        const of = () => DataManager.derived('presumed-deceased', String(year), d => presumedDeceasedSet(d, year));
        const first = of();
        expect([...first]).toEqual([...presumedDeceasedSet(DataManager.getData(), year)]);
        expect(first.has(a.id)).toBe(true);
        expect(of()).toBe(first);
        DataManager.updatePerson(a.id, { birthDate: '1995' });
        expect(of().has(a.id)).toBe(false);
    });
});
