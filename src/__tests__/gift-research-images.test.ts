/**
 * Source images only in the research in a gift (1220, drobnosti 20 Dec 2026): the package's sources take the
 * research's images (those the app keeps and, while it runs, the rest loaded when it is made), only for the sources
 * the package's protection left (never one only a protected living person cited), only with the photos and the
 * choice on; a source whose image did not come is a source without an image (no mark of the research); the guide's
 * count and size of the images, and the estimate with them.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getDemoTree } from '../demo-tree.js';
import type { PersonId, Source, SourceExcerpt, StromData } from '../types.js';
import { defaultGiftFan, defaultGiftParts, defaultGiftPrivacy, type GiftSettings } from '../gift-tree.js';
import { giftCoverPreviewHtml, giftSummary } from '../gift-guide.js';
import { buildGiftPackage, estimateGiftSize, type GiftPackageEnv } from '../gift-package.js';
import { applyGiftResearchImages, giftHeldSources, giftImagesEstimate, giftResearchImages, UNKNOWN_IMAGE_BYTES } from '../gift-research.js';
import { imageKey, memoryBackend, primeResearchImages, putResearchImage, resetKnownImageErrors, setResearchImageBackend, type MissingList } from '../research-images.js';

const P = (key: string) => `demo_${key}` as PersonId;
const NOW = new Date(2026, 11, 20, 14, 0, 0);
const IMG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';

function excerpt(clip: string, bytes = 5000): SourceExcerpt {
    return { id: `rx-${clip}`, dataUrl: IMG, width: 1, height: 1, sizeBytes: bytes, clip };
}

/** The demo tree with two sources whose images the research held: one of the deceased grandfather, one of a living aunt alone. */
function heldTree(): StromData {
    const d = getDemoTree();
    d.sources = {
        ...d.sources,
        held_dead: { id: 'held_dead', title: 'Parish register of Voss, page 12', refn: 'S0901', imageHeld: 'scope', heldClips: ['c1', 'c2'] } as Source,
        held_living: { id: 'held_living', title: 'School register of Elm Street', refn: 'S0902', imageHeld: 'scope', heldClips: ['c9'] } as Source,
    };
    d.persons[P('thomas')].sourceIds = [...(d.persons[P('thomas')].sourceIds ?? []), 'held_dead'];
    d.persons[P('eva')].sourceIds = [...(d.persons[P('eva')].sourceIds ?? []), 'held_living'];
    return d;
}

function settings(extra: Partial<GiftSettings> = {}): GiftSettings {
    return {
        cut: { recipients: [P('daniel')], depth: 2, branches: {} },
        privacy: defaultGiftPrivacy(),
        parts: { ...defaultGiftParts(), pages: false, book: false, fan: false, gedcom: false },
        photos: true,
        fan: defaultGiftFan(),
        cards: 'detailed',
        letter: { lang: 'en', motif: 'xmas', salutation: 'Dear Daniel', message: 'Merry Christmas.', signature: 'Grandma', date: '2026-12-20' },
        ...extra,
    };
}

function env(app: StromData[], images?: GiftPackageEnv['researchImages']): GiftPackageEnv {
    return {
        now: NOW,
        app: async (data) => { app.push(data); return new Blob(['<html></html>']); },
        cover: () => '<html></html>',
        ...(images ? { researchImages: images } : {}),
    };
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    setResearchImageBackend(memoryBackend());
    resetKnownImageErrors();
});
afterEach(() => { vi.useRealTimers(); setResearchImageBackend(null); });

