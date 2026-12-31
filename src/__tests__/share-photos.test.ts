/**
 * A smaller file to send (spec 179 §4, K4.1):
 * - shrinkMediaForShare: image files over 1600 px go as a smaller JPEG under
 *   the same id with `shrunkFrom`; smaller pictures and PDFs as they are; a
 *   portrait's crop kept; the owner's tree never changed;
 * - 'none' leaves the photos out as Export's "without photos" (documents stay,
 *   the image files among them smaller as with 'small');
 * - a change file carries only new and changed photos, as chosen; the share's
 *   smaller copy of an unchanged photo is no change, also after the share's
 *   baseline moved on (the owner's change file, ownerChangePreview);
 * - the size line: the estimate (smaller < full, none < smaller, a cut's
 *   photos of the tree's), its batches stop on abort, the 20 MB warning, sizes
 *   with a no-break space.
 * StorageManager is an in-memory Map; the canvas is a stub. Invented data.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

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
        async getMany<T>(store: string, keys: string[]): Promise<Map<string, T>> {
            return new Map(keys.filter(k => st(store).has(k)).map(k => [k, st(store).get(k) as T]));
        },
        async flush(): Promise<void> {},
    },
}));

import { TreeManager } from '../tree-manager.js';
import type { Attachment, PersonId, ShareRecord, StromData, TreeId, TreeMetadata } from '../types.js';
import {
    countChangedPhotos, countImageFiles, estimateShareData, shareContent, sharePacketMedia, shareSizeSentence, shareSizeText,
    shareSizeWarns, shrinkMediaForShare, SHARE_SIZE_WARN_BYTES, type ShrinkOptions,
} from '../share-photos.js';
import { applyContentOptions } from '../privacy.js';
import { buildChangePacket } from '../share-diff.js';
import { dataUrlTextImageSize } from '../data-url-size.js';
import { saveBaseline } from '../share-baselines.js';
import { advanceShareBaseline, ownerChangePreview } from '../share-owner.js';
import { setLanguage } from '../strings.js';

/** A PNG-looking picture of w×h pixels (a real IHDR, invented pixels), `bytes` long. */
function png(w: number, h: number, fill = 7, bytes = 1500): string {
    const b = new Uint8Array(bytes);
    for (let i = 0; i < b.length; i++) b[i] = (i * fill) & 0xff;
    b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(b.buffer).setUint32(16, w);
    new DataView(b.buffer).setUint32(20, h);
    return `data:image/png;base64,${Buffer.from(b).toString('base64')}`;
}

const PDF = `data:application/pdf;base64,${Buffer.from('%PDF-1.4 invented letter').toString('base64')}`;

/** The canvas stub: a picture over 1600 px comes back as a 1600 px "JPEG" (its size kept in the header). */
const compressed: string[] = [];
const shrink: ShrinkOptions = {
    readBlobs: async (values) => values.map(v => new Blob([v], { type: 'text/plain' })),
    compress: async (blob) => {
        const url = await blob.text();
        const size = dataUrlTextImageSize(url)!;
        compressed.push(url);
        const s = Math.min(1, 1600 / Math.max(size.w, size.h));
        const w = Math.round(size.w * s), h = Math.round(size.h * s);
        return { dataUrl: png(w, h, 3).replace('image/png', 'image/jpeg'), width: w, height: h, sourceWidth: size.w, sourceHeight: size.h };
    },
};

function file(id: string, dataUrl: string, personId: string, o: Partial<Attachment> = {}): Attachment {
    return {
        id, name: `${id}.png`, mimeType: dataUrl.slice(5, dataUrl.indexOf(';')), dataUrl, sizeBytes: 1500,
        places: [{ personId: personId as PersonId }], ...o,
    };
}

const BIG = png(4000, 3000, 7, 700000);
const MID = png(800, 600, 5);

/** A tree: a deceased miller with a big photo (his portrait cut from it), a letter (PDF), a small photo; his living granddaughter. */
function tree(): StromData {
    return {
        version: 7,
        persons: {
            d1: {
                id: 'd1', firstName: 'Orvald', lastName: 'Tarnweck', gender: 'male', isPlaceholder: false,
                birthDate: '1850-03-02', deathDate: '1920-11-05', partnerships: [], parentIds: [], childIds: ['l1'],
                photo: png(256, 256, 9),
                photoSource: { attachmentId: 'm_big', crop: { region: { x: 0.25, y: 0.1, w: 0.3, h: 0.4 } } },
            },
            l1: {
                id: 'l1', firstName: 'Ysolde', lastName: 'Tarnweck', gender: 'female', isPlaceholder: false,
                birthDate: '1984-07-19', partnerships: [], parentIds: ['d1'], childIds: [],
            },
        },
        partnerships: {},
        media: {
            m_big: file('m_big', BIG, 'd1'),
            m_mid: file('m_mid', MID, 'd1'),
            m_pdf: file('m_pdf', PDF, 'd1'),
        },
    } as unknown as StromData;
}

