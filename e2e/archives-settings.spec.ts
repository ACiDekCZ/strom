import { readFileSync } from 'node:fs';
import { test, expect, Page } from '@playwright/test';
import { fakeBridge, links, openResearch, poll, FakeBridge } from './research-bridge.js';

/**
 * "Research for this tree › Archives" (spec 206 §1, §2, §8): the group from `/status.archives` (the light
 * status's part), the window with the list and one archive's detail from `GET /archives`, read when it opens and again
 * when the research says it changed; the last known state while the research does not run; an older research without
 * `archives.app` as before. A fake bridge, the samples of `src/__tests__/fixtures/research-archives.json`.
 */

const FEATURES = ['status.parts', 'archives.app'];
const samples = (): { status: Record<string, unknown>; list: Record<string, unknown> & { items: Record<string, unknown>[] } } =>
    JSON.parse(readFileSync(new URL('../src/__tests__/fixtures/research-archives.json', import.meta.url), 'utf8'));

async function setup(page: Page, opts: { features?: string[] } = {}): Promise<FakeBridge> {
    const { status, list } = samples();
    const b = await fakeBridge(page, {
        features: opts.features ?? FEATURES,
        links: ['send', 'open', 'live', 'app', 'setup', 'book', 'archive'],
        archives: { status, list, reads: 0 },
    });
    await openResearch(page);
    await poll(page);
    return b;
}

async function openSettings(page: Page): Promise<void> {
    await page.evaluate(() => window.Strom.UI.showResearchTreeSettings(window.Strom.TreeManager.getActiveTreeId()!));
    await expect(page.locator('#research-tree-settings-modal')).toBeVisible();
}

/** An archive with unknown terms strom keeps by hand only (as the bridge says it, B096). */
const keptArchive = (host: string): ReturnType<typeof samples>['list']['items'][number] => ({
    key: host, name: 'Ukázkový archiv Podlesí', hosts: [host], route: 'manual', by: 'strom', allowed: ['manual'], archiveAllows: ['manual'],
    defaultRoute: 'manual', browser: 'ok', agent: 'Claude', reason: { kind: 'unknown' }, used: false, waiting: { n: 0 },
    kept: { host, level: 'manual', normally: 'restricted', unknown: true, by: 'strom', at: '2026-12-01T10:00:00.000Z', holds: [], back: true },
}) as unknown as ReturnType<typeof samples>['list']['items'][number];

const group = (page: Page) => page.locator('#research-archives-group');
const win = (page: Page) => page.locator('#research-archives-modal');
const rows = (page: Page) => win(page).locator('.archives-row');
const chip = (page: Page, state: string) => win(page).locator(`.state-filter [data-state-filter="${state}"]`);
const chips = (page: Page) => win(page).locator('.state-filter .hd-chip');

async function openWindow(page: Page): Promise<void> {
    await openSettings(page);
    await group(page).locator('summary').click();
    await page.locator('#research-archives-open').click();
    await expect(win(page)).toBeVisible();
}

