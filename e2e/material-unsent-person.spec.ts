import { test, expect, Page } from '@playwright/test';
import {
    fakeBridge, fakeMaterial, materialFile, materialSha, MATERIAL_FEATURES, openResearch, poll, researchGed, UUID, BRIDGE,
    FakeBridge, FakeMaterial,
} from './research-bridge.js';

/**
 * A person taken off a file of the tree here stays off until the send (1220, app.md 549): the research names
 * the person at the tree's file through its links from the last send (`origin: 'app'`, `links`) until the send
 * is written, so a list read from the research meanwhile put the person back. The materials leave them out with
 * "Waiting to be sent"; a written send reads the list again (the research retracted the link); a send whose
 * removal the research did not take brings the person back, and the toast says it was not written. Invented data.
 */

const DESKTOP = { width: 1440, height: 900 };
const MEDIA_ACCEPTS = { sync: { auto: 'off' }, sources: true, verified: true, media: { max: 500 * 1024 * 1024, region: true } };
const PEOPLE = { P0001: 'Josef Fíšek', P0002: 'Anna Svobodová', P0003: 'Jan Fíšek' };
/** The research keeps the app's files and links them (`media.app`, `material.links`). */
const FEATURES = [...MATERIAL_FEATURES, 'media.app', 'material.links'];
const PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const NEXT_HEAD = 'a1a1a1a1a1a1';
const LATER_HEAD = 'b2b2b2b2b2b2';

const win = (page: Page) => page.locator('#materials-modal');
const tile = (page: Page) => win(page).locator('.mw-tile', { hasText: 'scan-1.jpg' }).first();
const tag = (page: Page) => tile(page).locator('.mw-unsent-tag');
const materialGets = (b: FakeBridge) => (b.seen ?? []).filter(x => /^GET \/material(\?|$)/.test(x)).length;

/** The tree's file I0001 at Jan, sent (the research links it to Jan through the tree); the materials window open. */
async function setup(page: Page): Promise<{ material: FakeMaterial; bridge: FakeBridge }> {
    await page.setViewportSize(DESKTOP);
    const material = fakeMaterial({
        files: [materialFile(1, { persons: ['P0003'], origin: 'app', links: [{ type: 'person', ref: 'P0003' }] }), materialFile(2)],
        people: PEOPLE,
    });
    const bridge = await fakeBridge(page, {
        accepts: MEDIA_ACCEPTS, features: FEATURES, material, treeGed: researchGed(),
        syncReply: { status: 200, body: { ok: true, inbox: false, changes: 1, applied: 1 } },
        onWrite: () => ({ head: NEXT_HEAD, ged: researchGed(NEXT_HEAD) }),
    });
    await openResearch(page, { media: true });
    await page.evaluate(({ uuid, base, accepts }) => {
        localStorage.setItem(`strom-research-bridge:${uuid}`, JSON.stringify({ base, accepts }));
    }, { uuid: UUID, base: BRIDGE, accepts: MEDIA_ACCEPTS });
    await page.evaluate(({ px, sha }) => {
        const dm = window.Strom.DataManager;
        const jan = (Object.values(dm.getData().persons) as { id: string; firstName: string }[]).find(p => p.firstName === 'Jan')!.id;
        dm.addAttachment(jan as never, { name: 'scan-1.jpg', mimeType: 'image/png', dataUrl: px, sizeBytes: 70,
            original: { sha256: sha, name: 'scan-1.jpg', mimeType: 'image/jpeg', bytes: 400_001 } } as never);
    }, { px: PX, sha: materialSha('I0001') });
    await poll(page);
    // The attachment goes to the research: the research's version has it at Jan from now on.
    await page.evaluate(() => window.Strom.UI.researchSendNow());
    await expect.poll(() => sentState(page)).toBe('written');
    await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({}));
    await expect(win(page)).toBeVisible();
    await expect(tile(page)).toContainText('Jan Fíšek');
    await expect(tag(page)).toHaveCount(0);
    return { material, bridge };
}