describe('the package\'s sources take the research\'s images (1220)', () => {
    it('loaded for the sources the protection left; the living\'s source never asked for; no mark of the research', async () => {
        const app: StromData[] = [];
        const asked: string[][] = [];
        const ticks: number[] = [];
        await buildGiftPackage({
            data: heldTree(), settings: settings(), treeName: 'Berg',
            env: env(app, async (sources, _signal, tick) => {
                asked.push(sources.map(s => s.id));
                tick(1, 2); ticks.push(1);
                return { held_dead: [excerpt('c1'), excerpt('c2')] };
            }),
        });
        expect(asked).toEqual([['held_dead']]);
        expect(ticks).toEqual([1]);
        const src = app[0].sources!.held_dead;
        expect(src.excerpts?.map(e => e.clip)).toEqual(['c1', 'c2']);
        expect(src.imageHeld).toBeUndefined();
        expect(src.heldClips).toBeUndefined();
        expect(app[0].sources!.held_living).toBeUndefined();
        expect(JSON.stringify(app[0])).not.toContain('S0902');
    });

    it('the research not running (nothing came): the source without an image and without the mark', async () => {
        const app: StromData[] = [];
        await buildGiftPackage({ data: heldTree(), settings: settings(), treeName: 'Berg', env: env(app, async () => ({})) });
        const src = app[0].sources!.held_dead;
        expect(src.excerpts ?? []).toEqual([]);
        expect(src.imageHeld).toBeUndefined();
        expect(src.heldClips).toBeUndefined();
    });

    it('a failed load leaves the package as without the research', async () => {
        const app: StromData[] = [];
        await buildGiftPackage({ data: heldTree(), settings: settings(), treeName: 'Berg', env: env(app, async () => { throw new Error('bridge gone'); }) });
        expect(app[0].sources!.held_dead.imageHeld).toBeUndefined();
    });

    it('without photos or with the choice off: nothing asked, still no mark', async () => {
        for (const extra of [{ photos: false }, { researchImages: false }] as Partial<GiftSettings>[]) {
            const app: StromData[] = [];
            const load = vi.fn(async () => ({ held_dead: [excerpt('c1')] }));
            await buildGiftPackage({ data: heldTree(), settings: settings(extra), treeName: 'Berg', env: env(app, load) });
            expect(load).not.toHaveBeenCalled();
            const src = app[0].sources!.held_dead;
            expect(src.excerpts ?? []).toEqual([]);
            expect(src.imageHeld).toBeUndefined();
        }
    });

    it('the living\'s source stays out also when the protection shows the others in full but keeps no sources', async () => {
        const app: StromData[] = [];
        const asked: string[] = [];
        const privacy = { ...defaultGiftPrivacy(), others: 'full' as const, othersSensitive: { birthDates: true, photos: true, addresses: false, contacts: false, notes: false, religion: false, sources: false } };
        await buildGiftPackage({
            data: heldTree(), settings: settings({ privacy }), treeName: 'Berg',
            env: env(app, async (sources) => { asked.push(...sources.map(s => s.id)); return {}; }),
        });
        expect(asked).toEqual(['held_dead']);
        expect(app[0].sources!.held_living).toBeUndefined();
    });
});

describe('applyGiftResearchImages', () => {
    it('adds the images a source has not, drops the marks; the sender\'s tree untouched', () => {
        const tree = heldTree();
        const copy = structuredClone(tree);
        copy.sources!.held_dead.excerpts = [excerpt('c1')];
        applyGiftResearchImages(copy, { held_dead: [excerpt('c1'), excerpt('c2')] });
        expect(copy.sources!.held_dead.excerpts!.map(e => e.clip)).toEqual(['c1', 'c2']);
        expect(copy.sources!.held_living.imageHeld).toBeUndefined();
        expect(tree.sources!.held_dead.imageHeld).toBe('scope');
        expect(tree.sources!.held_dead.excerpts).toBeUndefined();
    });
});

