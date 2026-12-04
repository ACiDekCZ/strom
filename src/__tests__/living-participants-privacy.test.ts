/**
 * A godparent or witness linked to a protected living person (spec 151,
 * finding O1 of the consistency review of 4 Dec 2026): the event of a
 * deceased person keeps the role, never the name the register gives them
 * (`EventParticipant.name`, kept beside `personId` by the link) nor what the
 * record says about them. Under "Leave out the living" the participant goes
 * altogether, so a GEDCOM never writes `_WITN <name>` for them. A participant
 * recorded by name only (not in the tree) is unchanged. Every output that
 * leaves the tree: JSON, saved HTML, Share (applyOutputPrivacy), Gift
 * (giftProtectedData) and GEDCOM (applyLivingPrivacy + exportToGedcom, as the
 * export dialog runs it). Invented data.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { applyLivingPrivacy, applyOutputPrivacy, type PrivacyMode } from '../privacy.js';
import { exportToGedcom } from '../ged-exporter.js';
import { defaultGiftPrivacy, giftProtectedData } from '../gift-tree.js';
import type { PersonId, StromData } from '../types.js';

const YEAR = 2026;
const REG_NAME = 'Magdalena Hiddenreg';
const REG_NOTE = 'neighbour, secretsmith';
const BY_NAME = 'Cornelius Oldwitness';

/**
 * - u_gp: Gustav † 1970 × Gerda † 1975; children Berta † 2005 and Wilma (living, b. 1935)
 * - u_old: Otto † 2000 × Berta † 2005, married 1958: witnesses Wilma (linked, with the register's name) and Cornelius (name only)
 * - Karl † 2020, their son: baptism 1960 with Wilma as godmother (linked)
 */
function tree(): StromData {
    const base = { isPlaceholder: false, partnerships: [] as string[], parentIds: [] as string[], childIds: [] as string[] };
    const linked = (id: string, role: 'witness' | 'godparent') => ({ id, role, personId: 'p_wil', name: REG_NAME, note: REG_NOTE });
    return {
        version: 28,
        persons: {
            p_gp: { ...base, id: 'p_gp', firstName: 'Gustav', lastName: 'Ashgrove', gender: 'male', birthDate: '1900', deathDate: '1970', partnerships: ['u_gp'], childIds: ['p_ber', 'p_wil'] },
            p_gm: { ...base, id: 'p_gm', firstName: 'Gerda', lastName: 'Ashgrove', gender: 'female', birthDate: '1905', deathDate: '1975', partnerships: ['u_gp'], childIds: ['p_ber', 'p_wil'] },
            p_ber: { ...base, id: 'p_ber', firstName: 'Berta', lastName: 'Ashgrove', gender: 'female', birthDate: '1933', deathDate: '2005', partnerships: ['u_old'], parentIds: ['p_gp', 'p_gm'], childIds: ['p_kar'] },
            p_wil: { ...base, id: 'p_wil', firstName: 'Wilma', lastName: 'Ashgrove', gender: 'female', birthDate: '1935', parentIds: ['p_gp', 'p_gm'] },
            p_ott: { ...base, id: 'p_ott', firstName: 'Otto', lastName: 'Brookfield', gender: 'male', birthDate: '1930', deathDate: '2000', partnerships: ['u_old'], childIds: ['p_kar'] },
            p_kar: {
                ...base, id: 'p_kar', firstName: 'Karl', lastName: 'Brookfield', gender: 'male', birthDate: '1960', deathDate: '2020', parentIds: ['p_ott', 'p_ber'],
                events: [{ id: 'e_bap', type: 'baptism', date: '1960-05-01', participants: [linked('pa_bap', 'godparent'), { id: 'pa_bap2', role: 'godparent', name: BY_NAME }] }],
            },
        },
        partnerships: {
            u_gp: { id: 'u_gp', person1Id: 'p_gp', person2Id: 'p_gm', status: 'married', childIds: ['p_ber', 'p_wil'] },
            u_old: {
                id: 'u_old', person1Id: 'p_ott', person2Id: 'p_ber', status: 'married', startDate: '1958-06-11', childIds: ['p_kar'],
                participants: [linked('pa_w1', 'witness'), { id: 'pa_w2', role: 'witness', name: BY_NAME }],
            },
        },
    } as unknown as StromData;
}

