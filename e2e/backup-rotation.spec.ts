import { test, expect, type Page } from '@playwright/test';
import { openApp, createFirstPerson } from './helpers.js';

/**
 * The rotation of backups: an automatic one gives way to newer ones without a
 * notice (a line of the backups window only), one made by hand is named once,
 * and a nearly full browser storage is told once until it is freed.
 */
const notice = '#snapshots-trimmed-notice';

async function backUp(page: Page, reason: 'manual' | 'pre-import', times: number): Promise<void> {
    await page.evaluate(async ([r, n]) => {
        for (let i = 0; i < n; i++) await window.Strom.DataManager.snapshotNow(r);
    }, [reason, times] as const);
}

test('an automatic backup gives way silently, with a line in the backups window', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await backUp(page, 'manual', 1);
    await backUp(page, 'pre-import', 22);
    await page.evaluate(() => window.Strom.UI.showSnapshotsDialog());
    await expect(page.locator('.snapshot-row')).toHaveCount(20);
    await expect(page.locator('.snapshot-row').filter({ hasText: 'Manual' })).toHaveCount(1);
    await expect(page.locator('#snapshots-trimmed-note')).toHaveText(/^\d+ older automatic backups gave way to newer ones, last today \d/);
    await expect(page.locator(notice)).toHaveCount(0);
});

test('a backup made by hand that has to go is named once', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await backUp(page, 'manual', 20);
    await expect(page.locator(notice)).toHaveCount(0);
    await backUp(page, 'manual', 1);
    await expect(page.locator(notice)).toContainText('reached the number the app keeps (20)');
    await expect(page.locator(notice)).toContainText(/Removed backup: today \d{1,2}:\d{2}[^,]*\(Manual\)\. An export/);
    // Another one while the notice is there: both are named.
    await backUp(page, 'manual', 1);
    await expect(page.locator(notice)).toContainText(/Removed backups: today [^,]*\(Manual\), today [^,]*\(Manual\)\./);
    await page.reload();
    await page.waitForFunction(() => window.Strom?.DataManager?.getAllPersons().length === 1);
    await page.evaluate(() => window.Strom.UI.showSnapshotsDialog());
    await expect(page.locator('.snapshot-row')).toHaveCount(20);
    await expect(page.locator(notice)).toHaveCount(0);
});

test('a nearly full storage is told once, and again after it was freed', async ({ page }) => {
    await page.addInitScript(() => {
        const w = window as unknown as { __usage: number };
        w.__usage = 0.9;
        navigator.storage.estimate = async () => ({ usage: w.__usage * 1e10, quota: 1e10 });
    });
    const usage = (v: number) => page.evaluate(x => { (window as unknown as { __usage: number }).__usage = x; }, v);
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await backUp(page, 'pre-import', 4);
    await expect(page.locator(notice)).toContainText('storage is nearly full');
    await page.locator(`${notice} .pwa-update-close`).click();
    await backUp(page, 'pre-import', 2);
    await usage(0.75);
    await backUp(page, 'pre-import', 2);
    await usage(0.9);
    await backUp(page, 'pre-import', 2);
    await expect(page.locator(notice)).toHaveCount(0);
    await usage(0.5);
    await backUp(page, 'pre-import', 2);
    await usage(0.9);
    await backUp(page, 'pre-import', 2);
    await expect(page.locator(notice)).toContainText('storage is nearly full');
});

test('with localStorage full too the nearly full storage does not keep coming back', async ({ page }) => {
    await page.addInitScript(() => {
        navigator.storage.estimate = async () => ({ usage: 0.9e10, quota: 1e10 });
        const set = Storage.prototype.setItem;
        Storage.prototype.setItem = function (k: string, v: string) {
            if (k === 'strom.backupTrims') throw new DOMException('full', 'QuotaExceededError');
            set.call(this, k, v);
        };
    });
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await backUp(page, 'pre-import', 6);
    await page.evaluate(() => window.Strom.UI.showSnapshotsDialog());
    // The rotation itself goes on.
    await expect(page.locator('.snapshot-row')).toHaveCount(3);
    await expect(page.locator(notice)).toHaveCount(0);
});

for (const size of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 1024, height: 768 }, { width: 1440, height: 900 }]) {
    test(`the notice covers neither the top nor the buttons of the backups window (${size.width})`, async ({ page }) => {
        await page.setViewportSize(size);
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Novak');
        await backUp(page, 'manual', 20);
        await page.evaluate(() => {
            window.Strom.UI.setLanguage('de');
            return window.Strom.UI.showSnapshotsDialog();
        });
        await expect(page.locator('.snapshot-row')).toHaveCount(20);
        await page.locator('.snapshots-footer .primary').click();
        await expect(page.locator(`${notice}.show`)).toBeVisible();
        const covered = () => page.evaluate(sel => {
            const n = document.querySelector(sel)!.getBoundingClientRect();
            return ['.modal-header h2', '.modal-header .close-btn', '.snapshots-auto', '.snapshots-footer'].filter(s => {
                const r = document.querySelector(`#snapshots-modal ${s}`)!.getBoundingClientRect();
                return r.left < n.right && r.right > n.left && r.top < n.bottom && r.bottom > n.top;
            });
        }, notice);
        await expect.poll(covered).toEqual([]);
        // Closed and opened again under the standing notice: the same; without the window its own place.
        await page.locator('#snapshots-modal .close-btn').click();
        await expect.poll(() => page.locator(notice).evaluate(n => (n as HTMLElement).style.top)).toBe('');
        await page.evaluate(() => window.Strom.UI.showSnapshotsDialog());
        await expect.poll(covered).toEqual([]);
        await page.locator('#snapshots-auto-toggle').click({ trial: true });
    });
}
