import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { openApp, reloadApp, importAsNewTree, card, exportTreeJson } from './helpers';
import { openResearch, researchGed, HEAD } from './research-bridge.js';
import { bigTree } from '../src/__tests__/helpers/big-tree';

/**
 * A big tree stored in parts (spec 160 U3a, K1.4 "whole = parts"): with the
 * limits lowered for the test, a tree of 60 people is stored as a head, a
 * body and parts; loading it, an edit, undo and redo, a reload, a switch to
 * another tree and back, the export, a backup and its restore, and a tree
 * from a research sent with no change all do what they do with one record.
 * Invented people (bigTree, the Brindak family).
 */

const LIMITS = { persons: 40, backPersons: 20, partSize: 15 };

async function lowLimits(page: Page): Promise<void> {
    await page.addInitScript((limits) => { (globalThis as { __STROM_PARTS?: unknown }).__STROM_PARTS = limits; }, LIMITS);
}

/** The keys of tree `id`'s records in IndexedDB. */
function storedKeys(page: Page, id: string): Promise<string[]> {
    return page.evaluate((id) => new Promise<string[]>((resolve) => {
        const req = indexedDB.open('strom-db');
        req.onsuccess = () => {
            const keys = req.result.transaction('trees', 'readonly').objectStore('trees').getAllKeys();
            keys.onsuccess = () => resolve((keys.result as string[]).filter(k => k === id || k.startsWith(id + '~')).sort());
        };
    }), id);
}

/** The stored records of tree `id` as text, whatever their form. */
function storedText(page: Page, id: string): Promise<string> {
    return page.evaluate((id) => new Promise<string>((resolve) => {
        const req = indexedDB.open('strom-db');
        req.onsuccess = () => {
            const all = req.result.transaction('trees', 'readonly').objectStore('trees').getAll(IDBKeyRange.bound(id, id + '~￿'));
            all.onsuccess = () => resolve(JSON.stringify(all.result));
        };
    }), id);
}

const treeJson = (page: Page): Promise<string> => page.evaluate(() => {
    const d = window.Strom.DataManager.getData();
    return JSON.stringify({ persons: d.persons, partnerships: d.partnerships, sources: d.sources });
});

const settled = (page: Page): Promise<void> => page.evaluate(async () => {
    const id = window.Strom.DataManager.getCurrentTreeId()!;
    await window.Strom.TreeManager.flush(id);
});

