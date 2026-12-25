/** The browser's storage nearly full: images loaded from the research give way, opened longest ago first (B094). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    freeResearchImages, holdResearchImages, imageKey, imagesToFree, loadResearchImage, memoryBackend, putResearchImage,
    setReloadableTree, setResearchImageBackend, storedImagesOf, touchResearchImages, type StoredResearchImage,
} from '../research-images.js';
import type { Source, SourceExcerpt, StromData } from '../types.js';

const TREE = 't1';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const SIZE = 1000;
const NOW = 1_800_000_000_000;
let est: { usage: number; quota: number };

const image = (n: number, loadedAt: number, tree = TREE): StoredResearchImage => ({
    key: imageKey(tree, `S${n}`, 'c1'), treeId: tree, sourceRef: `S${n}`, clip: 'c1', loadedAt,
    excerpt: { clip: 'c1', dataUrl: 'x'.repeat(SIZE) } as SourceExcerpt,
});
const source = (n: number): Source => ({ id: `s${n}`, title: `s${n}`, refn: `S${n}`, imageHeld: 'scope', heldClips: ['c1'] }) as unknown as Source;
const data = (ns: number[]): StromData =>
    ({ persons: {}, partnerships: {}, sources: Object.fromEntries(ns.map(n => [`s${n}`, source(n)])) }) as unknown as StromData;
const kept = (ns: number[]): number[] => ns.filter(n => storedImagesOf(TREE, source(n)).length > 0);

beforeEach(() => {
    setResearchImageBackend(memoryBackend());
    setReloadableTree(async id => id === TREE ? { data: data([1, 2, 3, 4]) } : null);
    est = { usage: 9000, quota: 10_000 };
    vi.stubGlobal('navigator', { storage: { estimate: async () => est } });
});
afterEach(() => { setResearchImageBackend(null); setReloadableTree(async () => null); vi.unstubAllGlobals(); });

describe('freeing space', () => {
    it('frees from 80 % down to 70 %, the longest unopened first', async () => {
        for (const n of [1, 2, 3, 4]) await putResearchImage(image(n, NOW + n));
        // Source 1 opened later than all of them, then source 4 last.
        await touchResearchImages(TREE, 'S1', NOW + 100_000);
        await touchResearchImages(TREE, 'S4', NOW + 200_000);
        expect(await freeResearchImages({ now: NOW + 300_000 })).toBe(2 * SIZE);
        expect(kept([1, 2, 3, 4])).toEqual([1, 4]);
        // The browser's estimate lags: nothing more goes at once.
        await freeResearchImages({ now: NOW + 301_000 });
        expect(kept([1, 2, 3, 4])).toEqual([1, 4]);
    });

    it('frees nothing under the limit', async () => {
        est.usage = 7900;
        await putResearchImage(image(1, NOW));
        expect(await freeResearchImages({ now: NOW })).toBe(0);
        expect(kept([1])).toEqual([1]);
    });

    it('keeps what the research cannot give again', async () => {
        await putResearchImage(image(9, NOW));
        await putResearchImage(image(1, NOW, 'other'));
        expect(await freeResearchImages({ now: NOW })).toBe(0);
        expect(kept([9])).toEqual([9]);
        expect(storedImagesOf('other', source(1))).toHaveLength(1);
    });

    it('waits for the end of an output', async () => {
        await putResearchImage(image(1, NOW));
        const release = holdResearchImages();
        expect(await freeResearchImages({ now: NOW })).toBe(0);
        expect(kept([1])).toEqual([1]);
        release();
        await vi.waitFor(() => expect(kept([1])).toEqual([]));
    });

    it('takes only as many as needed', () => {
        const row = (key: string, at: number) => ({ key, treeId: TREE, sourceRef: 'S1', clip: 'c1', bytes: 10, at });
        expect(imagesToFree([row('b', 2), row('a', 1), row('c', 3)], 15).map(r => r.key)).toEqual(['a', 'b']);
    });
});

describe('a full storage at a load', () => {
    const body = { source: 'S2', excerpts: [{ clip: 'c1', width: 1, height: 1, mime: 'image/png', bytes: 70, dataUrl: PNG }], missing: [] };
    const fetchImpl = async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    const full = () => {
        const b = memoryBackend();
        setResearchImageBackend({ ...b, put: async () => { throw new DOMException('full', 'QuotaExceededError'); } });
    };

    it('an output takes the image though it cannot be kept, the viewer hears of it', async () => {
        full();
        est.usage = 100;
        const got = await loadResearchImage(TREE, 'http://127.0.0.1:1/t', undefined, 'S2', 'c1', undefined, { fetchImpl, unstored: true });
        expect(typeof got).toBe('object');
        await expect(loadResearchImage(TREE, 'http://127.0.0.1:1/t', undefined, 'S2', 'c1', undefined, { fetchImpl })).rejects.toThrow();
    });
});
