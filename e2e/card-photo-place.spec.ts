import { test, expect, Page } from '@playwright/test';
import { openApp, card, seedTree, seedSetting, cardBoxesMatchLayout } from './helpers.js';

/**
 * Settings → Person card → Photo on the card: "No photo" and the place
 * "Beside the name / Above the name" (spec 176 K2.1, K2.2). No photo hides the
 * avatar on every card type that has one (Normal, Detailed, Register, Custom),
 * the marks on the card's corner as on the Compact card; above the name the
 * avatar stands over the name, the Normal card 150px wide and taller. The
 * card's states (the agent at work, the marks, the selection, following,
 * search) in every shape and size: nothing overlaps, nothing spills over.
 * Invented people; a name of about 30 characters.
 */

/** A photo (a 1 × 1 PNG data URI), so no file is needed. */
const PHOTO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const PEOPLE = {
    p1: { firstName: 'Florimund', lastName: 'Pfefferkorn', partners: ['p2'], photo: PHOTO, birthDate: '1862', deathDate: '1919', birthPlace: 'Brombeerau' },
    // About 30 characters, a story and a question (the story's fold, the question's badge).
    p2: {
        firstName: 'Quirinella Zephyrina', lastName: 'Pfefferkornová', gender: 'female', birthDate: '1868', birthPlace: 'Brombeerau',
        question: 'Who were the parents?', story: { text: 'Kept the mill by the river.', status: 'final' },
    },
    p3: { firstName: 'Kasimir', lastName: 'Pfefferkorn', parents: ['p1', 'p2'], birthDate: '1890', deathDate: '1950', photo: PHOTO },
    p4: { firstName: 'Pankratius Fridolin', lastName: 'Pfefferkorn', parents: ['p1', 'p2'], birthDate: '1893', question: 'A second marriage?' },
} as const;

type Density = 'normal' | 'detailed' | 'register' | 'custom';
type Photo = { size?: 'small' | 'medium' | 'large'; shape?: 'circle' | 'rounded'; show?: boolean; place?: 'beside' | 'above' };

async function tree(page: Page, density: Density, photo: Photo): Promise<void> {
    await seedSetting(page, 'cardDensity', density);
    await seedSetting(page, 'cardPhoto', photo);
    await openApp(page);
    await seedTree(page, PEOPLE as never, 'Pfefferkorn', 'p3');
    await page.evaluate(() => document.fonts.ready);
    await expect.poll(() => cardBoxesMatchLayout(page)).toBe(true);
}

/** The card type and the photo, drawn again; the boxes laid out and the names fitted. */
async function look(page: Page, density: Density, photo: Photo): Promise<void> {
    await page.evaluate(async ({ density, photo }) => {
        window.Strom.SettingsManager.setCardDensity(density);
        window.Strom.SettingsManager.setCardPhoto(photo);
        await window.Strom.TreeRenderer.render();
    }, { density, photo });
    await expect.poll(() => cardBoxesMatchLayout(page)).toBe(true);
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
}

const size = async (page: Page, firstName: string) =>
    card(page, firstName).evaluate(el => [(el as HTMLElement).offsetWidth, (el as HTMLElement).offsetHeight]);

/**
 * The states put on the drawn cards (the agent at work: its arc around the
 * avatar, or its ring on the card's corner without one; the selection, the
 * person followed from another window, a search hit; the focus is the
 * focused card's), then every card measured at once: the avatar, the name,
 * the dates or years, the details and the marks overlap nowhere, and every
 * text stays inside its card. Returns what is wrong, empty when nothing.
 */
