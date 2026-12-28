import { test, expect, Page } from '@playwright/test';
import { NEW_HEAD, poll } from './research-bridge.js';
import {
    Version, setupConflict, openKnows, openEdit, cardOf, side, tag, panel, choice, janBirth, decideSide, decidePanel, answerConfirm,
} from './research-conflict.js';

/**
 * A conflict decided in two steps as paired here (spec 174 U4 §1, §2, §4):
 * a side chosen (nothing asked yet), an optional reason, then Send. A child's
 * parents (FAMC) by their names, a person deleted on one side (PERSON) only
 * once confirmed, a value, the panel by the edit form's field, and the reason
 * kept while the card is drawn again. Invented data only: Jan's other
 * parents in the research, Hostivít and Vojslava Brabcoun.
 */

const BRABCOUN = (withJan: boolean): string[] => [
    '0 @P0004@ INDI', '1 NAME Hostivít /Brabcoun/', '1 SEX M', '1 REFN P0004', '2 TYPE strom-research', '1 FAMS @F0002@',
    '0 @P0005@ INDI', '1 NAME Vojslava /Brabcounová/', '1 SEX F', '1 REFN P0005', '2 TYPE strom-research', '1 FAMS @F0002@',
    '0 @F0002@ FAM', '1 HUSB @P0004@', '1 WIFE @P0005@', ...(withJan ? ['1 CHIL @P0003@'] : []),
];

/** Jan's parents: the app's Josef and Anna (F0001), the research's Hostivít and Vojslava (F0002). */
const FAMC = [
    '1 _STROM_CONFLICT X0016', '2 TYPE FAMC', '2 STAT open', '2 _STROM_TAKE Y', '2 _STROM_CHILD @P0003@',
    '2 VAL Josef Fíšek + Anna Svobodová', '3 _STROM_SIDE user', '3 _STROM_FAM @F0001@', '3 _STROM_PARENT @P0001@', '3 _STROM_PARENT @P0002@',
    '2 VAL Hostivít Brabcoun + Vojslava Brabcounová', '3 _STROM_SIDE research', '3 _STROM_FAM @F0002@', '3 _STROM_PARENT @P0004@', '3 _STROM_PARENT @P0005@',
];

/** Jan edited in the app, deleted in the research. */
const PERSON = [
    '1 _STROM_CONFLICT X0017', '2 TYPE PERSON', '2 STAT open', '2 _STROM_TAKE Y',
    '2 VAL upraven v aplikaci', '3 _STROM_SIDE user', '3 _STROM_EFFECT keep',
    '2 VAL smazán ve výzkumu', '3 _STROM_SIDE research', '3 _STROM_EFFECT remove',
];

const PARENTS: Version = { records: BRABCOUN(false), janConflicts: FAMC, noBirthConflict: true };
const DELETED: Version = { janConflicts: PERSON, noBirthConflict: true };

const janParents = (page: Page) => page.evaluate(() => {
    const dm = window.Strom.DataManager;
    const jan = dm.getAllPersons().find(p => p.firstName === 'Jan')!;
    return jan.parentIds.map(id => dm.getPerson(id)!.firstName).sort();
});

