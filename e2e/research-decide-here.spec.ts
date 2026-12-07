import { test, expect, Page, Request } from '@playwright/test';
import { card } from './helpers.js';
import { BRIDGE, HEAD, NEW_HEAD, UUID, HERE_DEVICE, block, openResearchMenu, pairHere, poll } from './research-bridge.js';
import { setupConflict, openKnows, openEdit, cardOf, side, tag, panel, choice, editJosef, janBirth, decideSide, decidePanel } from './research-conflict.js';

/**
 * Deciding a conflict on the research's computer as the app paired here
 * (spec 174 U4 §7, §9): the decision goes sealed through the bridge's
 * `POST /device/x` (the fake research opens it with the pairing's key, as
 * the research does) and never straight; its commit keeping the app's value
 * is the tree's own — the research's new head taken, no "The research has a
 * newer version" (K1.5); a page not paired sends no decision at all, sealed
 * or not. Invented data only (the Fíšek family, the code of the fake
 * research's window).
 */

const linkHead = (page: Page, treeId: string) => page.evaluate(id => window.Strom.TreeManager.getTreeMetadata(id)?.research?.head, treeId);
const syncKind = (page: Page) => page.evaluate(() => window.Strom.UI.currentResearchSyncState().kind);

/** A decision that went to the bridge in any shape: sealed, straight, one or several. */
const DECIDING = /\/(device\/x|conflict\/(?!keep(?:[/?]|$))[^/?]+|hypothesis\/[^/?]+|(?:device\/)?decide)(?:[/?]|$)/;

/** Every request the page made to the research's bridge (method and path under the token). */
function bridgeRequests(page: Page): string[] {
    const seen: string[] = [];
    page.on('request', (req: Request) => {
        if (!req.url().startsWith(BRIDGE) || req.method() === 'OPTIONS') return;
        seen.push(`${req.method()} ${new URL(req.url()).pathname.split('/').slice(2).join('/')}`);
    });
    return seen;
}

test.describe('a conflict decided as the app paired here', () => {
    test.use({ locale: 'en-US', viewport: { width: 1280, height: 900 } });

    test('Keep goes sealed through device/x as the paired device, never straight; the research\'s commit is the tree\'s own: in step, no newer version', async ({ page }) => {
        const seen = bridgeRequests(page);
        const { bridge, decide, treeId } = await setupConflict(page);
        await expect(card(page, 'Jan').locator('.card-signal')).toHaveText('≠');
        await openKnows(page);
        // As the research answers a decision: its commit and the head it was made on.
        decide.replies.push({ status: 200, body: { decided: 'X0007', take: 'user', head: NEW_HEAD, parent: HEAD, written: 'E0102', person: 'P0003' },
            then: { head: NEW_HEAD, janState: 'decided', janDecision: '1865' } });
        await decideSide(page, 'user');
        await expect(cardOf(page)).toHaveAttribute('data-state', 'kept');
        expect(decide.asks).toEqual([{ id: 'X0007', body: { take: 'user' } }]);
        // Sealed with the pairing's key, as the device the research named, for this research's tree.
        expect(bridge.here!.tunnelled).toEqual([{ m: 'POST', p: 'device/conflict/X0007', tree: UUID, b: { take: 'user' } }]);
        expect(bridge.here!.deviceId).toBe(HERE_DEVICE);
        expect(seen.filter(r => DECIDING.test(`/${r.split(' ')[1]}`))).toEqual(['POST device/x']);
        expect(decide.unsealed).toEqual([]);
        // The tree in step with the research's new version: its head the tree's, nothing newer to load.
        await expect.poll(() => linkHead(page, treeId)).toBe(NEW_HEAD);
        expect(await janBirth(page)).toBe('1865');
        await page.locator('#person-research-close').click();
        await poll(page);
        await openResearchMenu(page);
        // In step (a version just loaded quietly says so as `loaded`), never a newer version.
        await expect(block(page)).toHaveAttribute('data-state', /^(inSync|loaded)$/);
        await expect(block(page)).not.toContainText('newer version');
    });

    test('Keep with an edit not sent yet: the research\'s commit still the tree\'s own — the edit waits to be sent, nothing newer; undone, in step', async ({ page }) => {
        const { decide, treeId } = await setupConflict(page);
        await editJosef(page);
        await openKnows(page);
        decide.replies.push({ status: 200, body: { decided: 'X0007', take: 'user', head: NEW_HEAD, parent: HEAD }, then: { head: NEW_HEAD, janState: 'decided' } });
        await decideSide(page, 'user');
        await expect(cardOf(page)).toHaveAttribute('data-state', 'kept');
        // Nothing loads over the edit, yet the research's new head is the tree's: only the edit is to send.
        await expect.poll(() => linkHead(page, treeId)).toBe(NEW_HEAD);
        await poll(page);
        expect(await syncKind(page)).toBe('unsent');
        await expect(card(page, 'Jan').locator('.card-signal')).toHaveCount(0);
        // Ctrl+Z undoes the edit (never the decision): the tree as the research has it.
        await page.locator('#person-research-close').click();
        await page.keyboard.press('ControlOrMeta+z');
        await expect.poll(() => page.evaluate(() => window.Strom.DataManager.getAllPersons().find(p => p.firstName === 'Josef')!.birthPlace ?? '')).toBe('');
        await poll(page);
        expect(await syncKind(page)).toBe('inSync');
        await expect(card(page, 'Jan').locator('.card-signal')).toHaveCount(0);
    });

    test('Take: the research\'s value comes only with its version — its head not taken before that, the version loaded as before', async ({ page }) => {
        const { decide, treeId } = await setupConflict(page);
        await openKnows(page);
        decide.replies.push({ status: 200, body: { decided: 'X0007', take: 'research', head: NEW_HEAD, parent: HEAD },
            then: { head: NEW_HEAD, janState: 'decided', janBirth: '3 FEB 1865', janDecision: '3 FEB 1865' } });
        await decideSide(page, 'research');
        await expect(cardOf(page)).toHaveAttribute('data-state', 'taken');
        // Loaded (only this value differs): the research's value and its head together.
        await expect.poll(() => janBirth(page)).toBe('1865-02-03');
        expect(await linkHead(page, treeId)).toBe(NEW_HEAD);
        expect(decide.asks).toEqual([{ id: 'X0007', body: { take: 'research' } }]);
    });
});

