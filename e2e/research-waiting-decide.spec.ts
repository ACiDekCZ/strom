import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect, Page } from '@playwright/test';
import { BRIDGE, HERE_CODE, poll, FakeBridge } from './research-bridge.js';
import { DECIDE_FEATURES, DecideRoute, Reply, Version, answerConfirm, conflictOf, setupConflict } from './research-conflict.js';

/**
 * A conflict of an edit made in the app decided right in its row of Awaiting
 * action (B091): "Keep from the app" / "Take from the research" in the
 * overview, the panel and the overview's own window, for parents (not in the
 * tree's version yet), a wedding and an event, both ways; no button of an item
 * leads to the research's menu (`open`). Clicked twice it is asked once; the
 * bridge gone, busy or the conflict decided elsewhere meanwhile: said, nothing
 * lost. Without the pairing it pairs first; an older research: the link to
 * that conflict with do=decide. Invented data only (the conflict fixture's
 * Fíšek family).
 */

const FEATURES = [...DECIDE_FEATURES, 'waiting.groups'];
const at = '2026-12-20T08:00:00Z';
const item = (id: string, what: string, fact: string, user: string, research: string, extra: Record<string, unknown> = {}) => ({
    id, what, on: 'user', at, kind: 'conflict', section: 'decide', phase: 'todo', group: { key: 'conflicts', name: 'Conflicts', kind: 'other' },
    person: 'P0003', take: true, fact, values: { user, research }, actions: [], ...extra,
});
const PARENTS = item('X0021', 'Rodiče: Jan Fíšek', 'FAMC', 'Josef Fíšek & Anna Svobodová', 'Matěj Fíšek & Kateřina Vymyšlená');
const WEDDING = item('X0009', 'Sňatek: Josef Fíšek a Anna Svobodová', 'value', '1876', '3 FEB 1875', { person: 'P0001' });
const EVENT = item('X0014', 'Povolání: Jan Fíšek', 'value', 'tkadlec', 'mlynář');
const WAITING = [PARENTS, WEDDING, EVENT];
const OPENED: Version = {
    noBirthConflict: true, wedding: '1876', familyConflict: 'open',
    janFacts: ['1 OCCU tkadlec', '2 DATE 1890'], janConflicts: conflictOf('X0014', 'OCCU', 'mlynář', 'tkadlec'),
};
const heads = ['a1b2c3d4e5f1', 'a1b2c3d4e5f2', 'a1b2c3d4e5f3'];
/** The research's answer to a decision, with its version after it. */
const ok = (id: string, take: 'user' | 'research', n: number, then: Version): Reply =>
    ({ status: 200, body: { decided: id, take, head: heads[n] }, then: { ...then, head: heads[n] } });
/** The versions after the parents, then the wedding, then the event decided. */
const after = (take: 'user' | 'research'): Version[] => {
    const wed: Version = { ...OPENED, familyConflict: undefined, wedding: take === 'user' ? '1876' : '3 FEB 1875' };
    return [OPENED, wed, { ...wed, janConflicts: [], janFacts: [`1 OCCU ${take === 'user' ? 'tkadlec' : 'mlynář'}`, '2 DATE 1890'] }];
};

const ov = (page: Page) => page.locator('#research-overview');
const rowIn = (page: Page, id: string) => ov(page).locator(`li.research-overview__waiting-item[data-id="${id}"]`);
const choiceIn = (host: ReturnType<Page['locator']>, id: string) => host.locator(`.waiting-choice[data-conflict="${id}"]`);
const pick = (host: ReturnType<Page['locator']>, id: string, take: 'user' | 'research') => choiceIn(host, id).locator(`.waiting-choice__btn[data-take="${take}"]`);
const panel = (page: Page) => page.locator('#live-panel');
const links = (page: Page): Promise<string[]> => page.evaluate(() => (window.Strom.UI as unknown as { __links: string[] }).__links);
const facts = (page: Page) => page.evaluate(() => {
    const d = window.Strom.DataManager.getData();
    const jan = Object.values(d.persons).find(p => p.firstName === 'Jan')!;
    return { wedding: Object.values(d.partnerships)[0]!.startDate ?? '', occupation: JSON.stringify(jan).includes('mlynář') ? 'mlynář' : 'tkadlec' };
});
const shot = async (page: Page, name: string): Promise<void> => {
    const dir = process.env.STROM_SHOTS_DIR;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: join(dir, `${name}.png`) });
};

