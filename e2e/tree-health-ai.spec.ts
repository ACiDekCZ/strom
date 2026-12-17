import { test, expect, type Page, type Locator } from '@playwright/test';
import { BRIDGE, followManaged, launchedLinks, type ManagedBridge } from './live-directions-bridge.js';

/**
 * The tree check's AI part with a research that runs it (spec 091 §2, §3, §6; research 1.38.0,
 * features `health.ai` and `audit.decide`): the catalogue in the choice and its estimate, the
 * run asked (`POST /health`), its progress from `/status.health` and Stop, the findings decided
 * one by one and by group (`POST /audit`), and an older research's gate.
 */

const dlg = (page: Page): Locator => page.locator('#tree-health-dlg');
const report = (page: Page): Locator => page.locator('#tree-health-modal');
const findings = (page: Page): Locator => report(page).locator('[data-kst-sec="findings"]');

const AI_FEATURES = ['health', 'health.ai', 'audit.decide'];
const RECOMMENDED = ['G', 'A', 'B', 'C', 'D', 'H', 'I'];

/** `GET /health/builtin`: the research's part of the report (without it the AI part is off too). */
const BUILTIN = {
    builtin: {
        at: '2026-11-28T09:40:00Z', head: 'h1',
        check: { ok: true, errors: 0, warnings: 0, unproven: 0 },
        growth: { persons: 4, facts: 12, sources: 3 },
        lines: [], queue: { open: 1, parked: 0, empty: false },
        sentOld: [], decide: { conflicts: 0 }, fixes: [], verify: { waiting: 0 }, tasksAudit: 0, steps: [],
    },
};

const said = (en: string): Record<string, string> => ({ en });

function runInfo(id: string, state: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id, at: '2026-11-28T09:10:00Z', scope: { kind: 'tree' }, ai: RECOMMENDED, state,
        counts: { new: 0, accepted: 0, dismissed: 0 }, lang: 'en', ...extra,
    };
}

function finding(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id, type: id[0], code: 'x', severity: 'warning', records: ['P0012'],
        what: said(`Finding ${id}`), fix: said(`Fix ${id}`), proof: [{ id: 'S0003', quote: 'baptised 1871' }],
        lang: 'en', state: 'new', run: 'C0002', ...extra,
    };
}

interface HealthBridge {
    /** Each `POST /health`, `/health/stop` and `/audit…` with its body. */
    posts: { path: string; body: Record<string, unknown> }[];
    runs: Record<string, unknown>[];
    findings: Record<string, Record<string, unknown>[]>;
    /** `POST /health` answers this late (ms; the 8 s drobnost, spec 184). */
    delayMs?: number;
    /** `POST /health`'s `now` and `working` (`health.now`). */
    now?: { can: boolean; why?: string };
    /** So many `POST /health` answer at once 503 research.busy (retry 1 s; 1216). */
    busy?: number;
}

