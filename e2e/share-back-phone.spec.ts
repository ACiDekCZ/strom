import { test, expect, Page, Locator, TestInfo } from '@playwright/test';
import { readFileSync } from 'fs';
import { openApp, seedTree, waitForPersist, chooseSendBack } from './helpers.js';

/**
 * Spec 179 §1 and §7, a relative's "Send back" on a phone (390 × 844, touch):
 * the title with the sender, one sentence of what goes and how big it is,
 * "What to send" as two tiles (44 px on touch), no choice of protection (the
 * share's line instead), nothing changed → the button off, the whole tree with
 * its size, photos and password; the form fits the screen without scrolling.
 * Held sideways (844 × 390) and on a tablet (1024) as on a desktop: the body
 * scrolls, the buttons stay in view. Invented people.
 */

test.describe.configure({ timeout: 120_000 });

/** Anselm † 1975 and his living son Oskar (protected by Initials, the default). */
const FAMILY = {
    anselm: { firstName: 'Anselm', lastName: 'Talvaren', birthDate: '1898-04-02', deathDate: '1975-01-09' },
    oskar: { firstName: 'Oskar', lastName: 'Talvaren', birthDate: '1958-06-12', parents: ['anselm'] },
};

/** Owner: the family shared whole under Initials; the file's path. */
async function ownerShares(page: Page, testInfo: TestInfo): Promise<string> {
    await openApp(page);
    await seedTree(page, FAMILY, 'Talvarenovi', 'oskar');
    await page.evaluate(() => window.Strom.UI.showShareDialog());
    const share = page.locator('#share-modal');
    await expect(share).toBeVisible();
    await share.locator('#share-sender-name').fill('Milan');
    await expect(share.locator('#share-privacy-section input[type="radio"][value="initials"]')).toBeChecked();
    const [download] = await Promise.all([
        page.waitForEvent('download'),
        share.getByRole('button', { name: 'Create file to send' }).click(),
    ]);
    const path = testInfo.outputPath('shared.html');
    await download.saveAs(path);
    return path;
}

/** The dialog's body: no scroll (`fits`) or a scrolling body (desktop shape), never sideways. */
async function bodyGeometry(share: Locator): Promise<{ fits: boolean; sideways: boolean }> {
    return share.locator('.modal-content').evaluate((el) => ({
        fits: el.scrollHeight <= el.clientHeight,
        sideways: el.scrollWidth > el.clientWidth,
    }));
}

