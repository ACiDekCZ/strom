import { test, expect, Page } from '@playwright/test';
import { HEAD, NEW_HEAD, poll } from './research-bridge.js';
import { DECIDE_FEATURES, Version, cardOf, conflictGed, conflictOf, decideSide, openKnows, overflowing, setupConflict, side } from './research-conflict.js';

/**
 * A window that had not loaded a newer value (1222, `sync.base`): each send
 * says which send this window's data hold (`_STROM_BASE`), and the question
 * about an older window's value shows both and is decided as any other. With
 * it the rest of the package: what of a source was deleted, a merged person
 * in what will be sent, the card of a question that comes while "What the
 * research knows" is open, and "send first" when only a house's name was
 * changed. Invented data only.
 */

const FEATURES = [...DECIDE_FEATURES, 'waiting.groups', 'sync.since', 'sync.base', 'sync.deleted', 'conflict.gone'];
const LONG = 'Oberhinterwald bei Unterwaldkirchen, Haus Nr. 128';
const OLDER = (user = '1865', research = '1866', state: 'open' | 'decided' = 'open') => conflictOf('X0021', 'BIRT', research, user, undefined, state);
const opened = (user?: string, research?: string): Version => ({ noBirthConflict: true, janBirth: research ?? '1866', janConflicts: OLDER(user, research) });
const item = (id: string, extra: Record<string, unknown>) => ({ id, what: 'Narození Jana Fíška', on: 'user', at: '2026-12-22T08:00:00Z', kind: 'conflict', section: 'decide', phase: 'todo',
    group: { key: 'conflicts', name: 'Conflicts', kind: 'other' }, person: 'P0003', take: true, fact: 'value', actions: [], ...extra });
const olderItem = (user = '1865', research = '1866') => item('X0021', { older: true, values: { user, research } });
const birth = (page: Page) => page.evaluate(() => window.Strom.DataManager.getAllPersons().find(p => p.firstName === 'Jan')!.birthDate);
const setBirth = (page: Page, birthDate: string) => page.evaluate((birthDate) => {
    const dm = window.Strom.DataManager;
    dm.updatePerson(dm.getAllPersons().find(p => p.firstName === 'Jan')!.id, { birthDate });
}, birthDate);
const row = (page: Page, id: string) => page.locator(`#research-overview li.research-overview__waiting-item[data-id="${id}"]`);

async function openOverview(page: Page): Promise<void> {
    await page.evaluate(() => window.Strom.UI.openResearchOverview());
    const head = page.locator('#research-overview').getByRole('button', { name: /^Conflicts · \d+/ });
    if (await head.count() && await head.getAttribute('aria-expanded') === 'false') await head.click();
}

test.use({ locale: 'en-US', viewport: { width: 1280, height: 900 } });

test('the older window\'s value and the newer one, by their words, in the row and on the card; the older one taken is loaded here', async ({ page }) => {
    const { bridge, decide } = await setupConflict(page, { features: FEATURES, opened: opened() });
    bridge.waiting = [olderItem()];
    await poll(page);
    await openOverview(page);
    await expect(row(page, 'X0021')).toContainText('From an older window: 1865 · Newer, in the research: 1866');
    await page.evaluate(() => window.Strom.UI.closeResearchOverview());
    await openKnows(page);
    const c = cardOf(page, 'X0021');
    await expect(c.locator('.prc-kind')).toHaveText('An older window of the app sent a different value than the newer one in the research.');
    await expect(side(page, 'user', 'X0021')).toContainText('From the older window');
    await expect(side(page, 'user', 'X0021').locator('.prc-value')).toHaveText('1865');
    await expect(side(page, 'research', 'X0021').locator('.prc-value')).toHaveText('1866');
    expect(await birth(page)).toBe('1866');
    decide.replies.push({ status: 200, body: { decided: 'X0021', take: 'user', head: NEW_HEAD }, then: { head: NEW_HEAD, noBirthConflict: true, janBirth: '1865', janConflicts: OLDER('1865', '1866', 'decided') } });
    await decideSide(page, 'user', 'X0021');
    await expect.poll(() => decide.asks[0]?.body).toMatchObject({ take: 'user' });
    await expect.poll(() => birth(page)).toBe('1865');
});

