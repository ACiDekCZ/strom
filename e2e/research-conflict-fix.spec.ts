import { test, expect, Locator, Page } from '@playwright/test';
import { HERE_CODE, NEW_HEAD, UUID, links } from './research-bridge.js';
import { setupConflict, openKnows, janBirth, DECIDE_FEATURES, LINKS, Version, Reply } from './research-conflict.js';

/**
 * The offer to correct the person's fact after a decided conflict (spec 196 K1.2): the card of a conflict of the
 * sources right after Send keeps the values and "Correct the fact to …" (and does not fold); a decided row says the
 * person's fact differs with its link; the confirmation in place (the keyboard on Correct, Esc cancels, Enter
 * corrects, one correction at a time); each answer of the research's bridge (`POST /conflict/apply`); the research
 * not running here (the terminal's link, `do=apply`), an older research, view mode; the person's page leads to the
 * offer. Invented data only.
 */

test.use({ locale: 'en-US' });
test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 1440, height: 900 }); });

const FIX_FEATURES = [...DECIDE_FEATURES, 'decide.claims', 'conflict.apply'];

/** Jan's birth: the sources' conflict decided for the register's day (its value written by the research). */
const decidedBirth = (state: 'decided' | 'open' = 'decided'): string[] => [
    '1 _STROM_CONFLICT X0007', '2 TYPE BIRT', `2 STAT ${state}`, '2 VAL 3 FEB 1865', '3 SOUR @S0001@', '2 VAL 1865',
    ...(state === 'decided' ? ['2 DECI 3 FEB 1865 (S0001)', '3 _STROM_VALUE 3 FEB 1865'] : []),
];
/** Jan's death the same way: decided for 1931, his date 1932. */
const decidedDeath = ['1 _STROM_CONFLICT X0010', '2 TYPE DEAT', '2 STAT decided', '2 VAL 1931', '3 SOUR @S0001@', '2 VAL 1932',
    '2 DECI 1931 (S0001)', '3 _STROM_VALUE 1931'];
const DECIDED: Version = { noBirthConflict: true, janConflicts: decidedBirth() };
const CORRECTED: Version = { head: NEW_HEAD, janBirth: '3 FEB 1865', noBirthConflict: true, janConflicts: decidedBirth() };
const APPLIED: Reply = { status: 200, body: { ok: true, head: NEW_HEAD }, then: CORRECTED };

const row = (page: Page, id = 'X0007') => page.locator(`#person-research-modal [data-decided="${id}"]`);
const offerOf = (page: Page, id = 'X0007') => row(page, id).locator('[data-fix]');
const confirmOf = (page: Page, id = 'X0007') => row(page, id).locator('.prc-fix-confirm');
const doFix = (page: Page, id = 'X0007') => row(page, id).locator('[data-fix-do]');
const stateLine = (page: Page, id = 'X0007') => row(page, id).locator('.prc-fix-state .prc-line');

/** The research's version taken as after another change in the research: its Load dialog (the changes) answered Load. */
async function takeVersion(page: Page, then: Locator): Promise<void> {
    const ok = page.locator('#research-load-modal #research-load-ok');
    await expect(ok.or(then).first()).toBeVisible();
    if (await ok.isVisible()) await ok.click();
    await expect(then.first()).toBeVisible();
}

