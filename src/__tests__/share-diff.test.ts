/**
 * Change packets: diff/apply round-trip, empty diff on equality, and clean
 * detection failure for non-packets.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
    buildChangePacket, applyChangePacket, isChangePacket, isEmptyPacket,
    summarizeChangePacket, applyPacketOntoData, buildProtectedChangePacket, addedPersonIds,
} from '../share-diff.js';
import { StromData, PersonId, PartnershipId, type Person } from '../types.js';
import { applyOutputPrivacy, protectForOutput } from '../output-privacy.js';
import { replyProtectedIds } from '../share.js';

const comprehensive = JSON.parse(
    readFileSync(join(process.cwd(), 'test', 'comprehensive.json'), 'utf-8')
) as StromData;

function clone<T>(x: T): T { return JSON.parse(JSON.stringify(x)); }
/** Compare persons/partnerships/sources only (apply resets version + emits sources). */
function norm(d: StromData) {
    return { persons: d.persons, partnerships: d.partnerships, sources: d.sources ?? {} };
}
const META = { baseExportId: 'X' };

describe('buildChangePacket', () => {
    it('is empty when nothing changed', () => {
        const packet = buildChangePacket(comprehensive, clone(comprehensive), META);
        expect(isEmptyPacket(packet)).toBe(true);
        expect(packet.persons.added).toHaveLength(0);
        expect(packet.persons.changed).toHaveLength(0);
        expect(packet.persons.removedIds).toHaveLength(0);
    });

    it('detects an added, a changed and a removed person', () => {
        const base = clone(comprehensive);
        const current = clone(comprehensive);
        const ids = Object.keys(current.persons) as PersonId[];
        // change one, remove one, add one
        current.persons[ids[0]].firstName = 'CHANGED';
        const removedId = ids[1];
        delete current.persons[removedId];
        const newId = 'p_new' as PersonId;
        current.persons[newId] = { id: newId, firstName: 'New', lastName: 'Person', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [] };

        const packet = buildChangePacket(base, current, META);
        expect(packet.persons.changed.map(p => p.id)).toContain(ids[0]);
        expect(packet.persons.removedIds).toContain(removedId);
        expect(packet.persons.added.map(p => p.id)).toContain(newId);
    });

    it('detects partnership changes too', () => {
        const base = clone(comprehensive);
        const current = clone(comprehensive);
        const uid = Object.keys(current.partnerships)[0] as PartnershipId;
        current.partnerships[uid].status = current.partnerships[uid].status === 'married' ? 'divorced' : 'married';
        const packet = buildChangePacket(base, current, META);
        expect(packet.partnerships.changed.map(u => u.id)).toContain(uid);
    });
});

describe('applyChangePacket (round-trip)', () => {
    it('apply(base, diff(base, current)) equals current', () => {
        const base = clone(comprehensive);
        const current = clone(comprehensive);
        // A few mutations across collections.
        const ids = Object.keys(current.persons) as PersonId[];
        current.persons[ids[0]].birthPlace = 'Praha';
        delete current.persons[ids[2]];
        const nid = 'p_rt' as PersonId;
        current.persons[nid] = { id: nid, firstName: 'Round', lastName: 'Trip', gender: 'female', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [] };

        const packet = buildChangePacket(base, current, META);
        const rebuilt = applyChangePacket(base, packet);
        expect(norm(rebuilt)).toEqual(norm(current));
    });
});

describe('isChangePacket', () => {
    it('accepts a real packet and rejects other JSON', () => {
        const packet = buildChangePacket(comprehensive, comprehensive, META);
        expect(isChangePacket(packet)).toBe(true);
        expect(isChangePacket({ persons: {}, partnerships: {} })).toBe(false);       // a full tree
        expect(isChangePacket({ kind: 'strom-changes' })).toBe(false);               // no baseExportId
        expect(isChangePacket(null)).toBe(false);
    });

    it('accepts the v1, v2 and v3 (the tree\'s files, data v24) format versions', () => {
        expect(isChangePacket({ kind: 'strom-changes', formatVersion: 1, baseExportId: 'X' })).toBe(true);
        expect(isChangePacket({ kind: 'strom-changes', formatVersion: 2, baseExportId: 'X' })).toBe(true);
        expect(isChangePacket({ kind: 'strom-changes', formatVersion: 3, baseExportId: 'X' })).toBe(true);
        expect(isChangePacket({ kind: 'strom-changes', formatVersion: 4, baseExportId: 'X' })).toBe(false);
    });
});

