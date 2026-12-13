import { test, expect, Page } from '@playwright/test';
import { GED, directionWrites, followManaged, openOverview, overview, type ManagedBridge } from './live-directions-bridge.js';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Suggested directions everywhere (spec 183 §7–§8): the bridge stops
 * answering (the last state "as of", every action held, no Create all, the
 * closed ones a count), a phone's sheet (Create and ⋯ with Edit and
 * create…, Close the suggestion, Show in tree), the overview's own window
 * (the main window writes), and the UI check: de at 1440, 1024 and 390,
 * light and dark, with long names, the closed ones and Create all… unfolded,
 * nothing wider than its box and nothing over anything else. Invented data
 * only (the Fíškovi of Smrkov, the Lhotákovi of Lhota).
 */

const GED_WIDE = GED.replace('0 @F0001@ FAM', [
    '0 @P0060@ INDI', '1 NAME Bohuslava Terezie /Lhotáková-Šťovíčková/', '1 SEX F', '1 BIRT', '2 DATE 1812', '1 REFN P0060',
    '0 @F0001@ FAM',
].join('\n'));

const FEATURES = ['directions.suggest'];
const SUGGEST = {
    at: '2026-12-13T10:00:00Z', head: 'h1', rev: 'r1', closed: 1, againDays: 30,
    items: [
        { id: 'S-A-P0050', type: 'ends', person: 'P0050', direction: 'ancestors',
            why: { ends: 4, gens: [3, 4] }, people: ['P0001', 'P0002', 'P0099'], estimate: { tasks: 6 } },
        { id: 'S-A-P0060', type: 'ends', person: 'P0060', direction: 'ancestors', name: 'Vorfahren: Bohuslava Lhotáková-Š.',
            why: { ends: 12, gens: [5, 9] }, people: ['P0060'], estimate: { tasks: 23 } },
    ],
};
const CLOSED = [{ id: 'S-A-P0002', type: 'ends', person: 'P0002', direction: 'ancestors', why: { ends: 3, gens: [2, 3] },
    closedAt: '2026-11-02T10:00:00Z' }];

/**
 * N1 of 1213-app-185-183: a range of generations ("5–9") on one line, and the dot after a part never on a line of its
 * own (the part ends on the line of its last word).
 */
async function rangesAndDotsHold(page: Page, what: string): Promise<void> {
    const bad = await page.evaluate(() => {
        const out: string[] = [];
        const lineTops = (r: Range): number[] => [...new Set([...r.getClientRects()].filter(x => x.width > 0).map(x => Math.round(x.top)))];
        for (const part of document.querySelectorAll<HTMLElement>('#research-overview .research-suggest .research-direction__meta > *')) {
            const texts: Text[] = [];
            const walk = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
            for (let n = walk.nextNode(); n; n = walk.nextNode()) if (!n.parentElement?.closest('.research-directions__sr') && n.textContent!.trim()) texts.push(n as Text);
            for (const t of texts) {
                const m = /\d+\u2060?–\u2060?\d+/.exec(t.data);
                if (!m) continue;
                const r = document.createRange();
                r.setStart(t, m.index);
                r.setEnd(t, m.index + m[0].length);
                if (lineTops(r).length > 1) out.push(`range broken: ${t.data}`);
            }
            if (!part.nextElementSibling || !texts.length) continue;
            const last = texts[texts.length - 1];
            const r = document.createRange();
            r.setStart(last, last.data.trimEnd().length - 1);
            r.setEnd(last, last.data.trimEnd().length);
            const end = r.getBoundingClientRect().bottom;
            if (part.getBoundingClientRect().bottom - end > 4) out.push(`dot alone after: ${part.textContent}`);
        }
        return out;
    });
    expect(bad, what).toEqual([]);
}

const toggle = (page: Page) => overview(page).locator('[data-suggest="toggle"]');
const suggestion = (page: Page, id: string) => overview(page).locator(`.research-suggest[data-suggestion="${id}"]`);

const follow = (page: Page, size: { width: number; height: number }, more: { fastReconnect?: boolean } = {}): Promise<ManagedBridge> =>
    followManaged(page, { size, ged: GED_WIDE, features: FEATURES, suggest: SUGGEST, suggestClosed: CLOSED, ...more });

