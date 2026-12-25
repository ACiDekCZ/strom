import { test, expect, Page } from '@playwright/test';
import { openApp, card } from './helpers.js';
import {
    BRIDGE, FakeBridge, HEAD, NEW_HEAD, UUID, block, dot, dropFile, editJan, fakeBridge, links, openResearch, openResearchMenu, poll, pollUntilStuck, researchGed,
    acceptLoad, moveHead,
} from './research-bridge.js';

/**
 * A result of a send that follows an edit is said once the edit's undo pill has stood its 3 s to be
 * read (it carries the pill's Undo): run on Playwright's clock (installed by the test), a quarter of
 * a second at a time, until a toast of `selector` says `text`. The installed clock also runs in real
 * time, so on a loaded machine the pill may have stood its 3 s before the send's answer came: the
 * result then shows at once, and 3 s run in one go would take half of its 6 s to be read (the toast
 * gone before the check). Stopped where it shows, the toast keeps its own time.
 */
const pillRead = async (page: Page, text: string, selector = '.toast:not(.toast-held)') => {
    for (let ran = 0; ran < 3000; ran += 250) {
        const said = await page.evaluate(([sel, t]) =>
            [...document.querySelectorAll(sel)].some(e => e.classList.contains('show') && (e.textContent ?? '').includes(t)), [selector, text]);
        if (said) return;
        await page.clock.runFor(250);
    }
};
/**
 * The toast said now: one waiting hidden under it (`.toast-held`, toast-slot.ts — the send's
 * "Sending to the research…" under its result, when the send took a moment) is not the one read.
 */
const shownToast = (page: Page) => page.locator('.toast:not(.toast-held)');

/**
 * A research that tells what it has (Strom Research 1.12+: `accepts` and
 * `inbox` in its status): the state of the tree at the top of ⋯ → Research,
 * the dot on ⋯, sending straight to the bridge without the terminal, a send
 * refused or discarded there, "Send, then load", the update dialog over
 * changes the research does not have, Research for this tree and
 * "Transcription verified". The bridge is answered by page.route.
 */



