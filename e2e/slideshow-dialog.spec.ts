/**
 * The slideshow by a scope or a list of people (spec 056, part 1): the dialog
 * before it, its entries (Actions, a person's menu, a list and its ⋯), the
 * order of the show, the living, the remembered choices, On click, the end
 * and where the focus goes back. Invented names only; the clock is fixed.
 */

import { test, expect, Page } from '@playwright/test';
import { cardAction, openApp, seedTree } from './helpers';
import { SLIDESHOW_TEMPO } from '../src/slideshow-tempo';

const NOW = new Date('2026-11-16T10:30:00Z');
const FADES_MS = SLIDESHOW_TEMPO.fadeOutMs + SLIDESHOW_TEMPO.fadeInMs;

/** Quillon and Wendrel live; the list "Letters" goes Yselda, Tamsel, Corvin; the agent proposed Corvin, everybody of "All proposed". */
async function family(page: Page): Promise<void> {
    await openApp(page);
    await seedTree(page, {
        q: { firstName: 'Quillon', lastName: 'Varnholm', parents: ['t', 'i'], birthDate: '1990' },
        t: { firstName: 'Tamsel', lastName: 'Varnholm', parents: ['c', 'y'], partners: ['i'], birthDate: '1861', deathDate: '1931', birthPlace: 'Hollowmere' },
        i: { firstName: 'Ilvara', lastName: 'Brannoc', gender: 'female', partners: ['t'], birthDate: '1865', deathDate: '1940' },
        c: { firstName: 'Corvin', lastName: 'Varnholm', partners: ['y'], birthDate: '1830', deathDate: '1899' },
        y: { firstName: 'Yselda', lastName: 'Fennick', gender: 'female', partners: ['c'], birthDate: '1834', deathDate: '1901' },
        w: { firstName: 'Wendrel', lastName: 'Varnholm', parents: ['t', 'i'], birthDate: '1993' },
    }, 'Varnholm', 'q');
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const list = dm.createPersonList({ name: 'Letters', dynamic: false, personIds: ['y', 't', 'c'] as never[], sort: 'manual' } as never);
        const stored = dm.getData().personLists!.find(l => l.id === (list as { id: string }).id)! as unknown as Record<string, unknown>;
        stored.proposed = [{ person: 'c' }];
        const all = dm.createPersonList({ name: 'All proposed', dynamic: false, personIds: ['i', 't'] as never[], sort: 'manual' } as never);
        (dm.getData().personLists!.find(l => l.id === (all as { id: string }).id)! as unknown as Record<string, unknown>).proposed = [{ person: 'i' }, { person: 't' }];
        dm.createPersonList({ name: 'The living', dynamic: false, personIds: ['q', 'w'] as never[], sort: 'manual' } as never);
        dm.createPersonList({ name: 'Nobody', dynamic: false, personIds: [] as never[] } as never);
    });
}

const dlg = (page: Page) => page.locator('#slideshow-dialog');
const start = (page: Page) => dlg(page).getByRole('button', { name: 'Start' });
const name = (page: Page) => page.locator('.sst-slide:not(.is-out) :is(.sst-person-name, .sst-title)');
const radio = (page: Page, key: string) => dlg(page).locator(`[data-key="${key}"]`);
const running = (page: Page) => expect(page.locator('body')).toHaveClass(/slideshow-mode/);
const over = (page: Page) => expect(page.locator('body')).not.toHaveClass(/slideshow-mode/);

async function fromActions(page: Page): Promise<void> {
    await page.locator('.actions-menu-btn').click();
    await page.locator('#actions-family-row').click();
    await page.locator('#actions-slideshow-row').click();
    await expect(dlg(page)).toBeVisible();
}

async function openList(page: Page, title: string): Promise<void> {
    await page.evaluate(() => window.Strom.UI.showPersonLists());
    await page.locator('#person-lists-modal .pl-row', { hasText: title }).click();
    await expect(page.locator('#person-lists-modal .pl-name')).toHaveText(title);
}

/** The names of the whole show, moved by the arrow. */
async function walk(page: Page, count: number): Promise<string[]> {
    const out: string[] = [];
    for (let i = 1; i <= count; i++) {
        if (count > 1) await expect(page.locator('.sst-position')).toHaveText(new RegExp(`^${i}\\D+${count}$`));
        out.push(((await name(page).textContent()) ?? '').trim().split(' ')[0]);
        await page.keyboard.press('ArrowRight');
    }
    return out;
}

