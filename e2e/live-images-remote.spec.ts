import { test, expect, Page } from '@playwright/test';
import { createHash } from 'node:crypto';

/**
 * A very large tree whose photos stay in its research (spec 160 U10): the
 * cards show small pictures asked by `POST /images` with `thumb`, a photo
 * comes whole only when it is opened, the setting saves them all here, and
 * without the research a photo not opened says where it is. One invented
 * photo that says it has over 2 GB makes the tree large. A bridge that gives
 * no small pictures: all photos load, as of any tree. Invented data only.
 */

const UUID = '7b1f4c92-3d58-4e06-9a27-c4e0b6d81f35';
const BRIDGE = 'http://127.0.0.1:5994/0123456789abcdef0123456789abcdef';
const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'if-none-match, content-type',
    'access-control-expose-headers': 'ETag, X-Strom-Head, X-Strom-Stale, X-Strom-Head-Now, X-Strom-Images',
};
const H1 = '1a2b3c4d5e6f';
const HUGE = 2_300_000_000;

type Img = { b64: string; sha: string; url: string };

/** Three small JPEGs of their own colours, made by the browser (real pictures it can show). */
async function makeImages(page: Page): Promise<Img[]> {
    await page.goto('about:blank');
    const urls = await page.evaluate(() => ['#a33', '#3a3', '#33a'].map((color, i) => {
        const c = document.createElement('canvas');
        c.width = 40 + i * 10;
        c.height = 30;
        const g = c.getContext('2d')!;
        g.fillStyle = color;
        g.fillRect(0, 0, c.width, c.height);
        return c.toDataURL('image/jpeg', 0.9);
    }));
    return urls.map(url => {
        const b64 = url.slice(url.indexOf(',') + 1);
        return { b64, url, sha: createHash('sha256').update(Buffer.from(b64, 'base64')).digest('hex') };
    });
}

const indi = (id: string, name: string, sex: 'M' | 'F', year: number, links: string[]) =>
    [`0 @${id}@ INDI`, `1 NAME ${name}`, `1 SEX ${sex}`, '1 BIRT', `2 DATE ${year}`, `1 REFN ${id}`, ...links];

const portrait = (img: Img, bytes = Buffer.from(img.b64, 'base64').length) => ['1 OBJE', '2 FORM jpg', '2 _STROM_KIND photo', `2 FILE strom-image:${img.sha}`,
    '3 _MIME image/jpeg', '3 _WIDTH 40', '3 _HEIGHT 30', `3 _BYTES ${bytes}`, '2 _PRIM Y'];

const ged = (imgs: Img[]): string => [
    '0 HEAD', '1 SOUR STROM_RESEARCH', '1 DATE 9 NOV 2026', `1 _STROM_TREE ${UUID}`, `1 _STROM_HEAD ${H1}`, '1 CHAR UTF-8', '1 NOTE Kapradinovi',
    ...indi('P0001', 'Radomil /Kapradina/', 'M', 1833, ['1 FAMS @F0001@', ...portrait(imgs[0])]),
    ...indi('P0002', 'Lubomíra /Ostřicová/', 'F', 1839, ['1 FAMS @F0001@', ...portrait(imgs[1])]),
    ...indi('P0012', 'Hostivít /Kapradina/', 'M', 1861, ['1 FAMC @F0001@', ...portrait(imgs[2], HUGE)]),
    '0 @F0001@ FAM', '1 HUSB @P0001@', '1 WIFE @P0002@', '1 CHIL @P0012@',
    '0 TRLR',
].join('\n');

interface Bridge {
    /** Every `POST /images`: the hashes, small pictures or whole. */
    asks: Array<{ shas: string[]; thumb: number | null }>;
    /** Every other request that is not a GET: a send to the research. */
    sends: string[];
    gone: boolean;
}

