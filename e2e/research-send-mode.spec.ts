import { test, expect, Page } from '@playwright/test';
import { editJan, fakeBridge, FakeBridge, links, UUID, openResearch, openResearchMenu, poll, researchGed, NEW_HEAD, HEAD } from './research-bridge.js';

/**
 * How changes go to the research, as one set of cards everywhere (the
 * hand-over, the one-time question, Research for this tree), no "trial" tag
 * any more, and what "only load" leaves out (data protection, 3.9).
 */

const ACCEPTS = { mode: 'research', sync: { auto: 'write' }, sources: true, verified: true, media: null };

async function manualTree(page: Page, time?: Date): Promise<FakeBridge> {
    await page.clock.install(time ? { time } : undefined);
    await openResearch(page);
    const bridge = await fakeBridge(page, { accepts: ACCEPTS });
    await poll(page);
    return bridge;
}

const treeId = (page: Page) => page.evaluate(() => window.Strom.TreeManager.getActiveTreeId()!);
const settings = (page: Page) => page.locator('#research-tree-settings-modal');

/** The hand-over dialog for the open tree, as ?adopt= opens it (not answered here). */
async function openHandOver(page: Page): Promise<void> {
    await page.evaluate(() => {
        const ui = window.Strom.UI as unknown as { askResearchAdopt: (t: unknown, o: unknown, d: unknown) => Promise<unknown>; __adopt: unknown };
        const tm = window.Strom.TreeManager;
        void ui.askResearchAdopt(tm.getActiveTreeMetadata(), { name: 'Fíškovi' }, window.Strom.DataManager.getData())
            .then(v => { ui.__adopt = v; });
    });
    await expect(page.locator('#research-adopt-modal')).toBeVisible();
}

test.describe('no "trial" tag', () => {
    test('the research is out of trial: no tag, note or sentence in the Research menu, Research for this tree and the hand-over', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await manualTree(page);
        await openResearchMenu(page);
        const foot = page.locator('#research-menu #research-menu-foot');
        await expect(foot).toHaveText('continues in the research');
        await expect(page.locator('.research-trial-tag')).toHaveCount(0);
        await page.evaluate(() => window.Strom.UI.closeActionsMenu());

        await page.evaluate(() => window.Strom.UI.researchActionTreeSettings());
        await expect(settings(page)).toBeVisible();
        await expect(settings(page)).not.toContainText('trial');
        await expect(page.locator('.research-trial-tag, .research-trial-sentence, #research-trial-note')).toHaveCount(0);
        await settings(page).locator('#research-tree-settings-x').click();

        await openHandOver(page);
        await expect(page.locator('#research-adopt-modal .research-title-row h2')).toBeVisible();
        await expect(page.locator('.research-trial-tag')).toHaveCount(0);
    });
});

test.describe('the hand-over', () => {
    for (const vp of [{ width: 1366, height: 768 }, { width: 500, height: 640 }]) {
        test(`Hand over stays in view at ${vp.width} × ${vp.height}; by hand chosen, Recommended; what goes over; the backup said`, async ({ page }) => {
            await page.setViewportSize(vp);
            await manualTree(page);
            await openHandOver(page);
            const dialog = page.locator('#research-adopt-modal');
            const confirm = dialog.locator('#research-adopt-confirm');
            await expect(confirm).toBeVisible();
            const bottom = await confirm.evaluate(el => el.getBoundingClientRect().bottom);
            expect(bottom).toBeLessThanOrEqual(vp.height);
            await expect(dialog.locator('input[value="manual"]')).toBeChecked();
            await expect(dialog.locator('label:has(input[value="manual"])')).toContainText('Recommended');
            await expect(dialog.locator('.research-send-principles.is-boxed')).toBeVisible();
            await expect(dialog).toContainText('Change it any time: Research → Other actions → Research for this tree…');
            if (vp.width >= 640) {
                await expect(dialog.locator('.research-adopt-tiles')).toBeVisible();
                await expect(dialog.locator('.research-adopt-counts-line')).toBeHidden();
                await expect(dialog.locator('.research-send-dialog-note')).toHaveText('A backup is saved before handing over.');
            } else {
                // Narrow: the counts as one line under the title, the backup under the sentences.
                await expect(dialog.locator('.research-adopt-tiles')).toBeHidden();
                await expect(dialog.locator('.research-adopt-counts-line')).toBeVisible();
                await expect(dialog.locator('.research-adopt-backup-narrow')).toBeVisible();
                await expect(dialog.locator('.research-send-dialog-note')).toBeHidden();
            }
            await page.keyboard.press('Escape');
            await expect(dialog).toHaveCount(0);
        });
    }
});

test.describe('Research for this tree', () => {
    test('out of "only load" with an edit made meanwhile: what piled up is said there with "What will be sent" (no toast), nothing goes; the effect box only for by hand / by itself', async ({ page }) => {
        const bridge = await manualTree(page);
        const id = await treeId(page);
        await page.evaluate((id) => window.Strom.UI.setResearchSendMode(id as never, 'off'), id);
        await editJan(page);
        await page.evaluate(() => window.Strom.UI.researchActionTreeSettings());
        await expect(settings(page).locator('#research-send-effect')).toBeHidden();
        await expect(settings(page).locator('#research-send-piled')).toBeHidden();
        await expect(settings(page).locator('.research-originals-toggle')).toBeHidden();
        await settings(page).locator('label:has(input[value="manual"])').click();
        const piled = settings(page).locator('#research-send-piled');
        await expect(piled).toContainText('Changed since the last send: 1 person.');
        await expect(settings(page).locator('#research-send-effect')).toBeVisible();
        await expect(page.locator('.toast', { hasText: 'Nothing goes until you send' })).toHaveCount(0);
        expect(bridge.posts).toHaveLength(0);
        // "What will be sent": the preview, without "Send without preview next time" (this first one always shows it).
        await piled.getByRole('button', { name: 'What will be sent' }).click();
        const panel = page.locator('#research-changes-panel');
        await expect(panel).toBeVisible();
        await expect(panel).toContainText('Jan Fíšek');
        await expect(panel.locator('#research-changes-skip')).toHaveCount(0);
        await panel.locator('[data-act="send"]').click();
        await expect.poll(() => bridge.posts.length).toBe(1);
    });

    test('out of "only load": ⋯ → Research says what piled up (neutral), "What will be sent" opens the preview; only load is a quiet line with Change', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        const bridge = await manualTree(page);
        const id = await treeId(page);
        await page.evaluate((id) => window.Strom.UI.setResearchSendMode(id as never, 'off'), id);
        await openResearchMenu(page);
        const block = page.locator('#research-sync-block');
        await expect(block).toHaveAttribute('data-state', 'off');
        await expect(block).toContainText('Changes are not sent to the research');
        await expect(block.getByRole('menuitem', { name: 'Change' })).toBeVisible();
        await page.evaluate(() => window.Strom.UI.closeActionsMenu());
        await editJan(page);
        await page.evaluate((id) => window.Strom.UI.setResearchSendMode(id as never, 'manual'), id);
        await openResearchMenu(page);
        await expect(block).toHaveAttribute('data-state', 'piled');
        await expect(block).toHaveClass(/research-sync-block--neutral/);
        await expect(block).toContainText('Changed since the last send: 1 person.');
        await block.getByRole('menuitem', { name: 'What will be sent' }).click();
        await expect(page.locator('#research-changes-panel')).toBeVisible();
        await expect(page.locator('#research-changes-skip')).toHaveCount(0);
        expect(bridge.posts).toHaveLength(0);
    });

    test('only load: no "Send changes" in the Research menu', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await manualTree(page);
        await openResearchMenu(page);
        await expect(page.locator('#research-item-send')).toBeVisible();
        await page.evaluate(() => window.Strom.UI.closeActionsMenu());
        const id = await treeId(page);
        await page.evaluate((id) => window.Strom.UI.setResearchSendMode(id as never, 'off'), id);
        await openResearchMenu(page);
        await expect(page.locator('#research-menu')).toBeVisible();
        await expect(page.locator('#research-item-send')).toHaveCount(0);
    });
});

