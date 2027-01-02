import { test, expect, Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { seedSetting } from './helpers.js';
import {
    fakeBridge, fakeMaterial, fakeRegionsAuto, materialFile, MATERIAL_FEATURES, openResearch, poll, researchGed, BRIDGE, UUID, FakeBridge, FakeIntake,
} from './research-bridge.js';

/**
 * The agent's proposals on a research's photo (spec 188 §4) and Find people
 * and houses (§5), with the fake bridge: proposals drawn as corners (dashed
 * when unsure) with the AI badge, the row in In the photo, a proposal's menu
 * (Confirm: {name} writes the person, the research assigns the photo),
 * Confirm all as frames without people in one write with Undo, Discard
 * proposal; Find people and houses through `POST /material/regions/find`,
 * waiting in the queue → running → done read with the status poll, done while
 * the viewer is closed said in a toast with Show, the tile's tag meanwhile; a
 * refusal with the research's sentence and Try again. Invented data
 * (Prouzal, Kvitelka, Bělokamen).
 *
 * PR_SNAPS=<folder>: the layout check's shots of the panel with the search's
 * states (de, 1440 / 1024 / 390, light and dark): nothing past the edge or
 * overflowing.
 */

const DESKTOP = { width: 1440, height: 900 };
const LONG = 'Bohumila Kvitelková-Prouzalová';
const VERSION = 'a1b2c3d4e5f6';

const viewer = (page: Page) => page.locator('#attachment-overlay');
const layer = (page: Page) => page.locator('#image-viewer-regions');
const panel = (page: Page) => page.locator('#image-viewer-panel');
const names = (page: Page) => page.locator('#image-viewer-names');
const PROP = '.pr-frame.is-prop, .pr-frame.is-unsure';
const findAct = (page: Page) => panel(page).locator('[data-action="findRegions"]');
const toast = (page: Page, text: string | RegExp) => page.locator('.undo-toast-over-viewer, .toast').filter({ hasText: text }).first();

const PROPOSALS = [
    { id: 'ra1', x: 0.25, y: 0.42, w: 0.1, h: 0.16, kind: 'person', by: 'agent', state: 'proposal', confidence: 'high', suggestPersonId: 'P0004' },
    { id: 'ra2', x: 0.45, y: 0.42, w: 0.1, h: 0.16, kind: 'person', by: 'agent', state: 'proposal', confidence: 'low' },
    { id: 'ra3', x: 0.65, y: 0.1, w: 0.25, h: 0.25, kind: 'house', by: 'agent', state: 'proposal', confidence: 'high' },
];

async function research(page: Page, opts: { regions?: Record<string, unknown>[]; find?: boolean; lang?: string; theme?: 'dark' } = {}): Promise<FakeBridge> {
    if (opts.lang) await seedSetting(page, 'language', opts.lang);
    const material = fakeMaterial({
        files: [materialFile(1, {
            title: 'Rodina 1931 v Bělokamenu', kind: 'photo', persons: ['P0001'],
            ...(opts.regions ? { regions: opts.regions, regionsVersion: VERSION } : {}),
        })],
        people: { P0001: 'Josef Fíšek', P0004: LONG },
    });
    const accepts = { sync: { auto: 'off' }, sources: true, verified: true, media: { max: 500 * 1024 * 1024, region: true, tasks: 'open' } };
    const ged = researchGed(undefined, ['0 @P0004@ INDI', '1 NAME Bohumila /Kvitelková-Prouzalová/', '1 SEX F', '1 REFN P0004', '2 TYPE strom-research']);
    const features = [...MATERIAL_FEATURES, 'material.regions', ...(opts.find ? ['material.regions.find'] : [])];
    const bridge = await fakeBridge(page, { accepts, features, material, treeGed: ged });
    await openResearch(page, { media: true, ged });
    if (opts.theme) await page.evaluate((t) => window.Strom.SettingsManager.setTheme(t), opts.theme);
    await page.evaluate(({ uuid, base, accepts }) => {
        localStorage.setItem(`strom-research-bridge:${uuid}`, JSON.stringify({ base, accepts }));
    }, { uuid: UUID, base: BRIDGE, accepts });
    await poll(page);
    await openTile(page);
    return bridge;
}

async function openTile(page: Page): Promise<void> {
    await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({}));
    await page.locator('#materials-modal .mw-canvas .mw-tile').first().click();
    await expect(viewer(page)).toHaveClass(/active/);
    await expect(page.locator('#attachment-overlay-img')).toBeVisible();
}

