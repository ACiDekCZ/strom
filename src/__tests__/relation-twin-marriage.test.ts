/**
 * Spec 178 §3 (K2.2) and §4 (K3.2): the child a new one may be the twin of,
 * and the earlier marriages without an end Add partner asks about. Invented
 * families only (Ostrovid, Velhorn, Marbeck).
 */

import { describe, it, expect } from 'vitest';
import { twinSource, openMarriages } from '../ui/relation-prefill.js';
import type { Partnership, PartnershipId, PartnershipStatus, Person, PersonId, StromData } from '../types.js';
import { toPersonId } from '../ids.js';

interface P { id: string; first: string; birth?: string; death?: string; placeholder?: boolean }
interface U { a: string; b: string; status?: PartnershipStatus; end?: string }

function tree(people: P[], unions: U[] = [], children: [string, string | null, string][] = []): StromData {
    const persons: Record<PersonId, Person> = {};
    for (const p of people) {
        persons[toPersonId(p.id)] = {
            id: toPersonId(p.id), firstName: p.first, lastName: 'Ostrovid', gender: 'unknown',
            isPlaceholder: !!p.placeholder, partnerships: [], parentIds: [], childIds: [],
            ...(p.birth ? { birthDate: p.birth } : {}), ...(p.death ? { deathDate: p.death } : {}),
        } as Person;
    }
    const partnerships: Record<PartnershipId, Partnership> = {};
    unions.forEach(({ a, b, status, end }, i) => {
        const id = `u${i}` as PartnershipId;
        partnerships[id] = {
            id, person1Id: toPersonId(a), person2Id: toPersonId(b), status: status ?? 'married', childIds: [],
            ...(end ? { endDate: end } : {}),
        } as unknown as Partnership;
        persons[toPersonId(a)].partnerships.push(id);
        persons[toPersonId(b)].partnerships.push(id);
    });
    for (const [a, b, c] of children) {
        for (const parent of [a, b]) {
            if (!parent) continue;
            persons[toPersonId(parent)].childIds.push(toPersonId(c));
            persons[toPersonId(c)].parentIds.push(toPersonId(parent));
        }
    }
    return { persons, partnerships } as StromData;
}

const id = (s: string): PersonId => toPersonId(s);

describe('twin source (Add child)', () => {
    const data = tree(
        [
            { id: 'lumir', first: 'Lumír' }, { id: 'radoslava', first: 'Radoslava' }, { id: 'velhorn', first: 'Vojmír' },
            { id: 'c1', first: 'Zbyhněv', birth: '1880-03-02' }, { id: 'c2', first: 'Dobroslav', birth: '1882-04-03' },
            { id: 'c3', first: 'Hostivít' }, { id: 'c4', first: 'Vojmíra', birth: '1890' },
        ],
        [{ a: 'lumir', b: 'radoslava' }, { a: 'lumir', b: 'velhorn' }],
        [['lumir', 'radoslava', 'c1'], ['lumir', 'radoslava', 'c2'], ['lumir', 'radoslava', 'c3'], ['lumir', 'velhorn', 'c4']],
    );

    it("is the couple's child with the latest birth date", () => {
        const ctx = { personId: id('lumir'), relationType: 'child' as const, otherParentId: id('radoslava') };
        expect(twinSource(data, ctx, [])?.firstName).toBe('Dobroslav');
    });

    it('is the last child added in this open, even without a date', () => {
        const ctx = { personId: id('lumir'), relationType: 'child' as const, otherParentId: id('radoslava') };
        expect(twinSource(data, ctx, [id('c1'), id('c3')])?.firstName).toBe('Hostivít');
    });

    it('is of the chosen couple only', () => {
        const ctx = { personId: id('lumir'), relationType: 'child' as const, otherParentId: id('velhorn') };
        expect(twinSource(data, ctx, [id('c3')])?.firstName).toBe('Vojmíra');
    });

    it('with a new unknown other parent, only one added in this open; none for a sibling', () => {
        const unknown = { personId: id('lumir'), relationType: 'child' as const };
        expect(twinSource(data, unknown, [])).toBeNull();
        expect(twinSource(data, unknown, [id('c1')])?.firstName).toBe('Zbyhněv');
        expect(twinSource(data, { personId: id('c1'), relationType: 'sibling' }, [])).toBeNull();
    });
});

describe('open marriages (Add partner)', () => {
    it('lists the marriages without an end, in the order of unions; not ended, divorced, partners or a "?"', () => {
        const data = tree(
            [
                { id: 'lumir', first: 'Lumír' }, { id: 'a', first: 'Radoslava', death: '1884' }, { id: 'b', first: 'Vojmír' },
                { id: 'c', first: 'Vojmíra' }, { id: 'd', first: 'Dobroslav' }, { id: 'e', first: 'Hostivít' },
                { id: 'q', first: '?', placeholder: true },
            ],
            [
                { a: 'lumir', b: 'a' }, { a: 'b', b: 'lumir' }, { a: 'lumir', b: 'c', status: 'divorced' },
                { a: 'lumir', b: 'd', end: '1900' }, { a: 'lumir', b: 'e', status: 'partners' }, { a: 'lumir', b: 'q' },
            ],
        );
        expect(openMarriages(data, id('lumir')).map(m => m.partner.firstName)).toEqual(['Radoslava', 'Vojmír']);
        expect(openMarriages(data, id('a')).map(m => m.partner.firstName)).toEqual(['Lumír']);
        expect(openMarriages(data, id('nobody'))).toEqual([]);
    });
});
