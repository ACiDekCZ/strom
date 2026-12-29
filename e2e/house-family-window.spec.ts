import { test, expect, Page, Route } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { fakeBridge, fakeHere, openResearch, pairHere, poll, researchGed, BRIDGE, HEAD, HERE_CODE, type FakeBridge, type HereAsk } from './research-bridge.js';

/**
 * A house's rows off the tree and its window in time (spec 145 T33–T35) with a fake bridge: a row's source numbers
 * to the list and back, "maybe family" opening one detail (Follow up, Reject with its Undo, Add to the tree… and the
 * row's link to the research), Find family outside the tree with nothing new, "Researched from–to" with Further
 * back, the town's family search and extension for many houses, a saved page without any of it, and a research
 * without the features. Invented data: the Fíšek family of Bělokamen čp. 16, the Melichárek rows off the tree.
 */

const LINKS = ['send', 'open', 'live', 'app', 'setup'];
const BASE = ['house', 'house.material', 'house.request'];
const T3435 = ['house.window', 'house.extend', 'house.family', 'house.familyCheck', 'house.familyFind', 'house.residentLink'];
/** Deciding a hypothesis sealed as the app paired here (the rejection's abandon). */
const DECIDE = ['decide.here', 'decide.parents', 'decide.person', 'decide.note'];
const FEATURES = [...BASE, ...T3435, ...DECIDE];
const KEY = 'belokamen|16';
const LONG = 'Kvido Bonifác Melichárek Zbořil';
const WRITE_HEAD = { head: 'a1b2c3d4e5f6', parent: '9b8c7d6e5f40' };

/** The tree's file with a second source the rows cite. */
const GED = researchGed(HEAD, ['0 @S0002@ SOUR', '1 TITL Pozemková kniha Bělokamen', '1 REFN S0002']);

type Rec = Record<string, unknown>;

function family(hypothesis: string, relation: string, init: Rec = {}): Rec {
    return { hypothesis, to: 'P0003', relation, basis: 'surname', certainty: 'medium', text: 'Stejné příjmení v sousední obci.',
        sources: [{ source: 'S0002', page: 'fol. 7' }], status: 'open', check: { status: 'none' }, ...init };
}

/** The research's whole result of čp. 16: Josef of the tree, a holder and a resident off the tree that may be family. */
function detail(opts: { family?: boolean; window?: Rec | null } = {}): Rec {
    const fam = opts.family !== false;
    return {
        id: 'A0001', key: KEY, place: { key: 'belokamen', id: 'L0001', name: 'Bělokamen' }, house: '16', persons: 2,
        years: { from: 1845, to: 1902 }, state: 'done', at: '2026-11-01T09:00:00Z',
        summary: { events: 0, holders: 2, residents: 1, unknown: 0, materials: 0, passed: 0, ...(fam ? { family: 2 } : {}) },
        numbers: [], timeline: [],
        holders: [
            { id: 'h1', name: 'Josef Fíšek', person: 'P0001', from: '1845', to: '1880', how: 'inheritance', sources: [{ source: 'S0001' }] },
            { id: 'h2', name: LONG, from: '1884', to: '1902', how: 'purchase',
                sources: [{ source: 'S0001', page: 'fol. 52' }, { source: 'S0002', page: 'fol. 9' }],
                ...(fam ? { family: family('H0101', 'sibling') } : {}) },
        ],
        residents: [
            { id: 'r1', name: 'Zoraida Melichárková', role: 'lodger', from: '1886', to: '1890', sources: [{ source: 'S0002' }],
                ...(fam ? { family: family('H0102', 'sibling', { certainty: 'high' }) } : {}) },
        ],
        ...(opts.window === null ? {} : { window: opts.window ?? { from: 1845, to: 1902, past: 'more', future: 'more' } }),
        unknown: [], passed: [], maps: [], manual: [], archiveOnly: [], sensitive: [], same: [], materials: [],
    };
}

interface Fake {
    bridge: FakeBridge;
    /** What the house page reads (`GET /houses/<key|id>`), changed by the writes. */
    detail: Rec;
    /** Every POST under `/houses/`: its path and body. */
    posts: { path: string; body: Rec }[];
    /** The sealed decisions (the rejection's abandon). */
    tunnelled: HereAsk[];
    /** The answer to a POST by its path (family, extend, resident), from its body. */
    reply: Record<string, (body: Rec) => { status: number; body: unknown }>;
    /** Holds a POST's answer until the promise settles (a late answer), from its path and body. */
    hold?: (path: string, body: Rec) => Promise<void> | undefined;
}

async function setup(page: Page, opts: { features?: string[]; detail?: Rec; viewport?: { width: number; height: number }; paired?: boolean } = {}): Promise<Fake> {
    if (opts.viewport) await page.setViewportSize(opts.viewport);
    const features = opts.features ?? FEATURES;
    const bridge = await fakeBridge(page, {
        features, links: LINKS, treeGed: GED,
        statusExtra: { houses: { on: false, rev: 'r1', counts: { done: 1, running: 0, queued: 0, waiting: 0, held: 0 },
            estimate: { perFamilyCheck: { minutes: 12, measured: true } } } },
    });
    const fake: Fake = { bridge, detail: opts.detail ?? detail(), posts: [], tunnelled: [], reply: {} };
    if (features.includes('decide.here')) {
        bridge.here = fakeHere();
        bridge.here.onTunnel = ask => {
            fake.tunnelled.push(ask);
            const m = /^device\/hypothesis\/([^/]+)$/.exec(ask.p);
            return m ? { status: 200, body: { decided: m[1], state: 'abandoned' } } : null;
        };
    }
    const listRow = (): Rec => {
        const { numbers: _n, timeline: _t, holders: _h, residents: _r, window: _w, unknown: _u, passed: _p, maps: _m, manual: _ma,
            archiveOnly: _a, sensitive: _s, same: _sa, materials: _mt, ...row } = fake.detail;
        return row;
    };
    await page.route(u => `${u.origin}${u.pathname}` === `${BRIDGE}/houses`, async (route: Route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ rev: 'r1', houses: [listRow()] }) });
    });
    await page.route(u => `${u.origin}${u.pathname}`.startsWith(`${BRIDGE}/houses/`), async (route: Route) => {
        const req = route.request();
        const path = decodeURIComponent(new URL(req.url()).pathname.replace(/^.*\/houses\//, ''));
        if (req.method() === 'POST') {
            const body = JSON.parse(req.postData() ?? 'null') as Rec;
            fake.posts.push({ path, body });
            const r = fake.reply[path]?.(body) ?? { status: 404, body: { error: 'Not found.', code: 'route.unknown' } };
            await fake.hold?.(path, body);
            await route.fulfill({ status: r.status, contentType: 'application/json', body: JSON.stringify(r.body) });
            return;
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fake.detail) });
    });
    await openResearch(page, { ged: GED });
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        for (const p of Object.values(dm.getData().persons) as { id: string; firstName: string }[]) {
            if (p.firstName === 'Josef') {
                dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1820',
                    deathPlace: 'Bělokamen', deathAddress: 'čp. 16', deathDate: '1880' } as never);
            }
            if (p.firstName === 'Jan') dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1850' } as never);
        }
    });
    await poll(page);
    if (features.includes('decide.here') && opts.paired !== false) await pairHere(page);
    return fake;
}

