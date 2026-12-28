import { test, expect } from '@playwright/test';
import {
    acceptOnPhone, dialog, FEATURES, fits, handoverZip, openDialog, paired, pickResult, reviewStarts, row, sentTo, snap, startPhoneHandover, type PhoneHandover, type Rec,
} from './device-handover.js';

/** A result taken over from a paired phone (spec 201 §5): what a device may, and a sentence where it may not. */

let run: PhoneHandover | null = null;
test.use({ locale: 'en-US', timezoneId: 'UTC', viewport: { width: 390, height: 844 } });
test.afterEach(async () => { await run?.gw.close(); run = null; });

test('the file from the phone, the overview, the agent asked for first, written and undone', async ({ page }) => {
    run = await startPhoneHandover(page);
    await acceptOnPhone(page, run);
});

test('the connection lost while uploading: said, and on from the blocks that are there', async ({ page }) => {
    run = await startPhoneHandover(page);
    const { gw } = run;
    await paired(page, gw);
    gw.mediaSteps = Array.from({ length: 12 }, () => ({ cutAfter: 2 }));
    await pickResult(page, handoverZip('strom-task-result', 3));
    await expect(openDialog(page).getByRole('progressbar')).toBeVisible();
    await expect(openDialog(page)).toContainText(/ of 3\.5\d* MB/);
    await fits(page);
    await snap(page, 'telefon-nahravani-en');
    const retry = openDialog(page).getByRole('button', { name: 'Try again' });
    await expect(retry).toBeVisible({ timeout: 45000 });
    await expect(openDialog(page)).toContainText('stays there for 24 hours');
    await fits(page);
    await snap(page, 'telefon-vypadek-en');
    gw.mediaSteps = [];
    const before = gw.mediaRequests.length;
    await retry.click();
    await expect(dialog(page)).toBeVisible({ timeout: 20000 });
    expect(gw.mediaRequests[before]!.from).toBeGreaterThan(0);
    expect(gw.media).toHaveLength(1);
});

test('a task is opened on the computer: one sentence, nothing sent', async ({ page }) => {
    run = await startPhoneHandover(page);
    await paired(page, run.gw);
    await pickResult(page, handoverZip('strom-task-pack'), 'T0042 task.zip');
    await expect(openDialog(page)).toContainText('It can be opened on the computer with the research.');
    expect(run.gw.mediaRequests).toHaveLength(0);
    await fits(page);
    await page.keyboard.press('Escape');
    await expect(openDialog(page)).toHaveCount(0);
    await expect(row(page, 'T0042').locator('button[data-do="accept"]')).toBeFocused();
});

test('what only the computer may is said in words', async ({ page }) => {
    run = await startPhoneHandover(page);
    const { gw, h } = run;
    const answer = gw.onTunnel;
    gw.onTunnel = (r, d) => (/^handover\/files\/[^/]+\/plan$/.test(r.p) ? { s: 403, body: { code: 'device.computer-only' } } : answer(r, d));
    await paired(page, gw);
    await pickResult(page, handoverZip('strom-task-result'));
    await expect(dialog(page)).toContainText('This is possible only on the computer with the research.');
    expect(sentTo(h, 'POST device/handover/accept')).toHaveLength(0);
});

