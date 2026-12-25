import { test, expect, Page, Route } from '@playwright/test';
import { readFileSync } from 'fs';
import { card, openApp, chooseExportPrivacy } from './helpers.js';
import { BRIDGE, FakeBridge, fakeBridge, openResearch, poll, researchGed, signal } from './research-bridge.js';

/**
 * Source images the research left out of its file (`_STROM_IMG_OMITTED`):
 * loaded from its bridge when a source opens, kept with the tree, the
 * "Image only in the research" filter with the bulk load, the settings section and the
 * export choice. A mocked bridge, invented data.
 */

const DESKTOP = { width: 1280, height: 860 };
/** A 1 × 1 PNG. */
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const EXCERPT_FEATURES = ['excerpt.get'];

/** The research's file: S0001 with two crops left out for its settings, S0002 with one. */
function heldGed(): string {
    return researchGed().replace('1 _STROM_READ research', [
        '1 _STROM_READ research', '1 _STROM_IMG_OMITTED scope', '2 _STROM_CLIP C0001', '2 _STROM_CLIP C0002',
        '0 @S0002@ SOUR', '1 TITL Křestní matrika Kolín', '1 REFN S0002', '1 _STROM_IMG_OMITTED limit', '2 _STROM_CLIP C0003',
    ].join('\n'));
}

interface ExcerptBridge { asks: string[]; refuse: Map<string, { status: number; body: unknown }>; hold?: Promise<void> }

/** `GET /excerpt/<S…>?clip=` and `GET /excerpts?missing=1` on the fake bridge. */
async function serveExcerpts(page: Page, b: FakeBridge): Promise<ExcerptBridge> {
    const ex: ExcerptBridge = { asks: [], refuse: new Map() };
    const cors = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
    await page.route(url => url.href.startsWith(`${BRIDGE}/excerpt`), async (route: Route) => {
        if (b.down) return route.abort('connectionrefused');
        const url = new URL(route.request().url());
        if (url.pathname.endsWith('/excerpts')) {
            return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({
                head: b.head, level: 'app', count: 2, clips: 3, bytes: 3 * 300 * 1024, estimated: false,
                sources: [
                    { source: 'S0001', why: 'scope', clips: ['C0001', 'C0002'], bytes: 2 * 300 * 1024, ready: true },
                    { source: 'S0002', why: 'limit', clips: ['C0003'], bytes: 300 * 1024, ready: false },
                ],
            }) });
        }
        const ref = decodeURIComponent(url.pathname.split('/').pop() ?? '');
        const clip = url.searchParams.get('clip') ?? '';
        ex.asks.push(`${ref}/${clip}`);
        if (ex.hold) await ex.hold;
        const refusal = ex.refuse.get(clip);
        if (refusal) return route.fulfill({ status: refusal.status, headers: cors, body: JSON.stringify(refusal.body) });
        return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({
            excerpts: [{ clip, sha: 'a'.repeat(64), region: { x: 0.1, y: 0.2, w: 0.5, h: 0.3 }, width: 1, height: 1, mime: 'image/png', bytes: 70, dataUrl: PNG }],
            missing: [],
        }) });
    });
    return ex;
}

async function setup(page: Page, opts: { features?: string[]; auto?: boolean; ged?: string } = {}): Promise<{ b: FakeBridge; ex: ExcerptBridge }> {
    await page.setViewportSize(DESKTOP);
    const b = await fakeBridge(page, { features: opts.features ?? EXCERPT_FEATURES, treeGed: opts.ged ?? heldGed() });
    const ex = await serveExcerpts(page, b);
    await openResearch(page, { ged: opts.ged ?? heldGed() });
    if (opts.auto === false) {
        await page.evaluate(() => {
            const tm = window.Strom.TreeManager;
            tm.patchResearchLink(tm.getActiveTreeId()!, { autoLoadImages: false });
        });
    }
    await poll(page);
    return { b, ex };
}