const win = (page: Page) => page.locator('#house-page-modal');
const people = (page: Page) => win(page).locator('#hp-sec-people');
const nameBtn = (page: Page, row: string) => people(page).locator(`.hp-ext-btn[data-hp-row="${row}"]`);
const toast = (page: Page, text: string | RegExp) => page.locator('.toast, .undo-toast').filter({ hasText: text });

async function openPage(page: Page): Promise<void> {
    await page.evaluate(k => window.Strom.UI.openHousePage(k), KEY);
    await expect(win(page).locator('#hp-title')).toHaveText('Bělokamen čp.\u00a016');
    await expect(people(page)).toBeVisible();
}

/** A set detail in the fake's own words: a holder's or a resident's family. */
function rowOf(d: Rec, id: string): Rec {
    return [...d.holders as Rec[], ...d.residents as Rec[]].find(r => r.id === id)!;
}

test.describe('A house\'s source numbers (spec 145 T33)', () => {
    test('a number scrolls to its source, flashed with "Back to the row", which brings the focus back to the number', async ({ page }) => {
        await setup(page);
        await openPage(page);
        const row = people(page).locator('tr#hp-row-h2');
        // One source, one number, whatever its page: S0001 1, S0002 2.
        await expect(row.locator('a.hp-cite')).toHaveText(['1', '2']);
        await row.locator('a.hp-cite[href="#hp-src-2"]').click();
        const src = win(page).locator('.hp-sr#hp-src-2');
        await expect(src).toHaveClass(/is-flash/);
        await expect(src.locator('.hp-sr-back')).toHaveText('↩\uFE0E Back to the row');
        await expect(src).toBeInViewport();
        await src.locator('.hp-sr-back').click();
        await expect(src.locator('.hp-sr-back')).toHaveCount(0);
        await expect(row.locator('a.hp-cite[href="#hp-src-2"]')).toBeFocused();
    });

    for (const vp of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 390, height: 844 }]) {
        test(`a long name with two numbers and its label fits its table at ${vp.width}`, async ({ page }) => {
            await setup(page, { viewport: vp });
            await openPage(page);
            // The wider fonts of CI's Linux runners (Verdana / DejaVu Sans) as here.
            await page.addStyleTag({ content: '#house-page-modal * { font-family: Verdana, "DejaVu Sans", sans-serif !important; }' });
            await expect(nameBtn(page, 'h2')).toBeVisible();
            const sizes = await people(page).locator('table.hp-table').evaluateAll(tables => tables.map(t => {
                const box = t.getBoundingClientRect();
                const sec = t.closest('section, .pp-sec, #hp-sec-people')!.getBoundingClientRect();
                return { scroll: t.scrollWidth, client: t.clientWidth, right: box.right, secRight: sec.right };
            }));
            expect(sizes.length).toBe(2);
            for (const s of sizes) {
                expect(s.scroll).toBe(s.client);
                expect(s.right).toBeLessThanOrEqual(s.secRight + 1);
            }
        });
    }
});

test.describe('Maybe family (spec 145 T34 §2)', () => {
    test('a name opens its detail under the row, one at a time, Escape closes it with the focus back on the name', async ({ page }) => {
        await setup(page);
        await openPage(page);
        await expect(people(page).locator('tr#hp-row-h2 .hp-ext-rl--fam')).toHaveText('· maybe family ›');
        await expect(people(page)).toContainText('2 possible relatives outside the tree');
        await nameBtn(page, 'h2').click();
        const dt = people(page).locator('tr.hp-dt');
        await expect(dt).toHaveCount(1);
        await expect(dt.locator('.hp-dt-box#hp-dt-h2')).toContainText('brother · certainty medium');
        await expect(nameBtn(page, 'h2')).toHaveAttribute('aria-expanded', 'true');
        await nameBtn(page, 'r1').click();
        await expect(dt).toHaveCount(1);
        await expect(dt.locator('.hp-dt-box#hp-dt-r1')).toContainText('sister · certainty high');
        await expect(nameBtn(page, 'h2')).toHaveAttribute('aria-expanded', 'false');
        await page.keyboard.press('Escape');
        await expect(dt).toHaveCount(0);
        await expect(win(page)).toBeVisible();
        await expect(nameBtn(page, 'r1')).toBeFocused();
    });

    test('Follow up (AI) sends the hypothesis\' check and the follow-up is in the queue', async ({ page }) => {
        const fake = await setup(page);
        fake.reply.family = body => {
            if (body.check !== true) return { status: 400, body: { error: 'no' } };
            (rowOf(fake.detail, 'h2').family as Rec).check = { status: 'queued', task: 'T0301' };
            return { status: 200, body: { house: fake.detail, task: 'T0301', made: true, ...WRITE_HEAD } };
        };
        await openPage(page);
        await nameBtn(page, 'h2').click();
        const box = people(page).locator('#hp-dt-h2');
        await expect(box.locator('.hs[data-state="none"]')).toHaveText('not done');
        const check = box.locator('[data-hp-act="family-check"]');
        await expect(check).toContainText('Follow up');
        await expect(check.locator('.research-ai-badge')).toHaveCount(1);
        await expect(check.locator('.research-open-mark')).toHaveCount(0);
        await check.click();
        await expect.poll(() => fake.posts).toEqual([{ path: 'family', body: { house: 'A0001', hypothesis: 'H0101', check: true } }]);
        await expect(toast(page, 'The follow-up is in the research queue.')).toBeVisible();
        await expect(box.locator('.hs[data-state="queued"]')).toBeVisible();
        await expect(box.locator('.hs-code')).toHaveText('T0301');
        await expect(box.locator('[data-hp-act="family-check"]')).toHaveCount(0);
    });

    test('Reject: hidden at once, Undo sends nothing; again, once its Undo is gone the research abandons it', async ({ page }) => {
        const fake = await setup(page);
        await openPage(page);
        const label = people(page).locator('tr#hp-row-r1 .hp-ext-rl');
        await nameBtn(page, 'r1').click();
        await people(page).locator('#hp-dt-r1 [data-hp-act="family-reject"]').click();
        await expect(label).toHaveText('· outside the tree ›');
        await expect(people(page).locator('#hp-dt-r1 .hp-dt-note')).toHaveText('maybe family rejected');
        await expect(people(page)).toContainText('1 possible relative outside the tree');
        const t = toast(page, 'Maybe family rejected.');
        await t.locator('.toast-action').click();
        await expect(label).toHaveText('· maybe family ›');
        // Undone: nothing goes to the research, also after the Undo's time.
        await page.waitForTimeout(6500);
        expect(fake.tunnelled).toEqual([]);
        await people(page).locator('#hp-dt-r1 [data-hp-act="family-reject"]').click();
        await expect(label).toHaveText('· outside the tree ›');
        // The Undo's 6 s run out (the page's own timer; no clock jump while the bridge is asked).
        await expect.poll(() => fake.tunnelled.map(a => ({ m: a.m, p: a.p })), { timeout: 15_000 })
            .toEqual([{ m: 'POST', p: 'device/hypothesis/H0102' }]);
        expect(fake.tunnelled[0]!.b).toMatchObject({ abandon: true });
        expect(fake.posts).toEqual([]);
    });

    test('Reject the research could not write (500, 507): the row is back, the app\'s own words, no path', async ({ page }) => {
        const fake = await setup(page);
        await openPage(page);
        const label = people(page).locator('tr#hp-row-r1 .hp-ext-rl');
        await nameBtn(page, 'r1').click();
        for (const [status, said] of [[500, 'The research could not record it.'], [507, 'Nothing was written: the disk of the research is full.']] as const) {
            fake.bridge.here!.onTunnel = () => ({ status, body: { error: 'no permission to use: /invented/research/h.jsonl', code: status === 507 ? 'disk.full' : 'device.failed' } });
            await people(page).locator('#hp-dt-r1 [data-hp-act="family-reject"]').click();
            await expect(label).toHaveText('· outside the tree ›');
            await expect(toast(page, said)).toBeVisible({ timeout: 15_000 });
            await expect(label).toHaveText('· maybe family ›');
            await expect(page.locator('body')).not.toContainText('/invented/');
        }
    });
});