test.describe('Research for this tree › Archives', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('an older research: no group, nothing read', async ({ page }) => {
        const b = await setup(page, { features: ['status.parts'] });
        await openSettings(page);
        await expect(page.locator('#research-readtask-host')).toBeAttached();
        await expect(group(page)).toHaveCount(0);
        expect(b.archives!.reads).toBe(0);
    });

    test('the group from the light status; the list read only when the window opens; a detail and back', async ({ page }) => {
        const b = await setup(page);
        await openSettings(page);
        await expect(group(page).locator('.research-group-value-full')).toHaveText('5 archives used by this research · without a decision: the default way (usual)');
        expect(b.archives!.reads).toBe(0);
        await group(page).locator('summary').click();
        await page.locator('#research-archives-open').click();
        await expect(rows(page)).toHaveCount(8);
        expect(b.archives!.reads).toBe(1);
        await expect(win(page).locator('.archives-group-title')).toHaveText(['Used by this research · 5', 'Other archives · 3']);
        await expect(win(page).locator('[data-common="auto"]')).toHaveAttribute('aria-checked', 'true');

        await page.locator('#archives-search').fill('trebon');
        await expect(rows(page)).toHaveCount(1);
        await page.locator('#archives-search').fill('');
        await win(page).locator('[data-archive="horni-lhotka"]').click();
        await expect(page.locator('#research-archives-title')).toHaveText('Ukázkový archiv Horní Lhotka');
        await expect(win(page).locator('input[value="manual"]')).toBeChecked();
        await expect(win(page).locator('input[value="manual"]')).toBeEnabled();
        expect(b.archives!.posts ?? []).toEqual([]);
        // Escape: the list again, on the same row; then out, the settings stay.
        await page.keyboard.press('Escape');
        await expect(win(page).locator('[data-archive="horni-lhotka"]')).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(win(page)).toHaveCount(0);
        await expect(page.locator('#research-archives-open')).toBeFocused();
        expect(b.archives!.reads).toBe(1);
    });

    test('the foot of a detail leads back to the list, to the same place; of the list, the cross and a click outside close', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 500 });
        const b = await setup(page);
        await openWindow(page);
        const foot = page.locator('#research-archives-done');
        await expect(foot).toHaveText('Done');
        const last = rows(page).last();
        const key = await last.getAttribute('data-archive');
        await last.scrollIntoViewIfNeeded();
        const scroll = () => win(page).locator('.modal-content').evaluate(el => el.scrollTop);
        const at = await scroll();
        expect(at).toBeGreaterThan(0);
        await last.click();
        await expect(foot).toHaveText('Back to the list of archives');
        await foot.click();
        await expect(foot).toHaveText('Done');
        await expect(win(page).locator(`[data-archive="${key}"]`)).toBeFocused();
        expect(await scroll()).toBe(at);

        // A way changed: back in the list its new state.
        await win(page).locator('[data-archive="lhotka"]').click();
        await win(page).locator('input[name="archives-route"][value="manual"]').click();
        await expect(win(page).locator('.research-readtask-note.is-ok')).toBeVisible();
        // A double click goes to the list and stays there.
        await foot.dblclick();
        await expect(win(page).locator('[data-archive="lhotka"] .archives-row-route')).toHaveText('Images by hand only');
        expect(b.archives!.posts).toHaveLength(1);
        await foot.click();
        await expect(win(page)).toHaveCount(0);

        for (const out of [() => page.locator('#research-archives-x').click(), () => win(page).evaluate(el => (el as HTMLElement).click())]) {
            await page.locator('#research-archives-open').click();
            await win(page).locator('[data-archive="lhotka"]').click();
            await expect(foot).toHaveText('Back to the list of archives');
            await out();
            await expect(win(page)).toHaveCount(0);
        }
    });

    test('an archive kept stricter by strom: why, and the return by the research\'s window; a downloader not written has no way (B096)', async ({ page }) => {
        const b = await setup(page);
        const { list } = samples();
        list.items.push(keptArchive('podlesi.example'));
        Object.assign(list.items.find(i => i.key === 'lhotka')!, { unfinished: { connector: 'lhotka', title: 'Lhotka' } });
        b.archives!.list = list;
        await openWindow(page);
        await win(page).locator('[data-archive="podlesi.example"]').click();
        await expect(win(page).locator('.archives-now')).toHaveText('Images by hand only');
        await expect(win(page)).toContainText('Kept so by Strom since');
        await expect(win(page)).toContainText("Strom does not know this archive's terms. Strom stored the stricter way itself");
        await expect(win(page)).not.toContainText('as an archive with restrictions');
        const back = page.locator('#archives-kept-back');
        await expect(back).toContainText('Return to the usual treatment');
        await back.click();
        expect(await links(page)).toEqual([expect.stringMatching(/^strom-research:\/\/archive\?tree=[^&]+&host=podlesi\.example$/)]);
        expect(b.archives!.posts ?? []).toEqual([]);

        await page.locator('#research-archives-done').click();
        await win(page).locator('[data-archive="lhotka"]').click();
        await expect(win(page).locator('.archives-now')).toHaveText('No downloading yet');
        await expect(win(page).locator('input[name="archives-route"]')).toHaveCount(0);
    });

    test('a slow answer holds neither the window nor the status; what changed is read again', async ({ page }) => {
        const b = await setup(page);
        let release = (): void => undefined;
        b.archives!.gate = new Promise<void>(r => { release = r; });
        await openWindow(page);
        await expect(win(page).locator('.archives-state')).toHaveText('Loading…');
        const asks = b.statusAsks!.length;
        await poll(page);
        expect(b.statusAsks!.length).toBeGreaterThan(asks);
        release();
        await expect(rows(page)).toHaveCount(8);
        expect(b.archives!.reads).toBe(1);

        await page.locator('#archives-search').fill('lhotka');
        const { list } = samples();
        list.items.find(i => i.key === 'lhotka')!.route = 'browser';
        b.archives!.list = { ...list, rev: 'b2' };
        b.archives!.status = { ...b.archives!.status, rev: 'b2' };
        await poll(page);
        await expect(win(page).locator('[data-archive="lhotka"] .archives-row-route')).toHaveText('Images through the browser');
        await expect(page.locator('#archives-search')).toBeFocused();
        await expect(page.locator('#archives-search')).toHaveValue('lhotka');
        expect(b.archives!.reads).toBe(2);
    });

    test('a busy research: said so, tried again; broken data show nothing as allowed', async ({ page }) => {
        const b = await setup(page);
        b.archives!.reply = { status: 503, body: { code: 'research.busy' } };
        await openWindow(page);
        await expect(win(page).locator('.archives-state')).toContainText('busy right now');
        b.archives!.reply = { status: 200, body: { items: [null, 5, { key: 'x', name: 'X', hosts: 'x', route: 'turbo', allowed: ['turbo'], reason: 'free' }] } };
        await page.locator('#archives-retry').click();
        await expect(rows(page)).toHaveCount(1);
        await rows(page).click();
        await expect(win(page).locator('.archives-now')).toHaveText('A way unknown to this version of the app');
        await expect(win(page).locator('input')).toHaveCount(0);
    });

    test('the research does not run: the last known state, the choices at rest', async ({ page }) => {
        const b = await setup(page);
        await openWindow(page);
        await expect(rows(page)).toHaveCount(8);
        b.down = true;
        await poll(page);
        await expect(win(page).locator('.archives-state')).toContainText('The research is not running. Last known state from');
        await expect(win(page).locator('[data-common="ask"]')).toBeDisabled();
        await win(page).locator('[data-archive="lhotka"]').click();
        await expect(win(page)).toContainText('The research is not running; changes are possible once it runs.');
        await expect(win(page).locator('.archives-tile').first()).toHaveCSS('opacity', '0.55');
        await page.locator('#archives-back').click();
        await win(page).locator('[data-archive="dfg-viewer"]').click();
        await expect(win(page)).not.toContainText('changes are possible');
    });
});

