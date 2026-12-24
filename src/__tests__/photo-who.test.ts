/**
 * Who is in the photos (spec 199 §7), without the screen: which heads are
 * offered and in what order, a photo's frames after the decisions, and what
 * the browser keeps per tree. Invented data.
 */

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import type { PersonId, PhotoRegion } from '../types.js';
import { WHO_KEEP_MAX, type WhoDecision, markWhoSkipped, rememberWhoMaybe, whoApply, whoKey, whoMaybe, whoNewName, whoQueue, whoSkipped } from '../photo-who.js';

const P = (n: number) => `p${n}` as PersonId;
const frame = (id: string, x: number, over: Partial<PhotoRegion> = {}): PhotoRegion =>
    ({ id, x, y: 0.2, w: 0.1, h: 0.15, kind: 'person', by: 'user', state: 'confirmed', ...over });
const photo = (id: string, regions: PhotoRegion[]) => ({ item: id, id, regions });
const order = (q: ReturnType<typeof whoQueue<string>>) => q.map(x => whoKey(x.fileId, x.region.id));

describe('the heads to name', () => {
    it('photos with the fewest heads first, from the left in a photo; the place of each is told', () => {
        const q = whoQueue([
            photo('I1', [frame('r1', 0.7), frame('r2', 0.1), frame('r3', 0.4)]),
            photo('I2', [frame('r1', 0.5)]),
        ], new Set());
        expect(order(q)).toEqual(['I2/r1', 'I1/r2', 'I1/r3', 'I1/r1']);
        expect(q[2]).toMatchObject({ head: 2, heads: 3, photo: 2, photos: 2 });
    });

    it('only confirmed frames of nobody: no name, no person outside the tree, no proposal, no house, no frame that may not fit', () => {
        const q = whoQueue([photo('I1', [
            frame('named', 0.1, { personId: P(1) }), frame('outside', 0.2, { ref: 'P0099' }),
            frame('prop', 0.3, { state: 'proposal', by: 'agent', suggestPersonId: P(2) }),
            frame('house', 0.4, { kind: 'house' }), frame('turned', 0.5, { stale: true }), frame('r1', 0.6),
        ])], new Set());
        expect(order(q)).toEqual(['I1/r1']);
    });

    it('a photo given twice counts once', () => {
        expect(whoQueue([photo('I1', [frame('r1', 0)]), photo('I1', [frame('r1', 0)])], new Set())).toHaveLength(1);
    });

    it('skipped heads wait while another is left, and come again when only they are', () => {
        const photos = [photo('I1', [frame('r1', 0.1), frame('r2', 0.5)]), photo('I2', [frame('r1', 0.1)])];
        expect(order(whoQueue(photos, new Set(['I2/r1', 'I1/r1'])))).toEqual(['I1/r2']);
        expect(order(whoQueue(photos, new Set(['I2/r1', 'I1/r1', 'I1/r2'])))).toEqual(['I2/r1', 'I1/r1', 'I1/r2']);
    });
});

describe('what was decided', () => {
    it('a person named, a frame of no person gone, skipped and undecided as they were', () => {
        const list = [frame('a', 0.1), frame('b', 0.2), frame('c', 0.3), frame('d', 0.4)];
        const out = whoApply(list, new Map<string, WhoDecision>([['a', { personId: P(1) }], ['b', 'none'], ['c', 'skip']]));
        expect(out).toEqual([frame('a', 0.1, { personId: P(1) }), list[2], list[3]]);
    });

    it('a typed name of a new person: the last word is the surname', () => {
        expect(whoNewName('  Anna  Marie Kvitelková ')).toEqual({ firstName: 'Anna Marie', lastName: 'Kvitelková' });
        expect(whoNewName('Anna')).toEqual({ firstName: 'Anna', lastName: '' });
    });
});

describe('kept in the browser', () => {
    beforeEach(() => {
        const kept = new Map<string, string>();
        vi.stubGlobal('localStorage', {
            getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k),
        });
    });
    afterEach(() => vi.unstubAllGlobals());

    it('skipped heads and proposed names per tree; nothing kept leaves no key', () => {
        markWhoSkipped('t1', ['I1/r1', 'I1/r2'], true);
        rememberWhoMaybe('t1', 'I1', [{ region: 'r1', person: P(7), why: 'caption' }]);
        expect([...whoSkipped('t1')]).toEqual(['I1/r1', 'I1/r2']);
        expect(whoSkipped('t2').size).toBe(0);
        expect(whoMaybe('t1', 'I1', 'r1')).toEqual({ person: P(7), why: 'caption' });
        expect(whoMaybe('t1', 'I1', 'r2')).toBeNull();
        markWhoSkipped('t2', ['I1/r1'], true);
        markWhoSkipped('t2', ['I1/r1'], false);
        expect(localStorage.getItem('strom-photo-who:t2')).toBeNull();
    });

    it('a broken record reads as nothing; the oldest go over the limit', () => {
        localStorage.setItem('strom-photo-who:t1', '{"skipped":7,"maybe":{"a":3}}');
        expect(whoSkipped('t1').size).toBe(0);
        markWhoSkipped('t1', Array.from({ length: WHO_KEEP_MAX + 1 }, (_, i) => `k${i}`), true);
        expect(whoSkipped('t1').size).toBe(WHO_KEEP_MAX);
        expect(whoSkipped('t1').has('k0')).toBe(false);
    });
});
