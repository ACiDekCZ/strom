import { test, expect, Locator, Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { NEW_HEAD } from './research-bridge.js';
import { setupConflict, openKnows, overflowing, DECIDE_FEATURES, Version } from './research-conflict.js';

/**
 * The offer to correct the person's fact (spec 196 K1.2 §7) in German with a long place and a long name, at 1440,
 * 1024 and 390, light and dark: the card of a conflict of the sources right after Send (values and the offer), its
 * confirmation, a decided row with its confirmation and an answer with its buttons, the person's page — nothing
 * wider than its box (scrollWidth), nothing past an edge or cut, no two parts on each other. FIX_SHOTS_DIR set:
 * each screen saved there as a picture. Invented data only.
 */

test.use({ locale: 'de-DE' });

const FIX_FEATURES = [...DECIDE_FEATURES, 'decide.claims', 'conflict.apply'];
const LONG_PLACE = 'Velké Smrkovišťany u Lomnavy';
const LONG_PLACE_2 = 'Horní Smrkovišťany u Kozlotína';
const FIRST = 'Jan Bartoloměj';

/** Jan as a long name; a conflict of the sources about his birthplace (open or decided) and one decided about his death's place. */
const birthPlace = (state: 'open' | 'decided'): string[] => [
    '1 _STROM_CONFLICT X0011', '2 TYPE BIRT', `2 STAT ${state}`, `2 VAL ${LONG_PLACE}`, '3 SOUR @S0001@', '2 VAL Chlumy',
    ...(state === 'decided' ? [`2 DECI ${LONG_PLACE} (S0001)`, `3 _STROM_VALUE ${LONG_PLACE}`] : []),
];
const deathPlace = ['1 _STROM_CONFLICT X0012', '2 TYPE DEAT', '2 STAT decided', `2 VAL ${LONG_PLACE_2}`, '3 SOUR @S0001@', '2 VAL Lomnava',
    `2 DECI ${LONG_PLACE_2} (S0001)`, `3 _STROM_VALUE ${LONG_PLACE_2}`];
const version = (state: 'open' | 'decided'): Version => ({
    janName: `${FIRST} /Smrkovec-Kozlotínský/`, janDeathPlace: 'Lomnava', noBirthConflict: true,
    janConflicts: [...birthPlace(state), ...deathPlace],
});

/** No two of the parts on each other (a part inside another is no overlap). */
function overlaps(root: Locator, selector: string): Promise<string[]> {
    return root.evaluate((el, sel) => {
        const parts = [...el.querySelectorAll<HTMLElement>(sel)].filter(p => p.getClientRects().length > 0);
        const out: string[] = [];
        for (let i = 0; i < parts.length; i++) {
            for (let j = i + 1; j < parts.length; j++) {
                const a = parts[i], b = parts[j];
                if (a.contains(b) || b.contains(a)) continue;
                const r = a.getBoundingClientRect(), s = b.getBoundingClientRect();
                if (r.left < s.right - 0.5 && s.left < r.right - 0.5 && r.top < s.bottom - 0.5 && s.top < r.bottom - 0.5) {
                    out.push(`${a.className} × ${b.className}`);
                }
            }
        }
        return out;
    }, selector);
}

/** Nothing wider than its box: the elements' scrollWidth within their clientWidth. */
function wider(root: Locator, selector: string): Promise<string[]> {
    return root.evaluate((el, sel) => [el, ...el.querySelectorAll<HTMLElement>(sel)]
        .filter(e => e.getClientRects().length > 0 && e.scrollWidth > e.clientWidth + 1)
        .map(e => `${e.tagName.toLowerCase()}.${e.className} ${e.scrollWidth} > ${e.clientWidth}`), selector);
}

const PARTS = '.prc-fix-values, .prc-fix-offer, .prs-fix > span, .prs-fix-link, .prc-fix-ask, .prc-fix-note, [data-fix-cancel], [data-fix-do], '
    + '[data-fix-retry], .prc-fix-state .prc-line, .prc-decided-line, .prc-decided-row, .person-research-decision, .prs-why';
const BOXES = '.person-research-conflict, .person-research-decided, .prc-fix-values, .prs-fix, .prc-fix-confirm, .prc-fix-state, .prc-send-row';

async function fits(page: Page, root: Locator, what: string): Promise<void> {
    await expect(root).toBeVisible();
    expect(await overflowing(root), `${what}: past an edge or cut`).toEqual([]);
    expect(await wider(root, BOXES), `${what}: wider than its box`).toEqual([]);
    expect(await overlaps(root, PARTS), `${what}: parts on each other`).toEqual([]);
    const modal = page.locator('#person-research-modal .modal');
    if (await modal.count()) expect(await wider(modal, '.person-research-body'), `${what}: the dialog`).toEqual([]);
}

async function shot(page: Page, name: string): Promise<void> {
    const dir = process.env.FIX_SHOTS_DIR;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: join(dir, `${name}.png`), fullPage: false });
}

