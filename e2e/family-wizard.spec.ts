import { test, expect } from '@playwright/test';
import { openApp, createFirstPerson, card, cardAction, seedTree, pickGender } from './helpers.js';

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
    await pickGender(row('partner'), 'male');
    await expect(last('partner')).toHaveAttribute('placeholder', 'Last name');
    await pickGender(row('partner'), 'female');

    // A sister and a daughter: the feminine form, back with the sex until typed in.
    await expect(last('sibling')).toHaveValue('Novák');
    await pickGender(row('sibling'), 'female');
    await expect(last('sibling')).toHaveValue('Nováková');
    await pickGender(row('child'), 'female');
    await expect(last('child')).toHaveValue('Nováková');
    await pickGender(row('child'), 'male');
    await expect(last('child')).toHaveValue('Novák');
    await last('sibling').fill('Dvořáková');
    await pickGender(row('sibling'), 'male');
    await expect(last('sibling')).toHaveValue('Dvořáková');
    // A row added later starts the same way.
    await wizard.getByRole('button', { name: '+ Child' }).click();
    await pickGender(row('child', 1), 'female');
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
    await pickGender(row('child'), 'female');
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
    await pickGender(child, 'female');
    await expect(child.locator('.wiz-last')).toHaveValue('Smith');
    await expect(wizard.locator('.wiz-row[data-kind="mother"] .wiz-last')).toHaveValue('');
});

/** Tomáš Ostrovid, born in Ostrovidov, and his aunt Hedvika (an invented family and place). */
async function openOstrovid(page: import('@playwright/test').Page) {
    await openApp(page);
    await seedTree(page, {
        tomas: { firstName: 'Tomáš', lastName: 'Ostrovid', gender: 'male', birthPlace: 'Ostrovidov' },
        // A Czech surname in the tree: its rules give feminine forms, also in the English UI.
        hedvika: { firstName: 'Hedvika', lastName: 'Ostrovidová', gender: 'female' },
    }, 'Ostrovid');
    await page.evaluate(() => window.Strom.UI.showFamilyWizard('tomas' as never));
    const wizard = page.locator('#family-wizard-modal');
    await expect(wizard).toBeVisible();
    return wizard;
}

