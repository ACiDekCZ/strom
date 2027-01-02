/**
 * The tree protected for the pages of its people is held between them: one result, for the tree as it is now and for
 * what was asked. Anything that could let a detail of a living person through an older result (the protection chosen,
 * the day someone stops counting as living, an edit, another tree, an image that came) makes it anew.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { AuditLogManager } from '../audit-log.js';
import { UndoManager } from '../undo.js';
import { imageLoads } from '../image-loads.js';
import { treeHouseIndex } from '../person-houses.js';
import { protectPersonPageTree } from '../person-page.js';
import { personPagesHeld, readPersonPages, treeForPersonPages, type PagesAsked } from '../tree-held.js';
import type { PersonId, StromData, TreeId } from '../types.js';

const TREE = 'person-pages-held-tree' as TreeId;
const dm = DataManager as unknown as { data: StromData; currentTreeId: TreeId | null; viewMode: boolean; pendingBefore: StromData | null };
const NOW = new Date(2027, 0, 2, 10);

const asked = (over: Partial<PagesAsked> = {}): PagesAsked =>
    ({ mode: 'initials', lang: 'en', now: NOW, view: DataManager.getData(), viewMark: imageLoads.viewMark(), ...over });

let alive: PersonId, dead: PersonId;
beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => {});
    vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
    Object.assign(dm, { data: { persons: {}, partnerships: {} }, currentTreeId: TREE, viewMode: false, pendingBefore: null });
    UndoManager.setActiveTree(null);
    UndoManager.setActiveTree(TREE);
    alive = DataManager.createPerson({ firstName: 'Albína', lastName: 'Rovná', gender: 'female', birthDate: '1990' }).id;
    dead = DataManager.createPerson({ firstName: 'Bořek', lastName: 'Rovný', gender: 'male', birthDate: '1850', deathDate: '1910' }).id;
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('the tree protected for the pages of people', () => {
    it('is the one protectPersonPageTree gives, and is held for the next page', () => {
        const held = treeForPersonPages(asked());
        expect(held).toEqual(protectPersonPageTree(DataManager.getData(), 'initials', NOW, 'en'));
        expect(held.tree.persons[alive].firstName).not.toBe('Albína');
        expect(held.tree.persons[dead].firstName).toBe('Bořek');
        expect(treeForPersonPages(asked())).toBe(held);
        expect(treeForPersonPages(asked({ now: new Date(2027, 0, 2, 23, 59) }))).toBe(held);
    });

    it('another protection: nothing of the unprotected one is shown, nor kept beside it', () => {
        const full = treeForPersonPages(asked({ mode: 'full' }));
        expect(full.tree.persons[alive].firstName).toBe('Albína');
        const initials = treeForPersonPages(asked());
        expect(initials.tree.persons[alive].firstName).not.toBe('Albína');
        expect(treeForPersonPages(asked({ mode: 'omit' })).omit).toBeTruthy();
        // One at a time.
        expect(treeForPersonPages(asked())).not.toBe(initials);
    });

    it('another language', () => {
        const name = (lang: PagesAsked['lang']): string => treeForPersonPages(asked({ mode: 'anonymous', lang })).tree.persons[alive].firstName;
        expect(name('en')).not.toBe(name('de'));
    });

    it('another day', () => {
        const held = treeForPersonPages(asked());
        expect(treeForPersonPages(asked({ now: new Date(2027, 0, 3, 0, 1) }))).not.toBe(held);
    });

    it('an edit: a person said to be living is protected at once', () => {
        expect(treeForPersonPages(asked()).tree.persons[dead].firstName).toBe('Bořek');
        DataManager.updatePerson(dead, { birthDate: '1985', deathDate: '' });
        expect(treeForPersonPages(asked()).tree.persons[dead].firstName).not.toBe('Bořek');
    });

    it('another tree', () => {
        treeForPersonPages(asked());
        dm.data = { persons: {}, partnerships: {} };
        expect(Object.keys(treeForPersonPages(asked()).tree.persons)).toEqual([]);
    });

    it('the tree as shown while images are on their way, and again when one came', () => {
        const held = treeForPersonPages(asked());
        const data = DataManager.getData();
        const view = { ...data, persons: { ...data.persons, [dead]: { ...data.persons[dead], photo: 'strom-pending:x' } } } as StromData;
        const waiting = treeForPersonPages(asked({ view, viewMark: '1' }));
        expect(waiting).not.toBe(held);
        expect(waiting.tree.persons[dead].photo).toBe('strom-pending:x');
        expect(treeForPersonPages(asked({ view: { ...view }, viewMark: '1' }))).toBe(waiting);
        expect(treeForPersonPages(asked({ viewMark: '2' })).tree.persons[dead].photo).toBeFalsy();
    });
});

describe('protected in parts', () => {
    it('gives the same tree, held for the page', async () => {
        const a = asked();
        const whole = protectPersonPageTree(DataManager.getData(), 'initials', NOW, 'en');
        expect(await readPersonPages(a, () => true)).toBe(true);
        expect(personPagesHeld(a)).toBe(true);
        // Its houses are worked out with it: the page does not stop for them.
        const { houseIndex, ...rest } = treeForPersonPages(a);
        expect(rest).toEqual(whole);
        expect(houseIndex).toEqual(treeHouseIndex(whole.tree));
    });

    it('a page closed meanwhile ends it, nothing is held', async () => {
        const before = treeForPersonPages(asked({ mode: 'full' }));
        expect(await readPersonPages(asked(), () => false)).toBe(false);
        expect(treeForPersonPages(asked({ mode: 'full' }))).toBe(before);
    });
});