async function setup(page: Page, o: { waiting?: unknown[]; features?: string[]; paired?: boolean; opened?: Version } = {}): Promise<{ bridge: FakeBridge; decide: DecideRoute; treeId: string }> {
    const s = await setupConflict(page, { features: o.features ?? FEATURES, opened: o.opened ?? OPENED, paired: o.paired });
    s.bridge.waiting = o.waiting ?? WAITING;
    s.decide.removeDecided = true;
    await poll(page);
    return s;
}
async function openOverview(page: Page, name = 'Conflicts'): Promise<void> {
    await page.evaluate(() => window.Strom.UI.openResearchOverview());
    await expect(ov(page)).toBeVisible();
    await unfold(page, name);
}
/** A group of more than one item folded at first: opened. */
async function unfold(page: Page, name = 'Conflicts'): Promise<void> {
    const head = ov(page).getByRole('button', { name: new RegExp(`^${name} · \\d+`) });
    if (await head.count() && await head.getAttribute('aria-expanded') === 'false') await head.click();
}

test.describe('a conflict decided in its row of Awaiting action', () => {
    test.use({ locale: 'en-US', viewport: { width: 1280, height: 900 } });

    for (const take of ['user', 'research'] as const) {
        test(`in the overview: parents, a wedding and an event, ${take === 'user' ? 'kept from the app' : 'taken from the research'}; the rows go, the tree shows the value`, async ({ page }) => {
            const { bridge, decide } = await setup(page);
            await openOverview(page);
            const versions = after(take);
            for (const [n, w] of WAITING.entries()) {
                const row = rowIn(page, w.id);
                await expect(row).toContainText(w.values.user);
                await expect(row).toContainText(w.values.research);
                await expect(choiceIn(row, w.id).locator('.waiting-choice__btn')).toHaveText(['Keep from the app', 'Take from the research']);
                // Through the bridge: no mark, and no "Answer" beside the choice.
                await expect(row.locator('.research-open-mark, .ai-badge, [data-action="answer"]')).toHaveCount(0);
                decide.replies.push(ok(w.id, take, n, versions[n]!));
                await pick(row, w.id, take).click();
                await expect(row).toHaveCount(0);
                await expect(page.locator('.toast').filter({ hasText: 'Decided' }).last()).toContainText(take === 'user' ? w.values.user.slice(0, 4) : /1875|mlynář|Matěj/);
            }
            expect(decide.asks).toEqual(WAITING.map(w => ({ id: w.id, body: { take } })));
            expect(bridge.here!.tunnelled.map(t => `${t.m} ${t.p}`)).toEqual(WAITING.map(w => `POST device/conflict/${w.id}`));
            await expect.poll(() => facts(page)).toEqual(take === 'user' ? { wedding: '1876', occupation: 'tkadlec' } : { wedding: '1875-02-03', occupation: 'mlynář' });
            expect(await links(page)).toEqual([]);
        });

        test(`in the panel: ${take}`, async ({ page }) => {
            const { decide } = await setup(page);
            await showPanel(page);
            const versions = after(take);
            for (const [n, w] of WAITING.entries()) {
                await expect(choiceIn(panel(page), w.id).locator('.waiting-choice__sides')).toContainText(w.values.research);
                decide.replies.push(ok(w.id, take, n, versions[n]!));
                await pick(panel(page), w.id, take).click();
                await expect(choiceIn(panel(page), w.id)).toHaveCount(0);
            }
            expect(decide.asks.map(a => a.body)).toEqual(WAITING.map(() => ({ take })));
            expect(await links(page)).toEqual([]);
        });

        test(`in the overview's own window: ${take}`, async ({ page }) => {
            const { decide } = await setup(page);
            await openOverview(page);
            const [popup] = await Promise.all([page.waitForEvent('popup'), ov(page).locator('.research-overview__head .research-overview__window').click()]);
            await expect(popup.locator('#research-overview.research-overview--window')).toBeVisible();
            await unfold(popup);
            const versions = after(take);
            for (const [n, w] of WAITING.entries()) {
                decide.replies.push(ok(w.id, take, n, versions[n]!));
                await pick(rowIn(popup, w.id), w.id, take).click();
                await expect(rowIn(popup, w.id)).toHaveCount(0);
                await expect(popup.locator('.toast').last()).toContainText('Conflict decided');
            }
            expect(decide.asks).toEqual(WAITING.map(w => ({ id: w.id, body: { take } })));
            await expect.poll(() => facts(page)).toEqual(take === 'user' ? { wedding: '1876', occupation: 'tkadlec' } : { wedding: '1875-02-03', occupation: 'mlynář' });
            expect(await links(page)).toEqual([]);
        });
    }

    test('clicked twice, and the other choice while it is written: asked once', async ({ page }) => {
        const { decide } = await setup(page);
        await openOverview(page);
        let release!: () => void;
        decide.hold = new Promise<void>(r => { release = r; });
        decide.replies.push(ok('X0014', 'user', 0, after('user')[2]!));
        await pick(rowIn(page, 'X0014'), 'X0014', 'user').dblclick();
        await expect(pick(rowIn(page, 'X0014'), 'X0014', 'research')).toHaveAttribute('aria-disabled', 'true');
        await pick(rowIn(page, 'X0014'), 'X0014', 'research').click({ force: true });
        release();
        await expect(rowIn(page, 'X0014')).toHaveCount(0);
        expect(decide.asks).toEqual([{ id: 'X0014', body: { take: 'user' } }]);
    });

    test('the bridge gone, then busy: the row stays and says why, Try again decides; nothing written meanwhile', async ({ page }) => {
        const { decide } = await setup(page);
        await openOverview(page);
        const row = rowIn(page, 'X0021');
        decide.replies.push({ status: 0, abort: true }, { status: 503, body: { code: 'busy', error: 'Busy.' } }, ok('X0021', 'research', 0, OPENED));
        await pick(row, 'X0021', 'research').click();
        await expect(row.locator('.waiting-choice__error')).toContainText('not');
        await shot(page, 'overview-error-en-1280');
        const said = await row.locator('.waiting-choice__error').innerText();
        await row.locator('.waiting-choice__retry').click();
        await expect(row.locator('.waiting-choice__error')).not.toHaveText(said);
        await row.locator('.waiting-choice__retry').click();
        await expect(row).toHaveCount(0);
        expect(decide.asks.map(a => a.body)).toEqual([{ take: 'research' }, { take: 'research' }, { take: 'research' }]);
    });

    test('decided elsewhere meanwhile: said with the value that stands, the row goes; one the research no longer has: said too', async ({ page }) => {
        const { decide } = await setup(page);
        await openOverview(page);
        decide.replies.push({ status: 409, body: { code: 'conflict.decided', error: 'Decided already.', decided: { by: 'terminal', at, take: 'research' } } });
        await pick(rowIn(page, 'X0021'), 'X0021', 'user').click();
        await expect(rowIn(page, 'X0021')).toHaveCount(0);
        await expect(page.locator('.toast').last()).toHaveText(/^Already decided in the research: Matěj/);
        decide.replies.push({ status: 404, body: { code: 'conflict.none', error: 'No such conflict.' } });
        await pick(rowIn(page, 'X0014'), 'X0014', 'user').click();
        await expect(rowIn(page, 'X0014')).toHaveCount(0);
        await expect(page.locator('.toast').filter({ hasText: 'It was decided elsewhere or no longer waits.' })).toBeVisible();
        await expect(rowIn(page, 'X0009')).toBeVisible();
    });

    test('a person deleted in the research: the deletion asks first; gone back, nothing is sent', async ({ page }) => {
        const person = item('X0013', 'Anna Svobodová', 'PERSON', 'kept', 'deleted by send I0042', { person: 'P0002', sides: { user: 'keep', research: 'remove' } });
        const { decide } = await setup(page, { waiting: [person] });
        await openOverview(page);
        const row = rowIn(page, 'X0013');
        await pick(row, 'X0013', 'research').click();
        await answerConfirm(page, false);
        expect(decide.asks).toEqual([]);
        decide.replies.push(ok('X0013', 'research', 0, OPENED));
        await pick(row, 'X0013', 'research').click();
        await answerConfirm(page, true);
        await expect(row).toHaveCount(0);
        expect(decide.asks).toEqual([{ id: 'X0013', body: { take: 'research', confirm: 'remove' } }]);
    });

    test('not paired: the choice pairs first, then that choice is written', async ({ page }) => {
        const { bridge, decide } = await setup(page, { paired: false });
        await openOverview(page);
        await pick(rowIn(page, 'X0021'), 'X0021', 'user').click();
        const code = page.locator('#confirmation-modal input');
        await expect(code).toBeVisible();
        expect(bridge.here!.starts).toBe(1);
        expect(decide.asks).toEqual([]);
        decide.replies.push(ok('X0021', 'user', 0, OPENED));
        await code.fill(HERE_CODE);
        await page.locator('#confirm-ok-btn').click();
        await expect(rowIn(page, 'X0021')).toHaveCount(0);
        expect(decide.asks).toEqual([{ id: 'X0021', body: { take: 'user' } }]);
        expect(decide.unsealed).toEqual([]);
        expect(await links(page)).toEqual([]);
    });

    /** A narrow window of a computer (N4, 1225): the overview covers it whole; what it asks is above it, clicked as a person would. */
    test('390, not paired: the code asked above the overview, a wrong one said, the right one writes the choice; a refusal and a deletion too', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        const person = item('X0013', 'Anna Svobodová', 'PERSON', 'kept', 'deleted by send I0042', { person: 'P0002', sides: { user: 'keep', research: 'remove' } });
        const { bridge, decide } = await setup(page, { paired: false, waiting: [PARENTS, WEDDING, EVENT, person] });
        await openOverview(page);
        await expect(ov(page)).toHaveClass(/research-overview--sheet/);
        await pick(rowIn(page, 'X0021'), 'X0021', 'research').click();
        const code = page.locator('#confirmation-modal input');
        // Gone back and asked again: the first question does not hold the second.
        await page.locator('#confirm-cancel-btn').click();
        await expect(code).toBeHidden();
        await pick(rowIn(page, 'X0021'), 'X0021', 'research').click();
        await code.click();
        await code.fill('000000');
        await page.locator('#confirm-ok-btn').click();
        await expect(page.locator('#confirm-message')).toContainText('4 tries left');
        decide.replies.push(ok('X0021', 'research', 0, OPENED));
        await code.click();
        await code.fill(HERE_CODE);
        await shot(page, 'overview-code-en-390');
        await page.locator('#confirm-ok-btn').click();
        await expect(rowIn(page, 'X0021')).toHaveCount(0);
        expect(decide.asks).toEqual([{ id: 'X0021', body: { take: 'research' } }]);
        expect(bridge.here!.starts).toBe(2);
        // Paired now: the next is written at once; a deletion asks above the overview.
        decide.replies.push(ok('X0009', 'user', 1, OPENED));
        await pick(rowIn(page, 'X0009'), 'X0009', 'user').click();
        await expect(rowIn(page, 'X0009')).toHaveCount(0);
        await pick(rowIn(page, 'X0013'), 'X0013', 'research').click();
        await page.locator('#confirm-cancel-btn').click();
        await expect(rowIn(page, 'X0013')).toBeVisible();
        expect(decide.asks).toHaveLength(2);
    });

    test('an older research: the link to that conflict with do=decide; no item of any kind opens the menu', async ({ page }) => {
        const other = (id: string, kind: string, extra: Record<string, unknown> = {}) => ({ id, what: `Item ${id}`, on: 'user', at, kind, phase: 'todo', person: 'P0003', actions: [], ...extra });
        await setup(page, { features: ['waiting.groups'], waiting: [PARENTS, other('T0101', 'web'), other('takeover', 'takeover'), other('T0102', 'permission', { host: 'archive.example.org' })] });
        await openOverview(page);
        await rowIn(page, 'X0021').locator('.research-overview__waiting-row').click();
        const btn = rowIn(page, 'X0021').getByRole('button', { name: /^Decide/ });
        await expect(btn.locator('.research-open-mark')).toHaveCount(1);
        await btn.click();
        await expect.poll(() => links(page)).toEqual([expect.stringMatching(/^strom-research:\/\/conflict\?tree=[^&]+&id=X0021&do=decide$/)]);
        // This research announces neither task nor archive links: those items have no button that would open its menu.
        for (const b of await ov(page).locator('.live-waiting-answer').all()) if (await b.isVisible()) await expect(b).not.toHaveText(/^Answer/);
        expect((await links(page)).filter(u => u.startsWith('strom-research://open'))).toEqual([]);
    });
});

