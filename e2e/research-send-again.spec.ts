import { test, expect, Page } from '@playwright/test';
import { UUID, fakeBridge, openResearch, poll, researchGed, FakeBridge } from './research-bridge.js';

/**
 * What a send says and what stays due after another one (1222, findings of 3.41): something added, sent, sent again
 * (nothing new) and then deleted is a deletion to send, named, also after a reload; a person removed by an earlier
 * send is said removed by whose send, once; a list sent alone is written; "not written" goes with the next write.
 * Invented data.
 */

const ACCEPTS = { mode: 'archive', sync: { auto: 'mirror' }, sources: true, verified: true, media: null };

async function linked(page: Page, features: string[] = ['sync.deleted', 'contacts']): Promise<FakeBridge> {
    await page.clock.setFixedTime(new Date('2026-12-22T10:30:00Z'));
    await openResearch(page);
    const bridge = await fakeBridge(page, { accepts: ACCEPTS, links: ['send', 'open', 'live', 'app', 'setup', 'conflict'], features });
    await poll(page);
    return bridge;
}

/** The clock a minute on: each send at its own time. */
let minute = 30;
const later = (page: Page) => page.clock.setFixedTime(new Date(Date.UTC(2026, 11, 22, 10, ++minute)));
test.beforeEach(() => { minute = 30; });

/** The research writes `changes` with this answer (and has a version of its own then). */
function writes(bridge: FakeBridge, body: Record<string, unknown>): void {
    bridge.syncReply = { status: 200, body: { ok: true, inbox: false, changes: 1, applied: 1, input: 'I0074', ...body } };
    bridge.onWrite = () => {
        const head = String(bridge.posts.length).repeat(12);
        return { head, ged: researchGed(head) };
    };
}

async function send(page: Page, bridge: FakeBridge, body: Record<string, unknown> = {}, opts: Record<string, unknown> = {}): Promise<void> {
    await later(page);
    writes(bridge, body);
    const n = bridge.posts.length;
    await page.evaluate(o => window.Strom.UI.researchSendNow(o), { previewed: true, ...opts });
    expect(bridge.posts.length).toBe(n + 1);
}

const editJan = (page: Page, patch: Record<string, unknown>) => page.evaluate(p => {
    const D = window.Strom.DataManager;
    const jan = Object.values(D.getData().persons).find((x: any) => x.firstName === 'Jan') as any;
    D.updatePerson(jan.id, p as never);
}, patch);
const due = (page: Page) => page.evaluate(() => {
    const T = window.Strom.TreeManager;
    return !window.Strom.UI.researchSyncFingerprints(T.getActiveTreeId()!, T.getActiveTreeMetadata()!.research!).matchesBase;
});
const panel = (page: Page) => page.locator('#research-changes-panel');

for (const [what, on, off, named] of [
    ['an e-mail', { emails: ['jan@example.org'] }, { emails: [] }, 'email'],
    ['a story', { story: { text: 'Went to the mill every day.' } }, { story: undefined }, 'story'],
    ['a note', { notes: 'A miller.' }, { notes: '' }, 'note'],
    ['a date of death', { deathDate: '1910' }, { deathDate: '' }, 'death'],
] as const) {
    test(`${what} added, sent, sent again, then deleted: to send, and named, also after a reload`, async ({ page }) => {
        const bridge = await linked(page);
        expect(await due(page)).toBe(false);
        await editJan(page, on);
        await send(page, bridge);
        await send(page, bridge, { changes: 0, applied: 0 });
        await editJan(page, off);
        const named2 = async (): Promise<void> => {
            await expect(page.locator('#research-sync-send')).toBeVisible();
            expect(await due(page)).toBe(true);
            await page.evaluate(() => window.Strom.UI.showResearchChanges('send'));
            await expect(panel(page)).toContainText('Jan Fíšek');
            await expect(panel(page)).toContainText(new RegExp(named, 'i'));
            await page.keyboard.press('Escape');
            await expect(panel(page)).toHaveCount(0);
        };
        await named2();
        await page.reload();
        await page.waitForFunction(() => !!window.Strom?.TreeManager?.getActiveTreeMetadata()?.research);
        await poll(page);
        await named2();
        await send(page, bridge);
        await expect(page.locator('#research-sync-send')).toHaveCount(0);
    });
}

