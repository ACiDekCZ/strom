/**
 * A tree whose files were not loaded yet (following ended while they came, the
 * page read again: TreeMetadata.pendingImages, no load running) never sends
 * them as taken away (1222): the send names them by their hash and equals the
 * send of the tree with every file; what the user took off goes. A research
 * that cannot be told by a hash gets a send that only adds (no `?media=app`),
 * and the send that says every file is due once they are here.
 *
 * StorageManager is an in-memory Map; fetch is a stub for the bridge. All data is invented.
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
            const v = st(store).get(key);
            return v === undefined ? null : structuredClone(v) as T;
        },
        async set(store: string, key: string, value: unknown): Promise<void> {
            st(store).set(key, structuredClone(value));
        },
        async setTogether(items: Array<{ store: string; key: string; value: unknown }>): Promise<void> {
            for (const i of items) st(i.store).set(i.key, structuredClone(i.value));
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
            return [...st(store).values()].map(v => structuredClone(v)) as T[];
        },
        async getMany<T>(store: string, keys: string[]): Promise<Map<string, T | null>> {
            return new Map(keys.map(k => [k, (structuredClone(st(store).get(k)) as T) ?? null]));
        },
        async flush(): Promise<void> {},
    },
}));

vi.mock('../snapshots.js', async (orig) => ({
    ...await orig<typeof import('../snapshots.js')>(),
    createSnapshot: vi.fn(async () => ({ id: 'b1' })),
}));

import { TreeManager } from '../tree-manager.js';
import { DataManager } from '../data.js';
import { strings } from '../strings.js';
import { SettingsManager } from '../settings.js';
import { researchSyncMethods } from '../ui/research-sync-ui.js';
import { researchChangesMethods, forgetResearchChanges } from '../ui/research-changes-ui.js';
import { saveResearchCopy } from '../research-copy.js';
import { RESEARCH_COPY_FP_KEY } from '../storage-keys.js';
import { contentFingerprint } from '../research-link.js';
import { forgetMediaRefMemory } from '../research-media-ref.js';
import { imageTag, pendingFromNotes, resetImageLoads, startImageLoad, type PendingImageNotes } from '../image-loads.js';
import { patchResearchAutoState, researchAutoState } from '../research-device.js';
import { toldAfterVersion } from '../ui/research-ui.js';
import { STROM_DATA_VERSION } from '../version.js';
import { StromData, TreeId, TreeMetadata, ResearchLink, PersonId } from '../types.js';

const LINKED = 'linked-tree' as TreeId;
const RESEARCH = '7e2b5c10-3a4d-4c8e-9f61-2d0a8b4e6c17';

const bytesOf = (n: number): Buffer => Buffer.from(Array.from({ length: 600 }, (_, i) => (i * 31 + n * 97) % 256));
const jpeg = (n: number): string => `data:image/jpeg;base64,${bytesOf(n).toString('base64')}`;
const sha = (n: number): string => createHash('sha256').update(bytesOf(n)).digest('hex');

function person(id: string, firstName: string, refn?: string, extra: Record<string, unknown> = {}): StromData['persons'][PersonId] {
    return {
        id, firstName, lastName: 'Kallstrom', gender: 'male', partnerships: [], parentIds: [], childIds: [], isPlaceholder: false,
        ...(refn ? { refn } : {}), ...extra,
    } as unknown as StromData['persons'][PersonId];
}

const FILE_NOTE = 'Behind the mill, about 1931';
const region = { x: 0.1, y: 0.1, w: 0.2, h: 0.2 };

/** 12 people, each of the first six with a file; a portrait cut from the first file, a second one, a couple's photo. */
function tree(): StromData {
    const persons: StromData['persons'] = {};
    for (let i = 1; i <= 12; i++) persons[`r${i}` as PersonId] = person(`r${i}`, `Edvin${i}`, `P${String(i).padStart(4, '0')}`);
    persons['r1' as PersonId].photo = jpeg(1);
    persons['r1' as PersonId].photoSource = { attachmentId: 'm1', region } as never;
    persons['r2' as PersonId].photo = jpeg(2);
    Object.assign(persons['r3' as PersonId], { partnerships: ['u1'] });
    Object.assign(persons['r4' as PersonId], { partnerships: ['u1'], gender: 'female' });
    const media = Object.fromEntries([1, 2, 3, 4, 5, 6].map(i => [`m${i}`, {
        id: `m${i}`, name: `scan-${i}.jpg`, mimeType: 'image/jpeg', dataUrl: jpeg(10 + i), sizeBytes: 600,
        places: [{ personId: `r${i}` }], ...(i === 2 ? { note: FILE_NOTE } : {}),
    }]));
    return {
        version: STROM_DATA_VERSION, persons, media,
        partnerships: { u1: { id: 'u1', person1Id: 'r3', person2Id: 'r4', childIds: [], status: 'married', photo: jpeg(3) } },
        sources: {},
    } as unknown as StromData;
}

