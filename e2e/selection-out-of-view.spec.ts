/**
 * A selection partly out of view (spec 189 K1.13 §1.1-§1.3): the pill
 * counts who of the window's selection the view draws ("3 of 11 in the tree")
 * and offers the others ("8 not shown ›"); the link lays the tree out from
 * everyone of it with the people who connect them (faint, named so) as one
 * step of the history ("↩ Back" brings the pill back), the Descendants switch
 * to the Family view first; a phone shows the short "+8 ›". "Next person ›"
 * on a person not drawn shows the path to them in place (§1.4); a layout
 * adding more than 150 cards asks first with the bubble (§1.6). A selection
 * the view draws whole (K = 0, §1.5): "Hide others" and "Next person ›" keep
 * the layout as it was, no connecting people.
 * Invented names only (src/__tests__/helpers/selection-reach-tree.ts).
 */

import { test, expect, Page, Locator } from '@playwright/test';
import { openApp } from './helpers.js';
import { SOLDIERS, SOLDIERS_CONNECTORS, SOLDIERS_DRAWN, selectionReachTree } from '../src/__tests__/helpers/selection-reach-tree';

const LIST = 'Soldiers of the First World War';

async function setup(page: Page): Promise<void> {
    await openApp(page);
    await page.evaluate(async (data) => {
        const S = window.Strom;
        await S.DataManager.importAsNewTree(data, 'Tylšar');
        S.UI.updateTreeSwitcher?.();
        S.TreeRenderer.setFocus('tobias' as never);
        S.TreeRenderer.setFocusDepth(4, 2);
        await S.TreeRenderer.renderAsync();
    }, selectionReachTree());
    await page.evaluate(([n, p]) => {
        window.Strom.DataManager.createPersonList({ name: n, dynamic: false, personIds: p as never[], sort: 'manual' });
    }, [LIST, SOLDIERS] as const);
}

const pill = (page: Page): Locator => page.locator('#evidence-pill');
const count = (page: Page): Locator => pill(page).locator('.evidence-pill-pick-n');
const out = (page: Page): Locator => pill(page).locator('.evidence-pill-out');
const hide = (page: Page): Locator => pill(page).locator('.evidence-pill-hide');
const cards = (page: Page, cls: string): Locator => page.locator(`#tree-canvas .person-card${cls}`);

async function chooseList(page: Page): Promise<void> {
    await page.locator('#view-rod-picker .sp-rodpick-btn').click();
    const pop = page.locator('#view-rod-picker .sp-rodpick-pop');
    await expect(pop).toBeVisible();
    await pop.locator('li.sp-selpick-row[data-sec="lists"]', { hasText: LIST }).locator('button').click();
    await expect(pill(page).locator('.evidence-pill-label--pick')).toContainText(LIST);
}

