import { test, expect, devices, Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { webkit } from 'playwright';
import { openApp, card, controlCardComesBack, seedTree, SeedPerson } from './helpers.js';
import { expectFits, phoneScreens, sampleTree } from './mobile-screens.js';
import { poll, openResearchMenu, researchGed, HEAD, UUID, BRIDGE, dropFile, block } from './research-bridge.js';
import * as D from './device-decide.js';
import { acceptOnPhone, startPhoneHandover } from './device-handover.js';

/**
 * An iPhone, an iPad and desktop Safari (WebKit; an Android phone in
 * mobile-android.spec.ts): the main screens fit, a card
 * opens its sheet, the minimap shows where there is room and moves the view,
 * the prompt of a new version fits the screen, and Safari says it cannot reach
 * the research on this computer; an iPhone of the home network decides a
 * conflict and a hypothesis through the device gateway in two steps (spec 174
 * U4 §8). WebKit runs where it is installed (`npx
 * playwright install webkit`); CI installs Chromium only, so there it skips.
 */

const hasWebkit = (() => { try { return existsSync(webkit.executablePath()); } catch { return false; } })();
test.skip(!hasWebkit, 'WebKit is not installed here');
test.use({ browserName: 'webkit' });

/** A device's screen and touch, the browser being this file's (WebKit). */
function screenOf(name: string) {
    const { defaultBrowserType: _browser, ...screen } = devices[name];
    return screen;
}

test.describe('iPhone (WebKit)', () => {
    test.use(screenOf('iPhone 14'));
    test('the main screens fit; a card opens its sheet; no minimap; the new-version prompt fits', async ({ page }) => {
        await phoneScreens(page);
    });
});

test.describe('iPhone 13 (WebKit): the search of the tree by touch (spec 165 §6)', () => {
    test.use(screenOf('iPhone 13'));
    // Invented family: the Hroteks of Brodec, millers on the Talva.
    const MILLERS: Record<string, SeedPerson> = {
        vavrinec: { firstName: 'Vavřinec', lastName: 'Hrotek', birthDate: '1801', deathDate: '1866', partners: ['ludmila'],
            story: { title: 'Mlýn na Talvě a jeho dlouhá historie od roku 1700 až do zániku mlýnského kola', text: 'Vavřinec převzal mlýn po otci a byl mlynářem čtyřicet let.' } },
        ludmila: { firstName: 'Ludmila', lastName: 'Hrotková', gender: 'female', birthDate: '1805', deathDate: '1870', partners: ['vavrinec'], notes: 'Dcera mlynáře z Talvína.' },
        bohumil: { firstName: 'Bohumil', lastName: 'Mlynárek', birthDate: '1830', deathDate: '1899', parents: ['vavrinec', 'ludmila'] },
        jachym: { firstName: 'Jáchym', lastName: 'Hrotek', birthDate: '1833', deathDate: '1901', parents: ['vavrinec', 'ludmila'], notes: 'Syn mlynáře, odešel do Kvělína.' },
        dorota: { firstName: 'Dorota', lastName: 'Hrotková', gender: 'female', birthDate: '1836', deathDate: '1910', parents: ['vavrinec', 'ludmila'], notes: 'Provdaná za mlynáře v Olšinkách.' },
        kristof: { firstName: 'Kryštof', lastName: 'Hrotek', birthDate: '1839', deathDate: '1915', parents: ['vavrinec', 'ludmila'], notes: 'Pomocník mlynáře, pak tesař.' },
    };
    const picker = (page: Page) => page.locator('#toolbar-search-picker');
    async function search(page: Page): Promise<void> {
        await openApp(page);
        await seedTree(page, MILLERS, 'Hrotek');
        const open = page.locator('#search-open-btn');
        if (await open.isVisible()) await open.tap();
        await picker(page).locator('.person-picker-input').fill('mlynar');
        await expect(picker(page).locator('.person-picker-all')).toBeVisible();
    }

    // A cancelled pointerdown made WebKit drop the tap's click: these did nothing on an iPhone (beta 3).
    test('a tap chooses a type chip and a scope segment, and opens "All results"', async ({ page }) => {
        await search(page);
        const chip = picker(page).locator('.person-picker-types [data-type="story"]');
        await chip.tap();
        await expect(chip).toHaveAttribute('aria-checked', 'true');
        await expect(picker(page).locator('.person-picker-group')).toHaveText(['Stories · 1']);
        await picker(page).locator('.person-picker-types [data-type="all"]').tap();
        await expect(picker(page).locator('.person-picker-types [data-type="all"]')).toHaveAttribute('aria-checked', 'true');
        const seg = picker(page).locator('[data-scope]:not([hidden])').nth(1);
        await seg.tap();
        await expect(seg).toHaveAttribute('aria-checked', 'true');
        await picker(page).locator('[data-scope="tree"]').tap();
        await picker(page).locator('.person-picker-all').tap();
        await expect(page.locator('#ft-results-modal .person-picker-group[data-group="note"]')).toHaveText('Notes · 4');
    });

    test('a story with a long title: the owner\'s name whole, the title cut with "…" in the row', async ({ page }) => {
        await search(page);
        const story = picker(page).locator('.person-picker-hit[data-hit^="story|"]');
        const m = await story.evaluate((row) => {
            const nm = row.querySelector<HTMLElement>('.person-picker-nm')!;
            const t = row.querySelector<HTMLElement>('.person-picker-name > .birth-year')!;
            return { nm: nm.scrollWidth - nm.clientWidth, cut: t.scrollWidth > t.clientWidth, row: row.scrollWidth - row.clientWidth };
        });
        expect(m).toEqual({ nm: 0, cut: true, row: 0 });
    });

    test('a tap on "Show all (4)" of a group opens the panel with that type', async ({ page }) => {
        await search(page);
        const more = picker(page).locator('.person-picker-more[data-type="note"]');
        await more.scrollIntoViewIfNeeded();
        await more.tap();
        await expect(page.locator('#ft-results-modal .person-picker-group')).toHaveText(['Notes · 4']);
    });
});

test.describe('iPad (WebKit)', () => {
    test.use(screenOf('iPad (gen 7) landscape'));
    test('the minimap shows when zoomed in and a tap in it moves the view', async ({ page }) => {
        await sampleTree(page);
        for (let i = 0; i < 4; i++) await page.evaluate(() => window.Strom.ZoomPan.zoomIn());
        await expect(page.locator('#minimap-panel')).toBeVisible();
        const before = await page.evaluate(() => JSON.stringify(window.Strom.ZoomPan.getTransform()));
        const mm = (await page.locator('#minimap-canvas').boundingBox())!;
        await page.mouse.click(mm.x + mm.width * 0.85, mm.y + mm.height * 0.85);
        await expect.poll(() => page.evaluate(() => JSON.stringify(window.Strom.ZoomPan.getTransform()))).not.toBe(before);
        await expectFits(page, 'tablet with the minimap');
    });
});

test.describe('Safari on a computer (WebKit)', () => {
    // Safari's own user agent (the project's is Chrome's).
    test.use({ ...screenOf('Desktop Safari'), viewport: { width: 1280, height: 850 } });
    test('a research tree: Safari says it cannot reach the research on this computer, and offers the file', async ({ page }) => {
        await openApp(page);
        await dropFile(page, 'tree-strom.ged', researchGed(HEAD));
        await expect(card(page, 'Jan')).toBeVisible();
        await page.evaluate(({ uuid, base }) => localStorage.setItem(`strom-research-bridge:${uuid}`,
            JSON.stringify({ base, accepts: { sync: { auto: 'write' }, sources: true, verified: true } })), { uuid: UUID, base: BRIDGE });
        // No bridge answers (Safari blocks the page from 127.0.0.1; here nothing listens there).
        await poll(page);
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'safari');
        await expect(block(page)).toContainText("Safari can't reach the research");
        await expect(block(page)).toContainText('open the tree in Chrome, Edge or Firefox');
        await expect(block(page).locator('[data-action="downloadGedcom"]')).toBeVisible();
    });
    // B17-1: Safari reported the shown minimap inside the hidden card as hidden.
    test('with the zoom buttons off the minimap and its card come back after the tree fitted', async ({ page }) => {
        await controlCardComesBack(page);
    });
});

