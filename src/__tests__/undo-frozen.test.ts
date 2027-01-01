/**
 * The states to go back to are frozen in the tests (helpers/undo-frozen.mjs):
 * what an edit would change in them throws, in this file's app and in the
 * windows of the E3 tests, and Undo itself works as in the app.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { DataManager } from '../data.js';
import { UndoManager } from '../undo.js';
import type { StromData } from '../types.js';
import { FakeDisk } from './helpers/fake-disk.js';
import { openPage } from './helpers/app-page.js';
import { settle } from './helpers/e3-world.js';
import { withFrozenUndo } from './helpers/undo-frozen.mjs';

const born = { firstName: 'Bořek', lastName: 'Smyšlený', gender: 'male' } as never;

describe('the states Undo goes back to', () => {
    beforeEach(() => { DataManager.clearData(); });

    it('throw when anything in them is changed', () => {
        const person = DataManager.createPerson(born);
        DataManager.updatePerson(person.id, { birthPlace: 'Hájovna' } as never);
        const step = UndoManager.undo({ persons: {}, partnerships: {} } as unknown as StromData)!;
        const kept = step.data.persons[person.id];
        expect(() => { kept.firstName = 'Jiný'; }).toThrow(TypeError);
        expect(() => { kept.childIds.push(person.id); }).toThrow(TypeError);
        expect(() => { delete step.data.persons[person.id]; }).toThrow(TypeError);
    });

    it('take a change made in them on purpose, in a copy', () => {
        const person = DataManager.createPerson(born);
        DataManager.updatePerson(person.id, { birthPlace: 'Hájovna' } as never);
        UndoManager.patchHistory(-1, d => { if (d.persons[person.id]) d.persons[person.id].notes = 'dodatek'; });
        const step = UndoManager.undo({ persons: {}, partnerships: {} } as unknown as StromData)!;
        expect(step.data.persons[person.id].notes).toBe('dodatek');
        expect(Object.isFrozen(step.data.persons[person.id])).toBe(true);
    });

    it('are frozen in a window of the E3 tests too, and the tree that came back is not', async () => {
        const disk = new FakeDisk();
        const maker = await openPage(disk);
        const id = maker.trees.createTree('Vymyšlený');
        await settle(maker);
        maker.close();
        const page = await openPage(disk);
        await page.data.switchTree(id);
        const person = page.data.createPerson(born);
        page.data.beginBatch();
        const kept = (page.data as unknown as { pendingBefore: StromData }).pendingBefore;
        expect(() => { kept.persons[person.id].firstName = 'Jiný'; }).toThrow(/read only/);
        page.data.updatePerson(person.id, { birthPlace: 'Hájovna' } as never);
        page.data.commitBatch('úprava');
        page.data.undo();
        expect(page.data.getPerson(person.id)!.birthPlace).toBeUndefined();
        page.data.updatePerson(person.id, { birthPlace: 'Mlýn' } as never);
        expect(page.data.getPerson(person.id)!.birthPlace).toBe('Mlýn');
        await settle(page);
        page.close();
    });
});

it('a line of the app the freezing stands on that is gone is an error', () => {
    expect(() => withFrozenUndo('export const nothing = 1;', '/x/src/undo.ts')).toThrow(/undo-frozen/);
    expect(withFrozenUndo('same', '/x/src/clone.ts')).toBe('same');
});