const sentState = (page: Page) => page.evaluate(() => {
    const tm = window.Strom.TreeManager;
    return tm.getTreeMetadata(tm.getActiveTreeId()!)?.research?.sent?.state ?? '';
});

/** Jan taken off the tree's file here (as "Remove from this person" does after the research's write). */
async function takeJanOff(page: Page): Promise<void> {
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const jan = (Object.values(dm.getData().persons) as { id: string; firstName: string }[]).find(p => p.firstName === 'Jan')!.id;
        const att = (Object.values(dm.getData().media ?? {}) as { id: string; name: string }[]).find(a => a.name === 'scan-1.jpg')!;
        dm.removeMediaPerson([att.id], jan as never);
    });
}

/** The research's list read again (as the window does when it opens or the research comes back). */
async function readListAgain(page: Page, bridge: FakeBridge): Promise<void> {
    const before = materialGets(bridge);
    // mwLoad does nothing while the window's own loading still runs (a loaded machine): call it again until it reads.
    await expect(async () => {
        await page.evaluate(() => (window.Strom.UI as unknown as { mwLoad(): Promise<void> }).mwLoad());
        expect(materialGets(bridge)).toBeGreaterThan(before);
    }).toPass({ timeout: 15_000 });
}

test.describe('A person taken off a file of the tree stays off until the send (1220)', () => {
    test('read from the research before the send: still without the person, "Waiting to be sent"; written: read again, no tag', async ({ page }) => {
        const { material, bridge } = await setup(page);
        await takeJanOff(page);
        await expect(tile(page)).not.toContainText('Jan Fíšek');
        await expect(tag(page)).toHaveText('Waiting to be sent');
        await expect(tag(page)).toHaveAttribute('title', /Jan Fíšek/);

        // The research still links Jan through the tree: a list read now names him.
        await readListAgain(page, bridge);
        await expect(tile(page)).not.toContainText('Jan Fíšek');
        await expect(tag(page)).toHaveText('Waiting to be sent');
        // Reopened, the same.
        await page.keyboard.press('Escape');
        await expect(win(page)).toBeHidden();
        await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({}));
        await expect(tile(page)).not.toContainText('Jan Fíšek');
        await expect(tag(page)).toHaveText('Waiting to be sent');

        // Sent and written: the research retracts the link when it takes the send in; the list is read again.
        bridge.onWrite = () => {
            const f = material.files.find(x => x.id === 'I0001')!;
            f.links = [];
            f.persons = [];
            return { head: LATER_HEAD, ged: researchGed(LATER_HEAD) };
        };
        const gets = materialGets(bridge);
        await page.evaluate(() => window.Strom.UI.researchSendNow());
        await expect.poll(() => bridge.posts.length).toBe(2);
        await expect.poll(() => materialGets(bridge)).toBeGreaterThan(gets);
        await expect(tag(page)).toHaveCount(0);
        await expect(tile(page)).not.toContainText('Jan Fíšek');
        await expect(tile(page)).toContainText('No person');
    });

    test('the research does not take the removal: the person is back after the send, the toast says it was not written', async ({ page }) => {
        const { bridge } = await setup(page);
        await takeJanOff(page);
        await readListAgain(page, bridge);
        await expect(tile(page)).not.toContainText('Jan Fíšek');
        await expect(tag(page)).toHaveText('Waiting to be sent');

        // Written, but the removal kept there (the research's link to Jan stays).
        bridge.syncReply = { status: 200, body: { ok: true, inbox: false, changes: 1, applied: 0,
            notWritten: [{ kind: 'media.remove', person: 'P0003', fact: 'OBJE', why: 'kept' }] } };
        bridge.onWrite = () => ({ head: LATER_HEAD, ged: researchGed(LATER_HEAD) });
        await page.evaluate(() => window.Strom.UI.researchSendNow());
        await expect.poll(() => bridge.posts.length).toBe(2);
        await expect(page.locator('.toast', { hasText: /not written|did not take/ })).toBeVisible();
        await expect(tile(page)).toContainText('Jan Fíšek');
        await expect(tag(page)).toHaveCount(0);
    });
});
