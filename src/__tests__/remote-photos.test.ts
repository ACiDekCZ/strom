/** When the photos of a tree stay in its research (spec 160 K5.1–K5.3), and the queue before the research is reached (K5.4). */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { photosStayInResearch, type RemotePhotosAsk } from '../remote-photos.js';
import { resetImageLoads, startImageLoad, type ImageLoadQueue, type ImageLoadSnapshot } from '../image-loads.js';
import { ImageLoadChipModel } from '../ui/image-load-chip.js';

const MB = 1024 * 1024;
const ask = (o: Partial<RemotePhotosAsk>): RemotePhotosAsk =>
    ({ count: 2600, bytes: 620 * MB, phone: true, features: ['ged.imageThumbs'], encrypted: false, keepAll: false, ...o });

describe('photosStayInResearch', () => {
    it('a phone: from 500 photos or 150 MB', () => {
        expect(photosStayInResearch(ask({ count: 499, bytes: 149 * MB }))).toBe(false);
        expect(photosStayInResearch(ask({ count: 500, bytes: 1 }))).toBe(true);
        expect(photosStayInResearch(ask({ count: 3, bytes: 150 * MB }))).toBe(true);
    });
    it('a computer: from 5 000 photos or 2 GB', () => {
        expect(photosStayInResearch(ask({ phone: false }))).toBe(false);
        expect(photosStayInResearch(ask({ phone: false, count: 5000 }))).toBe(true);
        expect(photosStayInResearch(ask({ phone: false, bytes: 2048 * MB }))).toBe(true);
    });
    it('an older research, an encrypted storage and the setting load them all', () => {
        expect(photosStayInResearch(ask({ features: ['ged.imagesByHash'] }))).toBe(false);
        expect(photosStayInResearch(ask({ encrypted: true }))).toBe(false);
        expect(photosStayInResearch(ask({ keepAll: true }))).toBe(false);
    });
    it('not known yet what the research can do: they stay for now', () => {
        expect(photosStayInResearch(ask({ features: null }))).toBe(true);
    });
});

describe('the queue of a tree whose research is not reached yet', () => {
    afterEach(() => resetImageLoads());
    const sha = 'a'.repeat(64);

    it('asks nothing of the page itself, says offline, and goes on at the address it gets', async () => {
        const urls: string[] = [];
        const fetch = vi.fn(async (u: unknown) => { urls.push(String(u)); throw new TypeError('down'); });
        const q = startImageLoad({
            treeId: 't1', url: '', onDemand: true,
            pending: [{ key: 'person:p0:photo', ref: { sha, mime: 'image/jpeg', bytes: 10 }, owner: { personIds: ['p0'] } }],
            deps: { fetch: { fetch, sha256Hex: async () => sha, sleep: async () => undefined }, currentTreeId: () => 't1', write: async () => undefined, store: () => undefined, emit: () => undefined },
        } as unknown as Parameters<typeof startImageLoad>[0])!;
        q.want(['person:p0:photo']);
        await q.whenIdle();
        expect(fetch).not.toHaveBeenCalled();
        expect(q.entryOf('person:p0:photo')).toMatchObject({ state: 'remote', reason: 'offline' });
        expect(q.reachAt('http://127.0.0.1:1/t/images')).toBe(true);
        expect(q.reachAt('http://127.0.0.1:1/t/images')).toBe(false);
        q.want(['person:p0:photo']);
        await q.whenIdle();
        expect(urls.length).toBeGreaterThan(0);
        expect(urls.every(u => u.startsWith('http://127.0.0.1:1/t/images'))).toBe(true);
    });

    it('a photo wanted again right as its failure is told is asked again, not left on its way', async () => {
        const fetch = vi.fn(async () => { throw new TypeError('down'); });
        let again = 1;
        let q: ImageLoadQueue | null = null;
        q = startImageLoad({
            treeId: 't1', url: 'http://127.0.0.1:1/t/images', onDemand: true,
            pending: [{ key: 'person:p0:photo', ref: { sha, mime: 'image/jpeg', bytes: 10 }, owner: { personIds: ['p0'] } }],
            deps: { fetch: { fetch, sha256Hex: async () => sha, sleep: async () => undefined }, currentTreeId: () => 't1', write: async () => undefined, store: () => undefined,
                emit: () => { if (q?.entryOf('person:p0:photo')?.reason === 'offline' && again-- > 0) q!.want(['person:p0:photo']); } },
        } as unknown as Parameters<typeof startImageLoad>[0])!;
        q.want(['person:p0:photo']);
        await q.whenIdle();
        const once = fetch.mock.calls.length;
        await new Promise(r => setTimeout(r, 0));
        await q.whenIdle();
        expect(q.stateOf('person:p0:photo')).toBe('remote');
        expect(once).toBeGreaterThan(1);
    });

    it('no indicator counts photos opened one by one', () => {
        vi.useFakeTimers();
        const m = new ImageLoadChipModel({ currentTreeId: () => 't1', render: () => undefined, announce: () => undefined, showFailed: () => undefined, closeFailed: () => undefined });
        const s = { treeId: 't1', seq: 1, phase: 'running', done: 0, total: 1, failed: 0, left: 1, reasons: [], remote: 2015 } as unknown as ImageLoadSnapshot;
        m.update({ ...s, quiet: true });
        vi.advanceTimersByTime(60_000);
        expect(m.shown()).toBeNull();
        m.update(s);
        vi.advanceTimersByTime(60_000);
        expect(m.shown()).not.toBeNull();
        vi.useRealTimers();
    });
});
