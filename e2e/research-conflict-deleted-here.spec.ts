import { test, expect, Page } from '@playwright/test';
import { NEW_HEAD } from './research-bridge.js';
import { DECIDE_FEATURES, cardOf, conflictGed, conflictOf, decideSide, openKnows, setupConflict } from './research-conflict.js';

/**
 * Something deleted in the app that the research asks about first (package
 * 1222, `sync.deleted`, `conflict.gone`): the reply of the send names it and
 * the question is read at once from the version not loaded, so it can be
 * decided on its card; the plain question before a load names what comes
 * back; a value a load brought back goes from the tree too, once it is
 * decided to take it off the research. Invented data only.
 */

const FEATURES = [...DECIDE_FEATURES, 'sync.deleted', 'conflict.gone'];
const OCCU = (state: 'open' | 'decided' = 'open') => conflictOf('X0015', 'OCCU', 'weaver', '', undefined, state);
const FACT = ['1 OCCU weaver', '2 DATE 1865'];
const occupations = (page: Page) => page.evaluate(() => (window.Strom.DataManager.getAllPersons().find(p => p.firstName === 'Jan')!.events ?? []).filter(e => e.type === 'occupation').length);

test.use({ locale: 'en-US', viewport: { width: 1280, height: 900 } });

test('asked about by the reply of a send: the card to decide it is there without a load; the load names what comes back', async ({ page }) => {
    const { bridge } = await setupConflict(page, { features: FEATURES, opened: { noBirthConflict: true, janFacts: FACT } });
    await page.evaluate(() => window.Strom.UI.researchChangesReady());
    expect(await occupations(page)).toBe(1);
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const jan = dm.getAllPersons().find(p => p.firstName === 'Jan')!;
        dm.removeLifeEvent(jan.id, jan.events!.find(e => e.type === 'occupation')!.id);
    });
    // The research keeps it and asks: its version still has the fact, with the question.
    bridge.syncReply = { status: 200, body: { ok: true, inbox: false, changes: 1, applied: 1, input: 'I0002', head: NEW_HEAD,
        conflicts: [{ id: 'X0015', person: 'P0003', fact: 'OCCU', gone: 'fact', take: true, sides: { user: '', research: 'weaver' } }] } };
    bridge.head = NEW_HEAD;
    bridge.treeGed = conflictGed({ head: NEW_HEAD, noBirthConflict: true, janFacts: FACT, janConflicts: OCCU() });
    await page.evaluate(() => { void window.Strom.UI.researchSendNow({ previewed: true }); });
    await expect.poll(() => bridge.posts.length).toBe(1);
    await expect.poll(() => page.evaluate(() => window.Strom.UI.researchHeld(window.Strom.TreeManager.getActiveTreeId()!)?.head)).toBe(NEW_HEAD);
    expect(await occupations(page)).toBe(0);
    await openKnows(page);
    await expect(cardOf(page, 'X0015')).toHaveAttribute('data-state', 'open');
    await page.locator('#person-research-close').click();
    // Loaded meanwhile: what was deleted here and comes back is named before it does.
    await page.evaluate(() => { void window.Strom.UI.researchActionLoadVersion(); });
    const asked = page.locator('#research-load-modal, #confirmation-modal.active').first();
    await expect(asked).toBeVisible();
    await expect(asked).toContainText('Jan Fíšek');
    await expect(asked).toContainText('Deleted here');
});

test('back by a load, then decided to take it off the research: it goes from the tree here too, the version loaded', async ({ page }) => {
    const { decide } = await setupConflict(page, { features: FEATURES, opened: { noBirthConflict: true, janFacts: FACT, janConflicts: OCCU() } });
    expect(await occupations(page)).toBe(1);
    await openKnows(page);
    decide.replies.push({ status: 200, body: { decided: 'X0015', take: 'user', head: NEW_HEAD }, then: { head: NEW_HEAD, noBirthConflict: true, janConflicts: OCCU('decided') } });
    await decideSide(page, 'user', 'X0015');
    await expect(cardOf(page, 'X0015')).toHaveAttribute('data-state', 'kept');
    await expect.poll(() => occupations(page)).toBe(0);
    expect(await page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.research?.head)).toBe(NEW_HEAD);
});
