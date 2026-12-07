import { test, expect, Page } from '@playwright/test';
import { BRIDGE, HERE_CODE, fakeBridge, fakeHere, openResearch, pairHere, poll, researchGed, type FakeBridge, type HereAsk } from './research-bridge.js';

/**
 * What waits, answered in the app (spec 175 U2), against the fake research's bridge with its own cryptography:
 * a check of a site — its page's link kept, three choices and a note, sent sealed through device/x as the app
 * paired here (`device/check/<T>`), the item gone after a 200; 409 waiting.changed writes nothing and says so;
 * not paired, "Pair and send" asks the code first; without `waiting.check` the terminal as before (K1.1–K1.4).
 * A transcript the agent proposed opens its source, no terminal (K2.1). The research panel says whether the app is
 * paired (sealed device/me) with Pair / Unpair (K4.1, K4.2). A PERSON conflict no longer in the tree by the
 * research's name and year, the sides as the research says them. Invented data only (the Fíšek family).
 */

const AT = '2026-12-06T09:00:00Z';
const CHECK = 'T0420';
const FEATURES = ['waiting.groups', 'waiting.answer', 'waiting.check', 'decide.here', 'here.state', 'read.sourceTask'];

function checkItem(): Record<string, unknown> {
    return {
        id: CHECK, order: 0, what: 'Ověřit, co je online: Oddací matrika Čapkov 1840–1870', kind: 'check', section: 'web', at: AT,
        group: { key: 'host:archiv.example', name: 'archiv.example', kind: 'web' }, url: 'https://archiv.example/kniha/12',
        choices: ['works', 'view', 'no'], actions: ['answer', 'chat'],
    };
}

interface Setup { features?: string[]; paired?: boolean; waiting?: Record<string, unknown>[] }

/** The research's side of a check: 200 takes it away; `next` answers the next one instead. */
interface CheckSide { next: { status: number; body: unknown } | null }

async function research(page: Page, opts: Setup = {}): Promise<{ fb: FakeBridge; side: CheckSide }> {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openResearch(page);
    const fb = await fakeBridge(page, {
        features: opts.features ?? FEATURES, treeGed: researchGed(),
        links: ['send', 'open', 'live', 'app', 'setup', 'chat', 'task'],
        waiting: opts.waiting ?? [checkItem()],
    });
    const side: CheckSide = { next: null };
    const here = fb.here ?? (fb.here = fakeHere());
    here.onTunnel = (ask: HereAsk) => {
        if (ask.p === 'device/me') {
            return { status: 200, body: { device: { id: here.deviceId, name: 'Strom', kind: 'here', pairedAt: AT, lastSeenAt: AT } } };
        }
        // The research forgets the pairing after its sealed answer (the key still seals this one).
        if (ask.p === 'device/unpair') return { status: 200, body: { unpaired: true } };
        const m = /^device\/check\/(T\d+)$/.exec(ask.p);
        if (!m) return null;
        if (side.next) {
            const r = side.next;
            side.next = null;
            return r;
        }
        fb.waiting = (fb.waiting ?? []).filter(w => (w as { id: string }).id !== m[1]);
        return { status: 200, body: { task: m[1], check: (ask.b as { check: string }).check, state: 'done', head: fb.head, parent: fb.head } };
    };
    await poll(page);
    if (opts.paired) await pairHere(page);
    return { fb, side };
}

const ov = (page: Page) => page.locator('#research-overview');
const itemOf = (page: Page, id: string) => ov(page).locator(`.research-overview__waiting-item[data-id="${id}"]`);

async function openItem(page: Page, id: string) {
    await page.evaluate(() => window.Strom.UI.openResearchOverview());
    const item = itemOf(page, id);
    await expect(item).toBeVisible();
    if (!(await item.getAttribute('class'))?.includes('is-open')) await item.locator('.research-overview__waiting-row').click();
    await expect(item).toHaveClass(/is-open/);
    return item;
}

const checks = (fb: FakeBridge) => (fb.here?.tunnelled ?? []).filter(a => a.p.startsWith('device/check/'));
const links = (page: Page) => page.evaluate(() => (window.Strom.UI as unknown as { __links: string[] }).__links);