test.describe('the offer to correct the person\'s fact', () => {
    test('a decided row: the fact differs with the link (no mark); confirm in place, Esc cancels, Enter corrects', async ({ page }) => {
        const { decide } = await setupConflict(page, { opened: DECIDED, features: FIX_FEATURES });
        await openKnows(page);
        await expect(row(page).locator('.prs-fix > span')).toHaveText('The person\'s fact differs: 1865');
        await expect(offerOf(page)).toHaveText(/^Correct the fact to /);
        await expect(offerOf(page).locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);

        // The confirmation: the keyboard on Correct, its words describe it; Esc cancels and the dialog stays.
        await offerOf(page).click();
        await expect(confirmOf(page)).toBeVisible();
        await expect(confirmOf(page).locator('.prc-fix-ask')).toContainText('Jan Fíšek');
        await expect(confirmOf(page).locator('.prc-fix-note')).toContainText('written to the research');
        await expect(doFix(page)).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(confirmOf(page)).toHaveCount(0);
        await expect(page.locator('#person-research-modal')).toBeVisible();
        await expect(offerOf(page)).toBeFocused();
        expect(decide.asks).toEqual([]);

        // Enter on Correct: sent as shown, then written, the research's version taken.
        await offerOf(page).click();
        await expect(doFix(page)).toBeFocused();
        decide.replies.push(APPLIED);
        await page.keyboard.press('Enter');
        await expect.poll(() => decide.asks).toEqual([{ id: 'apply', body: { conflict: 'X0007', value: '3 FEB 1865', expect: '1865' } }]);
        await page.locator('#research-load-modal #research-load-ok').click();
        await expect.poll(() => janBirth(page)).not.toBe('1865');
        await expect(row(page).locator('.prs-fix')).toHaveCount(0);
        expect(decide.asks).toHaveLength(1);
    });

    test('busy: Correct says so, Cancel off, a second click sends nothing; one correction at a time', async ({ page }) => {
        const v: Version = { noBirthConflict: true, janConflicts: [...decidedBirth(), ...decidedDeath] };
        const { decide } = await setupConflict(page, { opened: v, features: FIX_FEATURES });
        await openKnows(page);
        await expect(offerOf(page, 'X0010')).toBeEnabled();
        await offerOf(page).click();
        // Another offer is off while one is confirmed.
        await expect(offerOf(page, 'X0010')).toBeDisabled();
        let release!: () => void;
        decide.hold = new Promise<void>(r => { release = r; });
        decide.replies.push({ status: 503, body: { code: 'research.busy', error: 'Busy.' } });
        await doFix(page).click();
        await expect(doFix(page)).toHaveAttribute('aria-busy', 'true');
        await expect(doFix(page)).toContainText('Correcting…');
        await expect(row(page).locator('[data-fix-cancel]')).toBeDisabled();
        await doFix(page).click({ force: true });
        await expect(offerOf(page, 'X0010')).toBeDisabled();
        release();
        decide.hold = null;
        await expect(stateLine(page)).toHaveClass(/prc-line--warn/);
        expect(decide.asks).toHaveLength(1);
        // Try again sends without asking again; Cancel ends it and the other offer is on again.
        await expect(row(page).locator('[data-fix-retry]')).toBeFocused();
        decide.replies.push({ status: 0, abort: true } as Reply);
        await row(page).locator('[data-fix-retry]').click();
        await expect(stateLine(page)).toHaveText('The research did not answer; nothing was corrected.');
        await expect(stateLine(page)).toHaveClass(/prc-line--error/);
        expect(decide.asks).toHaveLength(2);
        await row(page).locator('[data-fix-cancel]').click();
        await expect(row(page).locator('.prc-fix-state')).toHaveCount(0);
        await expect(offerOf(page, 'X0010')).toBeEnabled();
    });

    test('each answer: changed meanwhile, gone, open again, refused with its words', async ({ page }) => {
        const { decide } = await setupConflict(page, { opened: DECIDED, features: FIX_FEATURES });
        await openKnows(page);
        // The fact changed in the research: said, and the offer from its version under it.
        decide.replies.push({ status: 409, body: { code: 'conflict.changed', error: 'Changed.' },
            then: { head: NEW_HEAD, janBirth: '1864', noBirthConflict: true, janConflicts: decidedBirth() } });
        await offerOf(page).click();
        await doFix(page).click();
        await expect(stateLine(page)).toHaveText('The person\'s fact changed in the research meanwhile; nothing was corrected.');
        await expect(stateLine(page)).toHaveClass(/prc-line--warn/);
        await page.locator('#research-load-modal #research-load-ok').click();
        await expect(row(page).locator('.prs-fix > span')).toHaveText('The person\'s fact differs: 1864');

        // Refused with the research's words: no offer, the decision stays.
        decide.replies.push({ status: 400, body: { code: 'conflict.body', error: 'The birth has two records in the research.' } });
        await offerOf(page).click();
        await doFix(page).click();
        await expect(stateLine(page)).toContainText('The birth has two records in the research.');
        await expect(stateLine(page)).toHaveClass(/prc-line--error/);
        await expect(offerOf(page)).toHaveCount(0);
        expect(decide.asks.map(a => a.id)).toEqual(['apply', 'apply']);
    });

    test('the research only to read or the decision without a value: said in the app\'s words, not the bridge\'s', async ({ page }) => {
        const { decide } = await setupConflict(page, { opened: DECIDED, features: FIX_FEATURES });
        await openKnows(page);
        decide.replies.push({ status: 403, body: { code: 'conflict.readonly', reasonCode: 'seal.other-key', error: 'the research is sealed by another key' } });
        await offerOf(page).click();
        await doFix(page).click();
        await expect(stateLine(page)).toHaveText('Not possible: the research is sealed with another computer\'s key; nothing was corrected.');
        await expect(stateLine(page)).toHaveClass(/prc-line--error/);
        expect(decide.asks.map(a => a.id)).toEqual(['apply']);
    });

    test('the pairing no longer holds: said at the decided conflict, Try again, and "Pair again" sends the correction once paired', async ({ page }) => {
        const { bridge, decide } = await setupConflict(page, { opened: DECIDED, features: FIX_FEATURES });
        await openKnows(page);
        decide.replies.push({ status: 401, body: { code: 'device.unpaired', error: 'Unpaired.' } });
        decide.replies.push({ status: 401, body: { code: 'device.unpaired', error: 'Unpaired.' } });
        await offerOf(page).click();
        await doFix(page).click();
        await expect(stateLine(page)).toHaveText('The pairing with the research no longer holds; nothing was corrected.');
        const retry = row(page).locator('[data-fix-retry]');
        await expect(retry).toBeFocused();
        await retry.click();
        await expect.poll(() => decide.asks.length).toBe(2);
        await expect(stateLine(page)).toHaveText('The pairing with the research no longer holds; nothing was corrected.');
        const again = row(page).locator('[data-fix-pair]');
        await expect(again).toHaveText('Pair again');
        await expect(again.locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);
        const starts = bridge.here!.starts;
        await again.click();
        const code = page.locator('#prompt-input');
        await expect(code).toBeVisible();
        expect(bridge.here!.starts).toBe(starts + 1);
        await code.fill(HERE_CODE);
        await code.press('Enter');
        await expect.poll(() => decide.asks.map(a => a.id)).toEqual(['apply', 'apply', 'apply']);
        await expect(stateLine(page)).not.toHaveText(/no longer holds/);
    });

    test('gone: said, no offer', async ({ page }) => {
        const { decide } = await setupConflict(page, { opened: DECIDED, features: FIX_FEATURES });
        await openKnows(page);
        decide.replies.push({ status: 404, body: { code: 'conflict.no-match', error: 'No such conflict.' } });
        await offerOf(page).click();
        await doFix(page).click();
        await expect(stateLine(page)).toHaveClass(/prc-line--info/);
        await expect(offerOf(page)).toHaveCount(0);
    });

    test('open again: said, no offer; the conflict is open once the research\'s version is here', async ({ page }) => {
        const { decide } = await setupConflict(page, { opened: DECIDED, features: FIX_FEATURES });
        await openKnows(page);
        decide.replies.push({ status: 409, body: { code: 'conflict.open', error: 'Open.' },
            then: { head: NEW_HEAD, noBirthConflict: true, janConflicts: decidedBirth('open') } });
        await offerOf(page).click();
        await doFix(page).click();
        await takeVersion(page, page.locator('#person-research-modal [data-claims-card="X0007"]'));
        await expect(row(page)).toHaveCount(0);
    });
});

