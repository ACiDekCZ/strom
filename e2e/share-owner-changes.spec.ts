import { test, expect, Page, Browser, TestInfo } from '@playwright/test';
import { readFileSync } from 'fs';
import { openApp, createFirstPerson, addRelation, waitForPersist, choosePrivacyIn } from './helpers.js';

/**
 * Spec 179 K3.1, the owner's side of the share dialog: a share kept under the
 * name typed in "Shared with", "Only the changes for …" in the select (with
 * what changed and the file's size; nothing changed: the button stays off),
 * the offer for a known recipient, the earlier shares (rename in place,
 * delete the record), a share whose state is no longer kept; the relative
 * takes the owner's change file. Dialog at 1024 and 390.
 */

test.describe.configure({ timeout: 90_000 });

type PersonLite = { firstName: string };

/** Serve `filePath` as /strom.html for the next navigation(s) of `page`, then open it. */
async function openFileAsApp(page: Page, filePath: string): Promise<void> {
    const body = readFileSync(filePath, 'utf-8');
    await page.route('**/strom.html', route => route.fulfill({ body, contentType: 'text/html; charset=utf-8' }));
    await openApp(page);
    await page.unroute('**/strom.html');
}

async function openShareDialog(page: Page) {
    await page.evaluate(() => window.Strom.UI.showShareDialog());
    const share = page.locator('#share-modal');
    await expect(share).toBeVisible();
    return share;
}

/** The whole tree shared under `recipient` (full names); the file's path. */
async function shareWhole(page: Page, testInfo: TestInfo, recipient: string, file: string): Promise<string> {
    const share = await openShareDialog(page);
    await share.locator('#share-recipient').fill(recipient);
    await share.locator('#share-sender-name').fill('Milan');
    await choosePrivacyIn(share, '#share-privacy-section', 'full');
    const [download] = await Promise.all([
        page.waitForEvent('download'),
        share.getByRole('button', { name: 'Create file to send' }).click(),
    ]);
    const path = testInfo.outputPath(file);
    await download.saveAs(path);
    await expect(share).toBeHidden();
    return path;
}

function persons(page: Page): Promise<PersonLite[]> {
    return page.evaluate(() => Object.values(window.Strom.DataManager.getData().persons) as PersonLite[]);
}

/** The relative opens the shared file and keeps it ("Add what I know"). */
async function openAsRelative(browser: Browser, sharedPath: string): Promise<Page> {
    const ctx = await browser.newContext();
    const uncle = await ctx.newPage();
    await openFileAsApp(uncle, sharedPath);
    const welcome = uncle.locator('#share-welcome-modal');
    await expect(welcome).toBeVisible();
    await welcome.getByRole('button', { name: 'Add what I know' }).click();
    await expect(uncle.locator('#collab-bar')).toBeVisible();
    return uncle;
}