test.describe('a conflict decided in two steps', () => {
    test.use({ locale: 'en-US', viewport: { width: 1280, height: 900 } });

    test('a value: nothing chosen, Send off; a side chosen asks nothing; Send decides it', async ({ page }) => {
        const { decide } = await setupConflict(page);
        await openKnows(page);
        const c = cardOf(page);
        const send = c.locator('[data-send]');
        await expect(send).toBeDisabled();
        await side(page, 'research').locator('.prc-choice').check();
        await expect(send).toBeEnabled();
        // Changed the mind: the other side, still nothing asked.
        await side(page, 'user').locator('.prc-choice').check();
        await expect(side(page, 'research').locator('.prc-choice')).not.toBeChecked();
        expect(decide.asks).toEqual([]);
        await expect(c).toHaveAttribute('data-state', 'open');
        decide.replies.push({ status: 200, body: { decided: 'X0007', take: 'user', head: NEW_HEAD }, then: { head: NEW_HEAD, janState: 'decided' } });
        await send.click();
        await expect(c).toHaveAttribute('data-state', 'kept');
        expect(decide.asks).toEqual([{ id: 'X0007', body: { take: 'user' } }]);
        expect(await janBirth(page)).toBe('1865');
    });

    test('a child\'s parents (FAMC): by the parents\' names; Take previews the move; Keep with a reason sends it', async ({ page }) => {
        const { decide } = await setupConflict(page, { opened: PARENTS });
        await openKnows(page);
        const c = cardOf(page, 'X0016');
        await expect(c).toBeVisible();
        await expect(side(page, 'user', 'X0016').locator('.prc-pick')).toHaveText('Keep the parents from the app');
        await expect(side(page, 'research', 'X0016').locator('.prc-pick')).toHaveText("Take the research's parents");
        await expect(side(page, 'user', 'X0016').locator('.prc-value')).toContainText('Josef');
        await expect(side(page, 'research', 'X0016').locator('.prc-value')).toContainText('Hostivít');
        await expect(c.locator('[data-send]')).toBeDisabled();
        await expect(c.locator('.prc-move')).toHaveCount(0);
        // Take chosen: where the child moves, nothing asked yet.
        await side(page, 'research', 'X0016').locator('.prc-choice').check();
        await expect(c.locator('.prc-move')).toBeVisible();
        await expect(c.locator('.prc-move-line')).toContainText('Jan');
        expect(decide.asks).toEqual([]);
        decide.replies.push({ status: 200, body: { decided: 'X0016', take: 'user', head: NEW_HEAD }, then: { ...PARENTS, head: NEW_HEAD, janConflicts: [] } });
        await decideSide(page, 'user', { id: 'X0016', reason: 'The baptism register names Josef and Anna' });
        await expect(c).toHaveAttribute('data-state', 'kept');
        expect(decide.asks).toEqual([{ id: 'X0016', body: { take: 'user', reasoning: 'The baptism register names Josef and Anna' } }]);
        expect(await janParents(page)).toEqual(['Anna', 'Josef']);
    });

    test('a child\'s parents (FAMC): decided and loaded, the research sends it without its sides — the card still says it, then folds', async ({ page }) => {
        const { decide } = await setupConflict(page, { opened: PARENTS });
        await openKnows(page);
        const c = cardOf(page, 'X0016');
        const decided = ['1 _STROM_CONFLICT X0016', '2 TYPE FAMC', '2 STAT decided',
            '2 VAL Josef Fíšek + Anna Svobodová', '2 VAL Hostivít Brabcoun + Vojslava Brabcounová', '2 DECI Josef Fíšek + Anna Svobodová'];
        decide.replies.push({ status: 200, body: { decided: 'X0016', take: 'user', head: NEW_HEAD }, then: { ...PARENTS, head: NEW_HEAD, janConflicts: decided } });
        await decideSide(page, 'user', 'X0016');
        await expect.poll(() => page.evaluate(() => window.Strom.DataManager.getAllPersons().find(p => p.firstName === 'Jan')!
            .research?.conflicts?.find(x => x.id === 'X0016')?.status)).toBe('decided');
        // Loaded: the confirmation is on the card for its while (6 s), then the decided row alone.
        await page.waitForTimeout(1000);
        await expect(c).toHaveAttribute('data-state', 'kept');
        await expect(c).toContainText('Josef');
        await expect(c).toHaveCount(0, { timeout: 15_000 });
    });

    test('a child\'s parents (FAMC): Take loads the research\'s version — the child under its parents', async ({ page }) => {
        const { decide } = await setupConflict(page, { opened: PARENTS });
        await openKnows(page);
        expect(await janParents(page)).toEqual(['Anna', 'Josef']);
        decide.replies.push({ status: 200, body: { decided: 'X0016', take: 'research', head: NEW_HEAD },
            then: { head: NEW_HEAD, records: BRABCOUN(true), janFamily: 'F0002', noBirthConflict: true } });
        await decideSide(page, 'research', 'X0016');
        // More than the decided value may come with it: then the Load dialog, loaded from there.
        const load = page.locator('#research-load-modal');
        await expect.poll(async () => await load.isVisible() || (await janParents(page)).includes('Hostivít')).toBe(true);
        if (await load.isVisible()) await load.locator('.modal-footer button.btn-primary, .modal-footer button.primary').first().click();
        await expect.poll(() => janParents(page)).toEqual(['Hostivít', 'Vojslava']);
        expect(decide.asks).toEqual([{ id: 'X0016', body: { take: 'research' } }]);
    });

    test('a person deleted in the research (PERSON): Delete asks first — back sends nothing; confirmed, the research is told confirm: remove', async ({ page }) => {
        const { decide } = await setupConflict(page, { opened: DELETED });
        await openKnows(page);
        const c = cardOf(page, 'X0017');
        await expect(side(page, 'user', 'X0017').locator('.prc-side-label')).toHaveText('Edited');
        await expect(side(page, 'research', 'X0017').locator('.prc-side-label')).toHaveText('Deleted');
        await expect(side(page, 'user', 'X0017').locator('.prc-pick')).toHaveText('Keep the person in the tree');
        await expect(side(page, 'research', 'X0017').locator('.prc-pick')).toHaveText('Delete the person');
        // Back: nothing goes, the choice stays.
        await decideSide(page, 'research', { id: 'X0017', confirm: false });
        expect(decide.asks).toEqual([]);
        await expect(c).toHaveAttribute('data-state', 'open');
        await expect(side(page, 'research', 'X0017').locator('.prc-choice')).toBeChecked();
        // Confirmed: deleted with the research told so.
        let release!: () => void;
        decide.hold = new Promise<void>(r => { release = r; });
        decide.replies.push({ status: 409, body: { code: 'conflict.busy' } });
        await c.locator('[data-send]').click();
        const dialog = page.locator('#confirmation-modal');
        await expect(dialog.locator('#confirm-message')).toContainText('Jan');
        await expect(dialog.locator('#confirm-ok-btn')).toHaveText('Delete the person');
        await answerConfirm(page, true);
        await expect.poll(() => decide.asks).toEqual([{ id: 'X0017', body: { take: 'research', confirm: 'remove' } }]);
        release();
        await expect(c).toHaveAttribute('data-state', 'error');
        // Keeping the person asks nothing more than the decision.
        decide.replies.push({ status: 200, body: { decided: 'X0017', take: 'user', head: NEW_HEAD }, then: { head: NEW_HEAD, noBirthConflict: true } });
        await decideSide(page, 'user', 'X0017');
        await expect(dialog).toBeHidden();
        await expect.poll(() => decide.asks.length).toBe(2);
        expect(decide.asks[1]).toEqual({ id: 'X0017', body: { take: 'user' } });
    });

    test('the panel by the edit form\'s field: a choice, the reason, then Send', async ({ page }) => {
        const { decide } = await setupConflict(page);
        await openEdit(page);
        await tag(page).click();
        const p = panel(page);
        await expect(p).toBeVisible();
        const send = p.locator('[data-send]');
        await expect(send).toBeDisabled();
        await choice(page, 'user').check();
        await expect(send).toBeEnabled();
        expect(decide.asks).toEqual([]);
        decide.replies.push({ status: 200, body: { decided: 'X0007', take: 'user', head: NEW_HEAD }, then: { head: NEW_HEAD, janState: 'decided' } });
        await decidePanel(page, 'user', { reason: 'Kept as in the family bible' });
        await expect(p).toHaveCount(0);
        expect(decide.asks).toEqual([{ id: 'X0007', body: { take: 'user', reasoning: 'Kept as in the family bible' } }]);
    });

    test('the reason and the choice stay while the card is drawn again (the research polled meanwhile)', async ({ page }) => {
        const { decide } = await setupConflict(page);
        await openKnows(page);
        const c = cardOf(page);
        await side(page, 'research').locator('.prc-choice').check();
        const reason = c.locator('textarea[data-reason]');
        const typed = 'Register entry 41 checked twice; the baptism date is the right one for this child.' + ' Checked.'.repeat(9);
        await reason.fill(typed);
        await expect(c.locator('.prc-count')).toHaveText(`${typed.length} / 200`);
        await c.evaluate(el => { (el as HTMLElement & { __mark?: boolean }).__mark = true; });
        await poll(page);
        await page.evaluate(() => window.Strom.UI.refreshResearchConflictCards());
        // Drawn anew (a new node), the side and the reason as they were, the keyboard in the reason.
        await expect.poll(() => c.evaluate(el => !!(el as HTMLElement & { __mark?: boolean }).__mark)).toBe(false);
        await expect(side(page, 'research').locator('.prc-choice')).toBeChecked();
        await expect(reason).toHaveValue(typed);
        await expect(c.locator('.prc-count')).toHaveText(`${typed.length} / 200`);
        await expect(reason).toBeFocused();
        decide.replies.push({ status: 200, body: { decided: 'X0007', take: 'research', head: NEW_HEAD },
            then: { head: NEW_HEAD, janBirth: '3 FEB 1865', janState: 'decided', janDecision: '3 FEB 1865 (S0001)' } });
        await c.locator('[data-send]').click();
        await expect.poll(() => decide.asks).toEqual([{ id: 'X0007', body: { take: 'research', reasoning: typed } }]);
    });
});
