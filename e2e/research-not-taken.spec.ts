import { test, expect, Page } from '@playwright/test';
import { seedSetting } from './helpers.js';
import { fakeBridge, openResearch, openResearchMenu, poll, block, editJan, FakeBridge } from './research-bridge.js';

/**
 * Changes the research did not take, named (spec 095 K3.4, mock-ups 4a–4f):
 * a research with `sync.notWritten.codes` that took nothing of a send but
 * named its changes is "The research did not take 3 changes · Show", never
 * "nothing new"; "What was written" lists each as "person · fact · source"
 * with its reason by the code ("not taken" for a code without a text); the
 * block of the send says it too. A send with nothing to name is "nothing new"
 * as before; a research without the feature as before. Invented data.
 */

const CODES = 'sync.notWritten.codes';
const DESKTOP = { width: 1440, height: 900 };

/** Took nothing: a citation kept (an older app), a main citation not set (skipped), a code the app does not know. */
const NOT_TAKEN = {
    ok: true, inbox: false, changes: 0, applied: 0, intake: 'R20261115101500123-a1b2',
    notWritten: [
        { kind: 'fact.uncite', person: 'P0003', fact: 'BIRT', source: 'S0001', why: 'report', code: 'cite.olderApp', params: { person: 'P0003', fact: 'BIRT', event: 'E0001', source: 'S0001' } },
        { kind: 'fact.edit', person: 'P0003', fact: 'DEAT', code: 'some.futureCode', params: { person: 'P0003', fact: 'DEAT' } },
    ],
    skipped: [{ n: 1, kind: 'fact.main', why: 'not cited', code: 'main.notCarried', params: { family: 'F0001', fact: 'MARR', source: 'S0001' } }],
};

/** The page runs on Playwright's clock: the edit's undo pill stands its 3 s to be read by `runFor`. */
async function sendAnswered(page: Page, body: unknown, features: string[]): Promise<FakeBridge> {
    await page.clock.install();
    await openResearch(page);
    const b = await fakeBridge(page, { features, syncReply: { status: 200, body } });
    await poll(page);
    await editJan(page, 'Kolín');
    await page.evaluate(() => window.Strom.UI.researchSyncAction('send'));
    await expect.poll(() => b.posts.length).toBe(1);
    // The send's answer is said once the edit's undo pill has stood its 3 s (it carries the pill's Undo).
    await page.clock.runFor(3000);
    return b;
}

const panel = (page: Page) => page.locator('#research-changes-panel');
const rows = (page: Page) => panel(page).locator('.research-changes-row.is-not-written');

