/**
 * A relative's "Send back" (spec 179 §1, K1.1): the change file goes with the
 * share's protection, never one chosen in the dialog; a share of unknown
 * protection (an older version) sends the data as they arrived; the people
 * added here go whole (K1.2); an unchanged tree is an empty file; the counts
 * and the photos of the sentence at the top. Invented data, fixed year.
 */

import { describe, it, expect } from 'vitest';
import type { Person, PersonId, StromData } from '../types.js';
import { protectForOutput } from '../output-privacy.js';
import { relativeBackPacket } from '../share-owner.js';

const YEAR = 2026;
const META = { baseExportId: 'exp_S', senderName: 'Ilsa' };
const PHOTO = 'data:image/png;base64,iVBORw0KGgo=';

const p = (id: string, first: string, last: string, o: Partial<Person> = {}): Person => ({
    id: id as PersonId, firstName: first, lastName: last, gender: 'female', isPlaceholder: false,
    partnerships: [], parentIds: [], childIds: [], ...o,
});

/** The owner's tree: Anselm Talvaren † 1975 and his living son Oskar (b. 1958). */
function owner(): StromData {
    return {
        persons: {
            anselm: p('anselm', 'Anselm', 'Talvaren', { gender: 'male', birthDate: '1898-04-02', deathDate: '1975-01-09', childIds: ['oskar' as PersonId] }),
            oskar: p('oskar', 'Oskar', 'Talvaren', { gender: 'male', birthDate: '1958-06-12', birthPlace: 'Harrowmoor', parentIds: ['anselm' as PersonId] }),
        },
        partnerships: {},
    } as StromData;
}

/** The relative's tree now: Anselm's death date corrected, Oskar given a note, Mirela (living) added as his daughter with a photo. */
function relativeNow(base: StromData): StromData {
    const now = structuredClone(base);
    now.persons['anselm' as PersonId].deathDate = '1975-01-19';
    now.persons['oskar' as PersonId].notes = 'Lives abroad.';
    now.persons['mirela' as PersonId] = p('mirela', 'Mirela', 'Quellmayer', {
        birthDate: '1961-03-14', birthPlace: 'Dunwick', photo: PHOTO, parentIds: ['oskar' as PersonId],
    });
    now.persons['oskar' as PersonId].childIds.push('mirela' as PersonId);
    return now;
}

describe('the relative\'s change file (spec 179 §1)', () => {
    it('keeps the share\'s protection: the share\'s living as they came, the added person whole, the counts of the sentence', async () => {
        const base = protectForOutput(owner(), 'initials', 'share', { year: YEAR });
        const bp = await relativeBackPacket(base, relativeNow(base), 'initials', META, 'full', YEAR);
        expect(bp.empty).toBe(false);
        expect(bp.packet.persons.added.find(x => x.id === 'mirela')).toMatchObject({ firstName: 'Mirela', birthDate: '1961-03-14', photo: PHOTO });
        // Oskar's note stays home and is named (the share protected him).
        expect(bp.json).not.toContain('Lives abroad');
        expect(bp.packet.heldBack?.map(h => h.id)).toEqual(['oskar']);
        expect(bp.packet.persons.changed.find(x => x.id === 'anselm')?.deathDate).toBe('1975-01-19');
        expect(bp.summary.newPersons.map(x => x.name)).toEqual([expect.stringContaining('Mirela')]);
        expect(bp.summary.modifiedPersons.map(x => x.id)).toContain('anselm');
        expect(bp.photos).toBe(1);
        expect(bp.size).toBe(new Blob([bp.json]).size);
        expect(bp.packet.senderName).toBe('Ilsa');
    });

    it('a share of unknown protection (an older version): the data go as they arrived, nothing held back, no default from Settings', async () => {
        const base = protectForOutput(owner(), 'initials', 'share', { year: YEAR });
        const bp = await relativeBackPacket(base, relativeNow(base), null, META, 'full', YEAR);
        // The data came protected (initials): they go as the relative has them; the note added here goes too.
        expect(bp.packet.heldBack).toBeUndefined();
        expect(bp.packet.persons.changed.find(x => x.id === 'oskar')).toMatchObject({ firstName: 'O.', notes: 'Lives abroad.' });
        expect(bp.packet.persons.added.find(x => x.id === 'mirela')).toMatchObject({ firstName: 'Mirela', birthPlace: 'Dunwick' });
    });

    it('an unchanged tree is an empty file (the button stays off)', async () => {
        const base = protectForOutput(owner(), 'initials', 'share', { year: YEAR });
        const bp = await relativeBackPacket(base, structuredClone(base), 'initials', META, 'small', YEAR);
        expect(bp.empty).toBe(true);
        expect(bp.summary.newPersons).toEqual([]);
        expect(bp.summary.modifiedPersons).toEqual([]);
        expect(bp.photos).toBe(0);
    });

    it('"No photos": a new photo stays home, the counts say no photo', async () => {
        const base = owner();
        const bp = await relativeBackPacket(base, relativeNow(base), 'full', META, 'none', YEAR);
        expect(bp.photos).toBe(0);
        expect(bp.json).not.toContain(PHOTO);
        expect(bp.summary.newPersons).toHaveLength(1);
    });
});
