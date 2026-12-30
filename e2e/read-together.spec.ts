import { test, expect, Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { seedSetting } from './helpers.js';
import { fakeBridge, fakeReadTogether, openResearch, poll, BRIDGE, UUID, FakeReadTogether } from './research-bridge.js';
import { gw, paired, scene, startScene, stopScene, writes as writtenByDevice } from './device-decide';

/**
 * More questions in one reading (spec 212 K2.4–K2.6): the switch in Research for this tree, only with
 * `settings.readTogether`; off by default, written at once, a refusal under the row, a reader it is not tried with
 * said, the link into "How Strom works" (never to a number the help does not have); a paired phone only turns it
 * off. Invented data. PR_SNAPS=<folder>: the row's shots (de, 1440 / 1024 / 390, light and dark).
 */

const row = (page: Page) => page.locator('#research-tree-settings-modal .research-together-row');
const toggle = (page: Page) => page.locator('#research-together-on');
const note = (page: Page) => page.locator('#research-together-note');
const untried = (page: Page) => page.locator('.research-together-untried');
const help = (page: Page) => page.locator('#research-together-help');

async function open(page: Page): Promise<void> {
    await page.evaluate(() => window.Strom.UI.showResearchTreeSettings(window.Strom.TreeManager.getActiveTreeId()!));
    await expect(page.locator('#research-tree-settings-modal')).toBeVisible();
}

async function settings(page: Page, together: FakeReadTogether, opts: { feature?: boolean; lang?: string; dark?: boolean } = {}): Promise<void> {
    if (opts.lang) await seedSetting(page, 'language', opts.lang);
    const accepts = { sync: { auto: 'off' }, sources: true, verified: true };
    await fakeBridge(page, { accepts, features: opts.feature === false ? [] : ['settings.readTogether'], together });
    await openResearch(page);
    if (opts.dark) await page.evaluate(() => window.Strom.SettingsManager.setTheme('dark'));
    await page.evaluate(({ uuid, base, accepts }) => {
        localStorage.setItem(`strom-research-bridge:${uuid}`, JSON.stringify({ base, accepts }));
    }, { uuid: UUID, base: BRIDGE, accepts });
    await poll(page);
    await open(page);
}

test.describe('More questions in one reading', () => {
    test('off by default; on and off written at once and kept with the status; no mark', async ({ page }) => {
        const t = fakeReadTogether(false);
        await settings(page, t);
        await expect(row(page).locator('.settings-name')).toHaveText('More questions in one reading');
        await expect(toggle(page)).not.toBeChecked();
        await expect(untried(page)).toHaveCount(0);
        await expect(page.locator('#research-together-host').locator('.research-ai-badge, .research-open-mark, svg')).toHaveCount(0);
        await row(page).click();
        await expect.poll(() => t.posts).toEqual([{ on: true }]);
        await expect(page.locator('#research-together-host [data-pend]')).toHaveCount(0);
        await expect(toggle(page)).toBeChecked();
        await poll(page);
        await expect(toggle(page)).toBeChecked();
        await row(page).click();
        await expect.poll(() => t.posts).toEqual([{ on: true }, { on: false }]);
        await expect(toggle(page)).not.toBeChecked();
    });

    test('a refusal says why and the switch goes back; an archive takes the row away', async ({ page }) => {
        const t = fakeReadTogether(false);
        t.replies.push({ status: 503, body: { error: 'Busy.', code: 'research.busy' } });
        t.replies.push({ status: 409, body: { error: 'An archive.', code: 'settings.together.archive' } });
        await settings(page, t);
        await row(page).click();
        await expect(note(page)).toHaveText('The research is busy. It will work again shortly.');
        await expect(toggle(page)).not.toBeChecked();
        await row(page).click();
        await expect(row(page)).toHaveCount(0);
        expect(t.posts).toEqual([{ on: true }, { on: true }]);
    });

    test('a reader it is not tried with: said, and it can still be turned on', async ({ page }) => {
        const t = fakeReadTogether(false, false);
        await settings(page, t);
        await expect(untried(page)).toHaveText('Not tried with the reader the research uses now.');
        await row(page).click();
        await expect.poll(() => t.posts).toEqual([{ on: true }]);
        await expect(toggle(page)).toBeChecked();
        await expect(untried(page)).toBeVisible();
    });

    test('an older research: no row', async ({ page }) => {
        await settings(page, fakeReadTogether(true), { feature: false });
        await expect(page.locator('#research-together-host')).toBeHidden();
        await expect(row(page)).toHaveCount(0);
    });

    test('How it works opens the help at the reading\'s rule, switches nothing and gives the keyboard back', async ({ page }) => {
        const t = fakeReadTogether(false);
        await settings(page, t);
        await help(page).click();
        const win = page.locator('#help-overlay');
        await expect(win).toBeVisible();
        // R8.3.8, or R8.3 above it until the pinned help has it; never the "no such number" notice of the first screen.
        await expect(win.locator('.help-rule.is-target[data-rule^="R8.3"]')).toBeInViewport();
        await page.keyboard.press('Escape');
        await expect(win).toHaveCount(0);
        await expect(help(page)).toBeFocused();
        expect(t.posts).toEqual([]);
        await expect(toggle(page)).not.toBeChecked();
    });

    test('layout (de): the row whole at 1440, 1024 and 390, light and dark', async ({ browser }) => {
        const dir = process.env.PR_SNAPS;
        for (const size of [{ w: 1440, h: 900 }, { w: 1024, h: 768 }, { w: 390, h: 844 }]) {
            for (const dark of dir ? [false, true] : [false]) {
                const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h } });
                const page = await ctx.newPage();
                const t = fakeReadTogether(false, false);
                t.replies.push({ status: 503, body: { error: 'Busy.', code: 'research.busy' } });
                await settings(page, t, { lang: 'de', dark });
                await row(page).click();
                await expect(note(page)).toBeVisible();
                await help(page).scrollIntoViewIfNeeded();
                if (dir) {
                    mkdirSync(dir, { recursive: true });
                    await page.screenshot({ path: join(dir, `together-de-${size.w}-${dark ? 'dark' : 'light'}.png`) });
                }
                const over = await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('.research-together, .research-together *'))
                    .filter(e => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline' || e.getBoundingClientRect().right > innerWidth)
                    .map(e => e.className));
                expect(over, `${size.w}`).toEqual([]);
                await ctx.close();
            }
        }
    });
});