async function unfold(page: Page): Promise<void> {
    await toggle(page).click();
    await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true');
}

/** The phone strip opens the sheet. */
async function openSheet(page: Page): Promise<void> {
    await page.locator('#live-panel .live-panel-toggle').click();
    await expect(overview(page)).toHaveClass(/research-overview--sheet/);
}

/**
 * Inside `root`: nothing reaches past the window's right edge or scrolls sideways, and no two pieces of a
 * suggestion's row, the foot, a closed row or an item of Create all… lie over each other.
 */
async function nothingOverflowsOrOverlaps(page: Page, root: string, what: string): Promise<void> {
    const out = await page.evaluate((rootSel) => {
        const host = document.querySelector<HTMLElement>(rootSel)!;
        const w = window.innerWidth;
        const visible = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
        const all = [...host.querySelectorAll<HTMLElement>('*')].filter(visible);
        const wide = all.filter(e => e.getBoundingClientRect().right > w + 1 && getComputedStyle(e).position !== 'fixed')
            .map(e => `${e.className || e.tagName}:${Math.round(e.getBoundingClientRect().right)}`);
        const scrolls = [host, ...all].filter(e => e.scrollWidth > e.clientWidth + 1 && /(auto|scroll)/.test(getComputedStyle(e).overflowX) === false
            && getComputedStyle(e).overflowX !== 'hidden' && e.clientWidth > 0)
            .map(e => `${e.className || e.tagName}:${e.scrollWidth}>${e.clientWidth}`);
        // The pieces of each row: its buttons and the texts outside them (each line box of an inline text).
        const overlaps: string[] = [];
        const rows = host.querySelectorAll('.research-suggest, .research-suggest__foot, .research-suggest__closed-row, .suggest-bulk__item, .research-suggest__toggle');
        rows.forEach(row => {
            const atoms = [...row.querySelectorAll<HTMLElement>('button, a, .research-direction__icon, .research-direction__name, .live-person-link, .research-offline__years, .research-suggest__why, .research-suggest__estimate, .research-suggest__closed-at, .suggest-bulk__name, .suggest-bulk__person, .suggest-bulk__why, .research-suggest__closed')]
                .filter(visible).filter((e, _i, list) => !list.some(o => o !== e && o.contains(e)));
            const boxes = atoms.map(e => ({ e, rects: [...e.getClientRects()].filter(r => r.width > 0 && r.height > 0) }));
            for (let i = 0; i < boxes.length; i++) {
                for (let j = i + 1; j < boxes.length; j++) {
                    const hit = boxes[i].rects.some(a => boxes[j].rects.some(b =>
                        Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1));
                    if (hit) overlaps.push(`${boxes[i].e.className || boxes[i].e.tagName} × ${boxes[j].e.className || boxes[j].e.tagName}`);
                }
            }
        });
        return { wide: wide.slice(0, 5), scrolls: scrolls.slice(0, 5), overlaps: overlaps.slice(0, 5), doc: document.documentElement.scrollWidth - w };
    }, root);
    expect(out.wide, `${what}: wider than the window`).toEqual([]);
    expect(out.scrolls, `${what}: wider than its box`).toEqual([]);
    expect(out.overlaps, `${what}: over each other`).toEqual([]);
    expect(out.doc, `${what}: the page scrolls sideways`).toBeLessThanOrEqual(1);
}

