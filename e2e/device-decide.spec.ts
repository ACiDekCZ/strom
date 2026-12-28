import { test, expect, Page } from '@playwright/test';
import {
    HEAD, HEADS, IPAD, at, scene, gw, writes, startScene, stopScene, paired, linkHead, openKnows, knows, cardOf, sideOf, hypoCard, noSideways,
} from './device-decide.js';

/**
 * A conflict and a hypothesis decided on a device of the home network as on the computer (spec 174 U4 §8): the same
 * two steps (a choice, an optional reason, Send) through the gateway's `device/conflict/<X>` and
 * `device/hypothesis/<H>`, a child's parents by their names, a person deleted only once confirmed, the agent's
 * proposal with a reason; several in "What waits" one by one when the gateway takes no bulk (each row's outcome), in
 * one request when it does; decided meanwhile on another device said with its name; the research's commit of a kept
 * value the tree's own (no newer version); away from home the cards say where it is decided. Invented data only.
 */

test.beforeEach(startScene);
test.afterEach(stopScene);
test.use({ hasTouch: true, isMobile: true, locale: 'en-US' });

const REASON = 'Matrika Mlýnků jmenuje Bonifáce.';
const send = (page: Page, id: string) => cardOf(page, id).locator('[data-send]');
const reason = (page: Page, id: string) => cardOf(page, id).locator('textarea[data-reason]');
const parentsOf = (page: Page, refn: string) => page.evaluate((refn) => {
    const dm = window.Strom.DataManager;
    const p = dm.getAllPersons().find((x: { refn?: string }) => x.refn === refn)!;
    return p.parentIds.map(id => dm.getPerson(id)!.firstName).sort();
}, refn);
const hasPerson = (page: Page, refn: string) => page.evaluate((refn) => window.Strom.DataManager.getAllPersons().some((x: { refn?: string }) => x.refn === refn), refn);

