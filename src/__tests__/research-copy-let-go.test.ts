/**
 * The kept copy of a large tree's research version leaves the memory while the tree is as the research has it, and
 * is read again once something is to be compared: the answers are those of a copy held all along (spec 160 E3).
 * Invented data.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { PersonId, StromData, ResearchLink, TreeId, TreeMetadata } from '../types.js';

const disk = vi.hoisted(() => ({ copy: null as { data: string; fp: string } | null, prev: null as { data: string; fp: string } | null, ok: true, reads: 0 }));
vi.mock('../research-copy.js', () => ({
    saveResearchCopy: async (_id: string, data: unknown, fp: string) => { if (disk.ok) disk.copy = { data: JSON.stringify(data), fp }; return disk.ok; },
    loadResearchCopy: async (_id: string, fp?: string) => { disk.reads++; return disk.copy && (fp === undefined || fp === disk.copy.fp) ? JSON.parse(disk.copy.data) as unknown : null; },
    saveResearchPrevCopy: async (_id: string, data: unknown, fp: string) => { if (disk.ok) disk.prev = { data: JSON.stringify(data), fp }; return disk.ok; },
    loadResearchPrevCopy: async (_id: string, fp: string) => disk.prev && disk.prev.fp === fp ? JSON.parse(disk.prev.data) as unknown : null,
}));

import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { forgetResearchChanges, researchChangesMethods } from '../ui/research-changes-ui.js';
import { researchSyncMethods } from '../ui/research-sync-ui.js';
import { contentFingerprint } from '../research-link.js';

const TREE = 'large-tree' as TreeId;

function tree(people: number, edited?: string): StromData {
    const persons: Record<string, unknown> = {};
    for (let i = 1; i <= people; i++) {
        persons[`p${i}`] = { id: `p${i}`, firstName: 'Josef', lastName: 'Fíšek', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [],
            refn: `P${i}`, ...(edited && i === 2 ? { birthPlace: edited } : {}) };
    }
    return { persons, partnerships: {} } as unknown as StromData;
}

const settled = async (): Promise<void> => { for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0)); };

describe('the copy of a large tree let go', () => {
    let data: StromData;
    let meta: { id: TreeId; research: ResearchLink; pendingImages?: unknown };
    let store: Map<string, string>;
    let ui: typeof researchChangesMethods;

    const open = (people: number): void => {
        data = tree(people);
        meta = { id: TREE, research: { id: '3f2c9a10-7b1e-4c55-9d2a-0e8f6b4a1c77', fingerprint: contentFingerprint(data), syncedAt: '2026-10-01T10:00:00.000Z' } };
        ui = { ...researchSyncMethods, ...researchChangesMethods, refreshResearchSyncUi() {} } as unknown as typeof researchChangesMethods;
    };

    beforeEach(() => {
        Object.assign(disk, { copy: null, prev: null, ok: true, reads: 0 });
        store = new Map();
        vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } });
        vi.stubGlobal('document', { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] });
        vi.spyOn(DataManager, 'isViewMode').mockReturnValue(false);
        vi.spyOn(DataManager, 'getCurrentTreeId').mockReturnValue(TREE);
        vi.spyOn(DataManager, 'getData').mockImplementation(() => data);
        vi.spyOn(TreeManager, 'getTreeMetadata').mockImplementation(() => meta as unknown as TreeMetadata);
        vi.spyOn(TreeManager, 'canSendToResearch').mockImplementation(id => id === TREE);
        forgetResearchChanges(TREE);
    });

    afterEach(() => {
        forgetResearchChanges(TREE);
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    const changes = async (): Promise<string[] | undefined> => (await ui.researchChangesReady())?.map(c => `${c.personId}: ${c.kinds.join(',')}`);

    it('in step nothing is read; an edit reads it and tells the same change as a copy held all along', async () => {
        open(3200);
        ui.researchKeepCopy(TREE, data);
        await settled();
        expect(ui.researchChangesBase()).toBe('same');
        expect(ui.researchChangesNow()).toEqual([]);
        expect(disk.reads).toBe(0);
        data = tree(3200, 'Brno');
        expect(ui.researchChangesNow()).toBeNull();
        expect(await changes()).toEqual(['p2: birth']);
        expect(disk.reads).toBe(1);
        // Taken back: in step, and another edit soon after reads nothing again.
        data = tree(3200);
        expect(ui.researchChangesNow()).toEqual([]);
        data = tree(3200, 'Praha');
        expect(ui.researchChangesNow()?.map(c => c.personId)).toEqual(['p2']);
        expect(disk.reads).toBe(1);
    });

    it('a small tree keeps its copy, and so does one whose copy was not stored or whose images are still to come', async () => {
        for (const how of ['small', 'not stored', 'images'] as const) {
            forgetResearchChanges(TREE);
            disk.reads = 0;
            disk.ok = how !== 'not stored';
            open(how === 'small' ? 50 : 3200);
            if (how === 'images') meta.pendingImages = { p1: 'x' };
            ui.researchKeepCopy(TREE, data);
            await settled();
            data = tree(how === 'small' ? 50 : 3200, 'Brno');
            expect(ui.researchChangesNow()?.map(c => c.personId), how).toEqual(['p2']);
            expect(disk.reads, how).toBe(0);
        }
    });

    it('opened again in step, the copy is read, let go and read once more for an edit', async () => {
        open(3200);
        ui.researchKeepCopy(TREE, data);
        await settled();
        forgetMemoryOnly();
        expect(await changes()).toEqual([]);
        await settled();
        expect(disk.reads).toBe(1);
        data = tree(3200, 'Brno');
        expect(await changes()).toEqual(['p2: birth']);
        expect(disk.reads).toBe(2);
    });

    /** As after a reload of the page: storage as it is, nothing held. */
    function forgetMemoryOnly(): void {
        const was = new Map(store);
        forgetResearchChanges(TREE);
        for (const [k, v] of was) store.set(k, v);
    }

    it('a send right after an edit: the copy it replaces is the one before it, for a send taken back', async () => {
        open(3200);
        const before = meta.research.fingerprint!;
        ui.researchKeepCopy(TREE, data);
        await settled();
        data = tree(3200, 'Brno');
        await ui.researchCopyBack(TREE);
        const sent = contentFingerprint(data);
        ui.researchNoteSending(TREE, data, sent);
        expect(ui.researchSentRows(TREE, sent).map(c => c.personId)).toEqual(['p2']);
        ui.researchNoteWritten(TREE, sent, '2026-10-02T10:00:00.000Z');
        await settled();
        expect(disk.prev?.fp).toBe(before);
        expect(disk.copy?.fp).toBe(sent);
        expect((JSON.parse(disk.copy!.data) as StromData).persons['p2' as PersonId].birthPlace).toBe('Brno');
    });

    it('asked as the page is being left, the numbers of the research are known without a read', async () => {
        open(3200);
        ui.researchKeepCopy(TREE, data);
        await settled();
        expect((await ui.researchBaseRefs(TREE, true))?.size).toBe(3200);
        expect(disk.reads).toBe(0);
    });
});