/** Everyone of the selection laid out, with the six people who connect them faint. */
async function expectAllLaidOut(page: Page): Promise<void> {
    await expect(hide(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(count(page)).toHaveText('\u00a0· 11 people');
    await expect(out(page)).toHaveCount(0);
    await expect(pill(page)).not.toHaveClass(/evidence-pill--out/);
    await expect(cards(page, '.evidence-hit')).toHaveCount(11);
    await expect(cards(page, '.evidence-faint')).toHaveCount(SOLDIERS_CONNECTORS.length);
    // Shown in place for the layout alone: no child "shown here" kept in the view
    await expect(cards(page, '.shown-here')).toHaveCount(0);
    // A connecting person says so
    await expect(page.locator('#tree-canvas .person-card[data-id="ludmila"]')).toHaveAttribute('aria-label', /connecting person/);
    // …and looks so (CH2): fainter than a family line's spouses, "connecting person" on the card's top edge; the soldiers not
    await expect(cards(page, '.sel-connecting')).toHaveCount(SOLDIERS_CONNECTORS.length);
    await expect(cards(page, '.sel-connecting > .card-tag--connecting')).toHaveCount(SOLDIERS_CONNECTORS.length);
    await expect(cards(page, '.evidence-hit > .card-tag--connecting')).toHaveCount(0);
    await expect(page.locator('#tree-canvas .person-card[data-id="ludmila"] > .card-tag--connecting')).toHaveText('connecting person');
    expect(await page.locator('#tree-canvas .person-card[data-id="ludmila"]').evaluate(el => getComputedStyle(el).opacity)).toBe('0.5');
    expect(await page.locator('#tree-canvas .person-card[data-id="kaspar"]').evaluate(el => getComputedStyle(el).opacity)).toBe('1');
}

/** Where every card stands on the canvas (its box in layout units). */
async function cardBoxes(page: Page): Promise<Record<string, number[]>> {
    return page.evaluate(() => Object.fromEntries([...document.querySelectorAll<HTMLElement>('#tree-canvas > .person-card')]
        .map(c => [c.dataset.id ?? '', [c.offsetLeft, c.offsetTop, c.offsetWidth, c.offsetHeight]])));
}

test.describe('a selection partly out of view on a computer', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('"3 of 11 in the tree · 8 not shown ›" lays out everyone as one step; ↩ Back brings the pill back', async ({ page }) => {
        await setup(page);
        await chooseList(page);
        await expect(pill(page)).toHaveAttribute('aria-label', 'Window selection');
        await expect(count(page)).toHaveText('\u00a0· 3 of 11 in the tree');
        await expect(out(page).locator('.evidence-pill-out-t')).toHaveText('8 not shown ›');
        await expect(out(page).locator('.evidence-pill-out-s')).toBeHidden();
        await expect(out(page)).toHaveAttribute('title', 'Lay out the tree from everyone in the selection, with the people who connect them');
        await expect(pill(page)).toHaveClass(/evidence-pill--out/);
        await expect(pill(page).locator('.evidence-pill-label--pick')).toHaveAttribute('title', `List: ${LIST} · 3 of 11 in the tree`);
        await expect(hide(page)).toHaveAttribute('aria-pressed', 'false');

        await out(page).click();
        await expectAllLaidOut(page);
        // The look of the connecting people is only a look: without it every card stands where it stood
        const boxes = await cardBoxes(page);
        await page.evaluate(() => {
            const R = window.Strom.TreeRenderer;
            R.setEvidenceHighlight(new Set(R.getEvidenceHighlight()!), null, true);
        });
        await expect(cards(page, '.sel-connecting')).toHaveCount(0);
        expect(await cardBoxes(page)).toEqual(boxes);
        await page.evaluate(() => window.Strom.UI.syncPersonFilter());
        await expect(cards(page, '.sel-connecting')).toHaveCount(SOLDIERS_CONNECTORS.length);

        await page.locator('#focus-back-btn').click();
        await expect(hide(page)).toHaveAttribute('aria-pressed', 'false');
        await expect(count(page)).toHaveText('\u00a0· 3 of 11 in the tree');
        await expect(out(page).locator('.evidence-pill-out-t')).toHaveText('8 not shown ›');
        await expect(cards(page, '.evidence-faint')).toHaveCount(0);
        await expect(cards(page, '.sel-connecting')).toHaveCount(0);
        await expect(page.locator('#tree-canvas .card-tag--connecting')).toHaveCount(0);
    });

    test('in Descendants the link switches to the Family view; ↩ Back returns to Descendants', async ({ page }) => {
        await setup(page);
        await chooseList(page);
        await page.evaluate(() => window.Strom.UI.setDisplayViewMode('descendants' as never));
        await expect.poll(() => page.evaluate(() => window.Strom.TreeRenderer.getViewMode())).toBe('descendants');
        await expect(out(page)).toBeVisible();
        await out(page).click();
        await expect.poll(() => page.evaluate(() => window.Strom.TreeRenderer.getViewMode())).toBe('family');
        await expectAllLaidOut(page);

        await page.locator('#focus-back-btn').click();
        await expect.poll(() => page.evaluate(() => window.Strom.TreeRenderer.getViewMode())).toBe('descendants');
        await expect(hide(page)).toHaveAttribute('aria-pressed', 'false');
    });
});

/** Where the drawn cards stand, against the focus's card (layout units). */
async function placesFromFocus(page: Page): Promise<Record<string, [number, number]>> {
    return page.evaluate(() => {
        const pos = window.Strom.TreeRenderer.getPositions();
        const f = pos.get('tobias' as never)!;
        const out: Record<string, [number, number]> = {};
        for (const [id, p] of pos) out[id] = [Math.round(p.x - f.x), Math.round(p.y - f.y)];
        return out;
    });
}

test.describe('a selection the view draws whole (K = 0)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('Hide others and Next person › keep the layout as it was: no connecting people, the same places', async ({ page }) => {
        const three = 'Three soldiers drawn';
        await setup(page);
        // The layout "Hide others" made before K1.13: the filter alone, no paths (no selection, so nothing adds them)
        await page.evaluate(async (ids) => {
            const R = window.Strom.TreeRenderer;
            R.setPersonFilter(new Set(ids as never[]));
            await R.renderAsync();
        }, SOLDIERS_DRAWN);
        await expect.poll(async () => Object.keys(await placesFromFocus(page)).sort()).toEqual([...SOLDIERS_DRAWN, 'tobias'].sort());
        const before = await placesFromFocus(page);
        await page.evaluate(async () => {
            const R = window.Strom.TreeRenderer;
            R.setPersonFilter(null);
            await R.renderAsync();
        });
        await expect(cards(page, '')).not.toHaveCount(4);

        await page.evaluate(([n, p]) => {
            window.Strom.DataManager.createPersonList({ name: n, dynamic: false, personIds: p as never[], sort: 'manual' });
        }, [three, SOLDIERS_DRAWN] as const);
        await page.locator('#view-rod-picker .sp-rodpick-btn').click();
        const pop = page.locator('#view-rod-picker .sp-rodpick-pop');
        await expect(pop).toBeVisible();
        await pop.locator('li.sp-selpick-row[data-sec="lists"]', { hasText: three }).locator('button').click();
        await expect(pill(page).locator('.evidence-pill-label--pick')).toContainText(three);
        await expect(count(page)).toHaveText('\u00a0· 3 people');
        await expect(out(page)).toHaveCount(0);

        await hide(page).click();
        await expect(hide(page)).toHaveAttribute('aria-pressed', 'true');
        await expect(cards(page, '')).toHaveCount(4);
        await expect(cards(page, '.evidence-faint')).toHaveCount(0);
        await expect(cards(page, '.sel-connecting')).toHaveCount(0);
        await expect(cards(page, '.evidence-hit')).toHaveCount(3);
        expect(await placesFromFocus(page)).toEqual(before);

        // Next person › only centres the three, the layout stays
        const next = pill(page).locator('.evidence-pill-next');
        for (let i = 1; i <= 3; i++) {
            await next.click();
            await expect(count(page)).toHaveText(`\u00a0· ${i} / 3`);
        }
        await expect(cards(page, '.evidence-faint')).toHaveCount(0);
        expect(await placesFromFocus(page)).toEqual(before);
    });
});

