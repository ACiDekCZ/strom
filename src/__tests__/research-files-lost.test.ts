/**
 * A file missing in the tree goes to the research as taken away only when
 * somebody took it off here (1222, src/research-files.ts). One missing
 * without that was never stored (the page ended while it was): it is found in
 * the research's version again, and until then the sends only add. A tree of
 * an older app in that state repairs itself.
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
        async set(store: string, key: string, value: unknown): Promise<void> { st(store).set(key, structuredClone(value)); },
        async setTogether(items: Array<{ store: string; key: string; value: unknown }>): Promise<void> {
            for (const i of items) st(i.store).set(i.key, structuredClone(i.value));
        },
        async delete(store: string, key: string): Promise<void> { st(store).delete(key); },
        async heldKeys(store: string, ids: string[]): Promise<Set<string>> {
            const all = new Set<string>(await (this as unknown as { keys(s: string): Promise<string[]> }).keys(store));
            return new Set(ids.filter(id => all.has(id)));
        },
        async keys(store: string): Promise<string[]> { return [...st(store).keys()]; },
        async getAll<T>(store: string): Promise<T[]> { return [...st(store).values()].map(v => structuredClone(v)) as T[]; },
        async getMany<T>(store: string, keys: string[]): Promise<Map<string, T | null>> {
            return new Map(keys.map(k => [k, (structuredClone(st(store).get(k)) as T) ?? null]));
        },
        async flush(): Promise<void> {},
    },
}));

/** What the backup read next holds. */
let backup: { data: StromData; research?: SnapshotResearchBase } | null = null;
vi.mock('../snapshots.js', async (orig) => ({
    ...await orig<typeof import('../snapshots.js')>(),
    createSnapshot: vi.fn(async () => ({ id: 'b1' })),
    getSnapshotPayload: vi.fn(async () => (backup ? { json: JSON.stringify(backup.data), research: backup.research, createdAt: '2026-12-01T10:00:00Z', missingImages: 0 } : null)),
}));

import { TreeManager } from '../tree-manager.js';
import { DataManager } from '../data.js';
import { SettingsManager } from '../settings.js';
import { forgetFilesChecked, researchSyncMethods } from '../ui/research-sync-ui.js';
import { researchChangesMethods, forgetResearchChanges } from '../ui/research-changes-ui.js';
import { researchUiMethods } from '../ui/research-ui.js';
import { saveResearchCopy } from '../research-copy.js';
import { RESEARCH_COPY_FP_KEY } from '../storage-keys.js';
import { contentFingerprint, researchMediaKeys } from '../research-link.js';
import { forgetMediaRefMemory } from '../research-media-ref.js';
import { missingFiles, withoutFiles } from '../research-files.js';
import { diffByPerson, diffOther } from '../research-changes.js';
import { TreeRenderer } from '../renderer.js';
import { imageLoads, resetImageLoads, startImageLoad } from '../image-loads.js';
import { patchResearchAutoState, researchAutoState } from '../research-device.js';
import { strings } from '../strings.js';
import { STROM_DATA_VERSION } from '../version.js';
import type { SnapshotResearchBase } from '../snapshots.js';
import type { StromData, TreeId, TreeMetadata, ResearchLink, PersonId } from '../types.js';

const LINKED = 'linked-tree' as TreeId;
const RESEARCH = '7e2b5c10-3a4d-4c8e-9f61-2d0a8b4e6c17';
const BRIDGE = 'http://127.0.0.1:47321/t0k3n';

const bytesOf = (n: number): Buffer => Buffer.from(Array.from({ length: 600 }, (_, i) => (i * 31 + n * 97) % 256));
const jpeg = (n: number): string => `data:image/jpeg;base64,${bytesOf(n).toString('base64')}`;
const sha = (n: number): string => createHash('sha256').update(bytesOf(n)).digest('hex');
const EVERY = [1, 2, 3, 11, 12, 13, 14, 15, 16];