test.describe('Reject without the pairing (1221): paired first in the row\'s detail, as a hypothesis\' card', () => {
    const pairBox = (page: Page) => people(page).locator('#hp-dt-r1 .hp-dt-pair');

    test('a research that decides in the app, the page not paired: Reject asks the code, a wrong one says the tries left, paired it is rejected', async ({ page }) => {
        const fake = await setup(page, { paired: false });
        await openPage(page);
        const label = people(page).locator('tr#hp-row-r1 .hp-ext-rl');
        await nameBtn(page, 'r1').click();
        await people(page).locator('#hp-dt-r1 [data-hp-act="family-reject"]').click();
        // The code from the research's window, the keyboard in its field; nothing rejected nor sent yet.
        const code = pairBox(page).locator('input[data-pair-code]');
        await expect(code).toBeFocused();
        await expect(pairBox(page).locator('.prc-pair-label')).toHaveText('The research shows a code in a window titled “Strom”; it goes here:');
        await expect(people(page).locator('#hp-dt-r1 [data-hp-act="family-reject"]')).toHaveCount(0);
        await expect(label).toHaveText('· maybe family ›');
        await code.fill('111111');
        await code.press('Enter');
        await expect(pairBox(page).locator('.prc-line')).toHaveText('The code does not match. 4 tries left.');
        await expect(code).toHaveAttribute('aria-invalid', 'true');
        await code.fill(HERE_CODE);
        await pairBox(page).locator('button.prc-send').click();
        // Paired: rejected as any (Undo first), then the research abandons it.
        await expect(pairBox(page)).toHaveCount(0);
        await expect(label).toHaveText('· outside the tree ›');
        await expect(toast(page, 'Maybe family rejected.')).toBeVisible();
        await expect.poll(() => fake.tunnelled.map(a => a.p), { timeout: 15_000 }).toEqual(['device/hypothesis/H0102']);
        expect(fake.tunnelled[0]!.b).toMatchObject({ abandon: true });
    });

    test('the pairing no longer holds when it is sent: the row is back with the card\'s line and Pair and send, which sends it; Cancel leaves Reject', async ({ page }) => {
        const fake = await setup(page);
        await openPage(page);
        const label = people(page).locator('tr#hp-row-r1 .hp-ext-rl');
        await nameBtn(page, 'r1').click();
        fake.bridge.here!.x = 'unpaired';
        await people(page).locator('#hp-dt-r1 [data-hp-act="family-reject"]').click();
        await expect(label).toHaveText('· outside the tree ›');
        // Once the Undo is gone: refused for the pairing, nothing written, no general "not written".
        await expect(pairBox(page).locator('.prc-line'), { message: 'the line of a lost pairing' })
            .toHaveText('The pairing with the research no longer holds; the decision was not sent.', { timeout: 15_000 });
        await expect(label).toHaveText('· maybe family ›');
        await expect(toast(page, 'The research could not record it.')).toHaveCount(0);
        expect(fake.tunnelled).toEqual([]);
        // Pair and send asks the code; Cancel: Reject again.
        await pairBox(page).locator('button.prc-send').click();
        await expect(pairBox(page).locator('input[data-pair-code]')).toBeFocused();
        await pairBox(page).locator('[data-hp-act="family-pair-cancel"]').click();
        await expect(pairBox(page)).toHaveCount(0);
        await people(page).locator('#hp-dt-r1 [data-hp-act="family-reject"]').click();
        const code = pairBox(page).locator('input[data-pair-code]');
        await expect(code).toBeFocused();
        await code.fill(HERE_CODE);
        await code.press('Enter');
        await expect(label).toHaveText('· outside the tree ›');
        await expect.poll(() => fake.tunnelled.map(a => a.p), { timeout: 15_000 }).toEqual(['device/hypothesis/H0102']);
    });

    test('a research that does not decide in the app: no Reject', async ({ page }) => {
        await setup(page, { features: [...BASE, ...T3435] });
        await openPage(page);
        await nameBtn(page, 'r1').click();
        await expect(people(page).locator('#hp-dt-r1 [data-hp-act="family-add"]')).toBeVisible();
        await expect(people(page).locator('#hp-dt-r1 [data-hp-act="family-reject"]')).toHaveCount(0);
    });
});