/** The relative luminance contrast of an element's text against the overview's background. */
function contrastOf(page: Page, sel: string): Promise<number> {
    return page.evaluate((s) => {
        const lum = (c: string): number => {
            const m = c.match(/[\d.]+/g)!.map(Number);
            const [r, g, b] = m.slice(0, 3).map(v => {
                const x = v / 255;
                return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const e = document.querySelector<HTMLElement>(`#research-overview ${s}`)!;
        const bg = getComputedStyle(document.getElementById('research-overview')!).backgroundColor;
        const a = lum(getComputedStyle(e).color);
        const b = lum(bg);
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    }, sel);
}

/** The UI check's screenshots go to the work package's folder (absent folder: made). */
const SHOTS = join(homedir(), 'Projects/strom-dirigent/prace/1213-app-185-183/snimky');

test.describe('suggested directions everywhere', () => {
    test('1440 the bridge stops answering: the last suggestions "as of", every action held, no Create all, the closed ones a count', async ({ page }) => {
        const b = await follow(page, { width: 1440, height: 900 }, { fastReconnect: true });
        await openOverview(page);
        await unfold(page);
        await expect(overview(page).locator('[data-suggest="all"]')).toBeVisible();
        await expect(overview(page).locator('.research-suggest__asof')).toHaveCount(0);
        b.down = true;
        await expect(overview(page).locator('.research-directions--managed .research-directions__note.is-warn')).toBeVisible({ timeout: 10000 });
        // The last state stays, said as of when the research gave it.
        await expect(overview(page).locator('.research-suggest__list [role="listitem"]')).toHaveCount(2);
        await expect(overview(page).locator('.research-suggest__asof')).toHaveText(/^as of /);
        const create = suggestion(page, 'S-A-P0050').locator('.research-suggest__create');
        await expect(create).toHaveAttribute('aria-disabled', 'true');
        await create.click({ force: true });
        for (const sel of ['.research-suggest__edit', '.research-suggest__close']) {
            const btn = suggestion(page, 'S-A-P0050').locator(sel);
            await expect(btn).toHaveAttribute('aria-disabled', 'true');
            await btn.click({ force: true });
        }
        await expect(page.locator('#direction-form-modal')).toHaveCount(0);
        await expect(overview(page).locator('[data-suggest="all"]')).toHaveCount(0);
        await expect(overview(page).locator('.research-suggest__closed.is-count')).toHaveText(/Closed \(1\)/);
        await expect(overview(page).locator('[data-suggest="closed"]')).toHaveCount(0);
        expect(directionWrites(b)).toEqual([]);
        // No mark on any of them.
        await expect(overview(page).locator('.research-suggest__list .research-open-mark, .research-suggest__list .research-ai-badge')).toHaveCount(0);
    });

    test('390 a narrow window with the bridge: Create and ⋯ (no ✕, no Edit); the sheet: Edit and create…, Close the suggestion, Show in tree', async ({ page }) => {
        const b = await follow(page, { width: 390, height: 844 });
        await openSheet(page);
        await unfold(page);
        const row = suggestion(page, 'S-A-P0050');
        await expect(row.locator('.research-suggest__create')).toBeVisible();
        await expect(row.locator('.research-suggest__edit')).toHaveCount(0);
        await expect(row.locator('.research-suggest__close')).toHaveCount(0);
        const more = row.locator('.research-suggest__more');
        await expect(more).toHaveAttribute('aria-label', 'Actions of the suggestion Ancestors: Marie Fíšková');
        await expect(more).toHaveAttribute('aria-haspopup', 'menu');
        const box = (await more.boundingBox())!;
        expect(Math.round(box.width)).toBeGreaterThanOrEqual(44);
        expect(Math.round(box.height)).toBeGreaterThanOrEqual(44);
        await more.click();
        const sheet = page.locator('.research-suggest-sheet');
        await expect(sheet.locator('.bottom-sheet-menu-title')).toContainText('Ancestors: Marie Fíšková');
        await expect(sheet.locator('.bottom-sheet-item .bottom-sheet-label')).toHaveText(['Edit and create…', 'Close the suggestion', 'Show in tree']);
        await sheet.locator('#suggest-sheet-close').click();
        await expect.poll(() => directionWrites(b).map(w => [w.path, w.body])).toEqual([['directions/suggest/S-A-P0050', { do: 'close' }]]);
        await expect(row).toHaveCount(0);
        await expect(toggle(page)).toHaveText(/Suggested directions \(1\)/);
        // Show in tree: the person in the tree, the sheet gone.
        await suggestion(page, 'S-A-P0060').locator('.research-suggest__more').click();
        await page.locator('.research-suggest-sheet #suggest-sheet-show').click();
        await expect(page.locator('.research-suggest-sheet')).toHaveCount(0);
        expect(directionWrites(b)).toHaveLength(1);
    });

    test('the overview\'s own window: unfolded there, Create is written by the main window and the suggestion leaves the window', async ({ page }) => {
        const b = await follow(page, { width: 1440, height: 900 });
        await page.locator('#view-window-btn').click();
        const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('#view-window-menu [data-view="overview"]').click()]);
        await popup.waitForLoadState('domcontentloaded');
        const ov = popup.locator('#research-overview.research-overview--window');
        await expect(ov).toBeVisible();
        await ov.locator('[data-suggest="toggle"]').click();
        await expect(ov.locator('[data-suggest="toggle"]')).toHaveAttribute('aria-expanded', 'true');
        await expect(ov.locator('.research-suggest__list [role="listitem"]')).toHaveCount(2);
        await ov.locator('.research-suggest[data-suggestion="S-A-P0050"] .research-suggest__create').click();
        await expect.poll(() => directionWrites(b).map(w => [w.path, w.body])).toEqual([['directions', {
            person: 'P0050', direction: 'ancestors', name: 'Ancestors: Marie Fíšková', suggestion: 'S-A-P0050',
        }]]);
        await expect(ov.locator('.research-suggest[data-suggestion="S-A-P0050"]')).toHaveCount(0);
        await expect(ov.locator('[data-suggest="toggle"]')).toHaveText(/Suggested directions \(1\)/);
        await expect(ov.locator('[data-suggest="toggle"]')).toHaveAttribute('aria-expanded', 'true');
        await popup.close();
    });

    test('1024 dark de: the suggestions and the closed ones keep a 4.5 : 1 contrast, the 400 px overlay holds them', async ({ page }) => {
        await follow(page, { width: 1024, height: 900 });
        await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
        await page.evaluate(() => window.Strom.SettingsManager.setTheme('dark'));
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
        await openOverview(page);
        await unfold(page);
        await overview(page).locator('[data-suggest="closed"]').click();
        await expect(overview(page).locator('.research-suggest__closed-row')).toHaveCount(1);
        for (const sel of ['.research-suggest .research-direction__name', '.research-suggest__why', '.research-suggest__estimate',
            '.research-suggest__intro', '.research-suggest__closed-at', '.research-suggest__closed-note', '.research-suggest__all']) {
            expect(await contrastOf(page, sel), `dark ${sel}`).toBeGreaterThanOrEqual(4.5);
        }
        await nothingOverflowsOrOverlaps(page, '#research-overview', '1024 dark de');
    });

    for (const [w, h] of [[1440, 900], [1024, 900], [390, 844]] as const) {
        test(`UI check ${w}: de, light and dark, long names, the closed ones and Create all… (screenshots)`, async ({ page }) => {
            mkdirSync(SHOTS, { recursive: true });
            await follow(page, { width: w, height: h });
            await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
            if (w <= 640) await openSheet(page); else await openOverview(page);
            await unfold(page);
            const closed = overview(page).locator('[data-suggest="closed"]');
            await closed.click();
            await expect(overview(page).locator('.research-suggest__closed-row')).toHaveCount(1);
            await expect(suggestion(page, 'S-A-P0060').locator('.research-direction__name')).toHaveText('Vorfahren: Bohuslava Lhotáková-Š.');
            for (const theme of ['light', 'dark'] as const) {
                await page.evaluate((t) => window.Strom.SettingsManager.setTheme(t), theme);
                await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
                await toggle(page).scrollIntoViewIfNeeded();
                await nothingOverflowsOrOverlaps(page, '#research-overview', `${w} ${theme} de`);
                await rangesAndDotsHold(page, `${w} ${theme} de`);
                await page.screenshot({ path: join(SHOTS, `183-vyhled-${w}-${theme}.png`) });
                await overview(page).locator('[data-suggest="all"]').click();
                const d = page.locator('#suggest-bulk-modal');
                await expect(d.locator('.suggest-bulk__item')).toHaveCount(2);
                await nothingOverflowsOrOverlaps(page, '#suggest-bulk-modal', `${w} ${theme} de, Create all`);
                await page.screenshot({ path: join(SHOTS, `183-vse-${w}-${theme}.png`) });
                await d.locator('.suggest-bulk__cancel').click();
                await expect(d).toHaveCount(0);
            }
        });
    }
});
