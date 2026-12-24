import { test, expect, Page } from '@playwright/test';
import { openApp } from './helpers.js';
import { UUID, editJan, fakeBridge, links, openResearch, poll } from './research-bridge.js';

/**
 * "Ask the agent about Strom" (spec 099): from the help (contents, a chapter, a search) and from the research's
 * messages about changes not taken a link opens the agent in the research's terminal; the window it is in stays, what
 * is said as passed on is what the link carries. Without a research, in view mode, or on an older one: nothing, or
 * the way to update. Invented data.
 */

const ask = (page: Page) => page.locator('.help-ask');
const go = (page: Page) => page.locator('.help-ask-go');

interface Setup { features?: string[]; strom?: string; announced?: string[]; syncReply?: { status: number; body: unknown } }

async function research(page: Page, o: Setup = {}): Promise<Awaited<ReturnType<typeof fakeBridge>>> {
    await openResearch(page);
    const announced = o.announced ?? ['send', 'open', 'ask'];
    const b = await fakeBridge(page, {
        features: o.features ?? ['ask'], strom: o.strom ?? '1.40.0', links: announced,
        ...(o.syncReply ? { syncReply: o.syncReply } : {}),
    } as never);
    await page.evaluate((actions) => localStorage.setItem('strom-research-links', JSON.stringify({ actions, at: new Date().toISOString() })), announced);
    await poll(page);
    return b;
}

async function openHelp(page: Page): Promise<void> {
    await page.evaluate(() => window.Strom.UI.showHelp());
    await expect(page.locator('.help-modal')).toBeVisible();
    await expect(page.locator('.help-ch').first()).toBeVisible();
}

/** The last link handed over, read as the research reads it. */
async function lastLink(page: Page): Promise<Record<string, string>> {
    await expect.poll(async () => (await links(page)).length).toBeGreaterThan(0);
    const u = new URL((await links(page)).at(-1)!);
    expect(u.protocol + u.host).toBe('strom-research:ask');
    const p = Object.fromEntries(u.searchParams);
    delete p.handoff;
    return p;
}

test.describe('the help', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('contents and a chapter: the link says what it passes on, the window stays @smoke', async ({ page }) => {
        await research(page);
        await openHelp(page);
        await expect(ask(page)).toHaveCount(1);
        await expect(go(page)).toContainText('Ask the agent about Strom');
        await expect(go(page).locator('.research-ai-badge, .research-open-mark')).toHaveCount(2);
        await go(page).click();
        const got = await lastLink(page);
        expect(Object.keys(got).sort()).toEqual(['app', 'from', 'tree']);
        expect(got).toMatchObject({ tree: UUID, from: 'help' });
        await expect(ask(page)).toContainText(`Passed on: app version ${got.app}.`);
        await expect(page.locator('.help-modal')).toBeVisible();
        await page.locator('.help-ch').first().click();
        await expect(page.locator('.help-article > .help-ask')).toHaveCount(1);
    });

    test('a search without a result: the text goes as the question, unchanged and never as markup', async ({ page }) => {
        await research(page);
        await openHelp(page);
        const q = 'zzqx & #1 "x" <img src=x onerror=alert(1)>';
        await page.locator('.help-search-input').fill(q);
        const none = page.locator('.help-none .help-ask');
        await expect(none).toHaveCount(1);
        await expect(go(page)).toContainText(`Ask the agent about “${q}”`);
        await expect(page.locator('.help-modal img[src="x"]')).toHaveCount(0);
        await go(page).click();
        const got = await lastLink(page);
        expect(got.q).toBe(q);
        await expect(none).toContainText(`Passed on: app version ${got.app} and the search as the question.`);
    });

    test('a long search: whole up to 300 characters, then the first 300, both to be seen', async ({ page }) => {
        await research(page);
        await openHelp(page);
        for (const [n, words] of [[120, 'and the search as the question:'], [400, 'and the first 300 characters as the question:']] as const) {
            const q = 'zzqx'.repeat(n / 4);
            await page.locator('.help-search-input').fill(q);
            await expect(page.locator('.help-ask-q')).toHaveText(`“${q.slice(0, 300)}”`);
            await expect(ask(page)).toContainText(words);
            await go(page).click();
            await expect.poll(async () => (await lastLink(page)).q).toBe(q.slice(0, 300));
            expect(await page.locator('.help-main').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
        }
    });

    test('a search with results has it under them; one letter does not', async ({ page }) => {
        await research(page);
        await openHelp(page);
        await page.locator('.help-search-input').fill('research');
        await expect(page.locator('.help-results > .help-ask')).toHaveCount(1);
        await page.locator('.help-search-input').fill('r');
        await expect(page.locator('.help-search-hint')).toBeVisible();
        await expect(ask(page)).toHaveCount(0);
        // Enter in the field opens nothing.
        await page.locator('.help-search-input').fill('zzqx');
        await expect(go(page)).toHaveCount(1);
        await page.locator('.help-search-input').press('Enter');
        expect(await links(page)).toEqual([]);
    });

    test('the links not offered: the command to copy', async ({ page }) => {
        await research(page, { announced: ['send', 'open'] });
        await openHelp(page);
        await expect(ask(page).locator('code')).toHaveText('strom ask');
        await expect(go(page)).toHaveCount(0);
        await ask(page).locator('.install-copy').click();
        await expect(ask(page).locator('.install-copy')).toHaveClass(/copied/);
    });

    test('an older research: how to update, only on the contents and without a result', async ({ page }) => {
        await research(page, { features: ['find'], strom: '1.39.0', announced: ['send', 'open'] });
        await openHelp(page);
        await expect(ask(page)).toHaveText(/with research version 1\.40 or newer\..*How to update/);
        await page.locator('.help-ch').first().click();
        await expect(page.locator('.help-article')).toBeVisible();
        await expect(ask(page)).toHaveCount(0);
        await page.locator('.help-search-input').fill('zzqx');
        await expect(page.locator('.help-none .help-ask')).toHaveCount(1);
        await page.locator('.help-ask-how').click();
        await expect(page.locator('.help-modal')).toHaveCount(0);
        await expect(page.locator('#research-update-modal')).toBeVisible();
        await expect(page.locator('#research-update-modal')).toContainText('1.40');
    });

    test('a tree in view mode: nothing', async ({ page }) => {
        await research(page);
        await page.evaluate(() => {
            const tm = window.Strom.TreeManager as unknown as { setViewModeTree(id: string, on: boolean): void; getActiveTreeId(): string };
            tm.setViewModeTree(tm.getActiveTreeId(), true);
        });
        await openHelp(page);
        await expect(ask(page)).toHaveCount(0);
    });

    test('no research: nothing', async ({ page }) => {
        await openApp(page);
        await openHelp(page);
        await expect(ask(page)).toHaveCount(0);
        await page.locator('.help-search-input').fill('zzqx');
        await expect(page.locator('.help-none')).toBeVisible();
        await expect(ask(page)).toHaveCount(0);
    });
});

