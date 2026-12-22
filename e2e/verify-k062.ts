import { expect, Page, TestType, PlaywrightTestArgs, PlaywrightTestOptions, PlaywrightWorkerArgs, PlaywrightWorkerOptions } from '@playwright/test';
import { card, cardAction, personModal } from './helpers.js';
import { fakeBridge, openResearch, poll, researchGed } from './research-bridge.js';
import { FakeVerify, fakeVerify } from './verify-bridge.js';

/**
 * K062 (spec 066 P6, K7.3–K7.5): "Verify facts" of a person from a family
 * tree (GED import) with a proven birth: the card's count, the preview's sub
 * and its rows by one rule (the unverified facts, the name too); the proven
 * ones unchecked ("already proven · read again"); one verified already shows
 * its last result; a fact from the family tree the research kept says when
 * and why. Shared by the Chromium and the WebKit specs. Invented data only.
 */

type Test = TestType<PlaywrightTestArgs & PlaywrightTestOptions, PlaywrightWorkerArgs & PlaywrightWorkerOptions>;

const RECORD = { source: 'S0001', title: 'Křestní matrika Hrabětínek', page: 'fol. 12' };
const WHY = 'Death record not found in the register.';

/**
 * Jan from a family tree (R1): his name and burial as the family tree gave them, his birth proven by the
 * register, his death kept by the research (verified, stays from the family tree, with its reason).
 */
export function k062Ged(): string {
    return researchGed(undefined, [
        '1 BIRT', '2 DATE 1860', '2 PLAC Hrabětínek', '2 SOUR @S0001@', '2 _STROM_STATUS proven', '2 _STROM_EID E0012',
        '1 DEAT', '2 DATE 1910', '2 PLAC Hrabětínek', '2 _STROM_ORIGIN import R1', '2 _STROM_EID E0013',
        '2 _STROM_CHECKED kept', '3 DATE 2026-12-01', `3 _WHY ${WHY}`,
        '1 BURI', '2 DATE 1910', '2 PLAC Hrabětínek', '2 _STROM_ORIGIN import R1', '2 _STROM_EID E0014',
    ]).replace('1 NOTE Fíškovi', ['1 NOTE Fíškovi', '1 _STROM_IMPORT R1', '2 SOUR Rodokmenar', '2 VERS 5.2', '2 DATE 12 MAR 2024',
        '2 _AT 2026-11-01', '2 FILE stary.ged'].join('\n'))
        .replace('1 NAME Jan /Fíšek/', ['1 NAME Jan /Fíšek/', '2 GIVN Jan', '2 SURN Fíšek', '2 _STROM_ORIGIN import R1', '2 _STROM_EID P0003.N'].join('\n'));
}

export const K062_FEATURES = ['verify', 'verify.bulk', 'verify.stop', 'facts.confirm', 'facts.confirm.value', 'name-status', 'origin'];

async function setup(page: Page, opts: { seen: boolean; facts: FakeVerify['facts']; left?: FakeVerify['left'] }): Promise<FakeVerify> {
    await page.setViewportSize({ width: 1440, height: 900 });
    const ged = k062Ged();
    const bridge = await fakeBridge(page, { features: opts.seen ? [...K062_FEATURES, 'verify.seen'] : K062_FEATURES, treeGed: ged });
    const verify = await fakeVerify(page, bridge, { facts: opts.facts, ...(opts.left ? { left: opts.left } : {}) });
    await openResearch(page, { ged });
    await poll(page);
    return verify;
}

