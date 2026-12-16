import { test, expect, Page } from '@playwright/test';
import { openApp, createFirstPerson, waitForPersist } from './helpers.js';

/**
 * Switching the local encryption with a write that fails (audit of
 * 16. 12. 2026, points 1 and 6): never "Encryption enabled/disabled" while a
 * tree is left in the other form; one message that the conversion is not
 * finished (the password still needed), the settings say so, and the next
 * opening finishes it after the password. Every tree's contents survive.
 * The password fields are emptied after a switch, Cancel and × (Escape does
 * not close these dialogs).
 * All names are invented.
 */

const PASSWORD = 'linden-tree-42';
const NAMES = ['Radoslav', 'Zbyňka', 'Vendelín'];

/** Two more trees beside the open one, each with one person; the ids of all three (the open one first). */
async function threeTrees(page: Page): Promise<string[]> {
    await openApp(page);
    await createFirstPerson(page, NAMES[0], 'Quellbirk');
    await waitForPersist(page, NAMES[0]);
    return page.evaluate(async (names) => {
        const TM = window.Strom.TreeManager;
        const ids = [TM.getActiveTreeId() as string];
        for (const name of names.slice(1)) {
            const id = TM.createTree(`Tree of ${name}`);
            const data = {
                version: 1,
                persons: { p1: { id: 'p1', firstName: name, lastName: 'Pertlová', gender: 'female', partnerships: [], parentIds: [], childIds: [] } },
                partnerships: {},
            };
            if (!await TM.saveTreeDataConfirmed(id, data as never)) throw new Error('tree not stored');
            ids.push(id);
        }
        TM.setActiveTree(ids[0] as never);
        return ids;
    }, NAMES);
}

/**
 * The next `times` writes (`put`, as a full disk does) or reads (`get`) of the
 * tree record `id` fail; `times` 0 ends a fault.
 */
async function failTree(page: Page, op: 'put' | 'get', id: string, times = 1): Promise<void> {
    await page.evaluate(({ op, id, times }) => {
        const w = window as unknown as { __fail?: Record<string, { id: string; left: number }>; __patched?: Record<string, boolean> };
        w.__fail = { ...w.__fail, [op]: { id, left: times } };
        w.__patched ??= {};
        if (w.__patched[op]) return;
        w.__patched[op] = true;
        const proto = IDBObjectStore.prototype as unknown as Record<string, (this: IDBObjectStore, ...args: unknown[]) => unknown>;
        const original = proto[op];
        proto[op] = function (this: IDBObjectStore, ...args: unknown[]) {
            const f = w.__fail?.[op];
            const key = op === 'put' ? args[1] : args[0];
            if (f && f.left > 0 && this.name === 'trees' && key === f.id) {
                f.left--;
                throw new DOMException(op === 'put' ? 'The quota has been exceeded.' : 'The read failed.', op === 'put' ? 'QuotaExceededError' : 'UnknownError');
            }
            return original.apply(this, args);
        };
    }, { op, id, times });
}

/** Per tree id: its record is stored encrypted. */
function storedEncrypted(page: Page, ids: string[]): Promise<boolean[]> {
    return page.evaluate(async (ids) => {
        const out: boolean[] = [];
        for (const id of ids) out.push(await window.Strom.TreeManager.isTreeDataEncrypted(id as never));
        return out;
    }, ids);
}

/** The first person's first name of each tree, read through the app (null: not readable). */
function firstNames(page: Page, ids: string[]): Promise<Array<string | null>> {
    return page.evaluate(async (ids) => {
        const out: Array<string | null> = [];
        for (const id of ids) {
            const data = await window.Strom.TreeManager.getTreeData(id as never);
            const names = data ? Object.values(data.persons).filter(p => !p.isPlaceholder).map(p => p.firstName) : [];
            out.push(names[0] ?? null);
        }
        return out;
    }, ids);
}

async function openSettings(page: Page) {
    await page.evaluate(() => window.Strom.UI.showSettingsDialog());
    const settings = page.locator('#settings-modal');
    await expect(settings).toBeVisible();
    return settings;
}

async function fillSetup(page: Page, password: string): Promise<void> {
    const setup = page.locator('#password-setup-modal');
    await expect(setup).toBeVisible();
    await setup.locator('#password-setup-input').fill(password);
    await setup.locator('#password-setup-confirm').fill(password);
}