beforeEach(() => {
    compressed.length = 0;
    setLanguage('en');
});

describe('shrinkMediaForShare (spec 179 §4)', () => {
    it('a picture over 1600 px goes smaller under its id, smaller pictures and PDFs as they are, the crop kept', async () => {
        const owner = tree();
        const before = structuredClone(owner);
        const out = await shrinkMediaForShare(owner, 'small', shrink);
        const big = out.media!.m_big;
        expect(big.id).toBe('m_big');
        expect(big.mimeType).toBe('image/jpeg');
        expect(dataUrlTextImageSize(big.dataUrl)).toEqual({ w: 1600, h: 1200 });
        expect(big.shrunkFrom).toEqual({ w: 4000, h: 3000 });
        expect(big.places).toEqual(owner.media!.m_big.places);
        expect(big.sizeBytes).toBeLessThan(owner.media!.m_big.dataUrl.length);
        expect(out.media!.m_mid).toBe(owner.media!.m_mid);
        expect(out.media!.m_pdf).toBe(owner.media!.m_pdf);
        // The portrait's crop is relative: unchanged, still naming the same file.
        expect(out.persons['d1' as PersonId].photoSource).toEqual(before.persons['d1' as PersonId].photoSource);
        // Only the big one was decoded.
        expect(compressed).toEqual([BIG]);
        // The owner's tree is never changed.
        expect(owner).toEqual(before);
    });

    it('full leaves the pictures; nothing over 1600 px: the same data', async () => {
        const owner = tree();
        expect(await shrinkMediaForShare(owner, 'full', shrink)).toBe(owner);
        delete owner.media!.m_big;
        expect(await shrinkMediaForShare(owner, 'small', shrink)).toBe(owner);
        expect(await shrinkMediaForShare(owner, 'none', shrink)).toBe(owner);
        expect(compressed).toEqual([]);
    });

    it('none: an image file the file keeps without its photos (a scan) goes smaller as with Smaller', async () => {
        const SCAN = png(3200, 2400, 11, 2000000);
        const owner = tree();
        owner.media!.m_scan = file('m_scan', SCAN, 'd1');
        const before = structuredClone(owner);
        const out = await shrinkMediaForShare(applyContentOptions(owner, shareContent(false, 'none')), 'none', shrink);
        // The portrait's file is left out, never decoded; the scan goes smaller under its id; the PDF as it is.
        expect(out.media?.m_big).toBeUndefined();
        expect(compressed).toEqual([SCAN]);
        expect(out.media!.m_scan).toMatchObject({ id: 'm_scan', mimeType: 'image/jpeg', shrunkFrom: { w: 3200, h: 2400 } });
        expect(dataUrlTextImageSize(out.media!.m_scan.dataUrl)).toEqual({ w: 1600, h: 1200 });
        expect(out.media!.m_pdf.dataUrl).toBe(PDF);
        expect(owner).toEqual(before);
        // The size line guesses it smaller too.
        const none = await estimateShareData(owner, 'none');
        const noneFull = await estimateShareData(applyContentOptions(owner, shareContent(false, 'none')), 'full');
        expect(none.bytes).toBeLessThan(noneFull.bytes - SCAN.length / 2);
    });

    it('a picture that cannot be decoded goes as it is', async () => {
        const out = await shrinkMediaForShare(tree(), 'small', { ...shrink, compress: async () => { throw new Error('decode'); } });
        expect(out.media!.m_big.dataUrl).toBe(BIG);
        expect(out.media!.m_big.shrunkFrom).toBeUndefined();
    });

    it('none: the photos left out as Export\'s "without photos", the documents stay', () => {
        const out = applyContentOptions(tree(), shareContent(false, 'none'));
        expect(out.persons['d1' as PersonId].photo).toBeUndefined();
        expect(out.media?.m_big).toBeUndefined();
        expect(out.media?.m_pdf).toBeDefined();
        expect(shareContent(false, 'small')).toBe(false);
    });
});

