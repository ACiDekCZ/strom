import { test, expect, Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
    fakeBridge, fakeHistory171, historyGed, openResearch, poll,
    HISTORY_MANAGER2_FEATURES, HISTORY_R1_FEATURES, LONG_REGION, FakeBridge, FakeHistory,
} from './research-bridge.js';

/**
 * History manager 2 (spec 171 U4 §1, §2): a place's row in Places opens the place's detail (`site:`) — its head with
 * the regions and its own history, the events in groups by origin (▲ own history, ◇ each region with its years, ■ the
 * research's records) with the Origin filter, "Whole region ›", back to the list; a region's event deleted from there
 * offers "Only hide at {place}". Selecting: Select / Done, Select all by the filter, selected outside the filter, one
 * `POST /history/delete {events}` with Undo (restore), a partial refusal, the Deleted and Hidden tabs in bulk, without
 * the bridge only hiding, an older research only hiding. The look in German at 1440 / 1024 / 390 / 844×390, light and
 * dark, with a long place and region: nothing wider than its box. Invented data (fakeHistory171).
 */

const LINKS = ['send', 'open', 'live', 'app', 'setup', 'experiment'];
/** A long invented place (≈ 35 characters) in the long region, for the look. */
const LONG_PLACE = 'Horní Kvaržany nad Smrkovskou pánví';

function withLongPlace(): FakeHistory {
    const h = fakeHistory171();
    (h.payload.events as Record<string, unknown>[]).push(
        { id: 'E6', from: 1910, kind: 'economy', scope: 'region', region: { id: LONG_REGION, name: { cs: 'Ostrolesí a Horní Smrkovská pánev', en: 'Ostroles and Upper Smrkov Basin', de: 'Ostroles und Obersmrkover Becken' } },
            text: { cs: 'Do pánve dovedli železnici a otevřeli první továrnu na sklo.', en: 'A railway reached the basin and the first glassworks opened.' },
            source: { title: 'Invented regional chronicle', url: 'https://example.org/basin-1910', checked: '2026-11-01' } },
        { id: 'E7', from: 1895, kind: 'disaster', scope: 'local',
            text: { cs: 'Velký požár zasáhl horní polovinu obce.', en: 'A great fire struck the upper half of the village.' },
            local: { source: 'S0001', cite: 'Oddací matrika Čapkov, fol. 41' } },
    );
    h.payload.places[LONG_PLACE] = { events: ['E6', 'E7'], regions: [{ id: LONG_REGION, from: 1850, to: 1945 }], persons: 4, id: 'L0007' };
    return h;
}

/** The tree with Anna born and died at the long place (its region's events reach people of the tree). */
const longPlaceGed = (): string => historyGed()
    .replace('1 NAME Anna /Svobodová/', `1 NAME Anna /Svobodová/\n1 BIRT\n2 DATE 1880\n2 PLAC ${LONG_PLACE}\n1 DEAT\n2 DATE 1930\n2 PLAC ${LONG_PLACE}`);

async function setup(page: Page, opts: { history?: FakeHistory; features?: string[]; width?: number; height?: number; lang?: string; theme?: string; ged?: string } = {}):
    Promise<{ bridge: FakeBridge; history: FakeHistory }> {
    if (opts.width) await page.setViewportSize({ width: opts.width, height: opts.height ?? 844 });
    const history = opts.history ?? fakeHistory171();
    const ged = opts.ged ?? historyGed();
    const bridge = await fakeBridge(page, { features: opts.features ?? HISTORY_MANAGER2_FEATURES, history, treeGed: ged, links: LINKS });
    await openResearch(page, { ged });
    if (opts.lang || opts.theme) {
        await page.evaluate(({ lang, theme }) => {
            if (lang) window.Strom.UI.setLanguage(lang as never);
            if (theme) window.Strom.SettingsManager.setTheme(theme as never);
        }, { lang: opts.lang, theme: opts.theme });
    }
    await poll(page);
    await expect.poll(() => history.reads).toBeGreaterThan(0);
    return { bridge, history };
}