test.describe('a check of a site answered in the app', () => {
    test.use({ locale: 'en-US' });

    test('paired: the page kept, three choices and a note, sent sealed; the item gone after 200; no mark, no terminal', async ({ page }) => {
        const { fb } = await research(page, { paired: true });
        const item = await openItem(page, CHECK);
        // K1.1: the link to the page stays.
        await expect(item.locator('a[href="https://archiv.example/kniha/12"]').first()).toBeVisible();
        const answer = item.locator('[data-action="answer"]').first();
        await expect(answer).toHaveText('Answer');
        await answer.click();
        const form = item.locator('.waiting-answer.is-check');
        await expect(form).toBeVisible();
        await expect(form.locator('.waiting-answer__choice-text')).toHaveText([
            'It works – the book and its images can be seen', 'Only to be viewed there', 'It does not work',
        ]);
        const send = form.locator('.waiting-answer__buttons button').first();
        await expect(send).toHaveText('Send answer');
        // One choice is needed.
        await expect(send).toBeDisabled();
        await form.locator('.waiting-answer__radio[value="view"]').check();
        await form.locator('textarea').fill('Only in the reading room\tfrom 2027');
        await expect(send).toBeEnabled();
        await send.click();
        await expect.poll(() => checks(fb).length).toBe(1);
        expect(checks(fb)[0]).toMatchObject({ m: 'POST', p: `device/check/${CHECK}`, b: { check: 'view', text: 'Only in the reading room\tfrom 2027', expect: AT } });
        await poll(page);
        await expect(itemOf(page, CHECK)).toHaveCount(0);
        // Nothing to the terminal.
        expect(await links(page)).toEqual([]);
    });

    test('409 waiting.changed: nothing written, the item says it changed; the choice kept', async ({ page }) => {
        const { side } = await research(page, { paired: true });
        side.next = { status: 409, body: { code: 'waiting.changed', id: CHECK, at: '2026-12-07T08:00:00Z' } };
        const item = await openItem(page, CHECK);
        await item.locator('[data-action="answer"]').first().click();
        const form = item.locator('.waiting-answer.is-check');
        await form.locator('.waiting-answer__radio[value="no"]').check();
        await form.locator('.waiting-answer__buttons button').first().click();
        await expect(item.locator('.waiting-answer-changed')).toBeVisible();
        await expect(itemOf(page, CHECK)).toHaveCount(1);
    });

    test('not paired: "Pair and send" asks the code, then sends sealed', async ({ page }) => {
        const { fb } = await research(page, { paired: false });
        const item = await openItem(page, CHECK);
        await item.locator('[data-action="answer"]').first().click();
        const form = item.locator('.waiting-answer.is-check');
        const send = form.locator('.waiting-answer__buttons button').first();
        await expect(send).toHaveText('Pair and send');
        await form.locator('.waiting-answer__radio[value="works"]').check();
        await send.click();
        await expect(page.locator('#prompt-input')).toBeVisible();
        await page.locator('#prompt-input').fill(HERE_CODE);
        await page.locator('#confirm-ok-btn').click();
        await expect.poll(() => checks(fb).map(a => a.b)).toEqual([{ check: 'works', expect: AT }]);
    });

    test('without waiting.check: the answer in the terminal as before', async ({ page }) => {
        await research(page, { features: FEATURES.filter(f => f !== 'waiting.check') });
        const item = await openItem(page, CHECK);
        await item.locator('[data-action="answer"]').first().click();
        await expect(item.locator('.waiting-answer')).toHaveCount(0);
        await expect.poll(() => links(page)).toEqual([expect.stringContaining(CHECK)]);
    });
});

