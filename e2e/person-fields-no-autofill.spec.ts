import { test, expect, Page, Locator } from '@playwright/test';
import { openApp, cardAction, seedTree, seedSetting } from './helpers.js';

/**
 * The fields of a person are no contact of the user's own: Chrome must not
 * offer its saved addresses ("Manage addresses…") under the given name of a
 * new child. autocomplete="off" does not stop it on a field it takes for a
 * name or an address; an autocomplete token it does not know does, and the
 * password managers' ignore marks keep those away. Every text field of the
 * dialogs Add parent / partner / child / sibling, the person editor (with
 * another form of the name), the event editor, the Relationships dialog and
 * the Add family wizard carries them (src/ui/no-autofill.ts).
 * Invented family (Ostrovid, Velhorn).
 */

const TEXT_FIELDS = 'input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="tel"], textarea';

async function seed(page: Page): Promise<void> {
    await page.setViewportSize({ width: 1440, height: 900 });
    await seedSetting(page, 'language', 'en');
    await openApp(page);
    await seedTree(page, {
        lumir: { firstName: 'Lumír', lastName: 'Ostrovid', gender: 'male', partners: ['radoslava'] },
        radoslava: { firstName: 'Radoslava', lastName: 'Velhornová', gender: 'female', partners: ['lumir'] },
        zbyhnev: { firstName: 'Zbyhněv', lastName: 'Ostrovid', gender: 'male', parents: ['lumir', 'radoslava'] },
    }, 'Ostrovid', 'zbyhnev');
}

/** The text fields under `root` without the marks: "#id" or ".class" of each (empty = all marked). */
async function unmarked(root: Locator): Promise<string[]> {
    return root.evaluate((el, sel) => [...el.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(sel)]
        .filter(f => f.getAttribute('autocomplete') !== 'strom-person' || !f.hasAttribute('data-1p-ignore')
            || f.getAttribute('data-lpignore') !== 'true' || f.getAttribute('data-form-type') !== 'other')
        .map(f => f.id ? `#${f.id}` : `.${f.className}`), TEXT_FIELDS);
}

async function fieldCount(root: Locator): Promise<number> {
    return root.evaluate((el, sel) => el.querySelectorAll(sel).length, TEXT_FIELDS);
}

test('Add parent / partner / child / sibling: every field of the new person is kept from the browser\'s autofill', async ({ page }) => {
    await seed(page);
    const rel = page.locator('#relation-modal');
    for (const action of ['parent', 'partner', 'child', 'sibling']) {
        await cardAction(page, 'Lumír', action);
        await expect(rel).toBeVisible();
        // Given name, surname, dates and places at least (and the link picker's search).
        expect(await fieldCount(rel)).toBeGreaterThanOrEqual(6);
        expect(await unmarked(rel), action).toEqual([]);
        await expect(rel.locator('#rel-firstname')).toHaveAttribute('autocomplete', 'strom-person');
        await expect(rel.locator('#rel-birthplace')).toHaveAttribute('autocomplete', 'strom-person');
        // The app's own list of places still belongs to the place field.
        await expect(rel.locator('#rel-birthplace')).toHaveAttribute('list', 'places-datalist');
        await page.keyboard.press('Escape');
        await expect(rel).toBeHidden();
    }
});

test('person editor, another form of the name, the event editor and Relationships: all fields marked', async ({ page }) => {
    await seed(page);
    await cardAction(page, 'Zbyhněv', 'edit');
    const modal = page.locator('#person-modal');
    await expect(modal).toBeVisible();
    // A form of the name added after the dialog opened is marked as it is made.
    await modal.locator('#name-forms-more').click();
    await expect(modal.locator('#name-forms-rows .name-form-value')).toHaveCount(1);
    expect(await fieldCount(modal)).toBeGreaterThanOrEqual(10);
    expect(await unmarked(modal)).toEqual([]);
    for (const id of ['#input-firstname', '#input-lastname', '#input-birthdate', '#input-birthplace', '#input-residence']) {
        await expect(modal.locator(id)).toHaveAttribute('autocomplete', 'strom-person');
    }

    await page.evaluate(() => window.Strom.UI.showAddEventModal());
    const ev = page.locator('#event-editor-modal');
    await expect(ev).toBeVisible();
    expect(await unmarked(ev)).toEqual([]);
    await expect(ev.locator('#input-event-place')).toHaveAttribute('autocomplete', 'strom-person');

    await page.evaluate(() => window.Strom.UI.showRelationshipsPanel('lumir' as never));
    const panel = page.locator('#relationships-modal');
    await expect(panel).toBeVisible();
    await expect(panel.locator('.partnership-start-place').first()).toBeAttached();
    expect(await unmarked(panel)).toEqual([]);
});

test('Add family wizard: names, years and places of every row marked, a row added later too', async ({ page }) => {
    await seed(page);
    await cardAction(page, 'Zbyhněv', 'add-family');
    const wizard = page.locator('#family-wizard-modal');
    await expect(wizard).toBeVisible();
    await expect(wizard.locator('.wiz-first').first()).toBeVisible();
    expect(await unmarked(wizard)).toEqual([]);
    await expect(wizard.locator('#wiz-place-children')).toHaveAttribute('autocomplete', 'strom-person');
    const kids = wizard.locator('.wiz-row[data-kind="child"]');
    const before = await kids.count();
    await wizard.locator('button.wiz-add[onclick*="child"]').click();
    await expect(kids).toHaveCount(before + 1);
    expect(await unmarked(wizard)).toEqual([]);
});
