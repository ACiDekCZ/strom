import { readFileSync } from 'node:fs';
import { test, expect, Page } from '@playwright/test';
import { answerArchiveSign, fakeBridge, links, openResearch, poll, UUID, type FakeBridge } from './research-bridge.js';

/**
 * A signature at an archive by hand only (spec 206 §4–§8): reached only from the last row of its detail, asked of the
 * research, answered in the research's own window (here `answerArchiveSign`, never by the app), every way the question
 * ends, taken back, paused and lapsed; without the function or with an older research nothing new. A fake bridge and
 * the samples of `src/__tests__/fixtures/research-archives.json`.
 */

const samples = (): { status: Record<string, unknown>; list: Record<string, unknown> & { items: Record<string, unknown>[] } } =>
    JSON.parse(readFileSync(new URL('../src/__tests__/fixtures/research-archives.json', import.meta.url), 'utf8'));
const REQ = 'e2e-sign-req-1';

const win = (page: Page) => page.locator('#research-archives-modal');
const row = (page: Page) => page.locator('#archives-own-risk');
const go = (page: Page) => page.locator('#archives-sign-go');
const cancel = (page: Page) => page.locator('#archives-sign-cancel');
const title = (page: Page) => page.locator('#research-archives-title');
const waiting = (page: Page) => win(page).locator('.archives-sign-wait');
const end = (page: Page) => win(page).locator('.archives-sign-end');
const note = (page: Page) => win(page).locator('.archives-sign-note');
const posts = (b: FakeBridge) => b.archives!.posts ?? [];

async function setup(page: Page, opts: { features?: string[]; key?: string; over?: Record<string, unknown>; change?: (b: FakeBridge) => void } = {}): Promise<FakeBridge> {
    const { status, list } = samples();
    delete status.sign;
    const key = opts.key ?? 'dfg-viewer';
    list.items = list.items.map(i => (i.key === key ? { ...i, ...opts.over } : i));
    const b = await fakeBridge(page, {
        features: opts.features ?? ['status.parts', 'archives.app'],
        links: ['send', 'open', 'live', 'app', 'setup', 'book', 'archive'],
        archives: { status, list, reads: 0, signReq: REQ },
    });
    opts.change?.(b);
    await openResearch(page);
    await poll(page);
    await page.evaluate(() => window.Strom.UI.showResearchTreeSettings(window.Strom.TreeManager.getActiveTreeId()!));
    await page.locator('#research-archives-group summary').click();
    await page.locator('#research-archives-open').click();
    await win(page).locator(`[data-archive="${key}"]`).click();
    await expect(page.locator('#archives-back')).toBeVisible();
    return b;
}

async function sign(page: Page): Promise<void> {
    await row(page).click();
    await page.locator('#archives-sign-check').check();
    await go(page).click();
    await expect(waiting(page)).toBeVisible();
}