test.describe('Add to the tree… (spec 145 T34 §3)', () => {
    test('the dialog prefilled from the row and its hypothesis; saved, the row is a person of the tree and its link goes to the research', async ({ page }) => {
        const fake = await setup(page);
        fake.reply.resident = body => {
            rowOf(fake.detail, String(body.row)).person = body.person;
            delete rowOf(fake.detail, String(body.row)).family;
            return { status: 200, body: { house: fake.detail, ...WRITE_HEAD } };
        };
        await openPage(page);
        await nameBtn(page, 'r1').click();
        await people(page).locator('#hp-dt-r1 [data-hp-act="family-add"]').click();
        const dlg = page.locator('#house-add-modal .house-add-modal[role=dialog]');
        await expect(dlg).toBeVisible();
        await expect(page.locator('#house-add-first')).toHaveValue('Zoraida');
        await expect(page.locator('#house-add-last')).toHaveValue('Melichárková');
        await expect(page.locator('#house-add-from')).toHaveValue('1886');
        await expect(page.locator('#house-add-to')).toHaveValue('1890');
        const jan = await page.evaluate(() =>
            (window.Strom.DataManager.getAllPersons() as { id: string; refn?: string }[]).find(p => p.refn === 'P0003')!.id);
        await expect(page.locator('select#house-add-person')).toHaveValue(jan);
        await expect(page.locator('select#house-add-rel')).toHaveValue('sibling');
        await page.locator('#house-add-gender-segment button[data-gender="female"]').click();
        await dlg.locator('.house-add-go').click();
        await expect(page.locator('#house-add-modal')).toHaveCount(0);
        await expect(toast(page, 'Zoraida Melichárková is in the tree.')).toBeVisible();
        // The row is the person of the tree at once: no label, no detail.
        const row = people(page).locator('tr#hp-row-r1');
        await expect(row.locator('.hp-ext')).toHaveCount(0);
        await expect(row).toContainText('Zoraida Melichárková');
        await expect(people(page).locator('tr.hp-dt')).toHaveCount(0);
        const added = await page.evaluate(() =>
            (window.Strom.DataManager.getAllPersons() as { id: string; firstName: string }[]).find(p => p.firstName === 'Zoraida')!.id);
        // Not known to the research yet (no research id): nothing sent.
        await poll(page);
        expect(fake.posts).toEqual([]);
        // Once the tree was sent the person has its research id: the link goes at the next status.
        await page.evaluate(id => window.Strom.DataManager.updatePerson(id as never, { refn: 'P0009' } as never), added);
        await poll(page);
        await expect.poll(() => fake.posts).toEqual([{ path: 'resident', body: expect.objectContaining({ house: 'A0001', row: 'r1', person: 'P0009', relation: 'sibling' }) }]);
        await poll(page);
        expect(fake.posts).toHaveLength(1);
    });
});

test.describe('Find family outside the tree (spec 145 T34 §4)', () => {
    test('from the house page\'s ⋯: nothing found, "nothing new" after its state and the item gone', async ({ page }) => {
        const fake = await setup(page, { detail: detail({ family: false }) });
        fake.reply.family = () => ({ status: 200, body: { hypotheses: [], tasks: [], skipped: [{ house: 'A0001', reasonCode: 'house.family.none' }],
            estimate: { minutes: 0, measured: true }, ...WRITE_HEAD } });
        await openPage(page);
        await win(page).locator('.pp-more').click();
        const item = win(page).locator('.pp-menu [data-hp-menu="family-find"]');
        await expect(item).toContainText('Find family outside the tree');
        await expect(item.locator('.research-ai-badge')).toHaveCount(1);
        await item.click();
        await expect.poll(() => fake.posts).toEqual([{ path: 'family', body: { house: 'A0001', find: true } }]);
        await expect(win(page).locator('.hs-family-nothing')).toHaveText(/^family outside the tree: nothing new \(.+\)$/);
        await win(page).locator('.pp-more').click();
        await expect(win(page).locator('.pp-menu .pp-menu-item:visible').first()).toBeVisible();
        await expect(win(page).locator('.pp-menu [data-hp-menu="family-find"]')).toHaveCount(0);
    });

    test('a town\'s ⋯: "Find family outside the tree (n)…" asks the preview, unticked follow-up sends check false', async ({ page }) => {
        const fake = await setup(page, { detail: detail({ family: false }) });
        fake.reply.family = body => (body.preview
            ? { status: 200, body: { preview: true, houses: ['A0001'], alive: [], skipped: [], hypotheses: 2, tasks: 2,
                estimate: { minutes: 24, measured: true }, ...WRITE_HEAD } }
            : { status: 200, body: { hypotheses: [{ house: 'A0001', hypothesis: 'H0201', item: 'h2' }], tasks: [], skipped: [],
                estimate: { minutes: 0, measured: true }, ...WRITE_HEAD } });
        await page.evaluate(() => window.Strom.UI.showHousesWindow({}));
        await page.locator('.house-town').filter({ hasText: 'Bělokamen' }).first().locator('.house-town-more').click();
        const menu = page.locator('.context-menu').last();
        const find = menu.locator('[role="menuitem"]', { hasText: 'Find family outside the tree (1)…' });
        await expect(find.locator('.research-ai-badge')).toHaveCount(1);
        await expect(menu.locator('[role="menuitem"]', { hasText: 'Extend the houses’ history (1)…' })).toBeVisible();
        await find.click();
        await expect.poll(() => fake.posts.map(p => p.body)).toEqual([{ houses: ['A0001'], find: true, preview: true }]);
        const box = page.locator('#confirm-check-check');
        await expect(box).toBeChecked();
        await expect(page.locator('#confirm-ok-btn .research-ai-badge')).toHaveCount(1);
        await box.uncheck();
        await expect(page.locator('#confirm-ok-btn .research-ai-badge')).toHaveCount(0);
        await page.locator('#confirm-ok-btn').click();
        await expect.poll(() => fake.posts.length).toBe(2);
        expect(fake.posts[1]).toEqual({ path: 'family', body: { houses: ['A0001'], find: true, check: false } });
    });
});

