/**
 * Under "Initials + birth year" a union of two protected living people keeps
 * no year (spec 166 B3, Milan 4 Dec 2026): it would date them both, in every
 * output built over the protected tree (book, family pages, Gift, person page,
 * exports). A union with a deceased partner keeps its year as before. All
 * people are invented.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { applyLivingPrivacy } from '../privacy.js';
import { buildPersonPageBody, preparePersonPageData, PERSON_PAGE_ALL_GROUPS, type PersonPageOptions } from '../person-page.js';
import type { Gender, Partnership, PartnershipId, Person, PersonId, StromData } from '../types.js';

const NOW = new Date(2026, 11, 4, 14, 0, 0);

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

function p(id: string, first: string, last: string, gender: Gender, o: Partial<Person> = {}): Person {
    return {
        id: id as PersonId, firstName: first, lastName: last, gender, isPlaceholder: false,
        parentIds: [], childIds: [], partnerships: [], ...o,
    } as Person;
}

/**
 * Ottokar Wendrich (1920–1990) and Amalfrida (1924–2001); their living son
 * Wendelin married the living Hiltrud in 1980, their living daughter Gerlinde
 * married Bertram (1950–2010) in 1979.
 */
function tree(): StromData {
    const u = (id: string, a: string, b: string, startDate: string): Partnership => ({
        id: id as PartnershipId, person1Id: a as PersonId, person2Id: b as PersonId, status: 'married', startDate,
        startPlace: 'Kranzbach', childIds: [],
    } as Partnership);
    const persons = [
        p('ottokar', 'Ottokar', 'Wendrich', 'male', { birthDate: '1920', deathDate: '1990', partnerships: ['u0' as PartnershipId],
            childIds: ['wendelin', 'gerlinde'] as PersonId[] }),
        p('amalfrida', 'Amalfrida', 'Wendrich', 'female', { birthDate: '1924', deathDate: '2001', partnerships: ['u0' as PartnershipId],
            childIds: ['wendelin', 'gerlinde'] as PersonId[] }),
        p('wendelin', 'Wendelin', 'Wendrich', 'male', { birthDate: '1955-02-03', parentIds: ['ottokar', 'amalfrida'] as PersonId[],
            partnerships: ['u1' as PartnershipId] }),
        p('hiltrud', 'Hiltrud', 'Quendelbach', 'female', { birthDate: '1957', partnerships: ['u1' as PartnershipId] }),
        p('gerlinde', 'Gerlinde', 'Wendrich', 'female', { birthDate: '1958', parentIds: ['ottokar', 'amalfrida'] as PersonId[],
            partnerships: ['u2' as PartnershipId] }),
        p('bertram', 'Bertram', 'Kolbinger', 'male', { birthDate: '1950', deathDate: '2010', partnerships: ['u2' as PartnershipId] }),
    ];
    const unions = [
        { ...u('u0', 'ottokar', 'amalfrida', '1950'), childIds: ['wendelin', 'gerlinde'] as PersonId[] },
        u('u1', 'wendelin', 'hiltrud', '1980-06-14'),
        u('u2', 'bertram', 'gerlinde', '1979'),
    ];
    return {
        persons: Object.fromEntries(persons.map(x => [x.id, x])),
        partnerships: Object.fromEntries(unions.map(x => [x.id, x])),
    } as StromData;
}

describe('Initials: no year of a union of two protected living people (spec 166 B3)', () => {
    it('the protected tree: the couple of two living without a year, with a deceased partner the year stays', () => {
        const out = applyLivingPrivacy(tree(), 'initials', 2026);
        const pu = (id: string) => out.partnerships[id as PartnershipId];
        expect(pu('u1').startDate).toBeUndefined();
        expect(pu('u1').startPlace).toBeUndefined();
        expect(pu('u2').startDate).toBe('1979');
        expect(pu('u0').startDate).toBe('1950');
        // The birth year the mode is named after stays.
        expect(out.persons['wendelin' as PersonId].birthDate).toBe('1955');
        expect(out.persons['hiltrud' as PersonId].firstName).toBe('H.');
    });

    it('a living partner shown in full (a gift\'s household): the year stays', () => {
        const out = applyLivingPrivacy(tree(), 'initials', 2026, { fullIds: ['wendelin'] });
        expect(out.partnerships['u1' as PartnershipId].startDate).toBe('1980');
    });

    it('the deceased father\'s chronology: the son\'s wedding year not shown, the daughter\'s is', () => {
        const op: PersonPageOptions = {
            personId: 'ottokar' as PersonId, lang: 'de', mode: 'file', links: 'app', groups: { ...PERSON_PAGE_ALL_GROUPS },
            privacy: 'initials', toggles: { history: false, childEvents: true }, research: false, now: NOW,
        };
        const html = buildPersonPageBody(preparePersonPageData(tree(), op), op);
        expect(html).not.toContain('osa-1980');
        expect(html).not.toMatch(/<span class="pp-y">1980<\/span>/);
        expect(html).toContain('osa-1979');
        expect(html).toMatch(/<span class="pp-y">1979<\/span>/);
    });
});