test('spec 178 §5: a narrow M | F | ? segment, the sex guessed from the given name with the surname\'s form, one birthplace per section written to the new ones, Enter in the last field adds the family', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const wizard = await openOstrovid(page);
    const row = (kind: string, n = 0) => wizard.locator(`.wiz-row[data-kind="${kind}"]`).nth(n);
    const seg = (kind: string) => row(kind).locator('.wiz-gender-seg .segment-btn');

    // Where the surnames come from: once, under "Around …".
    await expect(wizard.locator('#family-wizard-surname-note'))
        .toHaveText('Surnames from Tomáš Ostrovid (women in the feminine form); the mother and a female partner by surname at birth.');

    // The segment: short marks, the whole word for a screen reader and on hover; a sibling starts unknown.
    await expect(seg('sibling')).toHaveText(['M', 'F', '?']);
    await expect(seg('sibling').nth(1)).toHaveAttribute('aria-label', 'Female');
    await expect(seg('sibling').nth(1)).toHaveAttribute('title', 'Female');
    await expect(seg('sibling').nth(2)).toHaveAttribute('aria-pressed', 'true');
    await expect(row('sibling').locator('.wiz-last')).toHaveAttribute('title', 'from Tomáš');

    // Marie: a sister, her surname in the feminine form, said under the row.
    await row('sibling').locator('.wiz-first').fill('Marie');
    await expect(seg('sibling').nth(1)).toHaveAttribute('aria-pressed', 'true');
    await expect(row('sibling').locator('.wiz-gender')).toHaveValue('female');
    await expect(row('sibling').locator('.wiz-last')).toHaveValue('Ostrovidová');
    await expect(row('sibling').locator('.wiz-guess')).toHaveText('sex guessed from the given name · feminine form of the surname');

    // Karel: a son. A choice by hand ends the guessing; another name changes nothing.
    await row('child').locator('.wiz-first').fill('Karel');
    await expect(row('child').locator('.wiz-gender')).toHaveValue('male');
    await expect(row('child').locator('.wiz-guess')).toHaveText('sex guessed from the given name');
    await pickGender(row('child'), 'female');
    await expect(row('child').locator('.wiz-guess')).toBeHidden();
    await expect(row('child').locator('.wiz-last')).toHaveValue('Ostrovidová');
    await row('child').locator('.wiz-first').fill('Petr');
    await page.waitForTimeout(450);
    await expect(row('child').locator('.wiz-gender')).toHaveValue('female');

    // The partner of a man is preset as a woman: no guessing there.
    await expect(row('partner').locator('.wiz-gender')).toHaveValue('female');
    await row('partner').locator('.wiz-first').fill('Petr');
    await page.waitForTimeout(450);
    await expect(row('partner').locator('.wiz-gender')).toHaveValue('female');
    await row('partner').locator('.wiz-first').fill('Anežka');

    // One birthplace per section, the anchor's, with where it came from; × empties it for good.
    const sibPlace = wizard.locator('.wiz-place-row[data-kind="sibling"]');
    const childPlace = wizard.locator('.wiz-place-row[data-kind="child"]');
    await expect(sibPlace.locator('.wiz-place')).toHaveValue('Ostrovidov');
    await expect(sibPlace.locator('.wiz-place-from')).toHaveText(/from Tomáš/);
    await expect(childPlace.locator('.wiz-place')).toHaveValue('Ostrovidov');
    await childPlace.locator('.wiz-place-clear').click();
    await expect(childPlace.locator('.wiz-place')).toHaveValue('');
    await expect(childPlace.locator('.wiz-place-from')).toBeHidden();
    await childPlace.locator('.wiz-place').fill('Brodec');

    // Enter in the last field (the children's place) adds the family.
    await childPlace.locator('.wiz-place').focus();
    await expect(childPlace.locator('.wiz-place')).toHaveAttribute('enterkeyhint', 'done');
    await page.keyboard.press('Enter');
    await expect(wizard).toBeHidden();

    const saved = await page.evaluate(() => Object.values(window.Strom.DataManager.getData().persons)
        .map((p: { firstName: string; lastName: string; gender: string; birthPlace?: string }) =>
            `${p.firstName}|${p.lastName}|${p.gender}|${p.birthPlace ?? ''}`));
    expect(saved).toContain('Marie|Ostrovidová|female|Ostrovidov');
    expect(saved).toContain('Petr|Ostrovidová|female|Brodec');
    // The partner has no birthplace field; the anchor keeps its own.
    expect(saved).toContain('Anežka||female|');
    expect(saved).toContain('Tomáš|Ostrovid|male|Ostrovidov');
});

test('spec 178 §5: Enter moves on through the rows, a place typed over loses its note, a blank row takes no place', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const wizard = await openOstrovid(page);
    const sibPlace = wizard.locator('.wiz-place-row[data-kind="sibling"] .wiz-place');
    // Enter in the sibling's birth year goes on to the siblings' place, and from there to the child.
    await wizard.locator('.wiz-row[data-kind="sibling"] .wiz-birth').focus();
    await page.keyboard.press('Enter');
    await expect(sibPlace).toBeFocused();
    await expect(sibPlace).toHaveAttribute('enterkeyhint', 'next');
    await sibPlace.fill('Velká Lhota');
    await expect(wizard.locator('.wiz-place-row[data-kind="sibling"] .wiz-place-from')).toBeHidden();
    await page.keyboard.press('Enter');
    await expect(wizard.locator('.wiz-row[data-kind="child"] .wiz-first')).toBeFocused();
    // Only the father typed in: the place makes no sibling of the empty row.
    await wizard.locator('.wiz-row[data-kind="father"] .wiz-first').fill('Karel');
    await wizard.locator('.wiz-place-row[data-kind="child"] .wiz-place').press('Enter');
    await expect(wizard).toBeHidden();
    const names = await page.evaluate(() => Object.values(window.Strom.DataManager.getData().persons)
        .filter((p: { isPlaceholder?: boolean }) => !p.isPlaceholder)
        .map((p: { firstName: string; birthPlace?: string }) => `${p.firstName}|${p.birthPlace ?? ''}`).sort());
    expect(names).toEqual(['Hedvika|', 'Karel|', 'Tomáš|Ostrovidov']);
});