test.describe('a conflict decided on a phone (390) through the gateway', () => {
    test('a child\'s parents kept with a reason: two steps, {take, reasoning} through device/conflict, the commit the tree\'s own', async ({ page }) => {
        await paired(page, { width: 390 });
        await openKnows(page);
        const c = cardOf(page, 'X0016');
        await c.scrollIntoViewIfNeeded();
        await expect(sideOf(page, 'X0016', 'user').locator('.prc-pick')).toHaveText('Keep the parents from the app');
        await expect(sideOf(page, 'X0016', 'research').locator('.prc-value')).toContainText('Hlívák');
        // Nothing chosen: Send off; no terminal, no mark, no "only on the computer".
        await expect(send(page, 'X0016')).toBeDisabled();
        await expect(c.locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);
        await expect(knows(page)).not.toContainText('Only on the computer');
        await sideOf(page, 'X0016', 'user').locator('.prc-choice').check();
        expect(writes()).toEqual([]);
        await reason(page, 'X0016').fill(REASON);
        // The choices across the width, at least 44 px high; the reason 16 px (no zoom on focus).
        // (Found and measured in one step: a card drawn again between the two would measure 0.)
        const sizes = await page.evaluate(() => {
            const card = document.querySelector('#person-research-modal [data-conflict-card="X0016"]')!;
            const r = (el: Element | null) => el ? el.getBoundingClientRect() : null;
            const pick = r(card.querySelector('.prc-side[data-side="user"] .prc-pick-row, .prc-side[data-side="user"] label'));
            return { pick: pick ? { h: pick.height, w: pick.width } : null, card: card.getBoundingClientRect().width,
                reason: parseFloat(getComputedStyle(card.querySelector('textarea[data-reason]')!).fontSize) };
        });
        expect(sizes.pick!.h).toBeGreaterThanOrEqual(44);
        expect(sizes.pick!.w).toBeGreaterThan(sizes.card * 0.7);
        expect(sizes.reason).toBeGreaterThanOrEqual(16);
        await noSideways(page);
        // Every state the card goes through: the research's version, loaded right after the answer, takes the card away
        // (a child's parents decided come without their sides), so "kept" is there for a moment only.
        await page.evaluate(() => {
            const seen: string[] = [];
            (window as unknown as { __states: string[] }).__states = seen;
            new MutationObserver(records => {
                for (const n of records.flatMap(r => [...r.addedNodes])) {
                    if (n instanceof HTMLElement && n.dataset.conflictCard === 'X0016') seen.push(n.dataset.state ?? '');
                }
            }).observe(document.body, { childList: true, subtree: true });
        });
        await send(page, 'X0016').tap();
        await expect.poll(() => page.evaluate(() => (window as unknown as { __states: string[] }).__states)).toContain('kept');
        expect(writes()).toEqual([`device/conflict/X0016 ${JSON.stringify({ take: 'user', reasoning: REASON })}`]);
        expect(await parentsOf(page, 'P0003')).toEqual(['Bonifác', 'Holubinka']);
        // The research's commit of the decision is the tree's own: its head taken, nothing newer to load.
        await expect.poll(() => linkHead(page)).toBe(HEADS[0]);
    });

    test('a person deleted in the research: Delete only once confirmed (confirm: remove); the research\'s version loads without her', async ({ page }) => {
        await paired(page, { width: 390 });
        await openKnows(page, 'P0006');
        const c = cardOf(page, 'X0017');
        await expect(sideOf(page, 'X0017', 'research').locator('.prc-pick')).toHaveText('Delete the person');
        await sideOf(page, 'X0017', 'research').locator('.prc-choice').check();
        await send(page, 'X0017').tap();
        const dialog = page.locator('#confirmation-modal');
        await expect(dialog).toBeVisible();
        // Back: nothing goes.
        await dialog.locator('#confirm-cancel-btn').tap();
        await expect(dialog).toBeHidden();
        expect(writes()).toEqual([]);
        await send(page, 'X0017').tap();
        await dialog.locator('#confirm-ok-btn').tap();
        await expect.poll(() => writes()).toEqual([`device/conflict/X0017 ${JSON.stringify({ take: 'research', confirm: 'remove' })}`]);
        // Her removal comes with the research's version (quietly, or through the Load dialog).
        const load = page.locator('#research-load-modal');
        await expect.poll(async () => await load.isVisible() || !(await hasPerson(page, 'P0006'))).toBe(true);
        if (await load.isVisible()) await load.locator('#research-load-ok').tap();
        await expect.poll(() => hasPerson(page, 'P0006')).toBe(false);
        await expect(c).toHaveCount(0);
    });

    test('decided meanwhile on another device: who and when said, the reason not sent copyable', async ({ page }) => {
        scene.refuse['POST device/conflict/X0007'] = { s: 409, body: { code: 'conflict.decided', text: 'Already decided.',
            decided: { by: 'device', device: IPAD, at: at(-5), take: 'research', resolution: '3. 2. 1902' } } };
        await paired(page, { width: 390 });
        await openKnows(page);
        const c = cardOf(page, 'X0007');
        await sideOf(page, 'X0007', 'user').locator('.prc-choice').check();
        await reason(page, 'X0007').fill(REASON);
        await send(page, 'X0007').tap();
        await expect(c).toHaveAttribute('data-state', 'elsewhere');
        await expect(c).toContainText('Already decided in the research: 3. 2. 1902 (on iPad · Safari');
        await expect(c).toContainText(REASON);
        expect(writes()).toEqual([`device/conflict/X0007 ${JSON.stringify({ take: 'user', reasoning: REASON })}`]);
    });

    test('away from home (the gateway not reachable): the sides and where it is decided, no choices, no "only on the computer"', async ({ page }) => {
        await paired(page, { width: 390 });
        gw.unreachable = true;
        await page.evaluate(() => window.dispatchEvent(new Event('offline')));
        await expect.poll(() => page.evaluate(() => (window.Strom.UI as unknown as { researchDecideMode(k: string): string }).researchDecideMode('conflict')), { timeout: 20_000 }).toBe('none');
        await openKnows(page);
        const c = cardOf(page, 'X0007');
        await expect(c.locator('.prc-choice')).toHaveCount(0);
        await expect(c.locator('[data-send]')).toHaveCount(0);
        await expect(c).toContainText('Decided on the computer with the research or on a paired device.');
        await expect(c).not.toContainText('Only on the computer');
        expect(writes()).toEqual([]);
    });
});

