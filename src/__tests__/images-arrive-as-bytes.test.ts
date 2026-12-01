/**
 * A tree's photos from the research's bridge without copies of their text
 * (spec 159 U2): the worker opening a device's sealed answer hands the images
 * over as bytes, a worker that opened many MB is let go at once, the batches
 * stay small (one at a time through the tunnel) and the checked hash is
 * remembered without the bytes. Invented data only.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { packImagesAnswer, unpackImagesAnswer, IMAGES_BINARY_TYPE } from '../images-answer-binary.js';
import { runHeavyJob } from '../heavy-job.js';
import { deriveKey, sealResponse, b64url } from '../device/device-crypto.js';
import {
    arrivedImageUrl, fetchImageBatch, fetchImagesByHash, imageConcurrency, IMAGE_ASK_BYTES, IMAGE_CONCURRENCY,
    type ImageFetchDeps, type ImageRef,
} from '../research-image-refs.js';
import { takeKnownImage, forgetImageBytes, rememberImageSha } from '../known-image-bytes.js';

const shaOf = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const sha256Hex = async (b: Uint8Array): Promise<string> => shaOf(b);

/** Pseudo-random bytes (seeded, repeatable). */
function bytesOf(seed: number, n: number): Uint8Array {
    const out = new Uint8Array(n);
    let x = (seed * 2654435761) >>> 0;
    for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) >>> 0; out[i] = x >>> 24; }
    return out;
}
const b64 = (b: Uint8Array): string => Buffer.from(b).toString('base64');
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

const IMGS = [bytesOf(1, 3000), bytesOf(2, 1), bytesOf(3, 0), bytesOf(4, 70_001)];
const answerJson = (imgs: Uint8Array[], o: { missing?: string[]; more?: string[] } = {}): string => JSON.stringify({
    images: imgs.map(b => ({ sha: shaOf(b), mime: 'image/jpeg', data: b64(b) })),
    missing: o.missing ?? [], more: o.more ?? [],
});