test.describe('the state of the tree and sending straight', () => {
    test('changes the research lacks: the block and the dot; Send posts without a dialog; then sent and waiting, no dot', { tag: '@smoke' }, async ({ page }) => {
        await page.clock.install();
        await openResearch(page, { edit: true });
        const bridge = await fakeBridge(page);
        await poll(page);
        // Sent by hand: the toolbar's Send button, no dot on ⋯ where the button is.
        await expect(page.locator('#research-sync-send')).toBeVisible();
        await expect(dot(page)).toBeHidden();
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'unsent');
        await expect(block(page)).toContainText('Not in the research yet');
        await block(page).getByRole('menuitem', { name: 'Send changes' }).click();
        await pillRead(page, 'Sent to the research, 6 changes. Confirm them in the research.');
        await expect(shownToast(page)).toContainText('Sent to the research, 6 changes. Confirm them in the research.');
        await expect(page.locator('#confirmation-modal')).not.toHaveClass(/active/);
        expect(bridge.posts).toHaveLength(1);
        const ged = bridge.posts[0];
        const treeId = await page.evaluate(() => window.Strom.TreeManager.getActiveTreeId());
        expect(ged).toContain(`1 _STROM_TREE ${UUID}`);
        expect(ged).toContain(`1 _STROM_APP_TREE ${treeId}`);
        expect(ged).toMatch(/1 _STROM_SENT v2-[a-z0-9-]+/);
        expect(ged).not.toContain('_STROM_TRANSCRIPTS');   // lead: the research's default
        await poll(page);
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'sentPending');
        await expect(block(page)).toContainText('· 6 changes');
        await expect(block(page)).toContainText('Waiting for confirmation in the research.');
        await expect(dot(page)).toBeHidden();
        // Nothing claims it is stored in the research.
        await expect(page.locator('body')).not.toContainText('saved in the research');
    });

    test('nothing to send; in sync quietly, no dot', { tag: '@smoke' }, async ({ page }) => {
        await openResearch(page);
        const bridge = await fakeBridge(page);
        await poll(page);
        await expect(dot(page)).toBeHidden();
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'inSync');
        await page.evaluate(() => window.Strom.UI.researchSendNow());
        await expect(shownToast(page)).toContainText('Nothing to send. The research has the same tree.');
        expect(bridge.posts).toHaveLength(0);
    });

    test('refused: a dialog in the app\'s words, the technical reason as details; Try again sends again', async ({ page }) => {
        await page.clock.install();
        await openResearch(page, { edit: true });
        const bridge = await fakeBridge(page, { syncReply: { status: 500, body: { error: 'výzkum úpravy nezapsal', reason: 'P0002 already has birth parents in F0001' } } });
        await poll(page);
        // Started, not awaited in the page: the send waits for the dialog's answer, which may come after the test's end.
        await page.evaluate(() => { void window.Strom.UI.researchSendNow(); });
        const dialog = page.locator('#confirmation-modal');
        await expect(dialog).toContainText("The research didn't accept the changes");
        await expect(dialog).toContainText('Details (to pass on): P0002 already has birth parents in F0001');
        await expect(dialog).not.toContainText('nezapsal');
        bridge.syncReply = { status: 200, body: { ok: true, changes: 6, inbox: true } };
        await dialog.getByRole('button', { name: 'Try again' }).click();
        await pillRead(page, 'Sent to the research, 6 changes');
        await expect(shownToast(page)).toContainText('Sent to the research, 6 changes');
        expect(bridge.posts).toHaveLength(2);
    });

    test('refused with a code: the reason in the app\'s words, never the research\'s sentence', async ({ page }) => {
        await openResearch(page, { edit: true });
        await fakeBridge(page, { syncReply: { status: 400, body: { error: 'tohle nevypadá jako rodokmen tohoto výzkumu', code: 'tree.foreign',
            text: "this does not look like the research's family tree" } } });
        await poll(page);
        // Started, not awaited in the page: the send waits for the dialog's answer, which may come after the test's end.
        await page.evaluate(() => { void window.Strom.UI.researchSendNow(); });
        const dialog = page.locator('#confirmation-modal');
        await expect(dialog).toContainText("The research didn't accept the changes");
        await expect(dialog).toContainText("Reason from the research: this doesn't look like the research's family tree; it can be exported and loaded in the research as another family tree.");
        await expect(dialog).not.toContainText('nevypadá');
        await expect(dialog).not.toContainText('Details (to pass on)');
        await dialog.getByRole('button', { name: 'Close' }).click();
        await expect(dialog).not.toHaveClass(/active/);
    });

    test('written with a change skipped (1.12): said so in the app\'s words', async ({ page }) => {
        await page.clock.install();
        await openResearch(page, { edit: true });
        await fakeBridge(page, { syncReply: { status: 200, body: { ok: true, inbox: false, changes: 3, applied: 2,
            skipped: [{ n: 3, kind: 'family', why: 'P0002 already has birth parents in F0001' }] } } });
        await poll(page);
        await page.evaluate(() => window.Strom.UI.researchSendNow());
        await pillRead(page, 'The research wrote the rest but skipped 1 change. Those changes stay only in the app.');
        await expect(shownToast(page)).toContainText('The research wrote the rest but skipped 1 change. Those changes stay only in the app.');
    });

    test('the bridge not running: the changes wait; Send takes the old way (the research starts it)', async ({ page }) => {
        await openResearch(page, { edit: true });
        const bridge = await fakeBridge(page);
        await poll(page);          // learns `accepts`
        bridge.down = true;
        await poll(page);
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'unsentBridgeDown');
        // Title and facts on the block's two lines; the sentence is its hint (menu 1020 §2.2).
        await expect(block(page).locator('.research-sync-title')).toHaveText("The research isn't running");
        await expect(block(page).locator('.research-sync-sub')).toHaveText(/^1 person changed\s·\s/);
        await expect(block(page).locator('.research-sync-status')).toHaveAttribute('title', /The changes wait in this browser for now\./);
        await page.evaluate(() => window.Strom.UI.researchSendNow());
        expect(bridge.posts).toHaveLength(0);
        expect(await links(page)).toContain(`strom-research://send?tree=${UUID}`);
    });

    test('the block\'s facts line: the time stays on the line of the word before it (never alone after a wrap)', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 800 });
        // The widest 12-hour time of the day, "11:13 PM": its "PM" stays on the line too (CI's wider font wrapped it).
        await page.clock.setFixedTime(new Date(2026, 10, 11, 23, 13));
        await openResearch(page, { edit: true });
        const bridge = await fakeBridge(page);
        await poll(page);
        bridge.down = true;
        await poll(page);
        await openResearchMenu(page);
        const sub = block(page).locator('.research-sync-sub');
        await expect(sub).toHaveText(/^1 person changed\s·\s11:13\sPM$/);
        // No place to break after "changed" ("11:13 PM" with a plain space wrapped "PM" alone on CI's wider font).
        expect(await sub.textContent()).toMatch(/changed\u00a0·\u00a011:13\u00a0PM$/);
        // The narrow block wraps the line; "changed", "·" and the time share the last line.
        const tops = await sub.evaluate((el) => {
            const text = el.firstChild as Text;
            const s = text.data;
            const top = (i: number) => {
                const r = document.createRange();
                r.setStart(text, i);
                r.setEnd(text, i + 1);
                return Math.round(r.getBoundingClientRect().top);
            };
            return { word: top(s.indexOf('changed')), dot: top(s.lastIndexOf('·')), time: top(s.length - 1), first: top(0) };
        });
        expect(tops.dot).toBe(tops.word);
        expect(tops.time).toBe(tops.word);
    });

    test('the bridge said "no links" once, then went down: "Start the research" stays (no install line, it ran here)', async ({ page }) => {
        await openResearch(page);
        const bridge = await fakeBridge(page);
        await poll(page);
        // A bridge restarted or updated, or one that could not ask the system for a moment, says none.
        bridge.links = [];
        await poll(page);
        bridge.down = true;
        await poll(page);
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'bridgeDown');
        await expect(block(page).locator('[data-action="installResearch"]')).toHaveCount(0);
        await block(page).locator('[data-action="startResearch"]').click();
        expect(await links(page)).toEqual([`strom-research://open?tree=${UUID}`]);
    });

    test('the links already forgotten (an older app): the research not running still offers "Start the research"', async ({ page }) => {
        await openResearch(page);
        const bridge = await fakeBridge(page);
        await poll(page);
        bridge.down = true;
        await poll(page);
        await page.evaluate(() => localStorage.removeItem('strom-research-links'));
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'bridgeDown');
        await expect(page.locator('#research-item-start')).toHaveCount(0);   // the block offers it, not again as a row
        await block(page).locator('[data-action="startResearch"]').click();
        expect(await links(page)).toEqual([`strom-research://open?tree=${UUID}`]);
    });

    test('changes waiting, the research not running and no links known: start it, never neither', async ({ page }) => {
        await openResearch(page, { edit: true });
        const bridge = await fakeBridge(page);
        await poll(page);
        bridge.down = true;
        await poll(page);
        await page.evaluate(() => localStorage.removeItem('strom-research-links'));
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'unsentBridgeDown');
        await expect(block(page).locator('[data-action="startResearch"]')).toBeVisible();
    });

    test('a slow bridge (a big research, its status in 5 s): its state as ever, never "not responding", a send goes; one ask at a time (1104)', async ({ page }) => {
        // The research's 5 s run on the page's clock: the bridge answers when the test lets it, after them.
        await page.clock.install();
        await openResearch(page, { edit: true });
        const bridge = await fakeBridge(page);
        await poll(page);
        let answer = () => {};
        const slow = () => { bridge.statusGate = new Promise<void>(r => { answer = r; }); };
        const answered = () => { answer(); bridge.statusGate = undefined; };
        slow();
        // The ask in the background waits for the answer (the old 3 s limit said "not responding" here).
        const asked = poll(page);
        await expect.poll(() => bridge.statusOpen ?? 0).toBe(1);
        await page.clock.runFor(5000);
        answered();
        expect(await asked).toBe(true);
        // Asks meanwhile from several places: one on its way; a quick one goes on with the last status known.
        slow();
        const quickAsked = page.evaluate(async (id) => {
            const ui = window.Strom.UI as unknown as { askResearchBridge(id: string, ms: number): Promise<{ head?: string } | null>; pollResearchBridge(o?: object): Promise<boolean> };
            const [polled, asked] = await Promise.all([ui.pollResearchBridge({ timeout: 16_000, reschedule: false }), ui.askResearchBridge(id, 1500)]);
            return { polled, head: asked?.head ?? null };
        }, UUID);
        await expect.poll(() => bridge.statusOpen ?? 0).toBe(1);
        await page.clock.runFor(5000);
        answered();
        const quick = await quickAsked;
        expect(quick).toEqual({ polled: true, head: HEAD });
        expect(bridge.statusOpenMax).toBe(1);
        await expect(page.locator('#research-sync-pill')).not.toContainText("doesn't respond");
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'unsent');
        await expect(block(page)).not.toContainText('strom live stop');
        // Sent by hand: the ask before the send does not wait for the slow answer.
        slow();
        await block(page).getByRole('menuitem', { name: 'Send changes' }).click();
        await page.clock.runFor(2000);   // past a quick ask's 1.5 s, long before the slow answer
        await expect(shownToast(page)).toContainText('Sent to the research, 6 changes.');
        expect(bridge.posts).toHaveLength(1);
        expect(bridge.statusOpenMax).toBe(1);
        answered();
        await expect.poll(() => bridge.statusOpen ?? 0, { timeout: 10_000 }).toBe(0);
    });

    test('a bridge with status.parts (research 1.26.0): the light status, Awaiting action read apart only when its rev changes; an older one the full status (1104)', async ({ page }) => {
        await openResearch(page, { edit: true });
        const task = (id: string, what: string) => ({ id, what, on: 'user', at: new Date().toISOString() });
        const bridge = await fakeBridge(page, { features: ['status.parts'], waiting: [task('T0001', 'Confirm the father of Jan')] });
        const items = () => page.evaluate(() => (window.Strom.UI as unknown as { researchWaiting(): { items: { id: string }[] } | null })
            .researchWaiting()?.items.map(i => i.id) ?? []);
        await poll(page);
        await poll(page);
        await poll(page);
        // The first answer full (what it can do not known yet), then light; the part read once.
        expect(bridge.statusAsks).toEqual(['full', 'parts', 'parts']);
        expect(bridge.partReads).toEqual(['waiting']);
        expect(await items()).toEqual(['T0001']);
        // A task more awaits the user: its rev changed, read once, shown.
        bridge.waiting = [task('T0001', 'Confirm the father of Jan'), task('T0002', 'Pick a register')];
        await poll(page);
        await poll(page);
        expect(bridge.partReads).toEqual(['waiting', 'waiting']);
        expect(await items()).toEqual(['T0001', 'T0002']);
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'unsent');
        // The bridge no longer says it (another version): the full status again.
        bridge.features = [];
        await poll(page);
        await poll(page);
        expect(bridge.statusAsks!.slice(-2)).toEqual(['parts', 'full']);
        expect(await items()).toEqual(['T0001', 'T0002']);
    });

    test('a busy bridge (503 research.busy, its state not made yet): the last state stays; nothing known yet: "busy", no way to start it (3.37.1)', async ({ page }) => {
        await openResearch(page);
        const bridge = await fakeBridge(page);
        bridge.statusBusy = true;
        await poll(page);
        await openResearchMenu(page);
        await expect(block(page).locator('.research-sync-title')).toHaveText('The research is busy');
        await expect(block(page)).not.toContainText('strom app --live');
        await expect(block(page).locator('[data-action="startResearch"]')).toHaveCount(0);
        await page.evaluate(() => window.Strom.UI.closeActionsMenu());
        bridge.statusBusy = false;
        await poll(page);
        bridge.statusBusy = true;
        for (let i = 0; i < 3; i++) await poll(page);
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'inSync');
        await expect(block(page)).not.toContainText("isn't running");
        await expect(block(page)).not.toContainText('busy');
    });

    test('a stuck bridge (no answer in time): the way out, and "Start the research" beside it', async ({ page }) => {
        // The time an ask may take runs on the page clock (research-auto-send.spec.ts does the same).
        await page.clock.install();
        await openResearch(page);
        const bridge = await fakeBridge(page);
        await poll(page);
        bridge.statusHang = true;
        // Not after one ask without an answer (a big research is slow, 1104): after three in a row.
        await pollUntilStuck(page, async (i) => {
            if (i === 3) return;
            await openResearchMenu(page);
            await expect(block(page)).not.toHaveAttribute('data-state', 'bridgeDown');
            await expect(block(page)).not.toContainText('strom live stop');
            await page.evaluate(() => window.Strom.UI.closeActionsMenu());
        });
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'bridgeDown');
        await expect(block(page)).toContainText('strom live stop');
        await block(page).locator('[data-action="startResearch"]').click();
        expect(await links(page)).toEqual([`strom-research://open?tree=${UUID}`]);
    });

    test('the browser blocks the research: How to allow first, "Start the research" beside it (also with changes waiting)', async ({ page }) => {
        await page.addInitScript(() => {
            const status = { state: 'granted', onchange: null };
            (window as unknown as { __lna: typeof status }).__lna = status;
            Object.defineProperty(navigator, 'permissions', { configurable: true, value: {
                query: () => Promise.resolve(status),
            } });
        });
        await openResearch(page);
        const bridge = await fakeBridge(page);
        await poll(page);
        await page.evaluate(() => { (window as unknown as { __lna: { state: string } }).__lna.state = 'denied'; });
        bridge.down = true;
        await poll(page);
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'bridgeDown');
        expect(await block(page).locator('[data-action]').evaluateAll(els => els.map(e => e.getAttribute('data-action'))))
            .toEqual(['allowHow', 'startResearch']);
        await page.evaluate(() => window.Strom.UI.closeActionsMenu());
        await editJan(page);
        await poll(page);
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'unsentBridgeDown');
        await expect(block(page).locator('[data-action="allowHow"]')).toBeVisible();
        await block(page).locator('[data-action="startResearch"]').click();
        expect(await links(page)).toEqual([`strom-research://open?tree=${UUID}`]);
    });

    test('discarded in the research: its own state and one notice (not again after a reload); Send again', async ({ page }) => {
        await page.clock.install();
        await openResearch(page, { edit: true });
        const bridge = await fakeBridge(page, { lastIntake: { id: 'I0041', at: '2026-09-30T09:00:00Z' } });
        await poll(page);
        await page.evaluate(() => window.Strom.UI.researchSendNow());
        await pillRead(page, 'Sent to the research');
        await expect(shownToast(page)).toContainText('Sent to the research');
        // The user discarded it in the research.
        bridge.inbox = [];
        Object.assign(bridge.sends[0], { state: 'discarded', decidedAt: new Date().toISOString(), reason: 'zkouška' });
        await poll(page);
        await expect(shownToast(page)).toContainText('was discarded in the research (zkouška)');
        await expect(dot(page)).toBeVisible();
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'rejected');
        await expect(block(page)).not.toContainText('Sent ');

        await page.reload();
        await expect(card(page, 'Jan')).toBeVisible();
        await poll(page);
        await page.clock.runFor(300);
        await expect(page.locator('.toast', { hasText: 'discarded' })).toHaveCount(0);
        await openResearchMenu(page);
        await block(page).getByRole('menuitem', { name: 'Send again' }).click();
        await expect(shownToast(page)).toContainText('Sent to the research');
        await poll(page);
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'sentPending');
    });

    test('a tree without a research, and a research that does not say what it takes: nothing new', async ({ page }) => {
        await openApp(page);
        await page.evaluate(() => window.Strom.UI.toggleActionsMenu());
        await expect(page.locator('#research-menu-btn')).toHaveCount(0);
        await expect(page.locator('#research-sync-pill')).toBeHidden();
        await page.evaluate(() => window.Strom.UI.closeActionsMenu());

        await openResearch(page, { edit: true, capable: false });
        let asked = 0;
        page.on('request', r => { if (r.url().startsWith(BRIDGE)) asked++; });
        await fakeBridge(page, { accepts: undefined });
        await poll(page);
        await poll(page);
        await openResearchMenu(page);
        await expect(block(page)).toHaveCount(0);
        await expect(dot(page)).toBeHidden();
        await expect(page.locator('#research-item-tree-settings')).toHaveCount(0);
        // An older research is asked once per page whether it was updated, never more.
        expect(asked).toBeLessThanOrEqual(1);
    });
});