const modal = (page: Page) => page.locator('#history-modal');
const ev = (page: Page, id: string) => modal(page).locator(`.hd-ev[data-history-id="${id}"]`);
const evIds = (page: Page) => modal(page).locator('.hd-ev').evaluateAll(els => els.map(e => (e as HTMLElement).dataset.historyId ?? ''));
const allPlace = (page: Page, key: string) => modal(page).locator(`.hm-group[data-group="all"] .hm-place[data-place="${key}"]`);
const foot = (page: Page) => modal(page).locator('.history-manage-modal > .buttons');
const pf = (page: Page, id: string) => foot(page).locator(`[data-pf="${id}"]`);
const pfIds = (page: Page) => foot(page).locator('[data-pf]').evaluateAll(els => els.map(e => (e as HTMLElement).dataset.pf ?? ''));
const toast = (page: Page, text: string) => page.locator('.toast', { hasText: text });
const confirmModal = (page: Page) => page.locator('#confirmation-modal');
const scopes = (page: Page, root: string) => page.locator(`${root} [data-scope]`).evaluateAll(els => els.map(e => (e as HTMLElement).dataset.scope ?? ''));

async function openManager(page: Page, opts: { tab?: string } = {}): Promise<void> {
    await page.evaluate((o) => (window.Strom.UI as unknown as { openHistoryManage(o: object): void }).openHistoryManage(o), opts);
    await expect(modal(page)).toBeVisible();
    await expect(modal(page).locator('.hm-state-text').first()).not.toHaveText(/Loading|Lädt|Načítá/);
}

/** Places › the place's row (its name, not a button) › the place's detail. */
async function openSite(page: Page, key: string): Promise<void> {
    await openManager(page, { tab: 'places' });
    await allPlace(page, key).locator('.hm-p-name').click();
    await expect(modal(page)).toHaveClass(/is-detail/);
    await expect(modal(page).locator('.hm-detail-name')).toHaveText(key);
}

test.describe('History manager 2: a place\'s detail (spec 171 §1)', () => {
    test('a place\'s row opens its detail: head, groups by origin with years, the Origin filter, Whole region, back', async ({ page }) => {
        await setup(page);
        await openManager(page, { tab: 'places' });
        const row = allPlace(page, 'Čapkov');
        await expect(row).toHaveClass(/is-open/);
        await expect(row).toHaveAttribute('role', 'button');
        await expect(row.locator('.hm-chev')).toHaveText('›');
        // Enter on the focused row opens it as a click does.
        await row.focus();
        await page.keyboard.press('Enter');
        await expect(modal(page)).toHaveClass(/is-detail/);
        await expect(modal(page).locator('.hm-detail-name')).toHaveText('Čapkov');
        await expect(modal(page).locator('.hm-detail-sub')).toHaveText('place');
        await expect(modal(page).locator('.hm-detail-state').first()).toContainText('3 people · 5 events');
        const own = modal(page).locator('.hm-detail-place');
        await expect(own.locator('.hm-mark.is-place')).toHaveCount(1);
        await expect(own).toContainText('Local history and surroundings: done');
        await expect(own).toContainText('Čapkov and around');

        const heads = modal(page).locator('.hd-origin .hd-century-head');
        await expect(heads).toHaveText([
            /Local history and surroundings · 1/, /History of the region Bohemia · 2/, /History of the region Austrian Empire · 1/, /From the research's records · 1/,
        ]);
        await expect(heads.nth(0).locator('.hm-mark.is-place')).toHaveCount(1);
        await expect(heads.nth(1).locator('.hm-mark.is-region')).toHaveCount(1);
        const notes = modal(page).locator('.hd-origin-note');
        await expect(notes.nth(0)).toHaveText('Čapkov and surroundings: Čapkov and around');
        await expect(notes.nth(2)).toContainText('Čapkov belongs to the region until 1918');
        await expect(notes.nth(2).locator('.hm-origin-link')).toHaveText('Whole region ›');
        expect(await evIds(page)).toEqual(['E5', 'E1', 'E2', 'E3', 'E4']);

        // Origin: all / ▲ / ◇ each region / ■ with counts; a choice narrows the events and the groups.
        const origin = modal(page).locator('select[data-hd="origin"]');
        await expect(origin.locator('option')).toHaveCount(5);
        await origin.selectOption('region:cz-bohemia');
        await expect.poll(() => evIds(page)).toEqual(['E1', 'E2']);
        await expect(heads).toHaveCount(1);
        await modal(page).locator('select[data-hd="origin"]').selectOption('');
        await expect.poll(() => evIds(page)).toHaveLength(5);

        // Whole region › the region's detail; back to the place, back to Places on its row.
        await modal(page).locator('.hd-origin-note .hm-origin-link[data-region="at-empire"]').click();
        await expect(modal(page).locator('.hm-detail-name')).toContainText('Austrian Empire');
        await modal(page).locator('[data-hm="back"]').click();
        await expect(modal(page).locator('.hm-detail-name')).toHaveText('Čapkov');
        await modal(page).locator('[data-hm="back"]').click();
        await expect(modal(page)).not.toHaveClass(/is-detail/);
        await expect(page.locator('#hm-tab-places')).toHaveAttribute('aria-selected', 'true');
        await expect(allPlace(page, 'Čapkov')).toBeVisible();
    });

    test('a region\'s event deleted from the place\'s detail: the whole region said, Only hide at the place instead', async ({ page }) => {
        const { history } = await setup(page);
        await openSite(page, 'Čapkov');
        // Hide at a place ›: the detail's own place first.
        await ev(page, 'E1').locator('[data-hd="menu"]').click();
        await page.locator('.hd-menu [data-scope="place"]').click();
        expect((await scopes(page, '.hd-menu')).filter(s => s.startsWith('p:'))[0]).toBe('p:Čapkov');
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');

        await ev(page, 'E1').locator('[data-hd="menu"]').click();
        await page.locator('.hd-menu [data-scope="delete"]').click();
        await expect(confirmModal(page)).toBeVisible();
        await expect(confirmModal(page)).toContainText("Delete the region's event?");
        await expect(confirmModal(page)).toContainText('It is deleted from the whole region – from all 2 places of the region');
        await expect(confirmModal(page).getByRole('button', { name: 'Only hide in this tree' })).toHaveCount(0);
        await confirmModal(page).getByRole('button', { name: 'Only hide at Čapkov' }).click();
        await expect(toast(page, 'Čapkov')).toBeVisible();
        await expect.poll(() => history.hides.at(-1)).toMatchObject({ event: 'E1', place: 'Čapkov' });
        expect(history.writes.delete).toEqual([]);
    });

    test('a place without events: the head and its sentence, no filters, no Select', async ({ page }) => {
        await setup(page);
        await openSite(page, 'Kutná Hora');
        await expect(modal(page).locator('.hm-empty')).toHaveText('No event concerns Kutná Hora yet.');
        await expect(modal(page).locator('.hd-filters')).toHaveCount(0);
        await expect(modal(page).locator('[data-hm="pick"]')).toHaveCount(0);
    });
});