/** The live panel of the research followed, its Awaiting action unfolded. */
async function showPanel(page: Page): Promise<void> {
    await page.evaluate(base => window.Strom.UI.startLiveFollow(base, { follow: true }), BRIDGE);
    await expect(panel(page)).toBeVisible();
    const head = panel(page).locator('[aria-controls="live-sec-waiting"]');
    if (await head.getAttribute('aria-expanded') === 'false') await head.click();
}

// The visual pass: de at the three widths, light and dark, with a long name.
for (const [width, height] of [[1440, 900], [1024, 768], [390, 844]] as const) {
    for (const locale of ['de-DE', 'cs-CZ'] as const) {
        test.describe(`the row at ${width}, ${locale}`, () => {
            test.use({ locale, viewport: { width, height } });
            for (const dark of [false, true]) {
                test(`nothing reaches out of its row${dark ? ' (dark)' : ''}`, async ({ page }) => {
                    if (dark) await page.emulateMedia({ colorScheme: 'dark' });
                    const long = item('X0021', 'Rodiče: Maxmiliána Vymyšlená-Pomněnková z Horní Lhoty', 'FAMC',
                        'Maxmilián Vymyšlený-Pomněnkový & Kunhuta Smyšlená-Kopretinová', 'Bartoloměj Vymyšlený-Pomněnkový & Apolena Fiktivní-Chrpová');
                    const { decide } = await setup(page, { waiting: [long, WEDDING, EVENT] });
                    await page.evaluate(() => window.Strom.UI.openResearchOverview());
                    await expect(ov(page)).toBeVisible();
                    await unfold(page);
                    const box = choiceIn(rowIn(page, 'X0021'), 'X0021');
                    await box.scrollIntoViewIfNeeded();
                    decide.replies.push({ status: 0, abort: true });
                    await pick(rowIn(page, 'X0021'), 'X0021', 'research').click();
                    await expect(box.locator('.waiting-choice__error')).toBeVisible();
                    await shot(page, `overview-${locale.slice(0, 2)}-${width}${dark ? '-dark' : ''}`);
                    const out = await page.evaluate(() => {
                        const bad: string[] = [];
                        if (document.documentElement.scrollWidth > window.innerWidth) bad.push('page');
                        for (const el of Array.from(document.querySelectorAll<HTMLElement>('#research-overview .waiting-choice, #research-overview .waiting-choice *'))) {
                            const r = el.getBoundingClientRect();
                            const li = el.closest('li')!.getBoundingClientRect();
                            if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline') bad.push(`${el.className} scroll`);
                            if (r.right > li.right + 1 || r.left < li.left - 1) bad.push(`${el.className} out`);
                        }
                        return bad;
                    });
                    expect(out).toEqual([]);
                });
            }
        });
    }
}
