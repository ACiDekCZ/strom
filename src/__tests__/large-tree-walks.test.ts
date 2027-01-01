/**
 * What is asked for every person or couple of a large tree is answered from one pass over the tree, not from a
 * search of it each time. Counted in passes over the tree's records (never in time): a tree twice as large takes
 * as many passes as before.
 */
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { bestRenderFocus, decomposeIntoFamilies } from '../split-families.js';
import { buildPageSet, pageSetImages } from '../family-pages.js';
import { createMergeState } from '../merge/matching.js';
import { detectPartnershipConflicts, executeMerge, incomingAddedAsNew } from '../merge/executor.js';
import { StorageManager } from '../storage.js';
import { looseSingleParents } from '../single-parent.js';
import { diffByPerson, diffOther } from '../research-changes.js';
import type { PersonMatch } from '../merge/types.js';
import type { PersonId, StromData } from '../types.js';

/** `families` couples with two children each, no two joined; a picture for everyone. */
function tree(families: number, pre = ''): StromData {
    const persons: Record<string, unknown> = {}, partnerships: Record<string, unknown> = {}, media: Record<string, unknown> = {};
    for (let i = 0; i < families; i++) {
        const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(k => `${pre}${k}${i}`);
        const u = `${pre}u${i}`;
        const one = (id: string, gender: string, lastName: string, year: number, rest: object): void => {
            persons[id] = { id, firstName: `Ann${id}`, lastName, gender, birthDate: String(year), isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...rest };
            media[`${pre}m${id}`] = { id: `${pre}m${id}`, name: id, mimeType: 'image/png', dataUrl: `data:image/png;base64,${'AAAA'.repeat(1 + i)}${id}`, places: [{ personId: id }] };
        };
        one(a, 'male', `Berg${i}`, 1800, { partnerships: [u], childIds: [c, d] });
        one(b, 'female', `Holm${i}`, 1805, { partnerships: [u], childIds: [c, d] });
        one(c, 'male', `Berg${i}`, 1830, { parentIds: [a, b] });
        one(d, 'female', `Berg${i}`, 1832, { parentIds: [a, b] });
        partnerships[u] = { id: u, person1Id: a, person2Id: b, childIds: [c, d], status: 'married', startDate: pre ? '1829' : '1828' };
    }
    return { version: 24, persons, partnerships, sources: {}, media } as unknown as StromData;
}

type Table = 'persons' | 'partnerships' | 'media';

/** The tree with its tables counting how many times each is gone through (Object.keys, values, entries, for…in, a copy). */
function counted(data: StromData, walks: Record<Table, number> = { persons: 0, partnerships: 0, media: 0 }): { data: StromData; walks: Record<Table, number> } {
    const watch = <T extends object>(table: Table, of: T): T => new Proxy(of, {
        ownKeys(target) { walks[table]++; return Reflect.ownKeys(target); },
    });
    return {
        data: { ...data, persons: watch('persons', data.persons), partnerships: watch('partnerships', data.partnerships), media: watch('media', data.media!) },
        walks,
    };
}

/** Passes `run` takes over a tree of `n` families and of twice as many: the same. */
function samePasses(run: (data: StromData) => unknown, n = 20): void {
    const [small, large] = [n, n * 2].map(k => { const c = counted(tree(k)); run(c.data); return c.walks; });
    expect(large).toEqual(small);
}

describe('passes over a large tree', () => {
    it('splitting into families', () => {
        samePasses(d => decomposeIntoFamilies(d, 'a0' as PersonId, 'surname'));
        samePasses(d => decomposeIntoFamilies(d, 'a0' as PersonId, 'lineage'));
    });

    it('the widest view of a part', () => samePasses(d => bestRenderFocus(d)));

    it('the family pages and their pictures', () => {
        // Outputs work on a copy of the tree: the copy is counted too (a Proxy itself cannot be cloned).
        const walks: Record<Table, number>[] = [];
        for (const n of [20, 40]) {
            const plain = tree(n), c = counted(plain);
            vi.stubGlobal('structuredClone', (v: unknown) => {
                const copy = JSON.parse(JSON.stringify(v));
                return copy?.persons && copy.partnerships && copy.media ? counted(copy, c.walks).data : copy;
            });
            try {
                pageSetImages(buildPageSet(c.data, { kind: 'tree' }, { lang: 'en', now: new Date('2026-06-15T12:00:00Z'), privacy: 'full' }));
            } finally {
                vi.unstubAllGlobals();
            }
            walks.push(c.walks);
        }
        expect(walks[1]).toEqual(walks[0]);
    });

    it('children of one parent alone', () => {
        samePasses(d => {
            for (const p of Object.values({ ...d.persons })) if (p.parentIds.length) p.parentIds = [p.parentIds[0]];
            return looseSingleParents(d);
        });
    });

    it('the changes for a research', () => {
        samePasses(d => {
            for (const id of Object.keys({ ...d.persons })) if (id.startsWith('b')) Object.assign(d.persons[id as PersonId], { isPlaceholder: true, firstName: '?', lastName: '', birthDate: undefined });
            const now = { ...d, partnerships: Object.fromEntries(Object.entries(d.partnerships).map(([id, u]) => [`n${id}`, { ...u, id: `n${id}` }])) } as StromData;
            return [diffByPerson(d, now), diffOther(d, now)];
        });
    });
});

describe('a merge of two large trees', () => {
    beforeEach(() => {
        vi.spyOn(StorageManager, 'set').mockResolvedValue(undefined as never);
        vi.spyOn(StorageManager, 'get').mockResolvedValue(null as never);
    });
    afterEach(() => vi.restoreAllMocks());

    const merged = (families: number): { state: ReturnType<typeof createMergeState>; searches: () => number; walks: Record<Table, number>; existing: StromData } => {
        const existing = tree(families), incoming = tree(families, 'x');
        const c = counted(existing);
        const state = createMergeState(c.data, incoming, { match: false });
        const pairs = Object.values(incoming.persons).map(p => ({
            existingId: p.id.slice(1), incomingId: p.id, confidence: 'high', reasons: [], score: 95,
            existingPerson: existing.persons[p.id.slice(1) as PersonId], incomingPerson: p, conflicts: [],
        })) as unknown as PersonMatch[];
        // How many pairs were looked at by `find` and its like.
        let looked = 0;
        const watched = new Proxy(pairs, { get(of, key, self) { if (typeof key === 'string' && /^\d+$/.test(key)) looked++; return Reflect.get(of, key, self); } });
        state.matches = watched;
        state.unmatchedExisting = [];
        state.unmatchedIncoming = [];
        c.walks.partnerships = 0;
        return { state, searches: () => looked / pairs.length, walks: c.walks, existing };
    };

    it('the couples of both trees are found without going through them for each', () => {
        const [small, large] = [20, 40].map(n => {
            const m = merged(n);
            expect(detectPartnershipConflicts(m.state)).toHaveLength(n);
            incomingAddedAsNew(m.state);
            return [m.walks.partnerships, m.searches()];
        });
        expect(large).toEqual(small);
    });

    it('the merge itself goes through the pairs as many times for a larger tree', async () => {
        const passes: number[] = [];
        for (const n of [20, 40]) {
            const m = merged(n);
            // A Proxy cannot be cloned: the merge takes a copy of the tree.
            m.state.existingData = m.existing;
            const r = await executeMerge(m.state);
            expect(r.success).toBe(true);
            expect(Object.keys(r.mergedData!.partnerships)).toHaveLength(n);
            passes.push(m.searches());
        }
        expect(passes[1]).toBe(passes[0]);
    });
});