test('closed while the agent reviews: the row says how far it is, goes on to it and stops it', async ({ page }) => {
    run = await startPhoneHandover(page, { fake: h => { h.reviewHold = true; } });
    const { gw, h } = run;
    await paired(page, gw);
    await pickResult(page, handoverZip('strom-task-result'));
    await page.locator('#handover-review-go').click();
    await page.locator('#confirmation-modal').getByRole('button', { name: 'Review' }).click();
    await expect(page.locator('#handover-review-stop')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    const r = row(page, 'T0042');
    await expect(r.locator('button[data-do="continue"]')).toBeVisible();
    await expect(r.locator('button[data-do="accept"]')).toHaveCount(0);
    await fits(page);
    await r.scrollIntoViewIfNeeded();
    await snap(page, 'telefon-posouzeni-radek-en');
    await r.locator('button[data-do="review-stop"]').click();
    await expect.poll(() => h.asked.filter(a => a.route.endsWith('/review/stop')).length).toBe(1);
    await expect(r.locator('button[data-do="review-stop"]')).toHaveCount(0);
    await r.locator('button[data-do="continue"]').click();
    await expect(dialog(page)).toBeVisible();
    expect(reviewStarts(h)).toBe(1);
});

test('what is left of a result opens from its row', async ({ page }) => {
    const sha = 'ab'.repeat(32);
    run = await startPhoneHandover(page);
    const { gw, h } = run;
    const left = (h.samples.asks as Rec[]).find(a => a.kind === 'result-left')!;
    gw.waiting = [...gw.waiting, { ...left, file: sha } as unknown as (typeof gw.waiting)[number]];
    h.files[sha] = {};
    await paired(page, gw);
    const b = page.locator('#phone-research button[data-do="left"]');
    await expect(b).toHaveText('Decide');
    await expect(page.locator('#phone-research')).toContainText('Karel Ukázkový');
    await fits(page);
    await snap(page, 'telefon-zbytek-radek-en');
    await b.click();
    await expect(dialog(page)).toBeVisible();
    await expect(page.locator('#handover-accept-lead')).toBeVisible();
    expect(gw.mediaRequests).toHaveLength(0);
});

test('of one’s own second computer, decided by the agent: said on the phone, shown in its own list', async ({ page }) => {
    run = await startPhoneHandover(page, { features: [...FEATURES, 'task.handover.decide'], fake: h => { h.status = { ...h.status, decide: { own: 'agent', other: 'human' } } as typeof h.status; } });
    const { gw, h } = run;
    ((h.samples.plan as Rec).result as Rec).from = { name: 'Notebook', kind: 'computer' };
    await paired(page, gw);
    await pickResult(page, handoverZip('strom-task-result', 1));
    const said = page.locator('.toast').filter({ hasText: 'From the computer Notebook the agent wrote' }).first();
    await expect(said).toBeVisible({ timeout: 20000 });
    await expect(dialog(page)).toHaveCount(0);
    await fits(page);
    await snap(page, 'telefon-vlastni-pocitac-en');
    await said.getByRole('button', { name: 'Show', exact: true }).click();
    await expect(page.locator('#phone-research')).toBeVisible();
    await expect(page.locator('#phone-research').getByRole('heading', { name: /^Waiting/ })).toBeInViewport();
    // Never the computer's overview.
    await expect(page.locator('#research-overview')).not.toBeVisible();
});

test('of one’s own second computer, no agent: written and said, the acceptance taken back from there', async ({ page }) => {
    run = await startPhoneHandover(page);
    const { gw, h } = run;
    ((h.samples.plan as Rec).result as Rec).from = { name: 'Notebook', kind: 'computer' };
    await paired(page, gw);
    await pickResult(page, handoverZip('strom-task-result', 1));
    const said = page.locator('.toast').filter({ hasText: 'Result from the computer Notebook written' }).first();
    await expect(said).toBeVisible({ timeout: 20000 });
    await expect(said.getByRole('button', { name: 'Show', exact: true })).toBeVisible();
    await fits(page);
    await said.getByRole('button', { name: 'Undo accepting…', exact: true }).click();
    await expect(page.locator('#handover-undo-modal h2')).toHaveText('Undo accepting?');
});

test('an older research: nothing of it', async ({ page }) => {
    run = await startPhoneHandover(page, { features: FEATURES.filter(f => f !== 'task.handover.device') });
    await paired(page, run.gw);
    await expect(row(page, 'T0042')).toBeVisible();
    await expect(page.locator('#phone-research button[data-act="handed-do"]')).toHaveCount(0);
});
