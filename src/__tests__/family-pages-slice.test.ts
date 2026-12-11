/**
 * The save of the family pages gives the window its turn after a slice of
 * work, not after every page (prod 3.33.0 finding N4): an idle moment per
 * page made each page a frame, a set of 7000 pages two minutes for 15 s of
 * work and five times the footer's estimate. The clock is the test's own:
 * no time passes (a slice holds every page) or 20 ms pass per reading (every
 * page its own slice); a pause still waits at once. Invented names only.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../settings.js', async (orig) => {
    const real = await orig<typeof import('../settings.js')>();
    return { ...real, SettingsManager: Object.assign(Object.create(Object.getPrototypeOf(real.SettingsManager)), real.SettingsManager, { isOutputWebPhotosEmbed: () => false }) };
});

import { buildPagesFile, PAGES_SLICE_MS } from '../ui/family-pages-ui.js';
import { syntheticTree } from './helpers/synthetic-tree.js';
import { CAP_FACTOR } from './helpers/perf-budget.js';

/** 80 people give 121 pages: enough to tell one idle moment per page from a few, at a fraction of the work of 300 (whose save grows faster than its pages). */
const TREE = syntheticTree({ persons: 80, founders: 4 }).data;
/**
 * The runner's limit of a test (helpers/perf-budget.ts): the saves of a test
 * take well under SAVES_AT_REST_MS on the reference machine at rest (about
 * 0.1 s each); a loaded machine gets up to CAP_FACTOR times that, never the
 * runner's fixed 5 s, which a busy computer overran with a larger tree.
 */
const SAVES_AT_REST_MS = 2000;
const TEST_LIMIT_MS = SAVES_AT_REST_MS * CAP_FACTOR;
const OPTS = { lang: 'en', privacy: 'full', photos: 'full', clips: 'full', now: new Date('2026-11-23T10:00:00Z') } as never;

async function save(step: number, zip: boolean, paused = false): Promise<{ idles: number; pages: number }> {
    let idles = 0;
    let t = 0;
    vi.stubGlobal('window', { requestIdleCallback: (cb: () => void) => { idles++; setTimeout(cb, 0); return 1; } });
    vi.stubGlobal('document', { styleSheets: [] });
    vi.spyOn(performance, 'now').mockImplementation(() => (t += step));
    const job = { cancelled: false, paused };
    if (paused) setTimeout(() => { job.paused = false; }, 0);
    let pages = 0;
    await buildPagesFile(TREE, { kind: 'tree' } as never, OPTS, job, (done, total) => { pages = total; }, zip);
    return { idles, pages };
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('the family pages save: the window\'s turn by slices of work (N4)', () => {
    it('pages done quicker than a slice share one idle moment, as one file and as a set of files', async () => {
        for (const zip of [false, true]) {
            const { idles, pages } = await save(0, zip);
            expect(pages).toBeGreaterThan(50);
            // The preparation's own moments only: none per page.
            expect(idles).toBeLessThan(5);
        }
    }, TEST_LIMIT_MS);

    it('a page longer than a slice gives the window its turn after it', async () => {
        const { idles, pages } = await save(PAGES_SLICE_MS + 8, true);
        expect(idles).toBeGreaterThanOrEqual(pages);
    }, TEST_LIMIT_MS);

    it('a pause waits at once, slice or not', async () => {
        const { idles } = await save(0, true, true);
        expect(idles).toBeGreaterThanOrEqual(1);
    }, TEST_LIMIT_MS);
});

describe('the footer\'s time (N4)', () => {
    it('under a minute as it is; from a minute a span of minutes, up to twice the estimate', async () => {
        const { estimateTimeText, PAGE_SET_TIME_SPREAD } = await import('../ui/book-ui.js');
        expect(PAGE_SET_TIME_SPREAD).toBe(2);
        expect(estimateTimeText(25)).toBe('25 s');
        expect(estimateTimeText(59)).toBe('60 s');
        expect(estimateTimeText(60)).toBe('1–2 min');
        // The set of 5200 people on a loaded computer: the estimate of the work, the span to its double.
        expect(estimateTimeText(87)).toBe('1–3 min');
        expect(estimateTimeText(600)).toBe('10–20 min');
    });
});