test.describe('a tree stored in parts', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    // The same steps with the tree in one record (the default limits): what the tree in parts must match.
    for (const INPARTS of [true, false]) test(`load, edit, undo and redo, reload, another tree and back, export, backup${INPARTS ? '' : ' (one record)'}`, async ({ page }) => {
        if (INPARTS) await lowLimits(page);
        await openApp(page);
        // Started on the last person in focus: a focus is remembered in the tree.
        const data = { ...bigTree(60), defaultPersonId: '__last_focused__' } as ReturnType<typeof bigTree>;
        const firstName = (data.persons as Record<string, { firstName: string }>)[Object.keys(data.persons)[0]].firstName;
        await importAsNewTree(page, data, 'Brindak');
        await expect(card(page, firstName)).toBeVisible();
        await settled(page);
        const id = await page.evaluate(() => window.Strom.DataManager.getCurrentTreeId()!);
        const keys = await storedKeys(page, id);
        if (INPARTS) expect(keys).not.toContain(id);
        if (INPARTS) expect(keys).toEqual(expect.arrayContaining([`${id}~h`, `${id}~b`, `${id}~p0`, `${id}~p3`]));
        else expect(keys).toEqual([id]);
        const original = await treeJson(page);

        // An edit, undone and done again; each saved.
        const someone = Object.keys(data.persons)[33];
        await page.evaluate((pid) => window.Strom.DataManager.updatePerson(pid as never, { firstName: 'Zorbinela' }), someone);
        await settled(page);
        expect(await storedText(page, id)).toContain('Zorbinela');
        const edited = await treeJson(page);
        await page.evaluate(() => window.Strom.DataManager.undo());
        await settled(page);
        expect(await treeJson(page)).toBe(original);
        expect(await storedText(page, id)).not.toContain('Zorbinela');
        await page.evaluate(() => window.Strom.DataManager.redo());
        await settled(page);

        // Read again after a reload: the same tree, still in parts.
        await reloadApp(page);
        expect(await treeJson(page)).toBe(edited);
        if (INPARTS) expect(await storedKeys(page, id)).not.toContain(id);

        // Another tree (one record) and back.
        await importAsNewTree(page, bigTree(8, 7), 'Quillen');
        const other = await page.evaluate(() => window.Strom.DataManager.getCurrentTreeId()!);
        await settled(page);
        expect(await storedKeys(page, other)).toEqual([other]);
        expect(await page.evaluate((id) => window.Strom.DataManager.switchTree(id as never), id)).toBe(true);
        expect(await treeJson(page)).toBe(edited);

        // A focus on someone else: its own small record, the tree's records as they were.
        const before = await storedText(page, id);
        await page.evaluate(async (pid) => { await window.Strom.TreeRenderer.setFocus(pid as never); }, Object.keys(data.persons)[20]);
        if (INPARTS) await expect.poll(() => storedKeys(page, id)).toContain(`${id}~f`);
        await settled(page);
        const after = await storedText(page, id);
        if (INPARTS) expect(after.length).toBeGreaterThan(before.length);
        await reloadApp(page);
        expect(await page.evaluate(() => window.Strom.DataManager.getData().lastFocusPersonId)).toBe(Object.keys(data.persons)[20]);

        // The export is the tree.
        const exported = JSON.parse(readFileSync(await exportTreeJson(page), 'utf8')) as { data?: unknown; persons?: unknown };
        const exportedData = (exported.data ?? exported) as { persons: unknown; partnerships: unknown };
        expect(JSON.stringify({ persons: exportedData.persons, partnerships: exportedData.partnerships }))
            .toBe(JSON.stringify(JSON.parse(edited, (k, v) => k === 'sources' ? undefined : v)));

        // A backup, a delete of a person, the backup restored: the tree is back.
        await page.evaluate(() => window.Strom.UI.showSnapshotsDialog());
        const modal = page.locator('#snapshots-modal');
        await modal.getByRole('button', { name: 'Create backup now' }).click();
        // The automatic backup of the day's first edit is there already: wait for this one.
        await expect(modal.locator('.snapshot-row', { hasText: 'Manual' })).toHaveCount(1);
        await page.evaluate(() => window.Strom.UI.closeSnapshotsDialog());
        await page.evaluate((pid) => window.Strom.DataManager.updatePerson(pid as never, { firstName: 'Ulvarka' }), someone);
        await settled(page);
        await page.evaluate(() => window.Strom.UI.showSnapshotsDialog());
        await modal.locator('.snapshot-row', { hasText: 'Manual' }).getByRole('button', { name: 'Restore' }).click();
        const confirm = page.locator('#confirmation-modal');
        await confirm.locator('#confirm-ok-btn').click();
        await expect.poll(() => treeJson(page)).toBe(edited);
        await settled(page);
        await reloadApp(page);
        expect(await treeJson(page)).toBe(edited);
        if (INPARTS) expect(await storedKeys(page, id)).not.toContain(id);
    });
});

/** The reasons of tree `id`'s backups. */
function backupReasons(page: Page, id: string): Promise<string[]> {
    return page.evaluate((id) => new Promise<string[]>((resolve) => {
        const req = indexedDB.open('strom-db');
        req.onsuccess = () => {
            const all = req.result.transaction('snapshots', 'readonly').objectStore('snapshots').getAll();
            all.onsuccess = () => resolve((all.result as { treeId?: string; reason?: string }[])
                .filter(m => m.treeId === id && m.reason && !('meta' in m)).map(m => m.reason!).sort());
        };
    }), id);
}

