import { test, expect, Page, Route } from '@playwright/test';
import { fakeBridge, links, openResearch, poll, BRIDGE } from './research-bridge.js';

/**
 * Which sources a house is researched for (spec 210 §9): without any choice one click sends the right scope in each
 * state of the house, the sentence follows the choice, a refused scope is said and what is chosen stays, a source can
 * be added to the region's list on the way; the setting off through the terminal's link; an older research as before.
 * A fake bridge with invented data.
 */

const KEY = 'belokamen|16';
const FEATURES = ['house', 'house.material', 'house.request', 'house.request.top', 'house.request.scope', 'house.request.scope.link', 'house.sources'];
type Src = Record<string, unknown> & { id: string };
const src = (n: number, state = 'new', over: Record<string, unknown> = {}): Src =>
    ({ id: `kraj:s${n}`, kind: 'cadastre', text: `Mapa ${n}`, years: '1833', who: 'research', state, ...(['new', 'partial', 'failed', 'left'].includes(state) ? { unpassed: true } : {}), ...over });

function scope(first: string, sources: Src[], over: Record<string, unknown> = {}): Record<string, unknown> {
    const n = (s: string): number => sources.filter(x => x.state === s && x.who !== 'person').length;
    return {
        region: { key: 'kraj', name: 'Modelový kraj' }, default: first,
        counts: { new: n('new'), partial: n('partial'), failed: n('failed'), left: n('left'), passed: n('passed'), unknown: n('unknown'), person: sources.filter(x => x.who === 'person').length },
        sources, estimate: { base: { minutes: 10 }, perSource: { minutes: 5 }, measured: false }, ...over,
    };
}
const SOME = [src(1), src(2, 'partial', { at: '2027-02-03' }), src(3, 'passed', { at: '2026-10-02' }), src(4, 'new', { who: 'person', text: 'Zápisky spolku', unpassed: undefined })];

interface Fake { scope: Record<string, unknown> | undefined; requests: Record<string, unknown>[]; answers: { status: number; body: unknown }[]; reads: number; failRead: boolean; added: Record<string, unknown>[]; }

async function setup(page: Page, said: Record<string, unknown> | undefined, opts: { features?: string[]; on?: boolean; state?: string } = {}): Promise<Fake> {
    await page.clock.setFixedTime(new Date('2027-03-20T10:30:00Z'));
    const fake: Fake = { scope: said, requests: [], answers: [], reads: 0, failRead: false, added: [] };
    const row = { id: 'A0001', key: KEY, place: { key: 'belokamen', id: 'L0001', name: 'Bělokamen' }, house: '16', persons: 2, years: { from: 1820, to: 1880 },
        state: opts.state ?? 'done', at: '2027-02-04', summary: { events: 1, holders: 0, residents: 0, unknown: 0, materials: 0, passed: 1 } };
    await fakeBridge(page, {
        features: opts.features ?? FEATURES, links: ['send', 'open', 'live', 'app', 'setup'],
        statusExtra: { houses: { on: opts.on ?? true, rev: 'r1', counts: { done: 1, running: 0, queued: 0, waiting: 0, held: 0 } } },
    });
    const json = (route: Route, status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    await page.route(u => u.origin + u.pathname === `${BRIDGE}/houses`, route => json(route, 200, { rev: 'r1', houses: [row] }));
    await page.route(u => (u.origin + u.pathname).startsWith(`${BRIDGE}/houses/`), async route => {
        const path = decodeURIComponent(new URL(route.request().url()).pathname.replace(/^.*\/houses\//, ''));
        const post = route.request().method() === 'POST' ? JSON.parse(route.request().postData() ?? 'null') as Record<string, unknown> : null;
        if (path === 'sources') {
            const list = { rev: '0'.repeat(16), region: { key: 'kraj', name: 'Modelový kraj', state: 'found', base: 'list', houses: 3, towns: 1 }, searched: [], missing: [], sources: [] as unknown[] };
            if (!post) { await json(route, 200, list); return; }
            fake.added.push(post);
            const added = { id: 'n1', kind: post.kind, text: post.text, who: post.who, origin: 'person', addedAt: '2027-03-20' };
            const s = fake.scope as { sources: Src[] };
            fake.scope = scope('unpassed', [...s.sources, src(9, 'new', { id: 'kraj:n1', text: post.text })]);
            await json(route, 200, { rev: '1'.repeat(16), row: added, list: { ...list, rev: '1'.repeat(16), sources: [added] }, head: 'a'.repeat(40), parent: 'b'.repeat(40) });
            return;
        }
        if (path === 'request') {
            fake.requests.push(post!);
            const answer = fake.answers.shift() ?? { status: 200, body: { house: { ...row, state: 'queued', task: 'T0050', work: 'house' }, task: 'T0050', head: 'a1b2c3d4e5f6', parent: '9b8c7d6e5f40' } };
            await json(route, answer.status, answer.body);
            return;
        }
        fake.reads++;
        if (fake.failRead) { await json(route, 500, {}); return; }
        await json(route, 200, { ...row, numbers: [], timeline: [], holders: [], residents: [], maps: [], passed: [], manual: [], unknown: [], archiveOnly: [], sensitive: [],
            same: [], persons: [], materials: [], ...(fake.scope ? { scope: fake.scope } : {}) });
    });
    await openResearch(page);
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        for (const p of Object.values(dm.getData().persons) as { id: string; firstName: string }[]) {
            const at = p.firstName === 'Anna' ? 'čp. 4' : p.firstName === 'Josef' || p.firstName === 'Jan' ? 'čp. 16' : '';
            if (at) dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: at, birthDate: p.firstName === 'Jan' ? '1850' : '1820' } as never);
        }
    });
    await poll(page);
    return fake;
}