async function statesProblems(page: Page): Promise<string[]> {
    return page.evaluate(() => {
        const cards = [...document.querySelectorAll<HTMLElement>('#tree-canvas .person-card')];
        const states = ['highlighted', 'window-selected', 'search-hit'];
        cards.forEach((c, i) => {
            if (!c.classList.contains('focused')) c.classList.add(states[i % states.length]);
            const wrap = c.querySelector('.card-avatar-wrap');
            if (wrap) wrap.insertAdjacentHTML('beforeend', '<span class="card-agent-mark" data-mark="agent"><span class="card-agent"></span></span>');
            else c.insertAdjacentHTML('beforeend', '<span class="card-agent-dot card-agent-dot--badge"></span>');
            // The status mark at the corner (a document with some sources) and its room.
            if (!c.querySelector('.card-status-mark')) {
                c.insertAdjacentHTML('beforeend', '<span class="card-status-mark cs-p1"><span class="fs-dots"><i class="on"></i><i></i></span></span>');
                c.classList.add('has-status');
            }
        });
        const problems: string[] = [];
        const shown = (el: Element | null): el is HTMLElement => !!el && getComputedStyle(el).display !== 'none'
            && (el as HTMLElement).getBoundingClientRect().width > 0;
        // A text's drawn extent, clipped to its box and its parent's (a shortened name or
        // dates end at the box that cuts them: the dates' inline text at their row's end).
        const textRect = (el: HTMLElement): DOMRect | null => {
            const range = document.createRange();
            range.selectNodeContents(el);
            const t = range.getBoundingClientRect();
            const b = el.getBoundingClientRect();
            const p = el.parentElement!.getBoundingClientRect();
            const left = Math.max(t.left, b.left, p.left), right = Math.min(t.right, b.right, p.right);
            const top = Math.max(t.top, b.top), bottom = Math.min(t.bottom, b.bottom);
            return right > left && bottom > top ? new DOMRect(left, top, right - left, bottom - top) : null;
        };
        const meet = (a: DOMRect, b: DOMRect) =>
            a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
        for (const c of cards) {
            const who = c.querySelector<HTMLElement>('.name-text')?.title || c.dataset.id || '?';
            const box = c.getBoundingClientRect();
            const avatar = c.querySelector<HTMLElement>('.card-avatar');
            const parts: [string, DOMRect][] = [];
            if (shown(avatar)) parts.push(['avatar', avatar.getBoundingClientRect()]);
            for (const [name, sel] of [['name', '.name-text'], ['dates', '.birth-date .meta-text'], ['years', '.card-years'], ['birth', '.card-birth']] as const) {
                const el = c.querySelector<HTMLElement>(sel);
                if (!shown(el)) continue;
                const r = textRect(el);
                if (r) parts.push([name, r]);
                if (r && (r.left < box.left + 0.5 || r.right > box.right - 0.5 || r.bottom > box.bottom - 0.5)) problems.push(`${who}: the ${name} spills over the card`);
            }
            const lines = c.querySelector<HTMLElement>('.card-lines');
            if (shown(lines)) parts.push(['details', lines.getBoundingClientRect()]);
            for (let i = 0; i < parts.length; i++) {
                for (let j = i + 1; j < parts.length; j++) {
                    if (meet(parts[i][1], parts[j][1])) problems.push(`${who}: the ${parts[i][0]} and the ${parts[j][0]} overlap`);
                }
            }
            // The marks: none on the avatar's or the header's texts (the details' last line keeps its own room, as before).
            const texts = parts.filter(([n]) => n !== 'details' && n !== 'avatar');
            for (const sel of ['.card-signal', '.card-agent-mark', '.card-status-mark', '.card-story', '.card-signal-dot', '.card-agent-dot']) {
                const mark = c.querySelector<HTMLElement>(sel);
                if (!shown(mark)) continue;
                const m = mark.getBoundingClientRect();
                for (const [n, r] of texts) if (meet(m, r)) problems.push(`${who}: ${sel} covers the ${n}`);
            }
            const body = c.querySelector<HTMLElement>('.card-body');
            if (body && body.scrollWidth > body.clientWidth + 1) problems.push(`${who}: the card's text is wider than its card (${body.scrollWidth} > ${body.clientWidth})`);
        }
        return problems;
    });
}