describe('a change file carries only new and changed photos (spec 179 §4)', () => {
    it('the share\'s smaller copy of an unchanged photo is no change; a new photo goes smaller', async () => {
        const owner = tree();
        const base = await shrinkMediaForShare(owner, 'small', shrink);
        compressed.length = 0;
        const same = await sharePacketMedia(base, owner, 'small', shrink);
        expect(same.photos).toBe(0);
        expect(same.data.media!.m_big.dataUrl).toBe(base.media!.m_big.dataUrl);
        const packet = buildChangePacket(base, same.data, { baseExportId: 'exp_S' });
        expect(packet.media).toBeUndefined();
        expect(compressed).toEqual([]);
        // A new big photo of the miller's: it alone, smaller.
        const now = structuredClone(owner);
        const NEW = png(3200, 2400, 13, 50000);
        now.media!.m_new = file('m_new', NEW, 'd1');
        const next = await sharePacketMedia(base, now, 'small', shrink);
        expect(next.photos).toBe(1);
        expect(compressed).toEqual([NEW]);
        expect(next.data.media!.m_new.shrunkFrom).toEqual({ w: 3200, h: 2400 });
        // Full size: the new one whole, the unchanged one still the share's copy.
        const full = await sharePacketMedia(base, now, 'full', shrink);
        expect(full.data.media!.m_new.dataUrl).toBe(NEW);
        expect(full.data.media!.m_big.dataUrl).toBe(base.media!.m_big.dataUrl);
        // The owner's tree is never changed.
        expect(owner).toEqual(tree());
    });

    it('a photo replaced in the tree (another size) is a change', async () => {
        const base = await shrinkMediaForShare(tree(), 'small', shrink);
        const now = tree();
        now.media!.m_big = file('m_big', png(3000, 4000, 17, 40000), 'd1');
        const res = await sharePacketMedia(base, now, 'small', shrink);
        expect(res.photos).toBe(1);
        expect(res.data.media!.m_big.shrunkFrom).toEqual({ w: 3000, h: 4000 });
    });

    it('no photos: the share keeps what it has, a new or changed photo stays home', async () => {
        const base = await shrinkMediaForShare(tree(), 'small', shrink);
        const now = tree();
        now.persons['d1' as PersonId].photo = png(256, 256, 21);
        now.media!.m_new = file('m_new', png(3200, 2400, 13), 'd1');
        now.media!.m_pdf = { ...now.media!.m_pdf, title: 'Letter of 1911' };
        const res = await sharePacketMedia(base, now, 'none', shrink);
        expect(res.photos).toBe(0);
        expect(res.data.persons['d1' as PersonId].photo).toBe(base.persons['d1' as PersonId].photo);
        expect(res.data.media!.m_big.dataUrl).toBe(base.media!.m_big.dataUrl);
        expect(res.data.media!.m_new).toBeUndefined();
        // A document's change still goes.
        expect(res.data.media!.m_pdf.title).toBe('Letter of 1911');
        expect(countChangedPhotos(base, res.data)).toBe(0);
        expect(countChangedPhotos(base, now)).toBe(3);
    });
});

const OWN = 't_own' as TreeId;
const SHARE: ShareRecord = { exportId: 'exp_S', name: 'Ilsa', createdAt: '2026-12-03T09:00:00Z', scope: 'whole', privacy: 'initials', photos: 'small' };

function resetTreeManager(trees: TreeMetadata[]): void {
    const tm = TreeManager as unknown as {
        index: { version: number; activeTreeId: TreeId | null; trees: TreeMetadata[] };
        initialized: boolean; saveQueues: Map<TreeId, Promise<void>>; unreadableTrees: Set<TreeId>;
    };
    tm.index = { version: 1, activeTreeId: trees[0]?.id ?? null, trees };
    tm.initialized = true;
    tm.saveQueues = new Map();
    tm.unreadableTrees = new Set();
}

