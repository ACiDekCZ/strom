import { test, expect, Page } from '@playwright/test';
import { card, reloadApp, openApp } from './helpers.js';
import { fakeBridge, openResearch, openResearchMenu, poll, block, editJan, researchGed, NEW_HEAD, BRIDGE } from './research-bridge.js';

/**
 * Changes per person (A2): what the user changed since the research's
 * version, person by person — "What will be sent" (the split Send button, the
 * block's link), "What was written" after the send, and the names in the
 * dialog that would load over them. Invented data.
 */

const DESKTOP = { width: 1440, height: 900 };

/** "What will be sent" opened (by the block's link, or `confirm`: as before a send), read and closed. */
async function shownChanges(page: Page, confirm = false): Promise<{ sub: string | null; inexact: number; send: number }> {
    const panel = page.locator('#research-changes-panel');
    // The panel is the first thing to ask for the changes (after a reload: the copy of the research's version not read yet).
    await page.evaluate((confirm) => {
        if (confirm) window.Strom.UI.showResearchChanges('send', { confirm: true });
        else window.Strom.UI.researchSyncAction('showChanges');
    }, confirm);
    await expect(panel.locator('.research-changes-title')).toHaveText('What will be sent');
    const sub = await panel.locator('.research-changes-sub').textContent();
    const inexact = await panel.locator('.research-changes-inexact').count();
    const send = await panel.locator('[data-act="send"]').count();
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    return { sub, inexact, send };
}

