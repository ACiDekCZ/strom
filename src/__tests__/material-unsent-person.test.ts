/**
 * A person taken off a file of the tree here stays off until the send (1220, app.md 549): the research names
 * them at the tree's file through its links from the last send, so the people taken off since the research's
 * version are left out of the overview and the person's materials ("Waiting to be sent"); a list asked before
 * one of the app's own writes and answered after it keeps the written record. Invented data.
 */

import { describe, it, expect } from 'vitest';
import { Attachment, PersonId, StromData } from '../types.js';
import {
    MaterialFile, MaterialList, materialLinkedTo, unsentFileRemovals, personMaterials, withOwnWritesSince, keepFreshRecords, fetchMaterial,
} from '../materials.js';
import { overviewItems, TreeRecord } from '../materials-overview.js';

const sha = (n: number) => n.toString(16).padStart(64, '0');
const JAN = 'p_jan' as PersonId;
const ANNA = 'p_anna' as PersonId;

function file(n: number, init: Partial<MaterialFile> = {}): MaterialFile {
    return { id: `I${String(n).padStart(4, '0')}`, name: `scan-${n}.jpg`, sha: sha(n), mime: 'image/jpeg', persons: [], at: '2026-10-10T10:00:00.000Z', ...init };
}

function att(id: string, n: number, people: PersonId[], init: Partial<Attachment> = {}): Attachment {
    return {
        id, name: `${id}.jpg`, mimeType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,AA==', sizeBytes: 10,
        places: people.map(personId => ({ personId })), original: { sha256: sha(n).toUpperCase(), name: `${id}.jpg`, mimeType: 'image/jpeg', bytes: 10 }, ...init,
    } as Attachment;
}

const media = (...atts: Attachment[]): Pick<StromData, 'media'> => ({ media: Object.fromEntries(atts.map(a => [a.id, a])) });
const list = (files: MaterialFile[], extra: Partial<MaterialList> = {}): MaterialList => ({ files, batches: [], people: {}, fetchedAt: 1, ...extra });
const rec = (a: Attachment, persons: string[]): TreeRecord => ({ att: a, persons, uses: persons.length });

describe('the people taken off the tree\'s files since the research\'s version', () => {
    it('by the original\'s hash (lowercase): a person taken off, a file taken out of the tree, one still at another record', () => {
        const base = media(att('a1', 1, [JAN, ANNA]), att('a2', 2, [JAN]), att('a3', 3, [JAN]), att('a4', 4, [ANNA]));
        const now = media(
            att('a1', 1, [ANNA]),
            // Taken out of the tree: no people.
            att('a2', 2, [], { removed: { at: '2026-12-20T10:00:00Z', places: [{ personId: JAN }] } }),
            // a3 gone, its original at another record of Jan's.
            att('a3b', 3, [JAN]),
            att('a4', 4, [ANNA, JAN]),
        );
        const off = unsentFileRemovals(base, now);
        expect([...off.keys()].sort()).toEqual([sha(1), sha(2)]);
        expect([...off.get(sha(1))!]).toEqual([JAN]);
        expect([...off.get(sha(2))!]).toEqual([JAN]);
    });

    it('none when nothing was taken off', () => {
        const data = media(att('a1', 1, [JAN]));
        expect(unsentFileRemovals(data, data).size).toBe(0);
    });

    it('the research names a person through the tree: a link of the person or an event of theirs', () => {
        expect(materialLinkedTo({ links: [{ type: 'person', ref: 'P0003' }] }, 'P0003')).toBe(true);
        expect(materialLinkedTo({ links: [{ type: 'event', ref: 'P0003', event: 'BIRT' }] }, 'P0003')).toBe(true);
        expect(materialLinkedTo({ links: [{ type: 'event', ref: 'F0001', event: 'MARR' }] }, 'F0001')).toBe(false);
        expect(materialLinkedTo({ links: [{ type: 'person', ref: 'P0002' }] }, 'P0003')).toBe(false);
        expect(materialLinkedTo({}, 'P0003')).toBe(false);
    });
});