test.describe('the photo on the card: no photo, above the name', () => {
    test('defaults: shown, beside the name; a stored choice without them the card as before', async ({ page }) => {
        await tree(page, 'normal', { size: 'small', shape: 'circle' });
        await expect(page.locator('body')).not.toHaveAttribute('data-card-photo-place', /.*/);
        await expect(page.locator('body')).not.toHaveAttribute('data-card-no-photo', /.*/);
        expect(await size(page, 'Kasimir')).toEqual([188, 64]);
        await expect(card(page, 'Kasimir').locator('.card-avatar')).toHaveCount(1);
        await page.evaluate(() => window.Strom.UI.showSettingsDialog());
        const row = page.locator('#card-photo-settings');
        await expect(row.locator('[aria-pressed="true"]')).toHaveText(['With photo', 'Small', 'Circle', 'Beside the name']);
        await expect(row.locator('.card-look-photo-show')).toHaveAccessibleName('Photo');
        await expect(row.locator('.card-look-photo-place')).toHaveAccessibleName('Place');
    });

    test('no photo: no avatar on the Normal, Detailed, Register and Custom card; the marks on the corner; boxes as laid out', async ({ page }) => {
        await tree(page, 'normal', { show: false });
        for (const density of ['normal', 'detailed', 'register', 'custom'] as const) {
            await look(page, density, { show: false });
            await expect(page.locator('body')).toHaveAttribute('data-card-no-photo', '');
            await expect(page.locator('#tree-canvas .person-card')).toHaveCount(4);
            await expect(page.locator('#tree-canvas .card-avatar'), density).toHaveCount(0);
            await expect(page.locator('#tree-canvas .card-avatar-wrap'), density).toHaveCount(0);
            // The question's badge: the dot on the card's corner, as on the Compact card.
            await expect(card(page, 'Pankratius').locator('.card-signal-dot'), density).toBeVisible();
            expect(await statesProblems(page), density).toEqual([]);
        }
        // The Normal card as it always was without an avatar: 188 × 64, the name in the whole width.
        await look(page, 'normal', { show: false });
        expect(await size(page, 'Kasimir')).toEqual([188, 64]);
        const column = await card(page, 'Kasimir').locator('.card-body').evaluate(el => (el as HTMLElement).offsetWidth);
        expect(column).toBe(168);
        // Shown again: the avatars come back.
        await look(page, 'normal', { show: true });
        await expect(page.locator('#tree-canvas .card-avatar')).toHaveCount(4);
    });

    test('the Settings: No photo turns the size, shape and place off, the choice kept; the preview without a photo', async ({ page }) => {
        await tree(page, 'normal', {});
        await page.evaluate(() => window.Strom.UI.showSettingsDialog());
        const row = page.locator('#card-photo-settings');
        await row.locator('.card-look-photo-size').getByRole('button', { name: 'Large', exact: true }).click();
        await row.locator('.card-look-photo-show').getByRole('button', { name: 'No photo', exact: true }).click();
        await expect(row.locator('.card-look-photo-show').getByRole('button', { name: 'No photo', exact: true })).toBeFocused();
        for (const seg of ['size', 'shape', 'place']) {
            await expect(row.locator(`.card-look-photo-${seg}`)).toHaveAttribute('aria-disabled', 'true');
        }
        await expect(row.locator('.card-look-photo-size [aria-pressed="true"]')).toHaveText('Large');
        await expect(row.locator('.card-photo-note')).toContainText('Cards without a photo or initials.');
        await expect(page.locator('#card-preview-settings .card-avatar')).toHaveCount(0);
        await expect(page.locator('#card-preview-settings .card-preview-size')).toHaveText('card 188 × 64 px');
        expect(await page.evaluate(() => window.Strom.SettingsManager.getCardPhoto()))
            .toEqual({ size: 'large', shape: 'circle', show: false, place: 'beside' });
        // Above the name: the preview's photo over the name, its box.
        await row.locator('.card-look-photo-show').getByRole('button', { name: 'With photo', exact: true }).click();
        await row.locator('.card-look-photo-place').getByRole('button', { name: 'Above the name', exact: true }).click();
        await expect(page.locator('#card-preview-settings .card-preview-size')).toHaveText('card 150 × 152 px');
        const preview = page.locator('#card-preview-settings .preview-card');
        await expect(preview).toHaveAttribute('data-place', 'above');
        const [av, nm] = await Promise.all([preview.locator('.card-avatar').boundingBox(), preview.locator('.name-text').boundingBox()]);
        expect(av!.y + av!.height).toBeLessThanOrEqual(nm!.y + 0.5);
        await expect(page.locator('body')).toHaveAttribute('data-card-photo-place', 'above');
        // Kept after a reload.
        await page.reload();
        await expect(card(page, 'Kasimir')).toBeVisible();
        await expect(page.locator('body')).toHaveAttribute('data-card-photo-place', 'above');
        expect(await size(page, 'Kasimir')).toEqual([150, 152]);
    });

    test('above the name: the Normal card 150 wide and taller, the avatar centred over the name, as laid out', async ({ page }) => {
        await tree(page, 'normal', { place: 'above' });
        const heights = { small: 106, medium: 120, large: 152 } as const;
        for (const photoSize of ['small', 'medium', 'large'] as const) {
            await look(page, 'normal', { size: photoSize, place: 'above' });
            await expect(page.locator('body')).toHaveAttribute('data-card-photo-place', 'above');
            for (const who of ['Florimund', 'Kasimir']) {
                expect(await size(page, who), `${who} ${photoSize}`).toEqual([150, heights[photoSize]]);
                const c = await card(page, who).boundingBox();
                const av = await card(page, who).locator('.card-avatar').boundingBox();
                const nm = await card(page, who).locator('.name-text').boundingBox();
                expect(Math.abs(av!.x + av!.width / 2 - (c!.x + c!.width / 2)), `${who} ${photoSize}: centred`).toBeLessThan(1);
                expect(av!.y + av!.height, `${who} ${photoSize}: over the name`).toBeLessThanOrEqual(nm!.y + 0.5);
            }
        }
    });

    test('above the name on the cards of details: the avatar over the name, the card no wider than beside it', async ({ page }) => {
        await tree(page, 'detailed', {});
        for (const density of ['detailed', 'register', 'custom'] as const) {
            for (const photoSize of ['small', 'large'] as const) {
                await look(page, density, { size: photoSize, place: 'beside' });
                const [besideW] = await size(page, 'Kasimir');
                await look(page, density, { size: photoSize, place: 'above' });
                const [aboveW] = await size(page, 'Kasimir');
                expect(aboveW, `${density} ${photoSize}`).toBeLessThanOrEqual(besideW);
                const c = await card(page, 'Kasimir').boundingBox();
                const av = await card(page, 'Kasimir').locator('.card-avatar').boundingBox();
                const nm = await card(page, 'Kasimir').locator('.name-text').boundingBox();
                expect(Math.abs(av!.x + av!.width / 2 - (c!.x + c!.width / 2)), `${density} ${photoSize}: centred`).toBeLessThan(1);
                expect(av!.y + av!.height, `${density} ${photoSize}: over the name`).toBeLessThanOrEqual(nm!.y + 0.5);
            }
        }
    });

    test('the states × shapes × sizes, beside and above, every card type: nothing overlaps, nothing spills over', async ({ page }) => {
        test.slow();
        await tree(page, 'normal', {});
        for (const density of ['normal', 'detailed', 'register', 'custom'] as const) {
            for (const place of ['beside', 'above'] as const) {
                for (const photoSize of ['small', 'medium', 'large'] as const) {
                    for (const shape of ['circle', 'rounded'] as const) {
                        await look(page, density, { size: photoSize, shape, place });
                        expect(await statesProblems(page), `${density} ${place} ${photoSize} ${shape}`).toEqual([]);
                    }
                }
            }
        }
    });
});
