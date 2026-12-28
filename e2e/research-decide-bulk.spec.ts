import { test, expect, Page } from '@playwright/test';
import { HEAD, NEW_HEAD, UUID, FakeBridge, block, openResearchMenu, poll } from './research-bridge.js';
import { DECIDE_FEATURES, DecideRoute, Version, setupConflict, answerConfirm, overflowing } from './research-conflict.js';

/**
 * Several decided at once in "What waits" as the app paired here (spec 174
 * U4 §6, §4 the reason): a box before each conflict decided by a side and each
 * open hypothesis, one group at a time, at most 50; one choice and one reason
 * for all of them go in one request sealed through device/x (device/decide,
 * {items, note}); each row says what became of it, the group's summary on
 * top; deleting a person asks once more; the research's commits the tree's
 * own where nothing of it changes. An older research keeps today's ways.
 * Invented data only (the conflict fixture's Fíšek family).
 */

const GROUPS = 'waiting.groups';
const BULK_FEATURES = [...DECIDE_FEATURES, GROUPS, 'decide.bulk'];

/** Jan's hypothesis with the agent's proposal (B) and one without. */
const HYPOS = [
    '1 _STROM_HYPO H0022', '2 TITL Čí syn je Jan Fíšek?', '2 STAT open', '2 _PICK Y', '2 _PROP B', '3 DECI Křestní záznam jmenuje Annu.',
    '2 _VAR A', '3 TITL Syn Josefa Fíška', '3 _LINK child', '4 _PERS @P0003@', '4 _PAR @P0001@',
    '2 _VAR B', '3 TITL Syn Anny', '3 _LINK child', '4 _PERS @P0003@', '4 _PAR @P0002@',
    '1 _STROM_HYPO H0031', '2 TITL Žil Jan Fíšek v Mlýnkách?', '2 STAT open', '2 _PICK Y',
    '2 _VAR A', '3 TITL Ano', '2 _VAR B', '3 TITL Ne',
];

const OPENED: Version = { janFacts: HYPOS };

const at = '2026-11-10T08:00:00Z';
const conflictItem = (id: string, what: string, fact: string, person = 'P0003', extra: Record<string, unknown> = {}) => ({
    id, what, on: 'user', at, kind: 'conflict', section: 'decide', phase: 'todo', group: { key: 'conflicts', name: 'Conflicts', kind: 'other' },
    person, take: true, fact, actions: [], ...extra,
});
const hypoItem = (id: string, what: string, extra: Record<string, unknown> = {}) => ({
    id, what, on: 'user', at, kind: 'hypothesis', section: 'decide', phase: 'todo', group: { key: 'hypotheses', name: 'Hypotheses', kind: 'other' },
    person: 'P0003', actions: [], ...extra,
});

/** "What waits": four conflicts of Jan (values and his name), Anna deleted in the research, and two hypotheses. */
const WAITING = [
    conflictItem('X0007', 'Narození Jana Fíška', 'value'),
    conflictItem('X0011', 'Jméno Jana Fíška', 'NAME'),
    conflictItem('X0014', 'Úmrtí Jana Fíška', 'value'),
    conflictItem('X0015', 'Místo úmrtí Jana Fíška', 'value'),
    hypoItem('H0022', 'Čí syn je Jan Fíšek?', { proposal: 'B', pick: true }),
    hypoItem('H0031', 'Žil Jan Fíšek v Mlýnkách?', { pick: true }),
];
const ANNA_DELETED = conflictItem('X0013', 'Anna Svobodová smazána ve výzkumu', 'PERSON', 'P0002', { sides: { user: 'keep', research: 'remove' } });

const ov = (page: Page) => page.locator('#research-overview');
const row = (page: Page, id: string) => ov(page).locator(`li.research-overview__waiting-item[data-id="${id}"]`);
const box = (page: Page, id: string) => row(page, id).locator('input.dbk-box');
const bar = (page: Page) => ov(page).locator('.dbk-bar');
const choiceBtn = (page: Page, c: string) => bar(page).locator(`.dbk-choice[data-choice="${c}"]`);
const run = (page: Page) => bar(page).locator('button.dbk-run');
const line = (page: Page, id: string) => row(page, id).locator('.dbk-line');
const linkHead = (page: Page, treeId: string) => page.evaluate(id => window.Strom.TreeManager.getTreeMetadata(id)?.research?.head, treeId);