async function submitPrompt(page: Page, password: string): Promise<void> {
    const prompt = page.locator('#password-prompt-modal');
    await expect(prompt).toBeVisible();
    await prompt.locator('#password-prompt-input').fill(password);
    await prompt.locator('#password-prompt-input').press('Enter');
}

const toast = (page: Page, text: string) => page.locator('.toast', { hasText: text });

test('switching ON with the 2nd tree\'s write refused: no "enabled", one unfinished message, finished at the next opening', async ({ page }) => {
    const ids = await threeTrees(page);
    await failTree(page, 'put', ids[1]);

    const settings = await openSettings(page);
    await settings.locator('#encryption-toggle').check();
    await fillSetup(page, PASSWORD);
    await page.locator('#password-setup-modal').getByRole('button', { name: 'Save' }).click();
    await expect(page.locator('#password-setup-modal')).toBeHidden();

    await expect(toast(page, 'Encryption could not be completed for all stored data')).toBeVisible();
    await expect(toast(page, 'The password is still needed')).toHaveCount(1);
    await expect(toast(page, 'Encryption enabled')).toHaveCount(0);
    await expect(settings.locator('#encryption-status')).toHaveText('Enabled – conversion not finished');
    await expect(settings.locator('#encryption-toggle')).toBeChecked();
    expect(await storedEncrypted(page, ids)).toEqual([true, false, true]);
    // Point 6: no copy of the password left in the form.
    await expect(page.locator('#password-setup-input')).toHaveValue('');
    await expect(page.locator('#password-setup-confirm')).toHaveValue('');

    // The next opening asks for the password and finishes the switch.
    await page.reload();
    await submitPrompt(page, PASSWORD);
    await expect(toast(page, 'Encryption enabled')).toBeVisible();
    await expect(page.locator('#password-prompt-input')).toHaveValue('');
    expect(await storedEncrypted(page, ids)).toEqual([true, true, true]);
    expect(await firstNames(page, ids)).toEqual(NAMES);
    expect(await page.evaluate(() => window.Strom.SettingsManager.getEncryptionPending())).toBeNull();
    const after = await openSettings(page);
    await expect(after.locator('#encryption-status')).toHaveText('Encryption enabled');
});

test('switching OFF with the 2nd tree\'s write refused: no "disabled", one unfinished message, finished at the next opening', async ({ page }) => {
    const ids = await threeTrees(page);
    const settings = await openSettings(page);
    await settings.locator('#encryption-toggle').check();
    await fillSetup(page, PASSWORD);
    await page.locator('#password-setup-modal').getByRole('button', { name: 'Save' }).click();
    await expect(toast(page, 'Encryption enabled')).toBeVisible();
    expect(await storedEncrypted(page, ids)).toEqual([true, true, true]);

    await failTree(page, 'put', ids[1]);
    await settings.locator('#encryption-toggle').uncheck();
    await submitPrompt(page, PASSWORD);
    await expect(page.locator('#password-prompt-modal')).toBeHidden();
    await expect(toast(page, 'Switching encryption off was not completed')).toBeVisible();
    await expect(toast(page, 'Encryption disabled')).toHaveCount(0);
    await expect(settings.locator('#encryption-status')).toHaveText('Switching off – conversion not finished');
    await expect(settings.locator('#encryption-toggle')).toBeChecked();
    await expect(page.locator('#password-prompt-input')).toHaveValue('');
    expect(await storedEncrypted(page, ids)).toEqual([false, true, false]);

    // The next opening: the state of the refused write, rescued in plain text as the page went
    // (encryption is off), is stored, which finishes the switch without the password.
    await page.reload();
    await expect(toast(page, 'Encryption disabled')).toBeVisible();
    await expect(page.locator('#password-prompt-modal')).toBeHidden();
    expect(await storedEncrypted(page, ids)).toEqual([false, false, false]);
    expect(await firstNames(page, ids)).toEqual(NAMES);
    // And no password asked any more.
    await page.reload();
    await expect(page.locator('.toolbar')).toBeVisible();
    await expect(page.locator('#password-prompt-modal')).toBeHidden();
    expect(await page.evaluate(() => window.Strom.SettingsManager.isEncryptionEnabled())).toBe(false);
    expect(await firstNames(page, ids)).toEqual(NAMES);
});

