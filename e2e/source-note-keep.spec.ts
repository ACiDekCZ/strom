import { test, expect, type Page } from '@playwright/test';
import { NEW_HEAD, poll } from './research-bridge.js';
import { cardOf, decideSide, openKnows, setupConflict } from './research-conflict.js';

/**
 * A source's note edited here and not sent yet is not overwritten without a
 * word when the research's version is loaded quietly after a decision made in
 * the app (that load asks nothing). It stays, and still waits to be sent. A
 * note already sent and written there is not kept over the research's version
 * (an older research takes no note: 0 changes), so it is never sent again and
 * again. Invented data only.
 */

const note = (page: Page) => page.evaluate(() => Object.values(window.Strom.DataManager.getData().sources ?? {}).find(s => s.refn === 'S0001')!.note ?? '');
const setNote = (page: Page, text: string) => page.evaluate(t => {
    const dm = window.Strom.DataManager;
    const src = Object.values(dm.getData().sources ?? {}).find(s => s.refn === 'S0001')!;
    dm.updateSource(src.id, { note: t });
}, text);
const state = (page: Page) => page.evaluate(() => window.Strom.UI.currentResearchSyncState().kind);
const linkHead = (page: Page, id: string) => page.evaluate(t => window.Strom.TreeManager.getTreeMetadata(t as never)?.research?.head, id);

const taken = { head: NEW_HEAD, janBirth: '3 FEB 1865', janState: 'decided' as const, janDecision: '3 FEB 1865 (S0001)' };

async function takeResearch(page: Page, decide: Awaited<ReturnType<typeof setupConflict>>['decide'], treeId: string, sourceNote: string): Promise<void> {
    await openKnows(page);
    decide.replies.push({ status: 200, body: { decided: 'X0007', take: 'research', head: NEW_HEAD }, then: { ...taken, sourceNote } });
    await decideSide(page, 'research');
    await expect(cardOf(page)).toHaveAttribute('data-state', 'taken');
    await expect.poll(() => linkHead(page, treeId)).toBe(NEW_HEAD);
}

test.describe('a source\'s note edited here and a quiet load', () => {
    test.use({ locale: 'en-US', viewport: { width: 1280, height: 900 } });

    for (const [what, was, now] of [['edited', 'Old note', 'Edited note'], ['new', '', 'New note'], ['deleted', 'Old note', '']]) {
        test(`${what}: stays after the research's value is taken, and still waits to be sent`, async ({ page }) => {
            const { decide, treeId } = await setupConflict(page, { opened: { sourceNote: was } });
            expect(await note(page)).toBe(was);
            await setNote(page, now);
            await takeResearch(page, decide, treeId, was);
            expect(await note(page)).toBe(now);
            await poll(page);
            expect(await state(page)).toBe('unsent');
        });
    }

    test('the research changed another line of the note: both are there', async ({ page }) => {
        const { decide, treeId } = await setupConflict(page, { opened: { sourceNote: 'one\ntwo\nthree' } });
        await setNote(page, 'one here\ntwo\nthree');
        await takeResearch(page, decide, treeId, 'one\ntwo\nthree\nfour');
        expect(await note(page)).toBe('one here\ntwo\nthree\nfour');
    });

    test('sent and written there with nothing taken (an older research): its version as it is, nothing left to send', async ({ page }) => {
        const { decide, treeId } = await setupConflict(page, { opened: { sourceNote: 'Old note' } });
        await setNote(page, 'Edited note');
        await page.evaluate(id => {
            const tm = window.Strom.TreeManager;
            const link = tm.getTreeMetadata(id as never)!.research!;
            const fp = window.Strom.UI.researchSyncFingerprints(id as never, link).current;
            const at = new Date().toISOString();
            tm.patchResearchLink(id as never, { sent: { fingerprint: fp, at, closedAt: at, changes: 0, head: link.head ?? '', state: 'written', conflicts: 0, intake: 'R1' } });
        }, treeId);
        await takeResearch(page, decide, treeId, 'Old note');
        expect(await note(page)).toBe('Old note');
        await poll(page);
        expect(await state(page)).not.toBe('unsent');
    });

    test('an untouched tree: nothing to send after the load', async ({ page }) => {
        const { decide, treeId } = await setupConflict(page, { opened: { sourceNote: 'Old note' } });
        await takeResearch(page, decide, treeId, 'Old note');
        expect(await note(page)).toBe('Old note');
        await poll(page);
        expect(await state(page)).not.toBe('unsent');
    });
});