test.describe('Archives: the choices written to the research (spec 206 §2, §3)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });
    const way = (page: Page, value: string) => win(page).locator(`input[name="archives-route"][value="${value}"]`);
    const okNote = (page: Page) => win(page).locator('.research-readtask-note.is-ok');
    async function openArchive(page: Page, key: string): Promise<void> {
        await openWindow(page);
        await win(page).locator(`[data-archive="${key}"]`).click();
        await expect(page.locator('#archives-back')).toBeVisible();
    }
    function gate(b: FakeBridge): () => void {
        let release = (): void => undefined;
        b.archives!.writeGate = new Promise<void>(r => { release = r; });
        return () => release();
    }

    test('a way: only by a click; at once dashed and locked, then confirmed; the arrows alone choose nothing', async ({ page }) => {
        const b = await setup(page);
        await openArchive(page, 'lhotka');
        await expect(way(page, 'default')).toBeChecked();
        await expect(win(page)).toContainText('the tasks that waited for the archive return to the queue');
        await way(page, 'default').focus();
        await page.keyboard.press('ArrowDown');
        await expect(way(page, 'slow')).toBeFocused();
        await expect(way(page, 'default')).toBeChecked();
        await poll(page);
        expect(b.archives!.posts ?? []).toEqual([]);

        const release = gate(b);
        await way(page, 'manual').click();
        await expect(way(page, 'manual')).toBeChecked();
        await expect(win(page).locator('.archives-tile[data-pend]')).toHaveCount(1);
        // One at a time: the others are at rest.
        await way(page, 'browser').click({ force: true });
        await expect(way(page, 'manual')).toBeChecked();
        release();
        await expect(okNote(page)).toHaveText('✓The research confirmed. Also applies in the research window.');
        await expect(win(page).locator('[data-pend]')).toHaveCount(0);
        await expect(way(page, 'manual')).toBeChecked();
        expect(b.archives!.posts).toEqual([{ route: 'route', body: { key: 'lhotka', route: 'manual' } }]);

        await way(page, 'default').click();
        await expect(okNote(page)).toBeVisible();
        await expect(way(page, 'default')).toBeChecked();
        await expect(way(page, 'default')).toBeFocused();
        expect(b.archives!.posts![1].body).toEqual({ key: 'lhotka', route: 'default' });
        // The same again: nothing to write.
        await way(page, 'default').click();
        await page.locator('#archives-back').click();
        await expect(okNote(page)).toHaveCount(0);
        expect(b.archives!.posts).toHaveLength(2);
    });

    test('on a phone the answer is in view', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 600 });
        await setup(page);
        await openArchive(page, 'lhotka');
        await way(page, 'manual').click();
        await expect(okNote(page)).toBeInViewport({ ratio: 1 });
    });

    test('a browser not connected: no word of tasks that returned (requeued 0)', async ({ page }) => {
        const b = await setup(page);
        const { list } = samples();
        list.items.find(i => i.key === 'lhotka')!.browser = 'not-connected';
        b.archives!.list = list;
        await openArchive(page, 'lhotka');
        await expect(win(page)).toContainText('It applies at once, in the research and in the app');
        await expect(win(page)).not.toContainText('return to the queue');
        await way(page, 'browser').click();
        await expect(okNote(page)).toBeVisible();
        await expect(win(page)).not.toContainText('the queue');
    });

    test('the common choice: its body, the tasks said only when some returned', async ({ page }) => {
        const b = await setup(page);
        await openWindow(page);
        await win(page).locator('[data-common="ask"]').click();
        await expect(okNote(page)).toHaveText('✓The research confirmed. Also applies in the research window.');
        await expect(win(page).locator('[data-common="ask"]')).toHaveAttribute('aria-checked', 'true');
        b.archives!.requeued = 3;
        await win(page).locator('[data-common="manual"]').click();
        await expect(okNote(page)).toContainText('Tasks that waited for these archives returned to the queue.');
        expect(b.archives!.posts).toEqual([{ route: 'common', body: { value: 'ask' } }, { route: 'common', body: { value: 'manual' } }]);
    });

    test('refused: the choice back with the reason; a way the archive no longer allows goes away', async ({ page }) => {
        const b = await setup(page);
        await openArchive(page, 'lhotka');
        b.archives!.writeReply = { status: 403, body: { code: 'archives.raise', reason: 'device', error: 'x' } };
        await way(page, 'browser').click();
        await expect(win(page)).toContainText('a milder way can be chosen only on the computer with the research');
        await expect(way(page, 'default')).toBeChecked();
        b.archives!.writeReply = { status: 503, body: { code: 'research.busy' } };
        await win(page).locator('[data-pend-retry]').click();
        await expect(win(page)).toContainText('The research is busy right now; nothing changed.');
        expect(b.archives!.posts).toHaveLength(2);

        const now = { ...samples().list.items.find(i => i.key === 'lhotka')!, route: 'manual', allowed: ['manual'], archiveAllows: ['manual'], defaultRoute: 'manual' };
        b.archives!.list = { ...samples().list, rev: 'n1', items: samples().list.items.map(i => (i.key === 'lhotka' ? now : i)) };
        b.archives!.writeReply = { status: 409, body: { code: 'archives.not-allowed', item: now } };
        await way(page, 'browser').click();
        await expect(win(page)).toContainText('the archive no longer allows this way');
        await expect(way(page, 'browser')).toHaveCount(0);
        await expect(win(page).locator('[data-pend-retry]')).toHaveCount(0);
    });

    test('the connection broke: what the research says now is shown, nothing is sent twice', async ({ page }) => {
        const b = await setup(page);
        await openArchive(page, 'lhotka');
        // Written, the answer lost: the list says it went through.
        b.archives!.drop = true;
        await way(page, 'manual').click();
        await expect(okNote(page)).toBeVisible();
        await expect(way(page, 'manual')).toBeChecked();
        expect(b.archives!.posts).toHaveLength(1);
        // The research went away before the write.
        b.archives!.drop = false;
        b.down = true;
        await way(page, 'slow').click();
        await expect(win(page)).toContainText('The research does not answer; nothing changed.');
        await expect(way(page, 'manual')).toBeChecked();
        b.down = false;
        await poll(page);
        await expect(way(page, 'manual')).toBeEnabled();
        await poll(page);
        expect(b.archives!.posts).toHaveLength(1);
        await win(page).locator('[data-pend-retry]').click();
        await expect(okNote(page)).toBeVisible();
        expect(b.archives!.posts).toHaveLength(2);
    });

    test('two windows: the last write holds and the other one follows it; an old read never puts a choice back', async ({ page }) => {
        const b = await setup(page);
        await openArchive(page, 'lhotka');
        const other = (route: string, rev: string): void => {
            b.archives!.list = { ...b.archives!.list, rev, items: (b.archives!.list.items as Record<string, unknown>[])
                .map(i => (i.key === 'lhotka' ? { ...i, route, by: 'person' } : i)) };
            b.archives!.status = { ...b.archives!.status, rev };
        };
        other('browser', 'o1');
        await poll(page);
        await expect(way(page, 'browser')).toBeChecked();

        // A read held since before the write answers with what was.
        const before = b.archives!.list;
        let answerOld = (): void => undefined;
        b.archives!.gate = new Promise<void>(r => { answerOld = r; });
        b.archives!.reply = { status: 200, body: before };
        other('browser', 'o2');
        await poll(page);
        await way(page, 'manual').click();
        await expect(okNote(page)).toBeVisible();
        answerOld();
        await expect(way(page, 'manual')).toBeChecked();
        b.archives!.reply = undefined;
        b.archives!.gate = undefined;
        // Written over in the terminal: followed, no confirmation of ours left.
        other('slow', 'o3');
        await poll(page);
        await expect(way(page, 'slow')).toBeChecked();
        await expect(okNote(page)).toHaveCount(0);
        expect(b.archives!.posts).toHaveLength(1);
    });
});