test.describe('after a send the research wrote', () => {
    test('the window coming back asks at once; the write is told, its version is not loaded (only when the user asks)', async ({ page }) => {
        // The "just asked" window (RECHECK_MS, src/ui/research-sync-ui.ts) is skipped on Playwright's clock.
        await page.clock.install();
        await openResearch(page, { edit: true });
        const bridge = await fakeBridge(page);
        await poll(page);
        await page.evaluate(() => window.Strom.UI.researchSendNow());
        await pillRead(page, 'Sent to the research');
        await expect(shownToast(page)).toContainText('Sent to the research');
        // Written in the research; no explicit ask from the test — the window coming back asks.
        bridge.inbox = [];
        Object.assign(bridge.sends[0], { state: 'written', decidedAt: new Date().toISOString() });
        bridge.lastIntake = { id: 'I0001', at: new Date(Date.now() + 1000).toISOString() };
        bridge.head = 'aa11bb22cc33';
        bridge.treeGed = researchGed('aa11bb22cc33').replace('1 NAME Jan /Fíšek/', '1 NAME Jan /Fíšek/\n1 BIRT\n2 PLAC Praha');
        await page.clock.fastForward(5100);   // past the "just asked" window
        await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
        await expect.poll(() => page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.research?.sent?.replyHead)).toBe('aa11bb22cc33');
        expect(await page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.research?.head)).not.toBe('aa11bb22cc33');
        await expect(page.locator('#confirmation-modal')).not.toHaveClass(/active/);
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'written');
        await expect(dot(page)).toBeHidden();
    });

    test('the user\'s own images stay with their people and sources when the written version is loaded; images of a person the research dropped are asked about', async ({ page }) => {
        await page.clock.install();
        await openResearch(page);
        const bridge = await fakeBridge(page);
        await poll(page);
        // A portrait and a crop the user cut, then the send the research wrote.
        await page.evaluate(() => {
            const dm = window.Strom.DataManager;
            const jan = Object.values(dm.getData().persons).find((p: any) => p.firstName === 'Jan') as any;
            const px = 'data:image/jpeg;base64,' + '/9j/'.padEnd(2400, 'A');
            dm.updatePerson(jan.id, { photo: px });
            const src = Object.values(dm.getData().sources).find((s: any) => s.refn === 'S0001') as any;
            dm.updateSource(src.id, { excerpts: [{ id: 'exc_user', dataUrl: px, width: 10, height: 10, sizeBytes: 1800 }] });
        });
        const kept = () => page.evaluate(() => {
            const d = window.Strom.DataManager.getData();
            return { photo: !!(Object.values(d.persons).find((p: any) => p.firstName === 'Jan') as any)?.photo,
                excerpts: (Object.values(d.sources).find((s: any) => s.refn === 'S0001') as any).excerpts?.length ?? 0 };
        });
        await page.evaluate(() => window.Strom.UI.researchSendNow());
        await pillRead(page, 'Sent to the research');
        await expect(shownToast(page)).toContainText('Sent to the research');
        bridge.inbox = [];
        Object.assign(bridge.sends[0], { state: 'written', decidedAt: new Date().toISOString() });
        bridge.head = 'aa11bb22cc33';
        bridge.treeGed = researchGed('aa11bb22cc33');
        await poll(page);
        await expect.poll(() => page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.research?.sent?.replyHead)).toBe('aa11bb22cc33');
        // Loaded only when asked.
        await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
        await acceptLoad(page);
        await expect.poll(() => page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.research?.head)).toBe('aa11bb22cc33');
        expect(await kept()).toEqual({ photo: true, excerpts: 1 });
        await expect(page.locator('#confirmation-modal')).not.toHaveClass(/active/);

        // The research no longer has Jan: his portrait has nowhere to go — never quietly, and the question says so.
        bridge.head = 'dd44ee55ff66';
        bridge.treeGed = researchGed('dd44ee55ff66')
            .replace(/0 @P0003@ INDI[\s\S]*?(?=0 @F0001@)/, '').replace('1 CHIL @P0003@\n', '');
        await poll(page);
        await page.clock.runFor(300);
        expect(await page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.research?.head)).toBe('aa11bb22cc33');
        await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
        const dialog = page.locator('#confirmation-modal');
        await expect(dialog).toContainText('Images would be removed');
        await expect(dialog).toContainText('carry 1 image');
        await dialog.locator('#confirm-cancel-btn').click();
        expect(await kept()).toEqual({ photo: true, excerpts: 1 });
    });

    test('a tree handed over with the user\'s images (unchanged since): the update keeps them without asking', async ({ page }) => {
        await openResearch(page);
        await page.evaluate(() => {
            const dm = window.Strom.DataManager;
            const jan = Object.values(dm.getData().persons).find((p: any) => p.firstName === 'Jan') as any;
            dm.updatePerson(jan.id, { photo: 'data:image/jpeg;base64,' + '/9j/'.padEnd(2400, 'A') });
        });
        // As after "Start research with this tree" (sent without images): the
        // research's version counts as this very tree, its images included.
        await page.evaluate(() => {
            const tm = window.Strom.TreeManager;
            const tree = tm.getActiveTreeId();
            const link = tm.getActiveTreeMetadata().research;
            const fp = (window.Strom.UI as any).researchSyncFingerprints(tree, { ...link, fingerprint: 'x' }).current;
            tm.setResearchLink(tree, { ...link, fingerprint: fp });
        });
        await dropFile(page, 'tree-strom.ged', researchGed(NEW_HEAD));
        await acceptLoad(page);
        await expect.poll(() => page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.research?.head)).toBe(NEW_HEAD);
        await expect(page.locator('#confirmation-modal')).not.toHaveClass(/active/);
        expect(await page.evaluate(() => !!(Object.values(window.Strom.DataManager.getData().persons).find((p: any) => p.firstName === 'Jan') as any).photo)).toBe(true);
    });

    test('no strom-research:// links: the state, loading and Research for this tree are still there', async ({ page }) => {
        await openResearch(page);
        await page.evaluate(() => localStorage.removeItem('strom-research-links'));
        await fakeBridge(page, { links: [] });
        await poll(page);
        await openResearchMenu(page, { expandMore: true });
        await expect(block(page)).toHaveAttribute('data-state', 'inSync');
        // In step with a running bridge: no "Load new version" row (the block offers loading when there is a newer one).
        await expect(page.locator('#research-item-version')).toHaveCount(0);
        await expect(page.locator('#research-item-tree-settings')).toBeVisible();
        await expect(page.locator('#research-item-open')).toHaveCount(0);   // opening the research needs its links
    });
});

