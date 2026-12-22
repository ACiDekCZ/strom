/**
 * Data version 33 (1222): the exhumation and the rows of a house linked to people. A tree of v32 reads unchanged,
 * one of v33 loses nothing, and neither does one a beta of 3.40.0 wrote under v32. Fictional data.
 */
import { describe, expect, it } from 'vitest';
import { migrateData } from '../data.js';
import { STROM_DATA_VERSION } from '../version.js';
import { HOUSE_ID, houseTree } from './helpers/house-book-fixture.js';
import type { HouseId, PersonId, StromData } from '../types.js';

const content = (d: StromData): Record<string, unknown> => ({ ...d, version: undefined });

describe('data version 33', () => {
    it('is in version 33', () => expect(STROM_DATA_VERSION).toBeGreaterThanOrEqual(33));

    it('a tree of v32 reads the same as under v33', () => {
        const v32 = JSON.parse(JSON.stringify({ ...migrateData(houseTree()), version: 32 })) as StromData;
        const before = structuredClone(v32);
        expect(content(migrateData(v32))).toEqual(content(before));
    });

    it('the exhumation and the links stay, under v32 (a beta of 3.40.0) as under v33', () => {
        for (const version of [32, 33]) {
            const tree = houseTree();
            const id = 'hostivit' as PersonId;
            tree.persons[id].events = [{ id: 'ev1', type: 'exhumation', date: '1951' }];
            tree.houses = { ...tree.houses, [HOUSE_ID as HouseId]: { ...tree.houses?.[HOUSE_ID as HouseId], links: { r1: { person: id, relation: 'none' } } } };
            const back = migrateData(JSON.parse(JSON.stringify({ ...tree, version })));
            expect(back.persons[id].events).toEqual([{ id: 'ev1', type: 'exhumation', date: '1951' }]);
            expect(back.houses?.[HOUSE_ID as HouseId]?.links).toEqual({ r1: { person: id, relation: 'none' } });
        }
    });
});
