/**
 * Share's "Only the changes" under the protection of the original share
 * (spec 151 §3, B5): the share's record keeps the mode it was written with,
 * the change packet filters both sides of its diff with it, so a living
 * person changed here goes back in the shape the share gave them and the
 * details of the living stay home; the deceased go whole. A share of an
 * older version has no mode: not known (the caller falls back to Settings).
 * StorageManager is an in-memory Map. Invented data, fixed clock.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { StromData } from '../types.js';
import { applyOutputPrivacy } from '../privacy.js';
import { buildChangePacket, buildProtectedChangePacket } from '../share-diff.js';

const stores = new Map<string, Map<string, unknown>>();
function st(name: string): Map<string, unknown> {
    let m = stores.get(name);
    if (!m) { m = new Map(); stores.set(name, m); }
    return m;
}

vi.mock('../storage.js', () => ({
    StorageManager: {
        async init() {},
        async get<T>(store: string, key: string): Promise<T | null> {
            return (st(store).get(key) as T) ?? null;
        },
        set(store: string, key: string, value: unknown): Promise<void> {
            st(store).set(key, structuredClone(value));
            return Promise.resolve();
        },
        async delete(store: string, key: string): Promise<void> {
            st(store).delete(key);
        },
        async setTogether(writes: { store: string; key: string; value: unknown }[], deletes: { store: string; key: string }[] = []): Promise<void> {
            for (const d of deletes) st(d.store).delete(d.key);
            for (const w of writes) st(w.store).set(w.key, structuredClone(w.value));
        },
        async getMany<T>(store: string, keys: string[]): Promise<Map<string, T | null>> {
            return new Map(keys.map(k => [k, (st(store).get(k) as T) ?? null]));
        },
        async heldKeys(store: string, ids: string[]): Promise<Set<string>> {
            const all = new Set<string>(await (this as unknown as { keys(s: string): Promise<string[]> }).keys(store));
            return new Set(ids.filter(id => all.has(id)));
        },
        async keys(store: string): Promise<string[]> {
            return [...st(store).keys()];
        },
        async getAll<T>(store: string): Promise<T[]> {
            return [...st(store).values()] as T[];
        },
        async flush(): Promise<void> {},
    },
}));

/** The sender's tree: a deceased great-grandfather with a source, a living great-granddaughter. */
function tree(): StromData {
    return {
        version: 7,
        persons: {
            d1: {
                id: 'd1', firstName: 'Orvald', lastName: 'Tarnweck', gender: 'male', isPlaceholder: false,
                birthDate: '1850-03-02', deathDate: '1920-11-05', partnerships: [], parentIds: [], childIds: ['l1'],
                sourceIds: ['s1'],
            },
            l1: {
                id: 'l1', firstName: 'Ysolde', lastName: 'Tarnweck', gender: 'female', isPlaceholder: false,
                birthDate: '1984-07-19', partnerships: [], parentIds: ['d1'], childIds: [],
            },
        },
        partnerships: {},
        sources: { s1: { id: 's1', title: 'Baptisms Harrowmoor 1840-1860', reference: 'fol. 12' } },
    } as unknown as StromData;
}

/** What the recipient did with the shared (protected) tree: the living one completed, a living child added, the deceased's death place. */
function edited(shared: StromData): StromData {
    const out = structuredClone(shared);
    const l1 = out.persons['l1' as never];
    l1.birthPlace = 'Quenby';
    l1.notes = 'Works at the Quenby mill';
    l1.childIds = ['n1' as never];
    out.persons['n1' as never] = {
        id: 'n1', firstName: 'Corran', lastName: 'Tarnweck', gender: 'male', isPlaceholder: false,
        birthDate: '2010-04-01', birthPlace: 'Wenlow', partnerships: [], parentIds: ['l1'], childIds: [],
    } as never;
    out.persons['d1' as never].deathPlace = 'Harrowmoor';
    return out;
}

describe('the change packet keeps the original share\'s protection (spec 151 §3)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
    });
    afterEach(() => vi.useRealTimers());

    for (const mode of ['initials', 'minimal', 'anonymous'] as const) {
        it(`${mode}: a changed living person goes in the shape of the original share; the deceased's change goes whole`, () => {
            const shared = applyOutputPrivacy(tree(), mode, 2026);
            const packet = buildProtectedChangePacket(shared, edited(shared), mode, { baseExportId: 'x1' }, 2026);
            const text = JSON.stringify(packet);
            // The living one's new details stay home: the packet has her in the shared shape (only the new child's link).
            const l1 = packet.persons.changed.find(p => p.id === 'l1');
            expect(l1).toBeDefined();
            expect({ ...l1, childIds: [] }).toEqual({ ...shared.persons['l1' as never], childIds: [] });
            for (const word of ['Quenby', 'mill']) expect(text).not.toContain(word);
            // The living child added here is the recipient's own: it goes whole (spec 179 K1.2).
            const n1 = packet.persons.added.find(p => p.id === 'n1');
            expect(n1).toMatchObject({ firstName: 'Corran', birthDate: '2010-04-01', birthPlace: 'Wenlow' });
            // The deceased's change goes as it is, the source kept.
            const d1 = packet.persons.changed.find(p => p.id === 'd1');
            expect(d1?.deathPlace).toBe('Harrowmoor');
            expect(d1?.sourceIds).toEqual(['s1']);
        });
    }

    it('without protection (Show everything) the packet is the plain diff', () => {
        const base = tree();
        const current = edited(base);
        expect(buildProtectedChangePacket(base, current, 'full', { baseExportId: 'x1' }, 2026))
            .toEqual(buildChangePacket(base, current, { baseExportId: 'x1' }));
    });

    it('a plain diff of the same edits would carry the living one\'s details (what the protection prevents)', () => {
        const shared = applyOutputPrivacy(tree(), 'initials', 2026);
        expect(JSON.stringify(buildChangePacket(shared, edited(shared), { baseExportId: 'x1' }))).toContain('Quenby');
    });
});

describe('the share\'s record keeps its protection (spec 151 §3)', () => {
    beforeEach(() => stores.clear());

    it('saved with the mode: read back; a share of an older version: not known', async () => {
        const { saveBaseline, getBaselinePrivacy, loadBaseline } = await import('../share-baselines.js');
        await saveBaseline('t1', 'e-new', tree(), 1000, 'minimal');
        await saveBaseline('t1', 'e-old', tree(), 2000);
        expect(await getBaselinePrivacy('e-new')).toBe('minimal');
        expect(await getBaselinePrivacy('e-old')).toBeNull();
        expect(await getBaselinePrivacy('e-none')).toBeNull();
        expect((await loadBaseline('e-new'))?.persons['l1' as never]?.firstName).toBe('Ysolde');
    });
});