test.describe('changes per person', () => {
    test.use({ viewport: DESKTOP });

    test('what will be sent: the split button and the block say who changed; what was written after the send', { tag: '@smoke' }, async ({ page }) => {
        await openResearch(page);
        const b = await fakeBridge(page, { syncReply: { status: 200, body: { ok: true, inbox: false, changes: 1, applied: 1, input: 'I0042' } } });
        await poll(page);
        await editJan(page, 'Kolín');
        await page.evaluate(() => window.Strom.UI.refreshResearchSyncUi());

        // The toolbar: "Send | 1 ⌄"; the second part opens the panel.
        const more = page.locator('#research-sync-send-more');
        await expect(more).toHaveText(/1/);
        await expect(more).toHaveAttribute('aria-label', 'Show what will be sent (1 person)');
        await more.click();
        const panel = page.locator('#research-changes-panel');
        await expect(panel.locator('.research-changes-title')).toHaveText('What will be sent');
        await expect(panel.locator('.research-changes-row')).toHaveCount(1);
        await expect(panel.locator('.research-changes-name')).toHaveText('Jan Fíšek');
        await expect(panel.locator('.research-changes-kinds')).toHaveText('birth');
        // Esc closes it.
        await page.keyboard.press('Escape');
        await expect(panel).toHaveCount(0);

        // The block in ⋯ → Research: how many people; the same panel from "Other actions" (Send sends at once here).
        await openResearchMenu(page, { expandMore: true });
        await expect(block(page)).toContainText('1 person changed');
        // The menu closes on the choice: the list is computed under the canvas overlay (A93, waiting buttons §8).
        await page.evaluate(() => {
            const w = window as unknown as { __said: string[] };
            w.__said = [];
            new MutationObserver(() => {
                const o = document.querySelector('#tree-container > .canvas-busy');
                if (o && !document.getElementById('research-changes-panel')) w.__said.push(o.textContent ?? '');
            }).observe(document.getElementById('tree-container')!, { childList: true, subtree: true, characterData: true });
        });
        await page.locator('#research-item-changes').click();
        await expect(panel).toBeVisible();
        expect(await page.evaluate(() => (window as unknown as { __said: string[] }).__said)).toContain('Finding the changes…');
        // A name selects the person and closes the panel.
        await panel.locator('.research-changes-name').click();
        await expect(panel).toHaveCount(0);

        // Sent and written: "What was written ›" lists the same person, ticked.
        await page.evaluate(() => window.Strom.UI.researchSyncAction('send'));
        await expect.poll(() => b.posts.length).toBe(1);
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'written');
        await block(page).getByRole('menuitem', { name: 'What was written ›' }).click();
        await expect(panel.locator('.research-changes-title')).toContainText('Written');
        await expect(panel.locator('.research-changes-name')).toHaveText('Jan Fíšek');
        await expect(panel.locator('.research-changes-icon')).toHaveText('✓');
        // Nothing left to send: no split part.
        await page.keyboard.press('Escape');
        await expect(more).toHaveCount(0);
    });

    test('a write once seen in the menu is no news after a reload or the bridge started again; the next write is (1028)', async ({ page }) => {
        await openResearch(page);
        const b = await fakeBridge(page, { syncReply: { status: 200, body: { ok: true, inbox: false, changes: 1, applied: 1, input: 'I0042' } } });
        await poll(page);
        await editJan(page, 'Kolín');
        await page.evaluate(() => window.Strom.UI.researchSyncAction('send'));
        await expect.poll(() => b.posts.length).toBe(1);
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'written');
        await expect(block(page).getByRole('menuitem', { name: 'What was written ›' })).toBeVisible();
        // Seen: the menu closed, then opened again — in sync, no "What was written" as news.
        await page.evaluate(() => window.Strom.UI.closeResearchMenu());
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'inSync');
        await expect(block(page)).toContainText('In sync with the research');
        await expect(block(page).getByRole('menuitem', { name: 'What was written ›' })).toHaveCount(0);
        await page.evaluate(() => window.Strom.UI.closeResearchMenu());

        // The bridge started again (an update) and its record closes the same write anew, at the research's time.
        await page.evaluate(() => {
            const key = `strom-research-auto:${window.Strom.TreeManager.getActiveTreeId()}`;
            const st = JSON.parse(localStorage.getItem(key) ?? '{}');
            st.lastWritten = { ...st.lastWritten, at: '2026-10-24T08:52:00.000Z' };
            localStorage.setItem(key, JSON.stringify(st));
        });
        await reloadApp(page);
        await poll(page);
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'inSync');
        await page.evaluate(() => window.Strom.UI.closeResearchMenu());

        // Another write: news again.
        b.syncReply = { status: 200, body: { ok: true, inbox: false, changes: 1, applied: 1, input: 'I0043' } };
        await editJan(page, 'Brno');
        await page.evaluate(() => window.Strom.UI.researchSyncAction('send'));
        await expect.poll(() => b.posts.length).toBe(2);
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'written');
    });

    test('a write with changes not written and a conflict no longer open: seen once, never news again after a restart (1031)', async ({ page }) => {
        await openResearch(page);
        // Written 16 of 18: two removals the research only noted, and a conflict about Jan (decided since: not open here).
        const b = await fakeBridge(page, { syncReply: { status: 200, body: { ok: true, inbox: false, changes: 18, applied: 16, input: 'I0042',
            conflicts: [{ id: 'X0007', person: 'P0003', fact: 'NAME' }],
            notWritten: [{ kind: 'fact.gone', person: 'P0003', fact: 'RESI', why: 'report' }, { kind: 'fact.gone', person: 'P0003', fact: 'RESI', why: 'report' }] } } });
        await poll(page);
        await editJan(page, 'Kolín');
        await page.evaluate(() => window.Strom.UI.researchSyncAction('send'));
        await expect.poll(() => b.posts.length).toBe(1);
        const auto = () => page.evaluate(() => JSON.parse(localStorage.getItem(`strom-research-auto:${window.Strom.TreeManager.getActiveTreeId()}`) ?? '{}'));
        await expect.poll(async () => (await auto()).lastWritten?.conflicts).toBe(1);
        const dot = page.locator('#research-menu-signal[data-signal="attention"]');
        await expect(dot).toBeVisible();
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'notWritten');
        await expect(block(page)).toHaveClass(/research-sync-block--warn/);
        expect((await auto()).writtenSeen).toBeUndefined();
        // The menu showing "Written 16, not written 2" closed, its list never opened: the write was seen.
        await page.evaluate(() => window.Strom.UI.closeResearchMenu());
        const intake = (await auto()).lastWritten.intake;
        expect((await auto()).writtenSeen).toBe(intake);

        // No news after every restart: no dot on the Research button, the block quiet until the next send.
        for (let i = 0; i < 2; i++) {
            await reloadApp(page);
            await poll(page);
            await openResearchMenu(page);
            await expect(block(page)).toHaveAttribute('data-state', 'notWritten');
            await expect(block(page)).toHaveClass(/research-sync-block--neutral/);
            await page.evaluate(() => window.Strom.UI.closeResearchMenu());
            await expect(dot).toHaveCount(0);
        }

        // The list says why, and where it can be settled.
        await page.evaluate(() => window.Strom.UI.showResearchChanges('written'));
        const panel = page.locator('#research-changes-panel');
        await expect(panel.locator('.research-changes-why')).toHaveText(Array(2).fill(
            'removed here only: the research noted the removal but deletes nothing by itself; it can be deleted in the research'));
        await page.keyboard.press('Escape');

        // Such a write never marked seen, by an older version that kept no list of what was not written (Milan's case
        // of 28 Oct): shown once more, then never news again, though the count of its conflict outlived it.
        await page.evaluate(() => {
            const key = `strom-research-auto:${window.Strom.TreeManager.getActiveTreeId()}`;
            const st = JSON.parse(localStorage.getItem(key) ?? '{}');
            delete st.notWritten;
            delete st.writtenSeen;
            localStorage.setItem(key, JSON.stringify(st));
        });
        await reloadApp(page);
        await poll(page);
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'written');
        await expect(block(page).getByRole('menuitem', { name: 'What was written ›' })).toBeVisible();
        await page.evaluate(() => window.Strom.UI.closeResearchMenu());
        await reloadApp(page);
        await poll(page);
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'inSync');
    });

    test('a phone: the write shown on the More sheet\'s research page is seen when the sheet closes or the page is left (1028)', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await openResearch(page);
        const b = await fakeBridge(page, { syncReply: { status: 200, body: { ok: true, inbox: false, changes: 1, applied: 1, input: 'I0042' } } });
        await poll(page);
        const sheet = page.locator('.bottom-sheet-menu');
        const body = page.locator('#research-sheet-menu');
        const openSheetPage = async (): Promise<void> => {
            await page.locator('#bb-view-more').click();
            await expect(sheet).toBeVisible();
            await page.locator('#research-sheet-all').click();
            await expect(body).toBeVisible();
        };
        await editJan(page, 'Kolín');
        await page.evaluate(() => window.Strom.UI.researchSyncAction('send'));
        await expect.poll(() => b.posts.length).toBe(1);
        await openSheetPage();
        await expect(body.locator('#research-sync-block')).toHaveAttribute('data-state', 'written');
        // Closed by a tap outside the sheet: seen, as when the toolbar's menu closes.
        await page.mouse.click(195, 20);
        await expect(sheet).toHaveCount(0);
        await openSheetPage();
        await expect(body.locator('#research-sync-block')).toHaveAttribute('data-state', 'inSync');
        await expect(body.locator('#research-sync-block')).toContainText('In sync with the research');
        await page.mouse.click(195, 20);
        await expect(sheet).toHaveCount(0);

        // Another write, its page left by "‹": seen too.
        b.syncReply = { status: 200, body: { ok: true, inbox: false, changes: 1, applied: 1, input: 'I0043' } };
        await editJan(page, 'Brno');
        await page.evaluate(() => window.Strom.UI.researchSyncAction('send'));
        await expect.poll(() => b.posts.length).toBe(2);
        await openSheetPage();
        await expect(body.locator('#research-sync-block')).toHaveAttribute('data-state', 'written');
        await body.locator('.research-menu-back').click();
        await expect(body).toBeHidden();
        await page.locator('#research-sheet-all').click();
        await expect(body.locator('#research-sync-block')).toHaveAttribute('data-state', 'inSync');
    });

    test('Esc closes What will be sent even when pressed the moment it opens (before any timer of the page ran)', async ({ page }) => {
        await openResearch(page, { edit: true });
        await fakeBridge(page);
        await poll(page);
        await page.evaluate(() => window.Strom.UI.refreshResearchSyncUi());
        await expect(page.locator('#research-sync-send-more')).toHaveText(/1/);
        // Opened and Esc in one go: a busy page takes the key before a timer set when it opened.
        const open = await page.evaluate(() => {
            window.Strom.UI.toggleResearchChanges();
            const shown = !!document.getElementById('research-changes-panel');
            document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
            return shown;
        });
        expect(open).toBe(true);
        await expect(page.locator('#research-changes-panel')).toHaveCount(0);
    });

    test('a new version over unsent changes names the people it would overwrite', async ({ page }) => {
        await openResearch(page, { edit: true });
        await fakeBridge(page, { head: NEW_HEAD, treeGed: researchGed(NEW_HEAD) });
        await poll(page);
        await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
        const dialog = page.locator('#confirmation-modal');
        await expect(dialog).toContainText("The research doesn't have these changes yet. Loading without sending would overwrite them:");
        await expect(dialog).toContainText('• Jan Fíšek (birth)');
    });

    test('a tree in step with the research: nothing to tell, no split part', async ({ page }) => {
        await openResearch(page);
        await fakeBridge(page);
        await poll(page);
        await expect(page.locator('#research-sync-send-more')).toHaveCount(0);
        expect(await page.evaluate(() => window.Strom.UI.researchChangesNow())).toEqual([]);
    });

    test('What will be sent opened first thing after a reload says what it said before it, not "cannot be told exactly"', async ({ page }) => {
        await openResearch(page);
        await fakeBridge(page);
        await poll(page);
        const before = await shownChanges(page);
        // A tree just taken from the research, unchanged: nothing to send, and no Send.
        expect(before).toEqual({ sub: 'Nothing to send: the tree is in step with the research.', inexact: 0, send: 0 });
        await reloadApp(page);
        await expect(card(page, 'Jan')).toBeVisible();
        expect(await shownChanges(page)).toEqual(before);
    });

    test('a tree taken from the research over ?import-url=: nothing to send right away and after a reload, never "0 people" with Send', async ({ page }) => {
        await openApp(page);
        await fakeBridge(page);
        await page.goto(`/strom.html?import-url=${encodeURIComponent(`${BRIDGE}/tree.ged`)}`);
        await expect(card(page, 'Jan')).toBeVisible();
        await expect.poll(() => page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.research?.head ?? '')).not.toBe('');
        // Sending by hand chosen, so the one-time question does not come over the panel (its own tests take it).
        await page.evaluate(() => {
            const tm = window.Strom.TreeManager;
            const id = tm.getActiveTreeId()!;
            tm.patchResearchLink(id, { sendMode: 'manual' });
            localStorage.setItem(`strom-research-auto:${id}`, JSON.stringify({ ...JSON.parse(localStorage.getItem(`strom-research-auto:${id}`) ?? '{}'), modeAsked: true }));
        });
        const nothing = { sub: 'Nothing to send: the tree is in step with the research.', inexact: 0, send: 0 };
        expect(await shownChanges(page)).toEqual(nothing);
        // Asked about to send too (the tree's settings, "What will be sent" first): the same.
        expect(await shownChanges(page, true)).toEqual(nothing);
        await reloadApp(page);
        await expect(card(page, 'Jan')).toBeVisible();
        expect(await shownChanges(page)).toEqual(nothing);
        // An edit: listed, with Send.
        await editJan(page, 'Kolín');
        expect(await shownChanges(page)).toEqual({ sub: expect.stringMatching(/^1 person · changed since /), inexact: 0, send: 1 });
    });
});