test.describe('the slideshow dialog: a computer', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('Actions, a list: those of people, houses and files in groups; each starts its show and the choice is remembered', async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        await family(page);
        await page.evaluate(() => {
            const dm = window.Strom.DataManager;
            // The house he was born in.
            Object.assign(dm.getData().persons['c' as never] as object, { birthPlace: 'Hollowmere', birthAddress: 'čp. 12' });
            const a = dm.addAttachment('c' as never, {
                name: 'Harvest.png', mimeType: 'image/png', sizeBytes: 70, addedAt: '2026-10-01T10:00:00.000Z',
                dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
            } as never)!;
            const items = dm as unknown as { createItemList(o: unknown): unknown };
            items.createItemList({ kind: 'houses', name: 'To visit', items: [{ house: 'hollowmere|12', name: 'House 12' }] });
            items.createItemList({ kind: 'media', name: 'Evening', items: [{ att: a.id, name: a.name }] });
        });
        await fromActions(page);
        const list = dlg(page).locator('.ssd-list');
        await expect(radio(page, 'scope-list')).toBeVisible();
        expect(await list.locator('optgroup').evaluateAll(g => g.map(x => (x as HTMLOptGroupElement).label))).toEqual(['People', 'Houses', 'Photos and files']);
        const scopes = await dlg(page).locator('input[name=ssd-scope]').count();
        const title = dlg(page).locator('h2');
        const people = await title.textContent();

        await list.selectOption({ label: 'To visit · 1' });
        await expect(title).not.toHaveText(people!);
        expect(await dlg(page).locator('input[name=ssd-scope]').count()).toBe(scopes);
        await start(page).click();
        await running(page);
        await page.keyboard.press('Escape');
        await over(page);

        // Remembered; a list of files is read once chosen.
        await fromActions(page);
        await expect(list.locator('option:checked')).toHaveText('To visit · 1');
        await list.selectOption({ label: 'Evening · 1' });
        await expect(start(page)).toBeEnabled();
        await start(page).click();
        await running(page);
        await page.keyboard.press('Escape');
        await over(page);

        // Back to people: their title and their settings.
        await fromActions(page);
        await expect(list.locator('option:checked')).toHaveText('Evening · 1');
        await list.selectOption({ label: 'Letters · 3' });
        await expect(title).toHaveText(people!);
        await start(page).click();
        await running(page);
        await expect(name(page)).toHaveText('Letters');
    });

    test('Actions: the family line of the person in focus is ready, Enter starts it; the scope is remembered', async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        await family(page);
        await fromActions(page);
        await expect(start(page)).toBeFocused();
        await expect(radio(page, 'scope-rod')).toBeChecked();
        await expect(dlg(page).locator('.ssd-summary')).toContainText('living');
        for (const key of ['scope-ancestors', 'scope-descendants', 'scope-visible', 'scope-list']) {
            const row = radio(page, key);
            if (await row.count()) await expect(row).not.toBeChecked();
        }
        // Nothing of houses or photos yet.
        await expect(dlg(page).locator('[data-ssd="scope"]')).toHaveCount(await dlg(page).locator('input[name="ssd-scope"]').count());
        await radio(page, 'scope-ancestors').check();
        await page.keyboard.press('Enter');
        await running(page);
        await expect(dlg(page)).toHaveCount(0);
        await expect(name(page)).toContainText('Ancestors');
        await page.keyboard.press('ArrowRight');
        const seen = await walk(page, 5);
        expect(seen[0]).toBe('Quillon');
        expect([...seen].sort()).toEqual(['Corvin', 'Ilvara', 'Quillon', 'Tamsel', 'Yselda']);
        await page.keyboard.press('Escape');
        await over(page);
        // The focus is back on the menu's button; next time the same scope is ready.
        await expect(page.locator('.actions-menu-btn')).toBeFocused();
        await fromActions(page);
        await expect(radio(page, 'scope-ancestors')).toBeChecked();
        await page.keyboard.press('Escape');
        await expect(dlg(page)).toHaveCount(0);
        await over(page);
    });

    test('a list with everybody proposed, and the ready-made one, have their people and start', async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        await family(page);
        await page.evaluate(() => { window.Strom.DataManager.getData().persons['w' as never].addedAt = '2026-11-10T08:00:00Z'; });
        await openList(page, 'Added in the last 30 days');
        const people = await page.locator('#person-lists-modal .pl-person').count();
        expect(people).toBeGreaterThan(0);
        await page.locator('#person-lists-modal .pl-play').click();
        await expect(dlg(page).locator('.ssd-list option:checked')).toHaveText(`Added in the last 30 days · ${people}`);
        await expect(dlg(page).locator('.ssd-list option', { hasText: 'All proposed' })).toHaveText('All proposed · 2');
        await start(page).click();
        await running(page);
        await expect(name(page)).toHaveText('Added in the last 30 days');
        await page.keyboard.press('Escape');
        await over(page);
        await page.keyboard.press('Escape');
        // Chosen from Actions it is remembered: the next opening has it ready.
        await fromActions(page);
        await dlg(page).locator('.ssd-list').selectOption({ label: `Added in the last 30 days · ${people}` });
        await start(page).click();
        await running(page);
        await page.keyboard.press('Escape');
        await over(page);
        await fromActions(page);
        await expect(radio(page, 'scope-list')).toBeChecked();
        await expect(dlg(page).locator('.ssd-list option:checked')).toHaveText(`Added in the last 30 days · ${people}`);
    });

    test('a list: its own order with the people the agent proposed; the window stays under the show and the focus comes back', async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        await family(page);
        await openList(page, 'Letters');
        const play = page.locator('#person-lists-modal .pl-play');
        await play.click();
        await expect(radio(page, 'scope-list')).toBeChecked();
        await expect(dlg(page).locator('.ssd-list option:checked')).toHaveText('Letters · 3');
        // Escape closes the dialog alone.
        await page.keyboard.press('Escape');
        await expect(dlg(page)).toHaveCount(0);
        await expect(page.locator('#person-lists-modal')).toBeVisible();
        await expect(play).toBeFocused();
        // Two clicks: Slideshow, Start.
        await play.click();
        await start(page).click();
        await running(page);
        await expect(page.locator('#person-lists-modal')).toBeHidden();
        await expect(name(page)).toHaveText('Letters');
        await page.keyboard.press('PageDown');
        expect(await walk(page, 3)).toEqual(['Yselda', 'Tamsel', 'Corvin']);
        // Past the last one the show stands and offers to start again.
        await expect(page.locator('.sst-again')).toBeFocused();
        await page.keyboard.press('PageUp');
        await expect(name(page)).toHaveText(/Corvin/);
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('Enter');
        await expect(name(page)).toHaveText('Letters');
        await page.keyboard.press('Escape');
        await over(page);
        await expect(page.locator('#person-lists-modal')).toBeVisible();
        await expect(play).toBeFocused();
        // ⋯ has it right after Show on map.
        await page.locator('#person-lists-modal [data-key="menu-detail"]').click();
        await expect(page.locator('.pl-menu [data-run]').nth(2)).toHaveAttribute('data-run', 'play');
        await page.locator('.pl-menu [data-run="play"]').click();
        await expect(radio(page, 'scope-list')).toBeChecked();
    });

    test('the living: left out of the show, Start greyed with why where only they are; the choice is remembered', async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        await family(page);
        await openList(page, 'The living');
        await page.locator('#person-lists-modal .pl-play').click();
        await radio(page, 'more').click();
        await radio(page, 'living-omit').check();
        await expect(start(page)).toHaveAttribute('aria-disabled', 'true');
        await expect(dlg(page).locator('.ssd-reason')).not.toBeEmpty();
        await start(page).click({ force: true });
        await over(page);
        // Another list, the same choice: it starts and is remembered.
        await dlg(page).locator('.ssd-list').selectOption({ label: 'Letters · 3' });
        await expect(dlg(page).locator('.ssd-reason')).toBeEmpty();
        await start(page).click();
        await running(page);
        await page.keyboard.press('Escape');
        const play = page.locator('#person-lists-modal .pl-play');
        await expect(play).toHaveAttribute('aria-disabled', 'true');
        await expect(play).toHaveAttribute('aria-describedby', 'pl-play-why');
        await play.click({ force: true });
        await expect(dlg(page)).toHaveCount(0);
        // After a reload too; the family line then leaves out Quillon and Wendrel.
        const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('strom.slideshow.v1') ?? '{}') as Record<string, { persons: { living: string; scope?: unknown } }>);
        expect(Object.values(kept)[0].persons.living).toBe('omit');
        expect(Object.values(kept)[0].persons.scope).toBeUndefined();
    });

    test('an empty list: Slideshow is greyed with the reason', async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        await family(page);
        await openList(page, 'Nobody');
        const play = page.locator('#person-lists-modal .pl-play');
        await expect(play).toHaveAttribute('aria-disabled', 'true');
        await expect(play).toHaveAttribute('title', /.+/);
        await play.click({ force: true });
        await expect(dlg(page)).toHaveCount(0);
    });

    test('a person\'s menu: the family line, ancestors, descendants with their counts start at once', async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        await family(page);
        await page.locator('.person-card', { hasText: 'Tamsel' }).first().click();
        await page.locator('.context-menu [data-menu="slideshow"]').click();
        const item = (scope: string) => page.locator(`[data-action="slideshow:${scope}"]`);
        await expect(item('rod')).toBeVisible();
        await expect(item('ancestors')).toContainText('3');
        await expect(item('descendants')).toContainText('3');
        await item('descendants').click();
        await running(page);
        await expect(dlg(page)).toHaveCount(0);
        await page.keyboard.press('ArrowRight');
        expect(await walk(page, 3)).toEqual(['Tamsel', 'Quillon', 'Wendrel']);
    });

    test('On click: nothing moves by itself, a press and the space bar go on, no Pause', async ({ page }) => {
        await page.clock.install({ time: NOW });
        await family(page);
        await openList(page, 'Letters');
        await page.locator('#person-lists-modal .pl-play').click();
        await radio(page, 'advance-click').click();
        await expect(radio(page, 'advance-click')).toHaveAttribute('aria-checked', 'true');
        await expect(radio(page, 'pace-medium')).toHaveCount(0);
        await start(page).click();
        await running(page);
        await expect(name(page)).toHaveText('Letters');
        await page.clock.fastForward(SLIDESHOW_TEMPO.maxMs * 3);
        await expect(name(page)).toHaveText('Letters');
        await expect(page.locator('#slideshow-pause')).toBeHidden();
        await page.mouse.click(400, 300);
        await expect(name(page)).toHaveText(/Yselda/);
        await page.keyboard.press(' ');
        await expect(name(page)).toHaveText(/Tamsel/);
    });

    test('by itself: the opening slide, every stop, then the end stands; the view and the focus are as before', async ({ page }) => {
        await page.clock.install({ time: NOW });
        await family(page);
        const before = await page.evaluate(() => ({ t: window.Strom.ZoomPan.getTransform(), f: window.Strom.TreeRenderer.getFocusPersonId() }));
        await openList(page, 'Letters');
        await page.locator('#person-lists-modal .pl-play').click();
        await start(page).click();
        await expect(name(page)).toHaveText('Letters');
        await page.clock.fastForward(SLIDESHOW_TEMPO.introMs + FADES_MS + 100);
        for (const who of [/Yselda/, /Tamsel/, /Corvin/]) {
            await expect(name(page)).toHaveText(who);
            await page.clock.fastForward(SLIDESHOW_TEMPO.maxMs + FADES_MS + 500);
        }
        await expect(page.locator('.sst-again')).toBeVisible();
        await page.clock.fastForward(60_000);
        await expect(page.locator('.sst-again')).toBeVisible();
        await page.locator('.sst-close').click();
        await over(page);
        const after = await page.evaluate(() => ({ t: window.Strom.ZoomPan.getTransform(), f: window.Strom.TreeRenderer.getFocusPersonId() }));
        expect(after.f).toBe(before.f);
        expect(after.t.scale).toBeCloseTo(before.t.scale, 3);
        expect(Math.abs(after.t.tx - before.t.tx)).toBeLessThan(1.5);
        expect(Math.abs(after.t.ty - before.t.ty)).toBeLessThan(1.5);
    });

    test('working notes never reach the screen', async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        await family(page);
        await page.evaluate(() => {
            window.Strom.DataManager.updatePerson('y' as never, { notes: 'WORKING NOTE P12 [S3]' } as never);
        });
        await openList(page, 'Letters');
        await page.locator('#person-lists-modal .pl-play').click();
        await start(page).click();
        await page.keyboard.press('ArrowRight');
        await expect(name(page)).toHaveText(/Yselda/);
        await expect(page.locator('#slideshow-overlay')).not.toContainText('WORKING');
    });
});

test.describe('the slideshow dialog: a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('a sheet from the bottom with 44 px rows, all of it on the screen', async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        await family(page);
        await page.evaluate(() => window.Strom.UI.showSlideshowDialog({ from: 'actions', returnFocus: null }));
        // The window comes in with a short animation.
        await expect.poll(async () => Math.round((await dlg(page).locator('.modal').boundingBox())!.width)).toBe(390);
        const box = (await dlg(page).locator('.modal').boundingBox())!;
        expect(Math.round(box.y + box.height)).toBe(844);
        await radio(page, 'more').tap();
        for (const row of await dlg(page).locator('label.ssd-row, .sel-opt, .buttons button').all()) {
            expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
        expect(await dlg(page).locator('.modal-content').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        await start(page).tap();
        await running(page);
    });
});