describe('the guide\'s count and size (giftResearchImages)', () => {
    it('kept in the app and still only in the research, sized from the research\'s list', async () => {
        const tree = heldTree();
        const treeId = 'tree-gift-held';
        await primeResearchImages(treeId);
        await putResearchImage({ key: imageKey(treeId, 'S0901', 'c1'), treeId, sourceRef: 'S0901', clip: 'c1', excerpt: excerpt('c1', 7000), loadedAt: 1 });
        const held = giftHeldSources([tree], treeId).filter(s => s.id === 'held_dead');
        const list: MissingList = { head: 'h', count: 1, clips: 2, bytes: 20000, estimated: false, sources: [{ source: 'S0901', why: 'scope', clips: ['c1', 'c2'], bytes: 20000, ready: true }] };
        expect(giftResearchImages(held, treeId, undefined, list)).toEqual({ stored: 1, storedBytes: 7000, pending: 1, pendingBytes: 10000 });
        expect(giftResearchImages(held, treeId, undefined, null)).toEqual({ stored: 1, storedBytes: 7000, pending: 1, pendingBytes: 0 });
    });

    it('the estimate counts the research\'s images with the photos, not with the choice off', () => {
        const tree = heldTree();
        const base = estimateGiftSize(tree, settings(), { now: NOW });
        const withImages = estimateGiftSize(tree, settings(), { now: NOW, researchImages: { count: 2, bytes: 400_000 } });
        expect(withImages.photos.count).toBe(base.photos.count + 2);
        expect(withImages.total).toBeGreaterThan(base.total + 300_000);
        const off = estimateGiftSize(tree, settings({ researchImages: false }), { now: NOW, researchImages: { count: 2, bytes: 400_000 } });
        expect(off.total).toBe(base.total);
        const noPhotos = estimateGiftSize(tree, settings({ photos: false }), { now: NOW, researchImages: { count: 2, bytes: 400_000 } });
        expect(noPhotos.total).toBe(estimateGiftSize(tree, settings({ photos: false }), { now: NOW }).total);
    });
});

describe('the estimate of every package counts the research\'s images (B094)', () => {
    const treeId = 'tree-gift-size';
    const sources = [
        { id: 'a', title: 'A', refn: 'S0901', imageHeld: 'scope', heldClips: ['c1', 'c2'] },
        { id: 'b', title: 'B', refn: 'S0903', imageHeld: 'scope', heldClips: ['c1', 'c2', 'c3'] },
    ] as Source[];
    const list = (bytes: number): MissingList => ({ head: 'h', count: 1, clips: 2, bytes, estimated: false, sources: [{ source: 'S0901', why: 'scope', clips: ['c1', 'c2'], bytes, ready: true }] });

    it('an unsaid size is the average of the known ones, with none known rather more', async () => {
        await primeResearchImages(treeId);
        expect(giftImagesEstimate(sources, treeId, undefined, list(20_000), true)).toEqual({ count: 5, bytes: 50_000 });
        expect(giftImagesEstimate(sources, treeId, undefined, null, true)).toEqual({ count: 5, bytes: 5 * UNKNOWN_IMAGE_BYTES });
        // The research does not run: only what the app keeps.
        expect(giftImagesEstimate(sources, treeId, undefined, null, false)).toEqual({ count: 0, bytes: 0 });
        await putResearchImage({ key: imageKey(treeId, 'S0903', 'c1'), treeId, sourceRef: 'S0903', clip: 'c1', excerpt: excerpt('c1', 40_000), loadedAt: 1 });
        expect(giftImagesEstimate(sources, treeId, undefined, null, false)).toEqual({ count: 1, bytes: 40_000 });
        expect(giftImagesEstimate(sources, treeId, undefined, null, true)).toEqual({ count: 5, bytes: 200_000 });
    });

    it('the summary (each row of a batch) and the cover count them, only of the sources the protection left', () => {
        const tree = heldTree();
        const asked: string[][] = [];
        const researchImages = (held: readonly Source[]) => { asked.push(held.map(s => s.id)); return { count: 2, bytes: 90_000_000 }; };
        const base = giftSummary(tree, settings(), NOW).bytes;
        expect(giftSummary(tree, settings(), NOW, { researchImages }).bytes).toBe(base + 90_000_000);
        expect(asked).toEqual([['held_dead']]);
        expect(giftSummary(tree, settings({ researchImages: false }), NOW, { researchImages }).bytes).toBe(base);
        expect(giftSummary(tree, settings({ photos: false }), NOW, { researchImages }).bytes).toBeLessThan(base + 1);
        const cover = { treeName: 'Berg', now: NOW };
        expect(giftCoverPreviewHtml(tree, settings(), { ...cover, researchImages })).not.toBe(giftCoverPreviewHtml(tree, settings(), cover));
    });
});
