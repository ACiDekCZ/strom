import { test, expect, Page } from '@playwright/test';
import {
    fakeBridge, fakeHistoryR1, fakeAlign, historyGed, openResearch, poll, links, handedOff,
    HISTORY_R1_FEATURES, FAKE_KINDS, UUID, FakeBridge, FakeHistory,
} from './research-bridge.js';

/**
 * Kinds of history in Settings (spec 035 §1, §2, §5): the Search column beside
 * Show (the searches of regions and of places), the nine kinds of events with
 * their own Search switch, whose choice it is (this tree / the default), a
 * kind switched off at once through the bridge, a kind switched on waiting for
 * the research's terminal (with the estimate), the searches of origin switched
 * off and on, and the states: without `history.kinds` the box is as it always
 * was, without `history.align` the alignment is the research's, a research not
 * running, an archive. Invented data (fakeHistoryR1).
 */

const LINKS = ['send', 'open', 'live', 'app', 'setup', 'experiment', 'history-kinds', 'history-align'];
const KINDS_FEATURES = [...HISTORY_R1_FEATURES, 'experiments.split', 'experiments.pace', 'history.kinds', 'history.align'];

async function setup(page: Page, opts: { history?: Partial<FakeHistory>; features?: string[]; kinds?: string[]; own?: boolean; width?: number } = {}):
    Promise<{ bridge: FakeBridge; history: FakeHistory }> {
    if (opts.width) await page.setViewportSize({ width: opts.width, height: 800 });
    const history = fakeHistoryR1({
        split: { regions: true, places: true },
        pace: 'sometimes',
        kinds: { kinds: opts.kinds ?? [...FAKE_KINDS], own: opts.own ?? false, def: [...FAKE_KINDS] },
        align: fakeAlign(),
        ...opts.history,
    });
    const ged = historyGed();
    const bridge = await fakeBridge(page, { features: opts.features ?? KINDS_FEATURES, history, treeGed: ged, links: LINKS });
    await openResearch(page, { ged });
    await page.evaluate(() => { try { sessionStorage.removeItem('strom.historyKindsOpen'); } catch { /* none */ } });
    await poll(page);
    return { bridge, history };
}

const openSettings = (page: Page) => page.evaluate(() => window.Strom.UI.showSettingsDialog());
const box = (page: Page) => page.locator('#history-kinds');
const kindSwitch = (page: Page, k: string) => page.locator(`[data-search-kind="${k}"]`);
const confirmDialog = (page: Page) => page.locator('#confirmation-modal.active');
/** A kind switched off: its confirmation (1102) shows the impact first, then the write. */
const switchOff = async (page: Page, k: string) => {
    await kindSwitch(page, k).click();
    await expect(confirmDialog(page)).toBeVisible();
    await page.locator('#confirm-ok-btn').click();
    await expect(confirmDialog(page)).toHaveCount(0);
};
const openKinds = async (page: Page) => {
    await page.locator('#history-kinds .history-kinds-toggle').click();
    await expect(page.locator('#history-kinds-search')).toBeVisible();
};