test('a newer version: the block offers Load, the menu does not repeat it', async ({ page }) => {
    await openResearch(page);
    await fakeBridge(page, { head: NEW_HEAD, treeGed: researchGed(NEW_HEAD) });
    await poll(page);
    await openResearchMenu(page);
    await expect(block(page)).toHaveAttribute('data-state', 'newer');
    await expect(block(page).locator('[data-action="loadNewer"]')).toBeVisible();
    await expect(page.locator('#research-item-version')).toHaveCount(0);
});

test('a newer version with the very same tree (the research committed only its files): Load takes it without asking', async ({ page }) => {
    await openResearch(page);
    const bridge = await fakeBridge(page);
    moveHead(bridge);
    await poll(page);
    await openResearchMenu(page);
    await expect(block(page)).toHaveAttribute('data-state', 'newer');
    await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
    // The message (the load's progress toast runs beside it until the version is in).
    await expect(page.locator('.toast:not(.toast--progress)')).toContainText('In sync with the research');
    await expect(page.locator('#research-load-modal.active')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.research?.head)).toBe(bridge.head);
    await poll(page);
    await expect(dot(page)).toBeHidden();
    await openResearchMenu(page);
    await expect(block(page)).toHaveAttribute('data-state', 'inSync');
});

/** The research's file with Jan the first person in it, everything else as it was. */
function janFirst(ged: string): string {
    const [head, ...records] = ged.split(/\n(?=0 )/);
    const jan = records.find(r => r.startsWith('0 @P0003@ INDI'))!;
    return [head, jan, ...records.filter(r => r !== jan)].join('\n');
}