const openSource = (page: Page, ref: string) => page.evaluate((ref) => {
    const src = Object.values(window.Strom.DataManager.getData().sources ?? {}).find((s: any) => s.refn === ref) as any;
    window.Strom.UI.showSourceViewer(src.id, null);
}, ref);

const viewer = (page: Page) => page.locator('#source-viewer-modal');

test.describe('source images from the research', () => {
    test('opening a source loads its images, they stay with the tree and are not asked for again', { tag: '@smoke' }, async ({ page }) => {
        const { ex } = await setup(page);
        await openSource(page, 'S0001');
        await expect(viewer(page).locator('.viewer-excerpt.is-from-research')).toHaveCount(2);
        await expect(viewer(page).locator('.viewer-excerpt-origin').first()).toHaveText('from the research');
        expect(ex.asks).toEqual(['S0001/C0001', 'S0001/C0002']);
        // Kept apart from the tree's data: the source itself is unchanged.
        expect(await page.evaluate(() => (Object.values(window.Strom.DataManager.getData().sources ?? {})
            .find((s: any) => s.refn === 'S0001') as any).excerpts)).toBeUndefined();

        // Again after a reload (offline too): from the browser, not from the research.
        await page.reload();
        await expect(card(page, 'Jan')).toBeVisible();
        await openSource(page, 'S0001');
        await expect(viewer(page).locator('.viewer-excerpt.is-from-research')).toHaveCount(2);
        expect(ex.asks).toHaveLength(2);
    });

    test('with the research not running: a sentence, nothing loads', async ({ page }) => {
        const { b, ex } = await setup(page);
        b.down = true;
        await poll(page);
        await openSource(page, 'S0001');
        await expect(viewer(page).locator('.viewer-image-held-text'))
            .toHaveText('2 images are in the research. They load once the research runs on this computer.');
        await expect(viewer(page).locator('.viewer-load-images')).toHaveCount(0);
        expect(ex.asks).toEqual([]);
        // The bridge comes back with the source open: it loads by itself.
        b.down = false;
        await poll(page);
        await expect(viewer(page).locator('.viewer-excerpt.is-from-research')).toHaveCount(2);
    });

    test('an older research without excerpt.get: the reason, no load', async ({ page }) => {
        const { ex } = await setup(page, { features: [] });
        await openSource(page, 'S0001');
        await expect(viewer(page).locator('.viewer-image-held-text'))
            .toHaveText('The image is in the research but was not included for the app (research settings).');
        await expect(viewer(page).locator('.viewer-load-images')).toHaveCount(0);
        expect(ex.asks).toEqual([]);
    });

    test('automatic loading off: a button loads; Remove from the app takes them away again', async ({ page }) => {
        const { ex } = await setup(page, { auto: false });
        await openSource(page, 'S0001');
        await expect(viewer(page).locator('.viewer-image-held-text')).toHaveText('2 images are in the research. Left out by the research settings.');
        expect(ex.asks).toEqual([]);
        await viewer(page).getByRole('button', { name: 'Load images from the research' }).click();
        await expect(viewer(page).locator('.viewer-excerpt.is-from-research')).toHaveCount(2);

        await viewer(page).locator('.viewer-excerpt-more-btn').first().click();
        await viewer(page).getByRole('menuitem', { name: 'Remove from the app' }).click();
        await expect(viewer(page).locator('.viewer-excerpt.is-from-research')).toHaveCount(0);
        await expect(viewer(page).locator('.viewer-image-held-text')).toHaveText('2 images are in the research. Left out by the research settings.');
    });

    test('a refusal of the research: the reason in place, a failure can be tried again', async ({ page }) => {
        const { ex } = await setup(page);
        ex.refuse.set('C0002', { status: 404, body: { error: 'No such excerpt.', code: 'excerpt.unknown' } });
        await openSource(page, 'S0001');
        await expect(viewer(page).locator('.viewer-excerpt.is-from-research')).toHaveCount(1);
        await expect(viewer(page).locator('.viewer-image-held-text')).toHaveText('Loading failed.');
        ex.refuse.clear();
        await viewer(page).getByRole('button', { name: 'Try again' }).click();
        await expect(viewer(page).locator('.viewer-excerpt.is-from-research')).toHaveCount(2);
    });

    test('Sources: the excerpts total holds the images from the research', async ({ page }) => {
        await setup(page);
        await openSource(page, 'S0001');
        await expect(viewer(page).locator('.viewer-excerpt.is-from-research')).toHaveCount(2);
        const fromResearch = await page.evaluate(() => window.Strom.UI.researchImagesBytes());
        expect(fromResearch).toBeGreaterThan(20);
        // A crop of the tree's own on S0002 just under 1.5 kB: alone it says "1 kB", with the
        // images from the research the total rounds to "2 kB".
        await page.evaluate((png) => {
            const src = Object.values(window.Strom.DataManager.getData().sources ?? {}).find((s: any) => s.refn === 'S0002') as any;
            src.excerpts = [{ id: 'own1', dataUrl: png, width: 1, height: 1, sizeBytes: 1535 }];
            window.Strom.UI.showSourcesDialog();
        }, PNG);
        await expect(page.locator('#sources-modal #sources-total')).toHaveText('Excerpts: 2 kB · of which from the research 1 kB');
    });

    test('Sources: the filter, the warning with counts and space, the bulk load and its summary', async ({ page }) => {
        const { ex } = await setup(page, { auto: false });
        await page.evaluate(() => window.Strom.UI.showSourcesDialog());
        const modal = page.locator('#sources-modal');
        const filter = modal.locator('#sources-filter [data-filter="imageHeld"]');
        await expect(filter).toHaveText('Image only in the research · 2');
        await expect(modal.locator('.source-held-tag')).toHaveCount(2);
        await filter.click();
        await expect(modal.locator('.sources-bulk-line')).toContainText('3 images for 2 sources are stored only in the research on this computer; they show in the app once loaded.');
        // The help mark at the end of the line opens How Strom works at the rule of images kept in the research.
        const mark = modal.locator('.sources-bulk-line .help-mark');
        await expect(mark).toHaveAttribute('title', 'How it works: Image only in the research (A3.8)');
        expect(await modal.locator('.sources-bulk-line').evaluate(el => el.lastElementChild?.classList.contains('help-mark'))).toBe(true);
        await mark.click();
        await expect(page.locator('.help-rule[data-rule="A3.8"]')).toHaveClass(/is-target/);
        await page.keyboard.press('Escape');
        await expect(page.locator('.help-overlay')).toHaveCount(0);
        await expect(modal).toBeVisible();
        await expect(mark).toBeFocused();
        await modal.getByRole('button', { name: 'Load all from the research…' }).click();
        await expect(modal.locator('.sources-bulk-panel')).toContainText('2 sources, 3 images, about 900 kB.');
        await expect(modal.locator('.sources-bulk-panel')).toContainText('Free space in the browser');
        let release!: () => void;
        ex.hold = new Promise<void>(r => { release = r; });
        await modal.locator('#sources-bulk-go').click();
        // While it loads (2h): what runs with "k of n" at the right, a 4 px bar, Pause and Stop at the right.
        const prog = modal.locator('.sources-bulk-prog');
        await expect(prog.locator('.prog-t')).toHaveText('Loading source images from the research');
        await expect(prog.locator('.prog-k')).toHaveText('0 of 2');
        expect(await prog.locator('.bar').evaluate(el => getComputedStyle(el).height)).toBe('4px');
        await expect(prog.locator('.prog-acts #sources-bulk-pause')).toBeVisible();
        await expect(prog.locator('.prog-acts #sources-bulk-stop')).toBeVisible();
        // An action keeps its word whole on a narrow screen (the line's overflow-wrap broke "Pausieren" in two).
        expect(await prog.locator('#sources-bulk-pause').evaluate(el => {
            const cs = getComputedStyle(el);
            return `${cs.whiteSpace} ${cs.overflowWrap}`;
        })).toBe('nowrap normal');
        release();
        ex.hold = undefined;
        await expect(modal.locator('.sources-bulk-panel')).toContainText('Loaded 2 sources');
        expect(ex.asks.sort()).toEqual(['S0001/C0001', 'S0001/C0002', 'S0002/C0003']);
        // No badge in the toolbar: the Research menu's row says it ended (until Sources opens again).
        await expect(page.locator('#research-images-badge, .research-images-badge')).toHaveCount(0);
        await expect(page.locator('#research-item-images')).toHaveAttribute('aria-label', 'Images only in the research · 2 / 2 ✓');
        await modal.locator('#sources-bulk-done').click();
        await expect(modal.locator('.source-row-thumb:not(.is-held)')).toHaveCount(2);
    });

    test('the research tree settings: what is loaded, removing it, the automatic load switch', async ({ page }) => {
        await setup(page);
        await openSource(page, 'S0001');
        await expect(viewer(page).locator('.viewer-excerpt.is-from-research')).toHaveCount(2);
        await page.evaluate(() => window.Strom.UI.closeSourceViewer());
        await page.evaluate(() => window.Strom.UI.showResearchTreeSettings(window.Strom.TreeManager.getActiveTreeId()!));
        const section = page.locator('.research-images');
        await expect(section.locator('#research-images-loaded')).toContainText('Loaded from the research: 1 source');
        await section.locator('#research-images-auto').uncheck();
        expect(await page.evaluate(() => window.Strom.TreeManager.getTreeMetadata(window.Strom.TreeManager.getActiveTreeId()!)?.research?.autoLoadImages)).toBe(false);
        await section.locator('#research-images-remove').click();
        await page.locator('.modal-overlay.active').getByRole('button', { name: 'Remove', exact: true }).click();
        await expect(section.locator('#research-images-loaded')).toHaveCount(0);
    });

    test('export: the loaded images go into the file with "Only those in the app", none with "No source images"', async ({ page }) => {
        await setup(page);
        await openSource(page, 'S0001');
        await expect(viewer(page).locator('.viewer-excerpt.is-from-research')).toHaveCount(2);
        await page.evaluate(() => window.Strom.UI.closeSourceViewer());

        const exportJson = async (choice: 'none' | 'app'): Promise<any> => {
            await page.evaluate(() => { window.Strom.UI.showExportDialog(); void window.Strom.UI.exportTargetTreeJSON(); });
            const pwd = page.locator('#export-password-modal');
            const images = pwd.locator('#export-source-images');
            await expect(images).toBeVisible();
            // The complete export takes all of them while the research runs.
            await expect(images.locator('input[value="all"]')).toBeChecked();
            await images.locator(`input[value="${choice}"]`).check();
            await chooseExportPrivacy(pwd, 'full');
            const [download] = await Promise.all([page.waitForEvent('download'), pwd.locator('#export-submit-btn').click()]);
            return JSON.parse(readFileSync(await download.path(), 'utf-8'));
        };
        const withImages = await exportJson('app');
        const s1 = Object.values(withImages.sources ?? withImages.data?.sources ?? {}).find((s: any) => s.refn === 'S0001') as any;
        expect(s1.excerpts.map((e: any) => e.clip)).toEqual(['C0001', 'C0002']);
        const without = await exportJson('none');
        const s1none = Object.values(without.sources ?? without.data?.sources ?? {}).find((s: any) => s.refn === 'S0001') as any;
        expect(s1none.excerpts).toBeUndefined();
        expect(s1none.imageHeld).toBeUndefined();
    });

    /** The JSON export's dialog of the open tree. */
    const openExport = async (page: Page) => {
        await page.evaluate(() => { window.Strom.UI.showExportDialog(); void window.Strom.UI.exportTargetTreeJSON(); });
        const pwd = page.locator('#export-password-modal');
        await expect(pwd.locator('#export-source-images')).toBeVisible();
        return pwd;
    };
    const savedSources = async (page: Page, pwd: ReturnType<Page['locator']>): Promise<Record<string, any>> => {
        const [download] = await Promise.all([page.waitForEvent('download'), pwd.locator('#export-submit-btn').click()]);
        const json = JSON.parse(readFileSync(await download.path(), 'utf-8'));
        return Object.fromEntries(Object.values(json.sources ?? json.data?.sources ?? {}).map((s: any) => [s.refn, s]));
    };
    const clips = (src: any): string[] => (src?.excerpts ?? []).map((e: any) => e.clip);

    test('export: all images of the research load first by default; the tree stays without a change to send', async ({ page }) => {
        const { ex } = await setup(page);
        const before = await page.evaluate(() => JSON.stringify(window.Strom.DataManager.getData()));
        const pwd = await openExport(page);
        await expect(pwd.locator('#export-source-images input[value="all"]')).toBeChecked();
        await expect(pwd.locator('.export-images-note')).toHaveCount(0);
        const out = await savedSources(page, pwd);
        expect(clips(out.S0001)).toEqual(['C0001', 'C0002']);
        expect(clips(out.S0002)).toEqual(['C0003']);
        expect(JSON.stringify(out)).not.toMatch(/imageHeld|heldClips/);
        expect(ex.asks.sort()).toEqual(['S0001/C0001', 'S0001/C0002', 'S0002/C0003']);
        expect(await page.evaluate(() => JSON.stringify(window.Strom.DataManager.getData()))).toBe(before);
    });

    test('export: the research not running: how many images stay out, those loaded before go in', async ({ page }) => {
        const { b } = await setup(page);
        await openSource(page, 'S0002');
        await expect(viewer(page).locator('.viewer-excerpt.is-from-research')).toHaveCount(1);
        await page.evaluate(() => window.Strom.UI.closeSourceViewer());
        b.down = true;
        await poll(page);
        const pwd = await openExport(page);
        await expect(pwd.locator('#export-source-images input[value="app"]')).toBeChecked();
        await expect(pwd.locator('.export-images-note')).toHaveText('The research is not running: 2 source images are missing from the output.');
        const out = await savedSources(page, pwd);
        expect(clips(out.S0002)).toEqual(['C0003']);
        expect(clips(out.S0001)).toEqual([]);
        expect(out.S0001.imageHeld).toBeUndefined();
    });

    test('export: an image that did not load is counted once the file is made', async ({ page }) => {
        const { ex } = await setup(page);
        ex.refuse.set('C0002', { status: 500, body: { code: 'x' } });
        const pwd = await openExport(page);
        const out = await savedSources(page, pwd);
        expect(clips(out.S0001)).toEqual(['C0001']);
        await expect(page.locator('.toast', { hasText: '1 image did not load and is not in the file.' })).toBeVisible();
    });

    test('export: Stop while the images load: no file, the dialog stays', async ({ page }) => {
        const { ex } = await setup(page);
        let go = (): void => undefined;
        ex.hold = new Promise(resolve => { go = resolve; });
        const pwd = await openExport(page);
        await pwd.locator('#export-submit-btn').click();
        await pwd.locator('#export-images-stop').click();
        go();
        await expect(pwd.locator('.export-images-progress-text')).toContainText('The export was not created.');
        await expect(pwd.locator('#export-submit-btn')).toBeVisible();
    });

    test('export: a source only of a living person left out: its image is not loaded', async ({ page }) => {
        const ged = heldGed()
            .replace('1 NAME Jan /Fíšek/', '1 NAME Jan /Fíšek/\n1 BIRT\n2 DATE 2001\n2 SOUR @S0002@')
            .replace('1 NAME Josef /Fíšek/', '1 NAME Josef /Fíšek/\n1 BIRT\n2 DATE 1850\n2 SOUR @S0001@\n1 DEAT\n2 DATE 1910');
        const { ex } = await setup(page, { ged });
        const pwd = await openExport(page);
        await chooseExportPrivacy(pwd, 'anonymous');
        const out = await savedSources(page, pwd);
        expect(clips(out.S0001)).toEqual(['C0001', 'C0002']);
        expect(out.S0002).toBeUndefined();
        expect(ex.asks).not.toContain('S0002/C0003');
    });

    test('space runs out: an opened source loads its images again after they gave way', async ({ page }) => {
        const { ex } = await setup(page);
        for (const ref of ['S0001', 'S0002']) {
            await openSource(page, ref);
            await expect(viewer(page).locator('.viewer-excerpt.is-from-research')).toHaveCount(ref === 'S0001' ? 2 : 1);
            await page.evaluate(() => window.Strom.UI.closeSourceViewer());
        }
        // The browser nearly full: the next load gives space back, S0001 (opened before S0002) first.
        await page.evaluate(() => {
            navigator.storage.estimate = async () => ({ usage: 900, quota: 1000 });
        });
        const asked = ex.asks.length;
        await page.evaluate(async () => { await (window.Strom.UI as any).researchImagesForOutput([], false); });
        await openSource(page, 'S0001');
        await expect.poll(() => ex.asks.slice(asked)).toEqual(['S0001/C0001', 'S0001/C0002']);
        await expect(viewer(page).locator('.viewer-excerpt.is-from-research')).toHaveCount(2);
    });
});