async function at(page: Page, fx: number, fy: number): Promise<{ x: number; y: number }> {
    const r = await page.locator('#attachment-overlay-img').boundingBox();
    return { x: r!.x + fx * r!.width, y: r!.y + fy * r!.height };
}

/** The status poll now (the research's 20 s timer's work). */
const pollNow = (page: Page) => expect.poll(() => page.evaluate(() => window.Strom.UI.pollResearchBridge({ timeout: 10_000, reschedule: false }))).toBe(true);

type Written = { id: string; kind: string; state: string; by?: string; personId?: string; suggestPersonId?: string };
const lastWrite = (b: FakeBridge) => (b.material!.regionWrites!.at(-1)!.regions as Written[]);

test.describe('The agent\'s proposals (§4)', () => {
    test.use({ viewport: DESKTOP });

    test('drawn as corners (dashed when unsure) with the AI badge; the row counts them; Confirm: {name} writes the person', async ({ page }) => {
        const bridge = await research(page, { regions: PROPOSALS });
        // Names (N): every frame drawn; the proposals as corners, the unsure one dashed.
        await names(page).click();
        await expect(layer(page).locator(PROP)).toHaveCount(3);
        await expect(layer(page).locator('.pr-frame.is-unsure')).toHaveCount(1);
        await expect(layer(page).locator('.pr-frame.is-prop .pr-c')).toHaveCount(8);
        await expect(layer(page).locator('.pr-label .research-ai-badge').first()).toBeVisible();
        const row = panel(page).locator('.mv-op-props');
        await expect(row).toContainText('Agent’s proposals: 3 (1 uncertain)');
        await expect(row.locator('.research-ai-badge')).toBeVisible();
        // Never counted with the confirmed frames.
        await expect(panel(page).locator('.mv-onphoto .mv-uses-count')).not.toContainText('3');

        // The proposal's menu: its head, Confirm: {name}, unidentified, Assign…, Discard.
        const c1 = await at(page, 0.3, 0.5);
        await page.mouse.click(c1.x, c1.y);
        const menu = page.locator('#pr-region-menu');
        await expect(menu).toBeVisible();
        await expect(menu.locator('.materials-item-menu-head')).toContainText('Agent’s proposal');
        await expect(menu.locator('[data-action]')).toHaveText([`Confirm: ${LONG}`, 'Confirm as an unknown person', 'Assign…', 'Discard proposal']);
        await menu.locator('[data-action="confirmAs"]').click();
        await expect.poll(() => bridge.material!.regionWrites?.length ?? 0).toBe(1);
        expect(bridge.material!.regionWrites![0].base).toBe(VERSION);
        const one = lastWrite(bridge).find(r => r.id === 'ra1')!;
        expect(one).toMatchObject({ state: 'confirmed', personId: 'P0004', by: 'user' });
        // The research assigned the photo: today's toast.
        expect(bridge.material!.files[0].persons).toContain('P0004');
        await expect(toast(page, `Photo assigned: ${LONG}`)).toBeVisible();
        await expect(layer(page).locator(PROP)).toHaveCount(2);
    });

    test('Confirm all: frames without people in one write, the Perhaps never assigned; Undo in one step; Discard proposal', async ({ page }) => {
        const bridge = await research(page, { regions: PROPOSALS });
        const m = bridge.material!;
        await panel(page).locator('.mv-op-confirm-all').click();
        await expect.poll(() => m.regionWrites?.length ?? 0).toBe(1);
        const all = lastWrite(bridge);
        expect(all.map(r => r.state)).toEqual(['confirmed', 'confirmed', 'confirmed']);
        expect(all.every(r => r.by === 'user' && !r.personId && !r.suggestPersonId)).toBe(true);
        expect(m.files[0].persons).toEqual(['P0001']);
        const t = toast(page, 'Confirmed: 3 frames');
        await expect(t).toBeVisible();
        await expect(panel(page).locator('.mv-op-props')).toHaveCount(0);
        await t.getByRole('button', { name: 'Undo' }).click();
        await expect.poll(() => m.regionWrites?.length ?? 0).toBe(2);
        expect(lastWrite(bridge).map(r => [r.id, r.state, r.by])).toEqual(PROPOSALS.map(r => [r.id, 'proposal', 'agent']));
        await expect(panel(page).locator('.mv-op-props')).toContainText('Agent’s proposals: 3 (1 uncertain)');

        // Discard proposal: that one gone.
        const c2 = await at(page, 0.5, 0.5);
        await page.mouse.click(c2.x, c2.y);
        await page.locator('#pr-region-menu [data-action="dropProposal"]').click();
        await expect.poll(() => m.regionWrites?.length ?? 0).toBe(3);
        expect(lastWrite(bridge)).toHaveLength(2);
        await expect(toast(page, 'Discarded: 1 proposal')).toBeVisible();
    });
});

