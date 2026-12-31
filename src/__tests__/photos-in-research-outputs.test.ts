/**
 * A very large tree's photos stay in its research (spec 160 K5.2, K5.5): the
 * small pictures shown for them never go out as the photo. Every file, copy,
 * send and detached tree made without the photos simply lacks them; one made
 * after the wait has the originals, byte for byte. For the open tree and for
 * one that is only stored (its record and notes untouched by an output).
 * Through the real DataManager and TreeManager over an in-memory store.
 * Invented data only.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createHash } from 'node:crypto';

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
        setTogether(writes: { store: string; key: string; value: unknown }[]): Promise<void> {
            for (const w of writes) st(w.store).set(w.key, structuredClone(w.value));
            return Promise.resolve();
        },
        async delete(store: string, key: string): Promise<void> {
            st(store).delete(key);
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
        async getMany<T>(store: string, keys: string[]): Promise<Map<string, T | null>> {
            return new Map(keys.map(k => [k, (st(store).get(k) as T) ?? null]));
        },
        async flush(): Promise<void> {},
    },
}));

import { TreeManager } from '../tree-manager.js';
import { SettingsManager } from '../settings.js';
import { DataManager, storedTreeForExport, storedTreeWithRefs } from '../data.js';
import { UndoManager } from '../undo.js';
import { AuditLogManager } from '../audit-log.js';
import { expandedData } from '../image-expand.js';
import { exportGedcomWithImages } from '../ged-export-images.js';
import { extractSubtree } from '../subtree.js';
import { IMAGES_CARRIED_EVENT, imageLoads, resetImageLoads, startImageLoad, takePendingImages, waitingToSend, withWaitingToSend, type PendingImage } from '../image-loads.js';
import { pendingImageUrl, sha256Hex, type ImageFetchDeps } from '../research-image-refs.js';
import { remoteThumbAddr, remoteThumbSha } from '../image-ref.js';
import { loadRemoteThumb, resetRemoteThumbs, setRemoteThumbSource } from '../remote-thumbs.js';
import { forgetStoredImages, keepFetchedImages, setStoredImagesBridge, storedImagesMissing } from '../stored-images.js';
import { imagesBeforeOutput, imagesOfPeople, outputImagesToAwait, withOriginals } from '../ui/output-images.js';
import { STROM_DATA_VERSION } from '../version.js';
import { toPersonId } from '../ids.js';
import type { StromData, TreeId, TreeMetadata } from '../types.js';

vi.mock('../ui/toast.js', () => ({
    showToast: () => ({ el: null, update: () => undefined, close: () => undefined }),
    showProgressToast: () => ({
        el: null, update: () => undefined, done: () => undefined, close: () => undefined,
        // Photos that did not come: what the test would press.
        fail: (_t: string, _a: unknown, extra: { more: { run: () => void }; third: { run: () => void } }) => { asked++; setTimeout(answer === 'without' ? extra.more.run : extra.third.run, 0); },
    }),
}));
let smallShown = 0;
let answer: 'without' | 'cancel' = 'cancel';
let asked = 0;

/** A small JPEG; `salt` makes its bytes (and hash) its own. */
function jpeg(width: number, height: number, salt: number): Buffer {
    return Buffer.from([0xFF, 0xD8,
        0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
        0xFF, 0xFE, 0x00, 0x04, salt >> 8, salt & 0xFF,
        0xFF, 0xC0, 0x00, 0x11, 0x08, height >> 8, height & 0xFF, width >> 8, width & 0xFF,
        0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
        ...Array.from({ length: 600 }, (_, i) => (i * 7 + salt) & 0xFF),
        0xFF, 0xD9]);
}
const shaOf = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const urlOf = (b: Buffer): string => `data:image/jpeg;base64,${b.toString('base64')}`;
const standIn = (b: Buffer): string => pendingImageUrl({ sha: shaOf(b), mime: 'image/jpeg', bytes: b.length });

const FACE1 = jpeg(64, 64, 41), FACE2 = jpeg(64, 64, 42), COUPLE = jpeg(90, 60, 43), FILE = jpeg(200, 100, 44), CROP = jpeg(120, 80, 45);
const ALL = [FACE1, FACE2, COUPLE, FILE, CROP];
const WHOLE = new Map(ALL.map(b => [shaOf(b), b]));
/** The small picture of every photo: other bytes, so that one gone out is found. */
const SMALL = jpeg(16, 16, 99);
const SMALL_B64 = SMALL.toString('base64');

const T1 = 'tree_out_1' as TreeId, T2 = 'tree_out_2' as TreeId;
const P1 = toPersonId('p1'), P2 = toPersonId('p2'), P3 = toPersonId('p3');
const RESEARCH = { id: 'r-1', head: 'h1', at: '2026-12-01T10:00:00Z', fingerprint: '', persons: 3, source: 'live' };

