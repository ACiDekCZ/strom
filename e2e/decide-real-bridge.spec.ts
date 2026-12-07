import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { seedResearchPromoSeen, seedSetting, seedWhatsNewSeen } from './helpers.js';
import { block, openResearchMenu, poll } from './research-bridge.js';
import { cardOf, openKnows, side } from './research-conflict.js';

/**
 * Deciding in the app against a REAL research bridge (spec 174 U4), not a mock:
 * the page pairs here by the code of the research's window (the research's
 * test stand-in writes it to a file; it is read from there and typed on the
 * card, never printed), a child's parents (FAMC) are kept from the app with a
 * reason (the research writes the move, `strom conflict show` says it decided
 * in the app with that reason), a hypothesis is decided directly with a
 * reason, two conflicts at once in What waits with one reason — after each,
 * the tree in step with the research (no "newer version"). An agent with the
 * bridge's token and no pairing decides nothing: a plain POST
 * <base>/conflict/X… is refused 403 decide.link (the bridge's answer checked,
 * nothing of the app's bypassed).
 *
 * STROM_E2E_DECIDE_BRIDGE: a JSON file describing a synthetic research
 * (invented data, a sandbox of its own) and its running bridge:
 * `{ url, codeFile, cli, appUrl }` — `codeFile` where the research's test
 * stand-in of the pairing window writes its code (STROM_PHONE_TEST=loopback,
 * STROM_HERE_TEST_CODE), `cli` a shell prefix running the research's `strom`
 * in that research (under its sandbox), `appUrl` the copy of the app the
 * bridge was started for (STROM_APP_URL: a development copy, so the
 * research's gate APP_DECIDES_HERE_BETA is open). The research: Hostimír and
 * Ctislava Kotlaba with Drahomil (1901) and Bohuslava (1904), Vratislav Bžoch
 * with Radoslava (1903); a send of the app moved the three children to the
 * other father — conflicts X0001 (Radoslava), X0002 (Drahomil), X0003
 * (Bohuslava), all open; hypotheses H0001 and H0002 about Drahomil. One run
 * per research (its decisions stay). Not set (CI): skipped.
 */

interface DecideBridge { url: string; codeFile: string; cli: string; appUrl: string }

const FILE = process.env.STROM_E2E_DECIDE_BRIDGE ?? '';
const BRIDGE: DecideBridge | null = FILE ? JSON.parse(fs.readFileSync(FILE, 'utf8')) as DecideBridge : null;
const APP_VERSION = (JSON.parse(fs.readFileSync('package.json', 'utf8')) as { version: string }).version;

const REASON_ONE = 'Matrika Bukoviny zapisuje otce Vratislava';
const REASON_HYPO = 'Křest v Bukovině 1901';
const REASON_BULK = 'Podle zápisů ve farní knize';

/** The research's terminal on one of its records (`strom conflict show X… --json`, `strom hypothesis show H… --json`). */
function shown(kind: 'conflict' | 'hypothesis', id: string): Record<string, unknown> {
    const out = execFileSync('bash', ['-c', `${BRIDGE!.cli} ${kind} show ${id} --json`], { encoding: 'utf8', timeout: 120_000, stdio: ['ignore', 'pipe', 'ignore'] });
    const json = JSON.parse(out) as Record<string, unknown>;
    return (json[kind] ?? json) as Record<string, unknown>;
}