test.describe('Archives: a signature', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the step: nothing without the box, Enter signs nothing, Cancel and Escape go back to the archive', async ({ page }) => {
        const b = await setup(page);
        await expect(row(page)).toHaveText('Images through the browser at own risk…');
        // The list has no trace of it.
        await page.locator('#archives-back').click();
        await expect(win(page)).not.toContainText(/own risk|sign/i);
        await win(page).locator('[data-archive="dfg-viewer"]').click();
        await row(page).click();
        await expect(title(page)).toHaveText('Through the browser at own risk');
        await expect(title(page)).toBeFocused();
        await expect(win(page)).toContainText('among them ClaudeBot and GPTBot');
        await expect(go(page)).toBeDisabled();
        await expect(page.locator('#archives-sign-check')).not.toBeChecked();
        await expect(page.locator('#research-archives-done')).toBeHidden();
        await page.locator('#archives-sign-check').check();
        await expect(page.locator('#archives-sign-check')).toBeFocused();
        await expect(go(page)).toBeEnabled();
        await go(page).focus();
        await page.keyboard.press('Enter');
        await expect(go(page)).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(title(page)).toHaveText('DFG Viewer');
        await expect(row(page)).toBeFocused();
        // Opened again: the box is empty.
        await row(page).click();
        await expect(page.locator('#archives-sign-check')).not.toBeChecked();
        await cancel(page).click();
        await expect(title(page)).toHaveText('DFG Viewer');
        await expect(page.locator('#research-archives-done')).toBeVisible();
        expect(posts(b)).toEqual([]);
        expect(await links(page)).toEqual([]);
    });

    test('signed: the link with the website and id of the answer, the wait, the state from the list; then revoked by one click', async ({ page }) => {
        const b = await setup(page);
        await sign(page);
        expect(posts(b)).toEqual([{ route: 'sign', body: { key: 'dfg-viewer', do: 'start' } }]);
        expect(await links(page)).toEqual([`strom-research://archive?tree=${UUID}&host=dfg-viewer.de&do=sign&req=${REQ}`]);
        await expect(waiting(page)).toContainText('Until then nothing applies');
        await expect(page.locator('#archives-back, #archives-sign-back')).toHaveCount(0);
        await page.waitForTimeout(2500);
        await expect(waiting(page)).toBeVisible();

        answerArchiveSign(b, 'signed');
        await expect(win(page)).toContainText(/Signed on .* in the research window on this computer/);
        await expect(win(page).locator('.archives-now')).toHaveText('Through the browser at own risk');
        await expect(win(page)).toContainText('Wording on the day of signing');
        await expect(row(page)).toHaveCount(0);
        expect(posts(b)).toHaveLength(1);
        // Right after the signature the foot leads to the list with the new state, not out of the window.
        const foot = page.locator('#research-archives-done');
        await expect(foot).toHaveText('Back to the list of archives');
        await foot.click();
        const listed = win(page).locator('[data-archive="dfg-viewer"]');
        await expect(listed).toBeFocused();
        await expect(listed.locator('.archives-row-route')).toHaveText('Through the browser at own risk');
        await listed.click();

        await page.locator('#archives-revoke').click();
        await expect(note(page)).toContainText(/Revoked on .* Images are by hand only again\./);
        await expect(win(page).locator('.archives-now')).toBeInViewport();
        expect(posts(b).slice(1)).toEqual([{ route: 'revoke', body: { key: 'dfg-viewer' } }]);
        await expect(page.locator('#archives-revoke')).toHaveCount(0);
        await expect(row(page)).toBeVisible();
        // Said once: left and opened again, nothing of it.
        await page.locator('#archives-back').click();
        await win(page).locator('[data-archive="dfg-viewer"]').click();
        await expect(note(page)).toHaveCount(0);
    });

    test('taken back, then signed in another window: the open detail says only the new signature (1227)', async ({ page }) => {
        const b = await setup(page);
        await sign(page);
        answerArchiveSign(b, 'signed');
        await page.locator('#archives-revoke').click();
        await expect(note(page)).toContainText(/Revoked on/);
        // The same window stays open; the signature comes from elsewhere.
        answerArchiveSign(b, 'signed');
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await expect(win(page)).toContainText(/Signed on .* in the research window on this computer/, { timeout: 20_000 });
        await expect(note(page)).toHaveCount(0);
        await expect(win(page)).not.toContainText('Images are by hand only again.');
    });

    test('the state of the question says signed but the list does not: nothing is shown as signed', async ({ page }) => {
        const b = await setup(page);
        await sign(page);
        b.archives!.status = { ...b.archives!.status, sign: { ...(b.archives!.status.sign as object), state: 'signed' } };
        await expect(title(page)).toHaveText('DFG Viewer');
        await expect(win(page).locator('.archives-now')).toHaveText('Images by hand only');
        await expect(page.locator('#archives-revoke')).toHaveCount(0);
    });

    test('declined there: said at the archive, nothing changed', async ({ page }) => {
        const b = await setup(page);
        await sign(page);
        answerArchiveSign(b, 'declined');
        await expect(note(page)).toContainText(/Not signed in the research window on .* Nothing changed\./);
        await expect(win(page).locator('.archives-now')).toHaveText('Images by hand only');
        await expect(row(page)).toBeVisible();
    });

    for (const [state, why, words] of [
        ['timeout', 'no-answer', 'The research window does not answer. Nothing applies'],
        ['not-opened', 'not-opened', 'Nothing applies; images from DFG Viewer are by hand only.'],
    ] as const) {
        test(`${state}: its page and back to the archive`, async ({ page }) => {
            const b = await setup(page);
            await sign(page);
            answerArchiveSign(b, state);
            await expect(end(page)).toHaveAttribute('data-end', why);
            await expect(end(page)).toContainText(words);
            await page.locator('#archives-sign-to').click();
            await expect(title(page)).toHaveText('DFG Viewer');
            await expect(note(page)).toHaveCount(0);
        });
    }

    test('ten minutes without an answer end the wait here too', async ({ page }) => {
        const start = Date.UTC(2026, 11, 27, 10, 0);
        await page.clock.setFixedTime(start);
        await setup(page);
        await sign(page);
        await page.clock.setFixedTime(start + 10 * 60_000 + 1000);
        await expect(end(page)).toHaveAttribute('data-end', 'no-answer');
    });

    for (const [what, status] of [
        ['called off in the terminal', (s: object) => ({ ...s, state: 'cancelled' })],
        ['gone from the status', () => undefined],
        ['another window\'s question in its place', (s: object) => ({ ...s, req: 'somebody-else-1' })],
    ] as const) {
        test(`${what}: back at the archive without a word of a signature`, async ({ page }) => {
            const b = await setup(page);
            await sign(page);
            const reads = b.archives!.reads;
            b.archives!.status = { ...b.archives!.status, sign: status(b.archives!.status.sign as object) };
            await expect(title(page)).toHaveText('DFG Viewer');
            await expect(note(page)).toHaveCount(0);
            await expect(end(page)).toHaveCount(0);
            expect(b.archives!.reads).toBeGreaterThan(reads);
        });
    }

    test('Cancel and Escape of the wait call the question off; signed meanwhile, the signature is shown', async ({ page }) => {
        const b = await setup(page);
        await sign(page);
        await cancel(page).click();
        await expect(title(page)).toHaveText('DFG Viewer');
        await expect(note(page)).toHaveCount(0);
        expect(posts(b)[1]).toEqual({ route: 'sign', body: { key: 'dfg-viewer', do: 'cancel', req: REQ } });

        b.archives!.signReq = 'e2e-sign-req-2';
        await sign(page);
        await page.keyboard.press('Escape');
        await expect(title(page)).toHaveText('DFG Viewer');
        expect(posts(b)[3].body).toMatchObject({ do: 'cancel', req: 'e2e-sign-req-2' });
        await expect(win(page)).toBeVisible();

        b.archives!.signReq = 'e2e-sign-req-3';
        await sign(page);
        let release = (): void => undefined;
        b.archives!.writeGate = new Promise<void>(r => { release = r; });
        await cancel(page).click();
        answerArchiveSign(b, 'signed');
        release();
        await expect(page.locator('#archives-revoke')).toBeVisible();
    });

    test('the research stops answering: said so, nothing applies; a signature given meanwhile shows once it runs', async ({ page }) => {
        const b = await setup(page);
        await sign(page);
        b.down = true;
        await expect(end(page)).toHaveAttribute('data-end', 'down', { timeout: 15_000 });
        await expect(end(page)).toContainText('The research does not answer. Nothing applies');
        b.down = false;
        answerArchiveSign(b, 'signed');
        await poll(page);
        await expect(page.locator('#archives-revoke')).toBeVisible();
    });

    test('nothing says that the window opened: the wait says what to do and goes on', async ({ page }) => {
        const b = await setup(page, { features: ['status.parts', 'archives.app', 'handoffs'], change: x => { x.handoffs = []; } });
        await sign(page);
        await expect(waiting(page).locator('.archives-note')).toHaveCount(1);
        await expect(waiting(page).locator('.archives-note')).toHaveCount(2, { timeout: 20_000 });
        b.archives!.status = { ...b.archives!.status, sign: { ...(b.archives!.status.sign as object), opened: true } };
        await expect(waiting(page).locator('.archives-note')).toHaveCount(1);
        answerArchiveSign(b, 'declined');
        await expect(note(page)).toBeVisible();
    });

    test('left while the question was being made: it is called off, no window opens', async ({ page }) => {
        const b = await setup(page);
        let release = (): void => undefined;
        b.archives!.writeGate = new Promise<void>(r => { release = r; });
        await row(page).click();
        await page.locator('#archives-sign-check').check();
        await go(page).click();
        await expect(go(page)).toBeDisabled();
        await cancel(page).click();
        await expect(title(page)).toHaveText('DFG Viewer');
        release();
        await expect.poll(() => posts(b).length).toBe(2);
        expect(posts(b)[1].body).toEqual({ key: 'dfg-viewer', do: 'cancel', req: REQ });
        expect(await links(page)).toEqual([]);
    });

    test('nothing to sign any more (409): the archive as it is now, no window opens', async ({ page }) => {
        const b = await setup(page);
        await row(page).click();
        await page.locator('#archives-sign-check').check();
        const now = { ...(b.archives!.list.items as Record<string, unknown>[]).find(i => i.key === 'dfg-viewer')!, signable: undefined };
        b.archives!.list = { ...b.archives!.list, items: (b.archives!.list.items as Record<string, unknown>[]).map(i => (i.key === 'dfg-viewer' ? now : i)) };
        await go(page).click();
        await expect(note(page)).toContainText("The archive's state changed meanwhile.");
        await expect(row(page)).toHaveCount(0);
        expect(await links(page)).toEqual([]);
    });

    test('refused or broken: said at the step, which stays', async ({ page }) => {
        const b = await setup(page);
        await row(page).click();
        await page.locator('#archives-sign-check').check();
        b.archives!.drop = true;
        await go(page).click();
        await expect(win(page).locator('.busy-msg.is-err')).toBeVisible();
        await expect(page.locator('#archives-sign-check')).toBeChecked();
        await expect(go(page)).toBeEnabled();
        b.archives!.drop = false;
        b.archives!.writeReply = { status: 423, body: { code: 'locked' } };
        await go(page).click();
        await expect(win(page).locator('.busy-msg.is-err')).toBeVisible();
        expect(await links(page)).toEqual([]);
    });

    test('another window\'s question and a closed window: nothing is shown here', async ({ page }) => {
        const b = await setup(page);
        b.archives!.status = { ...b.archives!.status, sign: { req: 'somebody-else-1', key: 'dfg-viewer', state: 'waiting', at: new Date().toISOString() } };
        await poll(page);
        await expect(waiting(page)).toHaveCount(0);
        await expect(row(page)).toBeVisible();
        await sign(page);
        await win(page).locator('.close-btn, [aria-label="Close"]').first().click();
        await expect(win(page)).toHaveCount(0);
        answerArchiveSign(b, 'declined');
        await poll(page);
        await expect(page.locator('.archives-sign-note, .archives-sign-end')).toHaveCount(0);
        // Closing calls nothing off.
        expect(posts(b)).toHaveLength(1);
    });

    test('a signature paused by the archive\'s refusal; one lapsed is told in the detail', async ({ page }) => {
        const b = await setup(page, { over: { signable: undefined, paused: { at: '2026-12-26T09:05:00Z', answer: '403', signedAt: '2026-12-20T08:00:00Z' } } });
        await expect(win(page)).toContainText(/The signature of .* is paused/);
        await expect(row(page)).toHaveCount(0);
        await page.locator('#archives-back').click();
        await expect(win(page).locator('[data-archive="dfg-viewer"]')).toContainText('signature paused on');

        b.archives!.list = { ...b.archives!.list, rev: 'l1', items: (b.archives!.list.items as Record<string, unknown>[]).map(i => (i.key === 'dfg-viewer'
            ? { ...i, paused: undefined, signable: true, lapsed: { at: '2026-12-26T09:05:00Z', signedAt: '2026-12-20T08:00:00Z', quoteAtSign: 'The old wording.', sourceAtSign: 'https://example.org/old-terms' } } : i)) };
        b.archives!.status = { ...b.archives!.status, rev: 'l1' };
        await poll(page);
        // The row says it does not apply now, no more (spec 211 K4.3).
        await expect(win(page).locator('[data-archive="dfg-viewer"] .archives-row-who')).toHaveText(/^signature not valid since /);
        await win(page).locator('[data-archive="dfg-viewer"]').click();
        await expect(win(page)).toContainText(/The signature of .* stopped applying on .*: the archive changed its terms/);
        await expect(win(page)).toContainText('The old wording.');
        await expect(win(page).locator('a[href="https://example.org/old-terms"]')).toHaveText(/Archive's terms/);
        await expect(win(page)).not.toContainText('https://example.org');
        await expect(row(page)).toBeVisible();
    });

    test('Revoke: the connection broke but it went through; refused, the signature stays and says why', async ({ page }) => {
        const over = { route: 'signed', by: 'person', signable: undefined, signed: { at: '2026-12-26T09:05:00Z' } };
        const b = await setup(page, { over });
        b.archives!.writeReply = { status: 423, body: { code: 'locked' } };
        await page.locator('#archives-revoke').click();
        await expect(win(page).locator('.busy-msg.is-err')).toBeVisible();
        await expect(page.locator('#archives-revoke')).toBeEnabled();
        b.archives!.writeReply = undefined;
        b.archives!.drop = true;
        await page.locator('#archives-revoke').click();
        await expect(note(page)).toContainText('Revoked on');
        await expect(page.locator('#archives-revoke')).toHaveCount(0);
    });

    test('the research does not run: no last row, Revoke at rest with why', async ({ page }) => {
        const b = await setup(page, { over: { route: 'signed', by: 'person', signable: undefined, signed: { at: '2026-12-26T09:05:00Z' } } });
        b.down = true;
        await poll(page);
        await expect(page.locator('#archives-revoke')).toBeDisabled();
        await expect(win(page)).toContainText('Revoking is possible once the research runs.');
        await page.locator('#archives-back').click();
        await win(page).locator('[data-archive="ahmp"]').click();
        await expect(row(page)).toHaveCount(0);
        b.down = false;
        await poll(page);
        await expect(row(page)).toBeVisible();
    });

    test('a research that says nothing of signing: nothing new', async ({ page }) => {
        await setup(page, { over: { signable: undefined } });
        await expect(row(page)).toHaveCount(0);
        await expect(win(page)).not.toContainText(/own risk|signature|signed/i);
    });

    test('a milder way refused: the command that allows it in the terminal', async ({ page }) => {
        const b = await setup(page, { key: 'lhotka' });
        b.archives!.writeReply = { status: 403, body: { code: 'archives.raise', command: 'strom allow archive www.lhotka.example --browser' } };
        await win(page).locator('input[name="archives-route"][value="browser"]').click();
        await expect(win(page).locator('.busy-msg.is-err')).toContainText('The command for a terminal on that computer: strom allow archive www.lhotka.example --browser');
    });

    test('only on the computer (403 device.computer-only): said so, no error and no "Try again"', async ({ page }) => {
        const { status, list } = samples();
        await fakeBridge(page, {
            features: ['status.parts', 'archives.app'], links: ['send', 'open', 'live', 'app', 'setup'],
            archives: { status, list, reads: 0, reply: { status: 403, body: { code: 'device.computer-only' } } },
        });
        await openResearch(page);
        await poll(page);
        await page.evaluate(() => window.Strom.UI.showResearchTreeSettings(window.Strom.TreeManager.getActiveTreeId()!));
        await page.locator('#research-archives-group summary').click();
        await page.locator('#research-archives-open').click();
        await expect(win(page)).toContainText('Archives are shown only on the computer with the research.');
        await expect(page.locator('#archives-retry')).toHaveCount(0);
    });
});