const firstNames = (page: Page) => page.evaluate(() => (Object.values(window.Strom.DataManager.getData().persons) as { firstName: string }[]).map(p => p.firstName));
const treeHead = (page: Page) => page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.research?.head);

test('a newer version with the same tree and another first person: Load takes the first person without asking, nothing else changes (1225)', async ({ page }) => {
    await openResearch(page);
    const bridge = await fakeBridge(page);
    expect(await firstNames(page)).toEqual(['Josef', 'Anna', 'Jan']);
    // What is of this app alone stays: the place where the work stands, a list of its own.
    const people = () => page.evaluate(() => { const { persons, ...rest } = window.Strom.DataManager.getData();
        return { persons: Object.values(persons).map(p => JSON.stringify(p)).sort(), rest: JSON.stringify(rest) }; });
    const before = await people();
    moveHead(bridge);
    bridge.treeGed = janFirst(researchGed(bridge.head));
    await poll(page);
    await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
    await expect(page.locator('.toast', { hasText: 'In sync with the research' }).first()).toBeVisible();
    await expect(page.locator('#research-load-modal.active')).toHaveCount(0);
    await expect.poll(() => treeHead(page)).toBe(bridge.head);
    expect(await firstNames(page)).toEqual(['Jan', 'Josef', 'Anna']);
    expect(await people()).toEqual(before);
    // No change of the user's: nothing waits for the research.
    await poll(page);
    await openResearchMenu(page);
    await expect(block(page)).toHaveAttribute('data-state', 'inSync');
    // Stored so: the page opened again starts on the new first person.
    await page.goto(page.url().split('?')[0]);
    await expect.poll(() => firstNames(page)).toEqual(['Jan', 'Josef', 'Anna']);
    await expect.poll(() => page.evaluate(() => { const id = window.Strom.TreeRenderer.getFocusPersonId(); return id && window.Strom.DataManager.getPerson(id)?.firstName; })).toBe('Jan');
});