/**
 * The Sources window's "Image only in the research" tag lines up with the title above
 * it (the dialog's button padding used to push the title 18px right of it).
 */
test('Sources: the tag at the left edge of its title', async ({ page }) => {
    await setup(page, { auto: false });
    await page.evaluate(() => window.Strom.UI.showSourcesDialog());
    const modal = page.locator('#sources-modal');
    await modal.locator('#sources-filter [data-filter="imageHeld"]').click();
    const rows = modal.locator('.source-row');
    await expect(rows).toHaveCount(2);
    for (let i = 0; i < 2; i++) {
        const [title, tag] = await Promise.all([rows.nth(i).locator('.source-title').boundingBox(), rows.nth(i).locator('.source-held-tag').boundingBox()]);
        expect(Math.abs(title!.x - tag!.x), `row ${i}`).toBeLessThanOrEqual(1);
        expect(tag!.y, `row ${i}: under the title`).toBeGreaterThanOrEqual(title!.y + title!.height - 1);
    }
});

/**
 * The Research menu's row "Images only in the research · N" (in place of the
 * toolbar badge the bulk load had): N sources whose image is only in the
 * research, offered while the research hands images out; the click opens
 * Sources on the "Image only in the research" filter; during the bulk load its
 * progress, ✓ at its end until Sources opens. It never lights the Research
 * button's dot (D7).
 */