describe('tree-level registries travel in the packet (Fix 3)', () => {
    it('a relative who adds a place coordinate and a surname group sends both', () => {
        const base = clone(comprehensive);
        const current = clone(comprehensive);
        // The relative geocodes a place and groups two spellings.
        current.places = { ...(current.places ?? {}), kolin: { lat: 50.0281, lon: 15.2003, label: 'Kolín' } };
        current.surnameVariants = [...(current.surnameVariants ?? []), ['Fíšek', 'Fyšek']];

        const packet = buildChangePacket(base, current, META);
        expect(isEmptyPacket(packet)).toBe(false);
        expect(packet.formatVersion).toBe(2);
        expect(packet.places?.changed.kolin).toBeDefined();
        expect(packet.surnameVariants).toContainEqual(['Fíšek', 'Fyšek']);

        const rebuilt = applyChangePacket(base, packet);
        expect(rebuilt.places?.kolin).toEqual({ lat: 50.0281, lon: 15.2003, label: 'Kolín' });
        expect(rebuilt.surnameVariants).toContainEqual(['Fíšek', 'Fyšek']);
    });

    it('a place removed by the relative is removed on apply', () => {
        const base = clone(comprehensive);
        base.places = { kolin: { lat: 50.0281, lon: 15.2003, label: 'Kolín' } };
        const current = clone(base);
        delete current.places!.kolin;

        const packet = buildChangePacket(base, current, META);
        expect(packet.places?.removedKeys).toContain('kolin');
        const rebuilt = applyChangePacket(base, packet);
        expect(rebuilt.places?.kolin).toBeUndefined();
    });

    it('unioning a group into an overlapping baseline group keeps transitivity', () => {
        const base = clone(comprehensive);
        base.surnameVariants = [['Fyšek', 'Fischek']];
        const current = clone(base);
        current.surnameVariants = [['Fyšek', 'Fischek'], ['Fíšek', 'Fyšek']];

        const packet = buildChangePacket(base, current, META);
        const rebuilt = applyChangePacket(base, packet);
        // Fíšek, Fyšek and Fischek must all end up in ONE group.
        const group = (rebuilt.surnameVariants ?? []).find(g => g.some(n => n === 'Fíšek'));
        expect(group).toBeDefined();
        expect(group).toEqual(expect.arrayContaining(['Fíšek', 'Fyšek', 'Fischek']));
    });

    it('a person-only packet stays v1 (older apps still apply it)', () => {
        const base = clone(comprehensive);
        const current = clone(comprehensive);
        (Object.values(current.persons)[0] as { firstName: string }).firstName = 'CHANGED';
        const packet = buildChangePacket(base, current, META);
        expect(packet.formatVersion).toBe(1);
        expect(packet.places).toBeUndefined();
    });
});

describe('packet carries the sender name (R6 preview)', () => {
    it('senderName from meta rides in the packet', () => {
        const base = clone(comprehensive);
        const current = clone(comprehensive);
        (Object.values(current.persons)[0] as { firstName: string }).firstName = 'CHANGED';
        const packet = buildChangePacket(base, current, { baseExportId: 'X', senderName: 'Aunt Mary' });
        expect(packet.senderName).toBe('Aunt Mary');
    });
});