test.describe('a transcript proposed, a conflict about a person', () => {
    test.use({ locale: 'en-US' });

    test('"Decide at the source" opens the source with the proposal; no terminal, no mark', async ({ page }) => {
        await research(page, {
            waiting: [{
                id: 'T0500', order: 0, what: 'Návrh přepisu: Oddací matrika Čapkov', kind: 'transcript', section: 'decide', at: AT, actions: [],
                group: { key: 'app', name: 'Strom' },
                proposal: { source: 'S0001', text: 'Josef Fíšek a Anna Svobodová', by: 'agent', at: AT },
            }],
        });
        const item = await openItem(page, 'T0500');
        const open = item.locator('[data-action="proposal"]');
        await expect(open).toHaveText('Decide at the source');
        await expect(open.locator('.research-open-mark, .ai-badge')).toHaveCount(0);
        await open.click();
        await expect(page.locator('#source-viewer-modal')).toHaveClass(/active/);
        expect(await links(page)).toEqual([]);
    });

    test('a person no longer in the tree: by the research\'s name and year; the sides as the research says them', async ({ page }) => {
        await research(page, {
            waiting: [{
                id: 'X0007', order: 0, what: 'Osoba smazaná v aplikaci, ve výzkumu upravená', kind: 'conflict', section: 'decide', at: AT,
                group: { key: 'conflicts', name: 'Rozpory' }, person: 'P0999', take: true, fact: 'PERSON',
                sides: { user: 'remove', research: 'keep' }, name: 'Bohumila Vymyšlená', born: '1871', sent: 'I0042',
                values: { user: 'deleted by send I0042', research: 'edited on 3 Dec' },
            }],
        });
        await page.evaluate(() => window.Strom.UI.openResearchOverview());
        const item = itemOf(page, 'X0007');
        await expect(item).toBeVisible();
        await expect(item.locator('.research-overview__waiting-who')).toHaveText('Bohumila Vymyšlená (b. 1871)');
        await expect(item.locator('.research-overview__waiting-sides')).toHaveText('From the app: deleted by send I0042 · In the research: edited on 3 Dec');
        await expect(item).not.toContainText('P0999');
    });
});

test.describe('the pairing in the research panel', () => {
    test.use({ locale: 'en-US' });

    test('not paired → Pair (the code) → paired, asked by device/me → Unpair → not paired', async ({ page }) => {
        const { fb } = await research(page, { paired: false });
        await page.route(`${BRIDGE}/events`, () => new Promise<void>(() => { /* never answers */ }));
        await page.evaluate(base => window.Strom.UI.startLiveFollow(base, { follow: true }), BRIDGE);
        const row = page.locator('#live-panel .live-panel-pair');
        await expect(row).toHaveAttribute('data-state', 'unpaired');
        await expect(row.locator('.live-panel-pair__text')).toHaveText('Not paired with the research');
        await row.locator('[data-action="here-pair"]').click();
        await page.locator('#prompt-input').fill(HERE_CODE);
        await page.locator('#confirm-ok-btn').click();
        await expect(row).toHaveAttribute('data-state', 'paired');
        await expect(row.locator('.live-panel-pair__text')).toHaveText('Paired with the research');
        await expect.poll(() => (fb.here?.tunnelled ?? []).some(a => a.p === 'device/me')).toBe(true);
        // No mark: it stays in the app.
        await expect(row.locator('.research-open-mark, .ai-badge')).toHaveCount(0);
        await row.locator('[data-action="here-unpair"]').click();
        await expect(row).toHaveAttribute('data-state', 'unpaired');
        expect((fb.here?.tunnelled ?? []).some(a => a.p === 'device/unpair')).toBe(true);
        await expect(page.locator('.toast').filter({ hasText: 'The app is no longer paired with the research.' })).toBeVisible();
    });

    test('a research without here.state: no pairing line', async ({ page }) => {
        await research(page, { features: FEATURES.filter(f => f !== 'here.state') });
        await page.route(`${BRIDGE}/events`, () => new Promise<void>(() => { /* never answers */ }));
        await page.evaluate(base => window.Strom.UI.startLiveFollow(base, { follow: true }), BRIDGE);
        await expect(page.locator('#live-panel')).toBeVisible();
        await expect(page.locator('#live-panel .live-panel-pair')).toHaveCount(0);
    });

    test('the research forgot the pairing (401 on device/me): the line says not paired', async ({ page }) => {
        const { fb } = await research(page, { paired: true });
        fb.here!.x = 'unpaired';
        await page.route(`${BRIDGE}/events`, () => new Promise<void>(() => { /* never answers */ }));
        await page.evaluate(base => window.Strom.UI.startLiveFollow(base, { follow: true }), BRIDGE);
        await expect(page.locator('#live-panel .live-panel-pair')).toHaveAttribute('data-state', 'unpaired');
    });
});