test.describe('V-I: changes not in the research while it has a newer version', () => {
    test('Send in the toolbar goes through "What will be sent" and loads nothing (loading only when asked)', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.clock.install();
        await openResearch(page, { edit: true });
        await page.evaluate(() => {
            const key = `strom-research-auto:${window.Strom.TreeManager.getActiveTreeId()}`;
            const st = JSON.parse(localStorage.getItem(key) ?? '{}');
            delete st.skipPreview;
            localStorage.setItem(key, JSON.stringify(st));
        });
        const bridge = await fakeBridge(page, { accepts: ACCEPTS, head: NEW_HEAD, treeGed: researchGed(NEW_HEAD) });
        bridge.syncReply = { status: 200, body: { ok: true, inbox: false, changes: 1, applied: 1, input: 'I0050' } };
        bridge.onWrite = () => ({ head: 'ab12cd34ef56', ged: researchGed('ab12cd34ef56') });
        await poll(page);
        const pill = page.locator('#research-sync-pill');
        await expect(pill).toContainText('Changes not in the research');
        await pill.locator('[data-action="send"]').click();
        const panel = page.locator('#research-changes-panel');
        await expect(panel).toBeVisible();
        expect(bridge.posts).toHaveLength(0);
        await panel.locator('[data-act="send"]').click();
        await expect.poll(() => bridge.posts.length).toBe(1);
        await page.clock.fastForward(5000);
        // Not loaded: the tree still builds on the head it had; the newer version waits for "Load".
        expect(await page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.research?.head)).toBe(HEAD);
        await openResearchMenu(page);
        await expect(page.locator('#research-sync-block')).toHaveAttribute('data-state', 'newer');
        await expect(page.locator('#research-sync-block')).toContainText('A backup is saved before loading.');
    });
});

test.describe('"Export all" now and then (only with a research)', () => {
    const reminder = (page: Page) => page.locator('#actions-export-reminder');
    const DAY = 24 * 3600_000;
    async function openActions(page: Page): Promise<void> {
        await page.evaluate(() => { if (!document.getElementById('actions-menu-dropdown')?.classList.contains('active')) window.Strom.UI.toggleActionsMenu(); });
    }
    const closeActions = (page: Page) => page.evaluate(() => window.Strom.UI.closeActionsMenu());

    test('Backups say when all trees were last exported; Actions remind under Export… at most once a day while not backed up (the first opening), a click rests it three weeks', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        // A local morning: "the same day" an hour later must not cross midnight (a run after 23:00 did).
        await manualTree(page, new Date(2026, 9, 8, 9, 0));
        await page.evaluate(() => window.Strom.UI.showSnapshotsDialog());
        const box = page.locator('#snapshots-export');
        await expect(box).toContainText('Not all trees exported yet');
        await expect(box.getByRole('button', { name: 'Export all' })).toBeVisible();
        await page.evaluate(() => window.Strom.UI.closeSnapshotsDialog());
        // Never exported: under Export… in Actions (not in the Research menu any more).
        await openResearchMenu(page);
        await expect(page.locator('#research-menu')).toBeVisible();
        await expect(page.locator('#research-menu')).not.toContainText('Export all');
        await page.evaluate(() => window.Strom.UI.closeResearchMenu());
        await openActions(page);
        await expect(reminder(page)).toContainText('Not all trees exported yet');
        await expect(page.locator('#actions-export-row + #actions-export-reminder')).toBeVisible();
        // It stays while this opening lasts, a refresh does not take it away.
        await page.evaluate(() => window.Strom.UI.refreshActionMenuBadges());
        await expect(reminder(page)).toBeVisible();
        await closeActions(page);
        // The same day: not again (later openings do not show it).
        await page.clock.fastForward(3_600_000);
        await openActions(page);
        await expect(reminder(page)).toBeHidden();
        await closeActions(page);
        // Every next day while not backed up: once again (no limit of three showings).
        for (let day = 1; day <= 4; day++) {
            await page.clock.fastForward(DAY);
            await openActions(page);
            await expect(reminder(page)).toBeVisible();
            await closeActions(page);
            await openActions(page);
            await expect(reminder(page)).toBeHidden();
            await closeActions(page);
        }
        // Export all from it opens the dialog; then it rests three weeks.
        await page.clock.fastForward(DAY);
        await openActions(page);
        await reminder(page).getByRole('menuitem', { name: 'Export all' }).click();
        await expect(page.locator('#export-all-modal')).toHaveClass(/active/);
        await page.evaluate(() => window.Strom.UI.closeExportAllDialog());
        await page.clock.fastForward(DAY);
        await openActions(page);
        await expect(reminder(page)).toBeHidden();
        await closeActions(page);
        await page.clock.fastForward(21 * DAY);
        await openActions(page);
        await expect(reminder(page)).toBeVisible();
        await closeActions(page);
        // A full "Export all": the date in Backups, no reminder for three weeks.
        await page.evaluate(() => window.Strom.UI.downloadAllTreesJson(null, false, 'full', true));
        await page.clock.fastForward(DAY);
        await openActions(page);
        await expect(reminder(page)).toBeHidden();
        await closeActions(page);
        await page.evaluate(() => window.Strom.UI.showSnapshotsDialog());
        await expect(box).toContainText('Last export of all trees:');
        await page.evaluate(() => window.Strom.UI.closeSnapshotsDialog());
    });

    test('a touch device: the reminder under Export… in More, once a day, its link 44 px tall; no research group there', async ({ browser }) => {
        const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
        const page = await context.newPage();
        await manualTree(page);
        const sheetReminder = page.locator('#sheet-export-reminder');
        await page.evaluate(() => window.Strom.UI.showMoreMenuSheet());
        await expect(sheetReminder).toContainText('Not all trees exported yet');
        // Right under Export… (its row, then the reminder).
        expect(await sheetReminder.evaluate(el => el.previousElementSibling?.textContent ?? '')).toContain('Export…');
        const link = sheetReminder.getByRole('menuitem', { name: 'Export all' });
        expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        // The research runs on a computer: no research group on touch.
        await expect(page.locator('#research-sheet-all')).toHaveCount(0);
        await page.evaluate(() => window.Strom.UI.hideBottomSheet());
        await page.evaluate(() => window.Strom.UI.showMoreMenuSheet());
        await expect(page.locator('.bottom-sheet-menu')).toBeVisible();
        await expect(sheetReminder).toHaveCount(0);
        await page.evaluate(() => window.Strom.UI.hideBottomSheet());
        await page.clock.fastForward(DAY);
        await page.evaluate(() => window.Strom.UI.showMoreMenuSheet());
        await link.click();
        await expect(page.locator('#export-all-modal')).toHaveClass(/active/);
        await expect(page.locator('.bottom-sheet-menu')).toHaveCount(0);
        await context.close();
    });

    test('A3: Export all under Export… is a whole link (no toolbar fill cut to its glyphs), underlined, in light and dark, on hover too', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await manualTree(page);
        const look = (el: Element) => {
            const cs = getComputedStyle(el);
            return { background: cs.backgroundColor, color: cs.color, decoration: cs.textDecorationLine };
        };
        const button = reminder(page).getByRole('menuitem', { name: 'Export all' });
        for (const scheme of ['light', 'dark'] as const) {
            await page.emulateMedia({ colorScheme: scheme });
            await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
            await page.evaluate(() => window.Strom.UI.showSnapshotsDialog());
            const backupsLink = page.locator('#snapshots-export').getByRole('button', { name: 'Export all' });
            await expect(backupsLink).toBeVisible();
            const backupsLook = await backupsLink.evaluate(look);
            await page.evaluate(() => window.Strom.UI.closeSnapshotsDialog());
            // Shown once a day: as if not yet today.
            await page.evaluate(() => localStorage.removeItem('strom-export-reminder'));
            await openActions(page);
            await expect(button).toBeVisible();
            // The ".toolbar button" fill (the menu lives in the toolbar) must not reach it: a fill
            // without padding hugs the line box and cuts the tops and tails of its letters.
            expect(await button.evaluate(look)).toEqual({ ...backupsLook, decoration: 'underline' });
            await button.hover();
            expect((await button.evaluate(look)).background).toBe('rgba(0, 0, 0, 0)');
            // Whole inside its row and inside the menu's visible box.
            const [b, row, menu] = await Promise.all([button, reminder(page), page.locator('#actions-menu-dropdown')].map(l => l.boundingBox()));
            for (const outer of [row!, menu!]) {
                expect(b!.y).toBeGreaterThanOrEqual(outer.y);
                expect(b!.y + b!.height).toBeLessThanOrEqual(outer.y + outer.height);
                expect(b!.x).toBeGreaterThanOrEqual(outer.x);
                expect(b!.x + b!.width).toBeLessThanOrEqual(outer.x + outer.width);
            }
            await page.mouse.move(5, 5);
            await closeActions(page);
        }
    });

    test('a browser without a research tree: no reminder in Backups', async ({ page }) => {
        await page.clock.install();
        await openResearch(page, { bridge: false });
        await page.evaluate(async () => {
            const tm = window.Strom.TreeManager;
            await window.Strom.DataManager.importAsNewTree({ version: 11, persons: {}, partnerships: {} } as never, 'Mrkváskovi');
            for (const t of tm.getTrees()) if (t.research) await tm.deleteTree(t.id);
        });
        await page.evaluate(() => window.Strom.UI.showSnapshotsDialog());
        await expect(page.locator('#snapshots-export')).toBeHidden();
    });
});