test.describe('"maybe family N" in the Houses window (1221)', () => {
    /** A second house of the town (čp. 17) without the research's family. */
    async function secondHouse(page: Page): Promise<void> {
        await page.evaluate(() => {
            const dm = window.Strom.DataManager;
            const p = (Object.values(dm.getData().persons) as { id: string; firstName: string }[]).find(x => x.firstName !== 'Josef' && x.firstName !== 'Jan')!;
            dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: 'čp. 17', birthDate: '1860' } as never);
        });
    }
    const row = (page: Page, no: string) => page.locator('#houses-list .house-row').filter({ has: page.locator('.house-no b', { hasText: new RegExp(`^čp.\\s${no}$`) }) });

    test('a house with open hypotheses has the tag, the chip "With maybe family" leaves only such houses', async ({ page }) => {
        await setup(page);
        await secondHouse(page);
        await page.evaluate(() => window.Strom.UI.showHousesWindow({}));
        const chip = page.locator('#houses-family');
        await expect(chip).toBeVisible();
        await expect(chip).toHaveText('With maybe family');
        // All houses (the ancestors' view leaves čp. 17 out).
        await page.locator('#houses-view').selectOption('all');
        // Every house shown first (čp. 17 under "More houses", opened).
        const more = page.locator('.house-town').filter({ hasText: 'Bělokamen' }).locator('.house-more-h');
        if (await more.count()) { if (await more.getAttribute('aria-expanded') === 'false') await more.click(); }
        await expect(row(page, '17')).toHaveCount(1);
        const tag = row(page, '16').locator('.house-tag--family');
        await expect(tag).toHaveText('maybe family 2');
        await expect(tag).toHaveAttribute('title', '2 possible relatives outside the tree');
        await expect(row(page, '17').locator('.house-tag--family')).toHaveCount(0);
        await chip.click();
        await expect(chip).toHaveAttribute('aria-pressed', 'true');
        await expect(row(page, '17')).toHaveCount(0);
        await expect(row(page, '16')).toHaveCount(1);
        await chip.click();
        await expect(chip).toHaveAttribute('aria-pressed', 'false');
        await expect(row(page, '17')).toHaveCount(1);
    });

    test('no open hypothesis (summary.family 0): no tag; the chip shows the empty list with its sentence', async ({ page }) => {
        const d = detail();
        (d.summary as Rec).family = 0;
        await setup(page, { detail: d });
        await page.evaluate(() => window.Strom.UI.setLanguage('cs' as never));
        await page.evaluate(() => window.Strom.UI.showHousesWindow({}));
        await expect(page.locator('#houses-list .house-tag--family')).toHaveCount(0);
        await page.locator('#houses-family').click();
        await expect(page.locator('#houses-list .houses-empty')).toContainText('Žádný dům nemá možnou rodinu mimo strom.');
        await page.locator('.houses-empty-clear').click();
        await expect(page.locator('#houses-family')).toHaveAttribute('aria-pressed', 'false');
    });

    test('without house.family: no chip and no tag', async ({ page }) => {
        await setup(page, { features: [...BASE, ...DECIDE] });
        await page.evaluate(() => window.Strom.UI.showHousesWindow({}));
        await expect(page.locator('#houses-list .house-row').first()).toBeVisible();
        await expect(page.locator('#houses-family')).toBeHidden();
        await expect(page.locator('#houses-list .house-tag--family')).toHaveCount(0);
    });
});

test.describe('German at its widths (spec 145 T33–T35)', () => {
    test('"vielleicht verwandt N" and its chip in the Houses window: a computer, a tablet, a phone, light and dark, a long name; nothing overflows or overlaps (1221)', async ({ page }, testInfo) => {
        await setup(page, { viewport: { width: 1440, height: 900 } });
        await page.evaluate(() => {
            const dm = window.Strom.DataManager;
            for (const p of Object.values(dm.getData().persons) as { id: string }[]) dm.updatePerson(p.id as never, { lastName: 'Berg-Hohenstaufen-Wittelsbach' } as never);
            window.Strom.UI.setLanguage('de' as never);
        });
        for (const [w, h] of [[1440, 900], [1024, 768], [390, 844]] as const) {
            for (const theme of ['light', 'dark'] as const) {
                const where = `${w}×${h} ${theme}`;
                await page.setViewportSize({ width: w, height: h });
                await page.evaluate(t => window.Strom.SettingsManager.setTheme(t), theme);
                await page.evaluate(() => window.Strom.UI.showHousesWindow({}));
                const modal = page.locator('#houses-modal .houses-modal');
                const tag = modal.locator('.house-tag--family').first();
                await expect(tag, where).toHaveText('vielleicht verwandt 2');
                const chip = modal.locator('#houses-family');
                await expect(chip, where).toHaveText('Mit möglichen Verwandten');
                const bad = await modal.evaluate(m => {
                    const wide = [m, ...m.querySelectorAll<HTMLElement>('.house-row, .house-row *, .houses-chips, .houses-chips *, #houses-family')]
                        .filter(e => e.scrollWidth > e.clientWidth + 1 && !['auto', 'scroll', 'hidden', 'clip'].includes(getComputedStyle(e).overflowX))
                        .map(e => `${e.tagName}.${e.className}`);
                    const boxes = (sel: string) => [...m.querySelectorAll<HTMLElement>(sel)].filter(b => b.offsetParent).map(b => ({ n: b.textContent?.trim() ?? '', r: b.getBoundingClientRect() }));
                    const hit = (a: DOMRect, b: DOMRect) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
                    const overlaps: string[] = [];
                    const chips = boxes('.places-chip');
                    for (let i = 0; i < chips.length; i++) for (let j = i + 1; j < chips.length; j++) if (hit(chips[i].r, chips[j].r)) overlaps.push(`${chips[i].n} × ${chips[j].n}`);
                    for (const row of m.querySelectorAll<HTMLElement>('.house-row')) {
                        const t = row.querySelector<HTMLElement>('.house-tag--family');
                        if (!t) continue;
                        for (const o of row.querySelectorAll<HTMLElement>('.house-tag:not(.house-tag--family), .house-no, .house-more-btn, .house-l2 > :not(.house-tag--family)')) {
                            if (o.offsetParent && !o.contains(t) && hit(t.getBoundingClientRect(), o.getBoundingClientRect())) overlaps.push(`tag × ${o.className}`);
                        }
                    }
                    return { wide, overlaps, doc: document.documentElement.scrollWidth };
                });
                expect(bad.wide, where).toEqual([]);
                expect(bad.overlaps, where).toEqual([]);
                expect(bad.doc, where).toBeLessThanOrEqual(w);
                await page.screenshot({ path: testInfo.outputPath(`H-${w}x${h}-${theme}.png`) });
                await page.keyboard.press('Escape');
                await expect(modal, where).toBeHidden();
            }
        }
    });

    test('the ⋯ of a house page and of a Houses window row keep their width with the long note of Find family outside the tree', async ({ page }) => {
        await setup(page, { detail: detail({ family: false }), viewport: { width: 1440, height: 900 } });
        await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
        await openPage(page);
        await win(page).locator('.pp-more').click();
        const item = win(page).locator('.pp-menu [data-hp-menu="family-find"]');
        await expect(item).toContainText('Familie außerhalb des Stammbaums finden');
        // The note wraps (it made the menu over 600px wide).
        expect(await win(page).locator('.pp-menu').evaluate(m => m.getBoundingClientRect().width)).toBeLessThan(420);
        await page.keyboard.press('Escape');
        await page.evaluate(() => { window.Strom.UI.closeHousePage(); window.Strom.UI.showHousesWindow({}); });
        await page.locator('.house-town').filter({ hasText: 'Bělokamen' }).first().locator('.house-more-btn:not(.house-town-more)').first().click();
        const menu = page.locator('.context-menu').last();
        await expect(menu.locator('[data-action="family-find"]')).toBeVisible();
        expect(await menu.evaluate(m => m.getBoundingClientRect().width)).toBeLessThan(420);
    });

    test('Add to the tree… fits a phone in German: no field, button or line wider than the dialog', async ({ page }) => {
        await setup(page, { viewport: { width: 390, height: 844 } });
        await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
        await openPage(page);
        await nameBtn(page, 'r1').click();
        await people(page).locator('#hp-dt-r1 [data-hp-act="family-add"]').click();
        const dlg = page.locator('#house-add-modal .house-add-modal[role=dialog]');
        await expect(dlg).toBeVisible();
        const josef = await page.evaluate(() =>
            (window.Strom.DataManager.getAllPersons() as { id: string; refn?: string }[]).find(p => p.refn === 'P0001')!.id);
        await page.locator('select#house-add-person').selectOption(josef);
        await page.locator('select#house-add-rel').selectOption('sibling');
        await expect(page.locator('#house-add-sibling')).toContainText('keine Eltern');
        const fit = await dlg.evaluate(d => {
            const box = d.getBoundingClientRect();
            const wide = Array.from(d.querySelectorAll('input, select, button, .pm-date-hint, .add-tree-srcs li'))
                .filter(e => e.getBoundingClientRect().width > 0)
                .filter(e => { const b = e.getBoundingClientRect(); return b.left < box.left - 1 || b.right > box.right + 1; })
                .map(e => e.id || e.className);
            return { scroll: d.scrollWidth, client: d.clientWidth, right: box.right, doc: document.documentElement.scrollWidth, wide };
        });
        expect(fit.scroll).toBeLessThanOrEqual(fit.client);
        expect(fit.right).toBeLessThanOrEqual(390);
        expect(fit.doc).toBeLessThanOrEqual(390);
        expect(fit.wide).toEqual([]);
    });
});