test.describe('Find people and houses (§5)', () => {
    test.use({ viewport: DESKTOP });

    test('"In the queue ›" of a waiting search: the photo and Materials give way, the overview\'s Queue shows the task lit and focused (1216)', async ({ page }) => {
        const bridge = await research(page, { find: true });
        const m = bridge.material!;
        m.regionsFindAhead = 1;
        await findAct(page).click();
        await expect.poll(() => m.regionsFinds?.length ?? 0).toBe(1);
        const task = m.files[0].regionsFind!.task;
        // The research's queue holds the search beside a task before it.
        bridge.statusExtra = { ...(bridge.statusExtra ?? {}), queue: [
            { id: 'T0007', text: 'Read the parish register of Lhota', state: 'next', pos: 1 },
            { id: task, text: 'Find people and houses in the photo', state: 'next', pos: 2 },
        ] };
        await pollNow(page);
        const state = panel(page).locator('.mv-find');
        await expect(state).toHaveClass(/is-queued/);
        await state.getByRole('button', { name: /In the queue/ }).click();
        const row = page.locator(`#research-overview li.live-queue-row[data-task="${task}"]`);
        await expect(row).toBeVisible();
        await expect(row).toBeInViewport();
        await expect(row).toHaveClass(/research-queue__row--flash/);
        // Nothing over it: the photo and the window of Materials are gone.
        await expect(viewer(page)).not.toHaveClass(/active/);
        await expect(page.locator('#materials-modal')).toHaveCount(0);
        const top = await row.evaluate(el => {
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return !!hit && el.contains(hit);
        });
        expect(top).toBe(true);
    });

    test('asked through the bridge; waiting → running → done read with the status poll; done while closed: a toast with Show', async ({ page }) => {
        const bridge = await research(page, { find: true });
        const m = bridge.material!;
        m.regionsFindAhead = 2;
        await expect(findAct(page)).toContainText('Find people and houses');
        await expect(findAct(page).locator('.research-ai-badge')).toBeVisible();
        await expect(findAct(page).locator('.research-open-mark')).toHaveCount(0);
        await findAct(page).click();
        await expect.poll(() => m.regionsFinds?.length ?? 0).toBe(1);
        expect(m.regionsFinds![0]).toMatchObject({ ids: ['I0001'], replaceProposals: true });
        const state = panel(page).locator('.mv-find');
        await expect(state).toHaveClass(/is-queued/);
        await expect(state).toContainText('2 tasks');
        await expect(state.getByRole('button', { name: /In the queue/ })).toBeVisible();
        await expect(findAct(page)).toHaveAttribute('aria-disabled', 'true');

        // Running: the spinner; kept when going to the materials and back.
        m.files[0].regionsFind!.state = 'running';
        delete m.files[0].regionsFind!.ahead;
        await pollNow(page);
        await expect(state).toHaveClass(/is-running/);
        await expect(state.locator('.busy-spin')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(viewer(page)).not.toHaveClass(/active/);
        await expect(page.locator('#materials-modal .mw-tile [data-tag="regions"]')).toBeVisible();

        // Done while closed: the toast with Show opens the photo with its proposals.
        m.files[0].regionsFind!.state = 'done';
        m.files[0].regions = PROPOSALS;
        m.files[0].regionsVersion = VERSION;
        await pollNow(page);
        const done = toast(page, 'The agent proposed 2 people and 1 house: Rodina 1931 v Bělokamenu.');
        await expect(done).toBeVisible();
        await expect(page.locator('#materials-modal .mw-tile [data-tag="regions"]')).toHaveCount(0);
        await done.getByRole('button', { name: 'Show' }).click();
        await expect(viewer(page)).toHaveClass(/active/);
        await names(page).click();
        await expect(layer(page).locator(PROP)).toHaveCount(3);
        await expect(panel(page).locator('.mv-find')).toHaveClass(/is-done/);
        await expect(findAct(page)).toContainText('Find again');
    });

    test('the bridge busy (409, tried again): "Sending to the research…" until it takes the task, never "the agent is looking" before (finding 5)', async ({ page }) => {
        const bridge = await research(page, { find: true });
        const m = bridge.material!;
        m.busyTimes = 1;
        m.busyRetry = 2;
        await findAct(page).click();
        const state = panel(page).locator('.mv-find');
        await expect(state).toHaveClass(/is-sending/);
        await expect(state).toHaveText('Sending to the research…');
        await expect(state.locator('.busy-spin')).toBeVisible();
        await expect(findAct(page)).toHaveAttribute('aria-disabled', 'true');
        await expect.poll(() => m.regionsFinds?.length ?? 0).toBe(1);
        // Taken on the second try: only now the queue (then "the agent is looking").
        await expect(state).toHaveClass(/is-queued/, { timeout: 10_000 });
        await expect.poll(() => m.regionsFinds?.length ?? 0).toBe(2);
    });

    test('found nothing; refused with the app\'s sentence by the code (the research\'s only for a code unknown) and Try again; Find again keeps the confirmed frames', async ({ page }) => {
        const bridge = await research(page, { find: true, regions: [{ id: 'r1', x: 0.1, y: 0.1, w: 0.1, h: 0.15, kind: 'person', by: 'user', state: 'confirmed' }] });
        const m = bridge.material!;
        // task.agent: the research's English sentence is not shown, the app says it by the code.
        m.regionsFindRefuse = { status: 403, code: 'task.agent', text: 'no agent works in this research now: nobody would find them' };
        await findAct(page).click();
        const state = panel(page).locator('.mv-find');
        await expect(state).toHaveClass(/is-refused/);
        await expect(state).toHaveText(/The research refused the search: no agent works in the research now\./);
        await expect(state).not.toContainText('nobody would find them');
        // A code the app does not know: the research's own words.
        m.regionsFindRefuse = { status: 400, code: 'material.future', text: 'The research cannot do this yet.' };
        await state.getByRole('button', { name: 'Try again' }).click();
        await expect(state).toContainText('The research refused the search: The research cannot do this yet.');
        delete m.regionsFindRefuse;
        await state.getByRole('button', { name: 'Try again' }).click();
        await expect.poll(() => m.regionsFinds?.length ?? 0).toBe(3);
        await expect(state).toHaveClass(/is-queued/);
        m.files[0].regionsFind!.state = 'done';
        await pollNow(page);
        await expect(state).toHaveClass(/is-none/);
        await expect(state).toContainText('The agent found no people or houses in the photo.');
        // The confirmed frame stays (the research replaces only its proposals).
        await names(page).click();
        await expect(layer(page).locator('.pr-frame')).toHaveCount(1);
        expect(m.regionWrites ?? []).toHaveLength(0);
    });

    test('a research without the feature: no action', async ({ page }) => {
        await research(page, { find: false });
        await expect(panel(page).locator('[data-action="markRegions"]')).toBeVisible();
        await expect(findAct(page)).toHaveCount(0);
    });
});

test.describe('Propose frames when processing photos (§9)', () => {
    test.use({ viewport: DESKTOP });

    async function settings(page: Page, opts: { feature: boolean; auto?: FakeIntake & { regions?: unknown }; lang?: string; theme?: 'dark' }): Promise<void> {
        if (opts.lang) await seedSetting(page, 'language', opts.lang);
        const accepts = { sync: { auto: 'off' }, sources: true, verified: true, media: { max: 500 * 1024 * 1024, region: true, tasks: 'open' } };
        const features = [...MATERIAL_FEATURES, 'material.regions', 'material.regions.find', ...(opts.feature ? ['regions.auto'] : [])];
        await fakeBridge(page, { accepts, features, material: fakeMaterial({ files: [materialFile(1, { kind: 'photo' })] }), ...(opts.auto ? { regionsAuto: opts.auto } : {}) });
        await openResearch(page, { media: true });
        if (opts.theme) await page.evaluate((t) => window.Strom.SettingsManager.setTheme(t), opts.theme);
        await page.evaluate(({ uuid, base, accepts }) => {
            localStorage.setItem(`strom-research-bridge:${uuid}`, JSON.stringify({ base, accepts }));
        }, { uuid: UUID, base: BRIDGE, accepts });
        await poll(page);
        await page.evaluate(() => window.Strom.UI.showResearchTreeSettings(window.Strom.TreeManager.getActiveTreeId()!));
        await expect(page.locator('#research-tree-settings-modal')).toBeVisible();
    }
    const row = (page: Page) => page.locator('#research-tree-settings-modal .research-regions-row');
    const toggle = (page: Page) => page.locator('#research-regions-auto');
    const note = (page: Page) => page.locator('#research-regions-note');

    test('off by default; on and off through POST /settings/regions {auto}, following /status.regions; no mark', async ({ page }) => {
        const auto = fakeRegionsAuto(false);
        await settings(page, { feature: true, auto });
        await expect(page.locator('#research-tree-settings-modal .research-intake legend')).toHaveText('Materials');
        await expect(row(page).locator('.settings-name')).toHaveText('Propose frames of people and houses when processing photos');
        await expect(toggle(page)).not.toBeChecked();
        await expect(row(page).locator('.research-ai-badge, .research-open-mark, svg, button, a')).toHaveCount(0);
        await row(page).click();
        await expect.poll(() => auto.posts).toEqual([{ auto: true }]);
        await expect(row(page).locator('[data-pend]')).toHaveCount(0);
        await expect(toggle(page)).toBeChecked();
        await poll(page);
        await expect(toggle(page)).toBeChecked();
        await row(page).click();
        await expect.poll(() => auto.posts).toEqual([{ auto: true }, { auto: false }]);
        await expect(toggle(page)).not.toBeChecked();
    });

    test('a refusal says why under the row and the switch goes back; a research without its agent takes the row away', async ({ page }) => {
        const auto = fakeRegionsAuto(false);
        auto.replies.push({ status: 503, body: { error: 'Busy.', code: 'research.busy' } });
        auto.replies.push({ status: 403, body: { error: 'No agent.', code: 'task.agent' } });
        await settings(page, { feature: true, auto });
        await row(page).click();
        await expect(note(page)).toHaveText('The research is busy. It will work again shortly.');
        await expect(toggle(page)).not.toBeChecked();
        await row(page).click();
        await expect(row(page)).toHaveCount(0);
        expect(auto.posts).toEqual([{ auto: true }, { auto: true }]);
    });

    test('no row from a research without regions.auto', async ({ page }) => {
        await settings(page, { feature: false, auto: fakeRegionsAuto(false) });
        await expect(row(page)).toHaveCount(0);
    });

    test('layout (de): the row whole at 1440, 1024 and 390, light and dark', async ({ browser }) => {
        const dir = process.env.PR_SNAPS;
        test.skip(!dir, 'PR_SNAPS not set');
        for (const size of [{ w: 1440, h: 900 }, { w: 1024, h: 768 }, { w: 390, h: 844 }]) {
            for (const theme of ['light', 'dark'] as const) {
                const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h } });
                const page = await ctx.newPage();
                const auto = fakeRegionsAuto(true);
                auto.replies.push({ status: 503, body: { error: 'Busy.', code: 'research.busy' } });
                await settings(page, { feature: true, auto, lang: 'de', theme: theme === 'dark' ? 'dark' : undefined });
                await row(page).click();
                await expect(note(page)).toBeVisible();
                await row(page).scrollIntoViewIfNeeded();
                mkdirSync(dir!, { recursive: true });
                await page.screenshot({ path: join(dir!, `S4-de-${size.w}-${theme}-setting.png`) });
                const over = await page.evaluate(() => {
                    const out: string[] = [];
                    for (const el of document.querySelectorAll<HTMLElement>('.research-regions-row, #research-regions-note')) {
                        const r = el.getBoundingClientRect();
                        if (r.left < -0.5 || r.right > window.innerWidth + 0.5) out.push(`past the edge: ${el.className}`);
                        if (el.scrollWidth > el.clientWidth + 1) out.push(`overflows: ${el.className}`);
                    }
                    return out;
                });
                expect(over).toEqual([]);
                await ctx.close();
            }
        }
    });
});