test.describe('changes the research did not take, named', () => {
    test.use({ viewport: DESKTOP });

    test('took nothing, three named: "did not take 3 changes · Show", the list with three rows, the block', { tag: '@smoke' }, async ({ page }) => {
        await sendAnswered(page, NOT_TAKEN, [CODES, 'sync.removed']);
        const toast = page.locator('.toast');
        await expect(toast).toContainText('The research did not take 3 changes. They stay here in the app.');
        await expect(toast).not.toContainText('nothing new');
        await expect(toast.getByRole('button', { name: 'Show' })).toBeVisible();
        await toast.getByRole('button', { name: 'Show' }).click();

        await expect(panel(page).locator('.research-changes-section.is-warn')).toHaveText('Not written · 3');
        await expect(rows(page)).toHaveCount(3);
        const line = (i: number) => rows(page).nth(i).locator('.research-changes-line');
        const why = (i: number) => rows(page).nth(i).locator('.research-changes-why');
        await expect(line(0)).toHaveText('Jan Fíšek·Birth·Oddací matrika Čapkov');
        await expect(why(0)).toHaveText('citation kept in the research: this version of the app does not send removals yet');
        await expect(line(1)).toHaveText('Jan Fíšek·Death');
        await expect(why(1)).toHaveText('not taken');
        // The skipped main citation, by the research's family: the couple, the man first.
        await expect(line(2)).toHaveText('Josef Fíšek and Anna Svobodová·Marriage·Oddací matrika Čapkov');
        await expect(why(2)).toHaveText('main citation not set: the research did not take this citation');
        // No research mark on any of it; the person opens here.
        await expect(panel(page).locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);
        await rows(page).nth(1).locator('button[data-person]').click();
        await expect(panel(page)).toHaveCount(0);

        // The block of the send: "The research did not take 3 changes".
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', 'notWritten');
        await expect(block(page)).toContainText('The research did not take 3 changes');
        await expect(block(page)).not.toContainText('Written 0');
    });

    test('a source in a row opens its viewer', async ({ page }) => {
        await sendAnswered(page, NOT_TAKEN, [CODES]);
        await page.evaluate(() => window.Strom.UI.showResearchChanges('written'));
        await rows(page).nth(0).locator('button[data-source]').click();
        await expect(page.locator('#source-viewer-modal')).toHaveClass(/active/);
    });

    test('took nothing and named nothing: "nothing new" as before', async ({ page }) => {
        await sendAnswered(page, { ok: true, inbox: false, changes: 0, applied: 0, intake: 'R20261115101500123-a1b3' }, [CODES]);
        await expect(page.locator('.toast')).toHaveText(/The research took nothing new from this send\./);
        await openResearchMenu(page);
        await expect(block(page)).not.toHaveAttribute('data-state', 'notWritten');
    });

    test('a research without the feature: as before (no codes, "nothing new", the old reasons)', async ({ page }) => {
        await sendAnswered(page, NOT_TAKEN, ['sync.removed']);
        // Today's last word on such a send: the skipped change's toast (it follows "nothing new").
        await expect(page.locator('.toast')).toHaveText(/skipped 1 change/);
        await page.evaluate(() => window.Strom.UI.showResearchChanges('written'));
        // Today's rows: Jan once by the first item, the second as his too, the skipped one not listed.
        await expect(rows(page)).toHaveCount(2);
        await expect(rows(page).locator('.research-changes-why')).toHaveText([
            'removed here only: the research noted the removal but deletes nothing by itself; it can be deleted in the research',
            'The research gave no reason.',
        ]);
        await expect(panel(page).locator('[data-kind="coded"]')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await openResearchMenu(page);
        await expect(block(page)).toContainText('Written 0, not written 2');
    });
});

for (const v of [
    { name: 'phone 390', size: { width: 390, height: 844 } },
    { name: 'phone sideways 844', size: { width: 844, height: 390 } },
    { name: 'tablet 1024', size: { width: 1024, height: 768 } },
    { name: 'desktop 1440', size: { width: 1440, height: 900 } },
]) {
    for (const dark of [false, true]) {
        test(`German, ${v.name}${dark ? ', dark' : ''}: the toast, the list and the block fit`, async ({ page }) => {
            await page.setViewportSize(v.size);
            if (dark) await page.emulateMedia({ colorScheme: 'dark' });
            await seedSetting(page, 'language', 'de');
            await sendAnswered(page, NOT_TAKEN, [CODES]);
            const toast = page.locator('.toast');
            await expect(toast).toContainText('Die Forschung hat 3 Änderungen nicht übernommen. Die Änderungen bleiben hier in der App.');
            const tb = (await toast.boundingBox())!;
            expect(tb.x).toBeGreaterThanOrEqual(0);
            expect(tb.x + tb.width).toBeLessThanOrEqual(v.size.width);
            await page.evaluate(() => window.Strom.UI.showResearchChanges('written'));
            await expect(rows(page)).toHaveCount(3);
            await expect(rows(page).nth(1).locator('.research-changes-why')).toHaveText('nicht übernommen');
            const pb = (await panel(page).boundingBox())!;
            expect(pb.x).toBeGreaterThanOrEqual(0);
            expect(pb.x + pb.width).toBeLessThanOrEqual(v.size.width);
            for (let i = 0; i < 3; i++) {
                const row = (await rows(page).nth(i).boundingBox())!;
                expect(row.x + row.width).toBeLessThanOrEqual(pb.x + pb.width + 0.5);
                // Nothing in the row runs past it.
                const spill = await rows(page).nth(i).evaluate(el => [...el.querySelectorAll('*')].some(c => {
                    const r = c.getBoundingClientRect(), o = el.getBoundingClientRect();
                    return r.width > 0 && (r.right > o.right + 0.5 || r.left < o.left - 0.5);
                }));
                expect(spill).toBe(false);
            }
            // The reason is legible: its colour differs from the row's background.
            const [fg, bg] = await rows(page).nth(0).evaluate(el => [getComputedStyle(el.querySelector('.research-changes-why')!).color, getComputedStyle(el).backgroundColor]);
            expect(fg).not.toBe(bg);
            expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
            await page.keyboard.press('Escape');
            await openResearchMenu(page);
            await expect(block(page)).toContainText('3 Änderungen nicht übernommen');
            const bb = (await block(page).boundingBox())!;
            expect(bb.x + bb.width).toBeLessThanOrEqual(v.size.width);
        });
    }
}

/**
 * An app's own record the research did not keep (spec 168 U4: `app.record`,
 * `app.unreadable` / `app.tooLarge`): its row names the list or the view as
 * the tree has it and says why, never as a change of a person. Invented data.
 */
const LIST_NAME = 'Lhoťákovi z Dolního Kokrháčova';
const VIEW_NAME = 'Křty a sňatky Kokrháčov 1850–1899';
const RECORDS_NOT_TAKEN = {
    ok: true, inbox: false, changes: 0, applied: 0, intake: 'R20261207101500123-c3d4',
    notWritten: [
        { kind: 'app.record', why: 'report', code: 'app.unreadable', params: { kind: 'list', id: 'pl-kokrhacov' } },
        { kind: 'app.record', why: 'report', code: 'app.tooLarge', params: { kind: 'view', id: 'tv-kokrhacov' } },
    ],
};

async function seedRecords(page: Page): Promise<void> {
    await page.evaluate(({ list, view }) => {
        const d = window.Strom.DataManager.getData() as unknown as Record<string, unknown>;
        d.personLists = [{ id: 'pl-kokrhacov', name: list, personIds: [], updated: '2026-12-06T09:14:03.120Z' }];
        d.tableViews = [{ id: 'tv-kokrhacov', name: view, rows: 'persons', columns: [] }];
    }, { list: LIST_NAME, view: VIEW_NAME });
}

async function shot(page: Page, name: string): Promise<void> {
    const dir = process.env.STROM_SHOTS_DIR;
    if (dir) await page.screenshot({ path: `${dir}/${name}.png` });
}

test.describe('an app\'s own record the research did not keep', () => {
    test.use({ viewport: DESKTOP });

    test('the list and the view named as the tree has them, each with its reason', async ({ page }) => {
        await page.clock.install();
        await openResearch(page);
        await seedRecords(page);
        const b = await fakeBridge(page, { features: [CODES], syncReply: { status: 200, body: RECORDS_NOT_TAKEN } });
        await poll(page);
        await editJan(page, 'Kolín');
        await page.evaluate(() => window.Strom.UI.researchSyncAction('send'));
        await expect.poll(() => b.posts.length).toBe(1);
        await page.clock.runFor(3000);
        await page.evaluate(() => window.Strom.UI.showResearchChanges('written'));
        const rec = panel(page).locator('.research-changes-row[data-kind="app-record"]');
        await expect(rec).toHaveCount(2);
        await expect(rec.nth(0).locator('.research-changes-type')).toHaveText('list of people');
        await expect(rec.nth(0).locator('.research-changes-name')).toHaveText(LIST_NAME);
        await expect(rec.nth(0).locator('.research-changes-why')).toHaveText('the research could not read it; it stays only here in the app');
        await expect(rec.nth(1).locator('.research-changes-type')).toHaveText('table view');
        await expect(rec.nth(1).locator('.research-changes-name')).toHaveText(VIEW_NAME);
        await expect(rec.nth(1).locator('.research-changes-why')).toContainText("over the research's limit");
        await expect(panel(page)).not.toContainText('removed');
    });
});

for (const v of [
    { name: '390', size: { width: 390, height: 844 } },
    { name: '1024', size: { width: 1024, height: 768 } },
    { name: '1440', size: { width: 1440, height: 900 } },
]) {
    for (const dark of [false, true]) {
        test(`German, ${v.name}${dark ? ', dark' : ''}: the rows of the app's own records fit`, async ({ page }) => {
            await page.setViewportSize(v.size);
            if (dark) await page.emulateMedia({ colorScheme: 'dark' });
            await seedSetting(page, 'language', 'de');
            await page.clock.install();
            await openResearch(page);
            await seedRecords(page);
            const b = await fakeBridge(page, { features: [CODES], syncReply: { status: 200, body: RECORDS_NOT_TAKEN } });
            await poll(page);
            await editJan(page, 'Kolín');
            await page.evaluate(() => window.Strom.UI.researchSyncAction('send'));
            await expect.poll(() => b.posts.length).toBe(1);
            await page.clock.runFor(3000);
            await page.evaluate(() => window.Strom.UI.showResearchChanges('written'));
            const rec = panel(page).locator('.research-changes-row[data-kind="app-record"]');
            await expect(rec).toHaveCount(2);
            await expect(rec.nth(0).locator('.research-changes-type')).toHaveText('Personenliste');
            await expect(rec.nth(0).locator('.research-changes-name')).toHaveText(LIST_NAME);
            await expect(rec.nth(1).locator('.research-changes-why')).toContainText('über der Grenze der Forschung');
            const pb = (await panel(page).boundingBox())!;
            expect(pb.x).toBeGreaterThanOrEqual(0);
            expect(pb.x + pb.width).toBeLessThanOrEqual(v.size.width);
            for (let i = 0; i < 2; i++) {
                const spill = await rec.nth(i).evaluate(el => [...el.querySelectorAll('*')].some(c => {
                    const r = c.getBoundingClientRect(), o = el.getBoundingClientRect();
                    return r.width > 0 && (r.right > o.right + 0.5 || r.left < o.left - 0.5);
                }));
                expect(spill).toBe(false);
            }
            expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
            await shot(page, `zaznamy-${v.name}-${dark ? 'dark' : 'light'}`);
        });
    }
}

/**
 * A change the research refused goes again with the next send, so "What will be sent" lists it with its reason,
 * never "in step with the research" (1222): after a send that counted it, by hand and in the count of the list.
 */
const REFUSED = {
    ok: true, inbox: false, changes: 1, applied: 0, intake: 'R20261222101500123-e5f6', notWritten: [],
    skipped: [{ n: 1, kind: 'fact.edit', why: 'shared number', code: 'event.shared-number', person: 'P0003', fact: 'BIRT', params: { person: 'P0003', fact: 'BIRT', event: 'E0001' } }],
};
const again = (page: Page) => panel(page).locator('ul[data-group="again"] .research-changes-row');
const sendPanel = (page: Page) => page.evaluate(() => window.Strom.UI.showResearchChanges('send'));

test.describe('a refused change in "What will be sent"', () => {
    test.use({ viewport: DESKTOP });

    test('listed as going again, sent from there; refused again it stays, written it is "nothing to send"', async ({ page }) => {
        const b = await sendAnswered(page, REFUSED, [CODES]);
        await sendPanel(page);
        await expect(again(page)).toHaveCount(1);
        await expect(again(page)).toContainText('Jan Fíšek');
        await expect(panel(page).locator('[data-section="again"]')).toHaveText('Not written before, sent again · 1');
        await expect(panel(page).locator('.research-changes-sub')).toHaveText('1 person');
        await expect(panel(page)).not.toContainText('in step with the research');
        // Still refused.
        await panel(page).locator('[data-act="send"]').click();
        await expect.poll(() => b.posts.length).toBe(2);
        await page.clock.runFor(3000);
        await sendPanel(page);
        await expect(again(page)).toHaveCount(1);
        // The cause is gone there: written, nothing left.
        b.syncReply = { status: 200, body: { ok: true, inbox: false, changes: 1, applied: 1, intake: 'R20261222101600123-e5f7', notWritten: [] } };
        await panel(page).locator('[data-act="send"]').click();
        await expect.poll(() => b.posts.length).toBe(3);
        await page.clock.runFor(3000);
        await sendPanel(page);
        await expect(again(page)).toHaveCount(0);
        await expect(panel(page)).toContainText('Nothing to send: the tree is in step with the research.');
        await expect(panel(page).locator('[data-act="send"]')).toHaveCount(0);
    });

    test('Send opens the list for it once; then it goes at once, until another change or another refusal', async ({ page }) => {
        const b = await sendAnswered(page, REFUSED, [CODES]);
        // (The tests' bridge sends without the preview; here it is on, as in the app.)
        await page.evaluate(() => {
            const key = Object.keys(localStorage).find(k => k.startsWith('strom-research-auto:'))!;
            localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), skipPreview: undefined }));
        });
        const send = (): Promise<void> => page.evaluate(() => window.Strom.UI.researchActionSend());
        await send();
        await expect(again(page)).toHaveCount(1);
        await expect(panel(page).locator('[data-note="again"]')).toContainText('until it is fixed in the research');
        await panel(page).locator('[data-act="send"]').click();
        await expect.poll(() => b.posts.length).toBe(2);
        await page.clock.runFor(3000);
        // The same refusal, listed already: sent with no preview; the list stays within reach.
        await send();
        await expect.poll(() => b.posts.length).toBe(3);
        await expect(panel(page)).toHaveCount(0);
        await page.clock.runFor(3000);
        await openResearchMenu(page);
        await expect(page.locator('#research-item-send')).not.toContainText('…');
        await expect(page.locator('#research-item-changes')).toHaveCount(1);
        await page.keyboard.press('Escape');
        // A change of one's own: previewed as always; another thing refused with it: the list once more.
        await editJan(page, 'Brno');
        await send();
        await expect(panel(page).locator('ul[data-group="persons"] .research-changes-row')).toHaveCount(1);
        b.syncReply = { status: 200, body: { ...REFUSED, intake: 'R20261222101700123-e5f8',
            skipped: [{ ...REFUSED.skipped[0], fact: 'DEAT', params: { person: 'P0003', fact: 'DEAT', event: 'E0002' } }] } };
        await panel(page).locator('[data-act="send"]').click();
        await expect.poll(() => b.posts.length).toBe(4);
        await page.clock.runFor(3000);
        await send();
        await expect(again(page)).toHaveCount(1);
        expect(b.posts.length).toBe(4);
    });

    test('taken back here since: the change since is the row, not the refused one', async ({ page }) => {
        await sendAnswered(page, REFUSED, [CODES]);
        await editJan(page, 'Brno');
        await sendPanel(page);
        await expect(panel(page).locator('ul[data-group="persons"] .research-changes-row')).toHaveCount(1);
        await expect(again(page)).toHaveCount(0);
    });
});