/** Eight people, six of them with a file; two portraits (one cut from the first file), a couple's photo. */
function tree(): StromData {
    const persons: Record<string, unknown> = {};
    for (let i = 1; i <= 8; i++) {
        persons[`r${i}`] = { id: `r${i}`, firstName: `Edvin${i}`, lastName: 'Kallstrom', gender: i === 4 ? 'female' : 'male', refn: `P000${i}`,
            partnerships: i === 3 || i === 4 ? ['u1'] : [], parentIds: [], childIds: [], isPlaceholder: false };
    }
    Object.assign(persons.r1 as object, { photo: jpeg(1), photoSource: { attachmentId: 'm1', region: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } } });
    Object.assign(persons.r2 as object, { photo: jpeg(2) });
    return {
        version: STROM_DATA_VERSION, persons, sources: {},
        media: Object.fromEntries([1, 2, 3, 4, 5, 6].map(i => [`m${i}`, {
            id: `m${i}`, name: `scan-${i}.jpg`, mimeType: 'image/jpeg', dataUrl: jpeg(10 + i), sizeBytes: 600, places: [{ personId: `r${i}` }],
        }])),
        partnerships: { u1: { id: 'u1', person1Id: 'r3', person2Id: 'r4', childIds: [], status: 'married', photo: jpeg(3) } },
    } as unknown as StromData;
}

type Edit = (d: StromData) => void;
const without = (...edits: Edit[]): StromData => { const d = tree(); for (const e of edits) e(d); return d; };
const noM5: Edit = d => { delete d.media!['m5']; };
const noPortrait: Edit = d => { delete d.persons['r2' as PersonId].photo; };
const noCouple: Edit = d => { delete (d.partnerships as unknown as Record<string, { photo?: string }>).u1.photo; };

function memoryStorage(): Storage {
    const m = new Map<string, string>();
    return {
        get length() { return m.size; }, clear: () => m.clear(), getItem: (k: string) => m.get(k) ?? null, key: (i: number) => [...m.keys()][i] ?? null,
        removeItem: (k: string) => { m.delete(k); }, setItem: (k: string, v: string) => { m.set(k, String(v)); },
    };
}

let posts: Array<{ url: string; body: string }> = [];
/** The research's file (`images=ref&media=app`); null: it does not answer. */
let ged: string | null = null;
let gets = 0;

const FEATURES = ['media.app', 'app.records', 'sync.mediaRef', 'media.known', 'ged.imagesByHash'];
let head = 'aaaa1111';
const toast = vi.fn((_text: string) => undefined);
type Page = typeof researchSyncMethods & typeof researchUiMethods;
function page(): Page {
    return Object.assign(Object.create(null), researchChangesMethods, researchSyncMethods, {
        researchRepairFiles: researchUiMethods.researchRepairFiles, researchRepairFilesNow: researchUiMethods.researchRepairFilesNow,
        researchLoadImagesLater: researchUiMethods.researchLoadImagesLater, researchPhotosStay: researchUiMethods.researchPhotosStay, liveOnPhone: () => false,
        researchSyncCapable: () => true, researchBridgeFresh: () => true, researchBridgeKnownDown: () => false, researchWriteHeldNow: () => null,
        askResearchBridge: async () => ({ head }), researchBridgeVersion: () => '1.45.0', researchStatusOf: () => ({ features: FEATURES, head }),
        researchHeld: () => null, researchLinkAvailable: () => false, researchNoteSending: () => undefined, researchConnectionNote: () => null,
        researchUndoneConflicts: () => 0, maybeAskResearchSendMode: () => undefined, scheduleResearchAutoSend: () => undefined,
        refreshResearchSyncUi: () => undefined, showToast: toast, tellResearchAutoStopped: vi.fn(),
    }) as unknown as Page;
}

const loadStored = () => (DataManager as unknown as { loadStartupTree: () => Promise<void> }).loadStartupTree();

