/**
 * Two values compared without writing them (1224, `sameStable`): the same answer as `stable(a) === stable(b)`, and the
 * list of changes of a big tree makes no text of the people nobody changed ("What will be sent" of 5 000 people).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { diffByPerson, diffOther, sameStable, stable } from '../research-changes.js';
import { deletedThings } from '../deleted-things.js';
import type { StromData } from '../types.js';

/** A small seeded generator (mulberry32). */
function rng(seed: number): () => number {
    let a = seed;
    return () => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const image = (n: number, c = 'A'): string => `data:image/jpeg;base64,${c.repeat(n)}`;
const LEAVES: unknown[] = ['', 'a', 'á 👨‍👩‍👧', 0, -0, 1, '1', NaN, Infinity, null, undefined, true, false, () => 1, image(10), image(300), image(300, 'B'), image(301), 'img:323'];
const KEYS = ['a', 'b', 'c', '1', '0', 'constructor'];

function value(r: () => number, depth: number): unknown {
    const k = r();
    if (depth === 0 || k < 0.45) return LEAVES[Math.floor(r() * LEAVES.length)];
    if (k < 0.7) return Array.from({ length: Math.floor(r() * 4) }, () => value(r, depth - 1));
    return Object.fromEntries(Array.from({ length: Math.floor(r() * 4) }, () => [KEYS[Math.floor(r() * KEYS.length)], value(r, depth - 1)]));
}

/** A copy with its keys the other way round, now and then with one value other. */
function shuffled(v: unknown, r: () => number): unknown {
    if (r() < 0.04) return value(r, 1);
    if (Array.isArray(v)) return v.map(x => shuffled(x, r));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, shuffled(x, r)]));
    return v;
}

afterEach(() => vi.restoreAllMocks());

describe('sameStable', () => {
    it('answers as stable(a) === stable(b): every pair of leaves, alone, in a list and in an object', () => {
        for (const a of LEAVES) for (const b of LEAVES) {
            for (const [x, y] of [[a, b], [[a], [b]], [{ a }, { a: b }], [{ a }, {}], [{ a, b }, { b, a }]]) {
                expect(sameStable(x, y), `${stable(x)} × ${stable(y)}`).toBe(stable(x) === stable(y));
            }
        }
    });

    it('answers as stable on thousands of random values and their changed copies', () => {
        const r = rng(1224);
        let same = 0;
        for (let i = 0; i < 6000; i++) {
            const a = value(r, 3);
            const b = r() < 0.8 ? shuffled(a, r) : value(r, 3);
            const want = stable(a) === stable(b);
            if (want) same++;
            if (sameStable(a, b) !== want) expect.fail(`${stable(a)} × ${stable(b)}: want ${want}`);
        }
        // Both answers were tried.
        expect(same).toBeGreaterThan(500);
        expect(same).toBeLessThan(5900);
    });
});

describe('the changes of a big tree', () => {
    it('nothing is written as text for the people and couples nobody changed', () => {
        const persons: Record<string, unknown> = {}, partnerships: Record<string, unknown> = {};
        for (let i = 0; i < 200; i++) {
            persons[`p${i}`] = { id: `p${i}`, firstName: `Osoba${i}`, lastName: 'Zkušební', gender: i % 2 ? 'female' : 'male', isPlaceholder: false, parentIds: [], childIds: [],
                partnerships: [`u${i >> 1}`], birthDate: String(1700 + i), notes: 'x', events: [{ id: `e${i}`, type: 'residence', date: '1850' }] };
            if (!(i % 2)) partnerships[`u${i >> 1}`] = { id: `u${i >> 1}`, person1Id: `p${i}`, person2Id: `p${i + 1}`, childIds: [], status: 'married' };
        }
        const base = { version: 1, persons, partnerships, sources: {}, media: {}, places: {} } as unknown as StromData;
        const now = structuredClone(base);
        const p5 = now.persons['p5' as never] as { notes?: string };
        delete p5.notes;
        const written = vi.spyOn(JSON, 'stringify');
        expect(diffByPerson(base, now).map(c => c.personId)).toEqual(['p5']);
        diffOther(base, now);
        expect(deletedThings(base, now)).toEqual([{ personId: 'p5', field: 'notes', value: 'x' }]);
        // Only what the one changed person needs, not a text per person.
        expect(written.mock.calls.length).toBeLessThan(40);
    });
});
