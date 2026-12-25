/**
 * The states of the tree kept for additions from relatives (B093): the choice
 * in the gift's guide, their list in the backups' window with Delete of one
 * and of all from gifts, and a reply whose state is not kept any more.
 * Invented people only; the clock is fixed.
 */

import { test, expect, Page } from '@playwright/test';
import { openApp, card, cardAction } from './helpers.js';

const TODAY = new Date('2026-12-10T10:00:00');

interface Rec { exportId: string; treeId: string; kind?: string }

/** The kept records as stored, the light copies left out. */
const stored = (page: Page): Promise<Rec[]> => page.evaluate(() => new Promise<Rec[]>((resolve, reject) => {
    const open = indexedDB.open('strom-db');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
        const req = open.result.transaction('shareBaselines').objectStore('shareBaselines');
        const keys = req.getAllKeys();
        const all = req.getAll();
        all.onsuccess = () => {
            open.result.close();
            resolve(all.result.filter((_, i) => !/^(meta|new):/.test(String(keys.result[i]))) as Rec[]);
        };
    };
}));

/** Records as an earlier version kept them (the whole tree as a text), and one of the research's own. */
async function put(page: Page, recs: Record<string, unknown>[]): Promise<void> {
    await page.evaluate(recs => new Promise<void>((resolve, reject) => {
        const treeId = window.Strom.DataManager.getCurrentTreeId();
        const plain = JSON.stringify(window.Strom.DataManager.getData());
        const open = indexedDB.open('strom-db');
        open.onsuccess = () => {
            const tx = open.result.transaction('shareBaselines', 'readwrite');
            for (const r of recs) tx.objectStore('shareBaselines').put({ treeId, plain, ...r }, r.exportId as string);
            tx.oncomplete = () => { open.result.close(); resolve(); };
            tx.onerror = () => reject(tx.error);
        };
    }), recs);
}

async function sample(page: Page): Promise<void> {
    await page.clock.setFixedTime(TODAY);
    await openApp(page);
    await page.evaluate(async () => {
        await window.Strom.UI.loadDemoTree();
        await window.Strom.TreeRenderer.setFocus('demo_daniel' as never);
    });
    await expect(card(page, 'Daniel')).toBeVisible();
}

async function guide(page: Page) {
    await cardAction(page, 'Daniel', 'gift-tree');
    const dialog = page.locator('#gift-modal');
    await expect(dialog).toHaveClass(/active/);
    await dialog.locator('#gift-nav [data-step="4"]').click();
    return { dialog, choice: dialog.getByRole('switch', { name: 'Allow for additions from relatives' }) };
}

test.use({ viewport: { width: 1440, height: 900 } });

test('the gift: allowing for additions is on, turned off it keeps nothing and stays so', async ({ page }) => {
    await sample(page);
    const make = async (off: boolean): Promise<void> => {
        const { dialog, choice } = await guide(page);
        if (off) {
            await expect(choice).toHaveAttribute('aria-checked', 'true');
            await choice.click();
        }
        await expect(choice).toHaveAttribute('aria-checked', String(!off));
        await dialog.locator('#gift-nav [data-step="6"]').click();
        await dialog.locator('#gift-nav [data-step="6"]').click();
    const [file] = await Promise.all([page.waitForEvent('download'), dialog.locator('#gift-next').click()]);
        expect(file.suggestedFilename()).toMatch(/\.zip$/);
        await dialog.locator('.close-btn').first().click();
        await expect(dialog).not.toHaveClass(/active/);
    };
    await make(true);
    expect(await stored(page)).toEqual([]);
    const { dialog, choice } = await guide(page);
    await expect(choice).toHaveAttribute('aria-checked', 'false');
    await choice.click();
    await expect(choice).toHaveAttribute('aria-checked', 'true');
    await dialog.locator('#gift-nav [data-step="6"]').click();
    const [file] = await Promise.all([page.waitForEvent('download'), dialog.locator('#gift-next').click()]);
    expect(file.suggestedFilename()).toMatch(/\.zip$/);
    await expect.poll(async () => (await stored(page)).map(r => r.kind)).toEqual(['gift']);
});

test('the backups window: a cancelled question deletes nothing; one, then all from gifts; a share and the research\'s copy stay', async ({ page }) => {
    await sample(page);
    const at = TODAY.getTime();
    await put(page, [
        { exportId: 'g1', savedAt: at - 5e7, kind: 'gift', person: 'demo_daniel' }, { exportId: 'g2', savedAt: at - 4e7, kind: 'gift' },
        { exportId: 'g3', savedAt: at - 3e7, kind: 'gift' }, { exportId: 's1', savedAt: at - 2e7, kind: 'share' }, { exportId: 'o1', savedAt: at - 1e7 },
        { exportId: 'research-base:x', treeId: 'research-base:x', savedAt: at },
    ]);
    // Shown with no backup at all, too.
    await page.evaluate(() => window.Strom.UI.showSnapshotsDialog());
    const box = page.locator('#snapshots-baselines');
    await expect(box.locator('summary')).toContainText(/5 states/);
    await box.locator('summary').click();
    const rows = box.locator('.snapshot-row');
    await expect(rows).toHaveCount(5);
    await expect(rows.locator('.snapshot-date')).toHaveText(['From an older version, gift or share unknown', 'Share', 'Gift', 'Gift', /^Gift for Daniel/]);

    const question = page.locator('#confirmation-modal');
    const ids = async (): Promise<string[]> => (await stored(page)).map(r => r.exportId).sort();
    await rows.nth(4).locator('button').click();
    await expect(question).toContainText('The files already made and the tree stay.');
    await question.getByRole('button', { name: 'Cancel' }).click();
    expect(await ids()).toHaveLength(6);

    await rows.nth(4).locator('button').click();
    await question.locator('#confirm-ok-btn').click();
    await expect(rows).toHaveCount(4);
    expect(await ids()).toEqual(['g2', 'g3', 'o1', 'research-base:x', 's1']);
    // The list stays unfolded for the next one.
    await expect(rows.first()).toBeVisible();

    await box.getByRole('button', { name: 'Delete all from gifts (2)' }).click();
    await question.locator('#confirm-ok-btn').click();
    await expect(rows).toHaveCount(2);
    expect(await ids()).toEqual(['o1', 'research-base:x', 's1']);
});