const refOf = (n: number) => ({ sha: sha(n), mime: 'image/jpeg', bytes: 600 });

/** The tree with nothing but its records here: what waits is noted (`old`: r2's portrait still the older one). */
function unloaded(full: StromData, opts: { old?: boolean } = {}): { data: StromData; notes: PendingImageNotes } {
    const data = structuredClone(full);
    const notes: PendingImageNotes = {};
    const ids = Object.keys(full.media ?? {});
    ids.forEach((id, i) => {
        const { dataUrl: _, ...media } = full.media![id];
        notes[`media:${id}`] = { ref: refOf(10 + Number(id.slice(1))), owner: { personIds: [] }, media, mediaAfter: ids.slice(0, i) } as never;
        delete data.media![id];
    });
    notes['person:r1:photo'] = { ref: refOf(1), owner: { personIds: ['r1'] }, portraits: [{ personId: 'r1', source: full.persons['r1' as PersonId].photoSource }] } as never;
    notes['person:r2:photo'] = { ref: refOf(2), owner: { personIds: ['r2'] }, ...(opts.old ? { expectTag: imageTag(jpeg(99)) } : {}) } as never;
    notes['union:u1:photo'] = { ref: refOf(3), owner: { personIds: [] } } as never;
    delete data.persons['r1' as PersonId].photo;
    delete data.persons['r1' as PersonId].photoSource;
    if (opts.old) data.persons['r2' as PersonId].photo = jpeg(99);
    else delete data.persons['r2' as PersonId].photo;
    delete data.partnerships['u1' as never as keyof typeof data.partnerships].photo;
    return { data, notes };
}

function meta(id: TreeId, name: string, research?: ResearchLink): TreeMetadata {
    return {
        id, name, createdAt: '2026-01-01', lastModifiedAt: '2026-01-01',
        personCount: 3, partnershipCount: 0, sizeBytes: 0, dataVersion: STROM_DATA_VERSION, ...(research ? { research } : {}),
    } as TreeMetadata;
}

function memoryStorage(): Storage {
    const m = new Map<string, string>();
    return {
        get length() { return m.size; },
        clear: () => m.clear(),
        getItem: (k: string) => m.get(k) ?? null,
        key: (i: number) => [...m.keys()][i] ?? null,
        removeItem: (k: string) => { m.delete(k); },
        setItem: (k: string, v: string) => { m.set(k, String(v)); },
    };
}

let posts: Array<{ url: string; body: string }> = [];
/** The bridge's answers to the sends, in turn (the last one repeats). */
let syncAnswers: Array<{ status: number; body: unknown }> = [];
let syncCount = 0;
/** The hashes the research holds. */
let holds = new Set<string>();

type Page = typeof researchSyncMethods & typeof researchChangesMethods;

function page(features: string[] | null): Page {
    return Object.assign(Object.create(null), researchChangesMethods, researchSyncMethods, {
        researchSyncCapable: () => true,
        researchBridgeFresh: () => true,
        researchBridgeKnownDown: () => false,
        researchWriteHeldNow: () => null,
        askResearchBridge: async () => ({ head: 'h-2' }),
        researchBridgeVersion: () => '1.37.0',
        researchStatusOf: () => (features ? { features } : null),
        researchHeld: () => null,
        researchLinkAvailable: () => false,
        researchNoteSending: () => undefined,
        researchConnectionNote: () => null,
        researchUndoneConflicts: () => 0,
        maybeAskResearchSendMode: () => undefined,
        scheduleResearchAutoSend: () => undefined,
        refreshResearchSyncUi: () => undefined,
        showToast: vi.fn(),
        tellResearchAutoStopped: vi.fn(),
        researchRepairFiles: async () => false,
    }) as Page;
}

