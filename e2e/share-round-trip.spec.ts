import { test, expect, Page, Browser, TestInfo } from '@playwright/test';
import { readFileSync } from 'fs';
import { openApp, seedTree, waitForPersist, chooseSendBack } from './helpers.js';

/**
 * Spec 179, "Send to family" there and back in one flow, as a family really
 * uses it (the probe of §1–§6 together):
 * 1. the owner shares the tree under a recipient's name ("Shared with"),
 *    the living protected by Initials (the default);
 * 2. the relative opens the file; nothing changed yet → "Send back" has
 *    nothing to send (the button off); then corrects a date of a person
 *    already in the tree, adds a living person and edits a protected one;
 * 3. "Send back" with Only the changes (the default) saves the change file;
 * 4. the owner opens it: the correction and the new person (whole, K1.2) are
 *    taken over, the protected person's edit is listed as not taken over and
 *    leaves the tree as it is;
 * 5. the owner adds someone and sends "Only the changes for" that recipient;
 *    the relative's tree takes it, the people it has already are not doubled.
 * All people are invented.
 */

test.describe.configure({ timeout: 150_000 });

/** Otakar † 2004 and Zdenka † 2010; their living son Radim (protected by Initials). */
const FAMILY = {
    radim: { firstName: 'Radim', lastName: 'Hollerbach', birthDate: '1958-06-12', birthPlace: 'Dunwick', parents: ['otakar', 'zdenka'] },
    otakar: { firstName: 'Otakar', lastName: 'Hollerbach', birthDate: '1931-05-14', deathDate: '2004-02-01', partners: ['zdenka'] },
    zdenka: { firstName: 'Zdenka', lastName: 'Hollerbach', gender: 'female' as const, birthDate: '1934-08-30', deathDate: '2010-10-10', partners: ['otakar'] },
};

type PersonLite = { id: string; firstName: string; lastName?: string; birthDate?: string; birthPlace?: string; deathDate?: string; parentIds: string[] };

function persons(page: Page): Promise<PersonLite[]> {
    return page.evaluate(() => Object.values(window.Strom.DataManager.getData().persons) as unknown as PersonLite[]);
}

/** Serve `filePath` as /strom.html for the next navigation(s) of `page`, then open it. */
async function openFileAsApp(page: Page, filePath: string): Promise<void> {
    const body = readFileSync(filePath, 'utf-8');
    await page.route('**/strom.html', route => route.fulfill({ body, contentType: 'text/html; charset=utf-8' }));
    await openApp(page);
    await page.unroute('**/strom.html');
}

/** The owner shares the whole tree with `recipient` under Initials; the file's path. */
async function ownerShares(page: Page, testInfo: TestInfo, recipient: string): Promise<string> {
    await openApp(page);
    await seedTree(page, FAMILY, 'Hollerbachovi', 'radim');
    await page.evaluate(() => window.Strom.UI.showShareDialog());
    const share = page.locator('#share-modal');
    await expect(share).toBeVisible();
    await share.locator('#share-recipient').fill(recipient);
    await share.locator('#share-sender-name').fill('Milan');
    await expect(share.locator('#share-privacy-section input[type="radio"][value="initials"]')).toBeChecked();
    const [download] = await Promise.all([
        page.waitForEvent('download'),
        share.getByRole('button', { name: 'Create file to send' }).click(),
    ]);
    const path = testInfo.outputPath('shared.html');
    await download.saveAs(path);
    await expect(share).toBeHidden();
    return path;
}

/** The relative opens the shared file in their own browser and keeps it. */
async function relativeOpens(browser: Browser, sharedPath: string): Promise<Page> {
    const ctx = await browser.newContext();
    const rel = await ctx.newPage();
    await openFileAsApp(rel, sharedPath);
    const welcome = rel.locator('#share-welcome-modal');
    await expect(welcome).toBeVisible();
    await welcome.getByRole('button', { name: 'Add what I know' }).click();
    await expect(rel.locator('#collab-bar')).toBeVisible();
    return rel;
}