const win = (page: Page) => page.locator('#house-request-modal');
const area = (page: Page) => page.locator('#hrq-area');
const go = (page: Page) => page.locator('#hrq-go');
const link = (page: Page) => page.locator('#hrq-scope-link');
async function open(page: Page, again = true): Promise<void> {
    await page.evaluate(([k, a]) => { const ui = window.Strom.UI; ui.openHouseRequest(ui.treeHouseOf(k as string)!, a as boolean); }, [KEY, again] as const);
    await expect(win(page)).toBeVisible();
}

test.describe('Which sources a house is researched for', () => {
    test('not researched yet: one click sends everything with the residents; the house alone on a choice @smoke', async ({ page }) => {
        const fake = await setup(page, scope('all', SOME), { state: 'none' });
        await open(page, false);
        await expect(area(page)).toContainText('All sources are gone through: the history of the house and its residents');
        await expect(page.locator('#hrq-scope')).toHaveCount(0);
        await link(page).click();
        await expect(link(page)).toHaveAttribute('aria-expanded', 'true');
        await expect(win(page).locator('[data-hrq-which]')).toHaveCount(0);
        await win(page).locator('[data-hrq-what="house"]').check();
        await expect(area(page)).toContainText('not parish registers or censuses');
        await expect(win(page).locator('[data-hrq-what="house"]')).toBeFocused();
        await link(page).click();
        await expect(area(page)).toContainText('its residents (parish registers');
        await go(page).click();
        await expect(win(page)).toHaveCount(0);
        expect(fake.requests).toEqual([{ house: KEY, top: true, what: 'people' }]);
    });

    test('something left: one click sends only that; the choice says how much and changes the sentence and the estimate', async ({ page }) => {
        const fake = await setup(page, scope('unpassed', SOME));
        await open(page);
        await expect(area(page)).toHaveText('Only sources not gone through: 1 new and 1 unfinished; only the house is searched for, not its residents.');
        await expect(page.locator('#hrq-cost')).toContainText('20');
        await expect(go(page)).toBeEnabled();
        await link(page).click();
        await expect(win(page).locator('[data-hrq-which="unpassed"]')).toBeChecked();
        await expect(win(page).locator('.hrq-few li')).toHaveText(['Mapa 1', 'Mapa 2']);
        await win(page).locator('[data-hrq-which="all"]').check();
        await expect(area(page)).toContainText('All sources are gone through again');
        await expect(win(page)).toContainText('Nothing is deleted');
        await win(page).locator('[data-hrq-what="people"]').check();
        await expect(area(page)).toContainText('the house and its residents are searched for.');
        await link(page).click();
        await expect(link(page)).toBeFocused();
        await expect(area(page)).toContainText('Only sources not gone through');
        await go(page).click();
        await expect(win(page)).toHaveCount(0);
        expect(fake.requests).toEqual([{ house: KEY, top: true, scope: { kind: 'unpassed' }, what: 'house' }]);
    });

    test('the chosen ones: what is left ticked first, a tick keeps the place, none chosen does not go', async ({ page }) => {
        const fake = await setup(page, scope('unpassed', SOME));
        await open(page);
        await link(page).click();
        await win(page).locator('[data-hrq-which="selected"]').check();
        const box = (n: number) => win(page).locator(`[data-hrq-src="kraj:s${n}"]`);
        await expect(win(page).locator('[data-hrq-src]:checked')).toHaveCount(2);
        await expect(win(page)).not.toContainText('Zápisky spolku');
        await expect(win(page)).toContainText('Sources gone through by hand (1)');
        await box(1).uncheck();
        await box(2).uncheck();
        await expect(box(2)).toBeFocused();
        await expect(go(page)).toBeDisabled();
        await expect(page.locator('#hrq-why')).toHaveText('Nothing chosen: tick at least one source. No empty task is made.');
        await expect(page.locator('#hrq-cost')).toBeHidden();
        await box(3).check();
        await expect(page.locator('#hrq-why')).toBeHidden();
        await expect(area(page)).toContainText('1 chosen source is gone through');
        await expect(page.locator('#hrq-count')).toContainText('1 of 3 chosen');
        await go(page).click();
        await expect(win(page)).toHaveCount(0);
        expect(fake.requests).toEqual([{ house: KEY, top: true, scope: { kind: 'selected', sources: ['kraj:s3'] }, what: 'house' }]);
    });

    test('everything gone through: the choice open, nothing chosen, why the button rests', async ({ page }) => {
        const fake = await setup(page, scope('none', [src(1, 'passed'), src(2, 'passed')]));
        await open(page);
        await expect(area(page)).toContainText('All sources have been gone through for the house and none are new');
        await expect(win(page).locator('[data-hrq-which]')).toHaveCount(2);
        await expect(win(page).locator('[data-hrq-which]:checked')).toHaveCount(0);
        await expect(go(page)).toBeDisabled();
        await expect(page.locator('#hrq-why')).toHaveText('First choose which sources to go through.');
        await expect(link(page)).toHaveCount(0);
        await win(page).locator('[data-hrq-which="all"]').check();
        await expect(go(page)).toBeEnabled();
        await go(page).click();
        await expect(win(page)).toHaveCount(0);
        expect(fake.requests).toEqual([{ house: KEY, top: true, scope: { kind: 'all' }, what: 'house' }]);
    });

    test('a chosen source gone meanwhile: said by its text, the rest stays chosen and goes', async ({ page }) => {
        const fake = await setup(page, scope('unpassed', SOME));
        await open(page);
        await link(page).click();
        await win(page).locator('[data-hrq-which="selected"]').check();
        fake.answers.push({ status: 409, body: { code: 'scope.gone', error: 'scope.gone', sources: ['kraj:s1'] } });
        fake.scope = scope('unpassed', SOME.slice(1));
        await go(page).click();
        await expect(win(page).locator('[role="alert"]')).toHaveText('The source “Mapa 1” has meanwhile gone from the list. The choice stays without it; it can be sent again.');
        await expect(win(page).locator('[data-hrq-src]')).toHaveCount(2);
        await expect(win(page).locator('[data-hrq-src="kraj:s2"]')).toBeChecked();
        await go(page).click();
        await expect(win(page)).toHaveCount(0);
        expect(fake.requests[1]).toMatchObject({ scope: { kind: 'selected', sources: ['kraj:s2'] } });
    });

    test('a signed one is chosen and counted, one by hand is not offered; gone back to a person meanwhile, the house is read again (spec 211)', async ({ page }) => {
        const own = { who: 'person', unpassed: undefined, route: 'manual' };
        const mine = src(4, 'new', { ...own, text: 'Zápisky spolku', why: 'paid' });
        const fake = await setup(page, scope('unpassed', [src(1, 'new', { route: 'signed' }), src(2, 'new', { route: 'direct' }), mine]));
        await open(page);
        await link(page).click();
        await win(page).locator('[data-hrq-which="selected"]').check();
        await expect(win(page).locator('[data-hrq-src="kraj:s1"]')).toBeChecked();
        await expect(win(page).locator('[data-hrq-src="kraj:s1"]')).toBeEnabled();
        await expect(win(page).locator('[data-hrq-src]')).toHaveCount(2);
        await expect(page.locator('#hrq-count')).toContainText('2 of 2 chosen');
        await expect(win(page)).toContainText('Sources gone through by hand (1)');
        fake.answers.push({ status: 400, body: { code: 'scope.person', error: 'scope.person', sources: ['kraj:s1'] } });
        fake.scope = scope('unpassed', [src(1, 'new', { ...own, sign: 'paused' }), src(2, 'new', { route: 'direct' }), mine]);
        const reads = fake.reads;
        await go(page).click();
        await expect(win(page).locator('[role="alert"]')).toBeVisible();
        await expect.poll(() => fake.reads).toBe(reads + 1);
        await expect(win(page).locator('[data-hrq-src="kraj:s1"]:checked')).toHaveCount(0);
        await go(page).click();
        await expect(win(page)).toHaveCount(0);
        expect(fake.requests[1]).toMatchObject({ scope: { kind: 'selected', sources: ['kraj:s2'] } });
    });

    test('nothing left by now: the sources read again and the choice open', async ({ page }) => {
        const fake = await setup(page, scope('unpassed', SOME));
        await open(page);
        await expect(area(page)).toContainText('1 new and 1 unfinished');
        fake.answers.push({ status: 409, body: { code: 'scope.nothing', error: 'scope.nothing' } });
        fake.scope = scope('none', [src(1, 'passed')]);
        await go(page).click();
        await expect(win(page).locator('[data-hrq-which]')).toHaveCount(2);
        // Said once: the first line says it now (spec 210, finding 6).
        await expect(area(page)).toContainText('none are new');
        await expect(win(page).locator('[role="alert"]')).toHaveCount(0);
        await expect(go(page)).toBeDisabled();
        // Something new by the next opening: the choice drawn from what was read before is not left open.
        await page.evaluate(() => window.Strom.UI.closeHouseRequest());
        fake.scope = scope('unpassed', SOME);
        await open(page);
        await expect(area(page)).toContainText('1 new and 1 unfinished');
        await expect(link(page)).toHaveAttribute('aria-expanded', 'false');
    });

    test('the sources cannot be read: the default goes all the same', async ({ page }) => {
        const fake = await setup(page, scope('unpassed', SOME));
        fake.failRead = true;
        await open(page);
        await expect.poll(() => fake.reads).toBeGreaterThan(0);
        await expect(link(page)).toHaveCount(0);
        await expect(go(page)).toBeEnabled();
        await go(page).click();
        await expect(win(page)).toHaveCount(0);
        expect(fake.requests).toEqual([{ house: KEY, top: true, scope: { kind: 'unpassed' }, what: 'house' }]);
    });

    test('a source added to the region\'s list on the way is chosen; Cancel of the form changes nothing', async ({ page }) => {
        const fake = await setup(page, scope('unpassed', SOME));
        await open(page);
        await link(page).click();
        await win(page).locator('[data-hrq-which="selected"]').check();
        const add = win(page).locator('[data-hrq="scope-add"]');
        await add.click();
        await expect(page.locator('#hsf-text')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('#hsf-text')).toHaveCount(0);
        await expect(add).toBeFocused();
        await add.click();
        await page.locator('#hsf-kind').selectOption('cadastre');
        await page.locator('#hsf-text').fill('Mapa <nová>');
        await page.locator('#hsf-url').fill('https://example.org/mapa');
        await page.locator('[name="hsf-who"][value="research"]').check();
        await page.locator('#hsf-go').click();
        await expect(page.locator('#hsf-text')).toHaveCount(0);
        const added = win(page).locator('[data-hrq-src="kraj:n1"]');
        await expect(added).toBeChecked();
        await expect(added).toBeFocused();
        expect(fake.added).toHaveLength(1);
        await expect(page.locator('#hrq-count')).toContainText('3 of 4 chosen');
        await expect(win(page).locator('.hpf-note[role="status"]')).toContainText('Cadastre and old maps');
    });

    test('the setting off: the terminal\'s link carries the scope; without that the terminal sets it', async ({ page }) => {
        const fake = await setup(page, scope('unpassed', SOME), { on: false });
        await open(page);
        await expect(win(page)).toContainText('The chosen scope goes to the terminal.');
        await go(page).click();
        await expect.poll(() => fake.requests.length).toBe(1);
        expect(fake.requests[0]).toMatchObject({ scope: { kind: 'unpassed' }, what: 'house' });
    });

    test('the setting off, no scope in the link: no choice, none sent, and who sets it', async ({ page }) => {
        const fake = await setup(page, scope('unpassed', SOME), { on: false, features: FEATURES.filter(f => f !== 'house.request.scope.link') });
        fake.answers.push({ status: 403, body: { code: 'house.link', error: 'house.link' } });
        await open(page);
        await expect(win(page)).toContainText('The research sets the scope in the terminal: only new sources and those not gone through.');
        await expect(link(page)).toHaveCount(0);
        await go(page).click();
        await expect.poll(() => links(page)).toHaveLength(1);
        expect(fake.requests).toEqual([{ house: KEY, top: true }]);
    });

    test('an older research: the dialog and the request as before', async ({ page }) => {
        const fake = await setup(page, undefined, { features: ['house', 'house.request'] });
        await open(page);
        await expect(link(page)).toHaveCount(0);
        await expect(page.locator('#hrq-why')).toHaveCount(0);
        await go(page).click();
        await expect(win(page)).toHaveCount(0);
        expect(fake.requests).toEqual([{ house: KEY }]);
        expect(fake.reads).toBe(0);
    });
});