test('D of rc.34: switching to a tree without a research shows no state of the last one (at once)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await manualTree(page);
    await editJan(page);
    await page.clock.fastForward(2000);
    const pill = page.locator('#research-sync-pill');
    await expect(pill).toBeVisible();
    const other = await page.evaluate(async () => {
        const tm = window.Strom.TreeManager;
        const id = tm.createTree('Bez výzkumu');
        tm.saveTreeData(id, { version: 11, persons: {}, partnerships: {} } as never);
        return id;
    });
    await page.evaluate((id) => window.Strom.UI.switchToTree(id), other);
    await expect(pill).toBeHidden();
});

test('"Only load from the research" and following live: changes made here are never replaced unasked — the load dialog first, Cancel keeps them', async ({ page }) => {
    const { openResearch, fakeBridge, poll, editJan, researchGed, NEW_HEAD, BRIDGE } = await import('./research-bridge.js');
    await page.setViewportSize({ width: 1440, height: 900 });
    await openResearch(page);
    const bridge = await fakeBridge(page, { accepts: { mode: 'research', sync: { auto: 'off' }, sources: true, verified: true, media: null } });
    await page.evaluate(() => { const tm = window.Strom.TreeManager; tm.patchResearchLink(tm.getActiveTreeId()!, { sendMode: 'off' }); });
    await poll(page);
    await editJan(page, 'Praha');
    bridge.head = NEW_HEAD;
    bridge.treeGed = researchGed(NEW_HEAD);
    const birthPlace = () => page.evaluate(() => (Object.values(window.Strom.DataManager.getData().persons) as any[]).find(p => p.firstName === 'Jan').birthPlace ?? '');
    await page.evaluate((b) => { void window.Strom.UI.startLiveFollow(b); }, BRIDGE);
    const dialog = page.locator('#research-load-modal');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Praha');
    await dialog.locator('#research-load-cancel').click();
    await expect(dialog).toBeHidden();
    expect(await birthPlace()).toBe('Praha');
    await expect(page.locator('#live-panel')).toBeHidden();
    // Asked again, loaded: the research's version, following on.
    await page.evaluate((b) => { void window.Strom.UI.startLiveFollow(b); }, BRIDGE);
    await dialog.locator('#research-load-ok').click();
    await expect.poll(birthPlace).toBe('');
});

/** "What will be sent" first on a send by hand, as for a user (openResearch skips it). */
async function previewOn(page: Page): Promise<void> {
    await page.evaluate(() => {
        const id = window.Strom.TreeManager.getActiveTreeId()!;
        const key = `strom-research-auto:${id}`;
        localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? '{}'), skipPreview: false }));
    });
}