test('a deleted transcript of a source and a citation taken off say what was deleted', async ({ page }) => {
    const { bridge } = await setupConflict(page, { features: FEATURES, opened: opened() });
    const sides = { user: 'remove', research: 'keep' };
    bridge.waiting = [
        item('X0031', { gone: 'source', sides, values: { user: '', research: 'Josef Fíšek a Anna' } }),
        item('X0032', { gone: 'cite', sides, values: { user: '', research: 'Oddací matrika Čáslav' } }),
    ];
    await poll(page);
    await openOverview(page);
    await expect(row(page, 'X0031')).toContainText('Deleted in the app: place or transcript in the source · The research still has: Josef Fíšek a Anna');
    await expect(row(page, 'X0032')).toContainText('Deleted in the app: source at the person or couple · The research still has: Oddací matrika Čáslav');
});

test('each send says which send this window holds: changed, sent and changed back is its own; after another window\'s send the older one', async ({ page }) => {
    const { bridge, treeId } = await setupConflict(page, { features: FEATURES, opened: { noBirthConflict: true } });
    // Asked about, so its version is not loaded: the next sends stand on the copy sent.
    bridge.syncReply = { status: 200, body: { ok: true, inbox: false, changes: 1, applied: 1, input: 'I0002', conflicts: [{ id: 'X0021', person: 'P0003', fact: 'BIRT' }] } };
    let version = 0;
    bridge.onWrite = () => { const head = `c${++version}`.repeat(6); return { head, ged: conflictGed({ head, noBirthConflict: true, janBirth: '1870', janConflicts: OLDER('1866', '1870') }) }; };
    const send = async (n: number): Promise<string> => {
        await page.evaluate(() => { void window.Strom.UI.researchSendNow({ previewed: true }); });
        await expect.poll(() => bridge.posts.length).toBe(n);
        const intake = bridge.sends[0].intake;
        await expect.poll(() => page.evaluate(id => JSON.parse(localStorage.getItem(`strom-research-auto:${id}`) ?? '{}').lastCopy?.intake, treeId)).toBe(intake);
        return intake;
    };
    await setBirth(page, '1866');
    const first = await send(1);
    expect(bridge.posts[0]).not.toContain('_STROM_BASE');
    await setBirth(page, '1865');
    const second = await send(2);
    expect(bridge.posts[1]).toContain(`1 _STROM_SINCE ${first}`);
    expect(bridge.posts[1]).toContain(`1 _STROM_BASE ${first}`);
    // Another window sent since; this one did not read the tree again.
    await page.evaluate(id => {
        const k = `strom-research-auto:${id}`;
        const s = JSON.parse(localStorage.getItem(k)!);
        localStorage.setItem(k, JSON.stringify({ ...s, lastCopy: { ...s.lastCopy, intake: 'R20261222100000000-aaaa' } }));
    }, treeId);
    await setBirth(page, '1864');
    await send(3);
    expect(bridge.posts[2]).toContain('1 _STROM_SINCE R20261222100000000-aaaa');
    expect(bridge.posts[2]).toContain(`1 _STROM_BASE ${second}`);
    // An older research is not told.
    bridge.features = FEATURES.filter(f => f !== 'sync.base');
    await poll(page);
    await setBirth(page, '1863');
    await send(4);
    expect(bridge.posts[3]).toContain('1 _STROM_SINCE');
    expect(bridge.posts[3]).not.toContain('_STROM_BASE');
});

test('a person merged into another is said merged, not deleted, in what will be sent', async ({ page }) => {
    await setupConflict(page, { features: FEATURES, opened: { noBirthConflict: true } });
    await page.evaluate(() => window.Strom.UI.researchChangesReady());
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const by = (n: string) => dm.getAllPersons().find(p => p.firstName === n)!.id;
        dm.mergePersons(by('Josef'), by('Jan'), {}, new Map());
    });
    await page.evaluate(() => window.Strom.UI.showResearchChanges('send'));
    const panel = page.locator('#research-changes-panel');
    await expect(panel).toContainText('merged with Josef Fíšek');
    await expect(panel).not.toContainText('deleted');
});