test('switching OFF with the 2nd tree\'s read failing: unfinished; the next opening asks for the password and finishes it', async ({ page }) => {
    const ids = await threeTrees(page);
    const settings = await openSettings(page);
    await settings.locator('#encryption-toggle').check();
    await fillSetup(page, PASSWORD);
    await page.locator('#password-setup-modal').getByRole('button', { name: 'Save' }).click();
    await expect(toast(page, 'Encryption enabled')).toBeVisible();
    expect(await storedEncrypted(page, ids)).toEqual([true, true, true]);

    await failTree(page, 'get', ids[1], 1000);
    await settings.locator('#encryption-toggle').uncheck();
    await submitPrompt(page, PASSWORD);
    await expect(page.locator('#password-prompt-modal')).toBeHidden();
    await expect(toast(page, 'Switching encryption off was not completed')).toBeVisible();
    await expect(toast(page, 'Encryption disabled')).toHaveCount(0);
    await expect(settings.locator('#encryption-status')).toHaveText('Switching off – conversion not finished');
    await expect(settings.locator('#encryption-toggle')).toBeChecked();
    await expect(page.locator('#password-prompt-input')).toHaveValue('');
    await failTree(page, 'get', ids[1], 0);
    expect(await storedEncrypted(page, ids)).toEqual([false, true, false]);

    // The next opening: the password for the tree still encrypted, then everything plain.
    await page.reload();
    await submitPrompt(page, PASSWORD);
    await expect(toast(page, 'Encryption disabled')).toBeVisible();
    expect(await storedEncrypted(page, ids)).toEqual([false, false, false]);
    expect(await firstNames(page, ids)).toEqual(NAMES);
    // And no password asked any more.
    await page.reload();
    await expect(page.locator('.toolbar')).toBeVisible();
    await expect(page.locator('#password-prompt-modal')).toBeHidden();
    expect(await page.evaluate(() => window.Strom.SettingsManager.isEncryptionEnabled())).toBe(false);
    expect(await firstNames(page, ids)).toEqual(NAMES);
});

test('the password fields are empty after Cancel, × and a switch; the fields stay recognisable to a password manager', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, NAMES[0], 'Quellbirk');
    await waitForPersist(page, NAMES[0]);
    const settings = await openSettings(page);
    const setup = page.locator('#password-setup-modal');
    const fields = [page.locator('#password-setup-input'), page.locator('#password-setup-confirm')];
    const expectEmpty = async () => { for (const f of fields) await expect(f).toHaveValue(''); };

    // What a password manager goes by stays: the hidden user name and the autocomplete kinds.
    await expect(page.locator('#password-setup-form input[name="username"]')).toHaveAttribute('autocomplete', 'username');
    await expect(fields[0]).toHaveAttribute('autocomplete', 'new-password');
    await expect(fields[1]).toHaveAttribute('autocomplete', 'new-password');
    await expect(page.locator('#password-prompt-input')).toHaveAttribute('autocomplete', 'current-password');

    for (const close of ['Cancel', '×'] as const) {
        await settings.locator('#encryption-toggle').check();
        await fillSetup(page, PASSWORD);
        if (close === 'Cancel') await setup.getByRole('button', { name: 'Cancel' }).click();
        else await setup.locator('.close-btn').click();
        await expect(setup, close).toBeHidden();
        await expectEmpty();
        await expect(settings.locator('#encryption-toggle')).not.toBeChecked();
    }

    // A switch: both emptied as the dialog goes.
    await settings.locator('#encryption-toggle').check();
    await fillSetup(page, PASSWORD);
    await setup.getByRole('button', { name: 'Save' }).click();
    await expect(setup).toBeHidden();
    await expect(settings.locator('#encryption-status')).toHaveText('Encryption enabled');
    await expectEmpty();

    // The password asked to switch off: emptied by Cancel and ×.
    const prompt = page.locator('#password-prompt-modal');
    for (const close of ['Cancel', '×'] as const) {
        await settings.locator('#encryption-toggle').uncheck();
        await expect(prompt).toBeVisible();
        await page.locator('#password-prompt-input').fill(PASSWORD);
        if (close === 'Cancel') await prompt.getByRole('button', { name: 'Cancel' }).click();
        else await prompt.locator('.close-btn').click();
        await expect(prompt).toBeHidden();
        await expect(page.locator('#password-prompt-input')).toHaveValue('');
        await expect(settings.locator('#encryption-toggle')).toBeChecked();
    }
});