test('following live with changes to send: "Send, then load" sends them, loads what the research added, then following starts (R3 of the N1 round, of beta.56)', async ({ page }) => {
    const { openResearch, fakeBridge, poll, editJan, researchGed, NEW_HEAD, BRIDGE } = await import('./research-bridge.js');
    await page.setViewportSize({ width: 1440, height: 900 });
    await openResearch(page);
    const bridge = await fakeBridge(page, { accepts: { mode: 'research', sync: { auto: 'off' }, sources: true, verified: true, media: null } });
    await poll(page);
    await previewOn(page);
    await editJan(page, 'Praha');
    // The research adds a person; the app has not polled since.
    const bohumil = ['0 @P0017@ INDI', '1 NAME Bohumil /Fíšek/', '1 SEX M', '1 REFN P0017', '2 TYPE strom-research'];
    bridge.head = NEW_HEAD;
    bridge.treeGed = researchGed(NEW_HEAD, bohumil);
    const written = 'abcdef123456';
    bridge.syncReply = { status: 200, body: { ok: true, inbox: false, changes: 1, applied: 1, input: 'I0061' } };
    bridge.onWrite = () => ({ head: written, ged: researchGed(written, ['1 BIRT', '2 PLAC Praha', ...bohumil]) });
    await page.evaluate((b) => { void window.Strom.UI.startLiveFollow(b); }, BRIDGE);
    await page.getByRole('button', { name: 'Send, then load' }).click();
    // Sent at once (the choice was made in the dialog: no preview), the research's version loaded.
    await expect.poll(() => bridge.posts.length).toBe(1);
    await expect(page.locator('#research-changes-panel')).toHaveCount(0);
    const names = () => page.evaluate(() => (Object.values(window.Strom.DataManager.getData().persons) as any[]).map(p => p.firstName));
    await expect.poll(names).toContain('Bohumil');
    await expect(page.locator('#live-panel')).toBeVisible();
    // Nothing of the user's lost: the research has it.
    expect(await page.evaluate(() => (Object.values(window.Strom.DataManager.getData().persons) as any[]).find(p => p.firstName === 'Jan').birthPlace)).toBe('Praha');
    // The research's version after the write is not taken for the app's own: nothing newer is left.
    await poll(page);
    expect(await page.evaluate(() => window.Strom.UI.currentResearchSyncState().core)).not.toBe('newer');
});

test('a send made before the poll saw a person the research added: its version is offered to load, ?live= loads it (R3 of beta.56)', async ({ page }) => {
    const { openResearch, fakeBridge, poll, editJan, researchGed, NEW_HEAD, BRIDGE } = await import('./research-bridge.js');
    await page.setViewportSize({ width: 1440, height: 900 });
    await openResearch(page);
    const bridge = await fakeBridge(page, { accepts: { mode: 'research', sync: { auto: 'off' }, sources: true, verified: true, media: null } });
    await poll(page);
    await editJan(page, 'Praha');
    const bohumil = ['0 @P0017@ INDI', '1 NAME Bohumil /Fíšek/', '1 SEX M', '1 REFN P0017', '2 TYPE strom-research'];
    bridge.head = NEW_HEAD;
    bridge.treeGed = researchGed(NEW_HEAD, bohumil);
    const written = 'abcdef123456';
    bridge.syncReply = { status: 200, body: { ok: true, inbox: false, changes: 1, applied: 1, input: 'I0061' } };
    bridge.onWrite = () => ({ head: written, ged: researchGed(written, ['1 BIRT', '2 PLAC Praha', ...bohumil]) });
    await page.evaluate(() => window.Strom.UI.researchSendNow({ previewed: true }));
    await expect.poll(() => bridge.posts.length).toBe(1);
    await poll(page);
    expect(await page.evaluate(() => window.Strom.UI.currentResearchSyncState().core)).toBe('newer');
    // Following live loads that version (never only "connected again").
    await page.evaluate((b) => { void window.Strom.UI.startLiveFollow(b); }, BRIDGE);
    const names = () => page.evaluate(() => (Object.values(window.Strom.DataManager.getData().persons) as any[]).map(p => p.firstName));
    const load = page.locator('#research-load-ok');
    await expect.poll(async () => (await names()).includes('Bohumil') || await load.isVisible()).toBe(true);
    if (await load.isVisible()) await load.click();
    await expect.poll(names).toContain('Bohumil');
    await expect(page.locator('#live-panel')).toBeVisible();
    await expect(page.locator('.toast', { hasText: 'Connected to the research again' })).toHaveCount(0);
});

test('the send preview opens under the research\'s place in the toolbar from the amber pill and from Send in the menu (R6 of beta.56)', async ({ page }) => {
    const { openResearch, fakeBridge, poll, editJan, researchGed, NEW_HEAD } = await import('./research-bridge.js');
    await page.setViewportSize({ width: 1440, height: 900 });
    await openResearch(page);
    await fakeBridge(page, { accepts: { mode: 'research', sync: { auto: 'off' }, sources: true, verified: true, media: null } })
        .then((bridge) => { bridge.head = NEW_HEAD; bridge.treeGed = researchGed(NEW_HEAD); });
    await previewOn(page);
    await editJan(page, 'Praha');
    await poll(page);
    // Changes here and a newer version there: the amber pill with its Send.
    const pill = page.locator('#research-sync-pill');
    await expect(pill).toHaveClass(/is-warn/);
    const panel = page.locator('#research-changes-panel');
    const under = async () => {
        await expect(panel).toBeVisible();
        const p = (await panel.boundingBox())!;
        const at = (await pill.boundingBox())!;
        // Below the pill, reaching to it — not at the right edge under the actions menu.
        expect(p.y).toBeGreaterThan(at.y + at.height - 1);
        expect(p.x).toBeLessThan(at.x + at.width);
        expect(p.x + p.width).toBeLessThan(1440 / 2 + p.width / 2);
    };
    await pill.locator('.research-sync-pill-send').click();
    await under();
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    // Send in the research menu (it closes the menu): the same place.
    await page.evaluate(() => window.Strom.UI.researchSendNow());
    await under();
});

