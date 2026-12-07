import { test, expect, Page } from '@playwright/test';
import { HERE_CODE, NEW_HEAD } from './research-bridge.js';
import { setupConflict, openKnows, janBirth, DECIDE_FEATURES, Version } from './research-conflict.js';

/**
 * A conflict of the sources decided in the app (spec 177): the research's claims as choices in its order,
 * "Another conclusion" in own words, the reason needed (said under its field), Cancel and Send — the claim
 * by its order with their count and its words as shown; "Holds" after; the research's answers (the claims
 * changed meanwhile, the pairing gone); an older research keeps today's table; a second conflict folded
 * with "Decide"; the person's page leads to the card. Invented data only.
 */

test.use({ locale: 'en-US' });
test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 1440, height: 900 }); });

const CLAIMS_FEATURES = [...DECIDE_FEATURES, 'decide.claims'];
const SOURCES: Version = { sources: true };

const claimsCard = (page: Page, id = 'X0007') => page.locator(`#person-research-modal [data-claims-card="${id}"]`);
const claim = (page: Page, n: number | 'other', id = 'X0007') => claimsCard(page, id).locator(`input[data-claim="${n}"]`);
const send = (page: Page, id = 'X0007') => claimsCard(page, id).locator('[data-send]');
const reason = (page: Page, id = 'X0007') => claimsCard(page, id).locator('textarea[data-reason]');
const own = (page: Page, id = 'X0007') => claimsCard(page, id).locator('textarea[data-own]');
const DECIDED_200 = (claimNo: number | null, resolution: string) => ({
    status: 200,
    body: { decided: 'X0007', resolution, ...(claimNo ? { claim: claimNo } : {}), head: NEW_HEAD },
    then: { head: NEW_HEAD, janState: 'decided' as const, sources: true, janDecision: resolution },
});

