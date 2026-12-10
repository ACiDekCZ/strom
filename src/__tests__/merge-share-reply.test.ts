/**
 * A relative's reply to a share of the tree, merged back (1210):
 * - C5: the reply's people of the tree's ids are the tree's people, also the
 *   living the share protected (they come back as initials): joined, never
 *   "maybe the same" or new.
 * Invented persons only.
 */

import { describe, it, expect } from 'vitest';
import { findMatches } from '../merge/matching.js';
import { AUTO_CONFIRM_SCORE } from '../merge/executor.js';
import { applyOutputPrivacy } from '../privacy.js';
import type { Person, PersonId, StromData } from '../types.js';

const YEAR = 2026;

function person(id: string, first: string, last: string, o: Partial<Person> = {}): Person {
    return {
        id: id as PersonId, firstName: first, lastName: last, gender: 'male', isPlaceholder: false,
        partnerships: [], parentIds: [], childIds: [], ...o,
    };
}

function parentOf(data: StromData, parent: string, child: string): void {
    data.persons[parent as PersonId].childIds.push(child as PersonId);
    data.persons[child as PersonId].parentIds.push(parent as PersonId);
}

/** The owner's tree: Otakar (died 2004), his living son Radim and grandchildren Petra and Ondřej. */
function ownerTree(): StromData {
    const data: StromData = { persons: {}, partnerships: {} };
    for (const p of [
        person('otakar', 'Otakar', 'Klenovec', { birthDate: '1931-05-14', deathDate: '2004-02-01' }),
        person('radim', 'Radim', 'Klenovec', { birthDate: '1958-06-12', birthPlace: 'Tábor' }),
        person('petra', 'Petra', 'Klenovcová', { gender: 'female', birthDate: '1985-01-20' }),
        person('ondrej', 'Ondřej', 'Klenovec', { birthDate: '1988-07-07' }),
    ]) data.persons[p.id] = p;
    parentOf(data, 'otakar', 'radim');
    parentOf(data, 'radim', 'petra');
    parentOf(data, 'radim', 'ondrej');
    return data;
}

/** The share (Initials) as the relative has it, with Otakar's sister Jaroslava added there. */
function replyOf(tree: StromData): StromData {
    const reply = applyOutputPrivacy(tree, 'initials', YEAR, { shared: true });
    reply.persons['jaroslava' as PersonId] = person('jaroslava', 'Jaroslava', 'Klenovcová', { gender: 'female', birthDate: '1936-02-11', deathDate: '2015-06-01' });
    return reply;
}

describe('C5: a reply pairs the tree\'s people by their ids', () => {
    it('the protected living come back as initials', () => {
        const reply = replyOf(ownerTree());
        expect(reply.persons['radim' as PersonId]).toMatchObject({ firstName: 'R.', lastName: 'K.', birthDate: '1958' });
    });

    it('with sameIds every person of the tree is joined, the relative\'s addition is new', () => {
        const tree = ownerTree();
        const matches = findMatches(tree, replyOf(tree), { sameIds: true });
        const byId = new Map(matches.map(m => [m.incomingId as string, m]));
        for (const id of ['otakar', 'radim', 'petra', 'ondrej']) {
            const m = byId.get(id);
            expect(m?.existingId).toBe(id);
            expect(m!.score).toBeGreaterThanOrEqual(AUTO_CONFIRM_SCORE);
            expect(m!.reasons).toEqual(['shared_tree']);
        }
        expect(byId.has('jaroslava')).toBe(false);
    });

    it('without it (another import) the protected living are not joined by their initials', () => {
        const tree = ownerTree();
        const matches = findMatches(tree, replyOf(tree));
        const joined = matches.filter(m => m.score >= AUTO_CONFIRM_SCORE).map(m => m.incomingId as string);
        expect(joined).not.toContain('petra');
        expect(joined).not.toContain('ondrej');
    });

    it('a person of the same id but another sex is not paired by the id', () => {
        const tree = ownerTree();
        const reply = replyOf(tree);
        reply.persons['ondrej' as PersonId].gender = 'female';
        const m = findMatches(tree, reply, { sameIds: true }).find(x => x.incomingId === 'ondrej');
        expect(m?.reasons ?? []).not.toContain('shared_tree');
    });
});