test.describe('Send answers at the click (1216)', () => {
    async function amberPill(page: Page, syncDelayMs = 0, ged: (head: string) => string = researchGed): Promise<FakeBridge> {
        await page.setViewportSize({ width: 1440, height: 900 });
        await openResearch(page, { ged: ged(HEAD) });
        const bridge = await fakeBridge(page, { accepts: { mode: 'research', sync: { auto: 'off' }, sources: true, verified: true, media: null }, syncDelayMs, treeGed: ged(HEAD) });
        bridge.head = NEW_HEAD;
        bridge.treeGed = ged(NEW_HEAD);
        await previewOn(page);
        await editJan(page, 'Praha');
        await poll(page);
        await expect(page.locator('#research-sync-pill')).toHaveClass(/is-warn/);
        return bridge;
    }

    test('the amber pill\'s Send shows its working state before the bridge and the list of changes are waited for; the preview opens as before', async ({ page }) => {
        await amberPill(page);
        // The state, read in the same task as the click: nothing awaited (the bridge, the list of changes) has answered yet.
        const at = await page.evaluate(() => {
            const btn = document.querySelector<HTMLElement>('#research-sync-pill .research-sync-pill-send')!;
            void window.Strom.UI.researchSendNow({}, btn);
            return { busy: btn.dataset.busy, ariaBusy: btn.getAttribute('aria-busy'), text: btn.textContent ?? '' };
        });
        expect(at).toEqual({ busy: 'busy', ariaBusy: 'true', text: expect.stringContaining('Sending…') });
        // What follows is unchanged: the preview, nothing posted.
        await expect(page.locator('#research-changes-panel')).toBeVisible();
    });

    test('a send on its way by itself: the pill\'s Send says Sending… (not a Send that does nothing), a click waits for it and sends nothing more', async ({ page }) => {
        const bridge = await amberPill(page, 2500);
        const send = page.locator('#research-sync-pill .research-sync-pill-send');
        await page.evaluate(() => { void window.Strom.UI.postResearchSend(window.Strom.TreeManager.getActiveTreeId()!, { auto: true }); });
        await expect(send).toBeDisabled();
        await expect(send).toContainText('Sending…');
        await expect(send).toHaveAttribute('aria-busy', 'true');
        // Asked again meanwhile (the menu, a toast's Send): its state at once, no second send.
        const at = await page.evaluate(() => {
            const btn = document.querySelector<HTMLElement>('#research-sync-pill .research-sync-pill-send')!;
            void window.Strom.UI.researchSendNow({}, btn);
            return btn.dataset.busy;
        });
        expect(at).toBe('busy');
        await expect.poll(() => bridge.posts.length).toBe(1);
        await expect(page.locator('#research-changes-panel')).toHaveCount(0);
        await expect(send).toHaveCount(0);
        expect(bridge.posts).toHaveLength(1);
    });

    test('a tree of 1,700 people (490): the pill\'s Send shows its state at the click and the preview follows at once, nothing posted', async ({ page }) => {
        // Measured on such a tree: the state at the click, the preview ~10–30 ms after it, a send's POST ~230 ms; the
        // minute without an answer came from a send already on its way (the research writing the big tree), which the
        // previous test covers. The tree is invented: couples in a binary tree, each husband the son of the couple above.
        await amberPill(page, 0, head => bigResearchGed(850, head));
        expect(await page.evaluate(() => Object.keys(window.Strom.DataManager.getData().persons).length)).toBe(1700);
        const at = await page.evaluate(() => {
            const btn = document.querySelector<HTMLElement>('#research-sync-pill .research-sync-pill-send')!;
            void window.Strom.UI.researchSendNow({}, btn);
            return btn.dataset.busy;
        });
        expect(at).toBe('busy');
        await expect(page.locator('#research-changes-panel')).toBeVisible();
        await expect(page.locator('#research-changes-panel')).toContainText('Jan');
    });
});

/** An invented research tree of `couples` couples (2 × couples people); the first husband is Jan, as editJan wants. */
function bigResearchGed(couples: number, head: string): string {
    const id = (n: number) => `P${String(n).padStart(4, '0')}`;
    const depth = (c: number) => Math.floor(Math.log2(c + 1));
    const men = ['Arvel', 'Brannoc', 'Cedrin', 'Dorwen', 'Elmric', 'Faldo', 'Garrick'];
    const women = ['Ysolde', 'Maelis', 'Brenna', 'Talwyn', 'Odessa'];
    const out = ['0 HEAD', '1 SOUR STROM_RESEARCH', '2 NAME Strom Research', '1 DATE 27 SEP 2026', `1 _STROM_TREE ${UUID}`, `1 _STROM_HEAD ${head}`,
        '1 _STROM_LINKS send open live app setup', '1 CHAR UTF-8', '1 NOTE Quillmore'];
    for (let c = 0; c < couples; c++) {
        const y = 1700 + depth(c) * 28;
        const up = c === 0 ? [] : [`1 FAMC @F${Math.floor((c - 1) / 2) + 1}@`];
        out.push(`0 @${id(2 * c + 1)}@ INDI`, `1 NAME ${c === 0 ? 'Jan' : men[c % men.length]} /Quillmore${c % 7}/`, '1 SEX M', `1 REFN ${id(2 * c + 1)}`, '2 TYPE strom-research',
            '1 BIRT', `2 DATE ${1 + (c % 28)} JAN ${y}`, `2 PLAC Tarrowmere ${c % 40}`, `1 FAMS @F${c + 1}@`, ...up);
        out.push(`0 @${id(2 * c + 2)}@ INDI`, `1 NAME ${women[c % women.length]} /Brightwater${c % 9}/`, '1 SEX F', `1 REFN ${id(2 * c + 2)}`, '2 TYPE strom-research',
            '1 BIRT', `2 DATE ${2 + (c % 27)} MAR ${y + 2}`, `1 FAMS @F${c + 1}@`);
    }
    for (let c = 0; c < couples; c++) {
        const kids = [2 * c + 1, 2 * c + 2].filter(k => k < couples).map(k => `1 CHIL @${id(2 * k + 1)}@`);
        out.push(`0 @F${c + 1}@ FAM`, `1 HUSB @${id(2 * c + 1)}@`, `1 WIFE @${id(2 * c + 2)}@`, ...kids);
    }
    out.push('0 TRLR');
    return out.join('\n');
}

test('after a send that added a person (the research gave its number) the next edit\'s preview lists what will be sent (N58-1)', async ({ page }) => {
    const { openResearch, fakeBridge, poll, editJan, researchGed, researchCopyStored } = await import('./research-bridge.js');
    await page.setViewportSize({ width: 1440, height: 900 });
    await openResearch(page);
    const bridge = await fakeBridge(page, { accepts: { mode: 'research', sync: { auto: 'off' }, sources: true, verified: true, media: null } });
    await poll(page);
    await page.evaluate(() => window.Strom.DataManager.createPerson({ firstName: 'Zuzana', lastName: 'Nová', gender: 'female' }));
    const written = 'abcdef123456';
    bridge.syncReply = { status: 200, body: { ok: true, inbox: false, changes: 1, applied: 1, input: 'I0062' } };
    bridge.onWrite = () => ({ head: written, ged: researchGed(written, ['0 @P0018@ INDI', '1 NAME Zuzana /Nová/', '1 SEX F', '1 REFN P0018', '2 TYPE strom-research']) });
    bridge.replyExtra = (posted) => {
        const xref = /0 (@I\d+@) INDI\n1 NAME Zuzana/.exec(posted)?.[1];
        return xref ? { ids: { persons: { [xref]: 'P0018' }, sources: {} } } : {};
    };
    await page.evaluate(() => window.Strom.UI.researchSendNow({ previewed: true }));
    await expect.poll(() => bridge.posts.length).toBe(1);
    await expect.poll(() => page.evaluate(() => (Object.values(window.Strom.DataManager.getData().persons).find((p: any) => p.firstName === 'Zuzana') as any)?.refn)).toBe('P0018');
    await editJan(page, 'Praha');
    const list = await page.evaluate(async () => (await window.Strom.UI.researchChangesReady())?.map(c => c.name) ?? null);
    expect(list).toEqual(['Jan Fíšek']);
    // The same after a reload (the copy kept under the send's fingerprint).
    await researchCopyStored(page);
    await page.reload();
    await expect(page.locator('html')).not.toHaveClass(/app-booting/);
    await expect.poll(() => page.evaluate(async () => (await window.Strom.UI.researchChangesReady())?.length ?? null)).toBe(1);
});