test.describe('The list by state (spec 211 K4)', () => {
    test('counts, no state at zero; with the search; nothing left and the filter cleared; closed it forgets', async ({ page }) => {
        const b = await setup(page);
        await openWindow(page);
        await expect(chips(page)).toHaveText(['All 8', 'By the agent 2', 'By hand 5', 'Not allowed 1']);
        await expect(chip(page, '')).toHaveAttribute('aria-pressed', 'true');
        await chip(page, 'hand').click();
        await expect(chip(page, 'hand')).toHaveAttribute('aria-pressed', 'true');
        await expect(chip(page, 'hand')).toBeFocused();
        await expect(rows(page)).toHaveCount(5);
        await expect(win(page).locator('.archives-group-title')).toHaveText(['Used by this research · 3', 'Other archives · 2']);
        await page.locator('#archives-search').fill('trebon');
        await expect(rows(page)).toHaveCount(1);
        await chip(page, 'agent').click();
        await expect(rows(page)).toHaveCount(0);
        await expect(page.locator('#archives-rows')).toHaveText('State “By the agent”: no archive matches “trebon”. Clear filter');
        await page.locator('#archives-rows .link-button').click();
        await expect(chip(page, '')).toBeFocused();
        await expect(page.locator('#archives-search')).toHaveValue('trebon');
        await expect(rows(page)).toHaveCount(1);
        await chip(page, 'hand').click();
        await page.locator('#research-archives-done').click();
        await page.locator('#research-archives-open').click();
        await expect(chip(page, '')).toHaveAttribute('aria-pressed', 'true');
        await expect(rows(page)).toHaveCount(8);
        expect(b.archives!.posts ?? []).toEqual([]);
    });

    test('back from a detail: the filter, the search and the scroll as left; a way changed counts at once', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 500 });
        await setup(page);
        await openWindow(page);
        await page.locator('#archives-search').fill('archiv');
        await chip(page, 'hand').click();
        const n = await rows(page).count();
        expect(n).toBeGreaterThan(1);
        await rows(page).last().scrollIntoViewIfNeeded();
        const scroll = () => win(page).locator('.modal-content').evaluate(el => el.scrollTop);
        const at = await scroll();
        expect(at).toBeGreaterThan(0);
        await rows(page).last().click();
        await expect(page.locator('#archives-back')).toBeVisible();
        await page.locator('#research-archives-done').click();
        await expect(rows(page)).toHaveCount(n);
        await expect(page.locator('#archives-search')).toHaveValue('archiv');
        expect(await scroll()).toBe(at);

        await page.locator('#archives-search').fill('');
        await chip(page, 'agent').click();
        await win(page).locator('[data-archive="lhotka"]').click();
        await win(page).locator('input[name="archives-route"][value="manual"]').click();
        await expect(win(page).locator('.research-readtask-note.is-ok')).toBeVisible();
        await page.locator('#research-archives-done').click();
        await expect(chips(page)).toHaveText(['All 8', 'By the agent 1', 'By hand 6', 'Not allowed 1']);
        await expect(rows(page)).toHaveCount(1);
        await expect(chip(page, 'agent')).toBeFocused();
    });

    test('what the research says changed while a state is picked: it emptied, its chip is gone', async ({ page }) => {
        const b = await setup(page);
        const { list } = samples();
        const signed = list.items.find(i => i.key === 'dfg-viewer')!;
        Object.assign(signed, { route: 'signed', signed: { at: '2026-12-27T10:22:00Z' }, signable: undefined });
        b.archives!.list = list;
        await openWindow(page);
        await chip(page, 'signed').click();
        await expect(rows(page)).toHaveCount(1);
        b.archives!.list = samples().list;
        b.archives!.status = { ...b.archives!.status, rev: 'next1' };
        await poll(page);
        await expect(page.locator('#archives-rows')).toHaveText('State “Signed”: no archive. Clear filter');
        await expect(chip(page, 'signed')).toHaveCount(0);
    });
});