test.describe('More questions in one reading: a paired phone', () => {
    test.use({ hasTouch: true, isMobile: true });
    test.beforeEach(startScene);
    test.afterEach(stopScene);

    test('only turns it off; turning on is the computer\'s, said', async ({ page }) => {
        const own = gw.onTunnel;
        const said = { on: true, max: 4, tried: true };
        gw.onTunnel = async (req, device) => {
            if (req.p === 'settings/read-together') {
                scene.writes.push(req);
                said.on = false;
                return { s: 200, body: { readTogether: said } };
            }
            const r = await own(req, device);
            if (req.p !== 'status' || !r) return r;
            const body = r.body as { features: string[] };
            return { ...r, body: { ...body, features: [...body.features, 'settings.readTogether'], readTogether: said } };
        };
        await paired(page, { width: 390, height: 780 });
        await open(page);
        await expect(toggle(page)).toBeChecked();
        await expect(toggle(page)).toBeEnabled();
        await expect(note(page)).toHaveCount(0);
        expect((await row(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
        expect((await help(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await row(page).click();
        await expect.poll(writtenByDevice).toEqual(['settings/read-together {"on":false}']);
        await expect(toggle(page)).not.toBeChecked();
        await expect(toggle(page)).toBeDisabled();
        await expect(note(page)).toHaveText('Switching it on is possible only on the computer with the research.');
    });
});