test('a sex the research leaves unknown (SEX U) loads as Unknown, no guess: the load dialog says Male → Unknown (U01)', async ({ page }) => {
    const { openResearch, fakeBridge, poll, researchGed, NEW_HEAD } = await import('./research-bridge.js');
    await page.setViewportSize({ width: 1440, height: 900 });
    await openResearch(page);
    const bridge = await fakeBridge(page, { accepts: { mode: 'research', sync: { auto: 'off' }, sources: true, verified: true, media: null } });
    await poll(page);
    bridge.head = NEW_HEAD;
    bridge.treeGed = researchGed(NEW_HEAD, ['0 @P0017@ INDI', '1 NAME Bohumil /Fíšek/', '1 SEX M', '1 REFN P0017', '2 TYPE strom-research'])
        .replace('1 NAME Jan /Fíšek/\n1 SEX M', '1 NAME Jan /Fíšek/\n1 SEX U');
    await poll(page);
    await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
    const dialog = page.locator('#research-load-modal');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.research-load-table')).toContainText('Male → Unknown');
    await expect(dialog).not.toContainText('Female');
    await expect(dialog.locator('.research-load-sex')).toHaveCount(0);
    await dialog.locator('#research-load-ok').click();
    const names = () => page.evaluate(() => (Object.values(window.Strom.DataManager.getData().persons) as any[]).map(p => p.firstName));
    await expect.poll(names).toContain('Bohumil');
    expect(await page.evaluate(() => (Object.values(window.Strom.DataManager.getData().persons).find((p: any) => p.firstName === 'Jan') as any).gender)).toBe('unknown');
});

test('a sex the research leaves unknown is a row of the load dialog and a word in What the research knows (U01)', async ({ page }) => {
    const { openResearch, fakeBridge, poll, researchGed, NEW_HEAD } = await import('./research-bridge.js');
    await page.setViewportSize({ width: 1440, height: 900 });
    await openResearch(page);
    const bridge = await fakeBridge(page, { accepts: { mode: 'research', sync: { auto: 'off' }, sources: true, verified: true, media: null } });
    await poll(page);
    bridge.head = NEW_HEAD;
    bridge.treeGed = researchGed(NEW_HEAD, ['1 _STROM_CONFLICT X0001', '2 TYPE SEX', '2 STAT open', '2 VAL U', '2 VAL M',
        '0 @P0017@ INDI', '1 NAME Bohumil /Fíšek/', '1 SEX M', '1 REFN P0017', '2 TYPE strom-research'])
        .replace('1 NAME Jan /Fíšek/\n1 SEX M', '1 NAME Jan /Fíšek/\n1 SEX U')
        .replace('1 NAME Josef /Fíšek/\n1 SEX M', '1 NAME Josef /Fíšek/\n1 SEX U');
    await poll(page);
    await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
    const dialog = page.locator('#research-load-modal');
    await expect(dialog).toBeVisible();
    // Every sex the research leaves unknown is a row (a husband's too): no guess kept, no extra line.
    await expect(dialog.locator('.research-load-table tr', { hasText: 'Male → Unknown' })).toHaveCount(2);
    await expect(dialog.locator('.research-load-sex')).toHaveCount(0);
    await dialog.locator('#research-load-ok').click();
    const jan = () => page.evaluate(() => Object.values(window.Strom.DataManager.getData().persons).find((p: any) => p.firstName === 'Jan') as any);
    await expect.poll(async () => (await jan())?.research?.conflicts?.length ?? 0).toBe(1);
    expect((await jan()).gender).toBe('unknown');
    expect(await page.evaluate(() => (Object.values(window.Strom.DataManager.getData().persons).find((p: any) => p.firstName === 'Josef') as any).gender)).toBe('unknown');
    await page.evaluate((id) => window.Strom.UI.showPersonResearchDialog(id), (await jan()).id);
    const knows = page.locator('.modal-overlay.active').last();
    await expect(knows).toContainText('Unknown');
    await expect(knows.locator('td').filter({ hasText: /^U$/ })).toHaveCount(0);
});

test('a research copy kept for another fingerprint than the one stored beside it is not compared: no list of changes the user never made (N60-3)', async ({ page }) => {
    const { openResearch, fakeBridge, poll, editJan, researchCopyStored } = await import('./research-bridge.js');
    await page.setViewportSize({ width: 1440, height: 900 });
    await openResearch(page);
    await fakeBridge(page, { accepts: { mode: 'research', sync: { auto: 'off' }, sources: true, verified: true, media: null } });
    await poll(page);
    await editJan(page, 'Brno');
    await expect.poll(() => page.evaluate(async () => (await window.Strom.UI.researchChangesReady())?.length ?? null)).toBe(1);
    // The copy of this one is in the storage.
    await researchCopyStored(page);
    // Another window loaded a newer version: its fingerprint is stored at once, its copy not yet.
    await page.evaluate(() => {
        const tm = window.Strom.TreeManager;
        const id = tm.getActiveTreeId()!;
        tm.patchResearchLink(id, { fingerprint: 'fp-of-a-newer-version' });
        localStorage.setItem(`strom-research-base-fp:${id}`, 'fp-of-a-newer-version');
    });
    await page.waitForTimeout(300);
    await page.reload();
    await expect(page.locator('html')).not.toHaveClass(/app-loading/);
    await page.waitForTimeout(500);
    expect(await page.evaluate(async () => (await window.Strom.UI.researchChangesReady())?.length ?? null)).toBeNull();
});