test.describe('the card of a conflict of the sources right after Send', () => {
    test('the values and "Correct the fact to …"; it does not fold; corrected, it says the fact matches', async ({ page }) => {
        const v: Version = { noBirthConflict: true, janConflicts: decidedBirth('open') };
        const { decide } = await setupConflict(page, { opened: v, serving: v, features: FIX_FEATURES, clock: true });
        await openKnows(page);
        const c = page.locator('#person-research-modal [data-claims-card="X0007"]');
        await c.locator('input[data-claim="1"]').check();
        await c.locator('textarea[data-reason]').fill('The register is nearer to the birth');
        decide.replies.push({ status: 200, body: { decided: 'X0007', resolution: '3 FEB 1865', claim: 1, head: NEW_HEAD },
            then: { head: NEW_HEAD, ...DECIDED } });
        await c.locator('[data-send]').click();
        await expect(c).toHaveAttribute('data-state', 'claimed');
        await expect(c.locator('.prc-fix-values')).toContainText('1865');
        const offer = c.locator('.prc-fix-offer');
        await expect(offer).toBeVisible();
        await expect(offer.locator('.research-open-mark')).toHaveCount(0);
        // Past the decided card's 6 s: still open, the button where it was.
        await page.clock.fastForward(6100);
        await expect(c).toHaveAttribute('data-state', 'claimed');
        await expect(offer).toBeVisible();

        await offer.click();
        await expect(c.locator('[data-fix-do]')).toBeFocused();
        decide.replies.push({ status: 200, body: { ok: true, head: '5e4d3c2b1a09' },
            then: { ...CORRECTED, head: '5e4d3c2b1a09' } });
        await c.locator('[data-fix-do]').click();
        await page.locator('#research-load-modal #research-load-ok').click();
        await expect(c.locator('.prc-decided-line').last()).toHaveText(/^The person's fact matches the decision: /);
        expect(decide.asks.at(-1)).toEqual({ id: 'apply', body: { conflict: 'X0007', value: '3 FEB 1865', expect: '1865' } });
    });
});

test.describe('the offer otherwise (DEV §5)', () => {
    test('the research not running here: the terminal\'s link with its mark, do=apply', async ({ page }) => {
        await setupConflict(page, { opened: DECIDED, bridge: false });
        // The research's links as its bridge announced them before (here it does not answer).
        await page.evaluate(actions => localStorage.setItem('strom-research-links', JSON.stringify({ actions })), LINKS);
        await openKnows(page);
        const link = row(page).locator('[data-do="apply"]');
        await expect(row(page).locator('.prs-fix > span')).toHaveText('The person\'s fact differs: 1865');
        await expect(link).toContainText('Correct in the research');
        await expect(link.locator('.research-open-mark')).toHaveCount(1);
        await expect(link.locator('.research-ai-badge')).toHaveCount(0);
        await expect(offerOf(page)).toHaveCount(0);
        await link.click();
        expect(await links(page)).toEqual([`strom-research://conflict?tree=${UUID}&id=X0007&do=apply`]);
    });

    test('an older research (no conflict.apply): today\'s row, no offer', async ({ page }) => {
        await setupConflict(page, { opened: DECIDED, features: [...DECIDE_FEATURES, 'decide.claims'] });
        await openKnows(page);
        await expect(row(page)).toBeVisible();
        await expect(row(page).locator('.prs-fix')).toHaveCount(0);
    });

    test('view mode: what differs, no action', async ({ page }) => {
        await setupConflict(page, { opened: DECIDED, features: FIX_FEATURES });
        await page.evaluate(async () => { await window.Strom.UI.setBrowse(true); });
        await openKnows(page);
        await expect(row(page).locator('.prs-fix')).toHaveText('The person\'s fact differs: 1865');
        await expect(row(page).locator('button')).toHaveCount(0);
    });
});

test.describe('the person\'s page', () => {
    test('a decided conflict that differs: "Correct the fact" (no mark) opens the dialog at the offer, lit up', async ({ page }) => {
        await setupConflict(page, { opened: DECIDED, features: FIX_FEATURES });
        await page.evaluate(() => {
            const p = window.Strom.DataManager.getAllPersons().find(x => x.firstName === 'Jan')!;
            window.Strom.UI.showPersonPage(p.id);
        });
        await page.locator('#person-page-modal button.pp-disc', { hasText: 'For researchers' }).click();
        const act = page.locator('#person-page-modal [data-pp-action="research:fix"]');
        await expect(act).toHaveText('Correct the fact');
        await expect(act.locator('.pp-open-mark')).toHaveCount(0);
        await expect(act.locator('xpath=..')).toContainText(/decided .+, the person's fact 1865/);
        await act.click();
        await expect(page.locator('#person-page-modal')).toHaveCount(0);
        await expect(row(page)).toHaveClass(/prc--highlight/);
        await expect(offerOf(page)).toBeFocused();
    });
});
