import { test, expect, Page } from '@playwright/test';
import { HERE_CODE } from './research-bridge.js';
import { setupConflict, openKnows, openEdit, cardOf, side, tag, panel, choice, DECIDE_FEATURES, KEEP_200 } from './research-conflict.js';

const editJan = (page: Page) => openEdit(page, 'Jan');

/**
 * A conflict decided in the app before this page is paired here (spec 174 U4 §7, D1, D2): the choice and the reason
 * stay fillable, "Pair and send" (no mark: through the bridge) asks the research for its code, typed on the card —
 * a wrong code says the tries left, an expired one offers "Try again", the right one sends the decision at once; a
 * research that cannot show its window: decided in the terminal; a pairing forgotten while deciding (401): the card
 * offers to pair again. Answers of the decision: decided meanwhile by whom and when (the reason typed can be copied),
 * refused by the research. An older research (no decide.here): today's link. Invented data only.
 */

test.use({ locale: 'en-US', permissions: ['clipboard-read', 'clipboard-write'] });
test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 1280, height: 900 }); });

const code = (page: Page) => cardOf(page).locator('input[data-pair-code]');
const send = (page: Page) => cardOf(page).locator('[data-send]');
const line = (page: Page) => cardOf(page).locator('.prc-line');

test.describe('pairing on the card', () => {
    test('not paired: "Pair and send" without a mark; the code asked, a wrong one says the tries left, the right one sends at once', async ({ page }) => {
        const { bridge, decide } = await setupConflict(page, { paired: false });
        await openKnows(page);
        const c = cardOf(page);
        await expect(c).toHaveAttribute('data-state', 'pair');
        await expect(send(page)).toHaveText('Pair and send');
        await expect(send(page)).toBeDisabled();
        await expect(send(page).locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);
        await expect(line(page)).toHaveText(/^Once on this computer: the research shows a code/);
        await side(page, 'user').locator('.prc-choice').check();
        await c.locator('textarea[data-reason]').fill('Kept as in the family bible');
        await send(page).click();
        await expect(code(page)).toBeFocused();
        await expect(code(page)).toHaveAttribute('inputmode', 'numeric');
        await expect(code(page)).toHaveAttribute('autocomplete', 'one-time-code');
        await expect(c.locator('.prc-pair-label')).toHaveText('The research shows a code in a window titled “Strom”; it goes here:');
        expect(bridge.here!.starts).toBe(1);
        // The choice and the reason stay while pairing.
        await expect(side(page, 'user').locator('.prc-choice')).toBeChecked();
        await expect(c.locator('textarea[data-reason]')).toHaveValue('Kept as in the family bible');

        await code(page).fill('000000');
        await send(page).click();
        await expect(line(page)).toHaveText('The code does not match. 4 tries left.');
        await expect(c.locator('.prc-line--error')).toHaveCount(1);
        await expect(code(page)).toHaveAttribute('aria-invalid', 'true');
        expect(decide.asks).toEqual([]);

        await code(page).fill(HERE_CODE);
        await code(page).press('Enter');
        await expect.poll(() => decide.asks).toEqual([{ id: 'X0007', body: { take: 'user', reasoning: 'Kept as in the family bible' } }]);
        expect(decide.unsealed).toEqual([]);
        expect(bridge.here!.tunnelled.length).toBe(1);
        expect(await page.evaluate(() => window.Strom.UI.researchConflictDecideMode())).toBe('here');
    });

    test('the code typed as the window shows it, with a space ("503 917"): all of it fits and sends (1209)', async ({ page }) => {
        const { decide } = await setupConflict(page, { paired: false });
        await openKnows(page);
        await side(page, 'user').locator('.prc-choice').check();
        await cardOf(page).locator('textarea[data-reason]').fill('Kept as in the family bible');
        await send(page).click();
        await expect(code(page)).toBeFocused();
        // Keys one by one, as a person types: a field of six characters cut the last digit off.
        await code(page).pressSequentially(`${HERE_CODE.slice(0, 3)} ${HERE_CODE.slice(3)}`);
        await expect(code(page)).toHaveValue(`${HERE_CODE.slice(0, 3)} ${HERE_CODE.slice(3)}`);
        await code(page).press('Enter');
        await expect.poll(() => decide.asks).toEqual([{ id: 'X0007', body: { take: 'user', reasoning: 'Kept as in the family bible' } }]);
    });

    test('Cancel ends the pairing, the choice kept; an expired code offers "Try again", which asks for a new one', async ({ page }) => {
        const { bridge } = await setupConflict(page, { paired: false });
        await openKnows(page);
        await side(page, 'research').locator('.prc-choice').check();
        await send(page).click();
        await expect(code(page)).toBeVisible();
        await cardOf(page).locator('[data-pair-cancel]').click();
        await expect(code(page)).toHaveCount(0);
        await expect(send(page)).toHaveText('Pair and send');
        await expect(side(page, 'research').locator('.prc-choice')).toBeChecked();

        await send(page).click();
        await expect(code(page)).toBeVisible();
        bridge.here!.expired = true;
        await code(page).fill(HERE_CODE);
        await send(page).click();
        await expect(line(page)).toHaveText('The code expired.');
        await expect(send(page)).toHaveText('Try again');
        await expect(code(page)).toHaveCount(0);
        await send(page).click();
        await expect(code(page)).toBeVisible();
        expect(bridge.here!.starts).toBe(3);
    });

    test('the research cannot show its window: decided in the terminal, by the link with the terminal mark', async ({ page }) => {
        const { bridge, decide } = await setupConflict(page, { paired: false });
        bridge.here = { ...bridge.here!, startReply: { status: 409, body: { code: 'pair.no-window', error: 'No window.' } } };
        await openKnows(page);
        await side(page, 'user').locator('.prc-choice').check();
        await send(page).click();
        await expect(line(page)).toHaveText('The research cannot show a window with the code on this computer; this is decided in the terminal.');
        await expect(send(page)).toHaveCount(0);
        const link = cardOf(page).locator('.prc-foot [data-notice-action="decide"]');
        await expect(link).toHaveText('Decide in the research, opens in the research');
        await expect(link.locator('.research-open-mark')).toHaveCount(1);
        await link.click();
        await expect.poll(() => page.evaluate(() => (window.Strom.UI as unknown as { __links: string[] }).__links.length)).toBe(1);
        expect(decide.asks).toEqual([]);
    });

    test('a pairing forgotten while deciding (401): the card offers to pair again, then sends the same choice and reason', async ({ page }) => {
        const { bridge, decide } = await setupConflict(page);
        bridge.here!.x = 'unpaired';
        await openKnows(page);
        await side(page, 'user').locator('.prc-choice').check();
        await cardOf(page).locator('textarea[data-reason]').fill('As the register says');
        await send(page).click();
        await expect(cardOf(page)).toHaveAttribute('data-state', 'pair');
        await expect(cardOf(page).locator('.prc-line--warn')).toHaveText('The pairing with the research no longer holds; the decision was not sent.');
        await expect(cardOf(page).locator('textarea[data-reason]')).toHaveValue('As the register says');
        await send(page).click();
        await code(page).fill(HERE_CODE);
        await code(page).press('Enter');
        await expect.poll(() => decide.asks).toEqual([{ id: 'X0007', body: { take: 'user', reasoning: 'As the register says' } }]);
    });

    test('the panel by the edit form\'s field pairs the same way', async ({ page }) => {
        const { decide } = await setupConflict(page, { paired: false });
        await editJan(page);
        await tag(page).click();
        await expect(panel(page).locator('[data-send]')).toHaveText('Pair and send');
        await choice(page, 'user').check();
        await panel(page).locator('[data-send]').click();
        await panel(page).locator('input[data-pair-code]').fill(HERE_CODE);
        await panel(page).locator('input[data-pair-code]').press('Enter');
        await expect.poll(() => decide.asks.map(a => a.body)).toEqual([{ take: 'user' }]);
    });

    test('paired outside a card (the offer when connected): the code asked in a prompt, a wrong one again with its tries', async ({ page }) => {
        await setupConflict(page, { paired: false });
        const done = page.evaluate(() => window.Strom.UI.researchPairHereDialog());
        await expect(page.locator('#prompt-input')).toBeVisible();
        await page.locator('#prompt-input').fill('111111');
        await page.locator('#confirm-ok-btn').click();
        await expect(page.locator('#confirm-message')).toContainText('The code does not match. 4 tries left.');
        await page.locator('#prompt-input').fill(HERE_CODE);
        await page.locator('#confirm-ok-btn').click();
        expect(await done).toBe(true);
        await expect(page.locator('.toast').filter({ hasText: 'The app is paired with the research.' })).toBeVisible();
        expect(await page.evaluate(() => window.Strom.UI.researchConflictDecideMode())).toBe('here');
    });
});