test('a sex unknown here goes back as SEX U; set here it goes as the user\'s M or F (U01)', async ({ page }) => {
    const { openResearch, fakeBridge, poll, editJan, researchGed, NEW_HEAD } = await import('./research-bridge.js');
    await page.setViewportSize({ width: 1440, height: 900 });
    await openResearch(page);
    const bridge = await fakeBridge(page, { accepts: { mode: 'research', sync: { auto: 'off' }, sources: true, verified: true, media: null } });
    await poll(page);
    const unknownJan = (head: string, extra: string[] = []) => researchGed(head, extra).replace('1 NAME Jan /Fíšek/\n1 SEX M', '1 NAME Jan /Fíšek/\n1 SEX U');
    bridge.head = NEW_HEAD;
    bridge.treeGed = unknownJan(NEW_HEAD);
    await poll(page);
    await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
    await page.locator('#research-load-modal #research-load-ok').click();
    const jan = () => page.evaluate(() => Object.values(window.Strom.DataManager.getData().persons).find((p: any) => p.firstName === 'Jan') as any);
    await expect.poll(async () => (await jan())?.gender).toBe('unknown');
    await expect(page.locator('.toast', { hasText: 'Research version loaded' })).toBeVisible();
    await page.waitForTimeout(300);
    const janSex = (ged: string) => /1 NAME Jan \/Fíšek\/[\s\S]*?1 SEX (\w)/.exec(ged)?.[1];
    // An edit of something else: the unknown sex goes back unknown.
    bridge.syncReply = { status: 200, body: { ok: true, inbox: false, changes: 1, applied: 1, input: 'I0081' } };
    bridge.onWrite = () => ({ head: 'b1b1b1b1b1b1', ged: unknownJan('b1b1b1b1b1b1', ['1 BIRT', '2 PLAC Brno']) });
    await editJan(page, 'Brno');
    await page.evaluate(() => window.Strom.UI.researchSendNow({ previewed: true }));
    await expect.poll(() => bridge.posts.length).toBe(1);
    expect(bridge.posts[0]).toContain('1 _STROM_SEX_U Y');
    expect(janSex(bridge.posts[0])).toBe('U');
    // Set here: the user's word.
    bridge.onWrite = () => ({ head: 'b2b2b2b2b2b2', ged: unknownJan('b2b2b2b2b2b2', ['1 BIRT', '2 PLAC Brno']) });
    await page.evaluate(() => { const dm = window.Strom.DataManager; const j = Object.values(dm.getData().persons).find((p: any) => p.firstName === 'Jan') as any; dm.updatePerson(j.id, { gender: 'female' }); });
    await page.evaluate(() => window.Strom.UI.researchSendNow({ previewed: true }));
    await expect.poll(() => bridge.posts.length).toBe(2);
    expect(janSex(bridge.posts[1])).toBe('F');
    // No map of guessed sexes beside the tie any more.
    await page.reload();
    await expect(page.locator('html')).not.toHaveClass(/app-loading/);
    expect(await page.evaluate(() => (window.Strom.TreeManager.getActiveTreeMetadata()?.research as any)?.sexU)).toBeUndefined();
});

test('a tie of an older app (research.sexU, the guessed sexes): who still has the guessed sex turns Unknown, the tree stays in step with the research (U01 migration)', async ({ page }) => {
    const { openResearch, fakeBridge, poll, researchCopyStored } = await import('./research-bridge.js');
    await page.setViewportSize({ width: 1440, height: 900 });
    await openResearch(page);
    await fakeBridge(page, { accepts: { mode: 'research', sync: { auto: 'off' }, sources: true, verified: true, media: null } });
    await poll(page);
    expect(await page.evaluate(async () => (await window.Strom.UI.researchChangesReady())?.length ?? null)).toBe(0);
    await researchCopyStored(page);
    // As beta.61–3.10.0-beta.9 kept it: Jan's sex the app's stand-in for the research's U; Anna's changed since by the user.
    await page.evaluate(() => {
        const tm = window.Strom.TreeManager;
        tm.patchResearchLink(tm.getActiveTreeId()!, { sexU: { P0003: 'male', P0002: 'male' } } as never);
    });
    await page.waitForTimeout(300);
    await page.reload();
    await expect(page.locator('html')).not.toHaveClass(/app-loading/);
    const sexOf = (name: string) => page.evaluate((n) => (Object.values(window.Strom.DataManager.getData().persons).find((p: any) => p.firstName === n) as any).gender, name);
    await expect.poll(() => sexOf('Jan')).toBe('unknown');
    expect(await sexOf('Anna')).toBe('female');
    expect(await sexOf('Josef')).toBe('male');
    expect(await page.evaluate(() => (window.Strom.TreeManager.getActiveTreeMetadata()?.research as any)?.sexU)).toBeUndefined();
    // Nothing to send: the research has Jan as U already.
    await expect.poll(() => page.evaluate(async () => (await window.Strom.UI.researchChangesReady())?.length ?? null)).toBe(0);
    // Stored so: the same after another reload.
    await page.reload();
    await expect(page.locator('html')).not.toHaveClass(/app-loading/);
    await expect.poll(() => sexOf('Jan')).toBe('unknown');
});

test('a tie of an older app with changes not sent yet: the kept research version turns Unknown too, so What will be sent lists only the real edit (N30)', async ({ page }) => {
    const { openResearch, fakeBridge, poll, editJan, researchCopyStored } = await import('./research-bridge.js');
    await page.setViewportSize({ width: 1440, height: 900 });
    await openResearch(page);
    await fakeBridge(page, { accepts: { mode: 'research', sync: { auto: 'off' }, sources: true, verified: true, media: null } });
    await poll(page);
    // In step: the research's version is kept as the copy the changes are read against.
    expect(await page.evaluate(async () => (await window.Strom.UI.researchChangesReady())?.length ?? null)).toBe(0);
    await researchCopyStored(page);
    // As an older app kept it: Josef's and Jan's sexes the stand-ins for the research's U; Jan edited, not sent.
    await page.evaluate(() => {
        const tm = window.Strom.TreeManager;
        tm.patchResearchLink(tm.getActiveTreeId()!, { sexU: { P0001: 'male', P0003: 'male' } } as never);
    });
    await editJan(page, 'Brno');
    await page.waitForTimeout(300);
    await page.reload();
    await expect(page.locator('html')).not.toHaveClass(/app-loading/);
    const sexOf = (name: string) => page.evaluate((n) => (Object.values(window.Strom.DataManager.getData().persons).find((p: any) => p.firstName === n) as any).gender, name);
    await expect.poll(() => sexOf('Josef')).toBe('unknown');
    expect(await sexOf('Jan')).toBe('unknown');
    // Only Jan's birth place: no sex change the user never made.
    const changes = await page.evaluate(async () => (await window.Strom.UI.researchChangesReady())?.map(c => `${c.name}: ${c.kinds.join(',')}`) ?? null);
    expect(changes).toEqual(['Jan Fíšek: birth']);
});