test('an older research: no archives, nothing of a signature', async ({ page }) => {
    const { status, list } = samples();
    const b = await fakeBridge(page, { features: ['status.parts'], links: ['send', 'open'], archives: { status, list, reads: 0 } });
    await openResearch(page);
    await poll(page);
    await page.evaluate(() => window.Strom.UI.showResearchTreeSettings(window.Strom.TreeManager.getActiveTreeId()!));
    await expect(page.locator('#research-tree-settings-modal')).toBeVisible();
    await expect(page.locator('#research-archives-group')).toHaveCount(0);
    await expect(page.locator('#research-tree-settings-modal')).not.toContainText(/own risk/i);
    expect(b.archives!.reads).toBe(0);
});

for (const [w, h] of [[1440, 900], [1024, 768], [390, 844], [844, 390]] as const) {
    test(`nothing overflows in German at ${w} × ${h}`, async ({ page }) => {
        await page.setViewportSize({ width: w, height: h });
        const quote = 'Sehrlangeszusammengesetzteswortohneleerzeichen'.repeat(3) + ' und noch ein langer Satz aus den Nutzungsbedingungen.'.repeat(12);
        const b = await setup(page, { over: { name: 'Ukázkový archiv Lhotka a Horní Dolní Zálhotí nad Vodou', reason: {
            kind: 'terms', quote, source: 'Benutzungsordnung', checked: '2026-12-20', url: 'https://dfg-viewer.de/x', refuses: { ai: ['ClaudeBot', 'GPTBot', 'CCBot', 'Google-Extended', 'Bytespider'] },
        } } });
        await page.evaluate(() => window.Strom.UI.setLanguage('de'));
        const fits = async (what: string): Promise<void> => {
            expect(await win(page).evaluate(el => [...el.querySelectorAll<HTMLElement>('.modal, .modal *')]
                .filter(e => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 && getComputedStyle(e).display !== 'inline')
                .map(e => `${e.className} ${e.scrollWidth}>${e.clientWidth}`)), what).toEqual([]);
        };
        await fits('detail');
        await row(page).click();
        await fits('step');
        await page.locator('#archives-sign-check').check();
        await expect(go(page)).toBeInViewport();
        await go(page).click();
        await expect(waiting(page)).toBeVisible();
        await fits('wait');
        answerArchiveSign(b, 'signed');
        await expect(page.locator('#archives-revoke')).toBeVisible();
        await fits('signed');
    });
}