test('179 K3.1: a share kept under its recipient, only the changes for it in three clicks, the relative takes them (1024)', async ({ page, browser }, testInfo) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await openApp(page);
    await createFirstPerson(page, 'Milan', 'Odesilatel');
    await addRelation(page, 'Milan', 'child', 'Petr', 'Odesilatel');
    await waitForPersist(page, 'Petr');

    // The first share: no earlier shares, "Shared with" and its sentence.
    let share = await openShareDialog(page);
    await expect(share.locator('#share-earlier-toggle')).toBeHidden();
    await expect(share.locator('#share-recipient-group')).toBeVisible();
    await expect(share.locator('#share-recipient-group .sh-sum')).toHaveText('The share is kept under this name; next time only the changes can be sent.');
    await expect(share.locator('#share-scope optgroup')).toHaveCount(0);
    await share.locator('.close-btn').click();
    const sharedPath = await shareWhole(page, testInfo, 'Strejda', 'shared.html');
    const rec = await page.evaluate(() => window.Strom.TreeManager.getShares(window.Strom.TreeManager.getActiveTreeId()!));
    expect(rec).toHaveLength(1);
    expect(rec[0]).toMatchObject({ name: 'Strejda', scope: 'whole', privacy: 'full' });

    // Nothing changed since: the sentence says so, the button stays off; the share's protection, no password, no recipient.
    share = await openShareDialog(page);
    await expect(share.locator('#share-earlier-toggle')).toHaveText('Earlier shares (1)');
    const option = share.locator('#share-scope optgroup option');
    await expect(option).toHaveCount(1);
    await expect(option).toHaveText(/^Only the changes for Strejda · .+ · The whole tree$/);
    await expect(share.locator('#share-scope optgroup')).toHaveAttribute('label', 'Only the changes since an earlier share');
    await share.locator('#share-scope').selectOption({ index: (await share.locator('#share-scope option').count()) - 1 });
    await expect(share.locator('#share-scope-sum')).toHaveText(/^Nothing has changed since the share of .+\.$/);
    await expect(share.locator('#share-submit')).toHaveText('Save the change file');
    await expect(share.locator('#share-submit')).toBeDisabled();
    await expect(share.locator('#share-recipient-group')).toBeHidden();
    await expect(share.locator('#share-password')).toBeHidden();
    await expect(share.locator('#share-privacy-section input[type="radio"]')).toHaveCount(0);
    await expect(share.locator('#share-privacy-section .pv-line')).toHaveText(/^The same protection as the share of .+: Full details\. Not chosen again\.$/);
    // Back to the whole tree: the button and the fields as before.
    await share.locator('#share-scope').selectOption('whole');
    await expect(share.locator('#share-submit')).toHaveText('Create file to send');
    await expect(share.locator('#share-submit')).toBeEnabled();
    await expect(share.locator('#share-recipient-group')).toBeVisible();
    await share.locator('.close-btn').click();

    await addRelation(page, 'Milan', 'child', 'Ota', 'Odesilatel');
    await waitForPersist(page, 'Ota');

    // A known recipient typed: the offer of only the changes, its link switches the select.
    share = await openShareDialog(page);
    await expect(share.locator('#share-earlier-toggle')).toBeVisible();
    await share.locator('#share-recipient').fill('strejda');
    const sum = share.locator('#share-scope-sum');
    await expect(sum).toContainText(/Only the changes since .+ can go to Strejda \(\d+ kB\)\./);
    await sum.getByRole('button', { name: 'Send only the changes' }).click();
    await expect(share.locator('#share-scope')).toHaveValue(/^changes:/);
    // Counted as the relative's preview counts them (Ota's parents are updated too).
    await expect(sum).toHaveText(/^Changed since the share of .+: 1 new person(, \d+ updated)? \(\d+ kB\)\. The file is added to the tree from the share of .+\.$/);
    await expect(sum.locator('b')).toHaveText(/^1 new person/);
    await expect(share.locator('#share-submit')).toBeEnabled();
    // The dialog fits the tablet: no sideways scroll.
    expect(await share.locator('.modal').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const [download] = await Promise.all([
        page.waitForEvent('download'),
        share.locator('#share-submit').click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/-strejda\.strom-changes\.json$/);
    const packetPath = testInfo.outputPath('owner.strom-changes.json');
    await download.saveAs(packetPath);
    await expect(share).toBeHidden();
    const packet = JSON.parse(readFileSync(packetPath, 'utf-8'));
    expect(packet).toMatchObject({ kind: 'strom-changes', baseExportId: rec[0].exportId, seq: 1 });
    // The file made no new share.
    expect(await page.evaluate(() => window.Strom.TreeManager.getShares(window.Strom.TreeManager.getActiveTreeId()!).length)).toBe(1);

    // The share's state moved on: nothing changed since this file.
    share = await openShareDialog(page);
    await share.locator('#share-scope').selectOption(`changes:${rec[0].exportId}`);
    await expect(share.locator('#share-scope-sum')).toHaveText(/^Nothing has changed since the share of /);
    await expect(share.locator('#share-submit')).toBeDisabled();
    await share.locator('.close-btn').click();

    // ---- RELATIVE: the change file goes to the tree saved from the share ----
    const uncle = await openAsRelative(browser, sharedPath);
    await uncle.locator('#file-input').setInputFiles(packetPath);
    const preview = uncle.locator('#share-packet-modal');
    await expect(preview).toBeVisible();
    await expect(uncle.locator('#share-packet-title')).toHaveText('Milan sent changes');
    await preview.getByRole('button', { name: 'Accept changes' }).click();
    await expect(preview).toBeHidden();
    await expect.poll(async () => (await persons(uncle)).some(p => p.firstName === 'Ota')).toBe(true);

    // ---- RELATIVE sends the tree back: no "Shared with" there; the owner's reply window names the share's recipient ----
    await uncle.evaluate(() => {
        const DM = window.Strom.DataManager;
        const petr = Object.values(DM.getData().persons).find(p => p.firstName === 'Petr')!;
        DM.updatePerson(petr.id, { birthDate: '1990-05-04' });
    });
    await waitForPersist(uncle, '1990-05-04');
    await uncle.locator('#collab-bar .collab-send').click();
    const back = uncle.locator('#share-modal');
    await expect(back).toBeVisible();
    await expect(back.locator('#share-recipient-group')).toBeHidden();
    await expect(back.locator('#share-earlier-toggle')).toBeHidden();
    await back.locator('#share-sender-name').fill('Strejda');
    await choosePrivacyIn(back, '#share-privacy-section', 'full');
    const [replyDownload] = await Promise.all([
        uncle.waitForEvent('download'),
        back.getByRole('button', { name: 'Create file to send' }).click(),
    ]);
    const replyPath = testInfo.outputPath('reply.html');
    await replyDownload.saveAs(replyPath);
    await uncle.context().close();

    await page.locator('#html-input').setInputFiles(replyPath);
    await expect(page.locator('#share-reply-modal')).toBeVisible();
    await expect(page.locator('#share-reply-intro')).toHaveText(/^The file replies to the share “.+” with Strejda \(.+\) and brings changes to 1 person/);
});

test('179 K3.1: earlier shares renamed in place and deleted; a share whose state is gone goes whole (390)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openApp(page);
    await createFirstPerson(page, 'Milan', 'Odesilatel');
    await waitForPersist(page, 'Milan');
    // An unnamed share: kept as the share of its date.
    await shareWhole(page, testInfo, '', 'unnamed.html');
    // A share whose state is no longer kept (rotated out).
    await page.evaluate(() => {
        const treeId = window.Strom.TreeManager.getActiveTreeId()!;
        window.Strom.TreeManager.recordShare(treeId, { exportId: 'exp_gone', name: 'Tuula', createdAt: '2026-09-02T10:00:00Z', scope: 'whole', privacy: 'minimal' });
    });

    const share = await openShareDialog(page);
    const toggle = share.locator('#share-earlier-toggle');
    await expect(toggle).toHaveText('Earlier shares (2)');
    // The share without its state: in the select, off, whole file only.
    const gone = share.locator('#share-scope option[value="changes:exp_gone"]');
    await expect(gone).toBeDisabled();
    await expect(gone).toHaveText(/^Tuula · .+ · whole file only$/);
    // Its recipient typed: the whole file goes, said so.
    await share.locator('#share-recipient').fill('Tuula');
    await expect(share.locator('#share-scope-sum')).toHaveText(/^Only the changes cannot go to Tuula \(share of .+\): that share’s state is no longer kept\. The whole file goes\.$/);
    await share.locator('#share-recipient').fill('');
    await expect(share.locator('#share-scope-sum')).toBeHidden();

    await toggle.click();
    await expect(toggle).toHaveText('Hide earlier shares');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const rows = share.locator('#share-earlier-list > li');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).locator('.sh-who')).toHaveText('Tuula');
    await expect(rows.nth(0).locator('.sh-meta')).toHaveText(/ · The whole tree · Surname only · changes cannot be worked out, whole file only$/);
    await expect(rows.nth(1).locator('.sh-who')).toHaveText(/^Share of .+ \d{4}$/);
    await expect(rows.nth(1).locator('.sh-meta')).toHaveText(/ · The whole tree · Full details · changes can be sent$/);
    // Phone: a row's actions under its text, nothing wider than the dialog.
    const meta = await rows.nth(1).locator('.sh-meta').boundingBox();
    const acts = await rows.nth(1).locator('.sh-acts').boundingBox();
    expect(acts!.y).toBeGreaterThanOrEqual(meta!.y + meta!.height - 1);
    expect(await share.locator('.modal').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);

    // Rename in place: Enter keeps the name, the select follows.
    await rows.nth(1).getByRole('button', { name: 'Rename' }).click();
    const input = rows.nth(1).locator('.sh-who input');
    await expect(input).toBeFocused();
    await input.fill('Teta');
    await input.press('Enter');
    await expect(rows.nth(1).locator('.sh-who')).toHaveText('Teta');
    await expect(share).toBeVisible();
    await expect(share.locator('#share-scope optgroup option:not([disabled])')).toHaveText(/^Only the changes for Teta · /);
    // Escape keeps the old name, the dialog stays.
    await rows.nth(1).getByRole('button', { name: 'Rename' }).click();
    await rows.nth(1).locator('.sh-who input').fill('Nobody');
    await rows.nth(1).locator('.sh-who input').press('Escape');
    await expect(rows.nth(1).locator('.sh-who')).toHaveText('Teta');
    await expect(share).toBeVisible();

    // Delete the record: asked first, the list and the select lose it.
    await rows.nth(0).getByRole('button', { name: 'Delete record' }).click();
    const confirm = page.locator('#confirmation-modal');
    await expect(confirm).toBeVisible();
    await expect(page.locator('#confirm-message')).toContainText('The share “Tuula” leaves the list with its kept state');
    await confirm.getByRole('button', { name: 'Delete record' }).click();
    await expect(confirm).toBeHidden();
    await expect(rows).toHaveCount(1);
    await expect(toggle).toHaveText('Hide earlier shares');
    await expect(share.locator('#share-scope option[value="changes:exp_gone"]')).toHaveCount(0);
    expect(await page.evaluate(() => window.Strom.TreeManager.getShares(window.Strom.TreeManager.getActiveTreeId()!).map(s => s.name))).toEqual(['Teta']);
    await toggle.click();
    await expect(toggle).toHaveText('Earlier shares (1)');
    await expect(share.locator('#share-earlier-list')).toBeHidden();
});