for (const width of [1440, 1024, 390]) {
    for (const theme of ['light', 'dark'] as const) {
        test(`de ${width} ${theme}: the card, its confirmation, a row, an answer and the person's page fit`, async ({ page }) => {
            test.slow();
            await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
            const { decide } = await setupConflict(page, { opened: version('open'), features: FIX_FEATURES });
            if (theme === 'dark') await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
            await openKnows(page, FIRST);
            const name = (s: string) => `de-${width}-${theme}-${s}`;

            // The card right after Send: the values and the offer.
            const c = page.locator('#person-research-modal [data-claims-card="X0011"]');
            await c.locator('input[data-claim="1"]').check();
            await c.locator('textarea[data-reason]').fill('Die Matrik nennt den genauen Ortsteil');
            decide.replies.push({ status: 200, body: { decided: 'X0011', resolution: LONG_PLACE, claim: 1, head: NEW_HEAD },
                then: { head: NEW_HEAD, ...version('decided') } });
            await c.locator('[data-send]').click();
            await expect(c.locator('.prc-fix-offer')).toBeVisible();
            await c.scrollIntoViewIfNeeded();
            await fits(page, c, 'card with the offer');
            await shot(page, name('1-karta-nabidka'));

            // Its confirmation.
            await c.locator('.prc-fix-offer').click();
            await expect(c.locator('.prc-fix-confirm')).toBeVisible();
            await expect(c.locator('.prc-fix-ask')).toContainText('Smrkovec-Kozlotínský');
            await fits(page, c, 'card, confirmation');
            await shot(page, name('2-karta-potvrzeni'));
            await c.locator('[data-fix-cancel]').click();

            // A decided row: the offer, its confirmation, an answer with its buttons.
            const r = page.locator('#person-research-modal [data-decided="X0012"]');
            await r.scrollIntoViewIfNeeded();
            await expect(r.locator('[data-fix]')).toBeVisible();
            await fits(page, r, 'row with the offer');
            await r.locator('[data-fix]').click();
            await expect(r.locator('.prc-fix-confirm')).toBeVisible();
            await r.scrollIntoViewIfNeeded();
            await fits(page, r, 'row, confirmation');
            await shot(page, name('3-radek-potvrzeni'));
            decide.replies.push({ status: 503, body: { code: 'research.busy', error: 'Beschäftigt.' } });
            await r.locator('[data-fix-do]').click();
            await expect(r.locator('[data-fix-retry]')).toBeVisible();
            await r.scrollIntoViewIfNeeded();
            await fits(page, r, 'row, an answer');
            await shot(page, name('4-radek-vysledek'));
            await r.locator('[data-fix-cancel]').click();
            await page.locator('#person-research-close-x').click();

            // The person's page: the decided conflicts that differ, "Correct the fact".
            await page.evaluate((first) => {
                const p = window.Strom.DataManager.getAllPersons().find(x => x.firstName === first)!;
                window.Strom.UI.showPersonPage(p.id);
            }, FIRST);
            await page.locator('#person-page-modal [data-pp-toggle="research"]').click();
            const act = page.locator('#person-page-modal [data-pp-action="research:fix"]');
            await expect(act).toHaveCount(2);
            await act.first().scrollIntoViewIfNeeded();
            for (const item of await act.locator('xpath=ancestor::li[1]').all()) {
                expect(await overflowing(item), 'the person\'s page: past an edge or cut').toEqual([]);
            }
            expect(await wider(page.locator('#person-page-modal .pp-research'), 'li'), 'the person\'s page: wider').toEqual([]);
            await shot(page, name('5-stranka-osoby'));
        });
    }
}