/** The research's `/health` and `/audit` (registered after followManaged, so they answer first). */
async function routeHealth(page: Page, b: ManagedBridge, h: HealthBridge): Promise<void> {
    const cors = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
    const json = (body: unknown, status = 200) => ({ status, headers: cors, body: JSON.stringify(body) });
    let rev = 1;
    const bump = (): string => {
        rev++;
        if (b.health) b.health = { ...b.health, rev: `r${rev}` };
        return `r${rev}`;
    };
    await page.route(`${BRIDGE}/health/builtin*`, route => route.fulfill(json(BUILTIN)));
    await page.route((url) => /\/(health|audit)(\/|$|\?)/.test(url.pathname) && !url.pathname.endsWith('/health/builtin'), async (route) => {
        const req = route.request();
        const path = new URL(req.url()).pathname.replace(/^\/[0-9a-f]+\//, '');
        if (req.method() === 'GET' && path === 'health') return route.fulfill(json({ rev: `r${rev}`, reports: h.runs }));
        const one = /^health\/(C\d+)$/.exec(path);
        if (req.method() === 'GET' && one) {
            const run = h.runs.find(r => r.id === one[1]);
            return route.fulfill(run ? json({ report: run, findings: h.findings[one[1]] ?? [] }) : json({ code: 'health.unknown' }, 404));
        }
        const body = JSON.parse(req.postData() || '{}') as Record<string, unknown>;
        if (path === 'health' && body.dry) {
            return route.fulfill(json({ estimate: { total: { minutes: [12, 25], sessions: 1 }, byType: { G: { minutes: [3, 6] } }, people: 4, large: false }, head: 'h1' }));
        }
        h.posts.push({ path, body });
        if (path === 'health' && h.busy) {
            h.busy--;
            return route.fulfill(json({ error: 'the research is busy — ask again in a moment', code: 'research.busy', retry: 1 }, 503));
        }
        if (path === 'health') {
            const run = runInfo('C0003', 'queued', { at: '2026-11-28T10:42:00Z', ai: body.ai, task: 'T0400' });
            h.runs.unshift(run);
            b.health = { rev: `r${rev}`, last: run, before: 2 };
            bump();
            if (h.delayMs) await new Promise(r => setTimeout(r, h.delayMs));
            return route.fulfill(json({
                id: 'C0003', task: 'T0400', estimate: { total: { minutes: [12, 25], sessions: 1 } }, head: 'h1', ...(h.now ? { now: h.now } : {}),
            }));
        }
        if (path === 'health/stop') {
            const run = h.runs.find(r => r.id === body.id);
            if (run) run.state = 'stopped';
            if (b.health && run) b.health = { ...b.health, last: run };
            bump();
            return route.fulfill(json({ ok: true, id: body.id, state: 'stopped' }));
        }
        const ids: string[] = path === 'audit' ? body.ids as string[] : [path.replace(/^audit\//, '')];
        const all = Object.values(h.findings).flat();
        const changed = ids.map(id => {
            const f = all.find(x => x.id === id)!;
            if (body.do === 'accept') Object.assign(f, { state: 'accepted', task: `T050${id.slice(-1)}` });
            else if (body.do === 'dismiss') Object.assign(f, { state: 'dismissed' });
            else { f.state = 'new'; delete f.task; }
            return f;
        });
        const now = bump();
        return route.fulfill(json(path === 'audit' ? { findings: changed, rev: now } : { finding: changed[0], rev: now }));
    });
}

test.describe('tree check: AI checks', () => {
    test.beforeEach(async ({ page }) => {
        await page.clock.setFixedTime(new Date('2026-11-28T10:42:00'));
    });

    test('the choice: nothing ticked at first, the catalogue, its sentence, only what changed, the start with the AI badge', async ({ page }) => {
        const b = await followManaged(page, { features: AI_FEATURES, health: { rev: 'r1', last: runInfo('C0002', 'done') } });
        const h: HealthBridge = { posts: [], runs: [runInfo('C0002', 'done')], findings: {} };
        await routeHealth(page, b, h);
        await page.evaluate(() => window.Strom.UI.openTreeHealthDialog());
        const ai = dlg(page).locator('[data-kdlg-sec="ai"]');
        await expect(ai.locator('.kst-ck')).toHaveCount(11);
        // Houses only with houses: this tree has none.
        await expect(ai.locator('[data-ai="L"]')).toHaveCount(0);
        // Spec 184 K0.7: no AI check ticked at first, the report is built-in only; no "As last time" without a check
        // started with AI, no "None" with nothing ticked.
        await expect(ai.locator('input[type="checkbox"]:checked')).toHaveCount(0);
        const go = dlg(page).locator('[data-kdlg="go"]');
        await expect(go).toHaveText('Create report');
        await expect(go.locator('.research-ai-badge, .research-open-mark')).toHaveCount(0);
        await expect(dlg(page).locator('.kst-est')).toHaveText('Built-in checks only: right away and free. The report opens.');
        await expect(ai.locator('[data-kdlg="ai-last"], [data-kdlg="ai-none"]')).toHaveCount(0);
        await ai.locator('[data-kdlg="ai-rec"]').click();
        await expect(ai.locator('[data-kdlg="ai-rec"]')).toHaveText('Recommended (7)');
        for (const c of RECOMMENDED) await expect(ai.locator(`[data-kdlg-ai="${c}"]`)).toBeChecked();
        for (const c of ['E', 'F', 'J', 'K']) {
            await expect(ai.locator(`[data-kdlg-ai="${c}"]`)).not.toBeChecked();
            await expect(ai.locator(`[data-ai="${c}"] .tov-chip`)).toHaveText('demanding');
        }
        await expect(ai).not.toContainText(/validat/i);
        // The last done AI check of the whole tree: "Only what changed since …".
        await expect(ai.locator('.kst-chk-line')).toContainText('Only what changed since');
        // The sentence (§8): the scope, how many, the research's estimate, the subscription; its minutes by type. An
        // older research (no `work.tasks`): no choice of the start, it waits after the current task (§9).
        await expect(dlg(page).locator('.kst-est')).toHaveText('Whole tree · 7 AI checks · about 12–25 min · uses the subscription. '
            + 'The findings arrive in this report; when done, a dot at “Tree check” shows them. '
            + 'Starts after the current task (1 task ahead). Creates a task in the research queue.');
        await expect(dlg(page).locator('[data-kdlg-sec="when"]')).toHaveCount(0);
        await expect(ai.locator('[data-ai="G"] .kst-ck-est')).toHaveText('about 3–6 min');
        await expect(go).toContainText('Start check');
        // Through the bridge with an agent, no terminal: the AI badge alone.
        await expect(go.locator('.research-ai-badge')).toHaveCount(1);
        await expect(go.locator('.research-open-mark')).toHaveCount(0);

        // None: only the built-in report.
        await ai.locator('[data-kdlg="ai-none"]').click();
        await expect(go).toHaveText('Create report');
        await expect(dlg(page).locator('.kst-est')).toHaveText('Built-in checks only: right away and free. The report opens.');
        await ai.locator('[data-kdlg-ai="E"]').check();
        await expect(go).toContainText('Start check');
        // A pick not started is not kept: the choice opens again with nothing ticked.
        await dlg(page).locator('[data-kdlg="cancel"]').first().click();
        await page.evaluate(() => window.Strom.UI.openTreeHealthDialog());
        await expect(dlg(page).locator('[data-kdlg-sec="ai"] input[type="checkbox"]:checked')).toHaveCount(0);
        await expect(dlg(page).locator('[data-kdlg="ai-last"]')).toHaveCount(0);
    });

    test('the choice\'s "?" with a research: after the AI links, kept across a redraw, opens A5.1.6; Built-in checks A5.1.3', async ({ page }) => {
        const b = await followManaged(page, { features: AI_FEATURES, health: { rev: 'r1', last: runInfo('C0002', 'done') } });
        const h: HealthBridge = { posts: [], runs: [runInfo('C0002', 'done')], findings: {} };
        await routeHealth(page, b, h);
        await page.evaluate(() => window.Strom.UI.openTreeHealthDialog());
        const head = dlg(page).locator('[data-kdlg-sec="ai"] > .kst-sec-h');
        await expect(head.locator('[data-kdlg="ai-rec"]')).toBeVisible();
        // A redraw (a tick) keeps one mark, the last item of the row, after the links.
        await head.locator('[data-kdlg="ai-rec"]').click();
        await expect(head.locator('[data-kdlg="ai-none"]')).toBeVisible();
        await expect(head.locator('> .help-mark')).toHaveCount(1);
        expect(await head.evaluate(el => el.lastElementChild?.classList.contains('help-mark'))).toBe(true);
        for (const [sec, rule] of [['ai', 'A5.1.6'], ['builtins', 'A5.1.3']] as const) {
            await dlg(page).locator(`[data-kdlg-sec="${sec}"] > .kst-sec-h > .help-mark`).click();
            await expect(page.locator(`.help-rule[data-rule="${rule}"]`)).toHaveClass(/is-target/);
            await page.keyboard.press('Escape');
            await expect(page.locator('.help-overlay')).toHaveCount(0);
            await expect(dlg(page)).toBeVisible();
        }
        // The help did not tick or start anything.
        for (const c of RECOMMENDED) await expect(dlg(page).locator(`[data-kdlg-ai="${c}"]`)).toBeChecked();
        expect(h.posts).toHaveLength(0);
    });

    test('a research at work slow to send its rows (over 4 s): the AI check is asked all the same, the rows come later (1215)', async ({ page }) => {
        const b = await followManaged(page, { features: AI_FEATURES, health: { rev: 'r1' } });
        const h: HealthBridge = { posts: [], runs: [], findings: {} };
        await routeHealth(page, b, h);
        // The research recounts its fixes while it works: its rows come only after the report's wait (4 s).
        let release: () => void = () => {};
        const held = new Promise<void>(r => { release = r; });
        let asked = 0;
        await page.route(`${BRIDGE}/health/builtin*`, async (route) => {
            asked++;
            await held;
            await route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(BUILTIN) }).catch(() => {});
        });
        await page.evaluate(() => window.Strom.UI.openTreeHealthDialog());
        await dlg(page).locator('[data-kdlg-ai="G"]').check();
        await dlg(page).locator('[data-kdlg="go"]').click();
        await expect(report(page)).toBeVisible({ timeout: 10_000 });
        // Never dropped without a word: the research is asked, the report keeps its letters and follows the run.
        await expect.poll(() => h.posts.map(p => p.path)).toEqual(['health']);
        expect(h.posts[0].body).toEqual({ ai: ['G'], scope: { kind: 'tree' } });
        await expect(report(page).locator('.kst-sub')).toContainText('built-in + AI (G)');
        await expect(findings(page).locator('.kst-run[data-run="queued"]')).toBeVisible();
        await expect(findings(page).locator('.tov-muted')).toHaveCount(0);
        await expect(report(page).locator('.research-live--badge:not([hidden])')).toHaveCount(0);
        // The rows asked again with more time come in place.
        await expect.poll(() => asked).toBe(2);
        release();
        await expect(report(page).locator('[data-kst-sec="builtins"] [data-src^="r-"]').first()).toBeVisible();
        await expect(findings(page).locator('.kst-run[data-run="queued"]')).toBeVisible();
    });

    test('the run: POST /health, its progress from the status, Stop', async ({ page }) => {
        const b = await followManaged(page, { features: AI_FEATURES, fastReconnect: true, health: { rev: 'r1' } });
        const h: HealthBridge = { posts: [], runs: [], findings: {} };
        await routeHealth(page, b, h);
        await page.evaluate(() => window.Strom.UI.openTreeHealthDialog());
        await dlg(page).locator('[data-kdlg="ai-rec"]').click();
        await dlg(page).locator('[data-kdlg="go"]').click();
        await expect(report(page)).toBeVisible();
        await expect.poll(() => h.posts.map(p => p.path)).toEqual(['health']);
        expect(h.posts[0].body).toEqual({ ai: RECOMMENDED, scope: { kind: 'tree' } });
        await expect(report(page).locator('.kst-sub')).toContainText(`built-in + AI (${RECOMMENDED.join(', ')})`);
        await expect(findings(page).locator('.kst-run[data-run="queued"]')).toContainText('AI check waiting in the research queue (2 tasks before it)');
        await expect(findings(page).locator('.kst-run[data-run="queued"] .kst-run-meta')).toHaveText('starts after the current task');

        // Spec 184 K0.9: the choice again while it waits: no second AI check of the scope, its report a click away.
        await page.evaluate(() => window.Strom.UI.openTreeHealthDialog());
        const ai = dlg(page).locator('[data-kdlg-sec="ai"]');
        await expect(ai.locator('.kst-busy')).toHaveText(/^An AI check of the whole tree is already running \(since \d{1,2}:42( [AP]M)?\)\.$/);
        await expect(ai.locator('input[type="checkbox"]:checked')).toHaveCount(RECOMMENDED.length);
        await expect(ai.locator('input[type="checkbox"]:not([disabled])')).toHaveCount(0);
        await expect(ai.locator('.kst-ck.is-off')).toHaveCount(11);
        await expect(ai.locator('.kst-sec-links')).toHaveCount(0);
        await expect(dlg(page).locator('.kst-est')).toHaveText('Only the built-in checks can be recalculated now.');
        await expect(dlg(page).locator('.buttons button')).toHaveText(['Cancel', 'Create report', 'AI check already waiting · open']);
        await dlg(page).locator('[data-kdlg="open-run"]').click();
        await expect(dlg(page)).toHaveCount(0);
        await expect(findings(page).locator('.kst-run[data-run="queued"]')).toBeVisible();
        expect(h.posts.map(p => p.path)).toEqual(['health']);
        // The research works on it: the status says how far.
        const running = { ...h.runs[0], state: 'running', done: 3, total: 7, findings: 2 };
        h.runs[0] = running;
        b.health = { rev: 'r9', last: running, left: 75 };
        await expect(findings(page).locator('.kst-run[data-run="running"]')).toContainText('AI check running · 3 of 7 checks done', { timeout: 8000 });
        await expect(findings(page).locator('.kst-run-meta')).toHaveText('about 1 h 15 min left · 2 findings so far');
        await expect(findings(page).locator('.kst-run [role="progressbar"]')).toHaveAttribute('aria-valuenow', '3');
        await findings(page).locator('[data-kai="stop"]').click();
        await expect.poll(() => h.posts.map(p => p.path)).toEqual(['health', 'health/stop']);
        expect(h.posts[1].body).toEqual({ id: 'C0003' });
        await expect(findings(page).locator('.kst-run[data-run="stopped"]')).toContainText('Stopped');

        // K0.7: the next choice opens with nothing ticked; "As last time" ticks the pick last started.
        await page.evaluate(() => window.Strom.UI.openTreeHealthDialog());
        await expect(dlg(page).locator('[data-kdlg-sec="ai"] input[type="checkbox"]:checked')).toHaveCount(0);
        await expect(dlg(page).locator('[data-kdlg="ai-last"]')).toHaveText('As last time (7 AI checks)');
        await dlg(page).locator('[data-kdlg="ai-last"]').click();
        for (const c of RECOMMENDED) await expect(dlg(page).locator(`[data-kdlg-ai="${c}"]`)).toBeChecked();
    });

    test('an answer later than 8 s: being set up meanwhile, then the run, never an error', async ({ page }) => {
        test.slow();
        const b = await followManaged(page, { features: AI_FEATURES, fastReconnect: true, health: { rev: 'r1' } });
        const h: HealthBridge = { posts: [], runs: [], findings: {}, delayMs: 9500 };
        await routeHealth(page, b, h);
        await page.evaluate(() => window.Strom.UI.openTreeHealthDialog());
        await dlg(page).locator('[data-kdlg="ai-rec"]').click();
        await dlg(page).locator('[data-kdlg="go"]').click();
        // At once after the click.
        await expect(findings(page).locator('.kst-run[data-run="asking"]')).toHaveText('AI check being set up…');
        await page.waitForTimeout(8500);
        await expect(findings(page).locator('.kst-run-err')).toHaveCount(0);
        await expect(findings(page)).not.toContainText('need the research running');
        await expect(findings(page).locator('.kst-run[data-run="queued"]')).toBeVisible({ timeout: 8000 });
        await expect(findings(page).locator('.kst-run-err')).toHaveCount(0);
        expect(h.posts.map(p => p.path)).toEqual(['health']);
        await expect(report(page).locator('.kst-sub')).toContainText(`built-in + AI (${RECOMMENDED.join(', ')})`);
    });

    test('a research busy with other work (503 research.busy): asked again after its retry, being set up meanwhile, never "did not answer in time" (1216)', async ({ page }) => {
        const b = await followManaged(page, { features: AI_FEATURES, fastReconnect: true, health: { rev: 'r1' } });
        const h: HealthBridge = { posts: [], runs: [], findings: {}, busy: 2 };
        await routeHealth(page, b, h);
        await page.evaluate(() => window.Strom.UI.openTreeHealthDialog());
        await dlg(page).locator('[data-kdlg="ai-rec"]').click();
        await dlg(page).locator('[data-kdlg="go"]').click();
        await expect(findings(page).locator('.kst-run[data-run="asking"]')).toHaveText('AI check being set up…');
        await expect(findings(page).locator('.kst-run[data-run="queued"]')).toBeVisible({ timeout: 8000 });
        await expect(findings(page).locator('.kst-run-err')).toHaveCount(0);
        await expect(findings(page)).not.toContainText('did not answer in time');
        expect(h.posts.map(p => p.path)).toEqual(['health', 'health', 'health']);
        await expect(report(page).locator('.kst-sub')).toContainText(`built-in + AI (${RECOMMENDED.join(', ')})`);
    });

    test('busy each time: said with Try again, which asks the same checks without the choice (1216)', async ({ page }) => {
        const b = await followManaged(page, { features: AI_FEATURES, fastReconnect: true, health: { rev: 'r1' } });
        const h: HealthBridge = { posts: [], runs: [], findings: {}, busy: 4 };
        await routeHealth(page, b, h);
        await page.evaluate(() => window.Strom.UI.openTreeHealthDialog());
        await dlg(page).locator('[data-kdlg="ai-rec"]').click();
        await dlg(page).locator('[data-kdlg="go"]').click();
        const line = findings(page).locator('.kst-run[data-run="busy"]');
        await expect(line).toContainText('The research is busy with other work right now; the AI check was not set up.', { timeout: 8000 });
        await expect(findings(page)).not.toContainText('did not answer in time');
        expect(h.posts.map(p => p.path)).toEqual(['health', 'health', 'health', 'health']);
        await expect(report(page).locator('.kst-sub')).not.toContainText('+ AI');
        // The list of reports says the same: built-in only (1216, verification of the busy package).
        await expect(page.locator('.kst-reps-list')).toContainText('built-in');
        await expect(page.locator('.kst-reps-list')).not.toContainText(/\+ \d+ AI/);
        // Try again: the same checks asked once more, the choice not opened again.
        await line.locator('[data-kai="busy-retry"]').click();
        await expect(findings(page).locator('.kst-run[data-run="queued"]')).toBeVisible({ timeout: 8000 });
        await expect(dlg(page)).toHaveCount(0);
        expect(h.posts).toHaveLength(5);
        expect(h.posts[4].body.ai).toEqual(h.posts[0].body.ai);
        await expect(report(page).locator('.kst-sub')).toContainText(`built-in + AI (${RECOMMENDED.join(', ')})`);
        await expect(page.locator('.kst-reps-list')).toContainText(`built-in + ${RECOMMENDED.length} AI`);
    });

    test('the findings: accept and undo one, a group accepted with Undo, dismissed; the done toast', async ({ page }) => {
        const done = runInfo('C0002', 'done', { findings: 3, counts: { new: 3, accepted: 0, dismissed: 0 } });
        const b = await followManaged(page, { features: AI_FEATURES, fastReconnect: true, health: { rev: 'r1', last: { ...done, state: 'running', done: 6, total: 7 } } });
        const h: HealthBridge = {
            posts: [], runs: [done],
            findings: { C0002: [finding('A-000000a1'), finding('A-000000a2', { severity: 'error' }), finding('H-000000b1', { suggestOnly: true })] },
        };
        await routeHealth(page, b, h);
        // The run finishes: one toast with the report a click away.
        b.health = { rev: 'r2', last: done };
        const doneToast = page.locator('.toast', { hasText: 'Tree check finished: 3 findings' });
        await expect(doneToast).toBeVisible({ timeout: 8000 });
        await expect(doneToast.getByRole('button', { name: 'Open the report' })).toBeVisible();
        // Read and closed (the next message waits until the one being read goes).
        await doneToast.getByRole('button', { name: 'Close' }).click();
        await expect(doneToast).toHaveCount(0);

        await page.evaluate(() => window.Strom.UI.openTreeHealthDialog());
        await dlg(page).locator('[data-kdlg="go"]').click();
        const sec = findings(page);
        await expect(sec.locator('.kst-fd')).toHaveCount(3);
        // A report started without AI follows the newest finished AI run of its scope: the subtitle says that run's
        // letters, not "built-in" alone (as do its findings and its order of the steps).
        await expect(report(page).locator('.kst-sub')).toContainText(`built-in + AI (${RECOMMENDED.join(', ')})`);
        await expect(sec.locator('.kst-grp')).toHaveCount(2);
        await expect(sec.locator('.kst-grp[data-type="A"] .kst-grp-h')).toContainText('Stories and notes');
        const a1 = sec.locator('[data-finding="A-000000a1"]');
        await expect(a1.locator('.kst-fd-what')).toContainText('Finding A-000000a1');
        await expect(a1.locator('.kst-name')).toContainText('Jan');
        await expect(a1.locator('.kst-fd-fix')).toContainText('Fix A-000000a1');
        await expect(sec.locator('[data-finding="H-000000b1"] .tov-chip')).toHaveText('suggestion only');
        // The evidence: the record and the quote, open on a click.
        await expect(a1.locator('.kst-proof')).toBeHidden();
        await a1.locator('[data-kai="proof"]').click();
        await expect(a1.locator('.kst-proof q')).toHaveText('baptised 1871');
        // No research mark on the decisions (the bridge, no agent).
        await expect(a1.locator('.kst-fd-acts .research-ai-badge, .kst-fd-acts .research-open-mark')).toHaveCount(0);

        // What Accept makes elsewhere (spec 184 §7), said under the decisions.
        await expect(a1.locator('.kst-fd-acts .kst-effect')).toHaveText('Adds a task to the research queue.');
        // A research without `audit.acceptNext` (1217): no choice of where the task goes, nothing more sent.
        await expect(sec.locator('.kst-ai-queue')).toHaveCount(0);
        await a1.locator('[data-do="accept"]').click();
        await expect.poll(() => h.posts.at(-1)?.path).toBe('audit/A-000000a1');
        expect(h.posts.at(-1)!.body).toEqual({ do: 'accept', expect: 'r2' });
        await sec.locator('[data-kai="filter"][data-filter="all"]').click();
        await expect(sec.locator('[data-finding="A-000000a1"] .kst-fd-state .tov-chip')).toHaveText('Accepted · task T0501 in the queue ›');
        await expect(sec.locator('[data-finding="A-000000a1"] .kst-fd-task')).toHaveText('task T0501 in the queue ›');
        // One chip as Dismissed has it (the design): its task part is the link (verification 1128, finding 3).
        const look = (l: Locator) => l.evaluate(e => { const c = getComputedStyle(e); return `${c.fontSize} ${c.borderTopWidth} ${c.borderTopStyle} ${c.backgroundColor}`; });
        const acceptedLook = await look(sec.locator('[data-finding="A-000000a1"] .kst-fd-state .tov-chip'));
        expect(acceptedLook).toMatch(/^12\.5px 1px solid /);
        await sec.locator('[data-finding="A-000000a1"] [data-do="undo"]').click();
        await expect(sec.locator('[data-finding="A-000000a1"]')).toHaveAttribute('data-state', 'new');

        // A group: asked first, then a toast with Undo.
        await sec.locator('[data-kai="filter"][data-filter="new"]').click();
        await sec.locator('.kst-grp[data-type="A"] [data-kai="bulk"][data-do="accept"]').click();
        await expect(page.locator('#confirmation-modal')).toBeVisible();
        await expect(page.locator('#confirm-title')).toHaveText('Accept 2 findings in A Stories and notes?');
        await page.locator('#confirm-buttons button', { hasText: 'Accept all (2)' }).click();
        await expect.poll(() => h.posts.at(-1)?.path).toBe('audit');
        expect(h.posts.at(-1)!.body).toMatchObject({ ids: ['A-000000a1', 'A-000000a2'], do: 'accept' });
        await expect(sec.locator('.kst-grp[data-type="A"]')).toHaveCount(0);
        const toast = page.locator('.toast', { hasText: '2 findings accepted' });
        await expect(toast).toBeVisible();
        await toast.getByRole('button', { name: 'Undo' }).click();
        await expect.poll(() => h.posts.at(-1)?.body).toMatchObject({ ids: ['A-000000a1', 'A-000000a2'], do: 'undo' });
        await expect(sec.locator('.kst-grp[data-type="A"] .kst-fd')).toHaveCount(2);

        await sec.locator('[data-finding="H-000000b1"] [data-do="dismiss"]').click();
        await expect.poll(() => h.posts.at(-1)?.path).toBe('audit/H-000000b1');
        await sec.locator('[data-kai="filter"][data-filter="dismissed"]').click();
        await expect(sec.locator('[data-finding="H-000000b1"] .kst-fd-state')).toContainText('It will not be reported again.');
        expect(await look(sec.locator('[data-finding="H-000000b1"] .kst-fd-state .tov-chip'))).toBe(acceptedLook);
    });

    // 1217: Accept (one or a group) asks the tasks next in the research's queue (`queue: "next"`, feature
    // `audit.acceptNext`); "In the queue" sends nothing more (as before); the last choice is kept in this browser.
    test('accepted findings: next in the queue by default, the choice kept, an undo without it', async ({ page }) => {
        const done = runInfo('C0002', 'done', { findings: 3, counts: { new: 3, accepted: 0, dismissed: 0 } });
        const b = await followManaged(page, { features: [...AI_FEATURES, 'audit.acceptNext'], health: { rev: 'r1', last: done } });
        const h: HealthBridge = {
            posts: [], runs: [done],
            findings: { C0002: [finding('A-000000a1'), finding('A-000000a2'), finding('A-000000a3')] },
        };
        await routeHealth(page, b, h);
        await page.evaluate(() => window.Strom.UI.openTreeHealthDialog());
        await dlg(page).locator('[data-kdlg="go"]').click();
        const sec = findings(page);
        await expect(sec.locator('.kst-fd')).toHaveCount(3);
        const choice = sec.locator('.kst-ai-queue');
        await expect(choice).toContainText('Task of an accepted finding:');
        await expect(choice.locator('[data-queue="next"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(choice.locator('[data-queue="queue"]')).toHaveAttribute('aria-pressed', 'false');
        const a1 = sec.locator('[data-finding="A-000000a1"]');
        await expect(a1.locator('.kst-effect')).toHaveText('Adds a task to the research queue as the next one.');
        await a1.locator('[data-do="accept"]').click();
        await expect.poll(() => h.posts.at(-1)?.path).toBe('audit/A-000000a1');
        expect(h.posts.at(-1)!.body).toEqual({ do: 'accept', expect: expect.any(String), queue: 'next' });
        // Undo is never sent with it.
        await sec.locator('[data-kai="filter"][data-filter="all"]').click();
        await sec.locator('[data-finding="A-000000a1"] [data-do="undo"]').click();
        await expect.poll(() => h.posts.at(-1)?.body).toMatchObject({ do: 'undo' });
        expect(h.posts.at(-1)!.body).not.toHaveProperty('queue');

        // In the queue: Accept all sends no queue, the confirmation says plainly where the tasks go.
        await sec.locator('[data-kai="filter"][data-filter="new"]').click();
        await sec.locator('.kst-ai-queue [data-queue="queue"]').click();
        await expect(sec.locator('.kst-ai-queue [data-queue="queue"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(sec.locator('[data-finding="A-000000a2"] .kst-effect')).toHaveText('Adds a task to the research queue.');
        expect(await page.evaluate(() => localStorage.getItem('strom.health.acceptQueue'))).toBe('queue');
        await sec.locator('.kst-grp[data-type="A"] [data-kai="bulk"][data-do="accept"]').click();
        await expect(page.locator('#confirm-message')).toContainText('Each accepted finding adds a task to the research queue. Nothing');
        await page.locator('#confirm-buttons button', { hasText: 'Accept all (3)' }).click();
        await expect.poll(() => h.posts.at(-1)?.path).toBe('audit');
        expect(h.posts.at(-1)!.body).toEqual({ ids: ['A-000000a1', 'A-000000a2', 'A-000000a3'], do: 'accept', expect: expect.any(String) });
        await page.locator('.toast', { hasText: '3 findings accepted' }).getByRole('button', { name: 'Undo' }).click();
        await expect.poll(() => h.posts.at(-1)?.body).toMatchObject({ do: 'undo' });

        // Next again: Accept all in the order of the findings, all asked next.
        await sec.locator('.kst-ai-queue [data-queue="next"]').click();
        await sec.locator('.kst-grp[data-type="A"] [data-kai="bulk"][data-do="accept"]').click();
        await expect(page.locator('#confirm-message')).toContainText('as the next one');
        await page.locator('#confirm-buttons button', { hasText: 'Accept all (3)' }).click();
        await expect.poll(() => h.posts.at(-1)?.body).toMatchObject({ do: 'accept', queue: 'next' });
        expect(h.posts.at(-1)!.body).toMatchObject({ ids: ['A-000000a1', 'A-000000a2', 'A-000000a3'] });
        expect(await page.evaluate(() => localStorage.getItem('strom.health.acceptQueue'))).toBe('next');
    });

    // ZADANI_DEV 091 D3 (1129-app-drobnosti-pred-prod): the accepted chip's task opened the Queue with the caret in
    // its search, but the search stayed empty; it searches that task now.
    test('the accepted finding\'s task: the Queue searched for it', async ({ page }) => {
        const done = runInfo('C0002', 'done', { findings: 1, counts: { new: 0, accepted: 1, dismissed: 0 } });
        const queue = [
            { id: 'T0500', text: 'Matriky Smrkov', state: 'next', research: 'G0001' },
            { id: 'T0501', text: 'Fix A-000000a1', state: 'next', research: 'G0001' },
        ];
        const b = await followManaged(page, {
            features: [...AI_FEATURES, 'queue.page', 'queue.search'], queue, paged: true, health: { rev: 'r1', last: done },
        });
        const h: HealthBridge = { posts: [], runs: [done], findings: { C0002: [finding('A-000000a1', { state: 'accepted', task: 'T0501' })] } };
        await routeHealth(page, b, h);
        await page.evaluate(() => window.Strom.UI.openTreeHealthDialog());
        await dlg(page).locator('[data-kdlg="go"]').click();
        const sec = findings(page);
        await sec.locator('[data-kai="filter"][data-filter="all"]').click();
        await sec.locator('[data-finding="A-000000a1"] .kst-fd-task').click();
        const input = page.locator('#research-overview .research-overview__queue-search-input');
        await expect(input).toHaveValue('T0501');
        await expect(input).toBeFocused();
        await expect.poll(() => b.queueReads.filter(q => q.includes('q='))).toEqual(['count=50&q=T0501']);
    });

    test('an older research: the AI part greyed with the update; no findings asked', async ({ page }) => {
        const b = await followManaged(page, { features: ['health'] });
        const h: HealthBridge = { posts: [], runs: [], findings: {} };
        await routeHealth(page, b, h);
        await page.evaluate(() => window.Strom.UI.openTreeHealthDialog());
        await expect(dlg(page).locator('[data-kdlg-sec="ai"] .kst-ck')).toHaveCount(0);
        await expect(dlg(page).locator('[data-kdlg-sec="ai"]')).toContainText('cannot run AI checks yet');
        await expect(dlg(page).locator('[data-kdlg="go"]')).toHaveText('Create report');
        await dlg(page).locator('[data-kdlg="go"]').click();
        await expect(findings(page)).toContainText('This version of the research cannot run AI checks.');
        expect(h.posts).toEqual([]);
    });
});

/** Spec 184 §9: when the AI check starts – Now beside the research at work, or after the current task. */
test.describe('tree check: when the AI check starts', () => {
    const WHEN_FEATURES = [...AI_FEATURES, 'work.tasks', 'run.lines'];
    const runAt = (id: string, task: string) => ({ id, line: 'G0001', way: 'up', since: '2026-11-28T10:30:00Z', state: 'working', task });
    const when = (page: Page): Locator => dlg(page).locator('[data-kdlg-sec="when"]');

    test.beforeEach(async ({ page }) => {
        await page.clock.setFixedTime(new Date('2026-11-28T10:42:00'));
    });

    test('Now by default: two agents said, Start check with the terminal mark, the task taken up in the terminal', async ({ page }) => {
        const b = await followManaged(page, {
            features: WHEN_FEATURES, links: ['work'], fastReconnect: true, health: { rev: 'r1' },
            runs: [runAt('run-a1', 'T0101')], limits: { maxRuns: 3, cap: 5 },
        });
        const h: HealthBridge = { posts: [], runs: [], findings: {} };
        await routeHealth(page, b, h);
        await page.evaluate(() => window.Strom.UI.openTreeHealthDialog());
        // Only with an AI check ticked.
        await expect(when(page)).toHaveCount(0);
        await dlg(page).locator('[data-kdlg="ai-rec"]').click();
        await expect(when(page).locator('.kst-sec-t')).toHaveText('Starts');
        await expect(when(page).locator('[data-when="now"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(when(page).locator('[data-when="now"] .kst-when-long')).toHaveText('Now (alongside the running research)');
        await expect(when(page).locator('.kst-when-t')).toHaveText('A second agent runs alongside the research; both use the same subscription. '
            + 'The research terminal opens and the agent starts at once.');
        const go = dlg(page).locator('[data-kdlg="go"]');
        await expect(go.locator('.research-ai-badge')).toHaveCount(1);
        await expect(go.locator('.research-open-mark')).toHaveCount(1);
        // After: through the bridge, the AI badge alone, the queue said.
        await when(page).locator('[data-when="after"]').click();
        await expect(when(page).locator('.kst-when-t')).toHaveText('Starts after the current task (1 task ahead). Creates a task in the research queue.');
        await expect(go.locator('.research-open-mark')).toHaveCount(0);
        await when(page).locator('[data-when="now"]').click();
        await go.click();
        await expect.poll(() => h.posts.map(p => p.path)).toEqual(['health']);
        await expect.poll(() => launchedLinks(page)).toEqual([expect.stringMatching(/^strom-research:\/\/work\?tree=[0-9a-f-]+&do=tasks&task=T0400$/)]);
        await expect(findings(page).locator('.kst-run[data-run="queued"] .kst-run-t')).toHaveText('AI check running in the research terminal · 0 of 7 checks done');
    });

    test('the most runs at work: Now off with its sentence, after the current task chosen', async ({ page }) => {
        const b = await followManaged(page, {
            features: WHEN_FEATURES, links: ['work'], health: { rev: 'r1' },
            runs: [runAt('run-a1', 'T0101'), runAt('run-a2', 'T0102'), runAt('run-a3', 'T0103')], limits: { maxRuns: 3, cap: 5 },
        });
        await routeHealth(page, b, { posts: [], runs: [], findings: {} });
        await page.evaluate(() => window.Strom.UI.openTreeHealthDialog());
        await dlg(page).locator('[data-kdlg="ai-rec"]').click();
        await expect(when(page).locator('[data-when="now"]')).toHaveAttribute('aria-disabled', 'true');
        await expect(when(page).locator('[data-when="after"]')).toHaveAttribute('aria-pressed', 'true');
        // 184 C1: one sentence, the wait in its brackets ("starts after the current task" said once).
        await expect(when(page).locator('.kst-when-t')).toHaveText(/^3 agents are already running \(at most 3\)\. The check starts after the current task \(3 tasks ahead(, in about \d+ min)?\)\.$/);
        await when(page).locator('[data-when="now"]').click({ force: true });
        await expect(when(page).locator('[data-when="after"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(dlg(page).locator('[data-kdlg="go"] .research-open-mark')).toHaveCount(0);
    });

    test('an idle research: no choice, it starts right away in the terminal', async ({ page }) => {
        const b = await followManaged(page, {
            features: WHEN_FEATURES, links: ['work'], health: { rev: 'r1' }, working: [], runs: [], limits: { maxRuns: 3, cap: 5 },
        });
        await routeHealth(page, b, { posts: [], runs: [], findings: {} });
        await page.evaluate(() => window.Strom.UI.openTreeHealthDialog());
        await dlg(page).locator('[data-kdlg="ai-rec"]').click();
        await expect(dlg(page).locator('.kst-est')).toContainText('7 AI checks');
        await expect(when(page)).toHaveCount(0);
        await expect(dlg(page).locator('.kst-est')).toContainText('The research is idle: the check starts right away in the research terminal.');
        await expect(dlg(page).locator('[data-kdlg="go"] .research-open-mark')).toHaveCount(1);
    });
});