async function start(open: StromData, base: StromData, notes?: PendingImageNotes): Promise<void> {
    const baseFp = contentFingerprint(base);
    const link = { id: RESEARCH, head: 'h-1', fingerprint: baseFp, syncedAt: '2026-11-15T13:00:00Z', sendMode: 'manual' } as ResearchLink;
    const tm = TreeManager as unknown as {
        index: { version: number; activeTreeId: TreeId | null; trees: TreeMetadata[] };
        initialized: boolean; saveQueues: Map<TreeId, Promise<void>>; unreadableTrees: Set<TreeId>;
        unsettledSaves: Map<TreeId, unknown>; storedBases: Map<TreeId, unknown>;
    };
    tm.index = { version: 1, activeTreeId: LINKED, trees: [{ ...meta(LINKED, 'Kallstrom', link), ...(notes ? { pendingImages: notes } : {}) }] };
    tm.initialized = true;
    tm.saveQueues = new Map();
    tm.unreadableTrees = new Set();
    tm.unsettledSaves = new Map();
    tm.storedBases = new Map();
    st('trees').set(LINKED, open);
    await saveResearchCopy(LINKED, base, baseFp);
    localStorage.setItem(RESEARCH_COPY_FP_KEY + LINKED, baseFp);
    localStorage.setItem('strom-research-bridge:' + RESEARCH, JSON.stringify({ base: 'http://127.0.0.1:47321/t0k3n' }));
    vi.spyOn(TreeManager, 'getStartupTreeId').mockReturnValue(LINKED);
    await (DataManager as unknown as { loadStartupTree: () => Promise<void> }).loadStartupTree();
    expect(DataManager.getCurrentTreeId()).toBe(LINKED);
}

async function settle(): Promise<void> {
    for (let i = 0; i < 10; i++) await new Promise(resolve => setTimeout(resolve, 2));
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const syncPosts = () => posts.filter(p => new URL(p.url).pathname.endsWith('/sync'));
const knownPosts = () => posts.filter(p => new URL(p.url).pathname.endsWith('/media/known'));
beforeEach(() => {
    stores.clear();
    posts = [];
    syncAnswers = [];
    syncCount = 0;
    holds = new Set([1, 2, 3, 11, 12, 13, 14, 15, 16].map(sha));
    forgetMediaRefMemory();
    vi.stubGlobal('localStorage', memoryStorage());
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
        if (init?.method !== 'POST') throw new TypeError('not here');
        posts.push({ url: String(url), body: String(init.body ?? '') });
        if (new URL(String(url)).pathname.endsWith('/media/known')) {
            const asked: string[] = JSON.parse(String(init.body)).shas;
            return json(200, { known: Object.fromEntries(asked.map(s => [s, holds.has(s) ? { id: 'I0001', kind: 'image', mime: 'image/jpeg', bytes: 600, here: true } : null])) });
        }
        const a = syncAnswers[Math.min(syncCount++, syncAnswers.length - 1)];
        return json(a.status, a.body);
    }));
    vi.spyOn(SettingsManager, 'isEncryptionEnabled').mockReturnValue(false);
    vi.spyOn(SettingsManager, 'isAuditLogEnabled').mockReturnValue(false);
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    forgetResearchChanges(LINKED);
});