test.describe('History manager 2: selecting (spec 171 §2)', () => {
    test('Select all by the filter, selected outside it, one bulk delete, Undo restores', async ({ page }) => {
        const { history } = await setup(page);
        await openSite(page, 'Čapkov');
        const pick = modal(page).locator('[data-hm="pick"]');
        await expect(pick).toHaveText('Select');
        await pick.click();
        await expect(pick).toHaveText('Done');
        await expect(modal(page).locator('.hd-ev .hd-pick')).toHaveCount(5);
        await expect(modal(page).locator('.hd-ev [data-hd="menu"]')).toHaveCount(0);
        await expect(foot(page).locator('[data-dismiss]')).toBeHidden();
        await expect(foot(page).locator('.hm-pick-sum')).toHaveText('0 selected');
        expect(await pfIds(page)).toEqual(['hidePlace', 'hideTree', 'delete']);
        await expect(pf(page, 'hidePlace')).toHaveText('Hide at Čapkov');
        await expect(pf(page, 'delete')).toBeDisabled();

        await modal(page).locator('select[data-hd="origin"]').selectOption('region:cz-bohemia');
        await expect(modal(page).locator('.hm-pick-head .hp2-all')).toHaveText('Select all the filter shows (2)');
        await modal(page).locator('[data-pick="all"]').check();
        await expect(ev(page, 'E1')).toHaveClass(/is-picked/);
        await expect(foot(page).locator('.hm-pick-sum')).toHaveText('2 selected');
        // A click on a row flips it.
        await ev(page, 'E2').locator('.pm-lifeline-year').click();
        await expect(ev(page, 'E2')).not.toHaveClass(/is-picked/);
        await ev(page, 'E2').locator('.pm-lifeline-year').click();
        // Outside the filter: said, with "Deselect outside the filter".
        await modal(page).locator('select[data-hd="origin"]').selectOption('place');
        await expect(foot(page).locator('.hm-pick-sum')).toHaveText('2 selected, 2 outside the search.');
        await expect(pf(page, 'clearOutside')).toHaveText('Deselect outside the filter');
        await modal(page).locator('select[data-hd="origin"]').selectOption('');

        await pf(page, 'delete').click();
        await expect(confirmModal(page)).toContainText('Delete 2 events?');
        await expect(confirmModal(page)).toContainText('2 events are deleted from the catalogue of the region Bohemia');
        await expect(confirmModal(page).getByRole('button', { name: 'Only hide at Čapkov' })).toBeVisible();
        await confirmModal(page).getByRole('button', { name: 'Delete', exact: true }).click();
        await expect.poll(() => history.writes.delete).toEqual([{ events: ['E1', 'E2'] }]);
        await expect(toast(page, '2 events deleted.')).toBeVisible();
        await expect(ev(page, 'E1')).toHaveCount(0);
        await expect(modal(page).locator('[data-hm="pick"]')).toHaveText('Select');
        await toast(page, '2 events deleted.').getByRole('button', { name: 'Undo' }).click();
        await expect.poll(() => history.writes.delete.at(-1)).toEqual({ events: ['E1', 'E2'], do: 'restore' });
        await expect(ev(page, 'E1')).toBeVisible();
    });

    test('a partial refusal: the deleted leave, the rest stay selected with the sentence', async ({ page }) => {
        const history = fakeHistory171({ bulkRefuse: { E3: 'history.retracted' } });
        await setup(page, { history });
        await openSite(page, 'Čapkov');
        await modal(page).locator('[data-hm="pick"]').click();
        await ev(page, 'E1').locator('.hd-pick').check();
        await ev(page, 'E3').locator('.hd-pick').check();
        await pf(page, 'delete').click();
        await confirmModal(page).getByRole('button', { name: 'Delete', exact: true }).click();
        await expect.poll(() => history.writes.delete).toEqual([{ events: ['E1', 'E3'] }]);
        await expect(foot(page).locator('.hm-pick-msg.is-error')).toContainText('1 of 2 deleted; 1 failed');
        await expect(ev(page, 'E1')).toHaveCount(0);
        await expect(ev(page, 'E3').locator('.hd-pick')).toBeChecked();
        await expect(foot(page).locator('.hm-pick-sum')).toHaveText('1 selected');
    });

    test('hide the selection at the place in one write; the Hidden tab shows them again, the Deleted tab restores all', async ({ page }) => {
        const { history } = await setup(page);
        await openSite(page, 'Čapkov');
        await modal(page).locator('[data-hm="pick"]').click();
        await ev(page, 'E1').locator('.hd-pick').check();
        await ev(page, 'E3').locator('.hd-pick').check();
        await pf(page, 'hidePlace').click();
        await expect.poll(() => history.hides.at(-1)).toEqual({ events: ['E1', 'E3'], place: 'Čapkov' });
        await expect(toast(page, '2 events hidden at Čapkov.')).toBeVisible();

        await modal(page).locator('[data-hm="back"]').click();
        await modal(page).locator('#hm-tab-hidden').click();
        await modal(page).locator('.hm-note-line [data-hm="pick"]').click();
        await modal(page).locator('[data-pick="all"]').check();
        await pf(page, 'show').click();
        await expect.poll(() => history.hides.at(-1)).toMatchObject({ place: 'Čapkov', do: 'show' });

        await modal(page).locator('#hm-tab-deleted').click();
        await modal(page).locator('.hm-note-line [data-hm="pick"]').click();
        await expect(pf(page, 'restoreAll')).toHaveText(/^Restore all \(2\)/);
        await pf(page, 'restoreAll').click();
        await expect.poll(() => history.writes.delete.at(-1)).toEqual({ all: true, do: 'restore' });
    });

    test('without the bridge only hiding in the tree, with its sentence; an older research hides, never deletes in bulk', async ({ page }) => {
        const { bridge } = await setup(page);
        bridge.down = true;
        await poll(page);
        await openSite(page, 'Čapkov');
        await modal(page).locator('[data-hm="pick"]').click();
        expect(await pfIds(page)).toEqual(['hideTree']);
        // Spec 172 §6 (M3): only what waits; the research off is the heading's mark.
        await expect(foot(page).locator('.hm-pick-msg')).toHaveText('Hiding is written once the research runs (in this browser only for now).');
    });

    test('an older research: the place\'s detail is there, Select only hides', async ({ page }) => {
        await setup(page, { features: HISTORY_R1_FEATURES });
        await openSite(page, 'Čapkov');
        await modal(page).locator('[data-hm="pick"]').click();
        const ids = await pfIds(page);
        expect(ids).not.toContain('delete');
        expect(ids).toContain('hideTree');
        await expect(foot(page).locator('.hm-pick-msg')).toHaveText(/cannot delete in bulk/);
    });
});