test.describe('the way back to one record', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('Manage trees › ⋯ › Store as one record…: only a tree in parts, confirmed with its size, a backup first', async ({ page }) => {
        await lowLimits(page);
        await openApp(page);
        await importAsNewTree(page, bigTree(60), 'Brindak');
        await settled(page);
        const id = await page.evaluate(() => window.Strom.DataManager.getCurrentTreeId()!);
        expect(await storedKeys(page, id)).toContain(`${id}~h`);
        await importAsNewTree(page, bigTree(8, 7), 'Quillen');
        await settled(page);

        await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());
        const manager = page.locator('#tree-manager-modal');
        const row = (name: string) => manager.locator('.tree-manager-item', { has: page.locator('.tree-manager-item-name', { hasText: name }) });
        // One record: no such row.
        await row('Quillen').locator('.tree-row-menu-btn').click();
        await expect(row('Quillen').locator('.tree-row-menu.open')).toBeVisible();
        await expect(row('Quillen').locator('.tree-row-menu [data-action="joinParts"]')).toHaveCount(0);
        await row('Quillen').locator('.tree-row-menu-btn').click();
        await expect(row('Quillen').locator('.tree-row-menu.open')).toHaveCount(0);

        const reasonsBefore = await backupReasons(page, id);
        await row('Brindak').locator('.tree-row-menu-btn').click();
        const item = row('Brindak').locator('.tree-row-menu [data-action="joinParts"]');
        await expect(item).toHaveText('Store as one record…');
        await expect(item).toHaveAttribute('title', 'For an older version of the app on this device');
        await item.click();
        const confirm = page.locator('#confirmation-modal');
        await expect(confirm).toBeVisible();
        await expect(confirm).toContainText('Store “Brindak” as one record');
        await expect(confirm).toContainText(/The tree is stored in parts \(\d+ kB\)/);
        await confirm.locator('#confirm-ok-btn').click();
        await expect(page.getByText('The tree is stored as one record.')).toBeVisible();
        await expect.poll(() => storedKeys(page, id)).toEqual([id]);
        // The backup before the move, as before a split.
        expect(await backupReasons(page, id)).toEqual([...reasonsBefore, 'pre-migration'].sort());
        // The manager is back, and the row no longer offers it.
        await expect(manager).toHaveClass(/active/);
        await row('Brindak').locator('.tree-row-menu-btn').click();
        await expect(row('Brindak').locator('.tree-row-menu.open')).toBeVisible();
        await expect(row('Brindak').locator('.tree-row-menu [data-action="joinParts"]')).toHaveCount(0);
    });
});

function person(id: string, first: string): string[] {
    return [
        `0 @${id}@ INDI`, `1 NAME ${first} /Brindak/`, '1 SEX M', `1 REFN ${id}`, '2 TYPE strom-research',
        '1 BIRT', `2 DATE ${1800 + Number(id.slice(1)) % 90}`, '2 PLAC Lhota',
    ];
}

test.describe('a research tree stored in parts', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('read from the research and stored in parts, after a reload: nothing to send', async ({ page }) => {
        await lowLimits(page);
        const extra: string[] = [];
        for (let i = 4; i < 54; i++) extra.push(...person(`P${String(i).padStart(4, '0')}`, `Orvel${i}`));
        await openResearch(page, { ged: researchGed(HEAD, extra) });
        const state = (): Promise<string> => page.evaluate(() => {
            const ui = window.Strom.UI as unknown as { currentResearchSyncState(): { kind: string } };
            return ui.currentResearchSyncState().kind;
        });
        const unsent = ['unsent', 'unsentBridgeDown', 'unsentAndNewer', 'autoBridgeDown', 'notTaken'];
        await settled(page);
        const id = await page.evaluate(() => window.Strom.DataManager.getCurrentTreeId()!);
        expect(await storedKeys(page, id)).toContain(`${id}~p2`);
        const before = await state();
        expect(unsent).not.toContain(before);
        await reloadApp(page);
        expect(await state()).toBe(before);
        expect(await storedKeys(page, id)).not.toContain(id);
        // A real change is one: the measure above sees changes.
        await page.evaluate(() => {
            const dm = window.Strom.DataManager;
            const p = Object.values(dm.getData().persons).find(x => x.firstName === 'Orvel30')!;
            dm.updatePerson(p.id, { birthPlace: 'Jinov' });
        });
        expect(unsent).toContain(await state());
    });
});
