/**
 * What the relationship dialog says of two persons (src/ui/kinship-ui.ts):
 * the relation both ways ("B is, relative to A: …" and "A is, relative to
 * B: …"), and the two names, told apart by their years when they are the
 * same (a grandfather and the grandson named after him).
 */

import { StromData, PersonId, Person } from './types.js';
import { findRelationship, KinshipResult } from './kinship.js';
import { shownName } from './person-name.js';
import { yearOf } from './dates.js';

/** The relation of B to A (`forward`, its path the one to highlight) and of A to B (`back`). */
export interface KinshipBothWays {
    forward: KinshipResult;
    back: KinshipResult | null;
}

/** The relation both ways; null when the persons are not related. */
export function kinshipBothWays(data: StromData, aId: PersonId, bId: PersonId): KinshipBothWays | null {
    const forward = findRelationship(data, aId, bId);
    if (!forward) return null;
    return { forward, back: findRelationship(data, bId, aId) };
}

/** "(*1950)" as the person search writes it, "(†1990)" without a birth year, '' without either. */
function yearsTag(person: Person): string {
    const birth = yearOf(person.birthDate);
    if (birth !== null) return `(*${birth})`;
    const death = yearOf(person.deathDate);
    return death !== null ? `(†${death})` : '';
}

/** A person's name in the dialog, with the years when `withYears`. */
function label(person: Person | undefined, withYears: boolean): string {
    if (!person) return '?';
    const name = shownName(person);
    const years = withYears ? yearsTag(person) : '';
    return years ? `${name} ${years}` : name;
}

/** The names of A and B for the dialog: the same shown name gets the years on both. */
export function kinshipNames(data: StromData, aId: PersonId, bId: PersonId): { a: string; b: string } {
    const a = data.persons[aId];
    const b = data.persons[bId];
    const same = !!a && !!b && shownName(a) === shownName(b);
    return { a: label(a, same), b: label(b, same) };
}

/** A's name above the picker: with the years when another person of the tree has the same shown name. */
export function kinshipFromName(data: StromData, aId: PersonId): string {
    const a = data.persons[aId];
    if (!a) return '?';
    const name = shownName(a);
    const namesake = Object.values(data.persons).some(p => p.id !== aId && !p.isPlaceholder && shownName(p) === name);
    return label(a, namesake);
}
