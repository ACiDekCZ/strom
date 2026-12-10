import { describe, it, expect } from 'vitest';
import { eventValueOffer } from '../events.js';
import { StromData } from '../types.js';

const person = (id: string, events: { type: string; note?: string }[]) =>
    ({ id, firstName: id, lastName: 'Lindqvist', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [],
        events: events.map((e, i) => ({ id: `${id}${i}`, ...e })) });

describe('the offer for a denomination', () => {
    it('the tree\'s values, most used first, then the common ones not among them', () => {
        const data = { persons: {
            a: person('a', [{ type: 'religion', note: 'Mennonite' }]),
            b: person('b', [{ type: 'religion', note: 'Moravian Church' }, { type: 'occupation', note: 'smith' }]),
            c: person('c', [{ type: 'religion', note: 'moravian church' }, { type: 'religion', note: 'Lutheran' }]),
            d: person('d', [{ type: 'religion', note: '  ' }, { type: 'religion', note: 'a note\nover two lines' }]),
        }, partnerships: {} } as unknown as StromData;
        expect(eventValueOffer(data, 'religion', ['Roman Catholic', 'Lutheran', 'Jewish']))
            .toEqual(['Moravian Church', 'Lutheran', 'Mennonite', 'Roman Catholic', 'Jewish']);
    });

    it('an empty tree: the common ones', () => {
        expect(eventValueOffer({ persons: {}, partnerships: {} } as unknown as StromData, 'religion', ['Roman Catholic']))
            .toEqual(['Roman Catholic']);
    });
});
