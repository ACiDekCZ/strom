/**
 * Images that stay in the research (a very large tree, spec 160 K5.2): the
 * tree waits for them without asking, one is asked for once it is wanted,
 * an output wants them all and lets go of what did not come. Their small
 * pictures are only shown: no reference of the pool, no Blob to hand on, no
 * image of the tree under the original's hash. Invented data only.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createHash } from 'node:crypto';

const media = new Map<string, unknown>();

vi.mock('../storage.js', () => ({
    StorageManager: {
        async init() {},
        async get<T>(_s: string, key: string): Promise<T | null> { return (media.get(key) as T) ?? null; },
        async set(_s: string, key: string, v: unknown) { media.set(key, v); },
        async setTogether() {},
        async heldKeys(store: string, ids: string[]): Promise<Set<string>> {
            const all = new Set<string>(await (this as unknown as { keys(s: string): Promise<string[]> }).keys(store));
            return new Set(ids.filter(id => all.has(id)));
        },
        async keys(): Promise<string[]> { return [...media.keys()]; },
        async getAll(): Promise<unknown[]> { return []; },
        async getMany<T>(_s: string, keys: string[]): Promise<Map<string, T | null>> {
            return new Map(keys.map(k => [k, (media.get(k) as T) ?? null]));
        },
        async delete(_s: string, key: string) { media.delete(key); },
        async flush() {},
    },
}));

import { applyImageFills, awaitTreeImages, imageLoads, imagesToAwait, resetImageLoads, startImageLoad, type PendingImage } from '../image-loads.js';
import { sha256Hex, fetchImageBatch, fetchThumbBatch, isPendingImageUrl, pendingImageUrl, type ImageFetchDeps, type ImageRef } from '../research-image-refs.js';
import { portraitIsSoft } from '../ui/sharp-portrait.js';
import { REMOTE_THUMB_PREFIX, dropUnneededRemoteThumbs, loadLargeRemoteThumb, loadRemoteThumb, resetRemoteThumbs, setHouseThumbSource, setRemoteThumbSource } from '../remote-thumbs.js';
import { isPoolRef, poolIdOf, poolKeyOf, remoteThumbAddr, remoteThumbSha } from '../image-ref.js';
import { imageBlob, imageUrl, imageUrlWhileShown, imgSrcAttr } from '../image-src.js';
import { packImagesAnswer, unpackImagesAnswer } from '../images-answer-binary.js';
import { imgStateOf, shownPhoto, standInState } from '../ui/image-slot.js';
import { toPersonId } from '../ids.js';
import type { StromData } from '../types.js';

const jpeg = (salt: number, n = 400): Buffer => Buffer.from([0xFF, 0xD8, 0xFF, 0xE0,
    0xFF, 0xC0, 0x00, 0x11, 0x08, 0, 10, 0, 10, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    ...Array.from({ length: n }, (_, i) => (i * 7 + salt) & 0xFF), 0xFF, 0xD9]);
const shaOf = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const URL_IMAGES = 'http://127.0.0.1:1/t/images';
const settle = async (): Promise<void> => { for (let i = 0; i < 30; i++) await new Promise(r => setTimeout(r, 0)); };

/** `n` people whose portraits stay in the research. */
function tree(n: number): { data: StromData; pending: PendingImage[]; whole: Map<string, Buffer> } {
    const persons: Record<string, unknown> = {};
    const pending: PendingImage[] = [];
    const whole = new Map<string, Buffer>();
    for (let i = 0; i < n; i++) {
        const id = toPersonId(`p${i}`);
        persons[id] = { id, firstName: `N${i}`, lastName: 'X', gender: 'male', partnerships: [], parentIds: [], childIds: [] };
        const img = jpeg(i);
        whole.set(shaOf(img), img);
        pending.push({ key: `person:${id}:photo`, ref: { sha: shaOf(img), mime: 'image/jpeg', bytes: img.length }, owner: { personIds: [id] } });
    }
    return { data: { persons, partnerships: {} } as unknown as StromData, pending, whole };
}