describe('summarizeChangePacket (recipient preview + idempotence)', () => {
    it('classifies new / modified / removed against the CURRENT tree', () => {
        const base = clone(comprehensive);
        const current = clone(comprehensive);
        const ids = Object.keys(current.persons) as PersonId[];
        current.persons[ids[0]].birthPlace = 'Praha';          // modified
        const removedId = ids[1];
        delete current.persons[removedId];                     // removed
        const nid = 'p_sum' as PersonId;
        current.persons[nid] = { id: nid, firstName: 'Sum', lastName: 'Mary', gender: 'female', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [] };

        const packet = buildChangePacket(base, current, META);
        // The recipient still has the baseline as their current tree.
        const summary = summarizeChangePacket(base, packet);
        expect(summary.hasEffect).toBe(true);
        expect(summary.newPersons.map(p => p.id)).toContain(nid);
        expect(summary.modifiedPersons.map(m => m.id)).toContain(ids[0]);
        expect(summary.modifiedPersons.find(m => m.id === ids[0])?.changedFieldKeys).toContain('birthPlace');
        expect(summary.removedPersonCount).toBe(1);
    });

    it('is empty (idempotent) when the packet is already applied to current', () => {
        const base = clone(comprehensive);
        const current = clone(comprehensive);
        (Object.values(current.persons)[0] as { firstName: string }).firstName = 'CHANGED';
        const packet = buildChangePacket(base, current, META);
        // Recipient's tree already equals the target: nothing left to do.
        const summary = summarizeChangePacket(current, packet);
        expect(summary.hasEffect).toBe(false);
        expect(summary.newPersons).toHaveLength(0);
        expect(summary.modifiedPersons).toHaveLength(0);
    });

    it('flags gained photos/attachments in mediaCount', () => {
        const base = clone(comprehensive);
        const current = clone(comprehensive);
        const id = (Object.keys(current.persons) as PersonId[])[0];
        current.persons[id].photo = 'data:image/jpeg;base64,AAAA';
        const packet = buildChangePacket(base, current, META);
        const summary = summarizeChangePacket(base, packet);
        expect(summary.mediaCount).toBe(1);
    });
});

describe('applyPacketOntoData (Accept path)', () => {
    it('applies onto the current tree while preserving untouched fields', () => {
        const base = clone(comprehensive);
        const current = clone(comprehensive);
        const nid = 'p_direct' as PersonId;
        current.persons[nid] = { id: nid, firstName: 'Direct', lastName: 'Add', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [] };
        const packet = buildChangePacket(base, current, META);

        // Recipient tree carries an unrelated default person that must survive.
        const recipient = clone(base);
        recipient.defaultPersonId = (Object.keys(recipient.persons) as PersonId[])[0];
        const out = applyPacketOntoData(recipient, packet);
        expect(out.persons[nid]).toBeDefined();
        expect(out.defaultPersonId).toBe(recipient.defaultPersonId);
    });
});