test.describe('Kinds of history: Settings', () => {
    test('§1: the Search column, the searches of origin, the kinds and whose choice', async ({ page }) => {
        await setup(page);
        await openSettings(page);
        await expect(box(page)).toHaveClass(/has-search/);
        await expect(page.locator('.history-kinds-head')).toContainText('Show');
        await expect(page.locator('.history-kinds-head')).toContainText('Search');
        await expect(page.locator('#history-search-regions')).toHaveAttribute('data-state', 'on');
        await expect(page.locator('#history-search-places')).toHaveAttribute('data-state', 'on');
        await expect(page.locator('.history-search-pair-label')).toBeVisible();
        await expect(page.locator('#history-kinds-sum')).toHaveText('All 9 kinds searched · default choice');
        const toggle = page.locator('#history-kinds .history-kinds-toggle');
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await expect(page.locator('#history-kinds-search')).toHaveCount(0);
        await openKinds(page);
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await expect(page.locator('.history-kind-search-row')).toHaveCount(9);
        await expect(page.locator('.history-search-switch[data-search-kind][data-state="on"]')).toHaveCount(9);
        await expect(page.locator('.history-kinds-seg [data-scope="default"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('.history-kinds-seg [data-scope="tree"]')).toHaveAttribute('aria-pressed', 'false');
        await expect(page.locator('#history-align-link')).toBeVisible();
        // Kept open for the browser tab's session.
        await page.evaluate(() => window.Strom.UI.closeSettingsDialog());
        await openSettings(page);
        await expect(page.locator('#history-kinds-search')).toBeVisible();
    });

    test('§2: a kind switched off only after its confirmation with the impact; Cancel keeps it on', async ({ page }) => {
        const { history } = await setup(page);
        await openSettings(page);
        await openKinds(page);
        await kindSwitch(page, 'economy').click();
        // The impact first: what an alignment would hide of the kind, asked for the kinds without it.
        await expect(confirmDialog(page)).toBeVisible();
        await expect(page.locator('#confirm-title')).toHaveText('Turn off search: Economy');
        await expect(page.locator('#confirm-message')).toContainText('Aligning history with the settings would hide 1 found event of this kind. Nothing disappears before that.');
        await expect(page.locator('#confirm-message')).toContainText('Turning the kind back on does not search again in places the research has already gone through.');
        expect(history.align!.reads.at(-1)!.split(',')).not.toContain('economy');
        await expect(page.locator('#confirm-ok-btn')).toHaveText('Turn off');
        // Cancel: the kind stays on, nothing written.
        await page.locator('#confirm-cancel-btn').click();
        await expect(confirmDialog(page)).toHaveCount(0);
        await expect(kindSwitch(page, 'economy')).toHaveAttribute('data-state', 'on');
        expect(history.kindsWrites ?? []).toEqual([]);
        await expect(page.locator('#settings-modal')).toBeVisible();
        // Confirmed: written.
        await switchOff(page, 'economy');
        await expect(kindSwitch(page, 'economy')).toHaveAttribute('data-state', 'off');
        await expect.poll(() => history.kindsWrites).toEqual([{ kinds: FAKE_KINDS.filter(k => k !== 'economy'), scope: 'default' }]);
        const off = page.locator('.history-kinds-off');
        await expect(off).toContainText('Economy is no longer searched. Found events stay visible.');
        await expect(off.locator('[data-hk-action="align"]')).toBeVisible();
        await expect(page.locator('#history-kinds-sum')).toHaveText('8 of 9 kinds searched · not searched: economy · default choice');
        // The status agrees: still off.
        await poll(page);
        await expect(kindSwitch(page, 'economy')).toHaveAttribute('data-state', 'off');
        // A refusal takes it back with its sentence at the switch (6.1), no toast.
        history.kindsReply = { status: 503, body: { error: 'busy', code: 'research.busy', text: 'busy' } };
        await switchOff(page, 'war');
        await expect(kindSwitch(page, 'war')).toHaveAttribute('data-state', 'on');
        await expect(page.locator('#history-kinds-search .pend-msg')).toBeVisible();
        await expect(page.locator('.toast', { hasText: 'busy' })).toHaveCount(0);
    });

    test('6a: a kind switched off says Saving… dashed until the research answers; refused, it is back with Unchanged and Try again', async ({ page }) => {
        const { history } = await setup(page);
        await openSettings(page);
        await openKinds(page);
        // The preview and the write each wait for a gate (the research answers when the test says).
        let openPreview: () => void = () => {};
        let preview = new Promise<void>(r => { openPreview = r; });
        await page.route(/\/history\/align/, async (route) => { await preview; await route.fallback(); });
        let openWrite: () => void = () => {};
        let write = new Promise<void>(r => { openWrite = r; });
        await page.route(/\/history\/kinds/, async (route) => { await write; await route.fallback(); });
        const sw = kindSwitch(page, 'economy');
        const row = page.locator('.history-kind-search-row', { has: sw });
        await sw.click();
        // Before the dialog: the switch waits for the preview, dashed with its spinner.
        await expect(sw).toHaveAttribute('data-pend', '1');
        await expect(row.locator('.busy-st .busy-spin')).toBeVisible();
        await expect(confirmDialog(page)).toHaveCount(0);
        openPreview();
        await expect(confirmDialog(page)).toBeVisible();
        await expect(sw).not.toHaveAttribute('data-pend', '1');
        await page.locator('#confirm-ok-btn').click();
        // Saving: off at once, dashed, locked, its words after 120 ms; another click goes nowhere.
        await expect(sw).toHaveAttribute('data-state', 'off');
        await expect(sw).toHaveAttribute('data-pend', '1');
        await expect(sw).toHaveAttribute('aria-busy', 'true');
        await expect(sw).toHaveAttribute('aria-disabled', 'true');
        await expect(row.locator('.busy-st')).toHaveText('Saving…');
        await sw.click({ force: true });
        await expect(confirmDialog(page)).toHaveCount(0);
        // Confirmed: at rest, off, no words.
        openWrite();
        await expect(sw).not.toHaveAttribute('data-pend', '1');
        await expect(sw).toHaveAttribute('data-state', 'off');
        await expect(row.locator('.busy-st')).toHaveCount(0);
        expect(history.kindsWrites).toHaveLength(1);
        // Refused: back on, the research's reason at the switch with Try again, no toast.
        write = new Promise<void>(r => { openWrite = r; });
        preview = Promise.resolve();
        history.kindsReply = { status: 409, body: { error: 'refused', code: 'history.kinds.refused', text: 'a history read is running' } };
        const war = kindSwitch(page, 'war');
        const warRow = page.locator('.history-kind-search-row', { has: war });
        await switchOff(page, 'war');
        await expect(warRow.locator('.busy-st')).toHaveText('Saving…');
        openWrite();
        await expect(war).toHaveAttribute('data-state', 'on');
        const msg = page.locator('#history-kinds-search .pend-msg');
        await expect(msg).toHaveText(/Unchanged: a history read is running/);
        await expect(msg).toHaveAttribute('role', 'alert');
        await expect(page.locator('.toast', { hasText: 'history read' })).toHaveCount(0);
        // Try again writes again (without asking again), and goes through now.
        delete history.kindsReply;
        await msg.getByRole('button', { name: 'Try again' }).click();
        await expect(confirmDialog(page)).toHaveCount(0);
        await expect(war).toHaveAttribute('data-state', 'off');
        await expect(page.locator('#history-kinds-search .pend-msg')).toHaveCount(0);
        await expect.poll(() => history.kindsWrites!.length).toBe(3);
    });

    test('6a: a search of origin switched off is dashed until the research answers; refused, back on with its sentence', async ({ page }) => {
        const { history } = await setup(page);
        await openSettings(page);
        let open: () => void = () => {};
        const gate = new Promise<void>(r => { open = r; });
        await page.route(/\/experiments/, async (route) => { await gate; await route.fallback(); });
        history.offReply = { status: 409, body: { error: 'refused', code: 'experiments.refused', text: 'a history read is running' } };
        const places = page.locator('#history-search-places');
        await places.click();
        await expect(places).toHaveAttribute('data-state', 'off');
        await expect(places).toHaveAttribute('data-pend', '1');
        await expect(page.locator('#history-origin-note .busy-st')).toHaveText('Saving…');
        open();
        await expect(places).toHaveAttribute('data-state', 'on');
        await expect(places).not.toHaveAttribute('data-pend', '1');
        await expect(page.locator('#history-origin-note .pend-msg')).toContainText('Unchanged: a history read is running');
        await expect(page.locator('.toast', { hasText: 'history read' })).toHaveCount(0);
    });

    test('§2: a kind switched on waits with the estimate, continues in the terminal and comes back by the status', async ({ page }) => {
        const { bridge, history } = await setup(page, { kinds: FAKE_KINDS.filter(k => k !== 'law' && k !== 'economy'), own: true, features: [...KINDS_FEATURES, 'handoffs'] });
        await openSettings(page);
        await openKinds(page);
        await expect(page.locator('.history-kinds-seg [data-scope="tree"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('.history-kinds-scope-note')).toContainText('Applies only to the research of the tree');
        await kindSwitch(page, 'law').click();
        await expect(kindSwitch(page, 'law')).toHaveAttribute('data-state', 'pend');
        const pend = page.locator('#history-kinds-pend');
        await expect(pend.locator('.history-kinds-pend-title')).toHaveText('Turn on search:');
        await expect(pend.locator('.history-kinds-chip')).toHaveText(['law']);
        await expect(pend.locator('.history-kinds-cost')).toContainText('To be searched in 1 region and 1 place, about 2 research sessions');
        // The estimate asked with the kinds as they would be (decoded from the query).
        expect(history.align!.reads.at(-1)!.split(',')).toContain('law');
        expect(history.kindsWrites ?? []).toEqual([]);
        // Cancel: nothing written.
        await pend.locator('[data-hk-action="cancel"]').click();
        await expect(pend).toHaveCount(0);
        await expect(kindSwitch(page, 'law')).toHaveAttribute('data-state', 'off');
        // Again, and continue in the research: its terminal confirms, no agent works there — the mark, no AI.
        await kindSwitch(page, 'law').click();
        const go = pend.locator('[data-hk-action="go"]');
        await expect(go.locator('.research-open-mark')).toHaveCount(1);
        await expect(go.locator('.research-ai-badge')).toHaveCount(0);
        await expect(go).toHaveAccessibleName('Continue in the research, opens in the research');
        await go.click();
        await expect(pend).toHaveClass(/is-waiting/);
        const again = pend.locator('[data-hk-action="again"]');
        await expect(again.locator('.research-open-mark')).toHaveCount(1);
        await expect(again.locator('.research-ai-badge')).toHaveCount(0);
        await expect(pend.locator('.history-kinds-pend-title')).toHaveText('Waiting for confirmation in the research');
        expect(history.kindsWrites).toEqual([{ kinds: FAKE_KINDS.filter(k => k !== 'economy'), scope: 'tree' }]);
        const launched = await links(page);
        expect(launched.at(-1)).toMatch(new RegExp(`^strom-research://history-kinds\\?tree=${UUID}&scope=tree&kinds=`));
        // Locked while waiting.
        await expect(kindSwitch(page, 'economy')).toHaveAttribute('aria-disabled', 'true');
        // The research took the link (its handoff in the status): the button is at rest before the terminal confirms.
        // Still "Opening the research…" when its row goes, it would say so in a progress toast over the message.
        await expect(again).toHaveAttribute('data-busy', 'busy');
        bridge.handoffs = await handedOff(page);
        expect(bridge.handoffs).toHaveLength(1);
        await expect(again).not.toHaveAttribute('data-busy');
        // The terminal confirms: the status brings it.
        history.kinds!.kinds = FAKE_KINDS.filter(k => k !== 'economy');
        await poll(page);
        await expect(page.locator('.toast').last()).toContainText('Law is searched again.');
        await expect(pend).toHaveCount(0);
        await expect(kindSwitch(page, 'law')).toHaveAttribute('data-state', 'on');
    });

    test('§2: Continue in the research says Sending… on its button through the write, a second click sends nothing', async ({ page }) => {
        const { history } = await setup(page, { kinds: FAKE_KINDS.filter(k => k !== 'law' && k !== 'economy'), own: true });
        let release!: () => void;
        const held = new Promise<void>(r => { release = r; });
        await page.route(url => url.pathname.endsWith('/history/kinds'), async route => {
            if (route.request().method() === 'POST') await held;
            await route.fallback();
        });
        await openSettings(page);
        await openKinds(page);
        await kindSwitch(page, 'law').click();
        const pend = page.locator('#history-kinds-pend');
        const go = pend.locator('[data-hk-action="go"]');
        await go.click();
        await expect(go).toHaveAttribute('data-busy', 'busy');
        await expect(go).toContainText('Sending…');
        await go.click({ force: true });
        release();
        await expect(pend).toHaveClass(/is-waiting/);
        expect(history.kindsWrites).toEqual([{ kinds: FAKE_KINDS.filter(k => k !== 'economy'), scope: 'tree' }]);
        expect((await links(page)).filter(l => l.startsWith('strom-research://history-kinds'))).toHaveLength(1);
    });

    test('§2: the confirmation of a switch-off without a preview says it without a number', async ({ page }) => {
        const { history } = await setup(page, { features: KINDS_FEATURES.filter(f => f !== 'history.align') });
        await openSettings(page);
        await openKinds(page);
        await kindSwitch(page, 'war').click();
        await expect(confirmDialog(page)).toBeVisible();
        await expect(page.locator('#confirm-message')).toContainText('Found events of this kind would be hidden only by aligning history with the settings. Nothing disappears before that.');
        await page.locator('#confirm-ok-btn').click();
        await expect.poll(() => history.kindsWrites).toEqual([{ kinds: FAKE_KINDS.filter(k => k !== 'war'), scope: 'default' }]);
    });

    test('§2: a preview the research refuses: the confirmation without a number', async ({ page }) => {
        const { history } = await setup(page, { history: { align: fakeAlign({ previewReply: { status: 503, body: { error: 'busy', code: 'research.busy', text: 'busy' } } }) } });
        await openSettings(page);
        await openKinds(page);
        await kindSwitch(page, 'war').click();
        await expect(page.locator('#confirm-message')).toContainText('Found events of this kind would be hidden only by aligning history with the settings.');
        await page.keyboard.press('Escape');
        await expect(confirmDialog(page)).toHaveCount(0);
        await expect(kindSwitch(page, 'war')).toHaveAttribute('data-state', 'on');
        expect(history.kindsWrites ?? []).toEqual([]);
    });

    test('§2: no kind searched says so', async ({ page }) => {
        await setup(page, { kinds: [], own: true });
        await openSettings(page);
        await openKinds(page);
        await expect(page.locator('.history-kinds-alloff')).toContainText('No kind is searched.');
        await expect(page.locator('.history-search-switch[data-search-kind][data-state="off"]')).toHaveCount(9);
    });

    test('§2: a search of origin switched off at once, switched on waits for the terminal', async ({ page }) => {
        const { history } = await setup(page);
        await openSettings(page);
        const regions = page.locator('#history-search-regions');
        await regions.click();
        await expect(regions).toHaveAttribute('data-state', 'off');
        expect(history.split).toEqual({ regions: false, places: true });
        await expect(page.locator('#history-origin-note')).toContainText('Regional history is no longer searched for this tree.');
        await regions.click();
        await expect(regions).toHaveAttribute('data-state', 'pend');
        await expect(page.locator('#history-origin-note')).toContainText("Regional history: turning on waits for confirmation in the research's terminal window.");
        expect((await links(page)).at(-1)).toMatch(/^strom-research:\/\/experiment\?/);
        history.split!.regions = true;
        await poll(page);
        await expect(regions).toHaveAttribute('data-state', 'on');
        await expect(page.locator('#history-origin-note')).toHaveCount(0);
    });

    test('§5: without history.kinds the box is byte for byte as before; with it and without again', async ({ page }) => {
        const { bridge } = await setup(page, { features: KINDS_FEATURES.filter(f => f !== 'history.kinds' && f !== 'history.align') });
        await openSettings(page);
        await expect(box(page)).toBeVisible();
        const before = await box(page).evaluate(n => n.outerHTML);
        expect(before).not.toContain('hk-added');
        bridge.features = KINDS_FEATURES;
        await poll(page);
        await expect(page.locator('#history-kinds .hk-added').first()).toBeAttached();
        bridge.features = KINDS_FEATURES.filter(f => f !== 'history.kinds' && f !== 'history.align');
        await poll(page);
        await expect(page.locator('#history-kinds .hk-added')).toHaveCount(0);
        expect(await box(page).evaluate(n => n.outerHTML)).toBe(before);
    });

    test('§5: without history.align the alignment is the research\'s', async ({ page }) => {
        await setup(page, { features: KINDS_FEATURES.filter(f => f !== 'history.align') });
        await openSettings(page);
        await openKinds(page);
        await expect(page.locator('#history-align-link')).toHaveCount(0);
        const none = page.locator('#history-align-none');
        await expect(none).toContainText('Aligning found history with the settings is done in the research.');
        await none.locator('[data-hk-action="open-research"]').click();
        expect((await links(page)).at(-1)).toMatch(new RegExp(`^strom-research://open\\?tree=${UUID}`));
    });

    test('§5: a research not running — the sentence, the switches disabled', async ({ page }) => {
        const { bridge } = await setup(page);
        await openSettings(page);
        await openKinds(page);
        bridge.down = true;
        await poll(page);
        await expect(box(page)).toHaveClass(/is-down/);
        // Spec 172 §6: the mark "Research off" in place of the sentence.
        await expect(page.locator('.history-kinds-down .research-live--badge .rs-mark__t')).toHaveText('Research off');
        await expect(page.locator('.history-kinds-down .history-off-fallback')).toBeHidden();
        await expect(kindSwitch(page, 'war')).toHaveAttribute('aria-disabled', 'true');
        await expect(page.locator('#history-search-regions')).toHaveAttribute('aria-disabled', 'true');
        const opacity = await kindSwitch(page, 'war').evaluate(n => getComputedStyle(n).opacity);
        expect(Number(opacity)).toBeCloseTo(0.45, 2);
        await kindSwitch(page, 'war').click({ force: true });
        await expect(kindSwitch(page, 'war')).toHaveAttribute('data-state', 'on');
    });

    test('§5: an archive says only that it does not search', async ({ page }) => {
        const { bridge } = await setup(page);
        bridge.statusExtra = { tree: { id: UUID, name: 'Fíškovi', state: 'archive' } };
        await poll(page);
        await openSettings(page);
        await expect(page.locator('#history-kinds-archive')).toHaveText('The research does not search here.');
        await expect(page.locator('#history-kinds .history-search-switch')).toHaveCount(0);
        await expect(page.locator('#history-kinds .history-kinds-toggle')).toHaveCount(0);
    });

    test('German at 360 px: nothing wider than the box', async ({ page }) => {
        await setup(page, { width: 360, kinds: FAKE_KINDS.filter(k => k !== 'law'), own: true });
        await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
        await openSettings(page);
        await openKinds(page);
        await kindSwitch(page, 'law').click();
        await switchOff(page, 'economy');
        await expect(page.locator('#history-kinds-pend')).toBeVisible();
        await expect(page.locator('.history-kinds-off')).toBeVisible();
        const over = await page.evaluate(() => {
            const root = document.getElementById('history-kinds')!;
            const r = root.getBoundingClientRect();
            const wide: string[] = [];
            if (root.scrollWidth > root.clientWidth) wide.push(`#history-kinds ${root.scrollWidth}>${root.clientWidth}`);
            for (const n of root.querySelectorAll<HTMLElement>('*')) {
                const b = n.getBoundingClientRect();
                if (b.width && (b.right > r.right + 0.5 || b.left < r.left - 0.5)) wide.push(`${n.className || n.tagName} ${Math.round(b.left)}–${Math.round(b.right)}`);
            }
            const modal = document.querySelector<HTMLElement>('#settings-modal .modal-content') ?? document.documentElement;
            if (modal.scrollWidth > modal.clientWidth) wide.push(`modal ${modal.scrollWidth}>${modal.clientWidth}`);
            return wide;
        });
        expect(over).toEqual([]);
    });
});
