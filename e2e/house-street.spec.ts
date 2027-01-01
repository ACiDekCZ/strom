import { test, expect, Page, Locator } from '@playwright/test';
import { openApp, seedTree, SeedPerson } from './helpers.js';

/**
 * The house's portrait from the street (spec 145 T28 §3, §4): on the house's page the street view's links and the
 * steps, ⌘V / Ctrl+V of a picture opens "Use as portrait?" (the snapshot's source and date), Save keeps the view
 * from above as the second picture (toast with Undo); a paste into a field or a tree that cannot change opens
 * nothing; removing the snapshot brings the view from above back; outside Czechia and Slovakia Google alone; the
 * links are only links (nothing asks google.com or mapy.com). "Go through the town's houses" from the town's ⋯
 * without a research: Skip, a paste, Save and next, the summary. At 1440 and 390.
 *
 * Invented data: the Fíšek family of Lomnava čp. 214 ("Hospodářský dvůr Pod Lipovou strání", the view from above
 * as its portrait) and čp. 9 (no portrait), čp. 31 without a point; Hvozdnice čp. 3 with a point in Austria.
 */

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const KEY = 'lomnava|214';
const NINE = 'lomnava|9';
const ABROAD = 'hvozdnice|3';

const PEOPLE: Record<string, SeedPerson> = {
    bohumil: {
        firstName: 'Bohumil', lastName: 'Fíšek', birthPlace: 'Lomnava', birthAddress: 'čp. 214', birthDate: '1821',
        deathPlace: 'Lomnava', deathAddress: 'čp. 214', deathDate: '1889', partners: ['ludmila'],
    },
    ludmila: {
        firstName: 'Ludmila', lastName: 'Fíšková', gender: 'female', birthPlace: 'Lomnava', birthAddress: 'čp. 9', birthDate: '1826',
        deathPlace: 'Lomnava', deathAddress: 'čp. 214', deathDate: '1893', partners: ['bohumil'],
    },
    vojtech: {
        firstName: 'Vojtěch', lastName: 'Fíšek', birthPlace: 'Lomnava', birthAddress: 'čp. 214', birthDate: '1850',
        deathPlace: 'Lomnava', deathAddress: 'čp. 31', deathDate: '1911', parents: ['bohumil', 'ludmila'],
    },
    kristina: {
        firstName: 'Kristina', lastName: 'Fíšková', gender: 'female', birthPlace: 'Lomnava', birthAddress: 'čp. 9', birthDate: '1853',
        deathDate: '1920', parents: ['bohumil', 'ludmila'],
    },
    hynek: { firstName: 'Hynek', lastName: 'Morávek', birthPlace: 'Hvozdnice', birthAddress: 'čp. 3', birthDate: '1840', deathDate: '1900' },
};

/** A small picture as a data URL (the view from above). */
const TOP = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function seed(page: Page): Promise<void> {
    // Not at midnight UTC: the toasts' dates stay on their day.
    await page.clock.setFixedTime(new Date('2027-03-20T10:30:00Z'));
    await openApp(page);
    await seedTree(page, PEOPLE, 'Fíšek', 'vojtech');
    await page.evaluate(async ({ key, nine, abroad, top }) => {
        const S = window.Strom;
        S.DataManager.setHouseUserData(key as never, {
            name: 'Hospodářský dvůr Pod Lipovou strání', location: { lat: 49.6118, lng: 15.2251, how: 'manual' },
            portrait: top, portraitSource: { by: 'user', from: { kind: 'own' }, region: { x: 0, y: 0, w: 1, h: 1 }, view: 'map', credit: 'ČÚZK' },
        } as never, 'čp. 214');
        S.DataManager.setHouseUserData(nine as never, { location: { lat: 49.6125, lng: 15.2262, how: 'manual' } } as never, 'čp. 9');
        S.DataManager.setHouseUserData(abroad as never, { location: { lat: 48.2082, lng: 16.3738, how: 'manual' } } as never, 'čp. 3');
        await S.TreeManager.flush();
        S.UI.dismissUndoToast();
        document.querySelectorAll('.toast, .family-offer').forEach(t => t.remove());
    }, { key: KEY, nine: NINE, abroad: ABROAD, top: TOP });
}