test.describe('"Next person ›" on a person out of view', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('Kryštof: the path shown in place, the focus kept, one step of the history', async ({ page }) => {
        await setup(page);
        await chooseList(page);
        const next = pill(page).locator('.evidence-pill-next');
        const krystof = page.locator('#tree-canvas .person-card[data-id="krystof"]');
        // The three drawn first: only centred
        for (let i = 1; i <= 3; i++) {
            await next.click();
            await expect(count(page)).toHaveText(`\u00a0· ${i} / 11`);
        }
        await expect(krystof).toHaveCount(0);
        const couldGoBack = await page.evaluate(() => window.Strom.TreeRenderer.canGoBack());
        await next.click();
        await expect(krystof).toHaveCount(1);
        await expect(count(page)).toHaveText('\u00a0· 4 / 11');
        // The link stays while some are not shown
        await expect(out(page)).toBeVisible();
        await expect(out(page).locator('.evidence-pill-out-t')).toHaveText(/^\d+ not shown ›$/);
        expect(await page.evaluate(() => window.Strom.TreeRenderer.getFocusPersonId())).toBe('tobias');
        await expect(hide(page)).toHaveAttribute('aria-pressed', 'false');
        // Kryštof's card stands in the view
        const box = (await krystof.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(1440);
        // One step: ↩ Back takes the path away, the focus stays
        await page.locator('#focus-back-btn').click();
        await expect(krystof).toHaveCount(0);
        expect(await page.evaluate(() => window.Strom.TreeRenderer.getFocusPersonId())).toBe('tobias');
        expect(await page.evaluate(() => window.Strom.TreeRenderer.canGoBack())).toBe(couldGoBack);
    });
});

/**
 * A list of the focus's father and the 155 invented children of the
 * grandfather's brother, none of whom the view draws: laying it out adds
 * over 150 cards (the great-grandfather and the great-uncle, with the
 * grandfather at one ancestor generation, connect them).
 */