test.describe('German, light and dark, long names', () => {
    test.use({ locale: 'de-DE' });
    const LONG_WHAT = 'Prüfen, was online ist: Trauungsmatrik Großhofen-Unterwaldkirchen 1840–1870 mit Index';
    const LONG_SITE = 'matrikenportal-unterwaldkirchen.example';

    for (const width of [1440, 1024, 390]) {
        test(`at ${width}: the check form, the pairing line and a person's sides — nothing spills, nothing overlaps`, async ({ page }) => {
            const item = { ...checkItem(), what: LONG_WHAT, group: { key: `host:${LONG_SITE}`, name: LONG_SITE, kind: 'web' } };
            const person = {
                id: 'X0007', order: 1, what: 'Osoba smazaná v aplikaci, ve výzkumu upravená', kind: 'conflict', section: 'decide', at: AT,
                group: { key: 'conflicts', name: 'Rozpory' }, person: 'P0999', take: true, fact: 'PERSON', sides: { user: 'remove', research: 'keep' },
                name: 'Bohumila Vymyšlená-Pomněnková', born: '1871', values: { user: 'gelöscht mit der Sendung I0042', research: 'am 3. Dezember bearbeitet' },
            };
            await research(page, { paired: true, waiting: [item, person] });
            await page.setViewportSize({ width, height: width > 640 ? 900 : 844 });
            await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
            if (width > 640) {
                await page.route(`${BRIDGE}/events`, () => new Promise<void>(() => { /* never answers */ }));
                await page.evaluate(base => window.Strom.UI.startLiveFollow(base, { follow: true }), BRIDGE);
                await expect(page.locator('#live-panel .live-panel-pair')).toHaveAttribute('data-state', 'paired');
                if (process.env.UICHECK_DIR) await page.locator('#live-panel').screenshot({ path: `${process.env.UICHECK_DIR}/175-panel-${width}.png` });
            }
            const it = await openItem(page, CHECK);
            await it.locator('[data-action="answer"]').first().click();
            const form = page.locator('.waiting-answer.is-check');
            await expect(form).toBeVisible();
            await form.locator('.waiting-answer__radio[value="works"]').check();
            const roots = ['.waiting-answer.is-check', ...(width > 640 ? ['#live-panel .live-panel-pair'] : [])];
            for (const scheme of ['light', 'dark'] as const) {
                await page.emulateMedia({ colorScheme: scheme });
                for (const root of roots) {
                    const spill = await page.locator(root).evaluate((o) => [o, ...o.querySelectorAll<HTMLElement>('*')]
                        .filter(n => n.scrollWidth > n.clientWidth + 1 && n.clientWidth > 0 && !['hidden', 'clip', 'auto'].includes(getComputedStyle(n).overflowX))
                        .map(n => `${n.className} ${n.scrollWidth}/${n.clientWidth}`));
                    expect(spill, root).toEqual([]);
                }
                expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
                const boxes = await form.locator('.waiting-answer__choice, textarea, .waiting-answer__foot, .waiting-answer__buttons button')
                    .evaluateAll(els => els.filter(e => e.getClientRects().length > 0).map(e => { const r = e.getBoundingClientRect(); return { c: e.className, l: r.left, r: r.right, t: r.top, b: r.bottom }; }));
                for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
                    const p = boxes[i], q = boxes[j];
                    expect(Math.min(p.r, q.r) - Math.max(p.l, q.l) > 0.5 && Math.min(p.b, q.b) - Math.max(p.t, q.t) > 0.5, `${p.c} / ${q.c}`).toBe(false);
                }
                if (process.env.UICHECK_DIR) await page.screenshot({ path: `${process.env.UICHECK_DIR}/175-check-${width}-${scheme}.png` });
            }
            await page.emulateMedia({ colorScheme: 'light' });
            if (width <= 640) return;
            await form.locator('.waiting-answer__buttons button').last().click();
            const p = itemOf(page, 'X0007');
            await p.scrollIntoViewIfNeeded();
            await expect(p.locator('.research-overview__waiting-sides')).toHaveText('Aus der App: gelöscht mit der Sendung I0042 · In der Forschung: am 3. Dezember bearbeitet');
            const spill = await p.evaluate((o) => [o, ...o.querySelectorAll<HTMLElement>('*')]
                .filter(n => n.scrollWidth > n.clientWidth + 1 && n.clientWidth > 0 && !['hidden', 'clip'].includes(getComputedStyle(n).overflowX) && getComputedStyle(n).textOverflow !== 'ellipsis')
                .map(n => `${n.className} ${n.scrollWidth}/${n.clientWidth}`));
            expect(spill).toEqual([]);
            if (process.env.UICHECK_DIR) await p.screenshot({ path: `${process.env.UICHECK_DIR}/175-person-${width}.png` });
        });
    }
});
