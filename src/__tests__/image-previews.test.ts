/**
 * Previews of pooled portraits (spec 159 U4): the address that asks for an
 * image's preview (`<ref>@t`), the size of a preview, and the Blobs a small
 * place is shown by — the stored preview, a preview made and stored on the
 * first ask, the image itself when it is its own preview or none can be made
 * — and the making of a tree's previews in the background.
 *
 * The pool is a mock; no canvas in Node (a preview made here is a test stub).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const previews = new Map<string, Blob | 'same'>();
const originals = new Map<string, Blob>();
const reads: string[][] = [];

vi.mock('../media-pool.js', () => ({
    async loadPreviewRecords(ids: readonly string[]) {
        return new Map(ids.map(id => [id, previews.get(id) ?? null]));
    },
    async storePreview(id: string, p: Blob | 'same') { previews.set(id, p); },
    async loadImageBlobs(ids: readonly string[]) {
        reads.push([...ids]);
        return new Map(ids.map(id => [id, originals.get(id) ?? null]));
    },
}));

import { POOL_REF, poolKeyOf, poolKeyParts, previewRef, previewSource, PREVIEW_PX, PREVIEW_MIN_SOURCE_PX } from '../image-ref.js';
import { previewSize, makePreview, loadPreviewBlobs, startPreviewBackfill, setPreviewBackfill } from '../image-thumb.js';

const ID = (n: number) => 'p:' + String(n).repeat(40).slice(0, 40);
const REF = (n: number) => POOL_REF + ID(n);
const jpeg = (n: number) => new Blob([new Uint8Array(32).fill(n)], { type: 'image/jpeg' });

beforeEach(() => {
    previews.clear();
    originals.clear();
    reads.length = 0;
    setPreviewBackfill(true);
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('the address of a preview', () => {
    it('a pooled reference asks for its preview; the key and its parts carry it; its source is the reference', () => {
        const ref = previewRef(REF(1));
        expect(ref).toBe(REF(1) + '@t');
        expect(poolKeyOf(ref)).toBe(ID(1) + '@t');
        expect(poolKeyParts(ID(1) + '@t')).toEqual({ id: ID(1), orient: 0, thumb: true });
        expect(poolKeyParts(ID(1) + '@o6')).toEqual({ id: ID(1), orient: 6, thumb: false });
        expect(previewSource(ref)).toBe(REF(1));
        expect(previewSource(REF(1))).toBe(REF(1));
    });

    it('not for a small image, a GIF, a data URL or a turned reference', () => {
        expect(previewRef(REF(1), { w: PREVIEW_MIN_SOURCE_PX, h: 2000 })).toBe(REF(1));
        expect(previewRef(REF(1), { w: 2000, h: 3000, head: 'data:image/gif;base64,' })).toBe(REF(1));
        expect(previewRef(REF(1), { w: 2000, h: 3000, head: 'data:image/jpeg;base64,' })).toBe(REF(1) + '@t');
        expect(previewRef('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
        expect(previewRef(REF(1) + '@o6')).toBe(REF(1) + '@o6');
    });
});

describe('the size of a preview', () => {
    it('PREVIEW_PX on the shorter side; none for an image small enough', () => {
        expect(previewSize(2000, 3000)).toEqual({ w: PREVIEW_PX, h: 384 });
        expect(previewSize(3000, 2000)).toEqual({ w: 384, h: PREVIEW_PX });
        expect(previewSize(PREVIEW_MIN_SOURCE_PX, 5000)).toBeNull();
        expect(previewSize(0, 0)).toBeNull();
    });

    it('a GIF is its own; a kind or a place it cannot be made in gives none', async () => {
        expect(await makePreview(new Blob([new Uint8Array(4)], { type: 'image/gif' }))).toBe('same');
        expect(await makePreview(new Blob([new Uint8Array(4)], { type: 'image/svg+xml' }))).toBeNull();
        vi.stubGlobal('createImageBitmap', undefined);
        expect(await makePreview(jpeg(1))).toBeNull();
    });
});

describe('the Blobs of a small place', () => {
    it('the stored preview, without reading the image', async () => {
        const p = jpeg(9);
        previews.set(ID(1), p);
        const got = await loadPreviewBlobs([ID(1)]);
        expect(got.get(ID(1))).toBe(p);
        expect(reads).toEqual([]);
    });

    it('"same": the image itself; not in the pool: null', async () => {
        previews.set(ID(1), 'same');
        originals.set(ID(1), jpeg(1));
        const got = await loadPreviewBlobs([ID(1), ID(2)]);
        expect(got.get(ID(1))).toBe(originals.get(ID(1)));
        expect(got.get(ID(2))).toBeNull();
    });

    it('none can be made here: the image itself, and it is not tried again', async () => {
        vi.stubGlobal('createImageBitmap', undefined);
        originals.set(ID(3), jpeg(3));
        expect((await loadPreviewBlobs([ID(3)])).get(ID(3))).toBe(originals.get(ID(3)));
        expect(previews.has(ID(3))).toBe(false);
        expect((await loadPreviewBlobs([ID(3)])).get(ID(3))).toBe(originals.get(ID(3)));
    });

    it('made on the first ask and stored (a decodable image)', async () => {
        const small = new Blob([new Uint8Array(8)], { type: 'image/jpeg' });
        const bitmap = { width: 2000, height: 3000, close: vi.fn() };
        vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
        const drawImage = vi.fn();
        vi.stubGlobal('OffscreenCanvas', class {
            constructor(public width: number, public height: number) {}
            getContext() { return { drawImage, imageSmoothingQuality: 'low' }; }
            convertToBlob() { return Promise.resolve(small); }
        });
        originals.set(ID(4), jpeg(4));
        const got = await loadPreviewBlobs([ID(4)]);
        expect(got.get(ID(4))).toBe(small);
        expect(previews.get(ID(4))).toBe(small);
        expect(bitmap.close).toHaveBeenCalled();
        // Halved down to twice the size, then once to it: the last draw is PREVIEW_PX wide.
        expect(drawImage.mock.calls[drawImage.mock.calls.length - 1].slice(-2)).toEqual([PREVIEW_PX, 384]);
    });

    it('scaled by the browser where it resizes a bitmap: one small canvas, never one of the large picture', async () => {
        const small = new Blob([new Uint8Array(8)], { type: 'image/jpeg' });
        const bitmap = { width: 2000, height: 3000, close: vi.fn() };
        const scaled = { width: PREVIEW_PX, height: 384, close: vi.fn() };
        vi.stubGlobal('createImageBitmap', vi.fn(async (_src: unknown, o?: { resizeWidth?: number; resizeHeight?: number }) =>
            o?.resizeWidth === PREVIEW_PX && o?.resizeHeight === 384 ? scaled : bitmap));
        const sizes: number[][] = [];
        const drawImage = vi.fn();
        vi.stubGlobal('OffscreenCanvas', class {
            constructor(public width: number, public height: number) { sizes.push([width, height]); }
            getContext() { return { drawImage, imageSmoothingQuality: 'low' }; }
            convertToBlob() { return Promise.resolve(small); }
        });
        originals.set(ID(8), jpeg(8));
        expect((await loadPreviewBlobs([ID(8)])).get(ID(8))).toBe(small);
        expect(sizes).toEqual([[PREVIEW_PX, 384]]);
        expect(drawImage).toHaveBeenCalledTimes(1);
        expect(drawImage.mock.calls[0][0]).toBe(scaled);
        expect(scaled.close).toHaveBeenCalled();
        expect(bitmap.close).toHaveBeenCalled();
    });
});

describe('the previews made in the background', () => {
    it('only the ones not stored yet; a later start takes over', async () => {
        vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 1000, height: 1000, close() {} })));
        vi.stubGlobal('OffscreenCanvas', class {
            getContext() { return { drawImage() {} }; }
            convertToBlob() { return Promise.resolve(jpeg(0)); }
        });
        for (const n of [1, 2, 7]) originals.set(ID(n), jpeg(n));
        previews.set(ID(1), jpeg(9));
        expect(await startPreviewBackfill([ID(1), ID(2), ID(7), ID(2)], () => false, 0)).toBe(2);
        expect(reads.flat()).toEqual([ID(2), ID(7)]);
        expect(previews.has(ID(2)) && previews.has(ID(7))).toBe(true);

        // Stopped: nothing more.
        originals.set(ID(5), jpeg(5));
        const first = startPreviewBackfill([ID(5)], () => false, 0);
        const second = startPreviewBackfill([], () => false, 0);
        expect(await first).toBe(0);
        expect(await second).toBe(0);
        setPreviewBackfill(false);
        expect(await startPreviewBackfill([ID(5)], () => false, 0)).toBe(0);
        expect(previews.has(ID(5))).toBe(false);
    });

    it('waits while the page is busy', async () => {
        vi.useFakeTimers();
        vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 1000, height: 1000, close() {} })));
        vi.stubGlobal('OffscreenCanvas', class {
            getContext() { return { drawImage() {} }; }
            convertToBlob() { return Promise.resolve(jpeg(0)); }
        });
        originals.set(ID(6), jpeg(6));
        let busy = true;
        const run = startPreviewBackfill([ID(6)], () => busy, 0);
        await vi.advanceTimersByTimeAsync(5000);
        expect(reads).toEqual([]);
        busy = false;
        await vi.advanceTimersByTimeAsync(2000);
        expect(await run).toBe(1);
    });
});