const REMOVED = { kind: 'person.removed', code: 'person.removed', person: 'P0003', why: 'removed', removedBy: 'I0042' };

for (const [whose, id, said] of [['this browser', null, 'from this browser'], ['another browser', 'zz-other', 'from another browser']] as const) {
    test(`a person removed by an earlier send of ${whose}: said so, once`, async ({ page }) => {
        const bridge = await linked(page, ['sync.removed', 'sync.notWritten.codes']);
        await editJan(page, { notes: 'One.' });
        await send(page, bridge);
        const own = /\n1 _STROM_CLIENT (\S+)/.exec(bridge.posts[0])![1];
        Object.assign(bridge.sends[0], { input: 'I0042', client: { id: id ?? own } });
        await poll(page);
        await editJan(page, { notes: 'Two.' });
        await send(page, bridge, { notWritten: [REMOVED] });
        const toast = page.locator('.toast', { hasText: 'Written 1, not written 1.' });
        await expect(toast).toBeVisible();
        await page.evaluate(() => window.Strom.UI.showResearchChanges('written'));
        await expect(panel(page).locator('.research-changes-row.is-not-written')).toContainText(`removed by an earlier send ${said}: not written`);
        await page.keyboard.press('Escape');
        // The next sends name them again: what was written is said, never the same note again.
        await toast.locator('.toast-close').click();
        await editJan(page, { notes: 'Three.' });
        await send(page, bridge, { notWritten: [REMOVED] });
        await expect(page.locator('.toast', { hasText: 'Written to the research, 1 change.' })).toBeVisible();
        await expect(toast).toHaveCount(0);
    });
}

test('"Written 1, not written 1" goes once a later send, by itself, is written whole', async ({ page }) => {
    const bridge = await linked(page);
    await editJan(page, { notes: 'One.' });
    await send(page, bridge, { notWritten: [{ kind: 'fact.changed', person: 'P0003', fact: 'BIRT', why: 'pick' }] });
    const toast = page.locator('.toast', { hasText: 'Written 1, not written 1.' });
    await expect(toast).toBeVisible();
    await editJan(page, { notes: 'Two.' });
    await later(page);
    writes(bridge, {});
    // (Written by itself: no toast of its own that would take the old one's place.)
    await page.evaluate(() => window.Strom.UI.postResearchSend(window.Strom.TreeManager.getActiveTreeId()!, { auto: true }));
    expect(bridge.posts).toHaveLength(2);
    await expect(toast).toHaveCount(0);
});

for (const before of [false, true]) {
    test(`a list sent alone${before ? ' after a send' : ''}: written, never "nothing new"; "Send, then load" asks nothing more`, async ({ page }) => {
        const bridge = await linked(page, ['sync.deleted', 'app.records']);
        if (before) {
            await editJan(page, { notes: 'One.' });
            await send(page, bridge);
        }
        const list = (name: string) => page.evaluate(n => { window.Strom.DataManager.createPersonList({ name: n, dynamic: false }); }, name);
        await list('Letters to write');
        await send(page, bridge, { changes: 0, applied: 0 });
        await expect(page.locator('.toast', { hasText: 'Written to the research, 1 change.' }).last()).toBeVisible();
        await expect(page.locator('.toast', { hasText: /nothing new/i })).toHaveCount(0);
        await list('Graves to visit');
        await send(page, bridge, { changes: 0, applied: 0 }, { thenLoad: true });
        const head = String(bridge.posts.length).repeat(12);
        await expect.poll(() => page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.research?.head)).toBe(head);
        await expect(page.locator('.dialog-confirm, #confirmation-modal.active')).toHaveCount(0);
        expect(bridge.posts[0]).toContain(UUID);
    });
}