/** A bridge with the images; `thumb` asks answer a small copy. */
function bridge(whole: Map<string, Buffer>, o: { down?: boolean; late?: Set<string> } = {}) {
    const asks: { images: string[]; thumb?: number }[] = [];
    const deps = {
        fetch: (async (_url: string, init?: RequestInit) => {
            if (o.down) throw new TypeError('offline');
            const body = JSON.parse(String(init?.body)) as { images: string[]; thumb?: number };
            asks.push(body);
            const more = body.images.filter(s => o.late?.delete(s));
            const images = body.images.filter(s => whole.has(s) && !more.includes(s)).map(sha => ({
                sha, mime: 'image/jpeg', data: (body.thumb ? jpeg(200, 20) : whole.get(sha)!).toString('base64'), ...(body.thumb ? { thumb: body.thumb } : {}),
            }));
            return new Response(JSON.stringify({ images, missing: body.images.filter(s => !whole.has(s)), more }), { headers: { 'content-type': 'application/json' } });
        }) as typeof fetch,
        sha256Hex, sleep: async () => {},
    } as ImageFetchDeps;
    return { deps, asks, o };
}

function start(t: ReturnType<typeof tree>, b: ReturnType<typeof bridge>) {
    const done: number[] = [];
    const q = startImageLoad({
        treeId: 'tree-a', url: URL_IMAGES, pending: t.pending, onDemand: true,
        deps: { fetch: b.deps, currentTreeId: () => 'tree-a', write: (_id, fills) => applyImageFills(t.data, fills), store: () => {}, emit: () => {} },
        onDone: r => { done.push(r.failed); },
    })!;
    return { q, done };
}

beforeEach(() => { media.clear(); });
afterEach(() => { resetImageLoads(); resetRemoteThumbs(); });

describe('the queue of images that stay in the research', () => {
    it('asks for nothing by itself, is over at once and shows no count', async () => {
        const t = tree(300), b = bridge(t.whole), l = start(t, b);
        await settle();
        expect(b.asks).toEqual([]);
        expect(l.done).toEqual([0]);
        expect(l.q.snapshot()).toMatchObject({ phase: 'idle', total: 0, left: 0, failed: 0, remote: 300, quiet: true });
        expect(imgStateOf(t.pending[0].key, false)).toBe('none');
        // Still what the tree waits for: noted with it, seen by the counts and by a send.
        expect(imageLoads.onItsWay(t.pending[0].key)).toBe(true);
        expect(Object.keys(l.q.notes(true)).length).toBe(300);
        expect(isPendingImageUrl(imageLoads.view(t.data).persons[toPersonId('p7')].photo)).toBe(true);
    });

    it('one that is opened comes alone, whole, into the tree', async () => {
        const t = tree(5), b = bridge(t.whole), l = start(t, b);
        imageLoads.want([t.pending[3].key]);
        await l.q.whenIdle();
        expect(b.asks).toEqual([{ images: [t.pending[3].ref.sha] }]);
        expect(t.data.persons[toPersonId('p3')].photo).toBe(`data:image/jpeg;base64,${t.whole.get(t.pending[3].ref.sha)!.toString('base64')}`);
        expect(t.data.persons[toPersonId('p2')].photo).toBeUndefined();
        expect(l.q.snapshot()).toMatchObject({ remote: 4, quiet: true });
    });

    it('opened without the research: it stays in the research, and comes when opened again', async () => {
        const t = tree(2), b = bridge(t.whole, { down: true }), l = start(t, b);
        imageLoads.want([t.pending[0].key]);
        await l.q.whenIdle();
        expect(imageLoads.entryOf(t.pending[0].key)).toMatchObject({ state: 'remote', reason: 'offline' });
        b.o.down = false;
        imageLoads.want([t.pending[0].key]);
        await l.q.whenIdle();
        expect(imageLoads.stateOf(t.pending[0].key)).toBe('loaded');
    });

    it('an output takes all of them, with a count; what does not come stays in the research after it', async () => {
        const t = tree(40), b = bridge(t.whole), l = start(t, b);
        expect(imagesToAwait('tree-a')).toBe(true);
        const gone = t.pending[5].ref.sha;
        t.whole.delete(gone);
        let most = 0;
        const res = await awaitTreeImages({ title: 'x', treeId: 'tree-a' }, {
            waiting: (_t, s) => { most = Math.max(most, s.total); }, ask: async () => 'without', close: () => {},
        });
        expect(res).toBe('without');
        expect(most).toBe(40);
        expect(Object.values(t.data.persons).filter(p => p.photo).length).toBe(39);
        expect(l.q.snapshot().quiet).toBe(true);
    });
});