for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
    test(`the states with counts of three digits fit in ${lang}`, async ({ page }) => {
        const b = await setup(page);
        const { list } = samples();
        const by = [{ route: 'direct' }, { route: 'browser' }, { route: 'signed', signed: { at: '2026-12-27T10:22:00Z' } }, {}, { route: 'ask' }, { route: 'none' }];
        list.items = by.flatMap((o, k) => Array.from({ length: k === 2 ? 40 : 65 }, (_, i) =>
            Object.assign(keptArchive(`a${k}-${i}.example`), { name: `Landesarchiv Hinterwaldhausenberg ${k}/${i}`, kept: undefined, used: i < 2 }, o)));
        list.items.push(...Array.from({ length: 35 }, (_, i) => Object.assign(keptArchive(`h${i}.example`), { kept: undefined })));
        b.archives!.list = list;
        await page.evaluate(l => window.Strom.UI.setLanguage(l), lang);
        await openWindow(page);
        for (const [w, h] of [[1440, 900], [1024, 768], [390, 844]] as const) {
            await page.setViewportSize({ width: w, height: h });
            await expect(chips(page)).toHaveCount(7);
            const boxes = await chips(page).evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, over: e.scrollWidth > e.clientWidth + 1 }; }));
            const box = (await win(page).locator('.state-filter').boundingBox())!;
            for (const [i, x] of boxes.entries()) {
                expect(x.over).toBe(false);
                expect(x.r).toBeLessThanOrEqual(box.x + box.width + 0.5);
                for (const y of boxes.slice(i + 1)) expect(x.r <= y.l || y.r <= x.l || x.b <= y.t || y.b <= x.t).toBe(true);
            }
            if (process.env.STROM_SHOTS_DIR) {
                for (const theme of ['light', 'dark']) {
                    await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme);
                    await chip(page, 'hand').click();
                    await page.screenshot({ path: `${process.env.STROM_SHOTS_DIR}/filtr-${w}-${lang}-${theme}.png` });
                    await chip(page, '').click();
                }
            }
        }
    });
}

