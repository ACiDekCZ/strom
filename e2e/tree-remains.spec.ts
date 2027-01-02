/**
 * A tree stored in parts whose record is gone or damaged (spec 160, B5): never
 * an empty tree and never stored over; what can still be read is saved as a
 * new tree, from the empty state and from the dialog over an open file.
 * Invented people (bigTree, the Brindak family).
 */
import { test, expect, type Page } from '@playwright/test';
import { openApp, reloadApp, importAsNewTree, seedSetting } from './helpers';
import { bigTree } from '../src/__tests__/helpers/big-tree';

const PEOPLE = 60;

async function treeInParts(page: Page, name = 'Brindak'): Promise<string> {
    await page.addInitScript(() => { (globalThis as { __STROM_PARTS?: unknown }).__STROM_PARTS = { persons: 40, backPersons: 20, partSize: 15 }; });
    await openApp(page);
    await importAsNewTree(page, bigTree(PEOPLE), name);
    const id = await page.evaluate(() => window.Strom.DataManager.getCurrentTreeId()! as string);
    await page.evaluate(() => window.Strom.TreeManager.flush());
    return id;
}

/** Take a record of the tree away. */
const lose = (page: Page, key: string) => page.evaluate((key) => new Promise<void>((resolve, reject) => {
    const req = indexedDB.open('strom-db');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
        const tx = req.result.transaction('trees', 'readwrite');
        tx.objectStore('trees').delete(key);
        tx.oncomplete = () => { req.result.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
    };
}), key);

const records = (page: Page, id: string) => page.evaluate((id) => new Promise<string>((resolve) => {
    const req = indexedDB.open('strom-db');
    req.onsuccess = () => {
        const store = req.result.transaction('trees').objectStore('trees');
        const range = IDBKeyRange.bound(id, `${id}~\uffff`);
        const keys = store.getAllKeys(range);
        const all = store.getAll(range);
        all.onsuccess = () => { req.result.close(); resolve(JSON.stringify([keys.result, all.result])); };
    };
}), id);

const people = (page: Page) => page.evaluate(() => Object.values(window.Strom.DataManager.getData().persons).filter(p => !p.isPlaceholder).length);

test('the head of the tree is gone: said as damaged, nothing is stored over it, all its people go into a new tree', async ({ page }) => {
    const id = await treeInParts(page);
    await lose(page, `${id}~h`);
    const was = await records(page, id);
    await reloadApp(page);

    const empty = page.locator('#empty-state-locked');
    await expect(empty).toContainText('The saved tree is damaged');
    await expect(empty).toContainText('All 60 people can still be read.');
    await expect(page.locator('#empty-state-backups-btn')).toBeHidden();
    await expect(page.locator('#empty-state-unlock-btn')).toBeHidden();
    // An edit is refused.
    await page.evaluate(() => { try { window.Strom.DataManager.createPerson({ firstName: 'Nova', lastName: 'Osoba', gender: 'female' } as never); } catch { /* refused */ } });
    await page.evaluate(() => window.Strom.TreeManager.flush());
    expect(await records(page, id)).toBe(was);

    await page.getByRole('button', { name: 'Save what is left as a new tree' }).click();
    await expect(page.locator('.toast', { hasText: 'What was left is saved as a new tree: 60 of 60 people.' })).toBeVisible();
    await expect(empty).toBeHidden();
    await expect(page.locator('#locked-data-notice')).toHaveCount(0);
    await expect(page.locator('.person-card').first()).toBeVisible();
    expect(await people(page)).toBe(PEOPLE);
    expect(await records(page, id)).toBe(was);

    // The new tree is the open one after a reload, and it is edited like any other.
    await reloadApp(page);
    await expect(page.locator('.person-card').first()).toBeVisible();
    expect(await page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.name)).toBe('Brindak – recovered');
    await page.evaluate(() => { window.Strom.DataManager.createPerson({ firstName: 'Nova', lastName: 'Osoba', gender: 'female' } as never); });
    expect(await people(page)).toBe(PEOPLE + 1);
});