/** The tree as stored: `files` known to be the tree's (a tree of this app), or null (an older app's). */
async function start(open: StromData, files: StromData | null): Promise<void> {
    const fp = contentFingerprint(tree());
    const link = { id: RESEARCH, head: 'aaaa1111', fingerprint: fp, syncedAt: '2026-11-15T13:00:00Z', sendMode: 'manual' } as ResearchLink;
    Object.assign(TreeManager as object, {
        index: { version: 1, activeTreeId: LINKED, trees: [{ id: LINKED, name: 'Kallstrom', createdAt: '2026-01-01', lastModifiedAt: '2026-01-01', personCount: 8,
            partnershipCount: 1, sizeBytes: 0, dataVersion: STROM_DATA_VERSION, research: link } as TreeMetadata] },
        initialized: true, saveQueues: new Map(), pendingSaves: new Map(), unreadableTrees: new Set(), unsettledSaves: new Map(), storedBases: new Map(),
    });
    st('trees').set(LINKED, structuredClone(open));
    await saveResearchCopy(LINKED, tree(), fp);
    localStorage.setItem(RESEARCH_COPY_FP_KEY + LINKED, fp);
    localStorage.setItem('strom-research-bridge:' + RESEARCH, JSON.stringify({ base: BRIDGE }));
    patchResearchAutoState(LINKED, { appMediaSent: RESEARCH, mediaBase: { research: RESEARCH, keys: researchMediaKeys(tree()) } });
    if (files) TreeManager.setResearchFiles(LINKED, files);
    vi.spyOn(TreeManager, 'getStartupTreeId').mockReturnValue(LINKED);
    await loadStored();
}

async function settle(): Promise<void> {
    for (let i = 0; i < 10; i++) await new Promise(resolve => setTimeout(resolve, 2));
}

/** The page read again from what is stored. */
async function reload(): Promise<void> {
    await settle();
    resetImageLoads();
    await loadStored();
}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const declared = (p: { url: string }) => new URL(p.url).searchParams.get('media') === 'app';
const edit = () => { DataManager.updatePerson('r7' as PersonId, { birthPlace: 'Vallby' } as never); };

/** One send; the post it made. */
async function send(p = page()): Promise<{ url: string; body: string }> {
    posts = [];
    await p.postResearchSendNow(LINKED, { auto: true });
    await settle();
    const sent = posts.filter(x => new URL(x.url).pathname.endsWith('/sync'));
    expect(sent).toHaveLength(1);
    return sent[0];
}

/** The hashes (or whole images) of EVERY the post carries. */
const carried = (p: { body: string }) => EVERY.filter(n => p.body.includes(sha(n)));

/** The research's file as the bridge writes it: a person's portrait first, then the files; `alone`: those it only names. */
function gedOf(data: StromData, alone: number[] = []): string {
    const lines = ['0 HEAD', '1 SOUR STROM_RESEARCH', `1 _STROM_TREE ${RESEARCH}`, `1 _STROM_HEAD ${head}`, '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8'];
    const file = (n: number, title: string, prim: boolean) => {
        lines.push('1 OBJE', ...(prim ? ['2 FORM jpg', '2 _STROM_KIND photo'] : []));
        if (alone.includes(n)) lines.push(`2 FILE ${title}`, `2 TITL ${title}`, `2 _STROM_SHA ${sha(n)}`);
        else lines.push(`2 FILE strom-image:${sha(n)}`, '3 _MIME image/jpeg', '3 _BYTES 600', ...(prim ? [] : [`2 TITL ${title}`]));
    };
    const numberOf = (url: string) => [...EVERY, 20].find(n => jpeg(n) === url)!;
    for (const p of Object.values(data.persons)) {
        lines.push(`0 @I${p.id}@ INDI`, `1 NAME ${p.firstName} /${p.lastName}/`, `1 SEX ${p.gender === 'female' ? 'F' : 'M'}`, `1 REFN ${p.refn}`);
        if (p.photo) file(numberOf(p.photo), 'portrait', true);
        for (const a of Object.values(data.media ?? {})) if (a.places.some(pl => 'personId' in pl && pl.personId === p.id)) file(numberOf(a.dataUrl!), a.name, false);
        for (const u of p.partnerships) lines.push(`1 FAMS @F${u}@`);
    }
    for (const u of Object.values(data.partnerships)) {
        lines.push(`0 @F${u.id}@ FAM`, `1 HUSB @I${u.person1Id}@`, `1 WIFE @I${u.person2Id}@`, '1 MARR Y');
        if (u.photo) lines.push('1 OBJE', `2 FILE strom-image:${sha(numberOf(u.photo))}`, '3 _MIME image/jpeg', '2 _PRIM Y');
    }
    return [...lines, '0 TRLR', ''].join('\n');
}