describe('the overview leaves them out', () => {
    const linked = file(1, { origin: 'app', persons: ['P0003', 'P0002'], links: [{ type: 'person', ref: 'P0003' }, { type: 'person', ref: 'P0002' }] });
    const off = new Map([[sha(1), new Set(['P0003'])]]);

    it('a joined file: the person taken off is not among its people, the item says so', () => {
        const [item] = overviewItems(list([linked]), [rec(att('a1', 1, [ANNA]), ['P0002'])], { unsentOff: off });
        expect(item.persons).toEqual(['P0002']);
        expect(item.unsentOff).toEqual(['P0003']);
    });

    it('the last person taken off: no person', () => {
        const only = file(1, { origin: 'app', persons: ['P0003'], links: [{ type: 'person', ref: 'P0003' }] });
        const [item] = overviewItems(list([only]), [rec(att('a1', 1, []), [])], { unsentOff: off });
        expect(item.persons).toEqual([]);
        expect(item.unsentOff).toEqual(['P0003']);
    });

    it('kept where the research names the person by itself: assigned there (no link), or through its batch', () => {
        const assigned = file(1, { persons: ['P0003'] });
        expect(overviewItems(list([assigned]), [], { unsentOff: off })[0].persons).toEqual(['P0003']);
        const batched = file(1, { origin: 'app', batch: 'b1', persons: ['P0003'], links: [{ type: 'person', ref: 'P0003' }] });
        const [item] = overviewItems(list([batched], { batches: [{ id: 'b1', name: 'Box', at: '2026-10-10T09:00:00Z', files: 1, persons: ['P0003'] }] }), [], { unsentOff: off });
        expect(item.persons).toContain('P0003');
        expect(item.unsentOff).toBeUndefined();
    });

    it('without anything taken off: as before', () => {
        const [item] = overviewItems(list([linked]), [rec(att('a1', 1, [JAN, ANNA]), ['P0003', 'P0002'])]);
        expect(item.persons).toEqual(['P0003', 'P0002']);
        expect(item.unsentOff).toBeUndefined();
    });
});

describe('the person\'s materials leave the file out', () => {
    it('a file the research names the person at only through the tree', () => {
        const l = list([
            file(1, { origin: 'app', persons: ['P0003'], links: [{ type: 'person', ref: 'P0003' }] }),
            file(2, { persons: ['P0003'] }),
        ]);
        const person = { refn: 'P0003', attachments: [] };
        expect(personMaterials(person, l).map(i => i.file?.id)).toEqual(['I0001', 'I0002']);
        const off = new Map([[sha(1), new Set(['P0003'])], [sha(2), new Set(['P0003'])]]);
        expect(personMaterials(person, l, { unsentOff: off }).map(i => i.file?.id)).toEqual(['I0002']);
    });
});

describe('a list asked before the app\'s own write', () => {
    const BASE = 'http://127.0.0.1:5998/0123456789abcdef0123456789abcdef';
    const body = { files: [{ id: 'I0001', name: 'a', sha: sha(1), persons: ['P0003'] }, { id: 'I0002', name: 'b', sha: sha(2), persons: [] }], batches: [] };

    it('answered after the write: the written record stays; asked after it: taken as it is', async () => {
        const tree = 't-unsent-1';
        let answer!: () => void;
        const slow = (async () => {
            await new Promise<void>(resolve => { answer = resolve; });
            return new Response(JSON.stringify(body), { status: 200 });
        });
        // A big list asked, then Jan taken off I0001 (its record written back) before the list answers.
        const asked = fetchMaterial(BASE, {}, { fetchImpl: slow });
        await Promise.resolve();
        keepFreshRecords(tree, [file(1, { persons: [] })]);
        answer();
        const res = await asked;
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        const kept = withOwnWritesSince(tree, res.value);
        expect(kept.files.map(f => [f.id, f.persons])).toEqual([['I0001', []], ['I0002', []]]);
        // Another tree's list is its own.
        expect(withOwnWritesSince('t-other', res.value)).toBe(res.value);
        // Asked after the write: as the research answers.
        const after = await fetchMaterial(BASE, {}, { fetchImpl: async () => new Response(JSON.stringify(body), { status: 200 }) });
        expect(after.ok && withOwnWritesSince(tree, after.value)).toBe(after.ok ? after.value : false);
        // A list not asked through fetchMaterial: nothing known about when, taken as it is.
        const plain = list([file(1, { persons: ['P0003'] })]);
        expect(withOwnWritesSince(tree, plain)).toBe(plain);
    });
});