test('a backup taken before data version 12 of a research tree restored: the guessed sexes turn Unknown as the tree\'s did, the next send carries no M/F for them (N31)', async ({ page }) => {
    const { openResearch, fakeBridge, poll, researchGed, researchCopyStored } = await import('./research-bridge.js');
    await page.setViewportSize({ width: 1440, height: 900 });
    await openResearch(page);
    const bridge = await fakeBridge(page, { accepts: { mode: 'research', sync: { auto: 'off' }, sources: true, verified: true, media: null } });
    await poll(page);
    expect(await page.evaluate(async () => (await window.Strom.UI.researchChangesReady())?.length ?? null)).toBe(0);
    await researchCopyStored(page);
    // As an older app kept it: Josef's and Jan's sexes the stand-ins for the research's U, and a backup of that state.
    await page.evaluate(() => {
        const tm = window.Strom.TreeManager;
        tm.patchResearchLink(tm.getActiveTreeId()!, { sexU: { P0001: 'male', P0003: 'male' } } as never);
    });
    const snap = await page.evaluate(() => window.Strom.DataManager.snapshotNow('manual'));
    expect(snap).toBeTruthy();
    await page.waitForTimeout(300);
    await page.reload();
    await expect(page.locator('html')).not.toHaveClass(/app-loading/);
    const sexOf = (name: string) => page.evaluate((n) => (Object.values(window.Strom.DataManager.getData().persons).find((p: any) => p.firstName === n) as any).gender, name);
    await expect.poll(() => sexOf('Josef')).toBe('unknown');
    // The backup restored: the same as the migration made the tree, still in step with the research.
    expect(await page.evaluate(async (id) => !!(await window.Strom.DataManager.restoreSnapshot(id!)), snap)).toBe(true);
    expect(await sexOf('Josef')).toBe('unknown');
    expect(await sexOf('Jan')).toBe('unknown');
    expect(await sexOf('Anna')).toBe('female');
    await expect.poll(() => page.evaluate(async () => (await window.Strom.UI.researchChangesReady())?.length ?? null)).toBe(0);
    // An edit of someone else, sent: Josef and Jan go as the research's U, never as a guessed M.
    bridge.syncReply = { status: 200, body: { ok: true, inbox: false, changes: 1, applied: 1, input: 'I0083' } };
    bridge.onWrite = () => ({ head: 'b3b3b3b3b3b3', ged: researchGed('b3b3b3b3b3b3') });
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const anna = Object.values(dm.getData().persons).find((p: any) => p.firstName === 'Anna') as any;
        dm.updatePerson(anna.id, { birthPlace: 'Kolín' });
    });
    await page.evaluate(() => window.Strom.UI.researchSendNow({ previewed: true }));
    await expect.poll(() => bridge.posts.length).toBe(1);
    const sexIn = (ged: string, name: string) => new RegExp(`1 NAME ${name}[\\s\\S]*?1 SEX (\\w)`).exec(ged)?.[1];
    expect(sexIn(bridge.posts[0], 'Josef /Fíšek/')).toBe('U');
    expect(sexIn(bridge.posts[0], 'Jan /Fíšek/')).toBe('U');
    expect(sexIn(bridge.posts[0], 'Anna /Svobodová/')).toBe('F');
});

test('"Send, then load" where the research takes nothing new: said so (never "the same tree"), its newer version loads, asked first (N60-4)', async ({ page }) => {
    const { openResearch, fakeBridge, poll, editJan, researchGed, NEW_HEAD } = await import('./research-bridge.js');
    await page.setViewportSize({ width: 1440, height: 900 });
    await openResearch(page);
    const bridge = await fakeBridge(page, { accepts: { mode: 'research', sync: { auto: 'off' }, sources: true, verified: true, media: null } });
    await poll(page);
    await editJan(page, 'Brno');
    bridge.head = NEW_HEAD;
    bridge.treeGed = researchGed(NEW_HEAD, ['0 @P0017@ INDI', '1 NAME Bohumil /Fíšek/', '1 SEX M', '1 REFN P0017', '2 TYPE strom-research']);
    bridge.syncReply = { status: 200, body: { ok: true, inbox: false, changes: 0, applied: 0, input: 'I0091' } };
    await page.evaluate(() => { void window.Strom.UI.researchSendNow({ thenLoad: true }); });
    await expect.poll(() => bridge.posts.length).toBe(1);
    // Said: the load that follows puts its progress toast over it 120 ms later (a mere message gives way to a
    // progress toast, src/toast-slot.ts), so it may already wait under it, held, when looked at.
    await expect(page.locator('body > .toast', { hasText: 'The research took nothing new from this send.' })).toHaveCount(1);
    await expect(page.locator('.toast', { hasText: 'The research has the same tree' })).toHaveCount(0);
    // Asked before it replaces the edit the research did not take.
    const ok = page.locator('#research-load-modal #research-load-ok, #confirmation-modal.active button:has-text("Update")').first();
    await ok.click();
    const names = () => page.evaluate(() => (Object.values(window.Strom.DataManager.getData().persons) as any[]).map(p => p.firstName));
    await expect.poll(names).toContain('Bohumil');
});

test.describe('the terminal the research opens in (spec 009, K2.4)', () => {
    const where = (page: Page) => settings(page).locator('#research-terminal-where');
    const buttons = (page: Page) => settings(page).locator('.research-tree-settings-buttons');
    const choosingTree = async (page: Page): Promise<void> => {
        await page.clock.install();
        await openResearch(page);
        await fakeBridge(page, { accepts: ACCEPTS, features: ['terminal.choice'] });
        await poll(page);
    };

    test('on a computer, a research that chooses its terminal: the sentence with Settings in the research, which opens the setup link', async ({ page }) => {
        await choosingTree(page);
        await page.evaluate(() => window.Strom.UI.researchActionTreeSettings());
        await expect(where(page)).toHaveText("The terminal the research opens in is chosen in the research's settings. Settings in the research, opens in the research");
        // One button only: the sentence carries it, the dialog's buttons do not repeat it.
        await expect(settings(page).locator('#research-settings-in-research')).toHaveCount(1);
        await expect(buttons(page).locator('#research-settings-in-research')).toHaveCount(0);
        await where(page).locator('#research-settings-in-research').click();
        await expect(settings(page)).toHaveCount(0);
        expect(await links(page)).toEqual([`strom-research://setup?tree=${UUID}`]);
    });

    test('a research that takes the setup link but does not choose its terminal (1.15): no sentence, Settings in the research beside Done', async ({ page }) => {
        await manualTree(page);
        await page.evaluate(() => window.Strom.UI.researchActionTreeSettings());
        await expect(settings(page)).toBeVisible();
        await expect(where(page)).toHaveCount(0);
        await expect(buttons(page).locator('#research-settings-in-research')).toHaveText('Settings in the research, opens in the research');
        await buttons(page).locator('#research-settings-in-research').click();
        await expect(settings(page)).toHaveCount(0);
        expect(await links(page)).toEqual([`strom-research://setup?tree=${UUID}`]);
    });

    test('a research that does not announce the setup link: no sentence, no button', async ({ page }) => {
        await page.clock.install();
        await openResearch(page);
        await fakeBridge(page, { accepts: ACCEPTS, links: ['send', 'open', 'live', 'app'], features: ['terminal.choice'] });
        await poll(page);
        await page.evaluate(() => window.Strom.UI.researchActionTreeSettings());
        await expect(settings(page)).toBeVisible();
        await expect(where(page)).toHaveCount(0);
        await expect(settings(page).locator('#research-settings-in-research')).toHaveCount(0);
    });

    test('a touch device: no sentence, no button', async ({ browser }) => {
        const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
        const page = await context.newPage();
        await choosingTree(page);
        await page.evaluate(() => window.Strom.UI.researchActionTreeSettings());
        await expect(settings(page)).toBeVisible();
        await expect(where(page)).toHaveCount(0);
        await expect(settings(page).locator('#research-settings-in-research')).toHaveCount(0);
        await context.close();
    });
});
