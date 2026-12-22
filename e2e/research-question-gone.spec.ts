import { test, expect, Page } from '@playwright/test';
import { card } from './helpers.js';
import { poll } from './research-bridge.js';
import { DECIDE_FEATURES, cardOf, conflictOf, openKnows, setupConflict, side } from './research-conflict.js';

/**
 * Questions by their ids alone (package 1222, the research's sections D–G):
 * one the research no longer lists — what was deleted came back by Undo and
 * was sent — goes from the list, the counts and the person's card; two
 * windows' values of one fact are two questions; a date and a place emptied
 * at once are one. Invented data only.
 */

const FEATURES = [...DECIDE_FEATURES, 'waiting.groups', 'sync.since', 'sync.base', 'sync.deleted', 'conflict.gone'];
const item = (id: string, extra: Record<string, unknown> = {}) => ({ id, what: 'Narození Jana Fíška', on: 'user', at: '2026-12-22T08:00:00Z', kind: 'conflict',
    section: 'decide', phase: 'todo', group: { key: 'conflicts', name: 'Conflicts', kind: 'other' }, person: 'P0003', take: true, fact: 'BIRT', actions: [], ...extra });
const janSignal = (page: Page) => card(page, 'Jan').locator(':is(.card-signal, .card-signal-stack)');
const rows = (page: Page) => page.locator('#research-overview li.research-overview__waiting-item[data-id^="X"]');

async function openOverview(page: Page): Promise<void> {
    await page.evaluate(() => window.Strom.UI.openResearchOverview());
    const head = page.locator('#research-overview').getByRole('button', { name: /^Conflicts · \d+/ });
    if (await head.count() && await head.getAttribute('aria-expanded') === 'false') await head.click();
}

test.use({ locale: 'en-US', viewport: { width: 1280, height: 900 } });

test('a question of the version loaded that the research no longer lists goes from the card, the dialog and the counts; listed again it is back', async ({ page }) => {
    const { bridge } = await setupConflict(page, { features: FEATURES, waiting: [item('X0021')],
        opened: { noBirthConflict: true, janConflicts: conflictOf('X0021', 'BIRT', '1866', '1865') } });
    await expect(janSignal(page)).toHaveAttribute('aria-label', /1 conflict/);
    await openKnows(page);
    await expect(cardOf(page, 'X0021')).toBeVisible();
    // Deleted, put back by Undo and sent: the research closed it by itself.
    bridge.waiting = [];
    await poll(page);
    await expect(cardOf(page, 'X0021')).toHaveCount(0);
    await page.evaluate(() => window.Strom.UI.closePersonResearchDialog());
    await expect(janSignal(page)).toHaveCount(0);
    await openOverview(page);
    await expect(rows(page)).toHaveCount(0);
    await page.evaluate(() => window.Strom.UI.closeResearchOverview());
    // An answer that once said less than there is: the next one brings it back.
    bridge.waiting = [item('X0021')];
    await poll(page);
    await expect(janSignal(page)).toHaveAttribute('aria-label', /1 conflict/);
});

test('the last write\'s question about something deleted, closed there by the Undo sent: no longer waits here', async ({ page }) => {
    const { bridge, treeId } = await setupConflict(page, { features: FEATURES, opened: { noBirthConflict: true } });
    await page.evaluate(id => {
        const key = `strom-research-auto:${id}`;
        const at = new Date(Date.now() - 60_000).toISOString();
        localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? '{}'),
            deletedSaid: { at, fingerprint: 'f1', removed: [], removedCount: 0, asks: [{ id: 'X0030', person: 'P0003', gone: 'fact', fact: 'OCCU' }], waiting: [], kept: [] } }));
    }, treeId);
    const asks = () => page.evaluate(id => window.Strom.UI.researchDeletedAsks(id as never).map((a: { id: string }) => a.id), treeId);
    expect(await asks()).toEqual(['X0030']);
    bridge.waiting = [item('X0030', { fact: 'value', gone: 'fact', sides: { user: 'remove', research: 'keep' } })];
    await poll(page);
    expect(await asks()).toEqual(['X0030']);
    bridge.waiting = [];
    await poll(page);
    expect(await asks()).toEqual([]);
});

test('two windows\' values of one birth are two questions: both shown, one settled leaves the other', async ({ page }) => {
    const { bridge } = await setupConflict(page, { features: FEATURES, waiting: [item('X0021'), item('X0022')],
        opened: { noBirthConflict: true, janConflicts: [...conflictOf('X0021', 'BIRT', '1866', '1865'), ...conflictOf('X0022', 'BIRT', '1866', '1867')] } });
    await openOverview(page);
    await expect(rows(page)).toHaveCount(2);
    await page.evaluate(() => window.Strom.UI.closeResearchOverview());
    await openKnows(page);
    await expect(side(page, 'user', 'X0021').locator('.prc-value')).toHaveText('1865');
    await expect(side(page, 'user', 'X0022').locator('.prc-value')).toHaveText('1867');
    bridge.waiting = [item('X0022')];
    await poll(page);
    await expect(cardOf(page, 'X0021')).toHaveCount(0);
    await expect(side(page, 'user', 'X0022').locator('.prc-value')).toHaveText('1867');
    await page.evaluate(() => window.Strom.UI.closePersonResearchDialog());
    await expect(janSignal(page)).toHaveAttribute('aria-label', /1 conflict/);
    await openOverview(page);
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toHaveAttribute('data-id', 'X0022');
});

test('a date and a place emptied at once: one question, with the value of the research', async ({ page }) => {
    await setupConflict(page, { features: FEATURES, waiting: [item('X0021', { sides: { user: '', research: '1866, Chlumy' } })],
        opened: { noBirthConflict: true, janConflicts: conflictOf('X0021', 'BIRT', '1866, Chlumy', '') } });
    await openOverview(page);
    await expect(rows(page)).toHaveCount(1);
    await page.evaluate(() => window.Strom.UI.closeResearchOverview());
    await openKnows(page);
    await expect(page.locator('#person-research-modal [data-conflict-card]')).toHaveCount(1);
    await expect(side(page, 'research', 'X0021').locator('.prc-value')).toContainText('1866');
});