test('179 §1 §7: Send back on a phone (390): one sentence, two tiles, nothing changed keeps the button off, the form fits', async ({ page, browser }, testInfo) => {
    const sharedPath = await ownerShares(page, testInfo);

    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const rel = await ctx.newPage();
    const body = readFileSync(sharedPath, 'utf-8');
    await rel.route('**/strom.html', route => route.fulfill({ body, contentType: 'text/html; charset=utf-8' }));
    await openApp(rel);
    await rel.unroute('**/strom.html');
    const welcome = rel.locator('#share-welcome-modal');
    await expect(welcome).toBeVisible();
    await welcome.getByRole('button', { name: 'Add what I know' }).click();
    await expect(rel.locator('#collab-bar')).toBeVisible();

    // Nothing changed yet: the sentence and the tile say so, the button stays off.
    await rel.locator('#collab-bar .collab-send').click();
    const share = rel.locator('#share-modal');
    await expect(share).toBeVisible();
    await expect(share.locator('h2')).toHaveText('Send back: Milan');
    await expect(share.locator('.modal-description')).toHaveText('Nothing has changed since it arrived.');
    await expect(share.locator('#share-submit')).toBeDisabled();
    await expect(share.locator('#share-submit')).toHaveText('Save the file with the changes');
    await share.getByRole('button', { name: 'Cancel' }).click();
    await expect(share).toBeHidden();

    // The relative corrects Anselm's death date and adds a living cousin.
    await rel.evaluate(() => {
        const DM = window.Strom.DataManager;
        DM.updatePerson('anselm' as never, { deathDate: '1975-01-19' });
        const mira = DM.createPerson({ firstName: 'Mira', lastName: 'Quellmayer', gender: 'female', birthDate: '1961-03-14', birthPlace: 'Dunwick' } as never);
        DM.addParentChild('oskar' as never, mira.id);
    });
    await waitForPersist(rel, 'Mira');
    await rel.evaluate(() => window.Strom.UI.dismissUndoToast?.());

    await rel.locator('#collab-bar .collab-send').click();
    await expect(share).toBeVisible();
    // Only the changes (the default): what goes and its size; no choice of protection, the share's line.
    await expect(share.locator('[data-back-scope="changes"] input')).toBeChecked();
    await expect(share.locator('#share-submit')).toBeEnabled();
    await expect(share.locator('.modal-description')).toHaveText(/^Sends 1 new person and 2 changed people \(\d+ kB\)\. The file is added to the tree the share came from\.$/);
    await expect(share.locator('[data-back-scope="changes"] .merge-s1-scope-desc')).toHaveText(/^Since it arrived: \d+ kB$/);
    await expect(share.locator('#share-scope')).toBeHidden();
    await expect(share.locator('#share-recipient-group')).toBeHidden();
    await expect(share.locator('#share-privacy-section input[type="radio"]')).toHaveCount(0);
    await expect(share.locator('#share-back-keep')).toHaveText(/^Protected living people stay protected as in the file that arrived; people added here go in full\./);
    await expect(share.locator('#share-password')).toBeHidden();
    await expect(share.locator('#share-photos-section')).toBeHidden();
    // The whole tree's size on its tile once worked out.
    await expect(share.locator('[data-back-scope="whole"] .merge-s1-scope-title')).toHaveText(/^The whole tree \(about [\d.]+ MB\)$/);

    // §7: tiles 44 px on touch, the form fits 390 × 844 without scrolling, nothing sideways, the primary button on top.
    for (const v of ['changes', 'whole']) {
        const box = await share.locator(`[data-back-scope="${v}"]`).boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(44);
    }
    expect(await bodyGeometry(share)).toEqual({ fits: true, sideways: false });
    const primary = await share.locator('#share-submit').boundingBox();
    const cancel = await share.getByRole('button', { name: 'Cancel' }).boundingBox();
    expect(primary!.y).toBeLessThan(cancel!.y);

    // The whole tree: its sentence, the photos row with the size, a password.
    await chooseSendBack(share, 'whole');
    await expect(share.locator('.modal-description')).toHaveText(/^Sends the whole tree as one file, about [\d.]+ MB\. It opens in an older app too; the returned file is added to the tree through the merge guide\.$/);
    await expect(share.locator('#share-photos-section [data-sh-size]')).toBeVisible();
    await expect(share.locator('#share-password')).toBeVisible();
    await expect(share.locator('#share-submit')).toHaveText('Create file to send');
    await expect(share.locator('#share-back-keep')).toBeVisible();
    expect((await bodyGeometry(share)).sideways).toBe(false);

    // Back to the changes: the file is saved, the dialog goes.
    await chooseSendBack(share, 'changes');
    const [packet] = await Promise.all([
        rel.waitForEvent('download'),
        share.locator('#share-submit').click(),
    ]);
    expect(packet.suggestedFilename()).toMatch(/\.strom-changes\.json$/);
    const packetPath = testInfo.outputPath('reply.strom-changes.json');
    await packet.saveAs(packetPath);
    await expect(share).toBeHidden();
    const sent = JSON.parse(readFileSync(packetPath, 'utf-8')) as { persons: { added: { firstName: string; birthPlace?: string }[]; changed: { id: string; deathDate?: string }[] } };
    // The cousin added here goes whole (K1.2), Anselm's correction goes.
    expect(sent.persons.added).toEqual([expect.objectContaining({ firstName: 'Mira', birthPlace: 'Dunwick' })]);
    expect(sent.persons.changed.find(p => p.id === 'anselm')?.deathDate).toBe('1975-01-19');

    // Held sideways and on a tablet: as on a desktop, the body scrolls when it must, the buttons stay in view.
    for (const size of [{ width: 844, height: 390 }, { width: 1024, height: 768 }]) {
        await rel.setViewportSize(size);
        // The bar above the tree takes the width its line needs (left 50% alone capped it at half the screen): nothing cut,
        // with the German sentence too.
        const bar = await rel.locator('#collab-bar').evaluate((el) => {
            const text = el.querySelector('#collab-bar-text')!;
            const was = text.textContent;
            text.textContent = 'Ein Stammbaum wird ergänzt für: Milan.';
            const now = el.getBoundingClientRect().width;
            (el as HTMLElement).style.width = 'max-content';
            const wants = Math.min(el.getBoundingClientRect().width, innerWidth * 0.92, 640);
            (el as HTMLElement).style.width = '';
            const cut = text.scrollWidth > text.clientWidth + 1;
            text.textContent = was;
            return { now, wants, cut };
        });
        expect(bar.now).toBeGreaterThanOrEqual(bar.wants - 1);
        expect(bar.cut).toBe(false);
        await rel.locator('#collab-bar .collab-send').click();
        await expect(share).toBeVisible();
        await expect(share.locator('#share-submit')).toBeEnabled();
        await chooseSendBack(share, 'whole');
        expect((await bodyGeometry(share)).sideways).toBe(false);
        const btn = await share.locator('#share-submit').boundingBox();
        expect(btn!.y + btn!.height).toBeLessThanOrEqual(size.height);
        await share.getByRole('button', { name: 'Cancel' }).click();
        await expect(share).toBeHidden();
    }
    await ctx.close();
});