/** Nothing inside the dialog wider than its box; the footer's parts never on each other. */
async function fits(page: Page): Promise<void> {
    const bad = await page.evaluate(() => {
        const out: string[] = [];
        const dlg = document.querySelector<HTMLElement>('#history-modal .history-manage-modal')!;
        const box = dlg.getBoundingClientRect();
        const sel = ['.history-manage-modal', '#history-manage-body', '.hm-detail-head', '.hm-place', '.hd-origin .hd-century-head',
            '.hd-origin-note', '.hm-pick-head', '.history-manage-modal > .buttons', '.hd-filters', '.hd-ev'];
        for (const s of sel) {
            document.querySelectorAll<HTMLElement>(`#history-modal ${s}`).forEach(el => {
                if (el.offsetParent === null) return;
                if (el.scrollWidth > el.clientWidth + 1) out.push(`${s}: ${el.scrollWidth} > ${el.clientWidth}`);
                const r = el.getBoundingClientRect();
                if (r.right > box.right + 1 || r.left < box.left - 1) out.push(`${s} outside: ${r.left}–${r.right} of ${box.left}–${box.right}`);
            });
        }
        const parts = [...document.querySelectorAll<HTMLElement>('#history-modal .buttons .hm-pick-sum, #history-modal .buttons .hm-pick-clear, #history-modal .buttons .hm-pick-acts button')]
            .filter(e => e.offsetParent !== null).map(e => ({ e, r: e.getBoundingClientRect() }));
        for (let i = 0; i < parts.length; i++) {
            for (let j = i + 1; j < parts.length; j++) {
                const a = parts[i].r, b = parts[j].r;
                if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) {
                    out.push(`overlap: ${parts[i].e.textContent} × ${parts[j].e.textContent}`);
                }
            }
        }
        return out;
    });
    expect(bad).toEqual([]);
}

