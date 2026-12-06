/**
 * A made-up pedigree for the fan over "Ancestors of" (spec 169 §5): Mira
 * Quellmayerová (1990, living), her living parents Teodor and Vendula, every
 * ancestor known up to `full` generations, then the Quellmayer line alone up
 * to `deep`. Lines Quellmayer, Talvanen, Ostrovid, Pastinák, Kedluben,
 * Rebarbora, Kapusta; every name is made up.
 */

import { Partnership, PartnershipId, Person, PersonId, StromData } from '../../types.js';

const MOTHERS = ['Talvanen', 'Ostrovid', 'Pastinák', 'Kedluben', 'Rebarbora', 'Kapusta'];
const MEN = ['Vojtěch', 'Tomáš', 'Šimon', 'Pavel', 'Jindřich', 'Karel', 'Ignác', 'Prokop'];
const WOMEN = ['Ludmila', 'Anežka', 'Terezie', 'Klára', 'Zdenka', 'Barbora', 'Johana', 'Hedvika'];

export interface DeepAncestors { data: StromData; root: PersonId; father: PersonId; mother: PersonId }

/**
 * Mira Quellmayerová (1990, living) and her ancestors: every one known up to
 * `full` generations, then the Quellmayer line alone up to `deep`. Her
 * parents (1960, 1962) live too; everyone older has died.
 */
export function deepAncestorsTree(deep: number, full = 4, opts: { longNames?: boolean } = {}): DeepAncestors {
    const persons: Record<string, Person> = {};
    const partnerships: Record<string, Partnership> = {};
    let n = 0;
    let u = 0;
    const add = (first: string, last: string, gender: 'male' | 'female', born: number): PersonId => {
        const id = `q${++n}` as PersonId;
        const living = born >= 1955;
        persons[id] = {
            id, firstName: first, lastName: last, gender, isPlaceholder: false, parentIds: [], childIds: [], partnerships: [],
            birthDate: String(born), birthPlace: 'Lopuchov', ...(living ? {} : { deathDate: String(born + 70), deathPlace: 'Lopuchov' }),
        } as Person;
        return id;
    };
    const marry = (a: PersonId, b: PersonId | null, kid: PersonId): void => {
        const id = `qu${++u}` as PartnershipId;
        partnerships[id] = { id, person1Id: a, person2Id: (b ?? '') as PersonId, childIds: [kid], status: 'married' } as Partnership;
        persons[a].partnerships.push(id);
        persons[a].childIds.push(kid);
        persons[kid].parentIds.push(a);
        if (b) {
            persons[b].partnerships.push(id);
            persons[b].childIds.push(kid);
            persons[kid].parentIds.push(b);
        }
    };
    const root = add('Mira', 'Quellmayerová', 'female', 1990);
    let ring: { id: PersonId; surname: string }[] = [{ id: root, surname: 'Quellmayer' }];
    let father = '' as PersonId;
    let mother = '' as PersonId;
    for (let g = 1; g <= deep; g++) {
        const next: { id: PersonId; surname: string }[] = [];
        const born = 1990 - g * 30;
        ring.forEach((c, i) => {
            const f = add(MEN[(g + i) % MEN.length], c.surname, 'male', born);
            // Past the full generations only the Quellmayer line goes on (its father alone, without a wife).
            const m = g <= full ? add(WOMEN[(g + i) % WOMEN.length], `${MOTHERS[(g * 3 + i) % MOTHERS.length]}ová`, 'female', born + 2) : null;
            marry(f, m, c.id);
            if (g === 1) { father = f; mother = m!; }
            if (g < full || c.surname === 'Quellmayer') next.push({ id: f, surname: c.surname });
            if (m && g < full) next.push({ id: m, surname: MOTHERS[(g * 3 + i) % MOTHERS.length] });
        });
        ring = next;
    }
    // The living parents' first names are theirs alone (no ancestor shares them).
    persons[father].firstName = 'Teodor';
    persons[mother].firstName = 'Vendula';
    if (opts.longNames) {
        // About thirty characters: the centre and her father (spec 169 §6, §7).
        persons[root].firstName = 'Mira Evženie';
        persons[root].lastName = 'Quellmayer-Talvanenová';
        persons[father].firstName = 'Teodor Bonifác';
    }
    return { data: { persons, partnerships } as unknown as StromData, root, father, mother };
}