test.describe('changes per person after a send the research took nothing from', () => {
    test.use({ viewport: DESKTOP });

    test('1223: an event with its origin deleted and sent, the page opened again: nothing to send; a tree left "not taken" by it is in step again', async ({ page }) => {
        await openResearch(page, { ged: researchGed(undefined, ['1 OCCU mlynář', '2 DATE 1890', '2 _STROM_ORIGIN research']) });
        const b = await fakeBridge(page, { syncReply: { status: 200, body: { ok: true, inbox: false, changes: 1, applied: 1, input: 'I0042' } } });
        await poll(page);
        const origins = await page.evaluate(() => {
            const dm = window.Strom.DataManager;
            const jan = Object.values(dm.getData().persons).find((p: any) => p.firstName === 'Jan') as any;
            const had = Object.keys(jan.researchOrigins ?? {});
            dm.removeLifeEvent(jan.id, jan.events[0].id);
            return had;
        });
        expect(origins.some(o => o.startsWith('event:'))).toBe(true);
        await page.evaluate(() => window.Strom.UI.researchSyncAction('send'));
        await expect.poll(() => b.posts.length).toBe(1);
        const state = () => page.evaluate(() => (window.Strom.UI as any).currentResearchSyncState().kind as string);
        await expect.poll(state).toBe('written');

        await reloadApp(page);
        await expect(card(page, 'Jan')).toBeVisible();
        await poll(page);
        expect(['written', 'inSync']).toContain(await state());
        await expect(page.locator('#research-sync-send')).toHaveCount(0);

        // The kept copy of the research's version read first: read only after the patch, it settles the tree at once
        // (the copy has all of it), and "not taken" is never seen.
        await page.evaluate(() => window.Strom.UI.researchChangesReady());
        // As the app before left it: sent again with nothing to take, the send not known as the same state.
        await page.evaluate(() => {
            const tm = window.Strom.TreeManager as any;
            const id = tm.getActiveTreeId();
            const { repeat: _r, ...sent } = tm.getTreeMetadata(id).research.sent;
            tm.patchResearchLink(id, { sent: { ...sent, changes: 0, over: true } });
            return tm.flush();
        });
        expect(await state()).toBe('notTaken');
        await reloadApp(page);
        await expect(card(page, 'Jan')).toBeVisible();
        await poll(page);
        await expect.poll(state).not.toBe('notTaken');
        expect(b.posts).toHaveLength(1);
    });

    test('N40: a written send, then one the research took nothing from: the block counts the people, What will be sent lists them, after a reload and another edit too', async ({ page }) => {
        await openResearch(page);
        const b = await fakeBridge(page, { syncReply: { status: 200, body: { ok: true, inbox: false, changes: 1, applied: 1, input: 'I0042' } } });
        await poll(page);
        // First a send the research wrote.
        await editJan(page, 'Kolín');
        await page.evaluate(() => window.Strom.UI.researchSyncAction('send'));
        await expect.poll(() => b.posts.length).toBe(1);
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'written');
        // Then one it took nothing from.
        b.syncReply = { status: 200, body: { ok: true, inbox: false, changes: 0, applied: 0, input: 'I0043' } };
        await editJan(page, 'Brno');
        await page.evaluate(() => window.Strom.UI.researchSyncAction('send'));
        await expect.poll(() => b.posts.length).toBe(2);

        const panel = page.locator('#research-changes-panel');
        const listed = async () => {
            await openResearchMenu(page, { expandMore: true });
            await expect(block(page)).toHaveAttribute('data-state', 'notTaken');
            await expect(block(page)).toContainText('nothing new from the last send');
            await expect(block(page)).toContainText('1 person changed');
            await page.locator('#research-item-changes').click();
            await expect(panel.locator('.research-changes-title')).toHaveText('What will be sent');
            await expect(panel.locator('.research-changes-row')).toHaveCount(1);
            await expect(panel.locator('.research-changes-name')).toHaveText('Jan Fíšek');
            await expect(panel.locator('.research-changes-kinds')).toHaveText('birth');
            await page.keyboard.press('Escape');
            await expect(panel).toHaveCount(0);
            // The toolbar's Send carries the count.
            await expect(page.locator('#research-sync-send-more')).toHaveText(/1/);
        };
        await listed();

        // After a reload: the same.
        await reloadApp(page);
        await expect(card(page, 'Jan')).toBeVisible();
        await poll(page);
        await listed();

        // Another edit: still listed against the research's version.
        await editJan(page, 'Plzeň');
        await page.evaluate(() => window.Strom.UI.refreshResearchSyncUi());
        await expect(page.locator('#research-sync-send-more')).toHaveText(/1/);
        await page.locator('#research-sync-send-more').click();
        await expect(panel.locator('.research-changes-row')).toHaveCount(1);
        await expect(panel.locator('.research-changes-name')).toHaveText('Jan Fíšek');
        await expect(panel.locator('.research-changes-kinds')).toHaveText('birth');
    });
});