describe('people added after the share go whole (spec 179 K1.2)', () => {
    const YEAR = 2026;
    const p = (id: string, first: string, last: string, o: Partial<Person> = {}): Person => ({
        id: id as PersonId, firstName: first, lastName: last, gender: 'female', isPlaceholder: false,
        partnerships: [], parentIds: [], childIds: [], ...o,
    });
    const PHOTO = 'data:image/png;base64,iVBORw0KGgo=';

    /** The share as the relative got it (Initials): Anselm Talvaren † 1975, his living son Oskar (b. 1958). */
    function received(): StromData {
        const owner: StromData = {
            persons: {
                anselm: p('anselm', 'Anselm', 'Talvaren', { gender: 'male', birthDate: '1898-04-02', deathDate: '1975-01-09', childIds: ['oskar' as PersonId] }),
                oskar: p('oskar', 'Oskar', 'Talvaren', { gender: 'male', birthDate: '1958-06-12', birthPlace: 'Harrowmoor', parentIds: ['anselm' as PersonId] }),
            },
            partnerships: {},
        } as StromData;
        return protectForOutput(owner, 'initials', 'share', { year: YEAR });
    }

    /** The relative's tree now: Mirela Quellmayer (living, b. 1961) added as Oskar's daughter, with details, a photo, a file and a source; Oskar given a note. */
    function relativeNow(base: StromData): StromData {
        const now = structuredClone(base);
        now.persons['mirela' as PersonId] = p('mirela', 'Mirela', 'Quellmayer', {
            birthDate: '1961-03-14', birthPlace: 'Dunwick', notes: 'Added by the cousin.', photo: PHOTO,
            sourceIds: ['src-mirela'], parentIds: ['oskar' as PersonId],
        });
        now.persons['oskar' as PersonId].childIds.push('mirela' as PersonId);
        now.persons['oskar' as PersonId].notes = 'Lives abroad.';
        now.sources = { ...(now.sources ?? {}), 'src-mirela': { id: 'src-mirela', title: 'Birth register of Dunwick' } as never };
        now.media = { ...(now.media ?? {}), 'm-mirela': {
            id: 'm-mirela', name: 'letter.png', mimeType: 'image/png', dataUrl: PHOTO, sizeBytes: 8, places: [{ personId: 'mirela' as PersonId }],
        } };
        return now;
    }

    it('the packet carries the added living person whole, the share\'s living stays in initials and is held back', () => {
        const base = received();
        const packet = buildProtectedChangePacket(base, relativeNow(base), 'initials', META, YEAR);
        const mirela = packet.persons.added.find(x => x.id === 'mirela');
        expect(mirela).toMatchObject({
            firstName: 'Mirela', lastName: 'Quellmayer', birthDate: '1961-03-14', birthPlace: 'Dunwick',
            notes: 'Added by the cousin.', photo: PHOTO, sourceIds: ['src-mirela'],
        });
        expect(packet.sources.added.map(s => s.id)).toEqual(['src-mirela']);
        expect(packet.media?.added.map(m => m.id)).toEqual(['m-mirela']);
        // Oskar (in the share, protected) goes as the share gave him: initials, his new note stays home and is named.
        const oskar = packet.persons.changed.find(x => x.id === 'oskar');
        expect(oskar).toMatchObject({ firstName: 'O.', lastName: 'T.', birthDate: '1958' });
        expect(oskar?.notes).toBeUndefined();
        expect(oskar?.birthPlace).toBeUndefined();
        expect(oskar?.childIds).toEqual(['mirela']);
        expect(packet.heldBack).toEqual([{ id: 'oskar', fields: ['notes'] }]);
        expect(JSON.stringify(packet)).not.toContain('Lives abroad');
    });

    it('the added person is never among the held back nor the reply\'s protected (only the tree\'s own are)', () => {
        const base = received();
        const now = relativeNow(base);
        const packet = buildProtectedChangePacket(base, now, 'initials', META, YEAR);
        expect(packet.heldBack?.map(h => h.id)).not.toContain('mirela');
        // The owner's tree: Oskar living, Mirela not in it.
        const owner = structuredClone(base);
        owner.persons['oskar' as PersonId] = { ...owner.persons['oskar' as PersonId], firstName: 'Oskar', lastName: 'Talvaren', birthDate: '1958-06-12' };
        const incoming = applyChangePacket(base, packet);
        expect(replyProtectedIds(owner, incoming, 'initials', YEAR)).toEqual(['oskar']);
        expect(replyProtectedIds(owner, incoming, null, YEAR)).toEqual(['oskar']);
    });

    it('addedPersonIds: the people the share did not have', () => {
        const base = received();
        expect([...addedPersonIds(base, relativeNow(base))]).toEqual(['mirela']);
    });

    it('a whole returned file (applyOutputPrivacy with keepFull) keeps the added person whole, the share\'s living protected', () => {
        const base = received();
        const now = relativeNow(base);
        const file = applyOutputPrivacy(now, 'initials', YEAR, { shared: true, keepFull: addedPersonIds(base, now) });
        expect(file.persons['mirela' as PersonId]).toMatchObject({
            firstName: 'Mirela', birthDate: '1961-03-14', birthPlace: 'Dunwick', notes: 'Added by the cousin.', photo: PHOTO,
        });
        expect(file.media?.['m-mirela']).toBeDefined();
        expect(file.sources?.['src-mirela']).toBeDefined();
        expect(file.persons['oskar' as PersonId]).toMatchObject({ firstName: 'O.', lastName: 'T.', birthDate: '1958' });
        expect(file.persons['oskar' as PersonId].notes).toBeUndefined();
        // The file's mark counts only the protected (Oskar), not the one kept whole.
        expect((file as StromData & { privacy?: { living: number } }).privacy?.living).toBe(1);
        // Without keepFull the added living person would go in initials.
        const plain = applyOutputPrivacy(now, 'initials', YEAR, { shared: true });
        expect(plain.persons['mirela' as PersonId]).toMatchObject({ firstName: 'M.', birthDate: '1961' });
    });

    it('under "Leave out the living" the added person stays in the file, the share\'s living leave', () => {
        const base = protectForOutput(received(), 'full', 'share', { year: YEAR });
        const now = relativeNow(base);
        const file = applyOutputPrivacy(now, 'omit', YEAR, { shared: true, keepFull: addedPersonIds(base, now) });
        expect(file.persons['mirela' as PersonId]?.firstName).toBe('Mirela');
        expect(file.persons['oskar' as PersonId]).toBeUndefined();
    });
});