/** The bridge asked as this app asks it. */
async function bridge(path: string, init: { method?: string; body?: unknown; origin?: boolean } = {}): Promise<{ status: number; json: Record<string, unknown> }> {
    const headers: Record<string, string> = { 'X-Strom-App-Version': APP_VERSION };
    if (init.origin !== false) headers.Origin = new URL(BRIDGE!.appUrl).origin;
    if (init.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${BRIDGE!.url}${path}`, { method: init.method ?? 'GET', headers, body: init.body !== undefined ? JSON.stringify(init.body) : undefined });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* not JSON */ }
    return { status: res.status, json };
}

const researchHead = async (): Promise<string> => (await bridge('/status')).json.head as string;

/** An agent with the bridge's token and no pairing: a plain decision refused, nothing written. */
async function agentRefused(id: string): Promise<void> {
    for (const origin of [true, false]) {
        const plain = await bridge(`/conflict/${id}`, { method: 'POST', body: { take: 'user', reasoning: 'rozhodl agent' }, origin });
        expect(plain.status, JSON.stringify(plain.json)).toBe(403);
        expect(plain.json.code).toBe('decide.link');
        expect(plain.json.pair).toBe('device/here');
    }
    expect(shown('conflict', id).state).toBe('open');
}

/** A person's parents in the app (first names, sorted; an unknown parent's placeholder left out). */
const parentsOf = (page: Page, name: string) => page.evaluate((n) => {
    const dm = window.Strom.DataManager;
    const p = dm.getAllPersons().find(x => x.firstName === n)!;
    return (p.parentIds ?? []).map(id => dm.getPerson(id)?.firstName ?? '').filter(f => f && f !== '?').sort();
}, name);

const linkHead = (page: Page) => page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.research?.head ?? null);

/** The research's version loads after a decision: quietly, or through the Load dialog (answered Load). */
async function loadedUntil(page: Page, done: () => Promise<boolean>): Promise<void> {
    const load = page.locator('#research-load-modal');
    await expect.poll(async () => {
        if (await load.isVisible()) await load.locator('#research-load-ok').click().catch(() => undefined);
        return done();
    }, { timeout: 90_000, intervals: [250, 500, 1000] }).toBe(true);
}

/** In step with the research after a decision: its head the tree's, the block loaded or in step, never a newer version. */
async function inStep(page: Page): Promise<void> {
    const head = await researchHead();
    await poll(page);
    await expect.poll(() => linkHead(page), { timeout: 60_000 }).toBe(head);
    await openResearchMenu(page);
    await expect(block(page)).toHaveAttribute('data-state', /^(inSync|loaded)$/);
    await expect(block(page)).not.toContainText('newer version');
    await page.keyboard.press('Escape');
}

/** The code the research's window shows (its test stand-in's file), typed on the card's field — never printed. */
async function typeTheCode(page: Page, field: ReturnType<Page['locator']>): Promise<void> {
    let code = '';
    await expect.poll(() => {
        try { code = fs.readFileSync(BRIDGE!.codeFile, 'utf8').trim(); } catch { code = ''; }
        return /^\d{6}$/.test(code);
    }, { timeout: 30_000 }).toBe(true);
    await field.evaluate((el, c) => {
        const input = el as HTMLInputElement;
        input.value = c;
        input.dispatchEvent(new Event('input', { bubbles: true }));
    }, code);
    code = '';
    fs.rmSync(BRIDGE!.codeFile, { force: true });
    await field.press('Enter');
}

test.describe('deciding in the app against a real research bridge (spec 174 U4)', () => {
    if (!BRIDGE) {
        test('paired here by the window\'s code: a child\'s parents, a hypothesis, two at once; an agent with the token alone refused', () => {
            test.skip(true, 'STROM_E2E_DECIDE_BRIDGE not set');
        });
        return;
    }

    test.use({ locale: 'en-US', viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });

    test('paired here by the window\'s code: a child\'s parents, a hypothesis, two at once; an agent with the token alone refused', async ({ page }) => {
        test.setTimeout(10 * 60_000);
        const status = (await bridge('/status')).json as { features: string[]; head: string; waiting?: { id: string; kind: string; take?: boolean; fact?: string }[] };
        expect(status.features).toEqual(expect.arrayContaining(['decide.here', 'decide.parents', 'decide.person', 'decide.note', 'decide.bulk', 'decide.by']));
        // The gate open for this copy: the three conflicts wait as the app's to decide by side.
        expect((status.waiting ?? []).filter(w => w.kind === 'conflict').map(w => [w.id, w.take, w.fact])).toEqual([
            ['X0001', true, 'FAMC'], ['X0002', true, 'FAMC'], ['X0003', true, 'FAMC'],
        ]);

        await test.step('an agent with the bridge\'s token and no pairing: 403 decide.link, nothing decided', async () => {
            await agentRefused('X0002');
            expect((await bridge('/device/here')).json.devices).toEqual([]);
        });

        await seedResearchPromoSeen(page);
        await seedWhatsNewSeen(page);
        await seedSetting(page, 'fileCopyReminders', false);
        await seedSetting(page, 'onThisDay', false);
        await page.addInitScript(() => {
            try {
                localStorage.setItem('strom-tour-offered', '1');
                localStorage.setItem('strom-live-motion', '0');
            } catch { /* no storage */ }
        });
        // The research opened to work in, as `strom start` opens it (?import-url=, editable).
        await page.goto(`/strom.html?import-url=${encodeURIComponent(`${BRIDGE.url}/tree.ged`)}`);
        await expect(page.locator('#tree-canvas .person-card').filter({ hasText: 'Drahomil' }).first()).toBeVisible({ timeout: 60_000 });
        await expect.poll(() => linkHead(page), { timeout: 60_000 }).toBe(status.head);
        await page.evaluate(() => {
            const tm = window.Strom.TreeManager;
            const id = tm.getActiveTreeId()!;
            tm.patchResearchLink(id, { sendMode: 'manual' });
            localStorage.setItem(`strom-research-auto:${id}`, JSON.stringify({ modeAsked: true, skipPreview: true, placesOffer: 'done' }));
        });
        expect(await parentsOf(page, 'Drahomil')).toEqual(['Ctislava', 'Hostimír']);

        await test.step('a child\'s parents kept from the app with a reason, paired on the card by the window\'s code', async () => {
            await openKnows(page, 'Drahomil');
            const c = cardOf(page, 'X0002');
            await expect(c).toHaveAttribute('data-state', 'pair');
            const send = c.locator('[data-send]');
            await expect(send).toHaveText('Pair and send');
            await expect(side(page, 'user', 'X0002').locator('.prc-value')).toContainText('Vratislav');
            await expect(side(page, 'research', 'X0002').locator('.prc-value')).toContainText('Hostimír');
            await side(page, 'user', 'X0002').locator('.prc-choice').check();
            await c.locator('textarea[data-reason]').fill(REASON_ONE);
            await send.click();
            const field = c.locator('input[data-pair-code]');
            await expect(field).toBeFocused();
            await typeTheCode(page, field);
            // Paired as this computer's app; the decision went with the pairing.
            await expect.poll(async () => ((await bridge('/device/here')).json.devices as { kind: string }[] | undefined)?.map(d => d.kind) ?? [], { timeout: 30_000 }).toEqual(['computer']);
            await expect.poll(() => shown('conflict', 'X0002').state, { timeout: 60_000 }).toBe('resolved');
            const x = shown('conflict', 'X0002');
            expect(x.decidedIn).toBe('app');
            expect(String(x.reasoning)).toContain(REASON_ONE);
            // The research wrote the move; its version in the app: Drahomil the son of Vratislav.
            await loadedUntil(page, async () => JSON.stringify(await parentsOf(page, 'Drahomil')) === JSON.stringify(['Vratislav']));
            await page.locator('#person-research-close').click();
            await inStep(page);
        });

        await test.step('a hypothesis decided directly with a reason', async () => {
            await openKnows(page, 'Drahomil');
            const h = page.locator('#person-research-modal .person-research-hypo[data-hypo="H0001"]');
            await expect(h).toHaveAttribute('data-pick', 'direct');
            const send = h.locator('[data-send]');
            await expect(send).toBeDisabled();
            await h.locator('input[data-hypo-choice][value="A"]').check();
            await h.locator('textarea[data-reason]').fill(REASON_HYPO);
            await send.click();
            await expect.poll(() => shown('hypothesis', 'H0001').chosen, { timeout: 60_000 }).toBe('A');
            expect(String(shown('hypothesis', 'H0001').decision)).toContain(REASON_HYPO);
            await loadedUntil(page, async () => (await h.locator('.prh-result-line').first().textContent().catch(() => null))?.startsWith('Decided') ?? false);
            await expect(h.locator('input[data-hypo-choice]')).toHaveCount(0);
            await page.locator('#person-research-close').click();
            await inStep(page);
        });

        await test.step('the token alone still decides nothing once the app is paired', async () => {
            await agentRefused('X0001');
        });

        await test.step('two conflicts kept from the app at once in What waits, one reason', async () => {
            await poll(page);
            await page.evaluate(() => window.Strom.UI.openResearchOverview());
            const ov = page.locator('#research-overview');
            await expect(ov).toBeVisible();
            const row = (id: string) => ov.locator(`li.research-overview__waiting-item[data-id="${id}"]`);
            // The research's group of its conflicts (its own name, in the research's language), folded at first: opened.
            const head = ov.getByRole('button', { name: /^K rozhodnutí – rozpory/ });
            await expect(head).toBeVisible({ timeout: 30_000 });
            if (await head.getAttribute('aria-expanded') === 'false') await head.click();
            await expect(head).toHaveAttribute('aria-expanded', 'true');
            await expect(row('X0001')).toHaveCount(1);
            await expect(row('X0003')).toHaveCount(1);
            await expect(row('X0002')).toHaveCount(0);
            await row('X0001').locator('input.dbk-box').check();
            await row('X0003').locator('input.dbk-box').check();
            const bar = ov.locator('.dbk-bar');
            await expect(bar.locator('.dbk-count')).toHaveText('2 selected');
            await expect(bar.locator('.dbk-choice[data-choice="keep"]')).toHaveAttribute('aria-checked', 'true');
            await bar.locator('textarea[data-reason]').fill(REASON_BULK);
            await bar.locator('button.dbk-run').click();
            // The summary on top of the group, or (nothing left waiting: the group gone with its rows) the toast.
            await expect(ov.locator('.dbk-result').filter({ hasText: /^Decided 2 of 2$/ })
                .or(page.locator('.toast').filter({ hasText: 'Conflicts decided: 2 of 2.' })).first()).toBeVisible({ timeout: 90_000 });
            for (const id of ['X0001', 'X0003']) {
                const x = shown('conflict', id);
                expect([x.state, x.decidedIn]).toEqual(['resolved', 'app']);
                expect(String(x.reasoning)).toContain(REASON_BULK);
            }
            // Their version in the app: Radoslava the daughter of Hostimír and Ctislava, Bohuslava of Vratislav.
            await loadedUntil(page, async () => JSON.stringify([await parentsOf(page, 'Radoslava'), await parentsOf(page, 'Bohuslava')])
                === JSON.stringify([['Ctislava', 'Hostimír'], ['Vratislav']]));
            await page.evaluate(() => window.Strom.UI.closeResearchOverview());
            await inStep(page);
        });

        // Nothing left to decide; the research has no conflict open.
        const after = (await bridge('/status')).json as { waiting?: { kind: string }[] };
        expect((after.waiting ?? []).filter(w => w.kind === 'conflict')).toEqual([]);
    });
});
