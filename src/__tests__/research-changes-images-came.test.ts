/**
 * Images of the research that come after its tree never count as changes made
 * here (160 E2A): an edit made while they come is the one change told, after
 * a send of it nothing is left to send, and the edit taken back leaves the
 * tree in step — whatever fingerprint the tie stood on before the images.
 * Invented data.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import type { StromData, ResearchLink, ResearchSend, TreeId, TreeMetadata, PersonId } from '../types.js';
import { applyImageFills, copyWithImages, type ImageFill, type PendingImage } from '../image-loads.js';
import { baseCopy } from '../research-changes.js';
import { contentFingerprint } from '../research-link.js';

const TREE = 'images-came-tree' as TreeId;

const store = vi.hoisted(() => ({
    copies: new Map<string, { data: unknown; fp: string }>(),
    local: new Map<string, string>(),
}));

vi.mock('../research-copy.js', () => ({
    saveResearchCopy: async (id: string, data: unknown, fp: string) => { store.copies.set(`c:${id}`, { data: structuredClone(data), fp }); },
    loadResearchCopy: async (id: string, fp?: string) => {
        const c = store.copies.get(`c:${id}`);
        return c && (fp === undefined || c.fp === fp) ? structuredClone(c.data) : null;
    },
    saveResearchPrevCopy: async (id: string, data: unknown, fp: string) => { store.copies.set(`p:${id}`, { data: structuredClone(data), fp }); },
    loadResearchPrevCopy: async (id: string, fp: string) => {
        const c = store.copies.get(`p:${id}`);
        return c && c.fp === fp ? structuredClone(c.data) : null;
    },
}));

import type { DataManager } from '../data.js';
import type { TreeManager } from '../tree-manager.js';

const N = 60;
const image = (i: number): string => `data:image/jpeg;base64,/9j/${String(i).padStart(4, '0')}${'A'.repeat(396 + 4 * i)}`;
/** The research's tree as it was loaded: a portrait each, a scan and a crop, none of them here yet; p0 keeps an older portrait. */
const loaded = (): StromData => ({
    persons: Object.fromEntries(Array.from({ length: N }, (_, i) => [`p${i}`, {
        id: `p${i}`, firstName: `Osoba${i}`, lastName: 'Vrbička', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], refn: `P${i}`,
        ...(i === 0 ? { photo: image(500) } : {}),
    }])),
    partnerships: {},
    sources: { s1: { id: 's1', title: 'Matrika Vrbov' } },
} as unknown as StromData);
const ref = (i: number) => ({ sha: String(i).padStart(64, '0'), mime: 'image/jpeg', width: 40, height: 30, bytes: 300 });
/** Every image of the research's version, as they come. */
const fills = (): ImageFill[] => [
    ...Array.from({ length: N }, (_, i) => ({ url: image(i), entry: { key: `person:p${i}:photo`, ref: ref(i), owner: { personIds: [`p${i}`] }, order: i,
        ...(i === 0 ? { expect: image(500) } : {}) } })),
    { url: image(N), entry: { key: 'media:m1', ref: ref(N), owner: { personIds: ['p1'] }, order: N, mediaAfter: [],
        media: { id: 'm1', name: 'Dopis', mime: 'image/jpeg', dataUrl: '', sizeBytes: 0, places: [{ personId: 'p1' }] } } },
    { url: image(N + 1), entry: { key: 'excerpt:s1:e1', ref: ref(N + 1), owner: { personIds: [] }, order: N + 1,
        excerpt: { after: [], record: { id: 'e1', width: 40, height: 30, dataUrl: '', sizeBytes: 0 } } } },
] as unknown as (ImageFill & { entry: PendingImage })[];

type Ui = {
    researchKeepCopy(treeId: TreeId, data: StromData, fp?: string): void;
    researchChangesReady(): Promise<{ name: string; kinds: string[] }[] | null>;
    researchChangesCount(): { persons: number; other: number } | null;
    researchCopyTakeImages(treeId: TreeId, fills: readonly ImageFill[], moved: { from: string; to: string } | null): void;
    researchStoreCopyImages(treeId: TreeId): void;
    researchSettleImages(treeId: TreeId): void;
    researchNoteSending(treeId: TreeId, data: StromData, fingerprint: string): void;
    researchNoteWritten(treeId: TreeId, fingerprint: string, at: string): void;
};

