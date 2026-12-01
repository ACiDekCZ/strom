/**
 * "Leave out the living" (spec 151 P2, story 4): the living are not in a file
 * at all — no record, no link, the deceased's couples whole, a couple of the
 * living only gone — and a drawing keeps them as blank stand-ins. Judged by
 * the rule of K1.1, over the table of cases shared with strom-research and
 * over a small family of every kind of couple.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
    applyLivingPrivacy, applyOutputPrivacy, parsePrivacyFileMode, privacyFileMode, protectedPersonIds, readPrivacyMark, textPrivacyMode,
} from '../privacy.js';
import { convertToStrom, parseGedcom } from '../ged-parser.js';
import { exportToGedcom } from '../ged-exporter.js';
import { validateTreeData } from '../validation.js';
import type { Partnership, PartnershipId, Person, PersonId, StromData } from '../types.js';

const YEAR = 2026;

function person(id: string, firstName: string, over: Partial<Person> = {}): Person {
    return {
        id: id as PersonId, firstName, lastName: 'Lindqvist', gender: 'male', isPlaceholder: false,
        partnerships: [], parentIds: [], childIds: [], ...over,
    };
}

/**
 * A family of every kind of couple (fictional):
 * - u1 Otto † 1950 × Greta † 1960 — both deceased; children Karl † 1990 and Ida (living)
 * - u2 Karl † 1990 × Vera (living) — a deceased with a living partner; child Hugo † 1975 (died young)
 * - u3 Ida × Sven — both living; child Mia (living)
 * - u4 Karl † 1990 × Lotte (living) — a deceased with a living partner, no children
 * - u5 Sven × "?" — a living person and a stand-in
 */
function family(): StromData {
    const P: Record<string, Person> = {
        otto: person('otto', 'Otto', { birthDate: '1880', deathDate: '1950', sourceIds: ['s1'] }),
        greta: person('greta', 'Greta', { gender: 'female', birthDate: '1885', deathDate: '1960' }),
        karl: person('karl', 'Karl', { birthDate: '1920', deathDate: '1990' }),
        ida: person('ida', 'Ida', { gender: 'female', birthDate: '1950', sourceIds: ['s2'] }),
        vera: person('vera', 'Vera', { gender: 'female', birthDate: '1935' }),
        hugo: person('hugo', 'Hugo', { birthDate: '1960', deathDate: '1975' }),
        sven: person('sven', 'Sven', { birthDate: '1948' }),
        mia: person('mia', 'Mia', { gender: 'female', birthDate: '1980' }),
        lotte: person('lotte', 'Lotte', { gender: 'female', birthDate: '1940' }),
        ph: person('ph', '?', { gender: 'female', isPlaceholder: true, lastName: '' }),
    };
    const U: Record<string, Partnership> = {};
    const couple = (id: string, a: string, b: string, kids: string[], over: Partial<Partnership> = {}) => {
        U[id] = { id: id as PartnershipId, person1Id: a as PersonId, person2Id: b as PersonId, childIds: kids as PersonId[], status: 'married', ...over };
        P[a].partnerships.push(id as PartnershipId);
        P[b].partnerships.push(id as PartnershipId);
        for (const k of kids) {
            P[k].parentIds.push(a as PersonId, b as PersonId);
            P[a].childIds.push(k as PersonId);
            P[b].childIds.push(k as PersonId);
        }
    };
    couple('u1', 'otto', 'greta', ['karl', 'ida'], { startDate: '1915', sourceIds: ['s1'] });
    couple('u2', 'karl', 'vera', ['hugo'], { startDate: '1958' });
    couple('u3', 'sven', 'ida', ['mia'], { startDate: '1975' });
    couple('u4', 'karl', 'lotte', [], { startDate: '1985' });
    couple('u5', 'sven', 'ph', []);
    return {
        version: 28,
        persons: P as StromData['persons'],
        partnerships: U as StromData['partnerships'],
        sources: { s1: { id: 's1', title: 'Parish register 1915' }, s2: { id: 's2', title: 'Ida’s school report' } } as unknown as StromData['sources'],
        defaultPersonId: 'mia' as PersonId,
    } as StromData;
}