test('another first person under the very same head (a newer research works the main person out anew): taken the same way (1225)', async ({ page }) => {
    await openResearch(page);
    const bridge = await fakeBridge(page);
    bridge.treeGed = janFirst(researchGed(bridge.head));
    await poll(page);
    await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
    await expect.poll(() => firstNames(page)).toEqual(['Jan', 'Josef', 'Anna']);
    await expect(page.locator('#research-load-modal.active')).toHaveCount(0);
    await openResearchMenu(page);
    await expect(block(page)).toHaveAttribute('data-state', 'inSync');
});

test('a newer version with a change and another first person: the load brings both (1225)', async ({ page }) => {
    await openResearch(page);
    const bridge = await fakeBridge(page);
    moveHead(bridge);
    bridge.treeGed = janFirst(researchGed(bridge.head, ['1 OCCU tesař']));
    await poll(page);
    await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
    await page.locator('#research-load-ok').click();
    await expect.poll(() => treeHead(page)).toBe(bridge.head);
    expect(await firstNames(page)).toEqual(['Jan', 'Josef', 'Anna']);
});

test.describe('the main person the research says in its status (status.mainPerson, 1225)', () => {
    const FEATURE = 'status.mainPerson';
    const setUp = async (page: Page) => { await openResearch(page); const bridge = await fakeBridge(page); await poll(page); return bridge; };
    const inSync = async (page: Page) => { await openResearchMenu(page); await expect(block(page)).toHaveAttribute('data-state', 'inSync'); };

    test('another one than the tree starts with, the same head: first at once, nothing asked and nothing to send', async ({ page }) => {
        const bridge = await setUp(page);
        expect(await firstNames(page)).toEqual(['Josef', 'Anna', 'Jan']);
        bridge.features = [...(bridge.features ?? []), FEATURE];
        bridge.mainPerson = 'P0003';
        await poll(page);
        await expect.poll(() => firstNames(page)).toEqual(['Jan', 'Josef', 'Anna']);
        await expect(page.locator('#research-load-modal.active')).toHaveCount(0);
        const saves = await page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.lastModifiedAt);
        await poll(page);
        await poll(page);
        expect(await page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.lastModifiedAt)).toBe(saves);
        await inSync(page);
        expect(bridge.posts).toHaveLength(0);
        // Stored so: the page opened again starts on them, in sync too.
        await page.goto(page.url().split('?')[0]);
        await expect.poll(() => firstNames(page)).toEqual(['Jan', 'Josef', 'Anna']);
        await poll(page);
        await inSync(page);
        expect(bridge.posts).toHaveLength(0);
    });

    test('a default person set here stays the default one', async ({ page }) => {
        const bridge = await setUp(page);
        await page.evaluate(async () => {
            const S = window.Strom;
            const anna = (Object.values(S.DataManager.getData().persons) as { id: string; firstName: string }[]).find(p => p.firstName === 'Anna')!;
            S.DataManager.setDefaultPerson(anna.id as never);
        });
        const byDefault = () => page.evaluate(() => { const d = window.Strom.DataManager.getData(); const id = d.defaultPersonId as string; return (d.persons as Record<string, { firstName: string }>)[id]?.firstName; });
        expect(await byDefault()).toBe('Anna');
        bridge.features = [...(bridge.features ?? []), FEATURE];
        bridge.mainPerson = 'P0003';
        await poll(page);
        await expect.poll(async () => (await firstNames(page))[0]).toBe('Jan');
        expect(await byDefault()).toBe('Anna');
        await inSync(page);
        expect(bridge.posts).toHaveLength(0);
    });

    test('without the feature, with an unknown id or one of a wrong shape: nothing happens', async ({ page }) => {
        const bridge = await setUp(page);
        const before = bridge.features ?? [];
        bridge.mainPerson = 'P0003';
        await poll(page);
        expect(await firstNames(page)).toEqual(['Josef', 'Anna', 'Jan']);
        bridge.features = [...before, FEATURE];
        for (const wrong of ['P9999', 'F0001', '__proto__', '', null, 3, ['P0003'], { id: 'P0003' }]) {
            bridge.mainPerson = wrong;
            await poll(page);
            expect(await firstNames(page), JSON.stringify(wrong)).toEqual(['Josef', 'Anna', 'Jan']);
        }
        await inSync(page);
    });

    test('changes not in the research yet, or another head there: it waits, the changes stay', async ({ page }) => {
        const bridge = await setUp(page);
        const anna = () => page.evaluate(() => (Object.values(window.Strom.DataManager.getData().persons) as { firstName: string; lastName: string }[]).find(p => p.firstName === 'Anna')!.lastName);
        await page.evaluate(() => {
            const D = window.Strom.DataManager;
            const p = (Object.values(D.getData().persons) as { id: string; firstName: string }[]).find(x => x.firstName === 'Anna')!;
            D.updatePerson(p.id as never, { lastName: 'Svobodníková' } as never);
        });
        bridge.features = [...(bridge.features ?? []), FEATURE];
        bridge.mainPerson = 'P0003';
        await poll(page);
        expect(await firstNames(page)).toEqual(['Josef', 'Anna', 'Jan']);
        expect(await anna()).toBe('Svobodníková');
        await page.evaluate(() => { window.Strom.DataManager.undo(); });
        moveHead(bridge);
        await poll(page);
        expect(await firstNames(page)).toEqual(['Josef', 'Anna', 'Jan']);
    });
});