test.describe('changes the research did not take', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the dialog stays after the link, Try again sends again', async ({ page }) => {
        const b = await research(page, { syncReply: { status: 409, body: { error: 'Busy with another session.', code: 'sync.busy-now' } } });
        await editJan(page, 'Kolín');
        await page.evaluate(() => window.Strom.UI.researchSyncAction('send'));
        const modal = page.locator('#confirmation-modal');
        const link = modal.locator('.confirm-ask .confirm-link');
        await expect(link).toContainText('Ask the agent about Strom');
        await link.click();
        const got = await lastLink(page);
        expect(got).toMatchObject({ from: 'error', error: 'sync.busy-now' });
        await expect(modal.locator('.confirm-ask-note')).toContainText(`Passed on: app version ${got.app} and the message code sync.busy-now.`);
        await expect(link).toBeVisible();
        const sent = b.posts.length;
        b.syncReply = { status: 200, body: { ok: true, inbox: false, changes: 1, applied: 1, input: 'I0042' } };
        await modal.getByRole('button', { name: 'Try again' }).click();
        await expect.poll(() => b.posts.length).toBe(sent + 1);
        await expect(link).toBeHidden();
    });

    test('the list of what was not written: one link with the reasons\' common code, the panel stays', async ({ page }) => {
        const nw = { person: 'P0003', fact: 'RESI', why: 'report', code: 'fact.gone', kind: 'fact.gone' };
        const b = await research(page, { features: ['ask', 'sync.notWritten.codes'],
            syncReply: { status: 200, body: { ok: true, inbox: false, changes: 3, applied: 1, input: 'I0042', notWritten: [nw, nw] } } });
        await editJan(page, 'Kolín');
        await page.evaluate(() => window.Strom.UI.researchSyncAction('send'));
        await expect.poll(() => b.posts.length).toBe(1);
        await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem(`strom-research-auto:${window.Strom.TreeManager.getActiveTreeId()}`) ?? '{}').lastWritten?.intake ?? null)).not.toBeNull();
        await page.evaluate(() => window.Strom.UI.showResearchChanges('written'));
        const panel = page.locator('#research-changes-panel');
        const box = panel.locator('.research-changes-ask');
        await expect(box).toHaveCount(1);
        await box.locator('button').click();
        const got = await lastLink(page);
        expect(got).toMatchObject({ from: 'error', error: 'fact.gone' });
        await expect(box).toContainText(`Passed on: app version ${got.app} and the message code fact.gone.`);
        await expect(panel).toBeVisible();
    });
});