describe('"Leave out the living" in a file (spec 151 P2, story 4)', () => {
    beforeAll(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-06-15T12:00:00Z')); });
    afterAll(() => { vi.useRealTimers(); });

    it('the mode: fifth, its file name "omit" read back, texts name the living as "Hide names" does', () => {
        expect(privacyFileMode('omit')).toBe('omit');
        expect(parsePrivacyFileMode('omit')).toBe('omit');
        expect(parsePrivacyFileMode('OMIT ')).toBe('omit');
        expect(textPrivacyMode('omit')).toBe('anonymous');
        expect(textPrivacyMode('initials')).toBe('initials');
    });

    it('no record of the living and no link to them; the deceased whole with their sources', () => {
        const data = family();
        expect(new Set(protectedPersonIds(data, YEAR))).toEqual(new Set(['ida', 'vera', 'sven', 'mia', 'lotte']));
        const out = applyOutputPrivacy(data, 'omit', YEAR);
        const real = Object.values(out.persons).filter(p => !p.isPlaceholder).map(p => p.id).sort();
        expect(real).toEqual(['greta', 'hugo', 'karl', 'otto']);
        const text = JSON.stringify(out);
        for (const name of ['Ida', 'Vera', 'Sven', 'Mia', 'Lotte', '"ida"', '"vera"', '"sven"', '"mia"', '"lotte"', 'school report']) {
            expect(text, name).not.toContain(name);
        }
        // The deceased couple whole, its sources kept (K1.4); only the living child gone.
        expect(out.partnerships['u1' as PartnershipId].childIds).toEqual(['karl']);
        expect(out.partnerships['u1' as PartnershipId].startDate).toBe('1915');
        expect(out.persons['otto' as PersonId].sourceIds).toEqual(['s1']);
        expect(Object.keys(out.sources ?? {})).toEqual(['s1']);
        // The couple of the living (u3) and the living's own "?" (u5) gone; a couple of a deceased without children with a living partner (u4) gone.
        expect(Object.keys(out.partnerships).sort()).toEqual(['u1', 'u2']);
        // A deceased child of a living parent keeps one family: a "?" in the living parent's place.
        const u2 = out.partnerships['u2' as PartnershipId];
        expect(u2.person1Id).toBe('karl');
        const stand = out.persons[u2.person2Id];
        expect(stand.isPlaceholder).toBe(true);
        expect(stand.firstName).toBe('?');
        expect(u2.childIds).toEqual(['hugo']);
        expect(out.persons['hugo' as PersonId].parentIds.sort()).toEqual(['karl', u2.person2Id].sort());
        expect(out.persons['karl' as PersonId].partnerships).toEqual(['u2']);
        expect(out.persons['karl' as PersonId].partnerships.length + 0).toBe(1);
        expect(out.persons['karl' as PersonId].childIds).toEqual(['hugo']);
        expect(out.persons['otto' as PersonId].childIds).toEqual(['karl']);
        // The marriage date of a couple with a living partner went with it (the "?" family keeps no details).
        expect(u2.startDate).toBeUndefined();
        // The focus was a living person: the file opens on its first person instead.
        expect(out.defaultPersonId).toBeUndefined();
        // The mark says the mode and how many it leaves out.
        expect(readPrivacyMark(out)).toEqual({ mode: 'omit', living: 5 });
        expect((out as { privacy?: unknown }).privacy).toEqual({ mode: 'omit', living: 5 });
        expect(validateTreeData(out).valid).toBe(true);
    });

    it('a drawing keeps the living as blank stand-ins named "Living person" (omitAsBlank)', () => {
        const data = family();
        const out = applyLivingPrivacy(data, 'omit', YEAR, { keepDeceasedSources: true, omitAsBlank: true });
        expect(Object.keys(out.persons).sort()).toEqual(Object.keys(data.persons).sort());
        for (const id of ['ida', 'vera', 'sven', 'mia', 'lotte'] as PersonId[]) {
            const p = out.persons[id];
            expect(p.firstName).toBe('Living person');
            expect(p.lastName).toBe('');
            expect(p.birthDate).toBeUndefined();
            expect(p.sourceIds).toBeUndefined();
        }
        expect(out.partnerships['u3' as PartnershipId].startDate).toBeUndefined();
        expect(out.persons['otto' as PersonId].firstName).toBe('Otto');
    });

    it('a tree without the living: nothing changes; a tree of the living only: an empty tree', () => {
        const dead = family();
        for (const p of Object.values(dead.persons)) if (!p.isPlaceholder) p.isDeceased = true;
        const out = applyOutputPrivacy(dead, 'omit', YEAR);
        expect(Object.keys(out.persons).length).toBe(Object.keys(dead.persons).length);
        expect(readPrivacyMark(out)).toBeNull();
        const living = family();
        for (const p of Object.values(living.persons)) if (!p.isPlaceholder) p.isDeceased = false;
        const none = applyOutputPrivacy(living, 'omit', YEAR);
        expect(Object.keys(none.persons)).toEqual([]);
        expect(Object.keys(none.partnerships)).toEqual([]);
    });

    it('GEDCOM without the living imports back without a "?" or a family more', () => {
        const out = applyOutputPrivacy(family(), 'omit', YEAR);
        const ged = exportToGedcom(out, 'Lindqvist', { privacy: { mode: 'omit', living: 5 } }).content;
        for (const name of ['Ida', 'Vera', 'Sven', 'Mia', 'Lotte']) expect(ged).not.toContain(name);
        const indi = ged.match(/^0 @[^@]+@ INDI$/gm) ?? [];
        const fam = ged.match(/^0 @[^@]+@ FAM$/gm) ?? [];
        expect(ged).toContain('1 _STROM_PRIVACY omit\n2 _LIVING 5');
        expect(indi).toHaveLength(4);
        expect(fam).toHaveLength(2);
        const back = convertToStrom(parseGedcom(ged)).data;
        const real = Object.values(back.persons).filter(p => !p.isPlaceholder).map(p => p.firstName).sort();
        expect(real).toEqual(['Greta', 'Hugo', 'Karl', 'Otto']);
        // The one "?" is the one the file has: Hugo's other parent; no family of only the living, no empty one.
        expect(Object.values(back.persons).filter(p => p.isPlaceholder)).toHaveLength(1);
        expect(Object.keys(back.partnerships)).toHaveLength(2);
        for (const u of Object.values(back.partnerships)) {
            const kept = [u.person1Id, u.person2Id].filter(id => !back.persons[id]?.isPlaceholder);
            expect(kept.length + u.childIds.length).toBeGreaterThan(1);
        }
    });
});