const PROTECTED: PrivacyMode[] = ['initials', 'minimal', 'anonymous', 'omit'];

/** Every participant of the tree's events and weddings. */
function participants(data: StromData) {
    const out: { personId?: string; name?: string; note?: string; role: string }[] = [];
    for (const p of Object.values(data.persons)) for (const ev of p.events ?? []) out.push(...(ev.participants ?? []));
    for (const u of Object.values(data.partnerships)) {
        out.push(...(u.participants ?? []));
        for (const ev of u.events ?? []) out.push(...(ev.participants ?? []));
    }
    return out;
}

/** The protected tree's participants: the linked living keep role and link, never their name; under 'omit' they are gone. */
function expectProtected(out: StromData, mode: PrivacyMode): void {
    const json = JSON.stringify(out);
    expect(json).not.toContain(REG_NAME);
    expect(json).not.toContain(REG_NOTE);
    const parts = participants(out);
    const linked = parts.filter(p => p.personId === 'p_wil');
    if (mode === 'omit') {
        expect(out.persons['p_wil' as PersonId]).toBeUndefined();
        expect(linked).toEqual([]);
    } else {
        expect(linked).toHaveLength(2);
        for (const p of linked) expect(p.name).toBeUndefined();
    }
    // Recorded by name only: unchanged in every mode.
    const byName = parts.filter(p => p.name === BY_NAME);
    expect(byName).toHaveLength(2);
}

describe('a godparent or witness linked to a protected living person (spec 151, O1)', () => {
    beforeAll(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-06-15T12:00:00Z')); });
    afterAll(() => { vi.useRealTimers(); });

    for (const mode of PROTECTED) {
        it(`JSON and saved HTML (${mode}): no register name or note of the living, the role kept`, () => {
            expectProtected(applyOutputPrivacy(tree(), mode, YEAR), mode);
        });

        it(`Share (${mode}): the same`, () => {
            expectProtected(applyOutputPrivacy(tree(), mode, YEAR, { shared: true }), mode);
        });

        it(`Gift (${mode}): the other living the same`, () => {
            const privacy = { ...defaultGiftPrivacy(), others: mode, fullIds: [] };
            const out = giftProtectedData(tree(), { recipients: ['p_kar' as PersonId], depth: 'all', branches: {} }, privacy, { photos: true, currentYear: YEAR });
            if (mode !== 'omit') expect(out.persons['p_wil' as PersonId]).toBeDefined();
            expectProtected(out, mode);
        });

        it(`GEDCOM (${mode}): no _WITN with the living's name; the name-only witness stays`, () => {
            const ged = exportToGedcom(applyLivingPrivacy(tree(), mode, YEAR, { keepDeceasedSources: true }), 'Test').content;
            expect(ged).not.toContain(REG_NAME);
            expect(ged).not.toContain('secretsmith');
            expect(ged).toContain(`_WITN ${BY_NAME}`);
            const asso = ged.split('\n').filter(l => /^2 ASSO /.test(l));
            expect(asso).toHaveLength(mode === 'omit' ? 0 : 2);
        });
    }

    it('Full data: the linked participant keeps the register name and note', () => {
        const out = applyOutputPrivacy(tree(), 'full', YEAR);
        const linked = participants(out).filter(p => p.personId === 'p_wil');
        expect(linked.map(p => p.name)).toEqual([REG_NAME, REG_NAME]);
        expect(linked.map(p => p.note)).toEqual([REG_NOTE, REG_NOTE]);
    });

    it('Gift: the living shown in full (an exception) keep the register name', () => {
        const privacy = { ...defaultGiftPrivacy(), others: 'initials' as PrivacyMode, fullIds: ['p_wil' as PersonId] };
        const out = giftProtectedData(tree(), { recipients: ['p_kar' as PersonId], depth: 'all', branches: {} }, privacy, { photos: true, currentYear: YEAR });
        expect(participants(out).filter(p => p.personId === 'p_wil').map(p => p.name)).toEqual([REG_NAME, REG_NAME]);
    });
});