describe('images that come from the research are no changes made here', () => {
    let data: StromData;
    let link: ResearchLink;
    let ui: Ui;

    // The import graph of the UI modules once, as research-changes-took-nothing.test.ts.
    beforeAll(async () => {
        await import('../ui/research-changes-ui.js');
        await import('../ui/research-sync-ui.js');
    }, 60_000);

    async function fresh(): Promise<void> {
        vi.resetModules();
        const { researchChangesMethods } = await import('../ui/research-changes-ui.js');
        const { researchSyncMethods } = await import('../ui/research-sync-ui.js');
        const { researchRemovedMethods } = await import('../ui/research-removed-ui.js');
        const dm = (await import('../data.js')).DataManager as typeof DataManager;
        const tm = (await import('../tree-manager.js')).TreeManager as typeof TreeManager;
        vi.spyOn(dm, 'isViewMode').mockReturnValue(false);
        vi.spyOn(dm, 'getCurrentTreeId').mockReturnValue(TREE);
        vi.spyOn(dm, 'getData').mockImplementation(() => data);
        vi.spyOn(tm, 'getTreeMetadata').mockImplementation(() => ({ id: TREE, research: link } as unknown as TreeMetadata));
        vi.spyOn(tm, 'canSendToResearch').mockImplementation(id => id === TREE);
        vi.spyOn(tm, 'researchFilesLost').mockReturnValue([]);
        vi.spyOn(tm, 'patchResearchLink').mockImplementation((_id, patch) => { link = { ...link, ...patch }; });
        ui = { ...researchSyncMethods, ...researchRemovedMethods, ...researchChangesMethods, refreshResearchSyncUi() {} } as unknown as Ui;
    }

    beforeEach(async () => {
        store.copies.clear();
        store.local.clear();
        vi.stubGlobal('localStorage', {
            getItem: (k: string) => store.local.get(k) ?? null,
            setItem: (k: string, v: string) => { store.local.set(k, v); },
            removeItem: (k: string) => { store.local.delete(k); },
        });
        data = loaded();
        link = { id: '3f2c9a10-7b1e-4c55-9d2a-0e8f6b4a1c77', fingerprint: contentFingerprint(data), syncedAt: '2026-12-01T10:00:00.000Z' };
        await fresh();
        ui.researchKeepCopy(TREE, data, link.fingerprint);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    /** The app's own write of a batch (researchLoadImagesLater), the tree not in step. */
    const arrive = (some: readonly ImageFill[]): void => {
        applyImageFills(data, some);
        ui.researchCopyTakeImages(TREE, some, null);
    };
    const edit = (place: string | undefined): void => {
        const p = { ...data.persons['p3' as PersonId], birthPlace: place };
        if (place === undefined) delete p.birthPlace;
        data = { ...data, persons: { ...data.persons, ['p3' as PersonId]: p } };
    };
    const rows = async () => (await ui.researchChangesReady())?.map(c => `${c.name}: ${c.kinds.join(',')}`) ?? null;

    it('an edit while they come: the one change told', async () => {
        const all = fills();
        arrive(all.slice(0, 20));
        edit('Vrbov');
        arrive(all.slice(20));
        expect(Object.values(data.persons).every(p => !!p.photo)).toBe(true);
        expect(await rows()).toEqual(['Osoba3 Vrbička: birth']);
        expect(ui.researchChangesCount()).toMatchObject({ persons: 1, other: 0 });
    });

    it('the edit sent while they come: written, nothing is left to send', async () => {
        const all = fills();
        edit('Vrbov');
        arrive(all.slice(0, 20));
        const fp = contentFingerprint(data);
        ui.researchNoteSending(TREE, data, fp);
        arrive(all.slice(20));
        link = { ...link, sent: { fingerprint: fp, at: '2026-12-01T10:05:00.000Z', changes: 1, state: 'written' } as ResearchSend };
        ui.researchNoteWritten(TREE, fp, '2026-12-01T10:05:00.000Z');
        ui.researchSettleImages(TREE);
        expect(await rows()).toEqual([]);
        // The state sent is the tree as it is now: nothing goes again.
        expect(link.sent!.fingerprint).toBe(contentFingerprint(data));
        edit('Lhota');
        expect(await rows()).toEqual(['Osoba3 Vrbička: birth']);
    });

    it('the edit taken back after they came: in step again', async () => {
        edit('Vrbov');
        arrive(fills());
        edit(undefined);
        expect(await rows()).toEqual([]);
        expect(link.fingerprint).toBe(contentFingerprint(data));
    });

    it('the page opened again: the stored copy has them', async () => {
        edit('Vrbov');
        arrive(fills());
        ui.researchStoreCopyImages(TREE);
        await fresh();
        expect(await rows()).toEqual(['Osoba3 Vrbička: birth']);
    });

    it('a copy not read yet when they come takes them once it is', async () => {
        edit('Vrbov');
        await fresh();
        arrive(fills());
        expect(await rows()).toEqual(['Osoba3 Vrbička: birth']);
    });

    it('a photo of one\'s own put in its place stays a change; the copy given is left as it was', async () => {
        const base = baseCopy(loaded());
        const before = JSON.stringify(base);
        const filled = copyWithImages(base, fills(), data);
        expect(JSON.stringify(base)).toBe(before);
        expect(JSON.stringify(filled)).not.toContain('base64');
        data = { ...data, persons: { ...data.persons, ['p5' as PersonId]: { ...data.persons['p5' as PersonId], photo: image(900) } } };
        arrive(fills());
        expect(await rows()).toEqual(['Osoba5 Vrbička: photo']);
    });
});