afterEach(() => {
    forgetImageBytes();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('the answer of POST images as bytes', () => {
    it('packed and read back: each image\'s bytes, type and hash, the missing and the more as they were', () => {
        const packed = packImagesAnswer(enc(answerJson(IMGS, { missing: ['aa'], more: ['bb', 'cc'] })))!;
        expect(packed).not.toBeNull();
        // Bytes, not base64: about three quarters of the answer's text.
        expect(packed.byteLength).toBeLessThan(answerJson(IMGS).length * 0.8);
        const back = unpackImagesAnswer(packed.buffer as ArrayBuffer)!;
        expect(back.images.map(i => [i.sha, i.mime, [...i.bytes]])).toEqual(IMGS.map(b => [shaOf(b), 'image/jpeg', [...b]]));
        expect(back.missing).toEqual(['aa']);
        expect(back.more).toEqual(['bb', 'cc']);
        // Each image its own buffer: keeping one does not keep the answer.
        expect(back.images[0].bytes.buffer.byteLength).toBe(IMGS[0].byteLength);
    });

    it('a base64 that is not canonical gives the same bytes', () => {
        const img = bytesOf(7, 10);
        const loose = b64(img).replace(/=+$/, '');
        const packed = packImagesAnswer(enc(JSON.stringify({ images: [{ sha: shaOf(img), mime: 'image/png', data: loose }], missing: [], more: [] })))!;
        expect([...unpackImagesAnswer(packed.buffer as ArrayBuffer)!.images[0].bytes]).toEqual([...img]);
    });

    it('anything else is not packed (handed on as it came); a packed answer cut short or grown is not read', () => {
        expect(packImagesAnswer(enc('{"ok":1}'))).toBeNull();
        expect(packImagesAnswer(enc('not json'))).toBeNull();
        expect(packImagesAnswer(enc('{"images":[{"data":"AAAA"}]}'))).toBeNull();
        expect(packImagesAnswer(enc('{"images":[],"missing":[1]}'))).toBeNull();
        const packed = packImagesAnswer(enc(answerJson(IMGS)))!;
        expect(unpackImagesAnswer(packed.slice(0, packed.length - 1).buffer as ArrayBuffer)).toBeNull();
        const grown = new Uint8Array(packed.length + 1);
        grown.set(packed);
        expect(unpackImagesAnswer(grown.buffer as ArrayBuffer)).toBeNull();
        expect(unpackImagesAnswer(enc('{"images":[]}').buffer as ArrayBuffer)).toBeNull();
    });
});

describe('the worker opens a device\'s answer of images into bytes', () => {
    const KEY = deriveKey(new Uint8Array(32).fill(5), 'pairJezevcikVPekle1');
    const DEVICE = 'dv_qrstuvwxyzabcdef';
    const sealed = (s: number, body: string) => sealResponse(KEY, DEVICE, 'nonce-1', { s, h: { 'Content-Type': 'application/json' }, b: b64url(enc(body)) });

    it('an answer of images: bytes and their type, the buffer handed over', async () => {
        const { result, transfer } = await runHeavyJob({ op: 'open-answer', key: KEY, deviceId: DEVICE, nonce: 'nonce-1', envelope: sealed(200, answerJson(IMGS)), images: true });
        const a = (result as { answer: { s: number; h: Record<string, string>; body: Uint8Array } }).answer;
        expect(a.h).toEqual({ 'content-type': IMAGES_BINARY_TYPE });
        expect(transfer).toEqual([a.body.buffer]);
        expect(unpackImagesAnswer(a.body.buffer as ArrayBuffer)!.images.map(i => i.sha)).toEqual(IMGS.map(shaOf));
    });

    it('a refusal, another answer, or without the flag: as it came', async () => {
        for (const [s, body, images] of [[404, '{"error":"x"}', true], [200, '{"ok":1}', true], [200, answerJson(IMGS), false]] as const) {
            const { result } = await runHeavyJob({ op: 'open-answer', key: KEY, deviceId: DEVICE, nonce: 'nonce-1', envelope: sealed(s, body), images });
            const a = (result as { answer: { h: Record<string, string>; body: Uint8Array } }).answer;
            expect(a.h['Content-Type']).toBe('application/json');
            expect(new TextDecoder().decode(a.body)).toBe(body);
        }
    });
});

describe('fetching images: an answer as bytes, the hash remembered without the bytes', () => {
    const URL_IMAGES = 'http://127.0.0.1:5994/abc/images';
    const refs: ImageRef[] = IMGS.map(b => ({ sha: shaOf(b), mime: 'image/jpeg', bytes: b.byteLength }));

    function binaryBridge(imgs: Uint8Array[], o: { corrupt?: boolean } = {}): ImageFetchDeps & { asks: string[][] } {
        const asks: string[][] = [];
        return {
            asks,
            fetch: async (_url, init) => {
                const shas = (JSON.parse(String(init.body)) as { images: string[] }).images;
                asks.push(shas);
                const these = imgs.filter(b => shas.includes(shaOf(b)));
                const json = JSON.parse(answerJson(these)) as { images: { data: string }[] };
                if (o.corrupt) json.images[0].data = b64(bytesOf(99, 5));
                return new Response(packImagesAnswer(enc(JSON.stringify(json))) as BodyInit, { status: 200, headers: { 'Content-Type': IMAGES_BINARY_TYPE } });
            },
            sha256Hex,
            sleep: async () => undefined,
        };
    }

    it('a batch brings each image\'s bytes (no data URL made); its data URL is the one the file would carry', async () => {
        const b = binaryBridge(IMGS);
        const got = await fetchImageBatch(URL_IMAGES, refs, b);
        expect(got.missing).toEqual([]);
        expect([...got.images.keys()]).toEqual(IMGS.map(shaOf));
        const first = got.images.get(shaOf(IMGS[0]))!;
        expect([...first.bytes]).toEqual([...IMGS[0]]);
        expect(arrivedImageUrl(first)).toBe(`data:image/jpeg;base64,${b64(IMGS[0])}`);
        // Its hash is known to the store, its bytes are not kept.
        expect(takeKnownImage(arrivedImageUrl(first))).toEqual({ sha: shaOf(IMGS[0]) });
    });

    it('bytes that do not give their hash are not taken (any bridge but a sealed one)', async () => {
        await expect(fetchImagesByHash(URL_IMAGES, refs.slice(0, 1), binaryBridge(IMGS, { corrupt: true }))).rejects.toThrow(/does not give its hash/);
        const got = await fetchImagesByHash(URL_IMAGES, refs, binaryBridge(IMGS));
        expect([...got.values()]).toEqual(IMGS.map(b => `data:image/jpeg;base64,${b64(b)}`));
    });

    it('one at a time through a sealed tunnel, two elsewhere; a batch asks about IMAGE_ASK_BYTES', () => {
        expect(imageConcurrency(URL_IMAGES, { sealed: () => true })).toBe(1);
        expect(imageConcurrency(URL_IMAGES, {})).toBe(IMAGE_CONCURRENCY);
        expect(IMAGE_ASK_BYTES).toBeLessThanOrEqual(2 * 1024 * 1024);
    });

    it('a hash remembered alone: the store takes it once, no bytes', () => {
        rememberImageSha('data:image/png;base64,AAAA', 'ab'.repeat(32));
        expect(takeKnownImage('data:image/png;base64,AAAA')).toEqual({ sha: 'ab'.repeat(32) });
        expect(takeKnownImage("data:image/png;base64,AAAA")).toBeNull();
    });
});

describe('a worker that opened many MB is let go as soon as it is idle', () => {
    class FakeWorker {
        static all: FakeWorker[] = [];
        onmessage: ((e: { data: unknown }) => void) | null = null;
        onerror: ((e: unknown) => void) | null = null;
        terminated = false;
        held: { id: number }[] = [];
        constructor() { FakeWorker.all.push(this); }
        postMessage(m: { id: number }): void { this.held.push(m); }
        answer(): void { for (const m of this.held.splice(0)) this.onmessage?.({ data: { id: m.id, result: { digest: new ArrayBuffer(32) } } }); }
        terminate(): void { this.terminated = true; }
    }

    it('below RECYCLE_BYTES it is kept for the next job; past it a new one does the next', async () => {
        vi.resetModules();
        FakeWorker.all = [];
        vi.stubGlobal('Worker', FakeWorker);
        vi.stubGlobal('__HEAVY_WORKER__', 'self.onmessage = () => {}');
        const { runOffThread, RECYCLE_BYTES, canWorkOffThread } = await import('../heavy-work.js');
        expect(canWorkOffThread()).toBe(true);
        const small = runOffThread({ op: 'sha256', bytes: new Uint8Array(1000) });
        FakeWorker.all[0].answer();
        await small;
        expect(FakeWorker.all[0].terminated).toBe(false);
        const big = runOffThread({ op: 'sha256', bytes: new Uint8Array(RECYCLE_BYTES) });
        expect(FakeWorker.all).toHaveLength(1);
        FakeWorker.all[0].answer();
        await big;
        // Its memory back at once, not after the idle time.
        expect(FakeWorker.all[0].terminated).toBe(true);
        const next = runOffThread({ op: 'sha256', bytes: new Uint8Array(10) });
        expect(FakeWorker.all).toHaveLength(2);
        FakeWorker.all[1].answer();
        await next;
    });

    it('a worker past its share while busy gets no more: the next job starts a fresh one', async () => {
        vi.resetModules();
        FakeWorker.all = [];
        vi.stubGlobal('Worker', FakeWorker);
        vi.stubGlobal('__HEAVY_WORKER__', 'self.onmessage = () => {}');
        const { runOffThread, RECYCLE_BYTES, HEAVY_WORKERS } = await import('../heavy-work.js');
        const jobs = Array.from({ length: HEAVY_WORKERS }, () => runOffThread({ op: 'sha256', bytes: new Uint8Array(RECYCLE_BYTES) }));
        const extra = runOffThread({ op: 'sha256', bytes: new Uint8Array(10) });
        expect(FakeWorker.all).toHaveLength(HEAVY_WORKERS + 1);
        for (const w of FakeWorker.all) w.answer();
        await Promise.all([...jobs, extra]);
        expect(FakeWorker.all.slice(0, HEAVY_WORKERS).every(w => w.terminated)).toBe(true);
        expect(FakeWorker.all[HEAVY_WORKERS].terminated).toBe(false);
    });
});

describe('a photo that came goes into the pool without its data URL as a string', () => {
    it('base64AsciiInto writes the same characters as bytesToBase64, at every remainder', async () => {
        const { base64AsciiInto, base64Length, bytesToBase64 } = await import('../base64.js');
        const sizes = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 1000, 65_537];
        for (const n of sizes) {
            const bytes = new Uint8Array(n).map((_, i) => (i * 37 + n) & 0xff);
            const out = new Uint8Array(3 + base64Length(n));
            const end = base64AsciiInto(bytes, out, 3);
            expect(end).toBe(out.length);
            expect(new TextDecoder().decode(out.subarray(3)), `n=${n}`).toBe(bytesToBase64(bytes));
        }
    });

    it('computeArrivedImageMeta is the entry computeImageMeta gives of its data URL (PNG, JPEG, other bytes)', async () => {
        const { computeImageMeta, computeArrivedImageMeta } = await import('../image-meta.js');
        const { bytesToBase64 } = await import('../base64.js');
        // A 1×1 PNG.
        const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
        // A JPEG whose size marker lies past a long APP1 block (as a photo's EXIF).
        const app1 = new Uint8Array(30_000).fill(7);
        const jpeg = Buffer.concat([
            Buffer.from([0xff, 0xd8, 0xff, 0xe1, (app1.length + 2) >> 8, (app1.length + 2) & 0xff]), Buffer.from(app1),
            Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58, 0x03, 0x20, 0x03, 0x01, 0x22, 0x00]), Buffer.alloc(100, 1),
        ]);
        const other = new Uint8Array(70_001).map((_, i) => (i * 13) & 0xff);
        for (const [mime, bytes] of [['image/png', new Uint8Array(png)], ['image/jpeg', new Uint8Array(jpeg)], ['image/webp', other]] as const) {
            const head = `data:${mime};base64,`;
            const url = head + bytesToBase64(bytes);
            const sha = createHash('sha256').update(bytes).digest('hex');
            const text = new TextEncoder().encode(url);
            expect(computeArrivedImageMeta(text, head, bytes, sha), mime).toEqual(await computeImageMeta(url, bytes, sha));
        }
        const jpegMeta = computeArrivedImageMeta(new TextEncoder().encode(`data:image/jpeg;base64,${bytesToBase64(new Uint8Array(jpeg))}`), 'data:image/jpeg;base64,', new Uint8Array(jpeg), 'x');
        expect([jpegMeta.w, jpegMeta.h]).toEqual([800, 600]);
    });
});