function bigCousinsTree(): { data: Record<string, unknown>; members: string[] } {
    const persons: Record<string, Record<string, unknown>> = {};
    const partnerships: Record<string, Record<string, unknown>> = {};
    const add = (id: string, firstName: string, lastName: string, gender: 'male' | 'female', birth: string): void => {
        persons[id] = { id, firstName, lastName, gender, isPlaceholder: false, birthDate: birth, partnerships: [], parentIds: [], childIds: [] };
    };
    const union = (uid: string, a: string, b: string, children: string[]): void => {
        partnerships[uid] = { id: uid, person1Id: a, person2Id: b, childIds: children, status: 'married' };
        (persons[a].partnerships as string[]).push(uid);
        (persons[b].partnerships as string[]).push(uid);
        for (const c of children) {
            for (const q of [a, b]) {
                (persons[c].parentIds as string[]).push(q);
                (persons[q].childIds as string[]).push(c);
            }
        }
    };
    add('gg', 'Svatopluk', 'Pštroskula', 'male', '1870');
    add('ggw', 'Bohdana', 'Pštroskulová', 'female', '1872');
    add('g', 'Radoslav', 'Pštroskula', 'male', '1900');
    add('gw', 'Hedvika', 'Pštroskulová', 'female', '1902');
    add('u', 'Ctibor', 'Pštroskula', 'male', '1898');
    add('uw', 'Ludmila', 'Pštroskulová', 'female', '1900');
    add('p', 'Vendelín', 'Pštroskula', 'male', '1930');
    add('m', 'Zdislava', 'Pštroskulová', 'female', '1932');
    add('f', 'Bořivoj', 'Pštroskula', 'male', '1960');
    const members: string[] = [];
    for (let i = 0; i < 155; i++) {
        const id = `c${i}`;
        add(id, `Dítě${i}`, 'Pštroskula', i % 2 ? 'female' : 'male', String(1920 + (i % 20)));
        members.push(id);
    }
    union('u-gg', 'gg', 'ggw', ['u', 'g']);
    union('u-g', 'g', 'gw', ['p']);
    union('u-p', 'p', 'm', ['f']);
    union('u-u', 'u', 'uw', members);
    // The father drawn too: a selection with nobody drawn would move the focus to it
    members.unshift('p');
    return { data: { persons, partnerships, defaultPersonId: 'f' }, members };
}

test.describe('a big selection out of view', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('over 150 cards the bubble asks: Cancel changes nothing, Show +n lays everyone out', async ({ page }) => {
        const big = bigCousinsTree();
        await openApp(page);
        await page.evaluate(async (data) => {
            const S = window.Strom;
            await S.DataManager.importAsNewTree(data, 'Pštroskula');
            S.UI.updateTreeSwitcher?.();
            S.TreeRenderer.setFocus('f' as never);
            S.TreeRenderer.setFocusDepth(1, 1);
            await S.TreeRenderer.renderAsync();
        }, big.data);
        const name = 'Cousins of the uncle';
        await page.evaluate(([n, ids]) => {
            window.Strom.DataManager.createPersonList({ name: n as string, dynamic: false, personIds: ids as never[], sort: 'manual' });
        }, [name, big.members] as const);
        await page.locator('#view-rod-picker .sp-rodpick-btn').click();
        const pop = page.locator('#view-rod-picker .sp-rodpick-pop');
        await pop.locator('li.sp-selpick-row[data-sec="lists"]', { hasText: name }).locator('button').click();
        expect(await page.evaluate(() => window.Strom.TreeRenderer.getFocusPersonId())).toBe('f');
        await expect(count(page)).toHaveText('\u00a0· 1 of 156 in the tree');
        const couldGoBack = await page.evaluate(() => window.Strom.TreeRenderer.canGoBack());

        const bubble = page.locator('.bulk-bubble');
        await out(page).click();
        await expect(bubble).toBeVisible();
        await expect(bubble).toHaveAttribute('data-placement', 'below');
        const title = (await bubble.locator('.bulk-bubble-title').textContent()) ?? '';
        const m = /^(\d+) people will be added \(([23]) of them connecting\)$/.exec(title);
        expect(m, title).not.toBeNull();
        const n = Number(m![1]);
        expect(n).toBeGreaterThan(150);
        // The 155 cousins and the connecting people not drawn
        expect(n).toBe(155 + Number(m![2]));
        await expect(bubble.locator('.bulk-bubble-body')).toContainText('screen width');
        await expect(bubble.locator('[data-pick="all"]')).toHaveText(`Show +${n}`);
        await expect(bubble.locator('[data-pick="two"]')).toHaveCount(0);
        expect(await bubble.locator('.bulk-bubble-btn').first().evaluate(el => getComputedStyle(el).borderRadius)).toBe('8px');
        // Under the link
        const o = (await out(page).boundingBox())!;
        const b = (await bubble.boundingBox())!;
        expect(b.y).toBeGreaterThanOrEqual(o.y + o.height);

        await bubble.locator('[data-pick="cancel"]').click();
        await expect(bubble).toHaveCount(0);
        await expect(hide(page)).toHaveAttribute('aria-pressed', 'false');
        await expect(count(page)).toHaveText('\u00a0· 1 of 156 in the tree');
        expect(await page.evaluate(() => window.Strom.TreeRenderer.canGoBack())).toBe(couldGoBack);

        await out(page).click();
        await bubble.locator('[data-pick="all"]').click();
        await expect(bubble).toHaveCount(0);
        await expect(hide(page)).toHaveAttribute('aria-pressed', 'true');
        await expect(cards(page, '.evidence-hit')).toHaveCount(156);
        await expect(count(page)).toHaveText('\u00a0· 156 people');
    });
});

