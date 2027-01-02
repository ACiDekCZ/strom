/**
 * The steps of Undo share the records that are the same in the step next to them (spec 160 E3); what Undo and Redo
 * bring back is what a full copy of each state would. Invented data.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { cloneTreeData } from '../clone.js';
import { UndoManager } from '../undo.js';
import type { PersonId, StromData, TreeId } from '../types.js';

const record = (id: string): Record<string, unknown> => ({ id, firstName: 'Bořek', lastName: 'Smyšlený', gender: 'male', parentIds: [], childIds: [], partnerships: [], photo: `idb:${id}` });
function tree(n: number): StromData {
    const persons: Record<string, unknown> = {};
    for (let i = 0; i < n; i++) persons[`p${i}`] = record(`p${i}`);
    return { persons, partnerships: { u1: { id: 'u1', person1Id: 'p0', person2Id: 'p1', childIds: ['p2'] } }, sources: { s1: { id: 's1', title: 'Matrika' } } } as unknown as StromData;
}
const p = (d: StromData, id: string) => d.persons[id as PersonId]!;

describe('steps of Undo sharing what is the same', () => {
    beforeEach(() => { UndoManager.setActiveTree(null); UndoManager.setActiveTree('t' as TreeId); });

    /** The states on the stacks, as they are held. */
    const held = (): StromData[] => { const out: StromData[] = []; UndoManager.patchTree('t' as TreeId, d => { out.push(d); }); return out; };

    it('random edits taken back and replayed are byte for byte the states full copies would be', () => {
        let rnd = 7;
        const next = (n: number): number => { rnd = (rnd * 16807) % 2147483647; return rnd % n; };
        let live = tree(40);
        const back: string[] = [];
        const forth: string[] = [];
        for (let i = 0; i < 400; i++) {
            const what = next(8);
            if (what < 5) {
                back.push(JSON.stringify(live));
                if (back.length > 50) back.shift();
                forth.length = 0;
                const before = cloneTreeData(live);
                const ids = Object.keys(live.persons);
                const id = ids[next(ids.length)]!;
                if (what === 0) (live.persons as Record<string, unknown>)[`n${i}`] = record(`n${i}`);
                else if (what === 1 && ids.length > 5) delete live.persons[id as PersonId];
                else if (what === 2) { const person = p(live, id); delete live.persons[id as PersonId]; live.persons[id as PersonId] = person; }
                else if (what === 3) { const { firstName, ...rest } = p(live, id); live.persons[id as PersonId] = { ...rest, firstName } as never; }
                else p(live, id).childIds.push(`c${i}` as PersonId);
                UndoManager.push({ data: before, description: `${i}` });
            } else {
                const undo = what < 7;
                const step = undo ? UndoManager.undo(cloneTreeData(live)) : UndoManager.redo(cloneTreeData(live));
                const expected = (undo ? back : forth).pop();
                expect(step ? JSON.stringify(step.data) : undefined).toBe(expected);
                if (!step) continue;
                (undo ? forth : back).push(JSON.stringify(live));
                live = cloneTreeData(step.data);
            }
        }
    });

    it('one person changed: only that person is another object, and the open tree\'s objects are never held', () => {
        const live = tree(5);
        for (let i = 0; i < 3; i++) {
            const before = cloneTreeData(live);
            p(live, 'p1').firstName = `Jiný ${i}`;
            UndoManager.push({ data: before, description: 'x' });
        }
        // Taken back one by one: patchTree of the tests hands out copies (helpers/undo-frozen.mjs).
        const [c, b, a] = [1, 2, 3].map(() => UndoManager.undo(cloneTreeData(live))!.data);
        for (const id of ['p0', 'p2', 'p3', 'p4']) {
            expect(p(b!, id)).toBe(p(a!, id));
            expect(p(c!, id)).toBe(p(a!, id));
            expect(p(a!, id)).not.toBe(p(live, id));
        }
        expect(p(a!, 'p1').firstName).toBe('Bořek');
        expect(p(b!, 'p1').firstName).toBe('Jiný 0');
        expect(p(c!, 'p1').firstName).toBe('Jiný 1');
        expect(c!.partnerships).toBe(a!.partnerships);
    });

    it('images that came go only into the states after the load began, never into an older one through a shared person', () => {
        const live = tree(4);
        const edit = (name: string): void => {
            const before = cloneTreeData(live);
            p(live, 'p1').firstName = name;
            UndoManager.push({ data: before, description: name });
        };
        edit('a');
        edit('b');
        const since = UndoManager.historyStamp();
        edit('c');
        edit('d');
        UndoManager.undo(cloneTreeData(live));
        UndoManager.patchHistory(since, d => { p(d, 'p0').photo = 'came'; });
        expect(held().map(d => p(d, 'p0').photo)).toEqual(['idb:p0', 'idb:p0', 'came', 'came']);
    });
});