test.describe('iPhone (WebKit) paired with the research\'s gateway: a result of a handed-over task (spec 201 §5)', () => {
    test.use({ ...screenOf('iPhone 14'), viewport: { width: 390, height: 844 }, locale: 'en-US', timezoneId: 'UTC' });

    test('the file by blocks, the overview, the agent after a question, written and undone', async ({ page }) => {
        const run = await startPhoneHandover(page);
        try { await acceptOnPhone(page, run); } finally { await run.gw.close(); }
    });
});

test.describe('iPhone (WebKit) paired with the research\'s gateway: decided in two steps (spec 174 U4 §8)', () => {
    test.use({ ...screenOf('iPhone 14'), locale: 'en-US' });
    test.beforeEach(D.startScene);
    test.afterEach(D.stopScene);
    const REASON = 'Matrika Mlýnků jmenuje Bonifáce.';

    test('a child\'s parents kept with a reason, the hypothesis\'s proposal accepted with a reason; nothing sideways', async ({ page }) => {
        await D.paired(page, { width: 390, height: 664 });
        await D.openKnows(page);
        const c = D.cardOf(page, 'X0016');
        await c.scrollIntoViewIfNeeded();
        // Picking a side redraws the card: the dialog stays where it was (Safari scrolled it by the card's height).
        const place = () => page.evaluate(() => document.querySelector('#person-research-modal .modal-content')!.scrollTop);
        const before = await place();
        await D.sideOf(page, 'X0016', 'user').locator('.prc-choice').check();
        expect(await place()).toBe(before);
        expect(D.writes()).toEqual([]);
        const reason = c.locator('textarea[data-reason]');
        // 16 px: Safari does not zoom the page on focus.
        expect(parseFloat(await reason.evaluate(el => getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
        await reason.fill(REASON);
        // The foot (the reason and Send) stays in sight while the dialog scrolls (sticky at its bottom).
        await expect(c.locator('[data-send]')).toBeInViewport();
        await D.noSideways(page);
        await c.locator('[data-send]').tap();
        await expect(c).toHaveAttribute('data-state', 'kept');
        expect(D.writes()).toEqual([`device/conflict/X0016 ${JSON.stringify({ take: 'user', reasoning: REASON })}`]);
        await expect.poll(() => D.linkHead(page)).toBe(D.HEADS[0]);

        const h = D.hypoCard(page);
        await h.locator('input[data-hypo-choice][value="proposed"]').scrollIntoViewIfNeeded();
        const hypoBefore = await place();
        await h.locator('input[data-hypo-choice][value="proposed"]').check();
        expect(await place()).toBe(hypoBefore);
        await h.locator('textarea[data-reason]').fill(REASON);
        await h.locator('[data-send]').tap();
        await expect.poll(() => D.writes()).toEqual([
            `device/conflict/X0016 ${JSON.stringify({ take: 'user', reasoning: REASON })}`,
            `device/hypothesis/H0031 ${JSON.stringify({ proposed: true, decision: REASON })}`,
        ]);
        await D.noSideways(page);
    });
});
