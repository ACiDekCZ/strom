/**
 * The copy of a tree kept in the browser against the file it came from
 * (1230): only what replacing it would lose is a difference.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Person, PersonId, StromData } from '../types.js';
import { sha256Bytes } from '../sha256.js';
import { setImageMeta, computeImageMeta } from '../image-meta.js';
import { POOL_REF } from '../image-ref.js';

const ensured = vi.hoisted(() => ({ ids: [] as string[] }));
vi.mock('../media-pool.js', async (orig) => ({
    ...await orig<typeof import('../media-pool.js')>(),
    ensureImageMeta: async (ids: Iterable<string>) => { ensured.ids.push(...ids); },
}));

import { sameStoredCopy } from '../stored-copy.js';

const A = 'data:image/jpeg;base64,' + 'QUJD'.repeat(600);
const B = 'data:image/jpeg;base64,' + 'QUJE'.repeat(600);

/** The image's reference as the pool names it; with its catalog entry unless `bare`. */
async function ref(url: string, bare = false): Promise<string> {
    const hash = Array.from(new Uint8Array(await sha256Bytes(new TextEncoder().encode(url)), 0, 20), b => b.toString(16).padStart(2, '0')).join('');
    if (!bare) setImageMeta(`p:${hash}`, await computeImageMeta(url));
    return `${POOL_REF}p:${hash}`;
}

function tree(photo: string, clip: string): StromData {
    const person = (id: string, over: Partial<Person> = {}): Person => ({
        id: id as PersonId, firstName: 'Oskar', lastName: 'Ostrovid', gender: 'male', isPlaceholder: false,
        partnerships: [], parentIds: [], childIds: [], ...over,
    } as Person);
    return {
        persons: { a: person('a', { photo }), b: person('b', { firstName: 'Liisa' }) } as StromData['persons'],
        partnerships: {},
        sources: { s1: { id: 's1', title: 'Register', excerpts: [{ id: 'x1', dataUrl: clip }] } } as unknown as StromData['sources'],
    };
}

describe('sameStoredCopy', () => {
    beforeEach(() => { ensured.ids = []; });

    it('a photo and an excerpt kept as references are the pictures of the file; nothing is read from the pool', async () => {
        expect(await sameStoredCopy(tree(await ref(A), await ref(B)), tree(A, B))).toBe(true);
        expect(ensured.ids).toEqual([]);
    });

    it('without a catalog entry the picture is told by its hash', async () => {
        const C = 'data:image/png;base64,' + 'QUJG'.repeat(600);
        const D = 'data:image/png;base64,' + 'QUJH'.repeat(600);
        expect(await sameStoredCopy(tree(await ref(C, true), ''), tree(C, ''))).toBe(true);
        expect(await sameStoredCopy(tree(await ref(C, true), ''), tree(D, ''))).toBe(false);
    });

    it('another, added or removed photo is a difference', async () => {
        expect(await sameStoredCopy(tree(await ref(B), await ref(B)), tree(A, B))).toBe(false);
        expect(await sameStoredCopy(tree(await ref(A), await ref(B)), tree('', B))).toBe(false);
        expect(await sameStoredCopy(tree('', await ref(B)), tree(A, B))).toBe(false);
    });

    it('a changed, added or deleted person, a note of a source, a list, a view and a file are differences', async () => {
        const edits: Array<(d: StromData) => void> = [
            d => { d.persons['a' as PersonId].firstName = 'Emil'; },
            d => { d.persons['c' as PersonId] = { ...d.persons['b' as PersonId], id: 'c' as PersonId }; },
            d => { delete d.persons['b' as PersonId]; },
            d => { (d.sources!.s1 as unknown as { note: string }).note = 'x'; },
            d => { d.personLists = [{ id: 'l1', name: 'Kolonie', personIds: ['a'] }] as unknown as StromData['personLists']; },
            d => { d.tableViews = [{ id: 'v1', name: 'Pohled' }] as unknown as StromData['tableViews']; },
            d => { d.media = { m1: { id: 'm1', name: 'List', dataUrl: A, places: [] } } as unknown as StromData['media']; },
            d => { d.houses = { 'x|1': { name: 'U Lip' } } as unknown as StromData['houses']; },
        ];
        for (const edit of edits) {
            const stored = tree(A, B);
            edit(stored);
            expect(await sameStoredCopy(stored, tree(A, B)), edit.toString()).toBe(false);
            expect(await sameStoredCopy(tree(A, B), stored), edit.toString()).toBe(false);
        }
    });

    it('what the app keeps for itself, an empty value and the order of keys are none', async () => {
        const stored = tree(A, B);
        const { a, b } = stored.persons as Record<string, Person>;
        stored.persons = { b, a: { ...a, changedAt: '2026-12-27T17:08:00.000Z', events: [], notes: '' } } as unknown as StromData['persons'];
        stored.lastFocusPersonId = 'b' as PersonId;
        stored.healthReports = [{ id: 'h' }] as unknown as StromData['healthReports'];
        stored.placesMissed = { x: { day: '2026-12-27', names: ['X'] } } as unknown as StromData['placesMissed'];
        stored.tableViews = [];
        expect(await sameStoredCopy(stored, tree(A, B))).toBe(true);
    });

    it('an automatic list differs by its rule, not by the people worked out', async () => {
        const list = (days: number, personIds: string[]) => [{ id: 'l', name: 'Nedávno', personIds, custom: { auto: true, days } }] as unknown as StromData['personLists'];
        const file = { ...tree(A, B), personLists: list(30, ['a']) };
        expect(await sameStoredCopy({ ...tree(A, B), personLists: list(30, ['a', 'b']) }, file)).toBe(true);
        expect(await sameStoredCopy({ ...tree(A, B), personLists: list(60, ['a']) }, file)).toBe(false);
    });

    it('2 500 excerpts: no image is hashed or read', async () => {
        // The time itself is not asserted (a runner's load): only that no image is hashed or read.
        const spy = vi.spyOn(globalThis.crypto.subtle, 'digest');
        const r = await ref(A);
        spy.mockClear();
        const excerpts = (url: string) => Array.from({ length: 2500 }, (_, i) => ({ id: `x${i}`, dataUrl: url }));
        const many = (url: string) => ({ ...tree('', ''), sources: { s1: { id: 's1', title: 'R', excerpts: excerpts(url) } } as unknown as StromData['sources'] });
        expect(await sameStoredCopy(many(r), many(A))).toBe(true);
        expect(spy).not.toHaveBeenCalled();
        expect(ensured.ids).toEqual([]);
        spy.mockRestore();
    });
});
