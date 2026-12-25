import { test, expect, Page, Route, Download } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { BRIDGE, FakeBridge, fakeBridge, openResearch, poll, researchGed } from './research-bridge.js';

/**
 * A gift of a research's tree (1220): the source images the research left out of its file go into the package
 * while the research runs (Step 4 offers them with their count and size, on by default; the package loads them
 * over the bridge as "Load all from the research…" does); while it does not run, one sentence says how many stay
 * out, and the package's source is a source without an image and without any mark of the research. Invented data,
 * a mocked bridge.
 */

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/** The research's file: Josef (died 1901) cites S0001, whose two crops the research left out of its file. */
function heldGed(): string {
    return researchGed()
        .replace('1 _STROM_READ research', ['1 _STROM_READ research', '1 _STROM_IMG_OMITTED scope', '2 _STROM_CLIP C0001', '2 _STROM_CLIP C0002'].join('\n'))
        .replace('0 @P0002@ INDI', ['1 BIRT', '2 DATE 1850', '1 DEAT', '2 DATE 1901', '1 SOUR @S0001@', '0 @P0002@ INDI'].join('\n'));
}

interface Serve {
    /** Crops the research fails to give. */
    refuse?: readonly string[];
    /** Its answers wait for this. */
    hold?: Promise<void>;
    ged?: string;
    /** What the research's list says the two crops take (default 2 × 300 kB). */
    bytes?: number;
}

/** `GET /excerpt/<S…>?clip=` and `GET /excerpts?missing=1` on the fake bridge; `asks` the crops asked for. */
async function serveExcerpts(page: Page, b: FakeBridge, opts: Serve = {}): Promise<string[]> {
    const asks: string[] = [];
    const cors = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
    await page.route(url => url.href.startsWith(`${BRIDGE}/excerpt`), async (route: Route) => {
        const bytes = opts.bytes ?? 2 * 300 * 1024;
        if (b.down) return route.abort('connectionrefused');
        const url = new URL(route.request().url());
        if (url.pathname.endsWith('/excerpts')) {
            return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({
                head: b.head, level: 'app', count: 1, clips: 2, bytes, estimated: false,
                sources: [{ source: 'S0001', why: 'scope', clips: ['C0001', 'C0002'], bytes, ready: true }],
            }) });
        }
        const ref = decodeURIComponent(url.pathname.split('/').pop() ?? '');
        const clip = url.searchParams.get('clip') ?? '';
        asks.push(`${ref}/${clip}`);
        await opts.hold;
        if (opts.refuse?.includes(clip)) return route.fulfill({ status: 500, headers: cors, body: '{"code":"x"}' });
        return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({
            excerpts: [{ clip, sha: 'a'.repeat(64), width: 1, height: 1, mime: 'image/png', bytes: 70, dataUrl: PNG }], missing: [],
        }) });
    });
    return asks;
}

/** The entries of a ZIP (stored or deflated), by path. */
function readZip(buf: Buffer): Map<string, Buffer> {
    const out = new Map<string, Buffer>();
    let eocd = buf.length - 22;
    while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
    const count = buf.readUInt16LE(eocd + 10);
    let at = buf.readUInt32LE(eocd + 16);
    for (let i = 0; i < count; i++) {
        const method = buf.readUInt16LE(at + 10);
        const csize = buf.readUInt32LE(at + 20);
        const nameLen = buf.readUInt16LE(at + 28);
        const extraLen = buf.readUInt16LE(at + 30);
        const commentLen = buf.readUInt16LE(at + 32);
        const local = buf.readUInt32LE(at + 42);
        const name = buf.subarray(at + 46, at + 46 + nameLen).toString('utf8');
        const dataAt = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        const raw = buf.subarray(dataAt, dataAt + csize);
        out.set(name, method === 8 ? inflateRawSync(raw) : Buffer.from(raw));
        at += 46 + nameLen + extraLen + commentLen;
    }
    return out;
}

interface AppSource { refn?: string; imageHeld?: string; heldClips?: string[]; excerpts?: { clip?: string; dataUrl: string }[] }

/** The package's app: its sources as the file carries them. */
function appSources(download: Download, buf: Buffer): AppSource[] {
    const zip = readZip(buf);
    const app = [...zip.entries()].find(([p]) => p.endsWith('(app).html'));
    expect(app, download.suggestedFilename()).toBeTruthy();
    const m = /window\.STROM_EMBEDDED_DATA = (\{[\s\S]*?\});<\/script>/.exec(app![1].toString('utf8'));
    const envelope = JSON.parse(m![1]) as { data: { sources?: Record<string, AppSource> } };
    return Object.values(envelope.data.sources ?? {});
}

