/**
 * A made-up tree of thousands: every couple has children, some of them marry
 * a cousin or someone a generation away, some marry twice. The same tree for
 * the same numbers.
 */

import { PartnershipId, Person, PersonId, StromData } from '../../../types.js';

export function largeTree(generations: number, childrenPerCouple: number, seed = 11): { data: StromData; root: PersonId } {
    let state = seed;
    const next = (): number => (state = (state * 16807) % 2147483647) / 2147483647;
    const data = { persons: {}, partnerships: {} } as unknown as StromData;
    let count = 0;
    const person = (gender: 'male' | 'female', year: number): Person => {
        const id = `p${String(count++).padStart(6, '0')}` as PersonId;
        return data.persons[id] = {
            id, firstName: `N${count}`, lastName: 'Xaverin', gender, isPlaceholder: false,
            partnerships: [], parentIds: [], childIds: [], birthDate: String(year)
        } as Person;
    };
    const marry = (a: Person, b: Person, children: number, year: number): Person[] => {
        const id = `u_${a.id}_${b.id}` as PartnershipId;
        const born = Array.from({ length: children }, (_, i) => person(next() < 0.5 ? 'male' : 'female', year + i));
        data.partnerships[id] = {
            id, person1Id: a.id, person2Id: b.id, childIds: born.map(c => c.id), status: 'married', startDate: String(year - 1)
        } as StromData['partnerships'][PartnershipId];
        for (const p of [a, b]) {
            p.partnerships.push(id);
            p.childIds.push(...born.map(c => c.id));
        }
        for (const c of born) c.parentIds.push(a.id, b.id);
        return born;
    };
    const root = person('male', 1500);
    let row = marry(root, person('female', 1502), childrenPerCouple, 1530);
    /** Single ones of the row above, for a marriage across generations. */
    let older: Person[] = [];
    for (let gen = 2; gen < generations; gen++) {
        const year = 1500 + gen * 30, born: Person[] = [], single: Person[] = [];
        for (const [i, p] of row.entries()) {
            if (p.partnerships.length > 0) continue;
            const luck = next();
            const free = (q: Person | undefined): q is Person => !!q && q.partnerships.length === 0 && q.gender !== p.gender
                && q.parentIds[0] !== p.parentIds[0] && !p.parentIds.includes(q.id);
            const cousin = row[(i + 1 + Math.floor(next() * row.length)) % row.length], elder = older[Math.floor(next() * older.length)];
            if (luck < 0.3) { single.push(p); continue; }
            const partner = luck < 0.36 && free(cousin) ? cousin : luck < 0.37 && free(elder) ? elder
                : person(p.gender === 'male' ? 'female' : 'male', year - 30);
            born.push(...marry(p, partner, Math.round(next() * 2 * childrenPerCouple), year));
            if (luck > 0.96) born.push(...marry(p, person(p.gender === 'male' ? 'female' : 'male', year - 25), 2, year + 15));
        }
        older = single;
        row = born;
    }
    return { data, root: root.id };
}