beforeEach(() => {
    stores.clear();
    posts = [];
    toast.mockClear();
    gets = 0;
    head = 'aaaa1111';
    backup = null;
    ged = gedOf(tree());
    forgetMediaRefMemory();
    forgetFilesChecked();
    vi.stubGlobal('localStorage', memoryStorage());
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
        const path = new URL(String(url)).pathname;
        if (init?.method !== 'POST') {
            if (!ged || !path.endsWith('.ged')) throw new TypeError('not here');
            gets++;
            return new Response(ged, { status: 200, headers: { 'X-Strom-Images': 'ref', 'X-Strom-Head': head } });
        }
        posts.push({ url: String(url), body: String(init.body ?? '') });
        if (path.endsWith('/media/known')) {
            const asked: string[] = JSON.parse(String(init.body)).shas;
            const held = new Set(EVERY.map(sha));
            return json({ known: Object.fromEntries(asked.map(s => [s, held.has(s) ? { id: 'I0001', kind: 'image', mime: 'image/jpeg', bytes: 600, here: true } : null])) });
        }
        if (path.endsWith('/images')) {
            const asked: string[] = JSON.parse(String(init.body)).images;
            return json({ images: EVERY.filter(n => asked.includes(sha(n))).map(n => ({ sha: sha(n), mime: 'image/jpeg', data: bytesOf(n).toString('base64') })), missing: [], more: [] });
        }
        return json({ ok: true, intake: 'R0001', state: 'written', head: 'aaaa1111' });
    }));
    vi.spyOn(TreeRenderer, 'imagePriority').mockReturnValue(undefined as never);
    vi.spyOn(SettingsManager, 'isEncryptionEnabled').mockReturnValue(false);
    vi.spyOn(SettingsManager, 'isAuditLogEnabled').mockReturnValue(false);
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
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

const held = () => {
    const d = DataManager.getData();
    return { media: Object.keys(d.media ?? {}).sort(), portrait: !!d.persons['r2' as PersonId]?.photo, couple: !!Object.values(d.partnerships)[0]?.photo };
};
const ALL_HELD = { media: ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'], portrait: true, couple: true };
const takeOffPortrait = () => DataManager.updatePerson('r2' as PersonId, { photo: null } as never);

describe('a file nobody took off is never sent as taken away (1222)', () => {
    it('missing with no note of it: the send names it as still coming, and it is had again in its place', async () => {
        await start(without(noM5, noPortrait, noCouple), tree());
        edit();
        const p = await send();
        expect(declared(p)).toBe(true);
        expect(carried(p)).toEqual(EVERY);
        await imageLoads.current()?.whenIdle();
        await settle();
        expect(held()).toEqual(ALL_HELD);
        expect(TreeManager.getTreeMetadata(LINKED)?.pendingImages).toBeUndefined();
        await reload();
        expect(held()).toEqual(ALL_HELD);
    });

    it('the research cannot be read: the send only adds; the files stay expected', async () => {
        ged = null;
        await start(without(noM5, noPortrait), tree());
        edit();
        const p = await send();
        expect(declared(p)).toBe(false);
        expect(p.body).toContain('Vallby');
        expect([...TreeManager.researchFilesLost(LINKED, DataManager.getData(), [])].sort()).toEqual(['media:m5', 'person:r2:photo']);
    });

    it('with nothing to send: found while the bridge answers, not at every look', async () => {
        await start(without(noM5), tree());
        const link = TreeManager.getTreeMetadata(LINKED)!.research!;
        const ui = page();
        vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 11, 22, 12) + 3600_000);
        await ui.researchCheckFiles(LINKED, link);
        await imageLoads.current()?.whenIdle();
        await settle();
        expect(held()).toEqual(ALL_HELD);
        await ui.researchCheckFiles(LINKED, link);
        expect(gets).toBe(1);
    });

    it('one the research no longer has is expected no more', async () => {
        ged = gedOf(without(noM5));
        await start(without(noM5), tree());
        expect(await page().researchRepairFiles(LINKED)).toBe(true);
        expect(held().media).not.toContain('m5');
        expect(TreeManager.researchFilesLost(LINKED, DataManager.getData(), [])).toEqual([]);
    });
});