/** The research opened and paired here, "What waits" served with these items and the overview open. */
async function setup(page: Page, opts: { features?: string[]; waiting?: unknown[]; opened?: Version } = {}): Promise<{ bridge: FakeBridge; decide: DecideRoute; treeId: string }> {
    const s = await setupConflict(page, { features: opts.features ?? BULK_FEATURES, opened: opts.opened ?? OPENED });
    s.bridge.waiting = opts.waiting ?? WAITING;
    await poll(page);
    await page.evaluate(() => window.Strom.UI.openResearchOverview());
    await expect(ov(page)).toBeVisible();
    // Each group of more than one item folded at first: opened.
    for (const name of ['Conflicts', 'Hypotheses']) {
        const head = ov(page).getByRole('button', { name: new RegExp(`^${name} · \\d+`) });
        if (await head.count() === 0) continue;
        if (await head.getAttribute('aria-expanded') === 'false') await head.click();
        await expect(head).toHaveAttribute('aria-expanded', 'true');
    }
    return s;
}

/** The bulk's answer: each item's result in order, the last commit's head and parent. */
const bulkOk = (results: Record<string, unknown>[], extra: { head?: string; parent?: string } = {}) => {
    const head = extra.head ?? NEW_HEAD;
    return {
        status: 200, body: { results, decided: results.filter(r => r.ok).length, refused: results.filter(r => !r.ok).length, head, parent: extra.parent ?? HEAD },
        // The research's version after the commits (the same data here: the fake research writes nothing else).
        then: { ...OPENED, head },
    };
};