for (const width of [390, 1024, 1440]) {
    for (const dark of [false, true]) {
        test(`German, ${width}${dark ? ', dark' : ''}: the refused change in the list to send fits`, async ({ page }, info) => {
            await page.setViewportSize({ width, height: 844 });
            if (dark) await page.emulateMedia({ colorScheme: 'dark' });
            await seedSetting(page, 'language', 'de');
            await sendAnswered(page, REFUSED, [CODES]);
            await page.evaluate(() => {
                const dm = window.Strom.DataManager;
                const jan = (Object.values(dm.getData().persons) as { id: string; firstName: string }[]).find(p => p.firstName === 'Jan')!;
                dm.updatePerson(jan.id as never, { firstName: 'Johann Nepomuk Maximilian', lastName: 'Fíšek' } as never);
            });
            await sendPanel(page);
            await expect(again(page)).toHaveCount(1);
            expect(await panel(page).evaluate(el => [el, ...el.querySelectorAll<HTMLElement>('.research-changes-body, .research-changes-row, .research-changes-section, .research-changes-foot')]
                .filter(x => x.scrollWidth > x.clientWidth + 1).length)).toBe(0);
            const box = (await panel(page).boundingBox())!;
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width).toBeLessThanOrEqual(width);
            await page.screenshot({ path: process.env.STROM_SHOTS_DIR ? `${process.env.STROM_SHOTS_DIR}/send-again-de-${width}${dark ? '-dark' : ''}.png` : info.outputPath(`send-again-de-${width}${dark ? '-dark' : ''}.png`) });
        });
    }
}