/** The person card's "Verify facts (N)" and the person menu's "Verify facts · N". */
async function expectCardCount(page: Page, n: number): Promise<void> {
    await cardAction(page, 'Jan', 'edit');
    await expect(personModal(page).locator('#pm-verify-row .pm-verify-btn')).toContainText(`Verify facts (${n})`);
    await personModal(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(personModal(page)).toBeHidden();
    await card(page, 'Jan').locator('.name').click();
    await expect(page.locator('.context-menu [data-action="signal-verify"] .menu-act-text')).toContainText(`Verify facts · ${n}`);
}

async function openPreview(page: Page): Promise<ReturnType<Page['locator']>> {
    await page.locator('.context-menu [data-action="signal-verify"]').click();
    const dialog = page.locator('#verify-person-modal');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.vfy-rows')).toBeVisible();
    return dialog;
}

const row = (dialog: ReturnType<Page['locator']>, title: string) => dialog.locator('.vfy-rows > li').filter({ hasText: title });

export function k062Tests(test: Test): void {
    test.describe('K062: Verify facts of a person from a family tree (066 K7.3–K7.5)', () => {
        test('research with `verify.seen`: the card, the menu and the sub say 3; the name in the preview; the proven birth unchecked, the death seen with its result', async ({ page }) => {
            const verify = await setup(page, {
                seen: true,
                facts: [
                    { fact: 'P0003.N', kind: 'NAME', how: 'read', record: RECORD, with: 'E0012' } as never,
                    { fact: 'E0014', kind: 'BURI', how: 'search' },
                ],
                left: [
                    { fact: 'E0012', kind: 'BIRT', why: 'proven', seen: { at: '2026-11-28', result: 'proven' }, record: RECORD },
                    { fact: 'E0013', kind: 'DEAT', why: 'seen', seen: { at: '2026-12-01', result: 'kept', reason: WHY } },
                ],
            });
            await expectCardCount(page, 3);
            const dialog = await openPreview(page);
            await expect(dialog.locator('.vfy-sub')).toHaveText('Jan Fíšek · 3 unverified facts');
            await expect(dialog.locator('.vfy-row-title').first()).toHaveText('Name · Jan Fíšek');
            await expect(row(dialog, 'Name').locator('.vfy-check')).toBeChecked();
            await expect(row(dialog, 'Burial').locator('.vfy-check')).toBeChecked();
            const birth = row(dialog, 'Birth');
            await expect(birth.locator('.vfy-check')).not.toBeChecked();
            await expect(birth.locator('.vfy-row-sub')).toHaveText('already proven · read again');
            const death = row(dialog, 'Death');
            await expect(death.locator('.vfy-check')).not.toBeChecked();
            await expect(death.locator('.vfy-row-sub')).toHaveText(`verified 1 Dec 2026: stays · ${WHY} · read again`);
            const start = dialog.locator('[data-vfy="start"]');
            await expect(start).toContainText('Verify (2)');
            // Nothing overflows the dialog.
            expect(await dialog.locator('.vfy-modal').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);

            // Every row checked: the whole person read again (`again`).
            await birth.locator('.vfy-check').check();
            await death.locator('.vfy-check').check();
            await expect(start).toContainText('Verify (4)');
            await start.click();
            await expect(dialog).toHaveCount(0);
            expect(verify.posts.filter(p => !p.body.dry)).toEqual([{ route: 'verify', body: { person: 'P0003', again: true } }]);
        });

        test('a fact whose number another fact has too (`shared-number`): said so, without a box, not in what is verified', async ({ page }) => {
            await setup(page, {
                seen: true,
                facts: [{ fact: 'P0003.N', kind: 'NAME', how: 'read', record: RECORD }, { fact: 'E0014', kind: 'BURI', how: 'search' }],
                left: [{ fact: 'E0013', kind: 'DEAT', why: 'shared-number' as never }],
            });
            await card(page, 'Jan').locator('.name').click();
            const dialog = await openPreview(page);
            const death = row(dialog, 'Death');
            await expect(death.locator('.vfy-row-sub')).toHaveText('not verified: another fact has the same number in the research');
            await expect(death.locator('.vfy-check')).toHaveCount(0);
            await expect(dialog.locator('[data-vfy="start"]')).toContainText('Verify (2)');
        });

        test('the default start asks for the person without `again`: the research leaves the proven and seen ones out', async ({ page }) => {
            const verify = await setup(page, {
                seen: true,
                facts: [{ fact: 'P0003.N', kind: 'NAME', how: 'read', record: RECORD }, { fact: 'E0014', kind: 'BURI', how: 'search' }],
                left: [{ fact: 'E0012', kind: 'BIRT', why: 'proven' }],
            });
            await card(page, 'Jan').locator('.name').click();
            const dialog = await openPreview(page);
            await dialog.locator('[data-vfy="start"]').click();
            await expect(dialog).toHaveCount(0);
            await expect(page.locator('.toast', { hasText: '2 facts queued for verification.' })).toBeVisible();
            expect(verify.posts.filter(p => !p.body.dry)).toEqual([{ route: 'verify', body: { person: 'P0003' } }]);
        });

        test('everything verified already: no row checked, it says so, Verify cannot start until a row is checked', async ({ page }) => {
            await setup(page, {
                seen: true,
                facts: [],
                left: [
                    { fact: 'P0003.N', kind: 'NAME', why: 'seen', seen: { at: '2026-12-01', result: 'kept', reason: 'Name differs.' } },
                    { fact: 'E0012', kind: 'BIRT', why: 'proven' },
                    { fact: 'E0013', kind: 'DEAT', why: 'seen', seen: { at: '2026-12-01', result: 'kept' } },
                    { fact: 'E0014', kind: 'BURI', why: 'seen', seen: { at: '2026-12-01', result: 'kept' } },
                ],
            });
            await card(page, 'Jan').locator('.name').click();
            const dialog = await openPreview(page);
            await expect(dialog.locator('.vfy-check:checked')).toHaveCount(0);
            await expect(dialog.locator('.vfy-all-done')).toHaveText('Everything is verified already; a checked row is read again.');
            const start = dialog.locator('[data-vfy="start"]');
            await expect(start).toBeDisabled();
            await row(dialog, 'Burial').locator('.vfy-check').check();
            await expect(start).toBeEnabled();
        });

        test('an older research (no `verify.seen`) leaves the name out and reads the proven birth: the name a link row, the birth unchecked, the count still 3; a start names each fact', async ({ page }) => {
            const verify = await setup(page, {
                seen: false,
                facts: [
                    { fact: 'E0012', kind: 'BIRT', how: 'read', record: RECORD },
                    { fact: 'E0013', kind: 'DEAT', how: 'search' },
                    { fact: 'E0014', kind: 'BURI', how: 'search' },
                ],
            });
            await expectCardCount(page, 3);
            const dialog = await openPreview(page);
            await expect(dialog.locator('.vfy-sub')).toHaveText('Jan Fíšek · 3 unverified facts');
            await expect(row(dialog, 'Birth').locator('.vfy-check')).not.toBeChecked();
            const name = dialog.locator('[data-vfy="name"]');
            await expect(name.locator('.vfy-row-title')).toHaveText('Name: verify at the name ›');
            await expect(name.locator('.vfy-row-sub')).toHaveText('Jan Fíšek');
            await expect(dialog.locator('[data-vfy="start"]')).toContainText('Verify (2)');
            await dialog.locator('[data-vfy="start"]').click();
            await expect(dialog).toHaveCount(0);
            expect(verify.posts.filter(p => !p.body.dry)).toEqual([
                { route: 'verify', body: { fact: 'E0013' } }, { route: 'verify', body: { fact: 'E0014' } },
            ]);
        });

        test('the name row of an older research opens the name\'s own pill in the person card', async ({ page }) => {
            await setup(page, { seen: false, facts: [{ fact: 'E0013', kind: 'DEAT', how: 'search' }] });
            await card(page, 'Jan').locator('.name').click();
            const dialog = await openPreview(page);
            await dialog.locator('[data-vfy="name"]').click();
            await expect(dialog).toHaveCount(0);
            await expect(personModal(page)).toBeVisible();
            await expect(page.locator('#status-tip')).toBeVisible();
            await expect(page.locator('#status-tip [data-v-act="verify"]')).toBeVisible();
        });

        test('a fact from the family tree the research kept: "Stays from family tree · verified by the research on …" and why (K7.4)', async ({ page }) => {
            await setup(page, { seen: true, facts: [] });
            await cardAction(page, 'Jan', 'edit');
            const pill = personModal(page).locator('#events-list .event-row').filter({ hasText: 'Death' }).locator('.fact-status').first();
            await expect(pill).toHaveClass(/fact-status-import/);
            await pill.click();
            const reason = page.locator('#status-tip .st-v-reason');
            await expect(reason.locator('.st-v-head')).toHaveText('Stays from family tree · verified by the research on 1 Dec 2026');
            await expect(reason.locator('.st-v-why')).toHaveText(WHY);
        });
    });
}
