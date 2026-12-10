import { test, expect, Page } from '@playwright/test';
import { openApp, createFirstPerson, card, cardAction, pickGender } from './helpers.js';

async function addRelation(
    page: Page,
    fromName: string,
    action: 'parent' | 'partner' | 'child' | 'sibling',
    firstName: string,
    lastName: string,
    gender?: 'male' | 'female'
): Promise<void> {
    await cardAction(page, fromName, action);
    const modal = page.locator('#relation-modal');
    await expect(modal).toBeVisible();
    await modal.locator('#rel-firstname').fill(firstName);
    await modal.locator('#rel-lastname').fill(lastName);
    if (gender === 'female') {
        await pickGender(modal, 'female');
    }
    await modal.locator('#rel-submit-btn').click();
    await expect(modal).toBeHidden();
}

test('add partner, child and parent via the context menu; cards render', { tag: '@smoke' }, async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');

    await addRelation(page, 'Jan', 'partner', 'Marie', 'Novak', 'female');
    await expect(card(page, 'Marie')).toBeVisible();

    await addRelation(page, 'Jan', 'child', 'Petr', 'Novak');
    await expect(card(page, 'Petr')).toBeVisible();

    await addRelation(page, 'Jan', 'parent', 'Josef', 'Novak');
    await expect(card(page, 'Josef')).toBeVisible();

    // Four cards on the canvas: Josef came alone; the "?" for Jan's other parent
    // is in the data but has no card, Jan hangs below Josef (T11).
    await expect(page.locator('.person-card')).toHaveCount(4);
});

test('add-relation birth date is a flex-date: "~1930" saves, renders and round-trips', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');

    // Add a child with an approximate birth date through the relation modal.
    await cardAction(page, 'Jan', 'child');
    const modal = page.locator('#relation-modal');
    await expect(modal).toBeVisible();
    const birth = modal.locator('#rel-birthdate');
    // It must be the flexible text input, not the OS date picker.
    await expect(birth).toHaveAttribute('type', 'text');
    await expect(birth).toHaveClass(/flex-date/);
    await modal.locator('#rel-firstname').fill('Petr');
    await modal.locator('#rel-lastname').fill('Novak');
    await birth.fill('~1930');
    await modal.locator('#rel-submit-btn').click();
    await expect(modal).toBeHidden();

    // Renders on the card meta in words ("* c. 1930", spec 178 §17).
    const petr = card(page, 'Petr');
    await expect(petr).toBeVisible();
    await expect(petr.locator('.birth-date')).toContainText('c. 1930');

    // Round-trips: the person modal shows the same flex value on edit.
    await cardAction(page, 'Petr', 'edit');
    const pm = page.locator('#person-modal');
    await expect(pm).toBeVisible();
    await expect(pm.locator('#input-birthdate')).toHaveValue('~1930');
});

test('add-relation birth date rejects an unparseable value', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');

    await cardAction(page, 'Jan', 'child');
    const modal = page.locator('#relation-modal');
    await expect(modal).toBeVisible();
    await modal.locator('#rel-firstname').fill('Petr');
    const birth = modal.locator('#rel-birthdate');
    await birth.fill('not a date');
    // Live validation (after a pause in typing) flags the field, exactly like the person modal.
    await expect(birth).toHaveClass(/invalid/);
    await expect(birth).toHaveAttribute('aria-invalid', 'true');
    await modal.locator('#rel-submit-btn').click();
    // Save is blocked without a window (spec 178 §11): the field has the focus, its sentence under it.
    await expect(page.locator('#confirmation-modal')).toBeHidden();
    await expect(birth).toBeFocused();
    await expect(modal.locator('.date-error')).toContainText("The date can't be read");
    // The relation modal stays open and no child card was created.
    await expect(modal).toBeVisible();
    await expect(card(page, 'Petr')).toHaveCount(0);
});

test('reassign moves a wrongly-linked child to the right parent without retyping', async ({ page }) => {
    await openApp(page);
    // openApp returns once the tree is read; the startup still sets its focus
    // before the first render (html.app-booting until then). On a loaded
    // machine that came after the focus set below and moved it to the first
    // person: wait for the first render.
    await expect(page.locator('html')).not.toHaveClass(/app-booting/);
    // Two men + a child linked to the WRONG one (with a 'step' type to keep).
    await page.evaluate(async () => {
        const DM = window.Strom.DataManager;
        const right = DM.createPerson({ firstName: 'Spravny', lastName: 'Otec', gender: 'male' });
        const wrong = DM.createPerson({ firstName: 'Spatny', lastName: 'Otec', gender: 'male' });
        const kid = DM.createPerson({ firstName: 'Dite', lastName: 'Otec', gender: 'male' });
        DM.addParentChild(wrong.id, kid.id);
        DM.setParentRelType(kid.id, wrong.id, 'step');
        window.Strom.TreeRenderer.restoreFromSession();
        window.Strom.TreeRenderer.setFocus(kid.id, false);
    });
    await expect(card(page, 'Dite')).toBeVisible();

    // Open the child's relationships panel and reassign the wrong parent.
    await page.evaluate(() => {
        const kid = window.Strom.DataManager.getAllPersons().find((p) => p.firstName === 'Dite');
        window.Strom.UI.showRelationshipsPanel(kid.id, false);
    });
    const panel = page.locator('#relationships-modal');
    await expect(panel).toBeVisible();
    await panel.locator('.rel-reassign-btn').first().click();

    const reassign = page.locator('#reassign-modal');
    await expect(reassign).toBeVisible();
    await expect(reassign).toContainText('Dite');
    await reassign.locator('.person-picker-input').fill('Spravny');
    await reassign.locator('.person-picker-item').first().click();
    await expect(reassign).toBeHidden();

    // The link moved, nothing was retyped, and the 'step' type survived.
    const state = await page.evaluate(() => {
        const DM = window.Strom.DataManager;
        const kid = DM.getAllPersons().find((p) => p.firstName === 'Dite');
        const right = DM.getAllPersons().find((p) => p.firstName === 'Spravny');
        const wrong = DM.getAllPersons().find((p) => p.firstName === 'Spatny');
        return {
            parents: kid.parentIds,
            rightId: right.id,
            wrongChildren: wrong.childIds.length,
            relType: kid.parentRelTypes?.[right.id],
        };
    });
    expect(state.parents).toEqual([state.rightId]);
    expect(state.wrongChildren).toBe(0);
    expect(state.relType).toBe('step');
});
