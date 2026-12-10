import { test, expect } from '@playwright/test';
import { openApp, createFirstPerson, card, cardAction, seedTree } from './helpers.js';

/**
 * Family wizard: add parents, a partner and children in one form; the tree
 * renders them and a single Ctrl+Z removes the whole family.
 */
test('add a whole family via the wizard and undo it in one step', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Ego', 'Root');
    await expect(card(page, 'Ego')).toBeVisible();
    // A non-blocking "add family?" offer toast appears; dismiss it and drive the
    // wizard from the context menu instead.
    await page.locator('.family-offer-close').click();

    // Open the wizard from the context menu.
    await cardAction(page, 'Ego', 'add-family');
    const modal = page.locator('#family-wizard-modal');
    await expect(modal).toBeVisible();

    // Fill parents, a partner and two children.
    await modal.locator('.wiz-row[data-kind="father"] .wiz-first').fill('Otec');
    await modal.locator('.wiz-row[data-kind="mother"] .wiz-first').fill('Matka');
    await modal.locator('.wiz-row[data-kind="partner"] .wiz-first').fill('Partner');
    const children = modal.locator('.wiz-row[data-kind="child"]');
    await children.nth(0).locator('.wiz-first').fill('Syn');
    await modal.getByRole('button', { name: '+ Child' }).click();
    await modal.locator('.wiz-row[data-kind="child"]').nth(1).locator('.wiz-first').fill('Dcera');

    await modal.getByRole('button', { name: 'Add family' }).click();
    await expect(modal).toBeHidden();

    // All five new people render.
    for (const name of ['Otec', 'Matka', 'Partner', 'Syn', 'Dcera']) {
        await expect(card(page, name)).toBeVisible();
    }

    // One Ctrl+Z removes the entire family, leaving only Ego.
    await page.keyboard.press('Control+z');
    for (const name of ['Otec', 'Matka', 'Partner', 'Syn', 'Dcera']) {
        await expect(card(page, name)).toHaveCount(0);
    }
    await expect(card(page, 'Ego')).toBeVisible();
});

test('optional toolbar Add-family button opens the wizard around the focus', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');

    // Hidden by default; the setting reveals it.
    const btn = page.locator('#toolbar-family-btn');
    await expect(btn).toBeHidden();
    await page.evaluate(() => window.Strom.UI.showSettingsDialog());
    await page.locator('#family-button-toggle').check();
    await page.keyboard.press('Escape');
    await expect(btn).toBeVisible();

    // Opens the wizard anchored to the focused person.
    await btn.click();
    const wizard = page.locator('#family-wizard-modal');
    await expect(wizard).toBeVisible();
    await expect(page.locator('#family-wizard-anchor')).toContainText('Jan');
});