test.describe('the answers of a decision sent', () => {
    test('decided meanwhile (409 with by and at): who and when said, the reason typed not sent — copied', async ({ page }) => {
        const { decide } = await setupConflict(page);
        await openKnows(page);
        decide.replies.push({ status: 409, body: { code: 'conflict.decided', decided: { by: 'device', device: { id: 'd1', name: 'Kitchen tablet' }, at: '2026-12-06T09:41:00Z', resolution: '1852', take: 'user' } } });
        await side(page, 'research').locator('.prc-choice').check();
        await cardOf(page).locator('textarea[data-reason]').fill('The bible says 1851');
        await send(page).click();
        await expect(cardOf(page)).toHaveAttribute('data-state', 'elsewhere');
        await expect(cardOf(page).locator('.prc-notice--info')).toHaveText(/Already decided in the research: 1852 \(on Kitchen tablet, .+\)\./);
        await expect(cardOf(page).locator('.prc-unsent')).toContainText('The reason typed was not sent: “The bible says 1851”');
        await cardOf(page).locator('[data-copy-reason]').click();
        await expect(page.locator('.toast').filter({ hasText: 'Reason copied' })).toBeVisible();
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('The bible says 1851');
    });

    test('refused by the research (422 conflict.refused): its reason in an error line, the card open to decide again', async ({ page }) => {
        const { decide } = await setupConflict(page);
        await openKnows(page);
        decide.replies.push({ status: 422, body: { code: 'conflict.refused', reasonCode: 'parents.moved' } });
        await side(page, 'user').locator('.prc-choice').check();
        await send(page).click();
        await expect(cardOf(page)).toHaveAttribute('data-state', 'refused');
        await expect(cardOf(page).locator('.prc-line--error')).toHaveText("Not possible: the child's parents changed in the research meanwhile.");
        await expect(side(page, 'user').locator('.prc-choice')).toBeChecked();
        decide.replies.push(KEEP_200);
        await expect(send(page)).toHaveText('Send');
        await send(page).click();
        await expect.poll(() => decide.asks.length).toBe(2);
    });

    test('an older research (no decide.here): today\'s link, no reason, nothing about pairing', async ({ page }) => {
        await setupConflict(page, { features: DECIDE_FEATURES.filter(f => f !== 'decide.here') });
        await openKnows(page);
        await expect(cardOf(page)).toHaveAttribute('data-state', 'link');
        await expect(cardOf(page).locator('textarea[data-reason], [data-send], .prc-line')).toHaveCount(0);
    });
});