describe('small pictures are only shown', () => {
    const sha = shaOf(jpeg(1));

    it('their address is no reference of the pool and gives no image to hand on', async () => {
        const addr = remoteThumbAddr(sha);
        expect([isPoolRef(addr), poolIdOf(addr), remoteThumbSha(addr)]).toEqual([false, null, sha]);
        media.set(REMOTE_THUMB_PREFIX + sha, { mime: 'image/jpeg', bytes: new Uint8Array(jpeg(200, 20)).buffer });
        expect(await loadRemoteThumb(poolKeyOf(addr)!)).not.toBeNull();
        expect(await imageBlob(addr)).toBeNull();
        expect(imgSrcAttr(pendingImageUrl({ sha, mime: 'image/jpeg' }))).toContain(`data-pool-ref="s:${sha}"`);
    });

    it('a place shows the one of an image that stays in the research; a stand-in of it has no veil', () => {
        const t = tree(1), b = bridge(t.whole);
        start(t, b);
        expect(shownPhoto(t.pending[0].key, undefined)).toBe(remoteThumbAddr(t.pending[0].ref.sha));
        expect(standInState(imageLoads.view(t.data).persons[toPersonId('p0')].photo)).toBe('none');
    });

    it('a small copy answered to an ask for the image itself is refused', async () => {
        const img = jpeg(9);
        const deps = { fetch: (async () => new Response(JSON.stringify({ images: [{ sha: shaOf(img), mime: 'image/jpeg', data: img.toString('base64'), thumb: 256 }], missing: [], more: [] }), { headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch, sha256Hex, sleep: async () => {} } as ImageFetchDeps;
        const got = await fetchImageBatch(URL_IMAGES, [{ sha: shaOf(img), mime: 'image/jpeg' }], deps);
        expect([got.images.size, got.missing]).toEqual([0, [shaOf(img)]]);
    });

    it('the binary answer of the phone keeps the mark of a small copy', () => {
        const bytes = new Uint8Array(jpeg(3, 20));
        const data = Buffer.from(bytes).toString('base64');
        const packed = packImagesAnswer(new TextEncoder().encode(JSON.stringify({
            images: [{ sha, mime: 'image/jpeg', data, thumb: 256 }, { sha: shaOf(jpeg(2)), mime: 'image/jpeg', data }], missing: [], more: [],
        })))!;
        const back = unpackImagesAnswer(packed.slice().buffer as ArrayBuffer)!;
        expect(back.images.map(i => i.thumb)).toEqual([256, undefined]);
    });

    it('fetchThumbBatch: a small copy by its mark, one sent whole by its hash, anything else missing', async () => {
        const [a, w, bad] = [jpeg(1), jpeg(2), jpeg(3)];
        const refs: ImageRef[] = [a, w, bad].map(b => ({ sha: shaOf(b), mime: 'image/jpeg' }));
        const deps = { fetch: (async () => new Response(JSON.stringify({ images: [
            { sha: shaOf(a), mime: 'image/jpeg', data: jpeg(200, 20).toString('base64'), thumb: 256 },
            { sha: shaOf(w), mime: 'image/jpeg', data: w.toString('base64') },
            { sha: shaOf(bad), mime: 'image/jpeg', data: a.toString('base64') },
        ], missing: [], more: [] }), { headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch, sha256Hex, sleep: async () => {} } as ImageFetchDeps;
        const got = await fetchThumbBatch(URL_IMAGES, refs, deps);
        expect(got.thumbs.map(t => [t.sha, t.whole])).toEqual([[shaOf(a), false], [shaOf(w), true]]);
        expect(got.missing).toEqual([shaOf(bad)]);
    });

    it('one a card asks for before it has an element for it comes; one asked for an element no longer shown does not', async () => {
        const t = tree(2);
        const b = bridge(t.whole);
        const refs = new Map(t.pending.map(p => [p.ref.sha, p.ref]));
        setRemoteThumbSource({ url: () => URL_IMAGES, deps: b.deps, refOf: s => refs.get(s) ?? null });
        const [asked, gone] = t.pending.map(p => remoteThumbAddr(p.ref.sha));
        const [a, g] = await Promise.all([imageUrl(asked), imageUrlWhileShown(poolKeyOf(gone)!)]);
        expect(a).toMatch(/^blob:/);
        expect(g).toBe('');
        expect(b.asks.flatMap(x => x.images)).toEqual([t.pending[0].ref.sha]);
    });

    it('a larger one for a portrait drawn soft: asked alone by its size, never the photo, never kept', async () => {
        const t = tree(2), b = bridge(t.whole), sha = t.pending[0].ref.sha;
        setRemoteThumbSource({ url: () => URL_IMAGES, deps: b.deps, refOf: s => t.pending.find(p => p.ref.sha === s)?.ref ?? null });
        b.o.late = new Set([sha]);
        expect((await loadLargeRemoteThumb(sha))?.type).toBe('image/jpeg');
        expect(b.asks).toEqual([{ images: [sha], thumb: 512 }, { images: [sha], thumb: 512 }]);
        expect([...media.keys()]).toEqual([]);
        b.o.down = true;
        expect(await loadLargeRemoteThumb(sha)).toBeNull();
        setRemoteThumbSource(null);
        expect(await loadLargeRemoteThumb(sha)).toBeNull();
        // 186 x 256 in a square of 94 px: soft on a phone's display, sharp on an ordinary one; a small whole photo has none larger.
        const box = { width: 94, height: 94 };
        expect([portraitIsSoft(186, 256, box, 3), portraitIsSoft(186, 256, box, 1), portraitIsSoft(60, 80, box, 3)]).toEqual([true, false, false]);
    });

    it('asked for together, kept for the next visit, gone when no tree waits for them', async () => {
        const t = tree(100), b = bridge(t.whole, { late: new Set([...tree(100).whole.keys()].slice(0, 3)) });
        const byRef = new Map(t.pending.map(p => [p.ref.sha, p.ref]));
        setRemoteThumbSource({ url: () => URL_IMAGES, deps: b.deps, refOf: s => byRef.get(s) ?? null });
        const keys = t.pending.map(p => `s:${p.ref.sha}`);
        const shown = await Promise.all(keys.map(k => loadRemoteThumb(k, () => k !== keys[50])));
        expect(shown.filter(Boolean).length).toBe(99);
        expect(b.asks.every(a => a.thumb === 256 && a.images.length <= 60)).toBe(true);
        expect(b.asks.flatMap(a => a.images)).not.toContain(t.pending[50].ref.sha);
        await settle();
        const asked = b.asks.length;
        setRemoteThumbSource(null);
        expect((await Promise.all(keys.map(k => loadRemoteThumb(k)))).filter(Boolean).length).toBe(99);
        expect(b.asks.length).toBe(asked);
        // Nothing under the originals' names.
        expect([...media.keys()].every(k => k.startsWith(REMOTE_THUMB_PREFIX))).toBe(true);
        expect(await dropUnneededRemoteThumbs(new Set([t.pending[0].ref.sha]))).toBe(98);
        expect([...media.keys()]).toEqual([REMOTE_THUMB_PREFIX + t.pending[0].ref.sha]);
    });

    it('a house\'s picture comes one by one through the same queue, busy asked again, and is never kept (145 T38)', async () => {
        const [a, b, gone, none] = ['a', 'b', 'c', 'd'].map(x => x.repeat(64));
        const asks: string[] = [];
        let busy = true, running = 0, most = 0;
        setHouseThumbSource({
            has: s => s !== none,
            fetch: async s => {
                asks.push(s);
                most = Math.max(most, ++running);
                await new Promise(r => setTimeout(r, 1));
                running--;
                if (s === b && busy) { busy = false; return 'later'; }
                return s === gone ? 'none' : new Blob([s]);
            },
        });
        // The tree's own source gone does not take the houses' away.
        setRemoteThumbSource(null);
        const got = await Promise.all([a, b, gone, none].map(s => loadRemoteThumb(`s:${s}`)));
        expect(got.map(Boolean)).toEqual([true, true, false, false]);
        expect(asks.filter(s => s === b)).toHaveLength(2);
        expect(asks).not.toContain(none);
        expect(most).toBeLessThanOrEqual(2);
        await settle();
        expect(media.size).toBe(0);
        // One that went off screen before its turn is not asked for.
        const before = asks.length;
        expect(await loadRemoteThumb(`s:${a}`, () => false)).toBeNull();
        expect(asks).toHaveLength(before);
    });

    it('a house\'s picture whose request was lost is asked for once more, not over and over (0101)', async () => {
        const lost = 'e'.repeat(64), off = 'f'.repeat(64);
        const asks: string[] = [];
        setHouseThumbSource({
            has: () => true,
            fetch: async s => {
                asks.push(s);
                return s === off || asks.filter(x => x === s).length === 1 ? 'down' : new Blob([s]);
            },
        });
        const got = await Promise.all([lost, off].map(s => loadRemoteThumb(`s:${s}`)));
        expect(got.map(Boolean)).toEqual([true, false]);
        expect(asks.filter(s => s === off)).toHaveLength(2);
    });
});