test.describe('Researched from–to (spec 145 T35 §6)', () => {
    test('"Researched 1845–1902" under Holders, Further back sends dir past and the page says it is being extended', async ({ page }) => {
        const fake = await setup(page);
        fake.reply.extend = body => {
            fake.detail.window = { from: 1845, to: 1902, past: 'more', future: 'more', extending: { dir: body.dir, status: 'queued', task: 'T0310' } };
            return { status: 200, body: { house: fake.detail, task: 'T0310', made: true, ...WRITE_HEAD } };
        };
        await openPage(page);
        const w = people(page).locator('.hp-win');
        await expect(w).toContainText('Researched 1845–1902');
        const back = w.locator('[data-hp-act="extend"][data-dir="past"]');
        await expect(back).toContainText('Further back');
        await expect(back.locator('.research-ai-badge')).toHaveCount(1);
        await expect(w.locator('[data-hp-act="extend"][data-dir="future"]')).toContainText('Further forward');
        await back.click();
        await expect.poll(() => fake.posts).toEqual([{ path: 'extend', body: { house: 'A0001', dir: 'past' } }]);
        await expect(w).toContainText('being extended into the past');
        await expect(w.locator('[data-hp-act="extend"]')).toHaveCount(0);
    });

    test('an edge with nothing further: its note and only the other way offered', async ({ page }) => {
        await setup(page, { detail: detail({ window: { from: 1845, to: 1902, past: 'none', future: 'more' } }) });
        await openPage(page);
        const w = people(page).locator('.hp-win');
        await expect(w).toContainText('Researched 1845–1902 · nothing found earlier');
        await expect(w.locator('[data-dir="past"]')).toHaveCount(0);
        await expect(w.locator('[data-dir="future"]')).toBeVisible();
    });

    test('a town\'s "Extend the houses’ history (n)…" with both ways ticked sends dir both', async ({ page }) => {
        const fake = await setup(page);
        fake.reply.extend = body => ({ status: 200, body: body.preview
            ? { preview: true, houses: ['A0001'], alive: [], skipped: [], tasks: 1, estimate: { minutes: 30, measured: false }, ...WRITE_HEAD }
            : { tasks: [{ house: 'A0001', task: 'T0311', made: true }], skipped: [], estimate: { minutes: 30, measured: false }, ...WRITE_HEAD } });
        await page.evaluate(() => window.Strom.UI.showHousesWindow({}));
        await page.locator('.house-town').filter({ hasText: 'Bělokamen' }).first().locator('.house-town-more').click();
        await page.locator('.context-menu').last().locator('[role="menuitem"]', { hasText: 'Extend the houses’ history (1)…' }).click();
        await expect(page.locator('#confirm-check-past')).toBeChecked();
        await expect(page.locator('#confirm-check-future')).not.toBeChecked();
        expect(fake.posts.map(p => p.body)).toEqual([{ houses: ['A0001'], dir: 'past', preview: true }]);
        await page.locator('#confirm-check-future').check();
        // The preview asked again for the new way.
        await expect.poll(() => fake.posts.map(p => p.body)).toContainEqual({ houses: ['A0001'], dir: 'both', preview: true });
        // Neither way: the button not usable; both ways again: usable once the previews are in.
        await page.locator('#confirm-check-past').uncheck();
        await page.locator('#confirm-check-future').uncheck();
        await expect(page.locator('#confirm-ok-btn')).toBeDisabled();
        await page.locator('#confirm-check-past').check();
        await page.locator('#confirm-check-future').check();
        await expect(page.locator('#confirm-ok-btn')).toBeEnabled();
        await page.locator('#confirm-ok-btn').click();
        await expect.poll(() => fake.posts.filter(p => !p.body.preview).map(p => p.body)).toEqual([{ houses: ['A0001'], dir: 'both' }]);
    });

    test('a late preview of an earlier way does not make the button usable with neither way ticked (1221)', async ({ page }) => {
        const fake = await setup(page);
        fake.reply.extend = body => ({ status: 200, body: { preview: true, houses: ['A0001'], alive: [], skipped: [], tasks: 1, estimate: { minutes: 30, measured: false }, ...WRITE_HEAD } });
        let release = (): void => {};
        const late = new Promise<void>(r => { release = r; });
        fake.hold = (_path, body) => body.dir === 'both' ? late : undefined;
        await page.evaluate(() => window.Strom.UI.showHousesWindow({}));
        await page.locator('.house-town').filter({ hasText: 'Bělokamen' }).first().locator('.house-town-more').click();
        await page.locator('.context-menu').last().locator('[role="menuitem"]', { hasText: 'Extend the houses’ history (1)…' }).click();
        await expect(page.locator('#confirm-check-past')).toBeChecked();
        await page.locator('#confirm-check-future').check();
        await expect.poll(() => fake.posts.map(p => p.body)).toContainEqual({ houses: ['A0001'], dir: 'both', preview: true });
        // Both ways off while the preview of "both" is still on its way, then its answer comes.
        await page.locator('#confirm-check-past').uncheck();
        await page.locator('#confirm-check-future').uncheck();
        await expect(page.locator('#confirm-ok-btn')).toBeDisabled();
        const answered = page.waitForResponse(r => r.request().method() === 'POST' && (r.request().postData() ?? '').includes('"both"'));
        release();
        await answered;
        // The late answer handled: the button's busy state over, the button still not usable.
        await expect(page.locator('#confirm-ok-btn')).not.toHaveAttribute('aria-busy', 'true');
        await expect(page.locator('#confirm-ok-btn')).toBeDisabled();
    });
});