test.describe('updating over changes the research does not have', () => {
    test('the pill; "Send, then load" waits for the research, then the new version loads by itself', async ({ page }) => {
        await page.clock.install();
        await openResearch(page, { edit: true });
        const bridge = await fakeBridge(page, { head: NEW_HEAD, treeGed: researchGed(NEW_HEAD) });
        await poll(page);
        const pill = page.locator('#research-sync-pill');
        await expect(pill).toBeVisible();
        await expect(pill).toContainText('Changes not in the research');

        await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
        const dialog = page.locator('#confirmation-modal');
        await expect(dialog).toContainText("There are changes the research doesn't have");
        await expect(dialog).toContainText('the research has a newer version');
        await expect(dialog.locator('.confirm-aside-btn')).toHaveText('Load without changes');
        await dialog.getByRole('button', { name: 'Send, then load' }).click();
        await pillRead(page, 'Sent to the research', '.toast:not(.toast--progress)');
        // The message (the load's progress toast, gone for the question, may still fade beside it).
        await expect(page.locator('.toast:not(.toast--progress)')).toContainText('Sent to the research');
        await expect(pill).toContainText('Confirm the changes in the research, then the new version loads');

        // Written in the research: its record says so, the version holds the change.
        bridge.inbox = [];
        Object.assign(bridge.sends[0], { state: 'written', decidedAt: new Date().toISOString() });
        bridge.lastIntake = { id: 'I0042', at: new Date(Date.now() + 1000).toISOString() };
        bridge.head = 'aa11bb22cc33';
        bridge.treeGed = researchGed('aa11bb22cc33').replace('1 NAME Jan /Fíšek/', '1 NAME Jan /Fíšek/\n1 BIRT\n2 PLAC Praha');
        await poll(page);
        await expect(page.locator('.toast:not(.toast--progress)')).toContainText('Research version loaded.');
        // Sent by hand, nothing to send: only the Send button's empty place stays.
        await expect(pill).not.toHaveClass(/is-warn|is-wait/);
        await expect(pill.locator('#research-sync-send')).toHaveCount(0);
        const meta = await page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata());
        expect(meta.research.head).toBe('aa11bb22cc33');
    });

    test('another tree open: the research tree is switched to before the question; neither answer touches the other tree', async ({ page }) => {
        await openResearch(page, { edit: true });
        const researchTreeId = await page.evaluate(() => window.Strom.TreeManager.getActiveTreeId());
        const bridge = await fakeBridge(page, { head: NEW_HEAD, treeGed: researchGed(NEW_HEAD) });
        await poll(page);
        // The user's own tree is open (as when ?live= starts on the last active tree).
        const otherId = await page.evaluate(async () => {
            const id = await window.Strom.DataManager.importAsNewTree({ version: 11, persons: {}, partnerships: {} } as never, 'Mrkváskovi');
            const dm = window.Strom.DataManager;
            dm.createPerson({ firstName: 'Václav', lastName: 'Mrkvásek', gender: 'male' } as never);
            return id;
        });
        await page.evaluate((id) => window.Strom.UI.switchToTree(id), otherId);
        const otherBefore = await page.evaluate((id) => window.Strom.TreeManager.getTreeData(id).then(d => JSON.stringify(d)), otherId);

        await page.evaluate((u) => { void window.Strom.UI.importResearchFromUrl(u); }, `${BRIDGE}/tree.ged`);
        const dialog = page.locator('#confirmation-modal');
        await expect(dialog).toContainText("There are changes the research doesn't have");
        // Behind the question: the research tree, not the user's other tree.
        expect(await page.evaluate(() => window.Strom.TreeManager.getActiveTreeId())).toBe(researchTreeId);
        await expect(card(page, 'Jan')).toBeVisible();

        // "Send, then load" sends the research tree.
        await dialog.getByRole('button', { name: 'Send, then load' }).click();
        await expect.poll(() => bridge.posts.length).toBe(1);
        expect(bridge.posts[0]).toContain(`1 _STROM_APP_TREE ${researchTreeId}`);
        expect(bridge.posts[0]).not.toContain('Mrkvásek');

        // "Load without changes" replaces the research tree only.
        // The closed dialog keeps the first question's text: wait for it to
        // close, then for the new question, not for the text alone (under load
        // the old text matched before the research tree was switched to).
        await expect(dialog).not.toHaveClass(/active/);
        await page.evaluate((id) => window.Strom.UI.switchToTree(id), otherId);
        await page.evaluate((u) => { void window.Strom.UI.importResearchFromUrl(u); }, `${BRIDGE}/tree.ged`);
        await expect(dialog).toHaveClass(/active/);
        await expect(dialog).toContainText("There are changes the research doesn't have");
        expect(await page.evaluate(() => window.Strom.TreeManager.getActiveTreeId())).toBe(researchTreeId);
        await dialog.locator('.confirm-aside-btn').click();
        await expect(shownToast(page)).toContainText('Research version loaded.');
        const otherAfter = await page.evaluate((id) => window.Strom.TreeManager.getTreeData(id).then(d => JSON.stringify(d)), otherId);
        expect(otherAfter).toBe(otherBefore);
        expect(await page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata().research.head)).toBe(NEW_HEAD);
    });

    test('the bridge not running: the copy is the advice, overwriting set apart', async ({ page }) => {
        await openResearch(page, { edit: true });
        const bridge = await fakeBridge(page);
        await poll(page);
        bridge.down = true;
        await poll(page);
        await dropFile(page, 'tree-strom.ged', researchGed(NEW_HEAD));
        const dialog = page.locator('#confirmation-modal');
        await expect(dialog).toContainText("The research doesn't have these changes and the update will overwrite them");
        await expect(dialog.locator('#confirm-buttons > button.primary')).toHaveText('Open as copy');
        await expect(dialog.locator('.confirm-aside-btn')).toHaveText('Update and overwrite');
        await dialog.locator('#confirm-cancel-btn').click();
    });
});