test.describe('a hypothesis decided on a phone (390) through the gateway', () => {
    test('the agent\'s proposal accepted with a reason: {proposed, decision} through device/hypothesis, no terminal, no Reopen', async ({ page }) => {
        await paired(page, { width: 390 });
        await openKnows(page);
        const h = hypoCard(page);
        await h.scrollIntoViewIfNeeded();
        await expect(h).toHaveAttribute('data-pick', 'direct');
        await expect(h.locator('.prv-pick')).toHaveCount(0);
        await expect(h.locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);
        await h.locator('input[data-hypo-choice][value="proposed"]').check();
        await h.locator('textarea[data-reason]').fill(REASON);
        await h.locator('[data-send]').tap();
        await expect.poll(() => writes()).toEqual([`device/hypothesis/H0031 ${JSON.stringify({ proposed: true, decision: REASON })}`]);
        // The research's version loads (the hypothesis decided there); nothing leads into the terminal.
        const load = page.locator('#research-load-modal');
        await expect.poll(async () => await load.isVisible() || await h.getAttribute('data-state') === 'decided'
            || (await page.evaluate(() => window.Strom.DataManager.getAllPersons().find((x: { refn?: string }) => x.refn === 'P0003')!
                .research?.hypotheses?.find((y: { id?: string }) => y.id === 'H0031')?.status)) === 'decided').toBe(true);
        if (await load.isVisible()) await load.locator('#research-load-ok').tap();
        await expect(knows(page).locator('[data-hypo-act="reopen"]')).toHaveCount(0);
        await noSideways(page);
    });
});

test.describe('several decided in What waits on a phone (390)', () => {
    const ov = (page: Page) => page.locator('#research-overview');
    const row = (page: Page, id: string) => ov(page).locator(`li.research-overview__waiting-item[data-id="${id}"]`);
    const bar = (page: Page) => ov(page).locator('.dbk-bar');

    async function openWaiting(page: Page): Promise<void> {
        await page.evaluate(() => (window.Strom.UI as unknown as { researchActionOverview(): void }).researchActionOverview());
        await expect(ov(page)).toBeVisible();
        for (const name of ['Conflicts', 'Hypotheses']) {
            const head = ov(page).getByRole('button', { name: new RegExp(`^${name} · \\d+`) });
            if (await head.count() === 0) continue;
            if (await head.getAttribute('aria-expanded') === 'false') await head.tap();
            await expect(head).toHaveAttribute('aria-expanded', 'true');
        }
    }

    test('without decide.bulk: one by one, each with the reason, each row\'s outcome; the run stops nothing that went', async ({ page }) => {
        scene.decided.set('X0016', 'research');
        await paired(page, { width: 390 });
        // The research decided X0016 already: its file says so no longer, the waiting list still does.
        await openWaiting(page);
        for (const id of ['X0007', 'X0016']) await row(page, id).locator('input.dbk-box').check();
        await expect(bar(page).locator('.dbk-count')).toHaveText('2 selected');
        await expect(bar(page).locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);
        await bar(page).locator('textarea[data-reason]').fill(REASON);
        await bar(page).locator('button.dbk-run').tap();
        await expect(ov(page).locator('.dbk-result')).toContainText('Decided 1 of 2');
        expect(writes()).toEqual([
            `device/conflict/X0007 ${JSON.stringify({ take: 'user', reasoning: REASON })}`,
            `device/conflict/X0016 ${JSON.stringify({ take: 'user', reasoning: REASON })}`,
        ]);
        await expect(row(page, 'X0007').locator('.dbk-line')).toHaveText('Decided');
        await expect(row(page, 'X0016').locator('.dbk-line')).toContainText('Already decided');
        await noSideways(page);
    });

    test('with decide.bulk: one request device/decide {items, note}', async ({ page }) => {
        scene.actions = [...scene.actions, 'decide.bulk'];
        await paired(page, { width: 390 });
        await openWaiting(page);
        for (const id of ['X0007', 'X0016']) await row(page, id).locator('input.dbk-box').check();
        await bar(page).locator('textarea[data-reason]').fill(REASON);
        await bar(page).locator('button.dbk-run').tap();
        // All written: the toast says it, no line stays.
        await expect(page.locator('.toast').filter({ hasText: 'Conflicts decided: 2 of 2.' })).toBeVisible();
        await expect(ov(page).locator('.dbk-note')).toHaveCount(0);
        expect(writes()).toEqual([`device/decide ${JSON.stringify({ items: [{ conflict: 'X0007', take: 'user' }, { conflict: 'X0016', take: 'user' }], note: REASON })}`]);
        expect(HEAD).not.toBe(scene.head);
    });
});