describe('a file the research has and gives no copy of (1222, 1223)', () => {
    const named = () => Object.values(DataManager.getData().media ?? {}).filter(a => a.originalOnly);

    for (const known of [true, false]) {
        it(`${known ? 'lost here' : 'missing in a tree of an older app'}: it is the tree's again by its name, never sent as taken away`, async () => {
            ged = gedOf(tree(), [15]);
            await start(without(noM5), known ? tree() : null);
            const fp = contentFingerprint(DataManager.getData());
            for (let i = 0; i < 2; i++) {
                edit();
                const p = await send();
                expect(declared(p)).toBe(true);
                expect(carried(p)).toEqual(EVERY);
            }
            expect(named().map(a => [a.name, a.original?.sha256, a.places])).toEqual([['scan-5.jpg', sha(15), [{ personId: 'r5' }]]]);
            // No change of the user's: nothing to tell the research of it.
            DataManager.updatePerson('r7' as PersonId, { birthPlace: '' } as never);
            expect(contentFingerprint(DataManager.getData())).toBe(fp);
            expect(researchAutoState(LINKED).filesTold).toBeUndefined();
            await reload();
            expect(named()).toHaveLength(1);
        });
    }

    it('another file, a portrait and a couple\'s photo taken off beside it, and an edit: all of it goes, the named one stays', async () => {
        ged = gedOf(tree(), [15]);
        await start(without(noM5), tree());
        DataManager.removeMedia('m6' as never);
        takeOffPortrait();
        DataManager.updatePartnership('u1' as never, { photo: null } as never);
        DataManager.updatePerson('r7' as PersonId, { notes: 'Skrev till Vallby' } as never);
        const p = await send();
        expect(declared(p)).toBe(true);
        expect(p.body).toContain('Skrev till Vallby');
        expect(carried(p)).toEqual([1, 11, 12, 13, 14, 15]);
        expect(held()).toEqual({ media: ['m1', 'm2', 'm3', 'm4', 'm5'], portrait: false, couple: false });
        // Undo brings back what was taken off, never a tree without the named file.
        for (let i = 0; i < 4; i++) DataManager.undo();
        expect(held()).toEqual(ALL_HELD);
    });

    it('nothing changed here: nothing is due after it is back', async () => {
        ged = gedOf(tree(), [15]);
        await start(without(noM5), tree());
        const ui = page();
        expect(await ui.researchRepairFiles(LINKED)).toBe(true);
        const link = TreeManager.getTreeMetadata(LINKED)!.research!;
        expect(ui.researchSyncFingerprints(LINKED, link).matchesBase).toBe(true);
        expect(ui.researchMediaFirstDue(LINKED, link, DataManager.getData(), true)).toBe(false);
        await ui.postResearchSendNow(LINKED, { auto: true });
        expect(posts.filter(x => new URL(x.url).pathname.endsWith('/sync'))).toHaveLength(0);
    });
});