test.describe('Research for this tree and "Transcription verified"', () => {
    test('lead / evidence: saved at once, not retroactive, older sources linked; the send says evidence', async ({ page }) => {
        await page.clock.install();
        await openResearch(page);
        const bridge = await fakeBridge(page);
        await poll(page);
        // A source of the user's, sent before the switch.
        await page.evaluate(() => {
            const dm = window.Strom.DataManager;
            const jan = Object.values(dm.getData().persons).find((p: any) => p.firstName === 'Jan') as any;
            const src = dm.addSource({ title: 'Křestní matrika Čáslav', reference: 'fol. 112', transcript: 'Jan, syn Josefa Fíška' });
            dm.updatePerson(jan.id, { birthSourceIds: [src.id] });
        });
        await page.evaluate(() => window.Strom.UI.researchSendNow());
        await pillRead(page, 'Sent to the research');
        await expect(shownToast(page)).toContainText('Sent to the research');

        await openResearchMenu(page, { expandMore: true });
        await page.locator('#research-item-tree-settings').click();
        const modal = page.locator('#research-tree-settings-modal');
        await expect(modal).toContainText('My source transcriptions');
        await expect(modal).toContainText('Applies to sources added or changed from the next send');
        await expect(modal.locator('#research-older-sources')).toBeHidden();
        await modal.locator('input[value="evidence"]').check();
        await expect(modal.locator('#research-older-sources')).toHaveText('Older sources with a transcription (1) ›');
        const link = await page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata().research);
        expect(link.transcripts).toBe('evidence');
        await modal.locator('#research-older-sources').click();
        await expect(page.locator('#sources-modal')).toHaveClass(/active/);
        await expect(page.locator('#sources-filter .segment-btn.active')).toHaveText('Transcription not verified');
        await expect(page.locator('#sources-list .source-title')).toHaveText(['Křestní matrika Čáslav']);
        await page.evaluate(() => window.Strom.UI.closeSourcesDialog());

        await editJan(page);
        await page.evaluate(() => window.Strom.UI.researchSendNow());
        await expect.poll(() => bridge.posts.length).toBe(2);
        expect(bridge.posts[1]).toContain('1 _STROM_TRANSCRIPTS evidence');
    });

    test('from the tree manager too', async ({ page }) => {
        await openResearch(page);
        await fakeBridge(page);
        await poll(page);
        await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());
        await page.locator('.tree-manager-item.active .tree-row-menu-btn').click();
        await page.locator('.tree-row-menu', { hasText: 'Research for this tree…' }).getByText('Research for this tree…').click();
        await expect(page.locator('#research-tree-settings-modal')).toContainText('Research for this tree');
    });

    test('the checkbox under the transcript: ticked and sent; emptying the transcript unticks; the research\'s reading has none, a change shows the note', async ({ page }) => {
        await openResearch(page);
        const bridge = await fakeBridge(page);
        await poll(page);
        const id = await page.evaluate(() => window.Strom.DataManager.addSource({ title: 'Křestní matrika Čáslav', transcript: 'Jan, syn Josefa' }).id);
        await page.evaluate((id) => window.Strom.UI.showEditSourceModal(id), id);
        const row = page.locator('#source-verified-row');
        await expect(row).toBeVisible();
        await expect(row).toContainText('I read it from the record. The research will take it as the first reading.');
        await page.locator('#input-source-verified').check();
        await page.locator('#input-source-transcript').fill('');
        await expect(row).toBeHidden();
        await page.locator('#input-source-transcript').fill('Jan, syn Josefa Fíška');
        await expect(page.locator('#input-source-verified')).not.toBeChecked();
        await page.locator('#input-source-verified').check();
        await page.locator('#source-editor-modal .primary', { hasText: 'Save' }).click();
        expect(await page.evaluate((id) => window.Strom.DataManager.getData().sources[id].transcriptVerified, id)).toBe(true);
        await editJan(page);
        await page.evaluate(() => window.Strom.UI.researchSendNow());
        await expect.poll(() => bridge.posts.length).toBe(1);
        expect(bridge.posts[0]).toMatch(/1 TEXT Jan, syn Josefa Fíška\r?\n1 _STROM_VERIFIED Y/);

        // The research's own source (read by it): no checkbox; the first change says what it becomes there.
        const researchSource = await page.evaluate(() => Object.values(window.Strom.DataManager.getData().sources).find((s: any) => s.refn === 'S0001') as any);
        expect(researchSource.readBy).toBe('research');
        await page.evaluate((id) => window.Strom.UI.showEditSourceModal(id), researchSource.id);
        await expect(page.locator('#source-verified-row')).toBeHidden();
        await expect(page.locator('#source-user-reading-note')).toBeHidden();
        await page.locator('#input-source-reference').fill('fol. 42');
        await expect(page.locator('#source-user-reading-note')).toContainText('The research read this transcription');
        await expect(page.locator('#source-verified-row')).toBeHidden();
        await page.locator('#input-source-reference').fill('fol. 41');
        await expect(page.locator('#source-user-reading-note')).toBeVisible();   // stays until the editor closes
    });

    test('who read it: one quiet line in the source viewer', async ({ page }) => {
        await openResearch(page);
        const id = await page.evaluate(() => (Object.values(window.Strom.DataManager.getData().sources).find((s: any) => s.refn === 'S0001') as any).id);
        await page.evaluate((id) => window.Strom.UI.showSourceViewer(id, null), id);
        await expect(page.locator('.viewer-read-by')).toHaveText('Transcription read by the research');
    });
});