test.describe('not paired here: no decision leaves the page', () => {
    test.use({ locale: 'en-US', viewport: { width: 1280, height: 900 } });

    test('a research with decide.here and a page not paired: the card and the field\'s panel send nothing to the bridge — neither sealed nor straight', async ({ page }) => {
        const seen = bridgeRequests(page);
        const { bridge, decide } = await setupConflict(page, { paired: false });
        expect(await page.evaluate(() => window.Strom.UI.researchConflictDecideMode())).toBe('pair');
        await openKnows(page);
        await cardOf(page).locator('.prc-choice').first().click();
        await cardOf(page).locator('.prc-choice').last().click();
        await page.locator('#person-research-close').click();
        await openEdit(page);
        await tag(page).click();
        await expect(panel(page)).toBeVisible();
        await decidePanel(page, 'user');
        // Whatever the card offers before the pairing, no decision is asked of the research by this page.
        const decided = await page.evaluate(() => window.Strom.UI.postDecide('conflict', 'X0007', { take: 'user' }));
        expect(decided).toMatchObject({ ok: false, code: 'unpaired' });
        await poll(page);
        expect(seen.filter(r => DECIDING.test(`/${r.split(' ')[1]}`))).toEqual([]);
        expect(decide.asks).toEqual([]);
        expect(decide.unsealed).toEqual([]);
        expect(bridge.here?.tunnelled ?? []).toEqual([]);
    });

    test('a pairing the research forgot (401 device.unpaired): nothing decided, the pairing forgotten here — the card asks for it again', async ({ page }) => {
        const { bridge, decide } = await setupConflict(page);
        expect(await page.evaluate(() => window.Strom.UI.researchConflictDecideMode())).toBe('here');
        bridge.here!.x = 'unpaired';
        await openKnows(page);
        await decideSide(page, 'user');
        // Not decided: the card offers to pair again (spec 174 U4 §7), the side chosen kept, nothing sent.
        await expect(cardOf(page)).toHaveAttribute('data-state', 'pair');
        await expect(cardOf(page).locator('.prc-line--warn')).toHaveText('The pairing with the research no longer holds; the decision was not sent.');
        await expect(cardOf(page).locator('[data-send]')).toHaveText('Pair and send');
        await expect(side(page, 'user').locator('.prc-choice')).toBeChecked();
        expect(decide.asks).toEqual([]);
        expect(bridge.here!.tunnelled).toEqual([]);
        await expect.poll(() => page.evaluate(() => window.Strom.UI.researchConflictDecideMode())).toBe('pair');
        // Paired again by the code of the research's window: decided sealed.
        await pairHere(page);
        expect(await page.evaluate(() => window.Strom.UI.researchConflictDecideMode())).toBe('here');
    });

    test('a wrong code: refused with the tries left, nothing kept; the right one pairs', async ({ page }) => {
        const { bridge } = await setupConflict(page, { paired: false });
        const r = await page.evaluate(async () => {
            const ui = window.Strom.UI;
            const s = await ui.researchHerePairStart();
            const wrong = await ui.researchHerePairFinish('000000');
            return { started: s.ok, wrong };
        });
        expect(r.started).toBe(true);
        expect(r.wrong).toMatchObject({ ok: false, code: 'pair.code', left: 4 });
        expect(await page.evaluate(() => window.Strom.UI.researchConflictDecideMode())).toBe('pair');
        expect(bridge.here!.key).toBeNull();
        await pairHere(page);
        expect(await page.evaluate(() => window.Strom.UI.researchConflictDecideMode())).toBe('here');
    });
});