test.describe('a second computer, a tablet, a phone held sideways and a phone in German: the card fits', () => {
    const SHOTS = process.env.STROM_SHOTS ?? '';
    const screens = [
        { name: '1440-de-dark', width: 1440, height: 900, dark: true, cols: 2 },
        { name: '1024-de', width: 1024, height: 768, dark: false, cols: 2 },
        { name: '844x390-de-dark', width: 844, height: 390, dark: true, cols: 2 },
        { name: '390-de-dark', width: 390, height: 780, dark: true, cols: 1 },
    ] as const;
    for (const s of screens) {
        test(`${s.name}: the sides ${s.cols === 2 ? 'side by side' : 'one under the other'}, the reason and Send, nothing sideways`, async ({ page }) => {
            await paired(page, { width: s.width, height: s.height, dark: s.dark, lang: 'de' });
            await openKnows(page);
            const c = cardOf(page, 'X0016');
            await c.scrollIntoViewIfNeeded();
            await sideOf(page, 'X0016', 'user').locator('.prc-choice').check();
            await reason(page, 'X0016').fill(REASON);
            const box = await c.evaluate((card) => {
                const r = (sel: string) => card.querySelector(sel)!.getBoundingClientRect();
                const foot = card.querySelector('.prc-foot')!;
                const out: string[] = [];
                const edge = card.getBoundingClientRect().right + 1;
                for (const el of Array.from(card.querySelectorAll<HTMLElement>('*'))) {
                    const b = el.getBoundingClientRect();
                    if (b.width && b.right > edge) out.push(`${el.className || el.tagName}: ${Math.round(b.right)} > ${Math.round(edge)}`);
                }
                return { user: r('.prc-side[data-side="user"]').top, research: r('.prc-side[data-side="research"]').top,
                    foot: getComputedStyle(foot).position, out };
            });
            if (s.cols === 2) expect(Math.abs(box.user - box.research)).toBeLessThan(2);
            else expect(box.research).toBeGreaterThan(box.user);
            // Held sideways the foot scrolls with the card (the keyboard leaves too little room to pin it).
            expect(box.foot).toBe(s.height <= 500 ? 'static' : s.width <= 640 ? 'sticky' : 'static');
            expect(box.out).toEqual([]);
            await noSideways(page);
            if (SHOTS) await page.screenshot({ path: `${SHOTS}/d1-${s.name}.png` });
        });
    }
});

test('who decides the results of tasks handed over, a research with decide.app (spec 201 K3.12): a phone only back to the person, nothing asked', async ({ page }) => {
    const own = gw.onTunnel;
    const decide = { own: 'human', other: 'agent' };
    gw.onTunnel = async (req, device) => {
        if (req.p === 'handover/decide') {
            scene.writes.push(req);
            decide.other = 'human';
            return { s: 200, body: { decide: { ...decide } } };
        }
        const said = await own(req, device);
        if (req.p !== 'status' || !said) return said;
        const body = said.body as { features: string[] };
        return { ...said, body: { ...body, features: [...body.features, 'task.handover', 'task.handover.device', 'task.handover.decide', 'decide.app'], handover: { handed: [], jobs: [], decide } } };
    };
    await paired(page, { width: 390 });
    await page.evaluate(() => window.Strom.UI.showResearchTreeSettings(window.Strom.TreeManager.getActiveTreeId()!));
    await expect(page.locator('#research-handover-own-agent')).toBeDisabled();
    await expect(page.locator('#research-handover-phone')).toBeVisible();
    await page.locator('label').filter({ has: page.locator('#research-handover-other-human') }).click();
    await expect(page.locator('#research-handover-other-human')).toBeChecked();
    await expect(page.locator('#research-handover-other-agent')).toBeDisabled();
    await expect(page.locator('#confirmation-modal')).not.toHaveClass(/active/);
    expect(writes()).toEqual(['handover/decide {"source":"other","decide":"human"}']);
});