test('a question that comes while "What the research knows" is open gets its card there', async ({ page }) => {
    const { bridge } = await setupConflict(page, { features: FEATURES, opened: { noBirthConflict: true, sourcesDeath: true, janBirth: '1866' } });
    await openKnows(page);
    await expect(cardOf(page, 'X0021')).toHaveCount(0);
    await setBirth(page, '1865');
    bridge.syncReply = { status: 200, body: { ok: true, inbox: false, changes: 1, applied: 1, input: 'I0002', head: NEW_HEAD, conflicts: [{ id: 'X0021', person: 'P0003', fact: 'BIRT' }] } };
    bridge.head = NEW_HEAD;
    bridge.treeGed = conflictGed({ head: NEW_HEAD, sourcesDeath: true, ...opened() });
    bridge.waiting = [olderItem()];
    await page.evaluate(() => { void window.Strom.UI.researchSendNow({ previewed: true }); });
    await expect(cardOf(page, 'X0021')).toHaveAttribute('data-state', 'open');
});

for (const kind of ['house', 'nothing'] as const) {
    test(`a newer version of the research with ${kind === 'house' ? 'only a house\'s name changed here: send first is offered' : 'nothing changed here: loaded as ever'}`, async ({ page }) => {
        const { bridge } = await setupConflict(page, { features: FEATURES, opened: { noBirthConflict: true } });
        await page.evaluate(() => window.Strom.UI.researchChangesReady());
        // The one write a research newly keeping the tree gets is behind: in step.
        bridge.head = NEW_HEAD;
        bridge.treeGed = conflictGed({ head: NEW_HEAD, noBirthConflict: true, janDeathPlace: 'Lipnice' });
        await poll(page);
        if (kind === 'house') await page.evaluate(() => window.Strom.DataManager.setHouseUserData('chlumy|12' as never, { name: 'U Kvítků' } as never, 'House name'));
        await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
        const first = page.getByRole('button', { name: 'Send, then load' });
        if (kind === 'house') {
            await expect(first).toBeVisible();
            expect(await page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.research?.head)).toBe(HEAD);
            await first.click();
            await expect.poll(() => bridge.posts.length).toBe(1);
            expect(bridge.posts[0]).toContain('U Kvítků');
        } else {
            await expect(first).toHaveCount(0);
            const update = page.locator('.dialog-confirm, #research-load-modal').getByRole('button', { name: /^(Update|Load)/ });
            await expect.poll(async () => {
                if (await update.count() && await update.first().isVisible()) await update.first().click({ timeout: 1000 }).catch(() => undefined);
                return page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.research?.head);
            }).toBe(NEW_HEAD);
        }
    });
}

for (const width of [1440, 1024, 390]) {
    test(`German at ${width}, light and dark, long values: the card and the row spill nothing`, async ({ page }) => {
        const [user, research] = [`3 FEB 1865, ${LONG}`, `4 FEB 1866, ${LONG}`];
        const { bridge } = await setupConflict(page, { features: FEATURES, opened: { ...opened(user, research), janBirth: '1866' } });
        bridge.waiting = [olderItem(user, research), item('X0031', { gone: 'source', sides: { user: 'remove', research: 'keep' }, values: { user: '', research: LONG } })];
        await poll(page);
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        for (const scheme of ['light', 'dark'] as const) {
            await page.emulateMedia({ colorScheme: scheme });
            await page.evaluate(() => window.Strom.UI.setLanguage('en' as never));
            await openKnows(page);
            await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
            await page.locator('#person-research-close').click();
            await page.evaluate(() => window.Strom.UI.showPersonResearchDialog(window.Strom.DataManager.getAllPersons().find(p => p.firstName === 'Jan')!.id));
            const c = cardOf(page, 'X0021');
            await expect(c).toContainText('Ein älteres Fenster der App');
            await c.scrollIntoViewIfNeeded();
            expect(await overflowing(c)).toEqual([]);
            if (process.env.SNIMKY_DIR) await page.screenshot({ path: `${process.env.SNIMKY_DIR}/starsi-okno-karta-de-${width}-${scheme}.png` });
            await page.locator('#person-research-close').click();
            await page.evaluate(() => window.Strom.UI.openResearchOverview());
            const r = row(page, 'X0021');
            if (!await r.isVisible()) await page.locator('#research-overview .research-overview__waiting-group').first().click();
            await expect(r).toBeVisible();
            // The overview may redraw the row while it is being scrolled to.
            await expect(() => r.scrollIntoViewIfNeeded({ timeout: 1000 })).toPass();
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
            if (process.env.SNIMKY_DIR) await page.screenshot({ path: `${process.env.SNIMKY_DIR}/starsi-okno-radek-de-${width}-${scheme}.png` });
            await page.evaluate(() => window.Strom.UI.closeResearchOverview());
        }
    });
}