for (const [w, h] of [[1440, 900], [1024, 768], [390, 844], [844, 390]] as const) {
    test(`nothing overflows in German at ${w} × ${h}`, async ({ page }) => {
        await page.setViewportSize({ width: w, height: h });
        const b = await setup(page);
        const { list } = samples();
        list.items.find(i => i.key === 'lhotka')!.name = 'Ukázkový archiv Lhotka a Horní Dolní Zálhotí nad Vodou';
        list.items.find(i => i.key === 'lhotka')!.browser = 'not-connected';
        const long = Object.assign(keptArchive('podlesi.example'), { name: 'Landesarchiv Hinterwaldhausenberg' });
        list.items.push(long, Object.assign(keptArchive('zalhoti.example'), { route: 'slow', kept: undefined, unfinished: { connector: 'zalhoti', title: 'Landesarchiv-Hinterwaldhausenberg-Katalog' } }));
        b.archives!.list = list;
        await page.evaluate(() => window.Strom.UI.setLanguage('de'));
        await openWindow(page);
        const fits = (): Promise<string[]> => win(page).evaluate(el => [...el.querySelectorAll<HTMLElement>('.modal, .modal *')]
            .filter(e => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 && getComputedStyle(e).display !== 'inline')
            .map(e => `${e.className} ${e.scrollWidth}>${e.clientWidth}`));
        await expect(rows(page)).toHaveCount(10);
        expect(await fits()).toEqual([]);
        for (const key of ['lhotka', 'dfg-viewer', 'ahmp', 'familysearch', 'podlesi.example', 'zalhoti.example']) {
            await win(page).locator(`[data-archive="${key}"]`).click();
            await expect(page.locator('#archives-back')).toBeVisible();
            expect(await fits(), key).toEqual([]);
            if (process.env.STROM_SHOTS_DIR && key.endsWith('.example')) {
                for (const theme of ['light', 'dark']) {
                    await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme);
                    await page.screenshot({ path: `${process.env.STROM_SHOTS_DIR}/archiv-${key.split('.')[0]}-de-${w}-${theme}.png` });
                }
            }
            await page.locator('#archives-back').click();
        }
    });
}
