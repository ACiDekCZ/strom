/**
 * The first person of the research (1225): the same tree with another person
 * first in the research's file differs by the order of people alone. The order
 * is taken by itself: no undo step, nothing else touched.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { AuditLogManager } from '../audit-log.js';
import { UndoManager } from '../undo.js';
import { startupPerson } from '../default-person.js';
import { contentFingerprint, personsInOrderOf, personsWithMainFirst } from '../research-link.js';
import type { PersonId, StromData, TreeId } from '../types.js';

const TREE = 'first-person-tree' as TreeId;
const tree = (...ids: string[]): StromData => ({
    persons: Object.fromEntries(ids.map(id => [id, { id, firstName: id.toUpperCase(), lastName: 'Fíšek', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [] }])),
    partnerships: {},
} as unknown as StromData);
const ids = (d: Pick<StromData, 'persons'>) => Object.keys(d.persons);

describe('personsInOrderOf', () => {
    it('another first person: the order of the research, the same people, and the same fingerprint then', () => {
        const here = tree('a', 'b', 'c');
        const there = tree('c', 'a', 'b');
        expect(contentFingerprint(there)).not.toBe(contentFingerprint(here));
        const out = personsInOrderOf(here, there)!;
        expect(ids({ persons: out })).toEqual(['c', 'a', 'b']);
        expect(contentFingerprint({ ...here, persons: out })).toBe(contentFingerprint(there));
        expect(out['c' as PersonId]).toBe(here.persons['c' as PersonId]);
    });
    it('the same order, or nobody in common: nothing to take', () => {
        expect(personsInOrderOf(tree('a', 'b', 'c'), tree('a', 'b', 'c'))).toBeNull();
        expect(personsInOrderOf(tree('a'), tree('x'))).toBeNull();
        expect(personsInOrderOf(tree(), tree('x'))).toBeNull();
    });
    it('people the research does not know stay, after the others', () => {
        expect(ids({ persons: personsInOrderOf(tree('own', 'a', 'b'), tree('b', 'a', 'x'))! })).toEqual(['b', 'a', 'own']);
    });
});

describe('personsWithMainFirst', () => {
    const withRefs = (refs: Record<string, string>): StromData => {
        const d = tree('a', 'b', 'c');
        for (const [id, refn] of Object.entries(refs)) d.persons[id as PersonId].refn = refn;
        return d;
    };
    it('the person of that id first, the others as they were', () => {
        expect(ids({ persons: personsWithMainFirst(withRefs({ a: 'P0001', b: 'P0002', c: 'P0003' }), 'P0003')! })).toEqual(['c', 'a', 'b']);
    });
    it('first already, unknown, not said, or two people of one id: nothing to take', () => {
        const d = withRefs({ a: 'P0001', b: 'P0002', c: 'P0002' });
        for (const ref of ['P0001', 'P0009', 'P0002', '', undefined]) expect(personsWithMainFirst(d, ref)).toBeNull();
    });
});

describe('DataManager.takePersonOrder', () => {
    const save = vi.fn();
    beforeEach(() => {
        save.mockReset();
        vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(save);
        vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
        Object.assign(DataManager as unknown as Record<string, unknown>, { data: tree('a', 'b', 'c'), currentTreeId: TREE, viewMode: false, pendingBefore: null });
        UndoManager.setActiveTree(null);
        UndoManager.setActiveTree(TREE);
    });

    it('takes the first person and stores it; the settings stay and no undo step is made', () => {
        DataManager.getData().tableViews = [];
        expect(DataManager.takePersonOrder(TREE, tree('b', 'a', 'c'))).toBe(true);
        expect(startupPerson(DataManager.getData())?.id).toBe('b');
        expect(DataManager.getData().tableViews).toEqual([]);
        expect(UndoManager.canUndo()).toBe(false);
        expect(save).toHaveBeenCalledTimes(1);
        // Again: nothing to take, nothing stored.
        expect(DataManager.takePersonOrder(TREE, tree('b', 'a', 'c'))).toBe(false);
        expect(save).toHaveBeenCalledTimes(1);
    });
    it('a person set as the default one stays the default', () => {
        DataManager.getData().defaultPersonId = 'c' as PersonId;
        DataManager.takePersonOrder(TREE, tree('b', 'a', 'c'));
        expect(startupPerson(DataManager.getData())).toEqual({ id: 'c', reason: 'specific' });
    });
    it('another tree open by now is left as it is', () => {
        expect(DataManager.takePersonOrder('other' as TreeId, tree('b', 'a', 'c'))).toBe(false);
        expect(ids(DataManager.getData())).toEqual(['a', 'b', 'c']);
    });
});