async function follow(page: Page, imgs: Img[], thumbs = true, real = false): Promise<Bridge> {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(() => {
        (globalThis as { __LIVE_RECONNECT_MS?: number }).__LIVE_RECONNECT_MS = 250;
        localStorage.setItem('strom-live-motion', '0');
    });
    const bridge: Bridge = { asks: [], sends: [], gone: false };
    const byId = new Map(imgs.map(i => [i.sha, i]));
    // A small picture is another picture than the photo: 8 x 8, one colour.
    const small = await page.evaluate(() => {
        const c = document.createElement('canvas');
        c.width = c.height = 8;
        c.getContext('2d')!.fillRect(0, 0, 8, 8);
        return c.toDataURL('image/jpeg').split(',')[1];
    });
    // As the research makes them: the longer side 256 or 512 (`real`).
    const sized = real ? await page.evaluate(() => Object.fromEntries([256, 512].map(px => {
        const c = document.createElement('canvas');
        c.width = Math.round(px * 0.73);
        c.height = px;
        c.getContext('2d')!.fillRect(0, 0, c.width, c.height);
        return [px, c.toDataURL('image/jpeg').split(',')[1]];
    }))) as Record<number, string> : null;
    const status = () => ({ tree: { id: UUID, name: 'Kapradinovi' }, head: H1, persons: 3, working: [], waiting: [], queue: [],
        features: ['ged.stale', 'ged.etag', 'ged.imagesByHash', ...(thumbs ? ['ged.imageThumbs'] : [])] });
    await page.route(`${BRIDGE}/**`, async (route) => {
        const req = route.request();
        if (bridge.gone) return route.abort('connectionrefused');
        const path = new URL(req.url()).pathname;
        const json = { ...cors, 'content-type': 'application/json' };
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors, body: '' });
        if (path.endsWith('/status')) return route.fulfill({ status: 200, headers: json, body: JSON.stringify(status()) });
        if (path.endsWith('/tree.ged')) {
            const heads = { ...cors, etag: `"${H1}-ref"`, 'x-strom-head': H1, 'x-strom-images': 'ref' };
            if (req.headers()['if-none-match'] === heads.etag) return route.fulfill({ status: 304, headers: heads, body: '' });
            return route.fulfill({ status: 200, headers: { ...heads, 'content-type': 'text/plain; charset=utf-8' }, body: ged(imgs) });
        }
        if (path.endsWith('/images') && req.method() === 'POST') {
            const body = JSON.parse(req.postData() ?? '{}') as { images: string[]; thumb?: number };
            bridge.asks.push({ shas: body.images, thumb: body.thumb ?? null });
            return route.fulfill({ status: 200, headers: json, body: JSON.stringify({ missing: [], more: [],
                images: body.images.filter(s => byId.has(s)).map(sha => body.thumb
                    ? { sha, mime: 'image/jpeg', bytes: Buffer.from(sized?.[body.thumb] ?? small, 'base64').length, data: sized?.[body.thumb] ?? small, thumb: body.thumb }
                    : { sha, mime: 'image/jpeg', bytes: Buffer.from(byId.get(sha)!.b64, 'base64').length, data: byId.get(sha)!.b64 }) }) });
        }
        if (path.endsWith('/events')) return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/event-stream' }, body: `event: hello\ndata: ${JSON.stringify(status())}\n\n` });
        if (req.method() !== 'GET') bridge.sends.push(`${req.method()} ${path}`);
        return route.fulfill({ status: 404, headers: cors, body: '' });
    });
    await page.goto(`/strom.html?live=${encodeURIComponent(BRIDGE)}`);
    await expect(card(page, 'Hostivít')).toBeVisible();
    return bridge;
}

const card = (page: Page, name: string) => page.locator(`#tree-canvas .person-card[aria-label^="${name}"]`);
const whole = (b: Bridge) => b.asks.filter(a => a.thumb === null).flatMap(a => a.shas);
/** The width of the picture a card shows (0: initials). */
const faceWidth = (page: Page, name: string) => card(page, name).locator('.card-avatar').evaluate(el => el.querySelector('img')?.naturalWidth ?? 0);
const photoOf = (page: Page, refn: string) => page.evaluate((r) => {
    const p = Object.values(window.Strom.DataManager.getData().persons).find(x => x.refn === r);
    return p?.photo ? window.Strom.Images.expandedData([p.photo]).then(l => l[0]) : null;
}, refn);
const openPerson = (page: Page, refn: string) => page.evaluate((r) => {
    window.Strom.UI.showPersonPage(Object.values(window.Strom.DataManager.getData().persons).find(x => x.refn === r)!.id);
}, refn);

