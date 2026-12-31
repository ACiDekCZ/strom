import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { excerptRefs, excerptStandIns, excerptsWhole, textBlobWithImages } from '../image-standin.js';
import { exportGedcomBlobWithImages, exportGedcomWithImages, gedcomText } from '../ged-export-images.js';
import { exportToGedcom } from '../ged-exporter.js';
import { ALL_CONTENT } from '../privacy.js';
import { imageMetaOf } from '../image-meta.js';
import { isOutsideImage, loadImageBlobs, loadImageUrls, pooledIds } from '../media-pool.js';
import {
    freeResearchImages, imageKey, memoryBackend, pinResearchImages, primeResearchImages, putResearchImage, removeResearchImages,
    setReloadableTree, setResearchImageBackend, storedImagesOf, touchResearchImages, type ResearchImageBackend, type StoredResearchImage,
} from '../research-images.js';
import { StorageManager } from '../storage.js';
import type { Source, SourceExcerpt, StromData } from '../types.js';

// B094: an output with thousands of the research's images never has them all in memory. The stored ones are references
// there, read from their store a few at a time; every place and every writer reads them as the tree's own.

const T = 'tree-1';
const url = (n: number): string => `data:image/png;base64,${btoa(`image number ${n} ${'x'.repeat(300)}`)}`;
const source = (n: number): Source => ({ id: `s${n}`, refn: `S${n}`, title: `Source ${n}`, imageHeld: 'limit', heldClips: ['c1'] }) as Source;
const row = (n: number, image = url(n)): StoredResearchImage => ({
    key: imageKey(T, `S${n}`, 'c1'), treeId: T, sourceRef: `S${n}`, clip: 'c1', loadedAt: n,
    excerpt: { id: 'rx-c1', clip: 'c1', dataUrl: image, width: 1, height: 1, sizeBytes: 10 } as SourceExcerpt,
});
const excerptOf = (n: number): SourceExcerpt => storedImagesOf(T, source(n))[0].excerpt;
const idOf = (n: number): string => excerptOf(n).dataUrl.replace('\u0000sm:', '');