const SHOTS = process.env.B2_SNIMKY ?? '';
async function shot(page: Page, name: string): Promise<void> {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    // The research's opening toast is not part of the look.
    await page.evaluate(() => document.querySelectorAll<HTMLElement>('.toast').forEach(t => { t.style.visibility = 'hidden'; }));
    await page.mouse.move(0, 0);
    await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

test.describe('History manager 2: the look in German with a long place and region (spec 171 §1, §2)', () => {
    for (const [w, h, label] of [[1440, 900, '1440'], [1024, 768, '1024'], [390, 844, '390'], [844, 390, '844x390']] as const) {
        for (const theme of ['light', 'dark'] as const) {
            test(`${label} ${theme}: Places, the place's detail and selecting fit`, async ({ page }) => {
                await setup(page, { history: withLongPlace(), ged: longPlaceGed(), width: w, height: h, lang: 'de', theme });
                await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
                await openManager(page, { tab: 'places' });
                await expect(allPlace(page, LONG_PLACE)).toBeVisible();
                await allPlace(page, LONG_PLACE).scrollIntoViewIfNeeded();
                await fits(page);
                await shot(page, `B-mista-${label}-${theme}`);
                await allPlace(page, LONG_PLACE).locator('.hm-p-name').click();
                await expect(modal(page).locator('.hm-detail-name')).toHaveText(LONG_PLACE);
                await expect(modal(page).locator('.hd-origin .hd-century-head').first()).toContainText('Ostroles und Obersmrkover Becken');
                await fits(page);
                await shot(page, `B-detail-mista-${label}-${theme}`);
                await modal(page).locator('[data-hm="pick"]').click();
                await modal(page).locator('[data-pick="all"]').check();
                await expect(foot(page).locator('.hm-pick-sum')).toHaveText('2 ausgewählt');
                await fits(page);
                await shot(page, `B-vyber-${label}-${theme}`);
            });
        }
    }
});