test.describe('the photos of a very large tree stay in its research (160 U10)', () => {
    test('cards show small pictures; one opened comes whole and alone; nothing is sent; a restart asks for none again', async ({ page }) => {
        const imgs = await makeImages(page);
        const bridge = await follow(page, imgs);
        for (const name of ['Radomil', 'Lubomíra', 'Hostivít']) await expect.poll(() => faceWidth(page, name)).toBe(8);
        expect(bridge.asks.every(a => a.thumb === 256)).toBe(true);
        // The tree holds no photo: a small picture is only shown.
        for (const r of ['P0001', 'P0002', 'P0012']) expect(await photoOf(page, r)).toBeNull();
        await expect(page.locator('#img-load-chip')).toBeHidden();

        await openPerson(page, 'P0001');
        await page.locator('#person-page-modal button:has(img)').first().click();
        await expect.poll(() => photoOf(page, 'P0001')).toBe(imgs[0].url);
        expect(whole(bridge)).toEqual([imgs[0].sha]);
        await page.evaluate(() => window.Strom.TreeManager.flush());
        expect(bridge.sends).toEqual([]);

        const asked = bridge.asks.length;
        await page.reload();
        for (const name of ['Lubomíra', 'Hostivít']) await expect.poll(() => faceWidth(page, name)).toBe(8);
        await expect.poll(() => faceWidth(page, 'Radomil')).toBe(40);
        expect(bridge.asks.length).toBe(asked);
        expect(bridge.sends).toEqual([]);
    });

    test('without the research: the faces stay, a photo not opened says where it is and comes once connected', async ({ page }) => {
        const imgs = await makeImages(page);
        const bridge = await follow(page, imgs);
        await expect.poll(() => faceWidth(page, 'Lubomíra')).toBe(8);
        bridge.gone = true;
        await openPerson(page, 'P0002');
        await page.locator('#person-page-modal button:has(img)').first().click();
        const says = page.getByText('The photo is in the research; it will appear once connected.');
        // Asked three more times first (IMAGE_RETRY_MS).
        await expect(says.first()).toBeVisible({ timeout: 15_000 });
        // Nothing beside it to say: no empty panel.
        await expect(page.locator('#image-viewer-panel')).toBeHidden();
        expect(await photoOf(page, 'P0002')).toBeNull();
        bridge.gone = false;
        await expect.poll(() => photoOf(page, 'P0002'), { timeout: 20_000 }).toBe(imgs[1].url);
        await expect(says).toHaveCount(0);
        expect(whole(bridge)).toEqual([imgs[1].sha]);
    });

    test.describe('on a fine display', () => {
        test.use({ deviceScaleFactor: 3 });
        test('the portrait on a person\'s page takes the larger preview, never the photo', async ({ page }) => {
            const imgs = await makeImages(page);
            const bridge = await follow(page, imgs, true, true);
            await expect.poll(() => faceWidth(page, 'Radomil')).toBe(187);
            expect(bridge.asks.every(a => a.thumb === 256)).toBe(true);
            await openPerson(page, 'P0001');
            const sharp = page.locator('#person-page-modal .pp-portrait .pp-photo--sharp');
            await expect(sharp).toHaveCount(1);
            const boxes = await page.locator('#person-page-modal .pp-portrait .pp-photo').evaluateAll(all => all.map(x => {
                const r = x.getBoundingClientRect();
                return [r.x, r.y, r.width, r.height, (x as HTMLImageElement).naturalHeight].map(Math.round);
            }));
            expect(boxes[1].slice(0, 4)).toEqual(boxes[0].slice(0, 4));
            expect([boxes[0][4], boxes[1][4]]).toEqual([256, 512]);
            expect(bridge.asks.filter(a => a.thumb === 512)).toEqual([{ shas: [imgs[0].sha], thumb: 512 }]);
            expect(whole(bridge)).toEqual([]);
            expect(await photoOf(page, 'P0001')).toBeNull();
            // Opened, the photo itself takes its place.
            await page.locator('#person-page-modal .pp-portrait').click();
            await expect.poll(() => photoOf(page, 'P0001')).toBe(imgs[0].url);
            expect(bridge.sends).toEqual([]);
        });
    });

    test('Settings save all photos here', async ({ page }) => {
        const imgs = await makeImages(page);
        const bridge = await follow(page, imgs);
        await expect.poll(() => faceWidth(page, 'Radomil')).toBe(8);
        await page.evaluate(() => window.Strom.UI.showSettingsDialog());
        const row = page.locator('#keep-photos-row');
        await expect(row).toBeVisible();
        await row.locator('.settings-name').click();
        for (const [i, r] of ['P0001', 'P0002', 'P0012'].entries()) await expect.poll(() => photoOf(page, r)).toBe(imgs[i].url);
        expect(whole(bridge).sort()).toEqual(imgs.map(i => i.sha).sort());
        await expect(page.locator('#keep-photos-toggle')).toBeChecked();
        // Off again, nothing here is removed.
        await row.locator('.settings-name').click();
        expect(await photoOf(page, 'P0001')).toBe(imgs[0].url);
    });

    test('a research without small pictures: every photo loads, no setting', async ({ page }) => {
        const imgs = await makeImages(page);
        const bridge = await follow(page, imgs, false);
        for (const [i, r] of ['P0001', 'P0002', 'P0012'].entries()) await expect.poll(() => photoOf(page, r)).toBe(imgs[i].url);
        expect(bridge.asks.every(a => a.thumb === null)).toBe(true);
        await page.evaluate(() => window.Strom.UI.showSettingsDialog());
        await expect(page.locator('#keep-photos-row')).toBeHidden();
    });
});