afterEach(async () => {
    await settle();
    resetImageLoads();
    forgetResearchChanges(LINKED);
    forgetMediaRefMemory();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

const ALL = ['media.app', 'app.records', 'sync.mediaRef', 'media.known'];
const OK = { status: 200, body: { ok: true, intake: 'R0001', state: 'written', head: 'h-3' } };
const declared = (p: { url: string }) => new URL(p.url).searchParams.get('media') === 'app';
/** The lines that differ from send to send by the time and the fingerprint. */
const records = (body: string) => body.slice(body.indexOf('\n0 @'));
/** The records of `b` not in `a`, by their REFN (else their first line). */
const changedRecords = (a: string, b: string): string[] => {
    const had = new Set(records(a).split('\n0 '));
    return records(b).split('\n0 ').filter(r => !had.has(r)).map(r => /REFN \S+/.exec(r)?.[0] ?? r.split('\n')[0]);
};
const edited = (data: StromData): StromData => {
    const d = structuredClone(data);
    d.persons['r7' as PersonId].birthPlace = 'Vallby';
    return d;
};

/** One send of `open`; the posts it made to /sync. */
async function send(open: StromData, notes: PendingImageNotes | undefined, features: string[], answers = [OK]): Promise<typeof posts> {
    posts = [];
    syncCount = 0;
    syncAnswers = answers;
    await start(open, tree(), notes);
    await page(features).postResearchSendNow(LINKED, { auto: true });
    await settle();
    return syncPosts();
}

describe('files not loaded yet are never sent as taken away (1222)', () => {
    it('one edit is one change: the send equals that of the tree with every file, and says it carries every file', async () => {
        const [whole] = await send(edited(tree()), undefined, ALL);
        const { data, notes } = unloaded(tree());
        const sent = await send(edited(data), notes, ALL);
        expect(sent).toHaveLength(1);
        expect(declared(sent[0])).toBe(true);
        expect(records(sent[0].body)).toBe(records(whole.body));
        // One record differs from the research's version: the edited person's.
        patchResearchAutoState(LINKED, { appMediaSent: undefined });
        const [base] = await send(tree(), undefined, ALL);
        expect(changedRecords(base.body, sent[0].body)).toEqual(['REFN P0007']);
        await send(edited(data), notes, ALL);
        // The portraits, the couple's photo, the files with the note of one, the portrait's crop.
        for (const n of [1, 2, 3, 11, 12, 13, 14, 15, 16]) expect(sent[0].body).toContain(`_STROM_DATA ${sha(n)}`);
        expect(sent[0].body).toContain(FILE_NOTE);
        expect(sent[0].body).toContain('2 _STROM_CROP');
        expect(sent[0].body).not.toContain('STROMPENDING');
        // Nothing of it stays in the tree.
        expect(JSON.stringify(DataManager.getData())).not.toContain('STROMPENDING');
        expect(DataManager.getData().persons['r2' as PersonId].photo).toBeUndefined();
        expect(researchAutoState(LINKED).appMediaSent).toBe(RESEARCH);
    });

    it('a newer portrait awaited over an older one: the newer goes, not the older back', async () => {
        const { data, notes } = unloaded(tree(), { old: true });
        const [p] = await send(edited(data), notes, ALL);
        expect(p.body).toContain(`_STROM_DATA ${sha(2)}`);
        expect(p.body).not.toContain(jpeg(99).slice(23, 80));
        expect(DataManager.getData().persons['r2' as PersonId].photo).toBeDefined();
    });

    it('what the user took off goes: a file loaded here and deleted is not in a send that says every file', async () => {
        const { data, notes } = unloaded(tree());
        // m5 had come and was deleted: neither in the tree nor awaited.
        delete notes['media:m5'];
        const [p] = await send(data, notes, ALL);
        expect(declared(p)).toBe(true);
        expect(p.body).not.toContain(sha(15));
        expect(p.body.match(/^2 _STROM_DATA/gm)).toHaveLength(8);
        // Only the person it was of differs, with an edit of someone else those two.
        const [base] = await send(edited(tree()), undefined, ALL);
        const [both] = await send(edited(data), notes, ALL);
        expect(changedRecords(base.body, both.body)).toEqual(['REFN P0005']);
    });

    for (const [name, features, prepare] of [
        ['a research without sync.mediaRef', ['media.app'], () => undefined],
        ['a file the research does not hold', ALL, () => { holds.delete(sha(14)); }],
    ] as const) {
        it(`${name}: the send only adds, no stand-in in it; the one with every file is due once they are here`, async () => {
            prepare();
            const { data, notes } = unloaded(tree(), { old: true });
            patchResearchAutoState(LINKED, { appMediaSent: RESEARCH });
            const [p] = await send(edited(data), notes, [...features]);
            expect(declared(p)).toBe(false);
            expect(p.body).toContain('Vallby');
            expect(p.body).not.toContain('STROMPENDING');
            expect(p.body).not.toContain(jpeg(99).slice(23, 80));
            expect(researchAutoState(LINKED).appMediaSent).toBeUndefined();
            const ui = page([...features]);
            const link = TreeManager.getTreeMetadata(LINKED)!.research!;
            expect(ui.researchMediaFirstDue(LINKED, link, data)).toBe(false);
            TreeManager.setPendingImages(LINKED, undefined as never);
            expect(ui.researchMediaFirstDue(LINKED, link, tree())).toBe(true);
        });
    }

    it('a hash refused after all: the second send has no stand-in and only adds', async () => {
        const { data, notes } = unloaded(tree());
        const sent = await send(edited(data), notes, ALL, [{ status: 409, body: { ok: false, code: 'sync.media-ref-unknown', error: 'x', shas: [sha(14)] } } as never, OK]);
        expect(sent.map(declared)).toEqual([true, false]);
        expect(sent[1].body).not.toContain('STROMPENDING');
    });

    it('while they are coming (the load running, nothing noted yet): as after the page is read again', async () => {
        const { data, notes } = unloaded(tree());
        await start(edited(data), tree());
        startImageLoad({
            treeId: LINKED, url: 'http://127.0.0.1:47321/t0k3n/images', pending: pendingFromNotes(data, notes),
            deps: {
                fetch: { fetchFn: () => new Promise(() => undefined), aborted: () => false } as never,
                currentTreeId: () => LINKED, write: () => [], store: async () => undefined as never, emit: () => undefined,
            },
        });
        syncAnswers = [OK];
        await page(ALL).postResearchSendNow(LINKED, { auto: true });
        await settle();
        resetImageLoads();
        expect(syncPosts()).toHaveLength(1);
        expect(declared(syncPosts()[0])).toBe(true);
        expect(syncPosts()[0].body.match(/^2 _STROM_DATA/gm)).toHaveLength(9);
    });

    it('leaving the page (nothing can be asked): only adds', async () => {
        const { data, notes } = unloaded(tree());
        syncAnswers = [OK];
        await start(edited(data), tree(), notes);
        await page(ALL).postResearchSendNow(LINKED, { auto: true, keepalive: true });
        await settle();
        expect(syncPosts()).toHaveLength(1);
        expect(declared(syncPosts()[0])).toBe(false);
        expect(syncPosts()[0].body).not.toContain('STROMPENDING');
    });

    it('files noted without their records (an encrypted tree): only adds', async () => {
        const { data, notes } = unloaded(tree());
        for (const n of Object.values(notes)) delete n.media;
        const [p] = await send(edited(data), notes, ALL);
        expect(declared(p)).toBe(false);
    });

    describe('the page ends while an image that came is being stored', () => {
        /** The bridge gives the image `n` of the noted ones; the others it does not have now. */
        const loadOnly = (data: StromData, notes: PendingImageNotes, n: number) => startImageLoad({
            treeId: LINKED, url: 'http://127.0.0.1:47321/t0k3n/images', pending: pendingFromNotes(data, notes),
            deps: {
                fetch: {
                    fetch: async (_url: string, init: { body: string }) => {
                        const asked: string[] = JSON.parse(init.body).images;
                        return json(200, { images: asked.filter(s => s === sha(n)).map(s => ({ sha: s, mime: 'image/jpeg', data: bytesOf(n).toString('base64') })),
                            missing: asked.filter(s => s !== sha(n)), more: [] });
                    },
                    sha256Hex: async (b: Uint8Array) => createHash('sha256').update(b).digest('hex'), sleep: async () => undefined,
                } as never,
                currentTreeId: () => LINKED, write: (id, fills) => DataManager.writeArrivedImages(id as TreeId, fills) ?? [],
                store: id => DataManager.storeArrivedImages(id as TreeId), emit: () => undefined,
            },
        });

        for (const [name, n, inPage] of [
            ['a file', 15, () => !!DataManager.getData().media?.['m5']],
            ['a portrait', 2, () => DataManager.getData().persons['r2' as PersonId].photo === jpeg(2)],
        ] as const) {
            for (const old of [false, true]) {
                it(`${name}${old ? ' (older images there meanwhile)' : ''}: read again without it, it still waits and is never sent as taken away`, async () => {
                    const { data, notes } = unloaded(tree(), { old });
                    await start(edited(data), tree(), notes);
                    // The tree's record never lands; the index beside it does.
                    const { StorageManager } = await import('../storage.js');
                    const set = StorageManager.set.bind(StorageManager), together = StorageManager.setTogether.bind(StorageManager);
                    let held = 0;
                    const never = () => { held++; return new Promise<void>(() => undefined); };
                    const spies = [
                        vi.spyOn(StorageManager, 'set').mockImplementation((s: string, k: string, v: unknown) => (s === 'trees' && k === LINKED ? never() : set(s as never, k, v))),
                        vi.spyOn(StorageManager, 'setTogether').mockImplementation(items => (items.some(i => i.key === LINKED) ? never() : together(items))),
                    ];
                    loadOnly(DataManager.getData(), notes, n);
                    await settle();
                    expect(inPage()).toBe(true);
                    expect(held).toBeGreaterThan(0);
                    // The page ends here, and is read again from what was stored.
                    resetImageLoads();
                    for (const x of spies) x.mockRestore();
                    const stored = structuredClone(st('trees').get('_index') ?? (TreeManager as unknown as { index: unknown }).index) as { trees: TreeMetadata[] };
                    Object.assign(TreeManager as object, { index: stored, saveQueues: new Map(), pendingSaves: new Map(), unsettledSaves: new Map() });
                    await (DataManager as unknown as { loadStartupTree: () => Promise<void> }).loadStartupTree();
                    expect(inPage()).toBe(false);
                    posts = []; syncCount = 0; syncAnswers = [OK];
                    await page(ALL).postResearchSendNow(LINKED, { auto: true });
                    await settle();
                    const [p] = syncPosts();
                    expect(declared(p)).toBe(true);
                    for (const k of [1, 2, 3, 11, 12, 13, 14, 15, 16]) expect(p.body).toContain(sha(k));
                });
            }
        }
    });

    // Notes left beside images that had come (following ended before the next save): what is taken off still goes.
    describe('notes left of images that are here', () => {
        const noteKeys = () => Object.keys(TreeManager.getTreeMetadata(LINKED)?.pendingImages ?? {}).sort();
        const store = async () => { await TreeManager.saveTreeData(LINKED, DataManager.getData()); await settle(); };
        /** m5, m6 and r1's portrait came, their notes stayed; the rest still waits. */
        const partly = () => {
            const { data, notes } = unloaded(tree());
            for (const id of ['m5', 'm6']) data.media![id] = structuredClone(tree().media![id]);
            // Its crop waits aside for the file it was cut from (portraitsAside).
            data.persons['r1' as PersonId].photo = jpeg(1);
            (notes['media:m1'] as { portraits?: unknown }).portraits = notes['person:r1:photo'].portraits;
            return { data, notes };
        };
        const sendNow = async () => {
            posts = []; syncCount = 0; syncAnswers = [OK];
            await page(ALL).postResearchSendNow(LINKED, { auto: true });
            await settle();
            return syncPosts();
        };

        it('the page read again: a file and a portrait taken off go, those still to come are named', async () => {
            const { data, notes } = partly();
            await start(data, tree(), notes);
            expect(noteKeys()).toEqual(['media:m1', 'media:m2', 'media:m3', 'media:m4', 'person:r2:photo', 'union:u1:photo']);
            DataManager.removeMedia('m5' as never);
            const now = DataManager.getData();
            delete now.persons['r1' as PersonId].photo;
            delete now.persons['r1' as PersonId].photoSource;
            now.persons['r7' as PersonId].birthPlace = 'Vallby';
            await store();
            const [p] = await sendNow();
            expect(declared(p)).toBe(true);
            expect(p.body).not.toContain(sha(15));
            expect(p.body).not.toContain(sha(1));
            for (const n of [2, 3, 11, 12, 13, 14, 16]) expect(p.body).toContain(sha(n));
        });

        it('in the same session, no reading again: an image seen by a stored save loses its note', async () => {
            const { data, notes } = unloaded(tree());
            await start(data, tree(), notes);
            expect(noteKeys()).toHaveLength(9);
            (DataManager.getData().media ??= {})['m5'] = structuredClone(tree().media!['m5']);
            await store();
            expect(noteKeys()).not.toContain('media:m5');
            expect(noteKeys()).toHaveLength(8);
            DataManager.removeMedia('m5' as never);
            DataManager.getData().persons['r7' as PersonId].birthPlace = 'Vallby';
            await store();
            const [p] = await sendNow();
            expect(p.body).not.toContain(sha(15));
            for (const n of [1, 2, 3, 11, 12, 13, 14, 16]) expect(p.body).toContain(sha(n));
        });

        it('a save that did not land keeps the notes', async () => {
            const { data, notes } = unloaded(tree());
            await start(data, tree(), notes);
            (DataManager.getData().media ??= {})['m5'] = structuredClone(tree().media!['m5']);
            const { StorageManager } = await import('../storage.js');
            const full = async () => { throw new Error('full'); };
            const spies = [vi.spyOn(StorageManager, 'set').mockImplementation(full), vi.spyOn(StorageManager, 'setTogether').mockImplementation(full)];
            vi.spyOn(console, 'error').mockImplementation(() => undefined);
            TreeManager.saveTreeData(LINKED, DataManager.getData());
            await settle();
            expect(noteKeys()).toHaveLength(9);
            for (const x of spies) x.mockRestore();
            // Opened again as stored, without the image: it still waits, and later saves keep it so.
            await (DataManager as unknown as { loadStartupTree: () => Promise<void> }).loadStartupTree();
            expect(DataManager.getData().media?.['m5']).toBeUndefined();
            await store();
            expect(noteKeys()).toHaveLength(9);
        });

        it('an older save landing first does not take the note of an image a later one brings', async () => {
            const { data, notes } = unloaded(tree());
            await start(data, tree(), notes);
            const { StorageManager } = await import('../storage.js');
            const real = StorageManager.setTogether.bind(StorageManager);
            let writes = 0;
            vi.spyOn(console, 'error').mockImplementation(() => undefined);
            const spy = vi.spyOn(StorageManager, 'setTogether').mockImplementation(async (items) => {
                if (++writes > 1) throw new Error('full');
                return real(items);
            });
            TreeManager.saveTreeData(LINKED, DataManager.getData());
            await Promise.resolve(); await Promise.resolve();
            (DataManager.getData().media ??= {})['m5'] = structuredClone(tree().media!['m5']);
            TreeManager.saveTreeData(LINKED, DataManager.getData());
            await settle();
            expect(writes).toBeGreaterThan(1);
            expect(noteKeys()).toHaveLength(9);
            spy.mockRestore();
        });

        it('a newer portrait awaited over an older one keeps its note', async () => {
            const { data, notes } = unloaded(tree(), { old: true });
            await start(data, tree(), notes);
            await store();
            expect(noteKeys()).toHaveLength(9);
        });

        it('nothing changed: what goes is the tree as it is there, no change in it', async () => {
            const [whole] = await send(tree(), undefined, ALL);
            for (const { data, notes } of [partly(), unloaded(tree())]) {
                await start(data, tree(), notes);
                await store();
                const [p] = await sendNow();
                expect(declared(p)).toBe(true);
                expect(changedRecords(whole.body, p.body)).toEqual([]);
                expect(records(p.body)).toBe(records(whole.body));
            }
        });
    });

    describe('a file taken off with nothing else changed goes (1222 N2)', () => {
        /** By hand, as Send does; `toast`: what was said. */
        const byHand = async (features = ALL) => {
            posts = []; syncCount = 0; syncAnswers = [OK];
            const ui = page(features);
            await ui.postResearchSendNow(LINKED, { auto: false });
            await settle();
            return { sent: syncPosts(), toasts: ((ui as unknown as { showToast: unknown }).showToast as ReturnType<typeof vi.fn>).mock.calls.map(c => c[0]) };
        };
        const due = (features = ALL) => page(features).researchMediaFirstDue(LINKED, TreeManager.getTreeMetadata(LINKED)!.research!, DataManager.getData());
        const open = async (media: string | undefined = RESEARCH) => {
            await start(tree(), tree());
            patchResearchAutoState(LINKED, { appMediaSent: media });
        };

        it('goes once, never "nothing to send"; then nothing is due', async () => {
            await open();
            const none = await byHand();
            expect(none.sent).toHaveLength(0);
            expect(none.toasts).toContain(strings.sync.nothingToast);
            DataManager.removeMedia('m5' as never);
            expect(due()).toBe(true);
            const { sent: [p], toasts } = await byHand();
            expect(declared(p)).toBe(true);
            expect(p.body).not.toContain(sha(15));
            expect(p.body).toContain(sha(16));
            expect(toasts).not.toContain(strings.sync.nothingToast);
            expect(due()).toBe(false);
            expect(researchAutoState(LINKED).filesTold).toEqual({ 'm5|': false, 'm5|p:r5': false });
        });

        it('by itself too, and the last file of the tree', async () => {
            await open();
            for (const m of [1, 2, 3, 4, 5, 6]) DataManager.removeMedia(`m${m}` as never);
            posts = []; syncCount = 0; syncAnswers = [OK];
            await page(ALL).postResearchSendNow(LINKED, { auto: true });
            await settle();
            expect(syncPosts()).toHaveLength(1);
            expect(syncPosts()[0].body).not.toContain(sha(15));
        });

        it('put back before a send: nothing is due; put back after it: it goes again', async () => {
            await open();
            DataManager.removeMedia('m5' as never);
            DataManager.undo();
            expect(DataManager.getData().media?.['m5']).toBeDefined();
            expect(due()).toBe(false);
            DataManager.removeMedia('m5' as never);
            await byHand();
            DataManager.undo();
            expect(due()).toBe(true);
            expect((await byHand()).sent[0].body).toContain(sha(15));
            expect(due()).toBe(false);
        });

        it('a send that failed leaves it due; kept over a reading of the page', async () => {
            await open();
            DataManager.removeMedia('m5' as never);
            posts = []; syncCount = 0; syncAnswers = [{ status: 503, body: { ok: false } } as never];
            await page(ALL).postResearchSendNow(LINKED, { auto: true });
            await settle();
            expect(syncPosts()).toHaveLength(1);
            expect(due()).toBe(true);
            expect(researchAutoState(LINKED).filesTold).toEqual({ 'm5|': true, 'm5|p:r5': true });
        });

        it('an older research (no media.app) gets nothing it did not before', async () => {
            await open(undefined);
            DataManager.removeMedia('m5' as never);
            expect(due([])).toBe(false);
            expect((await byHand([])).sent).toHaveLength(0);
        });
    });

    describe('a file or a house\'s name added or changed with nothing else goes (1222)', () => {
        const FEATURES = [...ALL, 'sync.deleted'];
        const HOUSE = 'dolni lhotka|12';
        const link = () => TreeManager.getTreeMetadata(LINKED)!.research!;
        const due = (features = FEATURES) => page(features).researchMediaFirstDue(LINKED, link(), DataManager.getData());
        const go = async (features = FEATURES, answer: { status: number; body: unknown } = OK) => {
            posts = []; syncCount = 0; syncAnswers = [answer as never];
            await page(features).postResearchSendNow(LINKED, { auto: true });
            await settle();
            return syncPosts();
        };
        const open = async () => {
            await start(tree(), tree());
            patchResearchAutoState(LINKED, { appMediaSent: RESEARCH });
        };
        const addFile = () => DataManager.addAttachment('r7' as PersonId, { name: 'nova.jpg', mimeType: 'image/jpeg', dataUrl: jpeg(20), sizeBytes: 600 } as never)!;

        it('a tree linked by 3.40.0 has nothing to send after the update', async () => {
            await open();
            expect(due()).toBe(false);
            expect(await go()).toHaveLength(0);
            expect(page(FEATURES).researchToldRows(LINKED)).toEqual([]);
            expect(researchAutoState(LINKED).filesTold).toBeUndefined();
        });

        it('a new file goes by itself, once', async () => {
            await open();
            addFile();
            expect(due()).toBe(true);
            const [p] = await go();
            expect(p.body).toContain('nova.jpg');
            expect(due()).toBe(false);
            DataManager.undo();
            expect(due()).toBe(true);
            expect((await go())[0].body).not.toContain('nova.jpg');
        });

        it('a title of a file changed goes', async () => {
            await open();
            DataManager.setMediaTitle('m3', 'U studny');
            expect((await go())[0].body).toContain('U studny');
            expect(due()).toBe(false);
        });

        it('a house\'s name goes, named in the preview; a send that failed leaves it due', async () => {
            await open();
            DataManager.setHouseUserData(HOUSE as never, { name: 'Na Kopci' }, 'x');
            expect(page(FEATURES).researchToldRows(LINKED)).toEqual([{ key: `~h|${HOUSE}|name`, how: 'add' }]);
            expect(await go(FEATURES, { status: 503, body: { ok: false } })).toHaveLength(1);
            expect(due()).toBe(true);
            expect((await go())[0].body).toContain('Na Kopci');
            expect(due()).toBe(false);
        });

        it('what the app itself keeps with a house is no change of a person\'s', async () => {
            await open();
            DataManager.setHouseUserDataQuiet(HOUSE as never, { name: 'Na Kopci' }, 'x');
            expect(due()).toBe(false);
        });

        it('a version of the research loaded is nothing to send, nor is going back over it and forth; what was not sent before it is due again', async () => {
            await open();
            const mine = addFile();
            const before = researchAutoState(LINKED).filesTold;
            const theirs = tree();
            theirs.media!['m8'] = { ...theirs.media!['m1'], id: 'm8', dataUrl: jpeg(21), title: 'Z archivu' };
            theirs.houses = { [HOUSE]: { name: 'Z archivu' } } as never;
            DataManager.loadStromData(structuredClone(theirs), { researchVersion: true });
            expect(researchAutoState(LINKED).filesTold).toEqual(before);
            patchResearchAutoState(LINKED, { filesTold: toldAfterVersion(LINKED, theirs, tree(), DataManager.getData(), ['file', 'text', 'house', 'list']) });
            expect(due()).toBe(false);
            DataManager.undo();
            expect(DataManager.getData().media?.[mine.id]).toBeDefined();
            expect(researchAutoState(LINKED).filesTold).toEqual(before);
            DataManager.redo();
            expect(due()).toBe(false);
        });

        it('a file and a house\'s name kept over the version loaded are still due, what the research has is not', async () => {
            await open();
            const mine = addFile();
            DataManager.setHouseUserData(HOUSE as never, { name: 'Na Kopci' }, 'x');
            DataManager.setMediaTitle('m3', 'U studny');
            const theirs = tree();
            theirs.media!['m3'].title = 'U studny';
            const loaded = structuredClone(DataManager.getData());
            expect(toldAfterVersion(LINKED, theirs, tree(), loaded, ['file', 'text', 'house', 'list'])).toEqual({ [`${mine.id}|`]: false, [`~h|${HOUSE}|name`]: false });
        });
    });
});
