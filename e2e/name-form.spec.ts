/**
 * Spec 191 §1: "New list…" asks for the name in the menu's place, on a computer (openHeadMenu) and on a page of a
 * phone's sheet: the name offered is selected, Enter creates, Escape goes back to the menu, a taken name is refused.
 */
import { test, expect, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { openApp } from './helpers';

const form = `{ title: 'New list of houses', label: 'Name', value: 'Mill road', create: 'Create',
    check: n => n === 'Taken' ? 'This name is taken. The free one is Taken (2).' : null, submit: n => { window.__made = n; } }`;
const made = (page: Page) => page.evaluate(() => (window as unknown as { __made?: string }).__made);

test('a computer: the form in the menu’s place', async ({ page }) => {
    await openApp(page);
    const { outputFiles } = await build({
        stdin: { contents: "export { openHeadMenu } from './src/ui/table-view/table-headmenu.ts';", resolveDir: process.cwd() },
        bundle: true, write: false, format: 'iife', globalName: 'HeadMenu',
    });
    await page.addScriptTag({ content: outputFiles[0]!.text });
    await page.evaluate(`(() => {
        const b = document.createElement('button');
        b.id = 'anchor'; b.textContent = 'Add to list'; b.style.cssText = 'position:fixed;right:4px;bottom:4px;z-index:99999';
        document.body.append(b);
        b.onclick = () => HeadMenu.openHeadMenu(b, 'Add to list', '', [
            { id: 'one', label: 'To visit', icon: '', run() {} }, null, { id: 'new', label: 'New list…', icon: '+', run() {}, form: ${form} }], { focusBack: () => b });
    })()`);
    await page.locator('#anchor').click();
    const menu = page.locator('.tv-menu');
    await menu.locator('[data-id="new"]').click();
    const input = menu.locator('input');
    await expect(input).toBeFocused();
    expect(await input.evaluate((i: HTMLInputElement) => i.value.slice(i.selectionStart!, i.selectionEnd!))).toBe('Mill road');
    const box = (await menu.boundingBox())!, size = page.viewportSize()!;
    expect(box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width && box.y + box.height <= size.height).toBe(true);

    await input.fill('Taken');
    await expect(menu.locator('.tvm-new-err')).toBeVisible();
    await expect(menu.locator('button[type="submit"]')).toBeDisabled();
    await input.press('Enter');
    expect(await made(page)).toBeUndefined();

    await input.press('Escape');
    await expect(menu.locator('[data-id="new"]')).toBeFocused();
    await page.keyboard.press('Enter');
    await input.fill('Old mills');
    await input.press('Enter');
    await expect(menu).toHaveCount(0);
    expect(await made(page)).toBe('Old mills');
    await expect(page.locator('#anchor')).toBeFocused();
});

test('a phone: a page of the sheet, back to the page it was opened from', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openApp(page);
    await page.evaluate(`window.Strom.UI.presentMenuSheet('Kopřivná 4', [{ rows: [{ id: 'to', label: 'Add to list…', icon: '', run() {}, page: {
        title: 'Add to list…', rows: [{ id: 'one', label: 'To visit', icon: '', run() {} }, { id: 'new', label: 'New list…', icon: '+', run() {}, form: ${form} }] } }] }])`);
    const sheet = page.locator('.bottom-sheet');
    await sheet.locator('.bottom-sheet-item:visible', { hasText: 'Add to list…' }).click();
    await sheet.locator('.bottom-sheet-item:visible', { hasText: 'New list…' }).click();
    const input = sheet.locator('.tvm-new-input');
    await expect(input).toBeFocused();
    await sheet.getByRole('button', { name: 'Cancel' }).click();
    await expect(input).toHaveCount(0);
    await sheet.locator('.bottom-sheet-item:visible', { hasText: 'New list…' }).click();
    await input.fill('Old mills');
    await sheet.getByRole('button', { name: 'Create' }).click();
    await expect(sheet).toBeHidden();
    expect(await made(page)).toBe('Old mills');
});