/** The research's version: every photo a stand-in (as read, not through the check of a stored tree). */
function version(): StromData {
    const person = (id: string, firstName: string, extra: object = {}) =>
        ({ id, firstName, lastName: 'Řeřichová', gender: 'female', partnerships: [], parentIds: [], childIds: [], refn: `P000${id[1]}`, ...extra });
    return ({
        version: STROM_DATA_VERSION,
        persons: {
            p1: person('p1', 'Velimír', { gender: 'male', partnerships: ['u1'], photo: standIn(FACE1) }),
            p2: person('p2', 'Vlastislava', { partnerships: ['u1'], photo: standIn(FACE2) }), p3: person('p3', 'Zdislava'),
        },
        partnerships: { u1: { id: 'u1', person1Id: 'p1', person2Id: 'p2', childIds: [], status: 'married', researchId: 'F0001', photo: standIn(COUPLE) } },
        media: { m1: { id: 'm1', name: 'dopis.jpg', mimeType: 'image/jpeg', dataUrl: standIn(FILE), sizeBytes: 1, places: [{ personId: P2 }] } },
        sources: { s1: { id: 's1', title: 'Křestní matrika Mechovice 1851', excerpts: [{ id: 'e1', dataUrl: standIn(CROP), width: 120, height: 80, sizeBytes: 1 }] } },
    } as unknown as StromData);
}

const asks: { url: string; thumb?: number; images: string[] }[] = [];
let down = false;
const deps: ImageFetchDeps = {
    fetch: (async (url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { images: string[]; thumb?: number };
        asks.push({ url, ...body });
        if (down) throw new TypeError('offline');
        const images = body.images.filter(s => WHOLE.has(s)).map(sha => ({
            sha, mime: 'image/jpeg', data: body.thumb ? SMALL_B64 : WHOLE.get(sha)!.toString('base64'), ...(body.thumb ? { thumb: body.thumb } : {}),
        }));
        return new Response(JSON.stringify({ images, missing: [], more: [] }), { headers: { 'content-type': 'application/json' } });
    }) as typeof fetch,
    sha256Hex, sleep: async () => {},
};

/** T1 open, T2 stored: both large trees whose photos stay in their research. */
async function twoTrees(): Promise<void> {
    stores.clear();
    const meta = (id: TreeId, name: string, research: string): TreeMetadata => ({
        id, name, createdAt: '2026-01-01', lastModifiedAt: '2026-01-01', personCount: 3, partnershipCount: 1, sizeBytes: 0,
        research: { ...RESEARCH, id: research },
    } as unknown as TreeMetadata);
    Object.assign(TreeManager as unknown as object, {
        index: { version: 1, activeTreeId: T1, trees: [meta(T1, 'Strom A', 'r-1'), meta(T2, 'Strom B', 'r-2')] },
        initialized: true, saveQueues: new Map(), unreadableTrees: new Set(),
    });
    const { data, pending } = takePendingImages(version(), { ...version(), persons: {}, partnerships: {}, media: {}, sources: {} } as StromData);
    Object.assign(DataManager as unknown as object, {
        data: structuredClone(data), currentTreeId: T1, viewMode: false, pendingBefore: null, editSession: null, batchActive: false,
        batchDepth: 0, windowSink: null, imageHistory: null, imagesUnstored: false, lastAutoSnapshotDay: new Map(),
    });
    UndoManager.setActiveTree(null);
    UndoManager.setActiveTree(T1);
    TreeManager.saveTreeData(T1, structuredClone(data));
    TreeManager.saveTreeData(T2, structuredClone(data));
    await TreeManager.flush();
    const q = openLoad(pending);
    TreeManager.setPendingImages(T1, q.notes(true));
    TreeManager.setPendingImages(T2, q.notes(true));
}
function openLoad(pending: PendingImage[]) {
    return startImageLoad({
        treeId: T1, url: 'http://127.0.0.1:1/one/images', pending, onDemand: true,
        deps: {
            fetch: deps, currentTreeId: () => DataManager.getCurrentTreeId(),
            write: (id, fills) => DataManager.writeArrivedImages(id as TreeId, fills) ?? [],
            store: id => DataManager.storeArrivedImages(id as TreeId), emit: () => {},
        },
    })!;
}