let store: ResearchImageBackend;
beforeEach(() => {
    store = memoryBackend();
    setResearchImageBackend(store);
    // The tree's own pool: empty.
    vi.spyOn(StorageManager, 'getMany').mockImplementation(async () => new Map());
    vi.spyOn(StorageManager, 'heldKeys').mockResolvedValue(new Set());
    vi.spyOn(StorageManager, 'keys').mockResolvedValue([]);
});
afterEach(() => { setResearchImageBackend(null); setReloadableTree(async () => null); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('stored images in memory', () => {
    it('are references; the store keeps the image and what its reference needs', async () => {
        const back = await putResearchImage(row(1));
        expect(back.excerpt.dataUrl).toMatch(/^\u0000sm:p:[0-9a-f]{40}$/);
        expect(excerptOf(1).dataUrl).toBe(back.excerpt.dataUrl);
        const [kept] = await store.get([row(1).key]);
        expect(kept.excerpt.dataUrl).toBe(url(1));
        expect(kept.imageId).toBe(idOf(1));
    });

    it('are read whole by their ids, and are not images of the pool', async () => {
        await putResearchImage(row(1));
        const id = idOf(1);
        expect((await loadImageUrls([id])).get(id)).toBe(url(1));
        expect(await (await loadImageBlobs([id])).get(id)!.text()).toContain('image number 1 ');
        expect((await pooledIds([id])).size).toBe(0);
    });

    it('a tree with more rows than one read, stored by an older version, is read whole and only once worked out', async () => {
        for (let n = 1; n <= 60; n++) await store.put(row(n));
        await store.put({ ...row(1), treeId: 'tree-10', key: imageKey('tree-10', 'S1', 'c1') });
        await primeResearchImages(T);
        for (const n of [1, 24, 25, 48, 60]) expect((await loadImageUrls([idOf(n)])).get(idOf(n))).toBe(url(n));
        expect((await store.page(T, '', 100)).every(r => !!r.imageId && r.excerpt.dataUrl.startsWith('data:'))).toBe(true);
        expect(await store.page(T, '', 100)).toHaveLength(60);
    });

    it('opening a source marks its row and leaves its image as stored', async () => {
        await putResearchImage(row(1));
        await touchResearchImages(T, 'S1', 5_000_000);
        const [kept] = await store.get([row(1).key]);
        expect(kept.usedAt).toBe(5_000_000);
        expect(kept.excerpt.dataUrl).toBe(url(1));
    });

    it('one image of two sources stays readable until both are gone', async () => {
        await putResearchImage(row(1));
        await putResearchImage(row(2, url(1)));
        const id = idOf(1);
        await removeResearchImages(T, 'S1');
        expect((await loadImageUrls([id])).get(id)).toBe(url(1));
        await removeResearchImages(T, 'S2');
        expect(isOutsideImage(id)).toBe(false);
        expect((await loadImageUrls([id])).size).toBe(0);
    });

    it('the catalog keeps one head for all images, not a slice of each', async () => {
        await putResearchImage(row(1));
        expect(imageMetaOf(idOf(1))!.head).toBe('data:image/png;base64,');
        expect(imageMetaOf(idOf(1))!.bytes).toBeGreaterThan(300);
    });
});

describe('outputs', () => {
    it('a text with stand-ins, references and whole images give the very image, kept or not', async () => {
        await putResearchImage(row(1));
        const taken = { s1: [excerptOf(1)], s2: [row(2).excerpt] };
        const standIns = await excerptStandIns(taken);
        const text = [standIns.excerpts.s1[0].dataUrl, standIns.excerpts.s2[0].dataUrl].join(' ');
        expect(text).not.toContain(url(2));
        expect(await (await textBlobWithImages(text)).text()).toBe(`${url(1)} ${url(2)}`);
        const refs = await excerptRefs(taken);
        const ids = [...refs.excerpts.s1, ...refs.excerpts.s2].map(e => e.dataUrl.replace('\u0000sm:', ''));
        expect([...(await loadImageUrls(ids)).values()].sort()).toEqual([url(1), url(2)].sort());
        standIns.release();
        refs.release();
        expect((await loadImageUrls([ids[1]])).size).toBe(0);
        const whole = await excerptsWhole(taken);
        expect([whole.s1[0].dataUrl, whole.s2[0].dataUrl]).toEqual([url(1), url(2)]);
    });

    it('an image removed from the app meanwhile is left out, never a broken picture', async () => {
        await putResearchImage(row(1));
        const taken = { s1: [excerptOf(1)] };
        await removeResearchImages(T, 'S1');
        expect((await excerptStandIns(taken)).excerpts.s1).toEqual([]);
        expect((await excerptsWhole(taken)).s1).toEqual([]);
    });

    it("the images of an open book's window do not give way for space until it closes", async () => {
        vi.stubGlobal('navigator', { storage: { estimate: async () => ({ usage: 10, quota: 1_000_000 }) } });
        for (const n of [1, 2]) await putResearchImage(row(n));
        setReloadableTree(async () => ({ data: { persons: {}, partnerships: {}, sources: { s1: source(1), s2: source(2) } } as unknown as StromData }));
        const unpin = pinResearchImages([excerptOf(1)]);
        await freeResearchImages({ needed: 1e9 });
        expect(storedImagesOf(T, source(1))).toHaveLength(1);
        expect(storedImagesOf(T, source(2))).toHaveLength(0);
        unpin();
        await freeResearchImages({ needed: 1e9 });
        expect(storedImagesOf(T, source(1))).toHaveLength(0);
    });
});

describe('a GEDCOM with the images of the research, given in its content options', () => {
    const tree = (): StromData => ({ persons: {}, partnerships: {}, sources: { s1: source(1), s2: source(2) } }) as unknown as StromData;
    const content = (researchExcerpts: Record<string, SourceExcerpt[]>) => ({ content: { ...ALL_CONTENT, sourceImages: 'all' as const, researchExcerpts } });

    it('is the one with the images whole, though the tree itself has none', async () => {
        for (const n of [1, 2]) await putResearchImage(row(n));
        const refs = { s1: [excerptOf(1)], s2: [excerptOf(2)] };
        const whole = { s1: [{ ...excerptOf(1), dataUrl: url(1) }], s2: [{ ...excerptOf(2), dataUrl: url(2) }] };
        const expected = exportToGedcom(tree(), 'T', content(whole)).content;
        expect(expected).toContain('2 FILE data:image/png;base64,');
        expect(gedcomText(await exportGedcomWithImages(tree(), 'T', content(refs)))).toBe(expected);
        expect(await (await exportGedcomBlobWithImages(tree(), 'T', content(refs))).text()).toBe(expected);
    });

    it('leaves out an image that is gone when it is written', async () => {
        for (const n of [1, 2]) await putResearchImage(row(n));
        const refs = { s1: [excerptOf(1)], s2: [excerptOf(2)] };
        vi.spyOn(store, 'get').mockImplementation(async keys => (await store.page(T, '', 100)).filter(r => keys.includes(r.key) && r.sourceRef === 'S1'));
        const out = gedcomText(await exportGedcomWithImages(tree(), 'T', content(refs)));
        expect(out).not.toMatch(/sm:p:/);
        expect(out.match(/_STROM_KIND excerpt/g)).toHaveLength(1);
    });
});