test.describe('the Research menu: Images only in the research', () => {
    const row = (page: Page) => page.locator('#research-menu #research-item-images');
    const openMenu = async (page: Page) => {
        await page.locator('#research-menu-btn').click();
        await expect(page.locator('#research-menu')).toBeVisible();
    };

    test('the count on the first level, the click opens Sources on the filter; the progress, ✓, gone once all are loaded', async ({ page }) => {
        const { ex } = await setup(page, { auto: false });
        const before = await signal(page);
        await openMenu(page);
        await expect(row(page)).toHaveText('Images only in the research · 2');
        // Six at most on the first level, the row among them (above "Other actions").
        const first = page.locator('#research-menu > .research-menu-group > .tree-switcher-action:not(#research-item-more)');
        expect(await first.count()).toBeLessThanOrEqual(6);
        await expect(page.locator('#research-menu > .research-menu-group > #research-item-images')).toHaveCount(1);
        expect(await signal(page)).toBe(before);
        await row(page).click();
        await expect(page.locator('#research-menu')).toBeHidden();
        const modal = page.locator('#sources-modal');
        await expect(modal).toBeVisible();
        await expect(modal.locator('#sources-filter [data-filter="imageHeld"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(modal.locator('.source-row')).toHaveCount(2);

        // The bulk load: its progress on the row while the window is closed.
        await modal.locator('#sources-bulk-open').click();
        let release!: () => void;
        ex.hold = new Promise<void>(r => { release = r; });
        await modal.locator('#sources-bulk-go').click();
        await page.evaluate(() => window.Strom.UI.closeSourcesDialog());
        await openMenu(page);
        await expect(row(page)).toHaveText(/^Images only in the research · [01] \/ 2$/);
        release();
        ex.hold = undefined;
        await expect(row(page)).toHaveText('Images only in the research · 2 / 2 ✓');
        expect(await signal(page)).toBe(before);
        // Sources opens from it; the finished row goes (nothing is left to load).
        await row(page).click();
        await expect(modal).toBeVisible();
        await page.evaluate(() => window.Strom.UI.closeSourcesDialog());
        await openMenu(page);
        await expect(row(page)).toHaveCount(0);
        await expect(page.locator('#research-images-badge, .research-images-badge')).toHaveCount(0);
    });

    test('A202: "Load all from the research…" waits with its spinner while the research lists what is missing', async ({ page }) => {
        await setup(page, { auto: false });
        await openMenu(page);
        await row(page).click();
        const modal = page.locator('#sources-modal');
        await expect(modal.locator('.source-row')).toHaveCount(2);
        let answer: () => void = () => {};
        const gate = new Promise<void>(r => { answer = r; });
        await page.route(/\/excerpts\?missing=1/, async (route) => { await gate; await route.fallback(); });
        const open = modal.locator('#sources-bulk-open');
        await open.click();
        await expect(open).toHaveAttribute('data-busy', 'busy');
        await expect(open).toHaveAttribute('aria-busy', 'true');
        await expect(open.locator('.b-busy .busy-spin')).toBeVisible();
        await expect(modal.locator('#sources-bulk-go')).toHaveCount(0);
        answer();
        await expect(modal.locator('#sources-bulk-go')).toBeVisible();
    });

    test('A153: Settings › "Load all…" opens Sources with the link waiting while the research lists what is missing', async ({ page }) => {
        await setup(page, { auto: false });
        let answer: () => void = () => {};
        const gate = new Promise<void>(r => { answer = r; });
        await page.route(/\/excerpts\?missing=1/, async (route) => { await gate; await route.fallback(); });
        await page.evaluate(() => window.Strom.UI.showResearchTreeSettings(window.Strom.TreeManager.getActiveTreeId()!));
        await page.locator('.research-images #research-images-load-all').click();
        const modal = page.locator('#sources-modal');
        const open = modal.locator('#sources-bulk-open');
        await expect(open).toHaveAttribute('data-busy', 'busy');
        await expect(open).toHaveAttribute('aria-busy', 'true');
        await expect(modal.locator('#sources-bulk-go')).toHaveCount(0);
        answer();
        await expect(modal.locator('#sources-bulk-go')).toBeVisible();
    });

    test('no row while the research is not running; back once it runs', async ({ page }) => {
        const { b } = await setup(page, { auto: false });
        b.down = true;
        await poll(page);
        await openMenu(page);
        await expect(row(page)).toHaveCount(0);
        await page.keyboard.press('Escape');
        b.down = false;
        await poll(page);
        await openMenu(page);
        await expect(row(page)).toHaveText('Images only in the research · 2');
    });

    test('an older research without excerpt.get: no row', async ({ page }) => {
        await setup(page, { features: [], auto: false });
        await openMenu(page);
        await expect(page.locator('#research-menu .research-menu-group').first()).toBeVisible();
        await expect(row(page)).toHaveCount(0);
    });

    test('a narrow window with a mouse: the row in the research group of More and on its research page', async ({ page }) => {
        await setup(page, { auto: false });
        await page.setViewportSize({ width: 900, height: 900 });
        await page.locator('#bb-view-more').click();
        const sheet = page.locator('.bottom-sheet-menu');
        await expect(sheet).toBeVisible();
        await expect(sheet.locator('.bottom-sheet-items')).toContainText('Images only in the research · 2');
        await page.locator('#research-sheet-all').click();
        const body = page.locator('#research-sheet-menu');
        await expect(body.locator('#research-item-images')).toHaveText('Images only in the research · 2');
        await body.locator('#research-item-images').click();
        await expect(sheet).toHaveCount(0);
        await expect(page.locator('#sources-modal')).toBeVisible();
        await expect(page.locator('#sources-modal #sources-filter [data-filter="imageHeld"]')).toHaveAttribute('aria-pressed', 'true');
    });
});

/**
 * The bulk load in the widest labels (de, a long tree name): no toolbar badge
 * takes the search field's room any more, so at 1440 px the placeholder stays
 * whole without the squeeze (Actions keeps its word) while loading and after;
 * at 1024 px the search keeps its width. A tree without a research is measured
 * as before (no squeeze).
 */
test.describe('the bulk load and the search field (de-DE)', () => {
    test.use({ locale: 'de-DE' });

    const searchRoom = (page: Page) => page.evaluate(() => {
        const input = document.querySelector<HTMLInputElement>('.toolbar #toolbar-search-picker .person-picker-input')!;
        const cs = getComputedStyle(input);
        const cv = document.createElement('canvas').getContext('2d')!;
        cv.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        const tb = document.querySelector<HTMLElement>('.toolbar')!;
        return {
            width: input.clientWidth,
            room: input.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
            need: Math.min(cv.measureText(input.placeholder).width, 120),
            overflow: tb.scrollWidth - tb.clientWidth,
        };
    });

    for (const width of [1440, 1024]) {
        test(`${width} px: the placeholder whole and the search as wide while loading and after as before it`, async ({ page }) => {
            const long = heldGed().replace('1 NOTE Fíškovi', '1 NOTE Fíškovi z Čáslavi a Kutné Hory');
            await page.setViewportSize({ width, height: 900 });
            const b = await fakeBridge(page, { features: EXCERPT_FEATURES, treeGed: long });
            const ex = await serveExcerpts(page, b);
            await openResearch(page, { ged: long });
            await page.evaluate(() => {
                const tm = window.Strom.TreeManager;
                tm.patchResearchLink(tm.getActiveTreeId()!, { autoLoadImages: false });
            });
            await poll(page);
            const fits = async () => { const r = await searchRoom(page); return r.room >= r.need && r.overflow <= 0; };
            await expect.poll(fits).toBe(true);
            const idle = (await searchRoom(page)).width;
            let release!: () => void;
            ex.hold = new Promise<void>(r => { release = r; });
            await page.evaluate(() => { window.Strom.UI.startBulkImageLoad(); });
            await expect(page.locator('#research-images-badge, .research-images-badge')).toHaveCount(0);
            await expect.poll(fits).toBe(true);
            expect((await searchRoom(page)).width).toBe(idle);
            if (width === 1440) {
                // Six view tabs and the window's selection of every tree (spec 098 §2) beside the kept Send place:
                // the tabs may tighten (step 2), the Actions label fold (step 3) and the name be capped (step 4),
                // the search field never folds (step 5 not taken).
                await expect(page.locator('.toolbar')).not.toHaveClass(/toolbar-squeeze-3/);
                await page.locator('#research-menu-btn').click();
                await expect(page.locator('#research-item-images')).toHaveText(/^Bilder nur in der Forschung · [01] \/ 2$/);
            }
            release();
            ex.hold = undefined;
            if (width === 1440) await expect(page.locator('#research-item-images')).toHaveText('Bilder nur in der Forschung · 2 / 2 ✓');
            else await expect.poll(() => page.evaluate(() => window.Strom.UI.researchImagesMenuItem()?.label)).toBe('Bilder nur in der Forschung · 2 / 2 ✓');
            await expect.poll(fits).toBe(true);
            expect((await searchRoom(page)).width).toBe(idle);
        });
    }

    test('a tree without a research: no squeeze, the "/" hint stays', async ({ page }) => {
        await openApp(page);
        for (const width of [1100, 1180, 1281, 1440]) {
            await page.setViewportSize({ width, height: 850 });
            await page.waitForTimeout(80);
            await expect(page.locator('.toolbar'), `${width}px`).not.toHaveClass(/toolbar-squeeze/);
            await expect(page.locator('.toolbar .search-shortcut'), `${width}px`).toBeVisible();
        }
    });
});