test.describe('several decided at once in What waits', () => {
    test.use({ locale: 'en-US', viewport: { width: 1280, height: 900 } });

    test('conflicts kept from the app with one reason: one sealed device/decide, each row\'s outcome, the summary, Try again; the commit the tree\'s own', async ({ page }) => {
        const { bridge, decide, treeId } = await setup(page);
        // A box before each conflict and each hypothesis; nothing picked, no bar.
        for (const id of ['X0007', 'X0011', 'X0014', 'X0015', 'H0022', 'H0031']) await expect(box(page, id)).toBeEnabled();
        await expect(bar(page)).toHaveCount(0);
        // Select all conflicts: the hypotheses' boxes switch off and say why.
        await ov(page).locator('.dbk-head label.hp2-all').filter({ hasText: 'Select all conflicts' }).locator('input').check();
        await expect(bar(page).locator('.dbk-count')).toHaveText('4 selected');
        await expect(box(page, 'H0022')).toBeDisabled();
        await expect(ov(page).locator('.dbk-one')).toHaveText('Only one group can be selected at a time: first decide or clear the selection in Conflicts.');
        // The choice: Keep from the app (the default), what it does said beforehand.
        await expect(choiceBtn(page, 'keep')).toHaveAttribute('aria-checked', 'true');
        await expect(bar(page).locator('.dbk-sum')).toContainText('written from the app');
        await bar(page).locator('textarea[data-reason]').fill('Matriky potvrzují aplikaci.');
        decide.replies.push(bulkOk([
            { id: 'X0007', ok: true, take: 'user', written: 'E0101' },
            { id: 'X0011', ok: false, status: 409, code: 'conflict.decided', error: 'Decided already.', decided: { by: 'terminal', at, take: 'research' } },
            { id: 'X0014', ok: false, status: 422, code: 'conflict.refused', error: 'The value cannot be written.' },
            { id: 'X0015', ok: false, status: 503, code: 'busy', error: 'Busy.' },
        ]));
        await run(page).click();
        await expect(ov(page).locator('.dbk-result')).toHaveText('Decided 1 of 4 · 1 already decided elsewhere · 1 not possible · 1 failed');
        // One request, sealed: the inner path device/decide with the items and the reason.
        expect(decide.asks).toEqual([{ id: 'decide', body: {
            items: [{ conflict: 'X0007', take: 'user' }, { conflict: 'X0011', take: 'user' }, { conflict: 'X0014', take: 'user' }, { conflict: 'X0015', take: 'user' }],
            note: 'Matriky potvrzují aplikaci.',
        } }]);
        expect(bridge.here!.tunnelled.map(t => `${t.m} ${t.p}`)).toEqual(['POST device/decide']);
        expect(bridge.here!.tunnelled[0]!.tree).toBe(UUID);
        expect(decide.unsealed).toEqual([]);
        await expect(line(page, 'X0007')).toHaveText('Decided');
        await expect(line(page, 'X0011')).toContainText('Already decided');
        await expect(line(page, 'X0014')).toHaveText('Not possible: The value cannot be written');
        await expect(line(page, 'X0015')).toContainText('Failed');
        // Only the failed one stays picked; Try again sends it alone.
        await expect(bar(page).locator('.dbk-count')).toHaveText('1 selected');
        decide.replies.push(bulkOk([{ id: 'X0015', ok: true, take: 'user', written: 'E0102' }], { parent: NEW_HEAD, head: 'a1b2c3d4e5f6' }));
        await line(page, 'X0015').getByRole('button', { name: 'Try again' }).click();
        await expect(line(page, 'X0015')).toHaveText('Decided');
        expect(decide.asks[1]).toEqual({ id: 'decide', body: { items: [{ conflict: 'X0015', take: 'user' }] } });
        // The research's commits are the tree's own: nothing newer to load.
        await expect.poll(() => linkHead(page, treeId)).toBe('a1b2c3d4e5f6');
        await page.evaluate(() => window.Strom.UI.closeResearchOverview());
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', /^(inSync|loaded)$/);
        await expect(block(page)).not.toContainText('newer version');
    });

    test('a person deleted on the research\'s side: asked once more, nothing sent when gone back; confirmed, the item says confirm "remove"', async ({ page }) => {
        const { decide } = await setup(page, { waiting: [WAITING[0], ANNA_DELETED] });
        await ov(page).locator('.dbk-head label.hp2-all').filter({ hasText: 'Select all conflicts' }).locator('input').check();
        await choiceBtn(page, 'take').click();
        await expect(choiceBtn(page, 'take')).toHaveAttribute('aria-checked', 'true');
        await expect(bar(page).locator('.dbk-sum')).toContainText('Anna Svobodová');
        await expect(bar(page).locator('.dbk-sum')).toContainText('A backup is saved first.');
        await run(page).click();
        const dialog = page.locator('#confirmation-modal');
        await expect(dialog).toContainText('Decide 2 conflicts?');
        await expect(dialog).toContainText('Anna Svobodová');
        await expect(dialog.locator('#confirm-ok-btn')).toHaveText('Delete and decide');
        await answerConfirm(page, false);
        expect(decide.asks).toEqual([]);
        decide.replies.push(bulkOk([{ id: 'X0007', ok: true, take: 'research' }, { id: 'X0013', ok: true, take: 'research' }]));
        await run(page).click();
        await answerConfirm(page, true);
        await expect(page.locator('.toast[data-kind="conflict-decided"]')).toContainText('Conflicts decided: 2 of 2.');
        await expect(ov(page).locator('.dbk-note')).toHaveCount(0);
        expect(decide.asks).toEqual([{ id: 'decide', body: { items: [{ conflict: 'X0007', take: 'research' }, { conflict: 'X0013', take: 'research', confirm: 'remove' }] } }]);
    });

    test('hypotheses: the agent\'s proposals accepted, the one without skipped and said; at most 50 conflicts', async ({ page }) => {
        const many = Array.from({ length: 51 }, (_, i) => conflictItem(`X${String(100 + i).padStart(4, '0')}`, `Údaj ${i + 1} Jana Fíška`, 'value'));
        const { decide } = await setup(page, { waiting: [...WAITING.slice(4), ...many] });
        await box(page, 'H0022').check();
        await box(page, 'H0031').check();
        // The conflicts' boxes switch off while hypotheses are picked.
        await expect(box(page, 'X0100')).toBeDisabled();
        await expect(choiceBtn(page, 'accept')).toHaveAttribute('aria-checked', 'true');
        await expect(bar(page).locator('.dbk-sum')).toHaveText('1 of 2 has no proposal and is skipped.');
        decide.replies.push(bulkOk([{ id: 'H0022', ok: true, variant: 'B', state: 'decided' }]));
        await run(page).click();
        await expect(page.locator('.toast[data-kind="hypothesis-decided"]')).toContainText('Hypotheses decided: 1 of 1.');
        await expect(ov(page).locator('.dbk-note')).toHaveCount(0);
        expect(decide.asks).toEqual([{ id: 'decide', body: { items: [{ hypothesis: 'H0022', proposed: true }] } }]);
        // H0031 was not sent: still picked, for another choice; cleared here.
        await expect(bar(page).locator('.dbk-count')).toHaveText('1 selected');
        await bar(page).locator('.dbk-clear').click();
        await expect(bar(page)).toHaveCount(0);
        // 51 conflicts: Select all takes 50 and says the limit.
        await ov(page).locator('.dbk-head label.hp2-all').filter({ hasText: 'Select all conflicts' }).locator('input').click();
        await expect(bar(page).locator('.dbk-count')).toContainText('50 selected');
        await expect(bar(page).locator('.dbk-max')).toHaveText('At most 50 can be selected');
        await expect(box(page, 'X0150')).toBeDisabled();
    });

    test('all written: only the toast, nothing of it stays in What waits (B098)', async ({ page }) => {
        const { decide } = await setup(page, { waiting: [WAITING[0], WAITING[2]] });
        // As the research does: what is decided leaves "What waits".
        decide.removeDecided = true;
        await ov(page).locator('.dbk-head label.hp2-all').filter({ hasText: 'Select all conflicts' }).locator('input').check();
        await expect(bar(page).locator('.dbk-count')).toHaveText('2 selected');
        decide.replies.push(bulkOk([{ id: 'X0007', ok: true, take: 'user', written: 'E0101' }, { id: 'X0014', ok: true, take: 'user', written: 'E0102' }]));
        await run(page).click();
        await expect(page.locator('.toast[data-kind="conflict-decided"]')).toContainText('Conflicts decided: 2 of 2.');
        await poll(page);
        await expect(row(page, 'X0007')).toHaveCount(0);
        await expect(ov(page).locator('.dbk-note, .dbk-result, .dbk-line')).toHaveCount(0);
        await expect(bar(page)).toHaveCount(0);
        // Nothing waits: no section.
        await expect(ov(page).locator('.research-overview__waiting')).toHaveCount(0);
    });

    /** Three of five written, one decided elsewhere, one refused; all of them leave "What waits". */
    async function partly(page: Page, waiting = WAITING.slice(0, 4)): Promise<void> {
        const { decide } = await setup(page, { waiting: [...waiting, conflictItem('X0017', 'Rok narození Jana Fíška', 'value')] });
        decide.removeDecided = true;
        await ov(page).locator('.dbk-head label.hp2-all').filter({ hasText: 'Select all conflicts' }).locator('input').check();
        decide.replies.push(bulkOk([
            { id: 'X0007', ok: true, take: 'user', written: 'E0101' },
            { id: 'X0011', ok: false, status: 409, code: 'conflict.decided', error: 'Decided already.', decided: { by: 'terminal', at, take: 'research' } },
            { id: 'X0014', ok: false, status: 422, code: 'conflict.refused', error: 'The value cannot be written.' },
            { id: 'X0015', ok: true, take: 'user', written: 'E0102' },
            { id: 'X0017', ok: true, take: 'user', written: 'E0103' },
        ]));
        await run(page).click();
        await expect(ov(page).locator('.dbk-note')).toBeVisible();
    }

    test('some not written: one line, unfolded only those with their reason, closed by × (B098)', async ({ page }) => {
        await partly(page);
        const note = ov(page).locator('.research-overview__waiting .dbk-note');
        await expect(note).toHaveCount(1);
        await expect(note.locator('.dbk-result')).toHaveText('Decided 3 of 5 · 1 already decided elsewhere · 1 not possible');
        const toggle = note.locator('.dbk-note-toggle');
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await expect(note.locator('.dbk-note-row')).toHaveCount(0);
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await expect(toggle).toBeFocused();
        await expect(note.locator('.dbk-note-row')).toHaveCount(2);
        await expect(note.locator('.dbk-note-row[data-id="X0011"] .dbk-note-what')).toHaveText('Jméno Jana Fíška');
        await expect(note.locator('.dbk-note-row[data-id="X0011"] .dbk-line')).toContainText('Already decided');
        await expect(note.locator('.dbk-note-row[data-id="X0014"] .dbk-line')).toHaveText('Not possible: The value cannot be written');
        // A redraw keeps it unfolded; × takes it away for good.
        await poll(page);
        await expect(note.locator('.dbk-note-row')).toHaveCount(2);
        await note.getByRole('button', { name: 'Close' }).click();
        await expect(note).toHaveCount(0);
        await poll(page);
        await expect(note).toHaveCount(0);
    });

    test('the line of a run closes with the overview too', async ({ page }) => {
        await partly(page);
        await page.evaluate(() => window.Strom.UI.closeResearchOverview());
        await page.evaluate(() => window.Strom.UI.openResearchOverview());
        await expect(ov(page)).toBeVisible();
        await expect(ov(page).locator('.dbk-note')).toHaveCount(0);
    });

    for (const { width, dark } of [{ width: 390, dark: true }, { width: 390, dark: false }, { width: 1024, dark: false }, { width: 1440, dark: true }, { width: 1440, dark: false }]) {
        test(`the line in German at ${width}${dark ? ', dark' : ''}: a long name, nothing overflows`, async ({ page }, info) => {
            await page.setViewportSize({ width, height: 900 });
            await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
            await partly(page, [WAITING[0], conflictItem('X0011', 'Name von Maximiliana Kunhuta Fíšková-Svobodová', 'NAME'), ...WAITING.slice(2, 4)] as typeof WAITING);
            await page.evaluate(() => window.Strom.UI.setLanguage('de'));
            const note = ov(page).locator('.dbk-note');
            await expect(note.locator('.dbk-result')).toContainText('3 von 5 entschieden');
            await note.locator('.dbk-note-toggle').click();
            await expect(note.locator('.dbk-note-row')).toHaveCount(2);
            expect(await overflowing(note)).toEqual([]);
            if (width === 390) for (const b of await note.locator('.dbk-note-head button').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
            await page.screenshot({ path: info.outputPath(`b098-${width}${dark ? '-dark' : ''}.png`) });
        });
    }

    test('an older research (no decide.bulk): no boxes for conflicts, no bar', async ({ page }) => {
        await setup(page, { features: [...DECIDE_FEATURES, GROUPS] });
        await expect(row(page, 'X0007')).toBeVisible();
        await expect(ov(page).locator('input.dbk-box')).toHaveCount(0);
        await expect(bar(page)).toHaveCount(0);
    });

    test('a conflict of the sources among them: no box, "one by one" before the time at every width (spec 177 §8)', async ({ page }) => {
        const sources = { ...conflictItem('X0020', 'Rok narození Jana Fíška', 'value'), take: undefined, claims: 2 };
        await setup(page, { waiting: [...WAITING, sources] });
        for (const width of [1440, 1024, 390]) {
            await page.setViewportSize({ width, height: 900 });
            await expect(row(page, 'X0020').locator('.prs-nobox')).toHaveCount(1);
            await expect(box(page, 'X0020')).toHaveCount(0);
            const meta = row(page, 'X0020').locator('.research-overview__waiting-meta');
            await expect(meta.locator('.prs-one')).toHaveText('one by one');
            const order = await meta.evaluate(m => [...m.children].map(c => c.classList.contains('prs-one') ? 'one' : c.classList.contains('live-time') ? 'time' : 'other'));
            expect(order.filter(x => x !== 'other'), `width ${width}`).toEqual(['one', 'time']);
            const one = (await meta.locator('.prs-one').boundingBox())!;
            const time = (await meta.locator('.live-time').boundingBox())!;
            // Beside it on one line, or the time wrapped below.
            expect(one.x + one.width <= time.x + 0.5 || time.y >= one.y + one.height - 0.5, `width ${width}`).toBe(true);
        }
    });

    test('a phone (390): the bar held at the bottom, nothing overflows, 44 px targets', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 780 });
        await page.emulateMedia({ colorScheme: 'dark' });
        await setup(page);
        await ov(page).locator('.dbk-head label.hp2-all').filter({ hasText: 'Select all conflicts' }).locator('input').check();
        await expect(bar(page)).toBeVisible();
        expect(await bar(page).evaluate(el => getComputedStyle(el).position)).toBe('sticky');
        const b = (await bar(page).boundingBox())!;
        expect(b.y + b.height).toBeLessThanOrEqual(780);
        expect(await overflowing(bar(page))).toEqual([]);
        for (const c of ['keep', 'take']) expect((await choiceBtn(page, c).boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
        expect((await run(page).boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
    });
});