/** No small picture, no address of one, no stand-in anywhere in what goes out. */
function clean(out: unknown): void {
    const text = typeof out === 'string' ? out : JSON.stringify(out);
    expect(text).not.toContain(SMALL_B64.slice(0, 60));
    expect(text).not.toContain(SMALL_B64.slice(-60));
    expect(text).not.toMatch(/"s:|strom-image:|STROMPENDING/);
}
const whole = (d: StromData): string[] => [d.persons[P1].photo, d.persons[P2].photo, Object.values(d.partnerships)[0].photo, d.media?.m1?.dataUrl, d.sources?.s1.excerpts?.[0]?.dataUrl] as string[];
const ORIGINALS = ALL.map(urlOf);
const raw = (id: TreeId): string => JSON.stringify([...st('trees')].filter(([k]) => k.startsWith(id)));
const gedcom = async (d: StromData): Promise<string> => (await new Blob((await exportGedcomWithImages(d, 'Strom', { content: { photos: true, attachments: true, sources: true } as never })).parts as BlobPart[]).text()).replace(/\r?\n\d+ CON[CT] ?/g, '');

beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-28T10:30:00Z'));
    vi.stubGlobal('window', new EventTarget());
    vi.spyOn(SettingsManager, 'isEncryptionEnabled').mockReturnValue(false);
    vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
    asks.length = 0; asked = 0; down = false; answer = 'cancel';
    forgetStoredImages();
    setStoredImagesBridge(id => (id === T2 ? { url: 'http://127.0.0.1:2/two/images', deps: { fetch: deps } } : null));
    await twoTrees();
    // Every photo has its small picture shown.
    setRemoteThumbSource({ url: () => 'http://127.0.0.1:1/one/images', deps, refOf: sha => ({ sha, mime: 'image/jpeg', bytes: WHOLE.get(sha)!.length }) });
    const small = await Promise.all(ALL.map(b => loadRemoteThumb(remoteThumbSha(remoteThumbAddr(shaOf(b))) ? `s:${shaOf(b)}` : '')));
    smallShown = small.filter(b => b?.size === SMALL.length).length;
});
afterEach(() => {
    resetImageLoads(); resetRemoteThumbs(); setStoredImagesBridge(null); forgetStoredImages();
    vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks();
});

describe('made without waiting: the photos are lacking, a small picture never stands for one', () => {
    it('small pictures are here (the check below is not empty)', () => {
        expect(asks.some(a => a.thumb)).toBe(true);
        expect(smallShown).toBe(ALL.length);
    });
    it('the tree as held, saved, exported, cut and written as a GEDCOM', async () => {
        const held = DataManager.getData();
        clean(held); clean(raw(T1)); clean(raw(T2));
        clean(await expandedData(held));
        clean(extractSubtree(held, new Set([P1, P2])));
        clean(await gedcom(held));
        for (const id of [T1, T2]) {
            const d = (await storedTreeForExport(id))!;
            clean(d);
            expect(whole(d).filter(Boolean)).toEqual([]);
            clean(await gedcom((await storedTreeWithRefs(id))!));
        }
    });
    it('a change, its undo and the save after it', async () => {
        DataManager.updatePerson(P3, { firstName: 'Zdislava Nová' });
        await TreeManager.flush();
        clean(raw(T1));
        DataManager.undo();
        await TreeManager.flush();
        clean(raw(T1)); clean(DataManager.getData());
        expect(Object.keys(TreeManager.getTreeMetadata(T1)!.pendingImages!)).toHaveLength(5);
    });
    it('a send names the originals by their hash and lacks none', () => {
        const data = DataManager.getData();
        const w = waitingToSend(T1, data, TreeManager.getTreeMetadata(T1)?.pendingImages);
        const sent = withWaitingToSend(data, w.pending);
        expect(sent.data.persons[P1].photo).toBe(standIn(FACE1));
        expect(sent.data.media!.m1.dataUrl).toBe(standIn(FILE));
        expect(JSON.stringify(sent.data)).not.toContain(SMALL_B64.slice(0, 60));
        expect(JSON.stringify(sent.data)).not.toContain(shaOf(SMALL));
    });
});

