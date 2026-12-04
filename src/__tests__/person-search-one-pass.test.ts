/**
 * The person search scores the tree's people in one pass (K1.5 of the beta
 * 3.36.0-beta.3 check): the tree's surname rules are worked out once per
 * search, not once per scored person. Before, every scored person counted the
 * tree's people again (Object.keys of all persons), so a keystroke grew with
 * the square of the tree: 11-18 s at 20 000 people. Counted without a clock:
 * how many times the search lists the tree's people.
 */

import { describe, it, expect } from 'vitest';
import { syntheticTree } from './helpers/synthetic-tree.js';
import { filterAndSort } from '../person-picker.js';
import { Person, PersonId, StromData } from '../types.js';
import { setLanguage } from '../strings.js';

describe('person search: one pass over the tree', () => {
    it('lists the tree\'s people a few times per search, not once per person', () => {
        setLanguage('en');
        const { data } = syntheticTree({ persons: 400, founders: 20 });
        let listed = 0;
        const persons = new Proxy(data.persons, {
            ownKeys(target) { listed++; return Reflect.ownKeys(target); },
        }) as Record<PersonId, Person>;
        const counted: StromData = { ...data, persons };
        const all = Object.values(data.persons).filter(p => !p.isPlaceholder);
        listed = 0;
        // A query in no name: every person reaches the surname forms (the costly path).
        expect(filterAndSort('qwx', all, counted, true)).toEqual([]);
        expect(all.length).toBeGreaterThan(300);
        expect(listed).toBeLessThanOrEqual(4);
    });
});