test.describe('Outputs and an older research (spec 145 T33–T35)', () => {
    test('Save HTML: names off the tree in italics with the legend, no detail, label, window or action', async ({ page }, testInfo) => {
        await setup(page);
        await openPage(page);
        await nameBtn(page, 'h2').click();
        await expect(people(page).locator('tr.hp-dt')).toHaveCount(1);
        await win(page).locator('.pp-save').click();
        const dlg = page.locator('#house-save-modal');
        const [download] = await Promise.all([page.waitForEvent('download'), dlg.locator('.house-save-go').click()]);
        const file = testInfo.outputPath('house.html');
        await download.saveAs(file);
        // The page's markup (its stylesheet names every class of the app's page too).
        const html = (await readFile(file, 'utf8')).replace(/<style[^>]*>[\s\S]*?<\/style>/g, '');
        expect(html).toContain('class="hp-ext hp-ext--out"');
        expect(html).toContain(LONG);
        expect(html).toContain('class="pp-legend"');
        expect(html).toContain('Names in italics');
        expect(html).toContain('class="hp-cite"');
        for (const no of ['hp-ext-btn', 'class="hp-dt', 'hp-win', 'maybe family', 'outside the tree ›', 'Researched 1845', 'data-hp-act', 'H0101']) {
            expect(html, no).not.toContain(no);
        }
    });

    test('without house.family and house.window: no label, detail, sentence or ⋯ items; the source numbers stay', async ({ page }) => {
        await setup(page, { features: [...BASE, ...DECIDE] });
        await openPage(page);
        await expect(people(page).locator('a.hp-cite').first()).toBeVisible();
        await expect(people(page).locator('tr#hp-row-h2 .hp-ext')).toContainText('outside the tree');
        await expect(people(page).locator('.hp-ext-btn')).toHaveCount(0);
        await expect(people(page)).not.toContainText('maybe family');
        await expect(people(page)).not.toContainText('possible relative');
        await expect(people(page).locator('.hp-win')).toHaveCount(0);
        await expect(people(page).locator('tr.hp-dt')).toHaveCount(0);
        await win(page).locator('.pp-more').click();
        const menu = win(page).locator('.pp-menu');
        await expect(menu).toBeVisible();
        await expect(menu.locator('[data-hp-menu="family-find"], [data-hp-menu="extend-past"], [data-hp-menu="extend-future"]')).toHaveCount(0);
    });
});

/** The person of the tree by their research id. */
const personOf = (page: Page, refn: string): Promise<string> => page.evaluate(ref =>
    (window.Strom.DataManager.getAllPersons() as { id: string; refn?: string }[]).find(p => p.refn === ref)!.id, refn);

/** The research's answers to a row's person: linked by hand, or its link undone (the family open again). */
function residentReplies(fake: Fake): void {
    fake.reply.resident = body => {
        const row = rowOf(fake.detail, String(body.row));
        if (body.unlink) {
            if (!row.person) return { status: 400, body: { error: 'house.body', code: 'house.body', reasonCode: 'house.row.unlinked' } };
            delete row.person; delete row.link;
        } else {
            row.person = body.person;
            if (body.same) row.link = { by: 'user', at: '2026-12-21', why: ['name'] };
            delete row.family; delete row.candidates;
        }
        return { status: 200, body: { house: fake.detail, ...WRITE_HEAD } };
    };
}