test('surnames: the mother and a female partner start empty with "Surname at birth", women get the feminine form, a child the father\'s', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    // A Czech surname (a Czech letter): the tree's rules give feminine forms, also in the English UI.
    await seedTree(page, {
        jan: { firstName: 'Jan', lastName: 'Novák', gender: 'male' },
        eva: { firstName: 'Eva', lastName: 'Nováková', gender: 'female' },
    }, 'Novák');
    const wizard = page.locator('#family-wizard-modal');
    const row = (kind: string, n = 0) => wizard.locator(`.wiz-row[data-kind="${kind}"]`).nth(n);
    const last = (kind: string, n = 0) => row(kind, n).locator('.wiz-last');

    await page.evaluate(() => window.Strom.UI.showFamilyWizard('jan' as never));
    await expect(wizard).toBeVisible();
    await expect(last('father')).toHaveValue('Novák');
    await expect(last('mother')).toHaveValue('');
    await expect(last('mother')).toHaveAttribute('placeholder', 'Surname at birth');
    // The partner of a man: a woman, her surname at birth asked for; a man's partner field just "Last name".
    await expect(last('partner')).toHaveValue('');
    await expect(last('partner')).toHaveAttribute('placeholder', 'Surname at birth');
    await row('partner').locator('.wiz-gender').selectOption('male');
    await expect(last('partner')).toHaveAttribute('placeholder', 'Last name');
    await row('partner').locator('.wiz-gender').selectOption('female');

    // A sister and a daughter: the feminine form, back with the sex until typed in.
    await expect(last('sibling')).toHaveValue('Novák');
    await row('sibling').locator('.wiz-gender').selectOption('female');
    await expect(last('sibling')).toHaveValue('Nováková');
    await row('child').locator('.wiz-gender').selectOption('female');
    await expect(last('child')).toHaveValue('Nováková');
    await row('child').locator('.wiz-gender').selectOption('male');
    await expect(last('child')).toHaveValue('Novák');
    await last('sibling').fill('Dvořáková');
    await row('sibling').locator('.wiz-gender').selectOption('male');
    await expect(last('sibling')).toHaveValue('Dvořáková');
    // A row added later starts the same way.
    await wizard.getByRole('button', { name: '+ Child' }).click();
    await row('child', 1).locator('.wiz-gender').selectOption('female');
    await expect(last('child', 1)).toHaveValue('Nováková');

    // Saved: the mother without a surname, the daughter Nováková.
    await row('mother').locator('.wiz-first').fill('Marie');
    await row('child', 1).locator('.wiz-first').fill('Anna');
    await wizard.getByRole('button', { name: 'Add family' }).click();
    await expect(wizard).toBeHidden();
    const saved = await page.evaluate(() => Object.values(window.Strom.DataManager.getData().persons)
        .map((p: { firstName: string; lastName: string }) => `${p.firstName}|${p.lastName}`));
    expect(saved).toContain('Marie|');
    expect(saved).toContain('Anna|Nováková');

    // Around a woman: her father Novák; a child takes the surname of the male partner typed in.
    await page.evaluate(() => window.Strom.UI.showFamilyWizard('eva' as never));
    await expect(wizard).toBeVisible();
    await expect(last('father')).toHaveValue('Novák');
    await expect(last('sibling')).toHaveValue('Novák');
    await expect(last('child')).toHaveValue('Novák');
    await expect(row('partner').locator('.wiz-gender')).toHaveValue('male');
    await last('partner').fill('Svoboda');
    await expect(last('child')).toHaveValue('Svoboda');
    await row('child').locator('.wiz-gender').selectOption('female');
    await expect(last('child')).toHaveValue('Svobodová');
});

test('surnames on an English tree: no feminine form', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'John', 'Smith');
    await page.locator('.family-offer-close').click();
    await cardAction(page, 'John', 'add-family');
    const wizard = page.locator('#family-wizard-modal');
    await expect(wizard).toBeVisible();
    const child = wizard.locator('.wiz-row[data-kind="child"]');
    await child.locator('.wiz-gender').selectOption('female');
    await expect(child.locator('.wiz-last')).toHaveValue('Smith');
    await expect(wizard.locator('.wiz-row[data-kind="mother"] .wiz-last')).toHaveValue('');
});

test.describe('German UI on a desktop', () => {
    test.use({ locale: 'de-DE' });

    test('the wizard rows fit: "Geburtsname", "Unbekannt" and the date examples are not cut, the × stays inside the row', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await openApp(page);
        await seedTree(page, {
            max: { firstName: 'Maximilian Alexander', lastName: 'Dvořáček-Hohenstein', gender: 'male' },
        }, 'Dvořáček');
        await page.evaluate(() => window.Strom.UI.showFamilyWizard('max' as never));
        const wizard = page.locator('#family-wizard-modal');
        await expect(wizard).toBeVisible();
        await expect(wizard.locator('.wiz-row[data-kind="mother"] .wiz-last')).toHaveAttribute('placeholder', 'Geburtsname');
        const cut = await wizard.evaluate(root => {
            const out: string[] = [];
            const ctx = document.createElement('canvas').getContext('2d')!;
            for (const el of root.querySelectorAll<HTMLInputElement>('.wiz-row input')) {
                if (!el.offsetParent || !el.placeholder) continue;
                const cs = getComputedStyle(el);
                ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
                const room = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
                if (ctx.measureText(el.placeholder).width > room + 1) out.push(el.placeholder);
            }
            // The sex's choice shows whole ("Unbekannt"), its arrow beside it.
            for (const el of root.querySelectorAll<HTMLSelectElement>('.wiz-row select')) {
                if (!el.offsetParent) continue;
                const cs = getComputedStyle(el);
                ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
                const room = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 16;
                for (const o of el.options) if (ctx.measureText(o.text).width > room + 1) out.push(o.text);
            }
            for (const row of root.querySelectorAll<HTMLElement>('.wiz-row')) {
                const right = row.getBoundingClientRect().right;
                for (const c of row.children) {
                    if ((c as HTMLElement).offsetParent && c.getBoundingClientRect().right > right + 1) out.push(`${row.dataset.kind}: ${c.className}`);
                }
            }
            return out;
        });
        expect(cut).toEqual([]);
    });
});