async function setup(page: Page, opts: Serve = {}): Promise<{ b: FakeBridge; asks: string[] }> {
    const ged = opts.ged ?? heldGed();
    await page.setViewportSize({ width: 1440, height: 900 });
    const b = await fakeBridge(page, { features: ['excerpt.get'], treeGed: ged });
    const asks = await serveExcerpts(page, b, opts);
    await openResearch(page, { ged });
    await poll(page);
    return { b, asks };
}

/** The guide for Jan, at step 4 (the parts, the photos). */
async function guideAtParts(page: Page) {
    await page.evaluate(() => {
        const jan = Object.values(window.Strom.DataManager.getData().persons).find(p => p.firstName === 'Jan')!;
        window.Strom.UI.showGiftTree({ personId: jan.id });
    });
    const dialog = page.locator('#gift-modal');
    await expect(dialog).toHaveClass(/active/);
    await dialog.locator('#gift-nav [data-step="4"]').click();
    return dialog;
}

async function create(page: Page): Promise<AppSource[]> {
    const dialog = page.locator('#gift-modal');
    await dialog.locator('#gift-nav [data-step="6"]').click();
    const downloaded = page.waitForEvent('download', { timeout: 60_000 });
    await dialog.locator('#gift-next').click();
    const download = await downloaded;
    await expect(dialog.locator('.gift-run[data-phase="done"]')).toBeVisible({ timeout: 60_000 });
    return appSources(download, readFileSync((await download.path())!));
}