describe('made after the wait: the originals', () => {
    it('of the open tree', async () => {
        expect(outputImagesToAwait({ treeId: T1 })).toBe(true);
        expect(await imagesBeforeOutput('X', { el: null, treeId: T1 })).toBe('ready');
        expect(whole(await expandedData(DataManager.getData()))).toEqual(ORIGINALS);
        clean(await gedcom(DataManager.getData()));
    });
    it('of a stored tree: asked of its own research, the record and its notes left as they were', async () => {
        const before = raw(T2), notes = JSON.stringify(TreeManager.getTreeMetadata(T2)!.pendingImages);
        asks.length = 0;
        expect(await imagesBeforeOutput('X', { el: null, treeId: T2 })).toBe('ready');
        expect(new Set(asks.map(a => a.url))).toEqual(new Set(['http://127.0.0.1:2/two/images']));
        const d = (await storedTreeForExport(T2))!;
        expect(whole(d)).toEqual(ORIGINALS);
        expect(await gedcom((await storedTreeWithRefs(T2))!)).toContain(FILE.toString('base64').slice(0, 60));
        expect(raw(T2)).toBe(before);
        expect(JSON.stringify(TreeManager.getTreeMetadata(T2)!.pendingImages)).toBe(notes);
        // Asked once a visit.
        asks.length = 0;
        expect(await imagesBeforeOutput('X', { el: null, treeId: T2 })).toBe('ready');
        expect(asks).toEqual([]);
    });
    it('of every tree', async () => {
        expect(await imagesBeforeOutput('X', { el: null, allTrees: true })).toBe('ready');
        expect(whole(await expandedData(DataManager.getData()))).toEqual(ORIGINALS);
        expect(whole((await storedTreeForExport(T2))!)).toEqual(ORIGINALS);
    });
    it('of the people taken only', async () => {
        const of = { treeId: T2, only: (e: Parameters<ReturnType<typeof imagesOfPeople>>[0]) => e.key.startsWith('person:') && imagesOfPeople({ [P1]: 1 })(e) };
        await imagesBeforeOutput('X', { el: null, ...of });
        const d = (await storedTreeForExport(T2))!;
        expect(d.persons[P1].photo).toBe(urlOf(FACE1));
        expect(d.persons[P2].photo).toBeUndefined();
    });
    it('a copy of the stored tree has them all and waits for none', async () => {
        await imagesBeforeOutput('X', { el: null, treeId: T2 });
        const id = (await TreeManager.duplicateTree(T2, 'Kopie'))!;
        await TreeManager.flush();
        expect(whole((await storedTreeForExport(id))!)).toEqual(ORIGINALS);
        expect(TreeManager.getTreeMetadata(id)?.pendingImages).toBeUndefined();
        expect(TreeManager.getTreeMetadata(id)?.research).toBeUndefined();
    });
    it('a tree about to leave its research has them stored', async () => {
        await imagesBeforeOutput('X', { el: null, treeId: T2 });
        expect(await keepFetchedImages(T2)).toBe(true);
        forgetStoredImages();
        expect(storedImagesMissing(T2)).toBe(false);
        expect(whole((await storedTreeForExport(T2))!)).toEqual(ORIGINALS);
    });
    it('a merge\'s target as it was compared', async () => {
        const compared = structuredClone(DataManager.getData());
        const d = (await withOriginals('X', T1, compared))!;
        expect(whole(await expandedData(d))).toEqual(ORIGINALS);
        expect(compared.persons[P1].photo).toBeUndefined();
    });
});

describe('without the research', () => {
    it('cancelled: nothing made; without photos: an output that lacks them', async () => {
        down = true;
        expect(await imagesBeforeOutput('X', { el: null, treeId: T2 })).toBe('cancelled');
        answer = 'without';
        expect(await imagesBeforeOutput('X', { el: null, treeId: T2 })).toBe('without');
        expect(await imagesBeforeOutput('X', { el: null, treeId: T1 })).toBe('without');
        expect(asked).toBe(3);
        for (const id of [T1, T2]) {
            const d = (await storedTreeForExport(id))!;
            clean(d);
            expect(whole(d).filter(Boolean)).toEqual([]);
            expect(Object.keys(TreeManager.getTreeMetadata(id)!.pendingImages!)).toHaveLength(5);
        }
        await TreeManager.flush();
    });
});

describe('photos opened', () => {
    it('are no step to undo and no edit of the tree', async () => {
        const modified = TreeManager.getTreeMetadata(T1)!.lastModifiedAt;
        imageLoads.want([`person:${P1}:photo`, 'media:m1']);
        await imageLoads.current()!.whenIdle();
        const now = await expandedData(DataManager.getData());
        expect([now.persons[P1].photo, now.media!.m1.dataUrl]).toEqual([urlOf(FACE1), urlOf(FILE)]);
        expect(DataManager.canUndo()).toBe(false);
        expect(TreeManager.getTreeMetadata(T1)!.lastModifiedAt).toBe(modified);
    });
});

describe('another state of the open tree put in its place', () => {
    const notes = (): string[] => Object.keys(TreeManager.getTreeMetadata(T1)?.pendingImages ?? {}).sort();
    it('a merge written in: what it still lacks stays noted, and the load is asked to go on', async () => {
        const all = notes();
        const carried: string[] = [];
        window.addEventListener(IMAGES_CARRIED_EVENT, e => carried.push(String((e as CustomEvent).detail?.treeId ?? (e as CustomEvent).detail)));
        const next = structuredClone(DataManager.getData());
        next.persons[P3].firstName = 'Zdislava Nová';
        // The merge brought a photo of its own for one of them.
        next.persons[P1].photo = urlOf(FILE);
        expect(DataManager.adoptMergeResult(T1, next, 'Sloučení')).toBe(true);
        await Promise.resolve();
        expect(all).toHaveLength(5);
        expect(notes()).toEqual(all.filter(k => k !== `person:${P1}:photo`));
        expect(carried).toEqual([T1]);
        clean({ ...DataManager.getData() });
    });
});