test('a part is gone and a backup is there: both are offered, the backup first', async ({ page }) => {
    const id = await treeInParts(page);
    await page.evaluate(() => window.Strom.DataManager.snapshotNow('manual'));
    await lose(page, `${id}~p1`);
    await reloadApp(page);
    const empty = page.locator('#empty-state-locked');
    await expect(empty).toContainText('45 of 60 people can still be read.');
    await expect(page.locator('#empty-state-backups-btn')).toHaveClass('primary');
    await expect(page.locator('#empty-state-remains-btn')).toHaveClass('ghost');
    await page.locator('#empty-state-remains-btn').click();
    await expect(page.locator('.toast', { hasText: '45 of 60 people' })).toBeVisible();
    expect(await people(page)).toBe(45);

    // The damaged tree opened again still has its backup.
    await page.evaluate((id) => window.Strom.DataManager.switchTree(id as never), id);
    await expect(empty).toBeVisible();
    await page.locator('#empty-state-backups-btn').click();
    await page.locator('#snapshots-modal').getByRole('button', { name: 'Restore', exact: true }).click();
    await page.locator('#confirmation-modal #confirm-ok-btn').click();
    await expect(empty).toBeHidden();
    expect(await people(page)).toBe(PEOPLE);
});

for (const lang of ['cs', 'de'] as const) for (const width of [390, 844, 1024, 1440]) {
    test(`${lang} at ${width}: nothing of the notice overflows`, async ({ page }) => {
        await page.setViewportSize({ width, height: width === 390 ? 844 : width === 844 ? 390 : 768 });
        await seedSetting(page, 'language', lang);
        const id = await treeInParts(page, 'Brindakovi z Mrholína a okolí');
        await page.evaluate(() => window.Strom.DataManager.snapshotNow('manual'));
        await lose(page, `${id}~p1`);
        for (const theme of ['light', 'dark'] as const) {
            await page.evaluate((t) => window.Strom.SettingsManager.setTheme(t), theme);
            await reloadApp(page);
            await expect(page.locator('#empty-state-remains-btn')).toBeVisible();
            await expect(page.locator('#empty-state-remains-note')).toContainText('45');
            const out = await page.evaluate(() => {
                const box = document.getElementById('empty-state-locked')!;
                const bad = [...box.querySelectorAll<HTMLElement>('h2, p, button')].filter(el => el.offsetParent)
                    .filter(el => { const r = el.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight || el.scrollWidth > el.clientWidth + 1; });
                const zoom = document.querySelector('.zoom-controls')!.getBoundingClientRect();
                const last = document.getElementById('empty-state-remains-btn')!.getBoundingClientRect();
                return { covered: zoom.width > 0 && last.right > zoom.left && last.bottom > zoom.top, bad: bad.map(el => el.textContent), page: document.documentElement.scrollWidth - innerWidth };
            });
            expect(out).toEqual({ covered: false, bad: [], page: 0 });
            if (width === 844) await expect(page.locator('#locked-data-notice')).toBeHidden();
            if (process.env.STROM_SHOTS) await page.waitForTimeout(500);
            if (process.env.STROM_SHOTS) await page.screenshot({ path: `${process.env.STROM_SHOTS}/zbytek-${lang}-${width}-${theme}.png` });
        }
    });
}

for (const width of [1024, 1440]) test(`de at ${width}: the answers of the damaged copy's dialog keep their words on one line`, async ({ page }) => {
    await page.setViewportSize({ width, height: 768 });
    await seedSetting(page, 'language', 'de');
    await openApp(page);
    await page.evaluate(() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { UI, DataManager, TreeManager } = window.Strom as any;
        DataManager.isViewMode = () => true;
        DataManager.getExistingTreeFromExport = () => ({ id: 'x' });
        TreeManager.readRemains = async () => ({ persons: 45, of: 60 });
        TreeManager.treeFailure = () => 'damaged';
        void UI.showTreeFailure('x', 'damaged');
    });
    const buttons = page.locator('#confirm-buttons button');
    await expect(buttons).toHaveCount(3);
    const lines = await buttons.evaluateAll(all => all.map(b => { const r = document.createRange(); r.selectNodeContents(b); return new Set([...r.getClientRects()].map(x => Math.round(x.top))).size; }));
    expect(lines).toEqual([1, 1, 1]);
    expect(await page.locator('#confirmation-modal .modal').evaluate(m => m.scrollWidth - m.clientWidth)).toBe(0);
    if (process.env.STROM_SHOTS) await page.screenshot({ path: `${process.env.STROM_SHOTS}/poskozena-kopie-de-${width}.png` });
});