/** Every request to the street views' sites (there must be none: the row only links them). */
function watchStreetRequests(page: Page): string[] {
    const asked: string[] = [];
    page.on('request', r => { if (/^https?:\/\/([^/]*\.)?(google\.com|mapy\.com|mapy\.cz)\//.test(r.url())) asked.push(r.url()); });
    return asked;
}

/** A paste of a picture (a 640 × 400 PNG) on `selector`, as ⌘V of a screen capture gives it. */
async function pasteImage(page: Page, selector: string): Promise<void> {
    await page.evaluate(async (sel) => {
        const c = document.createElement('canvas');
        c.width = 640; c.height = 400;
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = '#6b8f71'; ctx.fillRect(0, 0, 640, 400);
        ctx.fillStyle = '#d8c3a5'; ctx.fillRect(180, 120, 280, 200);
        const blob = await new Promise<Blob>(r => c.toBlob(b => r(b!), 'image/png'));
        const dt = new DataTransfer();
        dt.items.add(new File([blob], 'image.png', { type: 'image/png' }));
        const target = document.querySelector(sel) ?? document.body;
        target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, selector);
}

const page_ = (page: Page): Locator => page.locator('#house-page-modal');
const editor = (page: Page): Locator => page.locator('.pe-overlay');
const portraitOf = (page: Page, key = KEY) => page.evaluate(k => {
    const u = window.Strom.DataManager.getData().houses?.[k] as { portrait?: string; portraitSource?: Record<string, unknown>; topView?: string } | undefined;
    return { portrait: u?.portrait ?? null, source: u?.portraitSource ?? null, top: u?.topView ?? null };
}, key);

async function openHousePage(page: Page, key = KEY): Promise<Locator> {
    await page.evaluate(k => window.Strom.UI.openHousePage(k), key);
    await expect(page_(page)).toBeVisible();
    return page_(page);
}

async function noSideScroll(page: Page): Promise<void> {
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(over).toBeLessThanOrEqual(0);
}

for (const size of [DESKTOP, PHONE]) {
    const phone = size === PHONE;
    test.describe(`the portrait from the street at ${size.width}`, () => {
        test.use({ viewport: size });

        test('the row and steps, ⌘V → "Use as portrait?" → Save keeps the view from above; Undo; Remove brings it back', async ({ page }) => {
            const asked = watchStreetRequests(page);
            await seed(page);
            const win = await openHousePage(page);
            const row = win.locator('.hps');
            await expect(row.locator('.hps-links a')).toHaveText(['Mapy.com ↗', 'Google ↗']);
            await expect(row.locator('.hps-steps')).toBeVisible();
            await pasteImage(page, '#house-page-modal .pp-body');
            const ed = editor(page);
            await expect(ed.locator('#pe-title')).toHaveText('Use as portrait?');
            await expect(ed.locator('.pe-keep-top')).toHaveText('The view from above stays as the house’s second picture.');
            await expect(ed.locator('.pe-src-seg [data-src]')).toHaveText(['Google', 'Mapy.com', 'Other']);
            await expect(ed.locator('.pe-src-seg [aria-pressed="true"]')).toHaveText('Google');
            const save = ed.locator('.pe-primary');
            await expect(save).toHaveText('Save');
            if (phone) {
                // Source and Date side by side, Save without scrolling.
                await expect(ed.locator('.pe-date .pe-hint')).toBeHidden();
                const src = await ed.locator('.pe-src').boundingBox();
                const date = await ed.locator('.pe-date').boundingBox();
                expect(Math.abs(src!.y - date!.y)).toBeLessThan(4);
                expect(date!.x).toBeGreaterThan(src!.x + src!.width - 1);
                const b = await save.boundingBox();
                expect(b!.y + b!.height).toBeLessThanOrEqual(size.height);
                await noSideScroll(page);
            }
            // A date in another form: the error, nothing saved.
            const date = ed.locator('#pe-date-in');
            await date.fill('June 2023');
            await save.click();
            await expect(ed.locator('.pe-date .pe-hint.is-err')).toHaveText('Date as a year (2023) or month and year (6/2023).');
            await expect(date).toBeFocused();
            // The editor's keys stay out of the field; Other asks for its name.
            await ed.locator('.pe-src-seg [data-src="other"]').click();
            await expect(ed.locator('.pe-src-other')).toBeFocused();
            await ed.locator('.pe-src-seg [data-src="mapy"]').click();
            await expect(ed.locator('.pe-src-other')).toBeHidden();
            await date.fill('6/2023');
            await date.press('Enter');
            await expect(ed).toHaveCount(0);
            const after = await portraitOf(page);
            expect(after.source).toMatchObject({ view: 'street', private: true, credit: 'Mapy.com', taken: '2023-06', from: { kind: 'own' } });
            expect(String(after.source?.source)).toMatch(/^https:\/\/mapy\.com\//);
            expect(after.top).toBe(TOP);
            const undo = page.locator('.undo-toast, .toast').filter({ hasText: 'Street snapshot saved as the house portrait.' });
            await expect(undo).toBeVisible();
            // The view from above beside the snapshot (§1).
            await expect(win.locator('.hps-top-h')).toHaveText('View from above');
            await undo.getByRole('button', { name: 'Undo' }).click();
            await expect.poll(async () => (await portraitOf(page)).source?.view).toBe('map');
            // Again, then Remove: the view from above comes back as the portrait (O3).
            await pasteImage(page, '#house-page-modal .pp-body');
            await ed.locator('.pe-primary').click();
            await expect.poll(async () => (await portraitOf(page)).source?.view).toBe('street');
            await page.evaluate(k => window.Strom.UI.removeHousePortrait(k as never), KEY);
            const back = await portraitOf(page);
            expect(back.source?.view).toBe('map');
            expect(back.portrait).toBe(TOP);
            expect(asked).toEqual([]);
        });

        test('a paste into a field, in a tree that cannot change, or of no picture opens nothing; abroad Google alone', async ({ page }) => {
            await seed(page);
            const win = await openHousePage(page);
            await win.locator('.hp-name-edit').click();
            await expect(win.locator('.hp-name-input')).toBeFocused();
            await pasteImage(page, '#house-page-modal .hp-name-input');
            await expect(editor(page)).toHaveCount(0);
            await page.keyboard.press('Escape');
            // No picture on the clipboard: nothing, no toast.
            await page.evaluate(() => {
                const dt = new DataTransfer();
                dt.setData('text/plain', 'Lomnava');
                document.querySelector('#house-page-modal .pp-body')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
            });
            await expect(editor(page)).toHaveCount(0);
            await expect(page.locator('.toast')).toHaveCount(0);
            await page.evaluate(() => window.Strom.UI.closeHousePage());
            const abroad = await openHousePage(page, ABROAD);
            await expect(abroad.locator('.hps-links a')).toHaveText(['Google ↗']);
            await page.evaluate(() => window.Strom.UI.closeHousePage());
            // A tree followed live (spec 145 T38): the links and the way out, a paste nothing.
            await page.evaluate(() => { const dm = window.Strom.DataManager; dm.setLiveTree(dm.getCurrentTreeId()); });
            const ro = await openHousePage(page);
            await expect(ro.locator('.hps-links a')).toHaveText(['Mapy.com ↗', 'Google ↗']);
            await expect(ro.locator('[data-hp-act="street-paste"], .hps-steps')).toHaveCount(0);
            await expect(ro.locator('.hps-followed')).toContainText('A snapshot can be pasted after following ends.');
            if (phone) await noSideScroll(page);
            await pasteImage(page, '#house-page-modal .pp-body');
            await expect(editor(page)).toHaveCount(0);
            // Followed by the seed alone: the app's own end is stood in for.
            await page.evaluate(() => { (window.Strom.UI as unknown as { stopLiveFollow(): void }).stopLiveFollow = () => window.Strom.DataManager.setLiveTree(null); });
            await ro.locator('.hps-followed').getByRole('button', { name: 'End following' }).click();
            await expect(ro.locator('[data-hp-act="street-paste"]')).toBeVisible();
            await expect(ro.locator('.hps-followed')).toHaveCount(0);
            // Pasted right after the end and saved: the snapshot is the portrait (0101).
            const was = await portraitOf(page);
            await pasteImage(page, '#house-page-modal .pp-body');
            await expect(editor(page).locator('#pe-title')).toHaveText('Use as portrait?');
            await editor(page).locator('.pe-primary').click();
            await expect(editor(page)).toHaveCount(0);
            const now = await portraitOf(page);
            expect(now.source).toMatchObject({ by: 'user', view: 'street', private: true });
            expect(now.portrait).not.toBe(was.portrait);
            await expect(ro.locator('[data-hp-act="street-paste"]')).toBeVisible();
            // A locked tree: the links alone.
            await page.evaluate(() => { const S = window.Strom; S.UI.toggleTreeLock(S.TreeManager.getActiveTreeId()!); (S.UI as unknown as { refreshHousePage(): void }).refreshHousePage(); });
            await expect(ro.locator('.hps-links a')).toHaveCount(2);
            await expect(ro.locator('[data-hp-act="street-paste"], .hps-followed')).toHaveCount(0);
        });

        test('Go through the town\'s houses: without a research, Skip, a paste, Save and next, the summary', async ({ page }) => {
            const asked = watchStreetRequests(page);
            await seed(page);
            await page.evaluate(() => window.Strom.UI.showHousesWindow({}));
            const more = page.locator('#houses-modal .house-town[data-town="lomnava"] .house-town-more');
            await more.click();
            // By its text: on a phone the town's ⋯ also holds the House gallery (spec 145 T29).
            const item = page.locator('.houses-menu .context-menu-item').filter({ hasText: 'Go through the town’s houses' });
            await expect(item).toHaveText('Go through the town’s houses (2)');
            await expect(item).toHaveAttribute('title', 'Lomnava · 2 houses without a street photo');
            await item.click();
            const ed = editor(page);
            await expect(ed.locator('#pe-title')).toHaveText('Go through the town’s houses');
            await expect(ed.locator('.pe-who')).toHaveText('· Lomnava');
            await expect(ed.locator('.pe-count')).toHaveText('1 of 2');
            await expect(ed.locator('.pe-dialog')).toHaveClass(/is-empty/);
            await expect(ed.locator('.pe-empty')).toBeVisible();
            await expect(ed.locator('.pe-primary')).toHaveText('Save and next');
            await expect(ed.locator('.pe-primary')).toBeDisabled();
            await expect(ed.locator('.pe-walk-street .hps-steps')).toBeVisible();
            const first = await ed.locator('.pe-walk-n').textContent();
            if (phone) await noSideScroll(page);
            await ed.locator('.pe-skip').click();
            await expect(ed.locator('.pe-count')).toHaveText('2 of 2');
            const second = await ed.locator('.pe-walk-n').textContent();
            expect(second).not.toBe(first);
            await pasteImage(page, 'body');
            await expect(ed.locator('.pe-dialog')).not.toHaveClass(/is-empty/);
            await expect(ed.locator('.pe-primary')).toBeEnabled();
            await expect(ed.locator('.pe-walk-street .hps-how')).toHaveCount(1);
            await expect(ed.locator('.pe-src-seg [data-src]')).toHaveText(['Google', 'Mapy.com', 'Other']);
            // After the paste the keys say Enter saves, not the editor's "Enter Done".
            if (!phone) await expect(ed.locator('.pe-keys')).toHaveText(/Enter Save$/);
            if (phone) await noSideScroll(page);
            await ed.locator('.pe-primary').click();
            const done = page.locator('.pe-dialog.is-done');
            await expect(done.locator('.pe-done-h')).toHaveText('All houses gone through');
            await expect(done.locator('.pe-done p').first()).toHaveText('Saved 1, skipped 1.');
            await expect(done.locator('.pe-done-m')).toHaveCount(1);
            // The summary reads in the theme's colours (on a phone too, not the dark stage's light text on the
            // light summary), and Close is the editor's primary button, not the browser's own.
            const look = await done.evaluate((d) => {
                const rgb = (c: string): number[] => (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
                const lum = (c: string): number => {
                    const [r, g, b] = rgb(c).map(v => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
                    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
                };
                const contrast = (a: string, b: string): number => {
                    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
                    return (hi! + 0.05) / (lo! + 0.05);
                };
                const area = d.querySelector('.pe-done')!;
                const bg = getComputedStyle(area).backgroundColor;
                const probe = document.createElement('span');
                probe.style.background = 'var(--primary)';
                d.append(probe);
                const primary = getComputedStyle(probe).backgroundColor;
                probe.remove();
                return {
                    title: contrast(getComputedStyle(d.querySelector('.pe-done-h')!).color, bg),
                    text: contrast(getComputedStyle(d.querySelector('.pe-done p')!).color, bg),
                    close: getComputedStyle(d.querySelector('.pe-done-close')!).backgroundColor === primary,
                };
            });
            expect(look.title).toBeGreaterThan(4.5);
            expect(look.text).toBeGreaterThan(4.5);
            expect(look.close).toBe(true);
            if (phone) await noSideScroll(page);
            await done.locator('.pe-done-close').click();
            await expect(page.locator('.pe-overlay')).toHaveCount(0);
            const saved = second?.includes('214') ? KEY : NINE;
            expect((await portraitOf(page, saved)).source).toMatchObject({ view: 'street', credit: 'Google Street View' });
            // The town's ⋯ counts one house now.
            await more.click();
            await expect(page.locator('.houses-menu .context-menu-item').filter({ hasText: 'Go through the town’s houses' })).toHaveText('Go through the town’s houses (1)');
            expect(asked).toEqual([]);
        });
    });
}