/** The layout check (role app): the panel with the search's states overflows nothing; shots for the package. */
test.describe('Find people and houses, layout (de)', () => {
    const dir = process.env.PR_SNAPS;
    test.skip(!dir, 'PR_SNAPS not set');
    const sizes = [{ w: 1440, h: 900, name: '1440' }, { w: 1024, h: 768, name: '1024' }, { w: 390, h: 844, name: '390' }];
    for (const size of sizes) {
        for (const theme of ['light', 'dark'] as const) {
            test(`${size.name} ${theme}`, async ({ browser }) => {
                const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h } });
                const page = await ctx.newPage();
                const many = Array.from({ length: 32 }, (_, i) => ({
                    id: `ra${i}`, x: 0.02 + (i % 8) * 0.12, y: 0.1 + Math.floor(i / 8) * 0.2, w: 0.08, h: 0.14,
                    kind: 'person', by: 'agent', state: 'proposal', confidence: i % 5 ? 'high' : 'low', ...(i === 0 ? { suggestPersonId: 'P0004' } : {}),
                }));
                const bridge = await research(page, { find: true, lang: 'de', theme: theme === 'dark' ? 'dark' : undefined, regions: many });
                mkdirSync(dir!, { recursive: true });
                if (size.w < 640) await panel(page).locator('.mv-more').click();
                const check = () => page.evaluate(() => {
                    const over: string[] = [];
                    const p = document.getElementById('image-viewer-panel')!;
                    for (const el of p.querySelectorAll<HTMLElement>('.mv-op-props, .mv-op-big, .mv-find, .mv-act')) {
                        const r = el.getBoundingClientRect();
                        if (!r.width) continue;
                        if (r.left < -0.5 || r.right > window.innerWidth + 0.5) over.push(`past the edge: ${el.className}`);
                        if (el.scrollWidth > el.clientWidth + 1) over.push(`overflows: ${el.className} ${el.textContent}`);
                    }
                    return over;
                });
                const shot = (what: string) => page.screenshot({ path: join(dir!, `S4-de-${size.name}-${theme}-${what}.png`) });
                await expect(panel(page).locator('.mv-op-big')).toBeVisible();
                await shot('props');
                expect(await check()).toEqual([]);
                bridge.material!.regionsFindAhead = 3;
                // The bridge busy once: "being sent" first (finding 5), then the queue.
                bridge.material!.busyTimes = 1;
                bridge.material!.busyRetry = 3;
                await findAct(page).click();
                await expect(panel(page).locator('.mv-find.is-sending')).toBeVisible();
                await shot('sending');
                expect(await check()).toEqual([]);
                await expect(panel(page).locator('.mv-find.is-queued')).toBeVisible({ timeout: 10_000 });
                await shot('queued');
                expect(await check()).toEqual([]);
                bridge.material!.regionsFindRefuse = { status: 403, code: 'task.agent', text: 'Der Forschung fehlt ein Agent für die Suche nach Personen und Häusern.' };
                bridge.material!.files[0].regionsFind!.state = 'dropped';
                await pollNow(page);
                await findAct(page).click();
                await expect(panel(page).locator('.mv-find.is-refused')).toBeVisible();
                await shot('refused');
                expect(await check()).toEqual([]);
                await ctx.close();
            });
        }
    }
});
