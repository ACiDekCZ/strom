import { test, expect } from '@playwright/test';
import { openApp, createFirstPerson, cardAction, personModal, addRelation } from './helpers.js';

/**
 * Research fields (sources, attachments, reference number) are off by default
 * (other forms of the name are a link in the name's group since spec 178 §18): most people writing down their family never touch them, and a
 * wall of fields is its own kind of unusable.
 */
const ADVANCED = ['#person-sources-section', '#attachments-section', '#refn-group',
    '#question-group', '#emails-group'];

test('a plain person form does not open with an archive of fields', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak', { birthDate: '1880' });
    await cardAction(page, 'Jan', 'edit');
    const modal = personModal(page);

    for (const sel of ADVANCED) {
        await expect(modal.locator(sel), sel).toBeHidden();
    }
    // What everyone needs is still right there — editing shows the whole
    // record, no "More details" to hunt behind. (This used to depend on a
    // hand-written list of "fields that count as extended data" — miss one and
    // its value was invisible until you expanded by hand, which happened twice.)
    await expect(modal.locator('#expand-details'), 'no expander when editing').toBeHidden();
    await expect(modal.locator('#input-deathdate')).toBeVisible();
    await expect(modal.locator('#input-notes')).toBeVisible();
    await expect(modal.locator('#events-section')).toBeVisible();
    await expect(modal.locator('#btn-add-event')).toBeVisible();
    // A short hint is quicker to read than to open: the date formats stay put,
    // with no "?" toggle (field-hints.spec.ts covers the long ones).
    const dateHint = modal.locator('[data-i18n="personModal.dateHint"]');
    await expect(dateHint, 'the short date hint is shown in place').toBeVisible();
    await expect(dateHint.locator('.hint-toggle')).toHaveCount(0);
});

test('turning research fields on brings them back', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak', { birthDate: '1880' });
    await page.evaluate(() => window.Strom.UI.toggleAdvancedFields(true));

    await cardAction(page, 'Jan', 'edit');
    const modal = personModal(page);
    for (const sel of ADVANCED) {
        await expect(modal.locator(sel), sel).toBeVisible();
    }
});

test('a field that already has something in it is never hidden', async ({ page }) => {
    // The whole danger of a switch like this: hiding data the user has already
    // entered, so it silently disappears from their tree.
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak', { birthDate: '1880' });
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        dm.updatePerson(dm.getAllPersons()[0].id, {
            refn: 'box 12/1880', nameVariants: ['Fischek'], question: 'Kdo byli rodiče?',
        });
    });
    // Research fields are OFF...
    await page.evaluate(() => window.Strom.UI.toggleAdvancedFields(false));

    await cardAction(page, 'Jan', 'edit');
    const modal = personModal(page);
    // ...but these two have values, so they show anyway.
    await expect(modal.locator('#refn-group')).toBeVisible();
    await expect(modal.locator('#input-refn')).toHaveValue('box 12/1880');
    await expect(modal.locator('#name-forms')).toBeVisible();
    await expect(modal.locator('#name-forms-rows .name-form-value')).toHaveValue('Fischek');
    await expect(modal.locator('#question-group')).toBeVisible();
    // The empty ones stay out of the way.
    await expect(modal.locator('#person-sources-section')).toBeHidden();
});

test('adding a person starts from the short form', async ({ page }) => {
    // With research fields ON and the extended section expanded — so the
    // assertion is about the add-mode form itself, not about everything
    // happening to be inside a collapsed section.
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak', { birthDate: '1880' });
    await page.evaluate(() => window.Strom.UI.toggleAdvancedFields(true));
    await page.evaluate(() => window.Strom.UI.showAddPersonModal());
    const modal = personModal(page);
    // The short form first: everything extended sits behind the expander.
    for (const sel of ADVANCED) {
        await expect(modal.locator(sel), sel).toBeHidden();
    }
    const expander = modal.locator('#expand-details');
    if (await expander.isVisible()) await expander.click();
    // Expanded: the research FIELDS are available (the setting is on)…
    await expect(modal.locator('#input-deathdate')).toBeVisible();
    await expect(modal.locator('#refn-group')).toBeVisible();
    // …but sections that attach to a stored person (citations, attachments)
    // stay out of an ADD form — the person does not exist yet.
    await expect(modal.locator('#person-sources-section')).toBeHidden();
    await expect(modal.locator('#attachments-section')).toBeHidden();
});

test('without advanced fields only the quiet "+ source" is where a source can be cited, not the sections', async ({ page }) => {
    // Sources sit in three places: the person, a marriage, and an event. The
    // same rule in each: the whole section with advanced fields, else a link (B099).
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak', { birthDate: '1880' });
    await addRelation(page, 'Jan', 'partner', 'Marie', 'Novakova', 'female');
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        dm.addLifeEvent(dm.getAllPersons()[0].id, { type: 'baptism', date: '1880' });
    });

    // Relationships panel: the link among the marriage's links.
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        window.Strom.UI.showRelationshipsPanel(dm.getAllPersons()[0].id);
    });
    await expect(page.locator('#relationships-modal')).toHaveClass(/active/);
    await expect(page.locator('.partnership-citations')).toBeHidden();
    await expect(page.locator('.pg-add-source')).toHaveText('+ source');
    await page.keyboard.press('Escape');

    // Event editor: the same link, no heading.
    await cardAction(page, 'Jan', 'edit');
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        window.Strom.UI.showEditEventModal(dm.getAllPersons()[0].events![0].id);
    });
    await expect(page.locator('#event-sources-section label')).toBeHidden();
    await expect(page.locator('#btn-cite-event')).toHaveText('+ source');
});

test('a marriage that already cites a source keeps showing it', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak', { birthDate: '1880' });
    await addRelation(page, 'Jan', 'partner', 'Marie', 'Novakova', 'female');
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const src = dm.addSource({ title: 'Parish register' });
        const union = Object.values(dm.getData().partnerships)[0] as { id: string };
        dm.citePartnership(union.id, src.id);
    });

    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        window.Strom.UI.showRelationshipsPanel(dm.getAllPersons()[0].id);
    });
    await expect(page.locator('.partnership-citations')).toBeVisible();
    await expect(page.locator('.partnership-citations')).toContainText('Parish register');
});