test('179: there and back — a named share, the relative\'s changes back, the owner\'s changes for that recipient', async ({ page, browser }, testInfo) => {
    // ---- 1. OWNER shares under the recipient's name ----
    const sharedPath = await ownerShares(page, testInfo, 'Bratranec');
    const shares = await page.evaluate(() => window.Strom.TreeManager.getShares(window.Strom.TreeManager.getActiveTreeId()!));
    expect(shares).toEqual([expect.objectContaining({ name: 'Bratranec', scope: 'whole', privacy: 'initials' })]);
    const exportId = shares[0].exportId;

    // ---- 2. RELATIVE: nothing changed → nothing to send ----
    const rel = await relativeOpens(browser, sharedPath);
    const back = rel.locator('#share-modal');
    await rel.locator('#collab-bar .collab-send').click();
    await expect(back).toBeVisible();
    await expect(back).toHaveClass(/is-back/);
    await expect(back.locator('h2')).toHaveText('Send back: Milan');
    await expect(back.locator('[data-back-scope="changes"] input')).toBeChecked();
    await expect(back.locator('.modal-description')).toHaveText('Nothing has changed since it arrived.');
    await expect(back.locator('#share-submit')).toBeDisabled();
    await back.getByRole('button', { name: 'Cancel' }).click();
    await expect(back).toBeHidden();

    // The relative corrects Otakar's death date, adds a living cousin, edits the protected Radim.
    await rel.evaluate(() => {
        const DM = window.Strom.DataManager;
        DM.updatePerson('otakar' as never, { deathDate: '2004-02-11' });
        DM.updatePerson('radim' as never, { birthPlace: 'Westerholm' });
        const ilsa = DM.createPerson({ firstName: 'Ilsa', lastName: 'Hollerbach', gender: 'female', birthDate: '1987-03-14', birthPlace: 'Dunwick' } as never);
        DM.addParentChild('radim' as never, ilsa.id);
    });
    await waitForPersist(rel, 'Ilsa');
    await rel.evaluate(() => window.Strom.UI.dismissUndoToast?.());

    // ---- 3. RELATIVE: Send back, Only the changes (the default) ----
    await rel.locator('#collab-bar .collab-send').click();
    await expect(back).toBeVisible();
    await expect(back.locator('[data-back-scope="changes"] input')).toBeChecked();
    await expect(back.locator('#share-submit')).toBeEnabled();
    await expect(back.locator('.modal-description')).toHaveText(/^Sends 1 new person and \d+ changed (person|people) \(\d+\skB\)\./);
    await expect(back.locator('#share-privacy-section input[type="radio"]')).toHaveCount(0);
    await back.locator('#share-sender-name').fill('Bratranec');
    const [packetDl] = await Promise.all([
        rel.waitForEvent('download'),
        back.locator('#share-submit').click(),
    ]);
    const replyPath = testInfo.outputPath('reply.strom-changes.json');
    await packetDl.saveAs(replyPath);
    await expect(back).toBeHidden();
    const reply = JSON.parse(readFileSync(replyPath, 'utf-8'));
    expect(reply).toMatchObject({ kind: 'strom-changes', baseExportId: exportId });
    // The cousin added there goes whole (K1.2); Radim's edit is held back, its value never goes.
    expect(reply.persons.added).toEqual([expect.objectContaining({ firstName: 'Ilsa', birthDate: '1987-03-14', birthPlace: 'Dunwick' })]);
    expect(readFileSync(replyPath, 'utf-8')).not.toContain('Westerholm');

    // ---- 4. OWNER opens the reply and accepts it ----
    await page.locator('#file-input').setInputFiles(replyPath);
    const preview = page.locator('#share-packet-modal');
    await expect(preview).toBeVisible();
    await expect(page.locator('#share-packet-title')).toHaveText('Bratranec sent changes');
    await expect(preview.locator('.share-packet-section', { hasText: 'New people' })).toContainText('Ilsa Hollerbach');
    await expect(preview.locator('.share-packet-held')).toContainText('Radim Hollerbach');
    await preview.getByRole('button', { name: 'Accept changes' }).click();
    await expect(preview).toBeHidden();
    await expect.poll(async () => (await persons(page)).some(p => p.firstName === 'Ilsa')).toBe(true);
    const owned = await persons(page);
    // The relative's correction is in the tree; the added person has all the details; the protected one is as it was.
    expect(owned.find(p => p.id === 'otakar')?.deathDate).toBe('2004-02-11');
    const ilsa = owned.find(p => p.firstName === 'Ilsa')!;
    expect(ilsa).toMatchObject({ lastName: 'Hollerbach', birthDate: '1987-03-14', birthPlace: 'Dunwick' });
    expect(ilsa.parentIds).toContain('radim');
    expect(owned.find(p => p.id === 'radim')).toMatchObject({ firstName: 'Radim', lastName: 'Hollerbach', birthDate: '1958-06-12', birthPlace: 'Dunwick' });
    expect(owned).toHaveLength(4);

    // ---- 5. OWNER adds a person and sends only the changes for Bratranec ----
    await page.evaluate(() => {
        const DM = window.Strom.DataManager;
        const vera = DM.createPerson({ firstName: 'Vera', lastName: 'Hollerbach', gender: 'female', birthDate: '1902-11-03', deathDate: '1979-06-30' } as never);
        DM.addParentChild(vera.id, 'otakar' as never);
    });
    await waitForPersist(page, 'Vera');
    await page.evaluate(() => window.Strom.UI.dismissUndoToast?.());
    await page.evaluate(() => window.Strom.UI.showShareDialog());
    const share = page.locator('#share-modal');
    await expect(share).toBeVisible();
    await share.locator('#share-scope').selectOption(`changes:${exportId}`);
    await expect(share.locator('#share-scope-sum')).toHaveText(/^Changed since the share of .+: 2 new people/);
    await expect(share.locator('#share-submit')).toBeEnabled();
    await expect(share.locator('#share-submit')).toHaveText('Save the change file');
    const [ownerDl] = await Promise.all([
        page.waitForEvent('download'),
        share.locator('#share-submit').click(),
    ]);
    expect(ownerDl.suggestedFilename()).toMatch(/-bratranec\.strom-changes\.json$/);
    const ownerPath = testInfo.outputPath('owner.strom-changes.json');
    await ownerDl.saveAs(ownerPath);
    await expect(share).toBeHidden();
    expect(JSON.parse(readFileSync(ownerPath, 'utf-8'))).toMatchObject({ kind: 'strom-changes', baseExportId: exportId, seq: 1 });

    // ---- 6. RELATIVE takes the owner's changes ----
    await rel.locator('#file-input').setInputFiles(ownerPath);
    const relPreview = rel.locator('#share-packet-modal');
    await expect(relPreview).toBeVisible();
    await expect(rel.locator('#share-packet-title')).toHaveText('Milan sent changes');
    await relPreview.getByRole('button', { name: 'Accept changes' }).click();
    await expect(relPreview).toBeHidden();
    await expect.poll(async () => (await persons(rel)).some(p => p.firstName === 'Vera')).toBe(true);
    const theirs = await persons(rel);
    // Vera arrived; Ilsa (theirs, now also the owner's) and the rest are not doubled; their own edits stay.
    expect(theirs.filter(p => p.firstName === 'Ilsa')).toHaveLength(1);
    expect(theirs).toHaveLength(5);
    expect(theirs.find(p => p.id === 'otakar')?.deathDate).toBe('2004-02-11');
    expect(theirs.find(p => p.id === 'radim')?.birthPlace).toBe('Westerholm');

    // ---- 7. RELATIVE whose kept state of the share is gone: the whole tree goes, said in the relative's words ----
    await rel.evaluate(() => new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('strom-db');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
            const tx = req.result.transaction('shareBaselines', 'readwrite');
            tx.objectStore('shareBaselines').clear();
            tx.oncomplete = () => { req.result.close(); resolve(); };
            tx.onerror = () => reject(tx.error);
        };
    }));
    await rel.evaluate(() => window.Strom.UI.dismissUndoToast?.());
    await rel.locator('#collab-bar .collab-send').click();
    await expect(back).toBeVisible();
    await expect(back.locator('#share-scope-sum')).toHaveText('The state the tree arrived in was not found; the whole tree goes.');
    await expect(back.locator('#share-back-scope')).toBeHidden();
    await expect(back.locator('#share-submit')).toHaveText('Create file to send');
    await expect(back.locator('#share-submit')).toBeEnabled();
    await back.getByRole('button', { name: 'Cancel' }).click();
    await rel.context().close();
});