describe('the owner\'s change file after a share with smaller photos (spec 179 §3 + §4)', () => {
    beforeEach(() => {
        stores.clear();
        resetTreeManager([{ id: OWN, name: 'Tarnweck', createdAt: '2026-01-01T10:00:00Z', lastModifiedAt: '2026-01-01', personCount: 0, partnershipCount: 0, sizeBytes: 0 }]);
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-12-10T12:00:00Z'));
    });
    afterEach(() => vi.useRealTimers());

    it('the baseline saved after shrinking: the next file does not count the photos as changed, nor after it moves on', async () => {
        const owner = tree();
        // The share's file and its baseline: the data after shrinking (export.ts exportBaseline).
        await saveBaseline(OWN, 'exp_S', await shrinkMediaForShare(owner, 'small', shrink), 1000, 'initials');
        TreeManager.recordShare(OWN, SHARE);
        const first = await ownerChangePreview(OWN, 'exp_S', owner, { photos: 'small', shrink }, 2026);
        if (!first.ok) throw new Error(first.reason);
        expect(first.empty).toBe(true);
        expect(first.photoCount).toBe(0);
        // A new photo: it alone goes, smaller; the share's next baseline is the data as they went.
        const now = structuredClone(owner);
        now.persons['d1' as PersonId].notes = 'Miller at Harrowmoor';
        now.media!.m_new = file('m_new', png(3200, 2400, 13, 50000), 'd1');
        const second = await ownerChangePreview(OWN, 'exp_S', now, { photos: 'small', shrink }, 2026);
        if (!second.ok) throw new Error(second.reason);
        expect(second.photoCount).toBe(1);
        expect(second.packet.media?.added?.map(m => m.id) ?? []).toEqual(['m_new']);
        expect(second.json).not.toContain(BIG.slice(30, 90));
        await advanceShareBaseline(OWN, 'exp_S', second.packet.seq!, second.sent, second.privacy, 2000);
        const third = await ownerChangePreview(OWN, 'exp_S', now, { photos: 'small', shrink }, 2026);
        expect(third.ok && third.empty).toBe(true);
    });
});

describe('the size line (spec 179 §4)', () => {
    it('smaller photos weigh less than full ones, none less still; a cut counts its photos of the tree\'s', async () => {
        const data = tree();
        const full = await estimateShareData(data, 'full');
        const small = await estimateShareData(data, 'small');
        const none = await estimateShareData(data, 'none');
        expect(full.photos).toBe(2);
        expect(small.photos).toBe(2);
        expect(none.photos).toBe(1);
        expect(small.bytes).toBeLessThan(full.bytes);
        expect(none.bytes).toBeLessThan(small.bytes);
        expect(full.bytes).toBeGreaterThan(BIG.length + MID.length + PDF.length);
        expect(full.persons).toBe(2);
        // A guess never above the file's own size: a 1600 px picture smaller than its pixels say stays as it is.
        expect(full.bytes - small.bytes).toBeLessThanOrEqual(BIG.length);
        expect(countImageFiles(data)).toBe(2);
        expect(countImageFiles(data, 'none')).toBe(1);
    });

    it('works in batches and stops on abort', async () => {
        const data = tree();
        for (let i = 0; i < 30; i++) data.media![`m${i}`] = file(`m${i}`, png(100, 100, i + 1), 'd1');
        const abort = new AbortController();
        const run = estimateShareData(data, 'full', { batch: 5, signal: abort.signal });
        abort.abort();
        await expect(run).rejects.toThrow(/Abort/);
        const done = await estimateShareData(data, 'full', { batch: 5 });
        expect(done.photos).toBe(32);
    });

    it('over 25 MB the warning; sizes with a no-break space; the sentence of the whole tree and of a cut', () => {
        expect(SHARE_SIZE_WARN_BYTES).toBe(25 * 1024 * 1024);
        expect(shareSizeWarns(20 * 1024 * 1024)).toBe(false);
        expect(shareSizeWarns(SHARE_SIZE_WARN_BYTES)).toBe(false);
        expect(shareSizeWarns(SHARE_SIZE_WARN_BYTES + 1)).toBe(true);
        expect(shareSizeText(19.8 * 1024 * 1024, 'cs')).toBe('19,8 MB');
        expect(shareSizeText(27.2 * 1024 * 1024, 'cs')).toBe('27 MB');
        expect(shareSizeText(0.9 * 1024 * 1024, 'en')).toBe('0.9 MB');
        expect(shareSizeText(18 * 1024, 'en')).toBe('18 kB');
        const mb = 1024 * 1024;
        expect(shareSizeSentence({ total: 19.8 * mb, app: 18.9 * mb, rest: 0.9 * mb, photos: 14, persons: 40, scoped: false, treePhotos: 14 }))
            .toBe('The file will be about <b>19.8 MB</b> (app 18.9 MB, data and 14 photos 0.9 MB).');
        setLanguage('cs');
        expect(shareSizeSentence({ total: 19.3 * mb, app: 18.9 * mb, rest: 0.4 * mb, photos: 6, persons: 23, scoped: true, treePhotos: 14 }))
            .toBe('Soubor bude mít asi <b>19,3 MB</b> (aplikace 18,9 MB, data 23 osob a 6 ze 14 fotek 0,4 MB). Jen fotky osob tohoto výřezu.');
        expect(shareSizeSentence({ total: 19 * mb, app: 18.9 * mb, rest: 50 * 1024, photos: 0, persons: 3, scoped: false, treePhotos: 0 }))
            .toBe('Soubor bude mít asi <b>19 MB</b> (aplikace 18,9 MB, data 50 kB).');
    });
});