test.describe('the card of a conflict of the sources', () => {
    test('open by itself: the claims as choices, Send on once one is chosen, the reason said missing, then "Holds"', async ({ page }) => {
        const { decide } = await setupConflict(page, { opened: SOURCES, serving: SOURCES, features: CLAIMS_FEATURES });
        await openKnows(page);
        const c = claimsCard(page);
        await expect(c).toHaveAttribute('data-state', 'open');
        await expect(c.locator('.prs-lead')).toHaveText('The sources disagree here. Pick the claim that holds, or write a conclusion.');
        await expect(c.locator('input[data-claim]')).toHaveCount(3);
        await expect(c.locator('table')).toHaveCount(0);
        await expect(c.locator('.prs-claim').first().locator('.prs-src')).toHaveText('Oddací matrika Čáslav');
        await expect(c.locator('.prs-claim').nth(1).locator('.prs-nosource')).toBeVisible();
        await expect(send(page)).toBeDisabled();
        await expect(c.locator('[data-claims-cancel]')).toHaveCount(0);
        // Send and the bridge's actions carry no mark (spec: the bridge, no terminal).
        await expect(send(page).locator('.research-open-mark')).toHaveCount(0);

        await claim(page, 1).check();
        await expect(send(page)).toBeEnabled();
        await expect(c.locator('.prs-claim').first()).toHaveClass(/is-selected/);
        await expect(c.locator('[data-claims-cancel]')).toBeVisible();
        await send(page).click();
        await expect(c.locator('.prs-field-error')).toHaveText('A reason is needed.');
        await expect(reason(page)).toHaveAttribute('aria-invalid', 'true');
        await expect(reason(page)).toBeFocused();
        expect(decide.asks).toEqual([]);

        await reason(page).fill('The register is nearer to the birth');
        await expect(c.locator('.prs-field-error')).toHaveCount(0);
        decide.replies.push(DECIDED_200(1, '3 FEB 1865'));
        await send(page).click();
        await expect(c).toHaveAttribute('data-state', 'claimed');
        await expect(c.locator('.prc-decided .prc-valid')).toBeVisible();
        await expect(c.locator('.prc-decided')).toContainText('The register is nearer to the birth');
        expect(decide.asks).toEqual([{ id: 'X0007', body: { claim: 1, claims: 2, was: '3 FEB 1865', reasoning: 'The register is nearer to the birth' } }]);
        // The person's value stays as it was (the research writes the conclusion, the tree is not edited).
        expect(await janBirth(page)).toBe('1865');
    });

    test('Another conclusion: its words needed, then sent as the resolution with the count of the claims', async ({ page }) => {
        const { decide } = await setupConflict(page, { opened: SOURCES, serving: SOURCES, features: CLAIMS_FEATURES });
        await openKnows(page);
        await expect(own(page)).toBeHidden();
        await claim(page, 'other').check();
        await expect(own(page)).toBeVisible();
        await reason(page).fill('Two registers, neither sure');
        await send(page).click();
        await expect(claimsCard(page).locator('.prs-other .prs-field-error')).toBeVisible();
        await expect(own(page)).toBeFocused();
        expect(decide.asks).toEqual([]);
        await own(page).fill('about 1865');
        decide.replies.push(DECIDED_200(null, 'about 1865'));
        await send(page).click();
        await expect(claimsCard(page)).toHaveAttribute('data-state', 'claimed');
        await expect(claimsCard(page).locator('.prc-decided .prc-value')).toHaveText('about 1865');
        expect(decide.asks).toEqual([{ id: 'X0007', body: { resolution: 'about 1865', reasoning: 'Two registers, neither sure', claims: 2 } }]);
    });

    test('Cancel: the choice and the words go, nothing is sent', async ({ page }) => {
        const { decide } = await setupConflict(page, { opened: SOURCES, serving: SOURCES, features: CLAIMS_FEATURES });
        await openKnows(page);
        await claim(page, 2).check();
        await reason(page).fill('x');
        await claimsCard(page).locator('[data-claims-cancel]').click();
        await expect(claim(page, 2)).not.toBeChecked();
        await expect(reason(page)).toHaveValue('');
        await expect(send(page)).toBeDisabled();
        expect(decide.asks).toEqual([]);
    });

    test('409 the claims changed meanwhile: chosen again from the claims now, the reason kept', async ({ page }) => {
        const { decide } = await setupConflict(page, { opened: SOURCES, serving: SOURCES, features: CLAIMS_FEATURES });
        await openKnows(page);
        await claim(page, 2).check();
        await reason(page).fill('Kept words');
        decide.replies.push({ status: 409, body: { code: 'conflict.changed', error: 'The claims changed.', claims: [
            { value: '3 FEB 1865', source: 'S0001' }, { value: '1865' }, { value: '1866', source: 'S0042' },
        ] } });
        await send(page).click();
        const c = claimsCard(page);
        await expect(c).toHaveAttribute('data-state', 'changed');
        await expect(c.locator('.prc-line--warn')).toBeVisible();
        await expect(c.locator('input[data-claim]')).toHaveCount(4);
        await expect(c.locator('.prs-claim').nth(2).locator('.prs-srcid')).toHaveText('S0042');
        await expect(reason(page)).toHaveValue('Kept words');
        await expect(send(page)).toBeDisabled();
        await claim(page, 3).check();
        decide.replies.push(DECIDED_200(3, '1866'));
        await send(page).click();
        await expect(c).toHaveAttribute('data-state', 'claimed');
        expect(decide.asks[1]).toEqual({ id: 'X0007', body: { claim: 3, claims: 3, was: '1866', reasoning: 'Kept words' } });
    });

    test('the pairing gone while sending: paired again on the card, then the same claim and reason go', async ({ page }) => {
        const { bridge, decide } = await setupConflict(page, { opened: SOURCES, serving: SOURCES, features: CLAIMS_FEATURES });
        bridge.here!.x = 'unpaired';
        await openKnows(page);
        await claim(page, 1).check();
        await reason(page).fill('As the register says');
        await send(page).click();
        const c = claimsCard(page);
        await expect(c).toHaveAttribute('data-state', 'pair');
        await expect(c.locator('.prc-line--warn')).toHaveText('The pairing with the research no longer holds; the decision was not sent.');
        await expect(reason(page)).toHaveValue('As the register says');
        await expect(claim(page, 1)).toBeChecked();
        await send(page).click();
        const code = c.locator('input[data-pair-code]');
        await code.fill(HERE_CODE);
        decide.replies.push(DECIDED_200(1, '3 FEB 1865'));
        await code.press('Enter');
        await expect.poll(() => decide.asks).toEqual([{ id: 'X0007', body: { claim: 1, claims: 2, was: '3 FEB 1865', reasoning: 'As the register says' } }]);
    });

    test('an older research (no decide.claims): today\'s table and the terminal\'s link, no choices', async ({ page }) => {
        await setupConflict(page, { opened: SOURCES, serving: SOURCES, features: DECIDE_FEATURES });
        await openKnows(page);
        await expect(page.locator('#person-research-modal [data-claims-card]')).toHaveCount(0);
        await expect(page.locator('#person-research-modal input[data-claim]')).toHaveCount(0);
        await expect(page.locator('#person-research-modal .person-research-values')).toHaveCount(1);
    });

    test('a second conflict of the sources folded with "Decide": opens in place, the first untouched one folds', async ({ page }) => {
        const v: Version = { sources: true, sourcesDeath: true };
        await setupConflict(page, { opened: v, serving: v, features: CLAIMS_FEATURES });
        await openKnows(page);
        await expect(claimsCard(page)).toHaveAttribute('data-state', 'open');
        const second = claimsCard(page, 'X0010');
        await expect(second).toHaveAttribute('data-state', 'folded');
        await expect(second.locator('.person-research-values')).toBeVisible();
        await second.locator('[data-claims-open]').click();
        await expect(claimsCard(page, 'X0010')).toHaveAttribute('data-state', 'open');
        await expect(claim(page, 1, 'X0010')).toBeFocused();
        await expect(claimsCard(page)).toHaveAttribute('data-state', 'folded');
    });

    test('the person\'s page: "Decide" without a mark opens the dialog at the card', async ({ page }) => {
        await setupConflict(page, { opened: SOURCES, serving: SOURCES, features: CLAIMS_FEATURES });
        await page.evaluate(() => {
            const p = window.Strom.DataManager.getAllPersons().find(x => x.firstName === 'Jan')!;
            window.Strom.UI.showPersonPage(p.id);
        });
        // "For researchers" is folded at first; the chip "sources differ" leads there.
        await page.locator('#person-page-modal button.pp-disc', { hasText: 'For researchers' }).click();
        const act = page.locator('#person-page-modal [data-pp-action="research:claims"]');
        await expect(act).toHaveText('Decide');
        await expect(act.locator('.pp-open-mark')).toHaveCount(0);
        await act.click();
        await expect(page.locator('#person-page-modal')).toHaveCount(0);
        await expect(claimsCard(page)).toHaveAttribute('data-state', 'open');
        await expect(claim(page, 1)).toBeFocused();
    });
});