test.describe('a big selection out of view on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('the bubble stands above the pill at the bottom, the link in sight', async ({ page }) => {
        const big = bigCousinsTree();
        await openApp(page);
        await page.evaluate(async (data) => {
            const S = window.Strom;
            await S.DataManager.importAsNewTree(data, 'Pštroskula');
            S.UI.updateTreeSwitcher?.();
            S.TreeRenderer.setFocus('f' as never);
            S.TreeRenderer.setFocusDepth(1, 1);
            await S.TreeRenderer.renderAsync();
        }, big.data);
        const name = 'Cousins of the uncle';
        await page.evaluate(([n, ids]) => {
            window.Strom.DataManager.createPersonList({ name: n as string, dynamic: false, personIds: ids as never[], sort: 'manual' });
        }, [name, big.members] as const);
        await page.locator('#bb-view-more').click();
        await page.locator('#sheet-rod').click();
        await page.locator('.rod-pick-sheet li.sp-selpick-row[data-sec="lists"]', { hasText: name }).locator('button').click();
        await expect(out(page).locator('.evidence-pill-out-s')).toHaveText('+155 ›');
        await page.evaluate(() => document.querySelectorAll('.undo-toast').forEach(t => t.remove()));
        await out(page).tap();
        const bubble = page.locator('.bulk-bubble');
        await expect(bubble).toBeVisible();
        const b = (await bubble.boundingBox())!;
        const p = (await pill(page).boundingBox())!;
        expect(b.y + b.height).toBeLessThanOrEqual(p.y + 0.5);
        expect(b.y).toBeGreaterThanOrEqual(0);
        await bubble.locator('[data-pick="cancel"]').tap();
        await expect(bubble).toHaveCount(0);
        await expect(hide(page)).toHaveAttribute('aria-pressed', 'false');
    });
});

test.describe('a selection partly out of view on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('the short "+8 ›" with the whole in its name', async ({ page }) => {
        await setup(page);
        await page.locator('#bb-view-more').click();
        await page.locator('#sheet-rod').click();
        const sheet = page.locator('.rod-pick-sheet');
        await expect(sheet).toBeVisible();
        await sheet.locator('li.sp-selpick-row[data-sec="lists"]', { hasText: LIST }).locator('button').click();
        await expect(pill(page)).toBeVisible();
        await expect(out(page).locator('.evidence-pill-out-s')).toBeVisible();
        await expect(out(page).locator('.evidence-pill-out-s')).toHaveText('+8 ›');
        await expect(out(page).locator('.evidence-pill-out-t')).toBeHidden();
        await expect(out(page)).toHaveAttribute('aria-label', '8 not shown – Lay out the tree from everyone in the selection, with the people who connect them');
        await page.evaluate(() => document.querySelectorAll('.undo-toast').forEach(t => t.remove()));
        expect((await out(page).boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
        const p = (await pill(page).boundingBox())!;
        const o = (await out(page).boundingBox())!;
        expect(o.x + o.width).toBeLessThanOrEqual(p.x + p.width + 0.5);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await out(page).tap();
        await expect(hide(page)).toHaveAttribute('aria-pressed', 'true');
        await expect(cards(page, '.evidence-hit')).toHaveCount(11);
    });
});
