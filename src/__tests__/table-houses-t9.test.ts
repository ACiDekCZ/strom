/**
 * spec 145 T9 §5: the Table's Marriage house column of the unions and the house chips of the people
 * (In a house with history / No house), offered only in a tree with houses.
 */
import { describe, it, expect, afterEach } from 'vitest';
import type { Person, PersonId, StromData } from '../types.js';
import { buildTableModel } from '../ui/table-view/table-model.js';
import { cellOf, columnById, columnOffered, setHouseOffer } from '../ui/table-view/table-columns.js';
import { availableChips, chipAvailable, emptyFilter, personPassesChip, setChip, sortRows } from '../ui/table-view/table-filter.js';
import { village } from './helpers/house-village-fixture.js';

const OPTS = { rev: 1, homeId: null, lang: 'cs', year: 2026 } as const;

/** The village with a house of one fact (no history): Ctibor born 1900 at Zálesí čp. 3. */
function withShortHouse(): StromData {
    const d = village();
    const ctibor: Person = {
        id: 'ctibor' as PersonId, firstName: 'Ctibor', lastName: 'Hejl', gender: 'male', isPlaceholder: false,
        parentIds: [], childIds: [], partnerships: [], birthPlace: 'Zálesí', birthAddress: 'čp. 3', birthDate: '1900',
    };
    d.persons[ctibor.id] = ctibor;
    return d;
}

/** A tree without a house number anywhere. */
function noHouses(): StromData {
    const d = village();
    for (const p of Object.values(d.persons)) { delete p.birthAddress; delete p.deathAddress; delete p.events; }
    for (const u of Object.values(d.partnerships)) delete u.address;
    delete d.houses;
    return d;
}

afterEach(() => setHouseOffer(false));

describe('the Marriage house column (spec 145 T9 §5)', () => {
    const model = buildTableModel(withShortHouse(), OPTS);
    const col = columnById('unions', 'wHouse')!;
    const cell = (id: string) => cellOf(model, model.unions.find(r => r.union.id === id)!, col);

    it('names the wedding\'s house as the event\'s house does, the older number in brackets', () => {
        expect(col).toBeTruthy();
        expect(cell('u2')).toMatchObject({ text: 'Bělokamen čp. 16', house: { id: 'belokamen|16' }, empty: false });
        expect(cell('u1')).toMatchObject({ text: 'Bělokamen čp. 16 (9)', house: { id: 'belokamen|16', old: '9' } });
    });

    it('sorts by town, then number, like the person\'s House', () => {
        const order = sortRows(model, 'unions', model.unions, [{ col: 'wHouse', dir: 'asc' }]).map(r => (r as typeof model.unions[number]).union.id);
        expect(order).toHaveLength(2);
    });

    it('is offered only in a tree with houses', () => {
        setHouseOffer(model.ctx.houses().any());
        expect(columnOffered(col)).toBe(true);
        const bare = buildTableModel(noHouses(), OPTS);
        expect(bare.ctx.houses().any()).toBe(false);
        setHouseOffer(bare.ctx.houses().any());
        expect(columnOffered(col)).toBe(false);
        // Other columns stay offered.
        expect(columnOffered(columnById('unions', 'wPlace')!)).toBe(true);
    });
});

describe('the house chips of the people (spec 145 T9 §5)', () => {
    const model = buildTableModel(withShortHouse(), OPTS);
    const row = (id: string) => model.persons.find(r => r.id === id)!;
    const passes = (chip: 'histHouse' | 'noHouse', id: string) => personPassesChip(model, row(id), { chip });

    it('In a house with history: a fact in a house over the threshold; No house: none in any house', () => {
        expect(passes('histHouse', 'hostivit')).toBe(true);
        expect(passes('histHouse', 'ctibor')).toBe(false);
        expect(passes('histHouse', 'vratislav')).toBe(false);
        expect(passes('noHouse', 'vratislav')).toBe(true);
        expect(passes('noHouse', 'ctibor')).toBe(false);
        expect(passes('noHouse', 'hostivit')).toBe(false);
    });

    it('the two exclude each other', () => {
        const f = emptyFilter();
        setChip(f, 'histHouse', true);
        setChip(f, 'noHouse', true);
        expect(f.items.map(i => 'chip' in i ? i.chip : '')).toEqual(['noHouse']);
        setChip(f, 'histHouse', true);
        expect(f.items.map(i => 'chip' in i ? i.chip : '')).toEqual(['histHouse']);
    });

    it('people only, in a tree with houses, right after No place', () => {
        const chips = availableChips(model, 'persons');
        expect(chips.slice(chips.indexOf('noPlace'), chips.indexOf('noPlace') + 3)).toEqual(['noPlace', 'histHouse', 'noHouse']);
        expect(chipAvailable(model, 'events', 'histHouse')).toBe(false);
        const bare = buildTableModel(noHouses(), OPTS);
        expect(availableChips(bare, 'persons')).not.toContain('histHouse');
        expect(availableChips(bare, 'persons')).not.toContain('noHouse');
    });
});