test('spec 178 §5 on a phone: two columns, the segment across the left one with 44 px cells, the place under its whole label, no sideways scroll', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const wizard = await openOstrovid(page);
    const row = wizard.locator('.wiz-row[data-kind="child"]');
    const segBox = (await row.locator('.wiz-gender-seg').boundingBox())!;
    const firstBox = (await row.locator('.wiz-first').boundingBox())!;
    expect(Math.abs(segBox.x - firstBox.x)).toBeLessThan(1);
    expect(Math.abs(segBox.width - firstBox.width)).toBeLessThan(1);
    for (const h of await row.locator('.wiz-gender-seg .segment-btn').evaluateAll(bs => bs.map(b => (b as HTMLElement).offsetHeight))) {
        expect(h).toBeGreaterThanOrEqual(44);
    }
    await expect(wizard.locator('.wiz-place-row[data-kind="child"] .wiz-place-long')).toHaveText("Children's birthplace");
    await expect(wizard.locator('.wiz-place-row[data-kind="child"] .wiz-place-short')).toBeHidden();
    const over = await wizard.evaluate(root => {
        const modal = root.querySelector('.modal') as HTMLElement;
        const out: string[] = [];
        if (modal.scrollWidth > modal.clientWidth) out.push(`modal ${modal.scrollWidth} > ${modal.clientWidth}`);
        const right = modal.getBoundingClientRect().right;
        for (const el of modal.querySelectorAll<HTMLElement>('.wiz-row > *, .wiz-place-row > *')) {
            if (el.offsetParent && el.getBoundingClientRect().right > right + 1) out.push(el.className);
        }
        return out;
    });
    expect(over).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test.describe('German UI on a desktop', () => {
    test.use({ locale: 'de-DE' });

    test('the wizard rows fit: "Geburtsname", the sex segment and the date examples are not cut, the × stays inside the row', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await openApp(page);
        await seedTree(page, {
            max: { firstName: 'Maximilian Alexander', lastName: 'Dvořáček-Hohenstein', gender: 'male' },
        }, 'Dvořáček');
        await page.evaluate(() => window.Strom.UI.showFamilyWizard('max' as never));
        const wizard = page.locator('#family-wizard-modal');
        await expect(wizard).toBeVisible();
        await expect(wizard.locator('.wiz-row[data-kind="mother"] .wiz-last')).toHaveAttribute('placeholder', 'Geburtsname');
        await expect(wizard.locator('.wiz-row[data-kind="child"] .wiz-gender-seg .segment-btn')).toHaveText(['M', 'W', '?']);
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
            // The sex's narrow segment (M | W | ?) shows whole.
            for (const el of root.querySelectorAll<HTMLElement>('.wiz-row .wiz-gender-seg .segment-btn')) {
                if (!el.offsetParent) continue;
                if (el.scrollWidth > el.clientWidth + 0.5) out.push(`sex ${el.textContent}`);
            }
            const modal = root.querySelector('.modal') as HTMLElement;
            if (modal.scrollWidth > modal.clientWidth) out.push('modal scrolls sideways');
            for (const row of root.querySelectorAll<HTMLElement>('.wiz-row, .wiz-place-row')) {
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
