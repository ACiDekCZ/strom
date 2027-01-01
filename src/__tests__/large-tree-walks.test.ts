/**
 * What is asked for every person or couple of a large tree is answered from one pass over the tree, not from a
 * search of it each time. Counted in passes over the tree's records (never in time): a tree twice as large takes
 * as many passes as before.
 */
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { bestRenderFocus, decomposeIntoFamilies, seedIdsFor } from '../split-families.js';
import { extractSubtree, subtreeSource } from '../subtree.js';
import { buildPageSet, pageSetImages } from '../family-pages.js';
import { buildPageSetFilesAsync } from '../family-pages-html.js';
import { candidatesFor, createMergeState, findMatches } from '../merge/matching.js';
import { marriedSurnameLookup, sameSurname, withSurnameRules } from '../surnames.js';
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

    it('cutting the parts out: a file is looked at as many times however many parts there are', () => {
        const looks = [20, 40].map(n => {
            const d = tree(n);
            const plain = decomposeIntoFamilies(d, 'a0' as PersonId, 'surname').map(c => extractSubtree(d, seedIdsFor(c)));
            let count = 0;
            for (const file of Object.values(d.media!)) {
                const places = file.places;
                Object.defineProperty(file, 'places', { enumerable: true, get: () => { count++; return places; } });
            }
            const source = subtreeSource(d);
            const parts = decomposeIntoFamilies(d, 'a0' as PersonId, 'surname').map(c => extractSubtree(d, seedIdsFor(c), { source }));
            expect(parts).toEqual(plain);
            return count / n;
        });
        expect(looks[1]).toBe(looks[0]);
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

    it('the files of the family pages, the index of people cut by letters', async () => {
        const walks: (Record<Table, number> & { sources: number })[] = [];
        for (const n of [140, 280]) {
            const data = tree(n);
            // Each wedding cites a record of its own, without a number.
            for (const u of Object.values(data.partnerships)) {
                data.sources![`q${u.id}`] = { id: `q${u.id}`, title: `Record ${u.id}` };
                u.sourceIds = [`q${u.id}`];
            }
            const set = buildPageSet(data, { kind: 'tree' }, { lang: 'en', now: new Date('2026-06-15T12:00:00Z'), privacy: 'full', minimal: true });
            expect(set.indexLetters.persons.length).toBeGreaterThan(1);
            const c = counted(set.protectedTree.tree);
            let sources = 0;
            const watched = new Proxy(c.data.sources!, { ownKeys(target) { sources++; return Reflect.ownKeys(target); } });
            Object.assign(set.protectedTree, { tree: { ...c.data, sources: watched } });
            await buildPageSetFilesAsync(set);
            walks.push({ ...c.walks, sources });
        }
        expect(walks[1]).toEqual(walks[0]);
    }, 60_000);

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

describe('people compared by name', () => {
    const NAMES = ['Jan', 'Jan Karel', 'Karel Jan', 'Jana', 'Johan', 'Johann', 'Jo', 'Karl', 'Karla', 'Marie', 'Maria', 'Marie Anna', '?', ''];
    const SURNAMES = ['Kvibský', 'Kvibská', 'Kvibski', 'Kvib', 'Zdalnický', 'Zdalnicka', 'Zdal', ''];
    const YEARS = ['1850', '1851', '1853', '1856', '1870-02-03', 'about spring', ''];
    const person = (id: string, i: number): object => ({
        id, firstName: NAMES[i % NAMES.length], lastName: SURNAMES[(i * 5 + (i >> 4)) % SURNAMES.length], birthDate: YEARS[(i * 3 + (i >> 3)) % YEARS.length],
        gender: i % 3 ? 'male' : 'female', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [],
        ...(i % 7 === 0 ? { marriedSurname: 'Zdalnická' } : {}),
    });
    const people = (n: number, pre: string, make = person): StromData => ({
        version: 24, persons: Object.fromEntries(Array.from({ length: n }, (_, i) => [pre + i, make(pre + i, i)])), partnerships: {}, sources: {}, media: {},
    }) as unknown as StromData;

    it('a comparison of two trees does not score everyone with everyone', () => {
        const reads = [30, 60].map(n => {
            let count = 0;
            const unlike = (id: string, i: number): object => {
                const word = [...String(1000 + i)].map(d => 'bdfgklmrst'[Number(d)].repeat(3)).join('a');
                const p = { ...person(id, 1), firstName: word, lastName: [...word].reverse().join(''), birthDate: String(1000 + i * 10) };
                return Object.defineProperty(p, 'gender', { enumerable: true, get: () => { count++; return 'male'; } });
            };
            findMatches(people(n, 't', unlike), people(n, 'f', unlike));
            return count / n;
        });
        expect(reads[1]).toBeLessThanOrEqual(reads[0] * 1.2);
    });

    it('nobody the scores would offer is left out of the comparison', () => {
        // candidatesFor scores every person of the tree: what it offers, the comparison must have looked at.
        const tree = people(300, 't');
        let offered = 0;
        for (let i = 0; i < NAMES.length * SURNAMES.length; i++) {
            const one = { ...person('f', i), lastName: SURNAMES[i % SURNAMES.length], firstName: NAMES[Math.floor(i / SURNAMES.length)] };
            const state = createMergeState(tree, people(1, 'f', () => one));
            const file = { ...state, incomingData: { ...state.incomingData, persons: { f: one } } } as unknown as typeof state;
            const best = candidatesFor('f' as PersonId, { ...file, matches: [] }, 1)[0];
            const direct = findMatches(tree, { ...state.incomingData, persons: { f: one } } as unknown as StromData);
            if (best && !best.reasons.includes('gender_differs')) {
                offered++;
                expect(direct[0]?.score ?? 0, JSON.stringify(one)).toBeGreaterThanOrEqual(best.score);
            }
        }
        expect(offered).toBeGreaterThan(50);
    });

    it('the holders of a married surname, for every surname of the tree, in one pass', () => {
        const c = counted({ ...people(300, 't'), surnameVariants: [['Zdalnický', 'Kvib']] });
        const found = withSurnameRules(c.data, () => {
            const holders = marriedSurnameLookup(c.data);
            return SURNAMES.filter(Boolean).map(s => holders(s).length);
        });
        // The rules of the tree, its people once; nothing for each of the surnames.
        expect(c.walks.persons).toBeLessThan(SURNAMES.length - 1);
        expect(found).toEqual(SURNAMES.filter(Boolean).map(s =>
            Object.values(c.data.persons).filter(p => p.marriedSurname && sameSurname(s, p.marriedSurname, c.data)).length));
        expect(Math.max(...found)).toBeGreaterThan(0);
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