test.describe('It is a person of the tree… (spec 145 T36)', () => {
    const SAME = [...FEATURES, 'house.residentSame'];
    const withCandidates = (): Rec => {
        const d = detail();
        rowOf(d, 'r1').candidates = [{ person: 'P0003', why: ['spouse', 'house', 'years'] }, { person: 'P0001', why: ['town', 'moon'] }, { person: 'P0999', why: ['name'] }];
        return d;
    };
    const dialog = (page: Page) => page.locator('#house-same-modal .house-same-modal[role=dialog]');
    const treeState = (page: Page): Promise<string> => page.evaluate(() => JSON.stringify(window.Strom.DataManager.getData()));

    test('the research\'s candidates with why, one chosen and linked, then unlinked; the tree itself never changes', async ({ page }) => {
        const fake = await setup(page, { features: SAME, detail: withCandidates() });
        residentReplies(fake);
        await openPage(page);
        const before = await treeState(page);
        await nameBtn(page, 'r1').click();
        const same = people(page).locator('#hp-dt-r1 [data-hp-act="family-same"]');
        await expect(same).toHaveText('It is a person of the tree…');
        await same.click();
        const cands = dialog(page).locator('.house-same-cands label');
        // The one the tree does not have is left out; an unknown reason too.
        await expect(cands).toHaveCount(2);
        await expect(cands.nth(0)).toContainText('match: spouse, a record in this house, years of life');
        await expect(cands.nth(1).locator('.sub')).toHaveText('match: a record in the town');
        const go = dialog(page).locator('.house-same-go');
        await expect(go).toBeDisabled();
        await page.keyboard.press('Escape');
        await expect(dialog(page)).toHaveCount(0);
        await expect(win(page)).toBeVisible();
        await expect(same).toBeFocused();
        await same.click();
        await cands.nth(0).click();
        await go.click();
        await expect(dialog(page)).toHaveCount(0);
        expect(fake.posts).toEqual([{ path: 'resident', body: { house: 'A0001', row: 'r1', person: 'P0003', same: true } }]);
        await expect(toast(page, 'Linked: Zoraida Melichárková is')).toBeVisible();
        const row = people(page).locator('tr#hp-row-r1');
        await expect(row.locator('.hp-person')).toBeVisible();
        await expect(row).not.toContainText('maybe family');
        await expect(row.locator('.hp-lk')).toHaveText('· linked ›');
        await expect(people(page).locator('tr.hp-dt')).toHaveCount(0);
        await nameBtn(page, 'r1').click();
        const dt = people(page).locator('#hp-dt-r1');
        await expect(dt).toContainText('linked by hand');
        await expect(dt.locator('[data-hp-act]')).toHaveText(['Unlink']);
        await dt.locator('[data-hp-act="family-unlink"]').click();
        await expect(toast(page, 'The link is removed.')).toBeVisible();
        expect(fake.posts[1]).toEqual({ path: 'resident', body: { house: 'A0001', row: 'r1', unlink: true } });
        await expect(row.locator('.hp-person')).toHaveCount(0);
        await expect(nameBtn(page, 'r1')).toBeFocused();
        expect(await treeState(page)).toBe(before);
    });

    test('any other person through the search; a row the research linked itself looks the same and can be unlinked', async ({ page }) => {
        const d = detail({ family: false });
        rowOf(d, 'h2').person = 'P0003';
        rowOf(d, 'h2').link = { by: 'research', at: '2026-12-21', why: ['name', 'house'] };
        const fake = await setup(page, { features: SAME, detail: d });
        residentReplies(fake);
        await openPage(page);
        const linked = people(page).locator('tr#hp-row-h2');
        await expect(linked.locator('.hp-person')).toBeVisible();
        await expect(linked.locator('.hp-lk')).toHaveText('· linked ›');
        await nameBtn(page, 'h2').click();
        await expect(people(page).locator('#hp-dt-h2')).toContainText('linked by the research');
        await expect(people(page).locator('#hp-dt-h2')).toContainText('match: name, a record in this house');
        await nameBtn(page, 'r1').click();
        await people(page).locator('#hp-dt-r1 [data-hp-act="family-same"]').click();
        await expect(dialog(page).locator('.house-same-cands')).toHaveCount(0);
        const input = dialog(page).locator('#house-same-picker input');
        await expect(input).toBeFocused();
        await input.fill('Josef');
        await page.locator('.person-picker-dropdown.active .person-picker-item').first().click();
        await dialog(page).locator('.house-same-go').click();
        await expect(dialog(page)).toHaveCount(0);
        expect(fake.posts.at(-1)!.body).toEqual({ house: 'A0001', row: 'r1', person: 'P0001', same: true });
        await nameBtn(page, 'h2').click();
        await people(page).locator('#hp-dt-h2 [data-hp-act="family-unlink"]').click();
        await expect.poll(() => fake.posts.at(-1)!.body).toEqual({ house: 'A0001', row: 'h2', unlink: true });
        await expect(linked.locator('.hp-person')).toHaveCount(0);
    });

    test('a refusal is said and the dialog stays; a row taken into the tree and unlinked is not linked again by itself', async ({ page }) => {
        const fake = await setup(page, { features: SAME, detail: withCandidates() });
        fake.reply.resident = () => ({ status: 404, body: { error: 'house.person.unknown', code: 'house.person.unknown' } });
        await openPage(page);
        await nameBtn(page, 'r1').click();
        await people(page).locator('#hp-dt-r1 [data-hp-act="family-same"]').click();
        await dialog(page).locator('.house-same-cands label').first().click();
        await dialog(page).locator('.house-same-go').click();
        await expect(toast(page, 'The research does not have this person yet')).toBeVisible();
        await expect(dialog(page)).toBeVisible();
        await page.keyboard.press('Escape');
        // The tree's own link of the row ("Add to the tree…"), as the research heard of it.
        residentReplies(fake);
        const jan = await personOf(page, 'P0003');
        const houseId = await page.evaluate(({ key, person }) => {
            const S = window.Strom;
            S.DataManager.setHouseUserData(key as never, { links: { r1: { person, relation: 'none' } } } as never, 'x');
            void S.UI.flushHouseLinks();
            return key;
        }, { key: KEY, person: jan });
        await expect.poll(() => rowOf(fake.detail, 'r1').person).toBe('P0003');
        await expect(people(page).locator('tr#hp-row-r1 .hp-lk')).toBeVisible();
        await nameBtn(page, 'r1').click();
        await people(page).locator('#hp-dt-r1 [data-hp-act="family-unlink"]').click();
        await expect(people(page).locator('tr#hp-row-r1 .hp-person')).toHaveCount(0);
        expect(await page.evaluate(k => (window.Strom.DataManager.getData().houses as Record<string, { links?: unknown }> | undefined)?.[k]?.links, houseId)).toBeUndefined();
        const sent = fake.posts.length;
        await poll(page);
        await page.evaluate(() => window.Strom.UI.flushHouseLinks());
        expect(fake.posts.length).toBe(sent);
        await expect(people(page).locator('tr#hp-row-r1 .hp-person')).toHaveCount(0);
    });

    test('an older research without house.residentSame: neither the action nor "linked"', async ({ page }) => {
        const d = withCandidates();
        rowOf(d, 'h2').person = 'P0003';
        rowOf(d, 'h2').link = { by: 'research', why: ['name'] };
        delete rowOf(d, 'h2').family;
        await setup(page, { detail: d });
        await openPage(page);
        await nameBtn(page, 'r1').click();
        await expect(people(page).locator('#hp-dt-r1 [data-hp-act="family-add"]')).toBeVisible();
        await expect(people(page).locator('[data-hp-act="family-same"]')).toHaveCount(0);
        await expect(people(page).locator('.hp-lk')).toHaveCount(0);
    });

    for (const vp of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 390, height: 844 }]) {
        test(`German at ${vp.width}: the row's detail, the linked row and the dialog fit`, async ({ page }) => {
            const d = withCandidates();
            rowOf(d, 'h2').candidates = [{ person: 'P0003', why: ['name', 'spouse', 'house', 'town', 'years'] }];
            const fake = await setup(page, { features: SAME, detail: d, viewport: vp });
            residentReplies(fake);
            await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
            await openPage(page);
            await page.addStyleTag({ content: '#house-page-modal *, #house-same-modal * { font-family: Verdana, "DejaVu Sans", sans-serif !important; }' });
            const wide = (sel: string): Promise<string[]> => page.locator(sel).evaluate(root => {
                const box = root.getBoundingClientRect();
                return [...(root.scrollWidth > root.clientWidth ? ['scroll'] : []), ...Array.from(root.querySelectorAll('button, label, input, td, dd, p, .pm-date-hint'))
                    .filter(e => e.getBoundingClientRect().width > 0)
                    .filter(e => { const b = e.getBoundingClientRect(); return b.left < box.left - 1 || b.right > box.right + 1; })
                    .map(e => e.className || e.tagName)];
            });
            await nameBtn(page, 'h2').click();
            await expect(people(page).locator('#hp-dt-h2 [data-hp-act="family-same"]')).toHaveText('Ist eine Person des Stammbaums…');
            expect(await wide('#house-page-modal #hp-sec-people')).toEqual([]);
            await people(page).locator('#hp-dt-h2 [data-hp-act="family-same"]').click();
            await expect(dialog(page)).toBeVisible();
            expect(await wide('#house-same-modal .house-same-modal')).toEqual([]);
            await dialog(page).locator('.house-same-cands label').first().click();
            await dialog(page).locator('.house-same-go').click();
            await expect(people(page).locator('tr#hp-row-h2 .hp-lk')).toBeVisible();
            await nameBtn(page, 'h2').click();
            await expect(people(page).locator('#hp-dt-h2 [data-hp-act="family-unlink"]')).toHaveText('Verknüpfung aufheben');
            expect(await wide('#house-page-modal #hp-sec-people')).toEqual([]);
        });
    }
});