test.describe('what will be sent beyond the people', () => {
    test.use({ viewport: DESKTOP });

    /** Jan's birth in Kolín, two new sources and the register retitled, the marriage's evidence, Kolín's coordinates, a variant. */
    async function sample(page: import('@playwright/test').Page, extraSources = 0): Promise<void> {
        await editJan(page, 'Kolín');
        await page.evaluate((extra) => {
            const dm = window.Strom.DataManager;
            dm.addSource({ title: 'Sčítání lidu 1921' });
            dm.addSource({ title: 'Pozemková kniha Čapkov', transcript: 'Josef Fíšek, chalupník' });
            for (let i = 1; i <= extra; i++) dm.addSource({ title: `Urbář ${String(i).padStart(2, '0')}` });
            const s1 = Object.values(dm.getData().sources ?? {}).find((s: any) => s.title === 'Oddací matrika Čapkov') as any;
            dm.updateSource(s1.id, { title: 'Oddací matrika Čapkov 1880–1890' });
            const u = Object.values(dm.getData().partnerships)[0] as any;
            // The main relationship is the app's setting, no change to send (K077); the marriage's evidence is one.
            dm.updatePartnership(u.id, { isPrimary: true });
            u.startStatus = 'probable';
            dm.setPlaceGeos(new Map([['kolin', { lat: 50.0281, lon: 15.2006 }]]));
            dm.addSurnameGroup(['Fíšek', 'Fischek']);
            window.Strom.UI.refreshResearchSyncUi();
        }, extraSources);
    }

    test('sections in order, the count beyond the people, the context of a source, places expanded', async ({ page }) => {
        await openResearch(page);
        await fakeBridge(page);
        await poll(page);
        await sample(page);
        const more = page.locator('#research-sync-send-more');
        await expect(more).toHaveText(/7/);
        await expect(more).toHaveAttribute('aria-label', 'Show what will be sent (1 person · 6 other changes)');
        await more.click();
        const panel = page.locator('#research-changes-panel');
        await expect(panel.locator('.research-changes-sub')).toContainText('1 person · 6 other changes');
        await expect(panel.locator('.research-changes-inexact')).toHaveCount(0);
        await expect(panel.locator('.research-changes-section')).toHaveText(['People · 1', 'Sources · 3', 'Couples · 1', 'Places · 1', 'Surname variants · 1']);
        const sources = panel.locator('[data-kind="source"]');
        await expect(sources).toHaveCount(3);
        await expect(sources.nth(0)).toContainText('Oddací matrika Čapkov 1880–1890');
        await expect(sources.nth(0).locator('.research-changes-kinds')).toHaveText('title');
        await expect(sources.nth(0).locator('.research-changes-ctx')).toHaveText('not cited');
        await expect(sources.nth(1).locator('.research-changes-kinds')).toHaveText('new · transcript');
        await expect(panel.locator('[data-kind="couple"] .research-changes-name')).toHaveText('Josef Fíšek and Anna Svobodová');
        await expect(panel.locator('[data-kind="couple"] .research-changes-kinds')).toHaveText('marriage evidence');
        await expect(panel.locator('[data-kind="variants"]')).toContainText('for the surname Fíšek');
        // Places: one summary row, its list on demand.
        const toggle = panel.locator('[data-toggle="places"]');
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await expect(panel.locator('#research-changes-detail-places')).toBeHidden();
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await expect(panel.locator('#research-changes-detail-places .research-changes-detail-row')).toHaveText(['Kolín50.028, 15.201']);
        await expect(panel).toBeVisible();
    });

    test('a long section shows three, "+ N more" adds the rest', async ({ page }) => {
        await openResearch(page);
        await fakeBridge(page);
        await poll(page);
        await sample(page, 8);
        await page.locator('#research-sync-send-more').click();
        const panel = page.locator('#research-changes-panel');
        await expect(panel.locator('[data-section="sources"]')).toHaveText('Sources · 11');
        await expect(panel.locator('[data-kind="source"]')).toHaveCount(3);
        const moreBtn = panel.locator('[data-more="sources"]');
        await expect(moreBtn).toHaveText('+ 8 more');
        await moreBtn.click();
        await expect(panel.locator('[data-kind="source"]')).toHaveCount(11);
        await expect(moreBtn).toHaveCount(0);
        // The people's section of one: no grouping.
        await expect(panel.locator('[data-kind="person"]')).toHaveCount(1);
    });

    test('a source opens its viewer over the panel; Esc closes the viewer first; a couple centres the tree and closes the panel', async ({ page }) => {
        await openResearch(page);
        await fakeBridge(page);
        await poll(page);
        await sample(page);
        await page.locator('#research-sync-send-more').click();
        const panel = page.locator('#research-changes-panel');
        const viewer = page.locator('#source-viewer-modal');
        const row = panel.locator('[data-kind="source"] button.research-changes-name').first();
        await row.click();
        await expect(viewer).toHaveClass(/active/);
        await expect(panel).toBeVisible();
        // A click inside the viewer leaves the panel.
        await viewer.locator('.modal').click({ position: { x: 20, y: 20 } });
        await expect(panel).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(viewer).not.toHaveClass(/active/);
        await expect(panel).toBeVisible();
        await expect(row).toBeFocused();
        // A couple: the tree centred on its first partner, the panel closed.
        await panel.locator('[data-kind="couple"] button.research-changes-name').click();
        await expect(panel).toHaveCount(0);
    });

    test('what the research does not read is tagged "app only"; after the send: not written by type, written, app only quietly', async ({ page }) => {
        await openResearch(page);
        const b = await fakeBridge(page, { syncReply: { status: 200, body: { ok: true, inbox: false, changes: 7, applied: 3, input: 'I0043' } } });
        await poll(page);
        await sample(page);
        await page.locator('#research-sync-send-more').click();
        const panel = page.locator('#research-changes-panel');
        // The marriage's evidence and the surname variants stay in the app; sources, places and people are read.
        await expect(panel.locator('[data-kind="couple"] .research-changes-tag')).toHaveText('app only');
        await expect(panel.locator('[data-kind="couple"] .research-changes-tag')).toHaveAttribute('title', 'The research does not read this; it stays in the app only.');
        await expect(panel.locator('[data-kind="variants"] .research-changes-tag')).toHaveText('app only');
        await expect(panel.locator('[data-kind="source"] .research-changes-tag, [data-kind="places"] .research-changes-tag, [data-kind="person"] .research-changes-tag')).toHaveCount(0);
        await page.keyboard.press('Escape');

        // The research names a source by its number, one new source by the sent file's xref, a place by its name.
        b.onWrite = () => ({ head: 'd6d6d6d6d6d6', ged: researchGed('d6d6d6d6d6d6') });
        b.replyExtra = (posted) => {
            const xref = /0 (@[^@]+@) SOUR\n1 TITL Pozemková kniha Čapkov/.exec(posted)?.[1] ?? '@X@';
            return { notWritten: [
                { kind: 'source.title', source: 'S0001', why: 'report' },
                { kind: 'source.new', source: xref, why: 'pick' },
                { kind: 'place.coords', place: 'Kolín' },
                { kind: 'couple.edit', family: 'F0001' },
            ] };
        };
        await page.evaluate(() => window.Strom.UI.researchSyncAction('send'));
        await expect.poll(() => b.posts.length).toBe(1);
        // The post is counted when it goes; the panel reads the answer once it is taken.
        await expect.poll(() => page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.research?.sent?.state)).toBe('written');
        await page.evaluate(() => window.Strom.UI.showResearchChanges('written'));
        await expect(panel.locator('.research-changes-section.is-warn')).toHaveText('Not written · 4');
        const not = panel.locator('.research-changes-row.is-not-written');
        await expect(not).toHaveCount(4);
        await expect(not.nth(0).locator('.research-changes-type')).toHaveText('source');
        await expect(not.nth(0).locator('.research-changes-name')).toHaveText('Oddací matrika Čapkov 1880–1890');
        await expect(not.nth(0).locator('.research-changes-kinds')).toHaveText('title');
        await expect(not.nth(1).locator('.research-changes-name')).toHaveText('Pozemková kniha Čapkov');
        await expect(not.nth(1)).toContainText('no common ground: choose in the research');
        await expect(not.nth(2).locator('.research-changes-type')).toHaveText('places');
        await expect(not.nth(2).locator('.research-changes-name')).toHaveText('Kolín');
        // A couple's item: the app has no families of the research — counted, not named.
        await expect(not.nth(3).locator('.research-changes-name')).toHaveText('1 change the research did not name');
        // Written: Jan and the census; the sources and the place named above are not claimed.
        const written = panel.locator('.research-changes-list.is-quiet').first();
        await expect(written.locator('.research-changes-name')).toHaveText(['Jan Fíšek', 'Sčítání lidu 1921']);
        // What the research does not read: a quiet section of its own.
        await expect(panel.locator('[data-section="appOnly"]')).toHaveText('App only · 2');
        await expect(panel.locator('[data-group="appOnly"] .research-changes-type')).toHaveText(['couple', 'variants']);
        await expect(panel.locator('[data-group="appOnly"] .research-changes-name')).toHaveText(['Josef Fíšek and Anna Svobodová', '1 new variant']);
        // A source in the not written list opens its viewer.
        await not.nth(0).locator('button.research-changes-name').click();
        await expect(page.locator('#source-viewer-modal')).toHaveClass(/active/);
    });

    test('phone: the checkbox above Close and Send side by side', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await openResearch(page);
        await fakeBridge(page);
        await poll(page);
        await sample(page);
        await page.evaluate(() => {
            const id = window.Strom.TreeManager.getActiveTreeId()!;
            const k = `strom-research-auto:${id}`;
            const v = JSON.parse(localStorage.getItem(k) ?? '{}');
            delete v.skipPreview;
            localStorage.setItem(k, JSON.stringify(v));
            window.Strom.UI.showResearchChanges('send', { confirm: true });
        });
        const foot = page.locator('#research-changes-panel .research-changes-foot');
        await expect(foot).toHaveCSS('display', 'grid');
        const [skip, close, send] = await Promise.all([
            foot.locator('.research-changes-skip').boundingBox(), foot.locator('[data-act="close"]').boundingBox(), foot.locator('[data-act="send"]').boundingBox(),
        ]);
        expect(skip!.y + skip!.height).toBeLessThanOrEqual(close!.y + 1);
        expect(Math.abs(close!.y - send!.y)).toBeLessThan(2);
        const panelBox = await page.locator('#research-changes-panel').boundingBox();
        expect(panelBox!.width).toBeLessThanOrEqual(390 - 16 + 1);
    });

    for (const viewport of [{ width: 390, height: 844 }, { width: 1024, height: 700 }]) {
        test(`${viewport.width}px: an Undo pill right after an edit leaves Close and Send clickable`, async ({ page }) => {
            await page.setViewportSize(viewport);
            await openResearch(page);
            await fakeBridge(page);
            await poll(page);
            await sample(page, 8);
            await page.evaluate(() => {
                window.Strom.UI.showUndoToast('Edited Jan Fíšek: birth date, birth place and the occupation');
                window.Strom.UI.showResearchChanges('send', { confirm: true });
            });
            const pill = page.locator('.undo-toast.show');
            await expect(pill).toBeVisible();
            const panel = page.locator('#research-changes-panel');
            const send = panel.locator('[data-act="send"]');
            const close = panel.locator('[data-act="close"]');
            // All eleven sources: a list longer than the window.
            await panel.locator('[data-more="sources"]').click();
            await expect(panel.locator('[data-kind="source"]')).toHaveCount(11);
            // Nothing on top of either button: a trial click reaches it.
            await send.click({ trial: true, timeout: 2000 });
            await close.click({ trial: true, timeout: 2000 });
            const [panelBox, pillBox] = await Promise.all([panel.boundingBox(), pill.boundingBox()]);
            expect(panelBox!.y + panelBox!.height).toBeLessThanOrEqual(pillBox!.y);
            // The pill gone, the panel takes the room back.
            await page.evaluate(() => window.Strom.UI.dismissUndoToast());
            await expect(page.locator('.undo-toast')).toHaveCount(0);
            await expect.poll(async () => (await panel.boundingBox())!.height).toBeGreaterThan(panelBox!.height);
        });
    }

    /**
     * Where "What will be sent" opens without Send in the toolbar (1024 px: the
     * bottom-bar regime hides ⋯ too): at the right under the toolbar, never over
     * it, and its foot above the Undo pill that is showing, also when a second
     * change came right after the first (the first pill still fading out).
     */
    test('1024px: the panel under the toolbar, its foot above the current Undo pill', async ({ page }) => {
        await page.setViewportSize({ width: 1024, height: 700 });
        await openResearch(page);
        await fakeBridge(page);
        await poll(page);
        await sample(page, 8);
        const at = await page.evaluate(() => {
            window.Strom.UI.showUndoToast('Edited');
            window.Strom.UI.showUndoToast('Edited Jan Fíšek: birth date, birth place and the occupation');
            window.Strom.UI.showResearchChanges('send', { confirm: true });
            const panel = document.getElementById('research-changes-panel')!.getBoundingClientRect();
            const toolbar = document.querySelector('.toolbar')!.getBoundingClientRect();
            const pills = Array.from(document.querySelectorAll<HTMLElement>('.undo-toast'));
            const pill = pills[pills.length - 1];
            const r = pill.getBoundingClientRect();
            return {
                pills: pills.length,
                panelTop: panel.top, panelBottom: panel.bottom, panelRight: panel.right,
                toolbarBottom: toolbar.bottom,
                pillRestTop: pill.classList.contains('show') ? r.top : r.top - 12,
            };
        });
        expect(at.pills).toBeGreaterThanOrEqual(2);
        expect(at.panelTop).toBeGreaterThanOrEqual(at.toolbarBottom);
        expect(at.panelRight).toBeGreaterThan(1024 / 2);
        expect(at.panelBottom).toBeLessThanOrEqual(at.pillRestTop);
    });

    /**
     * The panel placed while a new Undo pill is still rising (it has its show
     * class, but sits up to 12px low): the foot still keeps clear of where the
     * pill comes to rest. A slowed rise holds that moment for the test.
     */
    test('1024px: the panel placed mid-rise of the Undo pill keeps clear of its resting place', async ({ page }) => {
        await page.setViewportSize({ width: 1024, height: 700 });
        await openResearch(page);
        await fakeBridge(page);
        await poll(page);
        await sample(page, 8);
        await page.addStyleTag({ content: '.undo-toast { transition-duration: 6s !important; }' });
        await page.evaluate(() => window.Strom.UI.showResearchChanges('send', { confirm: true }));
        const panel = page.locator('#research-changes-panel');
        await panel.locator('[data-more="sources"]').click();
        await expect(panel.locator('[data-kind="source"]')).toHaveCount(11);
        await page.evaluate(() => window.Strom.UI.showUndoToast('Edited Jan Fíšek: birth date, birth place and the occupation'));
        const lift = () => page.evaluate(() => {
            const pill = document.querySelector<HTMLElement>('.undo-toast.show');
            const t = pill ? getComputedStyle(pill).transform : 'none';
            return t === 'none' ? 0 : new DOMMatrix(t).m42;
        });
        // Shown and on its way up, still well below its resting place.
        await expect.poll(lift).toBeGreaterThan(4);
        const at = await page.evaluate(() => {
            window.Strom.UI.positionResearchChanges();
            const pill = document.querySelector<HTMLElement>('.undo-toast.show')!;
            const m42 = new DOMMatrix(getComputedStyle(pill).transform).m42;
            return {
                lift: m42,
                panelBottom: document.getElementById('research-changes-panel')!.getBoundingClientRect().bottom,
                pillRestTop: pill.getBoundingClientRect().top - m42,
            };
        });
        expect(at.lift).toBeGreaterThan(2);
        expect(at.panelBottom).toBeLessThanOrEqual(at.pillRestTop);
    });

    test('1440px: the panel under its Send, clear of the toolbar', async ({ page }) => {
        await openResearch(page);
        await fakeBridge(page);
        await poll(page);
        await sample(page);
        await page.evaluate(() => window.Strom.UI.showResearchChanges('send', { confirm: true }));
        const at = await page.evaluate(() => ({
            panelTop: document.getElementById('research-changes-panel')!.getBoundingClientRect().top,
            toolbarBottom: document.querySelector('.toolbar')!.getBoundingClientRect().bottom,
        }));
        expect(at.panelTop).toBeGreaterThanOrEqual(at.toolbarBottom);
    });
});