describe('what is taken off while the missing files cannot be found (1223)', () => {
    it('stays due and is said to wait; it goes once they are found', async () => {
        ged = null;
        await start(without(noM5), tree());
        DataManager.removeMedia('m6' as never);
        takeOffPortrait();
        const ui = page();
        const link = () => TreeManager.getTreeMetadata(LINKED)!.research!;
        expect(ui.researchRemovalsWaiting(LINKED, link(), DataManager.getData())).toBe(2);
        posts = [];
        await ui.postResearchSendNow(LINKED, { auto: false });
        await settle();
        expect(declared(posts.find(x => new URL(x.url).pathname.endsWith('/sync'))!)).toBe(false);
        const said = toast.mock.calls.map(c => c[0]).join('\n');
        expect(said).toContain(strings.sync.removalsWait(2));
        expect(ui.researchRemovalsWaiting(LINKED, link(), DataManager.getData())).toBe(2);
        ged = gedOf(tree(), [15]);
        const p = await (async () => { forgetFilesChecked(); return send(ui); })();
        expect(declared(p)).toBe(true);
        expect(carried(p)).toEqual([1, 3, 11, 12, 13, 14, 15]);
        expect(ui.researchRemovalsWaiting(LINKED, link(), DataManager.getData())).toBe(0);
        expect(ui.researchUntold(LINKED, link(), DataManager.getData(), true)).toBe(false);
    });

    it('"What will be sent" names what was taken off, never what is only missing', async () => {
        ged = null;
        await start(without(noM5, noPortrait, d => { delete Object.values(d.partnerships)[0].photo; }), tree());
        DataManager.removeMedia('m6' as never);
        const now = DataManager.getData();
        const lost = TreeManager.researchFilesLost(LINKED, now, []) as string[];
        expect([...lost].sort()).toEqual(['media:m5', 'person:r2:photo', 'union:u1:photo']);
        const base = withoutFiles(tree(), lost);
        expect(diffByPerson(base, now).map(ch => ch.kinds)).toEqual([['attachmentRemoved']]);
        expect(diffOther(base, now)?.couples ?? []).toEqual([]);
        expect(diffByPerson(base, without(noM5, noPortrait))).toEqual([]);
    });

    it('a portrait the research only names: expected on, never sent as taken away', async () => {
        ged = gedOf(tree()).replace(`2 FILE strom-image:${sha(2)}\n3 _MIME image/jpeg\n3 _BYTES 600`, `2 FILE portrait.jpg\n2 _STROM_SHA ${sha(2)}`);
        await start(without(noPortrait), tree());
        TreeManager.getTreeMetadata(LINKED)!.researchFiles!['person:r2:photo'] = sha(2);
        expect(TreeManager.researchFilesHeld(LINKED)!['person:r2:photo']).toBe(sha(2));
        edit();
        expect(declared(await send())).toBe(false);
    });
});

describe('what was taken off goes (1222)', () => {
    for (const again of [false, true]) {
        it(`a file, a portrait, a couple's photo${again ? ', the page read again before the send' : ''}`, async () => {
            await start(tree(), tree());
            DataManager.removeMedia('m5' as never);
            takeOffPortrait();
            DataManager.updatePartnership('u1' as never, { photo: null } as never);
            if (again) await reload();
            expect(held()).toEqual({ media: ['m1', 'm2', 'm3', 'm4', 'm6'], portrait: false, couple: false });
            const p = await send();
            expect(declared(p)).toBe(true);
            expect(carried(p)).toEqual([1, 11, 12, 13, 14, 16]);
            expect(gets).toBe(0);
        });
    }

    it('beside a lost one: the lost one comes back, the one taken off does not', async () => {
        await start(without(noM5), tree());
        DataManager.removeMedia('m6' as never);
        takeOffPortrait();
        const p = await send();
        expect(declared(p)).toBe(true);
        expect(carried(p)).toEqual([1, 3, 11, 12, 13, 14, 15]);
        await imageLoads.current()?.whenIdle();
        await settle();
        expect(held()).toEqual({ media: ['m1', 'm2', 'm3', 'm4', 'm5'], portrait: false, couple: true });
    });

    it('a person deleted takes its portrait and files; undone, all of it is the tree\'s again', async () => {
        await start(tree(), tree());
        DataManager.deletePerson('r2' as PersonId);
        const p = await send();
        expect(declared(p)).toBe(true);
        expect(carried(p)).toEqual([1, 3, 11, 13, 14, 15, 16]);
        DataManager.undo();
        await settle();
        expect(TreeManager.researchFilesHeld(LINKED)).toHaveProperty('person:r2:photo');
        expect(carried(await send())).toEqual(EVERY);
    });
});