test.describe('Archives: what a signature covers (spec 211)', () => {
    const FEATURES = ['status.parts', 'archives.app', 'archives.sign.scope'];
    const ALL = ['search', 'pages', 'images'];

    test('one for images made wider: the wait names the old one, the tasks that went back; taken back, those a person has again', async ({ page }) => {
        const b = await setup(page, { features: FEATURES, over: { route: 'signed', by: 'person', signable: true, signed: { at: '2026-12-26T09:05:00Z', covers: ['images'] } } });
        await expect(win(page)).toContainText('The signature covers only images: searching and opening pages are still done by a person.');
        await expect(row(page)).toHaveText('Through the browser at own risk…');
        Object.assign(b.archives!, { covers: ALL, requeued: 3, returned: 2 });
        await sign(page);
        await expect(waiting(page)).toContainText('Until then the signature from before applies, only for images.');
        answerArchiveSign(b, 'signed');
        await expect(note(page)).toContainText('3 tasks done by hand returned to the queue for the agent (in all researches on this computer).');
        await expect(win(page)).toContainText('only what a task needs: searching, opening a page and saving the image');
        await expect(win(page)).not.toContainText('covers only images');
        await expect(row(page)).toHaveCount(0);
        await expect(win(page)).toContainText('searching, opening pages and images are then by hand only again');
        await page.locator('#archives-revoke').click();
        await expect(note(page)).toContainText('2 tasks returned to a person (in all researches on this computer).');
        await expect(row(page)).toBeVisible();
    });

    test('nothing moved: not a word of tasks; declined, the old one stays', async ({ page }) => {
        const b = await setup(page, { features: FEATURES });
        Object.assign(b.archives!, { covers: ALL, requeued: 0, returned: 0 });
        await sign(page);
        await expect(waiting(page)).toContainText('Until then nothing applies');
        // Signed, the research still taking the tasks over: the list says so already, the wait names no signature from before.
        const read = page.waitForResponse(r => /\/archives$/.test(new URL(r.url()).pathname));
        answerArchiveSign(b, 'signed');
        const done = b.archives!.status;
        b.archives!.status = { ...done, sign: { ...(done.sign as object), state: 'waiting' } };
        await read;
        // Two more questions of the wait: the list just read is drawn.
        for (let i = 0; i < 2; i++) await page.waitForResponse(r => /\/status$/.test(new URL(r.url()).pathname));
        await expect(waiting(page)).toBeVisible();
        await expect(waiting(page)).not.toContainText('signature from before');
        b.archives!.status = done;
        await expect(page.locator('#archives-revoke')).toBeVisible();
        await expect(note(page)).toHaveCount(0);
        await page.locator('#archives-revoke').click();
        await expect(note(page)).toContainText('Revoked on');
        await expect(win(page)).not.toContainText(/tasks? returned/);
    });

    test('a research without the wider scope: the signed archive as before', async ({ page }) => {
        await setup(page, { over: { route: 'signed', by: 'person', signable: true, signed: { at: '2026-12-26T09:05:00Z' } } });
        await expect(page.locator('#archives-revoke')).toBeVisible();
        await expect(win(page)).not.toContainText('covers only images');
        await expect(row(page)).toHaveCount(0);
    });

    for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
        test(`every state of a signature fits in ${lang}`, async ({ page }) => {
            const name = 'Landesarchiv-Hinterwaldhausenberg';
            const b = await setup(page, { features: FEATURES, over: { name } });
            const base = samples().list.items.find(i => i.key === 'dfg-viewer')!;
            await page.evaluate(l => window.Strom.UI.setLanguage(l), lang);
            const at = '2026-12-26T09:05:00Z';
            const was = { at, signedAt: '2026-12-20T08:00:00Z' };
            for (const [n, [what, over]] of Object.entries({
                nový: { route: 'signed', by: 'person', signable: undefined, signed: { at, covers: ALL } },
                starý: { route: 'signed', by: 'person', signable: true, signed: { at, covers: ['images'] } },
                pozastavený: { signable: undefined, paused: { ...was, answer: '403', covers: ALL } },
                propadlý: { signable: true, lapsed: { ...was, covers: ['images'] } },
            }).entries()) {
                b.archives!.list = { ...b.archives!.list, rev: `next${n}`, items: (b.archives!.list.items as Record<string, unknown>[]).map(i => (i.key === 'dfg-viewer' ? { ...base, name, ...over } : i)) };
                b.archives!.status = { ...b.archives!.status, rev: `next${n}` };
                await poll(page);
                await expect(page.locator('#archives-revoke')).toHaveCount(what === 'nový' || what === 'starý' ? 1 : 0);
                await expect(row(page)).toHaveCount(what === 'starý' || what === 'propadlý' ? 1 : 0);
                for (const [w, h] of [[1440, 900], [1024, 768], [390, 844]] as const) {
                    await page.setViewportSize({ width: w, height: h });
                    expect(await win(page).evaluate(el => [...el.querySelectorAll<HTMLElement>('.modal, .modal *')]
                        .filter(e => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 && getComputedStyle(e).display !== 'inline')
                        .map(e => `${e.className} ${e.scrollWidth}>${e.clientWidth}`)), `${what} ${w}`).toEqual([]);
                    if (!process.env.STROM_SHOTS_DIR) continue;
                    for (const theme of ['light', 'dark']) {
                        await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme);
                        await page.screenshot({ path: `${process.env.STROM_SHOTS_DIR}/archiv-${what}-${w}-${lang}-${theme}.png` });
                    }
                }
            }
        });
    }
});