test.describe('source images only in the research in a gift (1220)', () => {
    test('the research runs: offered with count and size, loaded over the bridge and in the package\'s source', async ({ page }) => {
        test.setTimeout(90_000);
        const { asks } = await setup(page);
        const dialog = await guideAtParts(page);
        const row = dialog.locator('.gift-research-images');
        // The size comes with the research's list of what it left out.
        await expect(row.locator('.osw-t')).toHaveText(/^Include source images from the research \(2, about .+\)$/);
        await expect(row.locator('.osw-hint')).toHaveText('Images the app does not have yet are loaded from the research while the package is made.');
        await expect(row.locator('[data-osw="gift-research-images"]')).toHaveAttribute('aria-checked', 'true');
        await expect(dialog.locator('.gift-research-off')).toHaveCount(0);
        // No terminal: no mark of a research action on the choice.
        await expect(row.locator('.research-open-mark, .ai-badge')).toHaveCount(0);

        const sources = await create(page);
        expect(asks.sort()).toEqual(['S0001/C0001', 'S0001/C0002']);
        const src = sources.find(s => s.refn === 'S0001')!;
        expect(src.excerpts?.map(e => e.clip)).toEqual(['C0001', 'C0002']);
        expect(src.imageHeld).toBeUndefined();
        expect(src.heldClips).toBeUndefined();
    });

    test('the research not running: one sentence of what stays out; the package\'s source without the image and without the mark', async ({ page }) => {
        test.setTimeout(90_000);
        const { b, asks } = await setup(page);
        b.down = true;
        await poll(page);
        const dialog = await guideAtParts(page);
        await expect(dialog.locator('.gift-research-images')).toHaveCount(0);
        await expect(dialog.locator('.gift-research-off'))
            .toHaveText('The research is not running: 2 source images will not be included; the package\u2019s sources are then without their images.');

        const sources = await create(page);
        expect(asks).toEqual([]);
        const src = sources.find(s => s.refn === 'S0001')!;
        expect(src.excerpts ?? []).toEqual([]);
        expect(src.imageHeld).toBeUndefined();
        expect(src.heldClips).toBeUndefined();
    });

    test('an image that does not load: said at the end, the package has the other one', async ({ page }) => {
        test.setTimeout(90_000);
        await setup(page, { refuse: ['C0002'] });
        const dialog = await guideAtParts(page);
        const sources = await create(page);
        await expect(dialog.locator('.gift-missing-images')).toHaveText('1 image did not load and is not in the file.');
        expect(sources.find(s => s.refn === 'S0001')!.excerpts?.map(e => e.clip)).toEqual(['C0001']);
    });

    test('several packages: an image missing in each of them counts once', async ({ page }) => {
        test.setTimeout(90_000);
        await setup(page, { refuse: ['C0002'], bytes: 100_000_000 });
        await page.evaluate(() => {
            const D = window.Strom.DataManager;
            const [jan, eva] = ['Jan', 'Josef'].map(n => Object.values(D.getData().persons).find(p => p.firstName === n)!.id);
            const l = D.createPersonList({ name: 'Christmas', dynamic: false, personIds: [jan, eva] as never });
            window.Strom.UI.showPersonLists({ listId: l!.id });
        });
        const lists = page.locator('#person-lists-modal');
        await lists.locator('.pl-more').click();
        await lists.locator('.pl-menu .pl-menu-item', { hasText: 'Give a family tree to each person…' }).click();
        const dialog = page.locator('#gift-modal');
        await expect(dialog.locator('.gift-rcp-r')).toHaveCount(2);
        await dialog.locator('#gift-nav [data-step="6"]').click();
        // The size counts the research's images of every package (B094): two crops of 100 MB, in each of its parts.
        await expect.poll(async () => Number(/(\d+)(?:\.\d+)? MB/.exec((await dialog.locator('#gift-nav').textContent()) ?? '')?.[1] ?? 0)).toBeGreaterThan(200);
        const spooled = page.evaluate(() => new Promise<boolean>(resolve => {
            const storage = navigator.storage;
            const dir = storage.getDirectory.bind(storage);
            storage.getDirectory = () => { resolve(true); return dir(); };
        }));
        const downloaded = page.waitForEvent('download', { timeout: 60_000 });
        await dialog.locator('#gift-next').click();
        await downloaded;
        // Such a batch is written over the page's files, not held in memory.
        expect(await spooled).toBe(true);
        await expect(dialog.locator('.gift-run[data-phase="done"]')).toBeVisible({ timeout: 60_000 });
        await expect(dialog.locator('.gift-missing-images')).toHaveText('1 image did not load and is not in the file.');
    });

    test('an image loaded before is not asked for again; it goes in with the research not running too', async ({ page }) => {
        test.setTimeout(90_000);
        const { b, asks } = await setup(page);
        await page.evaluate(() => {
            const src = Object.values(window.Strom.DataManager.getData().sources ?? {}).find(s => s.refn === 'S0001')!;
            window.Strom.UI.showSourceViewer(src.id, null as never);
        });
        await expect(page.locator('#source-viewer-modal .viewer-excerpt.is-from-research')).toHaveCount(2);
        await page.evaluate(() => window.Strom.UI.closeSourceViewer());
        b.down = true;
        await poll(page);
        asks.length = 0;
        const dialog = await guideAtParts(page);
        await expect(dialog.locator('.gift-research-off')).toHaveCount(0);
        const src = (await create(page)).find(s => s.refn === 'S0001')!;
        expect(src.excerpts?.map(e => [e.clip, e.dataUrl])).toEqual([['C0001', PNG], ['C0002', PNG]]);
        expect(asks).toEqual([]);
        await expect(dialog.locator('.gift-missing-images')).toHaveCount(0);
    });

    test('Cancel while the images load: no package', async ({ page }) => {
        test.setTimeout(90_000);
        let go = (): void => undefined;
        const { asks } = await setup(page, { hold: new Promise(resolve => { go = () => resolve(); }) });
        const dialog = await guideAtParts(page);
        await dialog.locator('#gift-nav [data-step="6"]').click();
        let files = 0;
        page.on('download', () => { files++; });
        await dialog.locator('#gift-next').click();
        await expect.poll(() => asks.length).toBeGreaterThan(0);
        await dialog.locator('[data-gk="run-cancel"]').click();
        await expect(dialog.locator('.gift-run[data-phase="cancelled"]')).toBeVisible();
        go();
        await expect(dialog.locator('[data-gk="run-again"]')).toBeVisible();
        expect(files).toBe(0);
    });

    test('a source only of a protected living person: its image is not loaded', async ({ page }) => {
        test.setTimeout(90_000);
        // Karel, Jan's living brother, is the only one who cites S0002.
        const ged = heldGed()
            .replace('0 @F0001@ FAM', ['0 @P0009@ INDI', '1 NAME Karel /Fíšek/', '1 SEX M', '1 BIRT', '2 DATE 2003', '2 SOUR @S0002@', '1 REFN P0009', '2 TYPE strom-research', '1 FAMC @F0001@', '0 @F0001@ FAM', '1 CHIL @P0009@'].join('\n'))
            .replace('0 TRLR', ['0 @S0002@ SOUR', '1 TITL Matrika Kolín', '1 REFN S0002', '1 _STROM_IMG_OMITTED limit', '2 _STROM_CLIP C0003', '0 TRLR'].join('\n'));
        const { asks } = await setup(page, { ged });
        const dialog = await guideAtParts(page);
        await dialog.locator('#gift-nav [data-step="3"]').click();
        await dialog.locator('#gift-others-mode').selectOption('full');
        await dialog.locator('[data-gk="osens-sources"]').check();
        await dialog.locator('#gift-nav [data-step="4"]').click();
        await expect(dialog.locator('.gift-research-images .osw-t')).toContainText('(3');
        await dialog.locator('#gift-nav [data-step="3"]').click();
        await dialog.locator('#gift-others-mode').selectOption('omit');
        await dialog.locator('#gift-nav [data-step="4"]').click();
        await expect(dialog.locator('.gift-research-images .osw-t')).toContainText('(2');
        const sources = await create(page);
        expect(asks.sort()).toEqual(['S0001/C0001', 'S0001/C0002']);
        expect(sources.flatMap(s => s.excerpts?.map(e => e.clip) ?? [])).toEqual(['C0001', 'C0002']);
        await expect(dialog.locator('.gift-missing-images')).toHaveCount(0);
    });
});