describe('a backup restored (1222)', () => {
    const kept = (files?: StromData): SnapshotResearchBase => {
        TreeManager.setResearchFiles(LINKED, files ?? tree());
        return { id: RESEARCH, head: 'aaaa1111', fingerprint: contentFingerprint(tree()), ...(files ? { files: missingFiles(TreeManager.researchFilesHeld(LINKED)!, without(noM5)) } : {}) };
    };

    it('taken while a file was still coming: that one is had again; one added since goes away', async () => {
        await start(tree(), tree());
        backup = { data: without(noM5, d => { delete d.media!['m6']; }), research: kept(without(d => { delete d.media!['m6']; })) };
        TreeManager.setResearchFiles(LINKED, tree());
        await DataManager.restoreSnapshot('b1');
        // By itself it waits for the file being had again, then goes.
        await page().postResearchSendNow(LINKED, { auto: true });
        await imageLoads.current()?.whenIdle();
        await settle();
        const p = await send();
        expect(declared(p)).toBe(true);
        expect(carried(p)).toEqual([1, 2, 3, 11, 12, 13, 14, 15]);
    });

    for (const [name, head, had, left] of [
        ['was to have it', 'bbbb2222', true, ['media:m5']],
        ['is of the version the tree holds', 'aaaa1111', false, ['media:m5']],
        ['is of another version and knows nothing of it', 'bbbb2222', false, []],
    ] as const) {
        it(`restored while a file still comes, the backup ${name}: ${left.length ? 'said at once as missing' : 'it goes nowhere'}`, async () => {
            await start(without(noM5), tree());
            const m5 = tree().media!['m5'];
            startImageLoad({
                treeId: LINKED, url: 'http://127.0.0.1:1/t/images',
                pending: [{ key: 'media:m5', ref: { sha: sha(15), mime: 'image/png', bytes: 600 }, owner: { personIds: [] }, media: m5 }],
                deps: {
                    fetch: { fetch: () => new Promise<Response>(() => {}), sha256Hex: async () => '', sleep: async () => {} },
                    currentTreeId: () => LINKED, write: () => [], store: () => undefined, emit: () => undefined,
                },
            });
            backup = { data: without(noM5), research: { id: RESEARCH, head, fingerprint: contentFingerprint(tree()), files: had ? { 'media:m5': sha(15) } : {} } };
            await DataManager.restoreSnapshot('b1');
            expect(Object.keys(TreeManager.getTreeMetadata(LINKED)!.pendingImages ?? {})).toEqual(left);
        });
    }

    it('an older backup, not saying it: nothing is sent as taken away', async () => {
        await start(tree(), tree());
        backup = { data: without(noM5), research: kept() };
        await DataManager.restoreSnapshot('b1');
        edit();
        expect(carried(await send())).toEqual(EVERY);
    });
});

describe('a tree of an older app (1222)', () => {
    it('that lost files: they are found and come back; the send takes nothing away', async () => {
        await start(without(noM5, noPortrait), null);
        edit();
        const p = await send();
        expect(declared(p)).toBe(true);
        expect(carried(p)).toEqual(EVERY);
        await imageLoads.current()?.whenIdle();
        await settle();
        expect(held().portrait).toBe(true);
        expect(held().media).toHaveLength(6);
        expect(TreeManager.researchFilesHeld(LINKED)).not.toBeNull();
    });

    it('a newer version in the research: not known what was here, the send only adds', async () => {
        await start(without(noM5), null);
        head = 'bbbb2222';
        edit();
        expect(declared(await send())).toBe(false);
        expect(held().media).not.toContain('m5');
    });

    it('a file it noted as taken off goes', async () => {
        await start(without(noM5), null);
        patchResearchAutoState(LINKED, { filesTold: { 'm5|': true, 'm5|p:r5': true } });
        const p = await send();
        expect(declared(p)).toBe(true);
        expect(carried(p)).toEqual([1, 2, 3, 11, 12, 13, 14, 16]);
        expect(researchAutoState(LINKED).filesTold?.['m5|']).toBe(false);
    });

    it('with every file: known from its opening on, a removal after it goes', async () => {
        await start(tree(), null);
        await settle();
        DataManager.removeMedia('m5' as never);
        await reload();
        const p = await send();
        expect(declared(p)).toBe(true);
        expect(carried(p)).not.toContain(15);
        expect(gets).toBe(0);
    });
});
