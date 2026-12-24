import { test, expect, Page } from '@playwright/test';
import { RUN_FEATURES, RUNS_GED, followRuns } from './live-runs-bridge';
import type { ManagedBridge } from './live-directions-bridge';
import { readAccepts } from './research-bridge.js';
import { gw, paired, scene, startScene, stopScene, writes as writtenByDevice } from './device-decide';

/**
 * The second reader of images (spec 193). The setting in Research for this tree (K1.1, K1.3, K1.7): the group is
 * there only with `settings.secondReader`; the first turning on writes nothing until an agent is chosen; each
 * change is written at once, a refused one goes back with its sentence, a busy research is asked again; a reader
 * that cannot read now says why. Who read an image (K3.2): under a source's transcript, under its excerpts and in
 * the materials' viewer, asked of the bridge only with `readings.who`, never kept in the tree. Invented data only.
 */

const agent = (id: string, name: string, more: Record<string, unknown> = {}) => ({
    id, name, ready: true, models: [{ id: 'one', name: `${name} One` }, { id: '', name: '' }], efforts: ['low', 'high'], default: { model: 'one', effort: 'high' }, ...more,
});
const CLAUDE = { agent: 'claude', model: 'one', effort: 'high' };
const CODEX = { agent: 'codex', model: 'one', effort: 'high' };
const acceptsOf = (agents: unknown[]) => ({ read: readAccepts({ choices: { agents, default: agents.length > 1 ? [CLAUDE, CODEX] : [CLAUDE] } }) });
const TWO = [agent('claude', 'Claude Code'), agent('codex', 'Codex')];
const FEATURES = [...RUN_FEATURES, 'read.now', 'read.choose', 'settings.secondReader', 'readings.who'];

type Sr = Record<string, unknown>;
const follow = (page: Page, o: { sr?: Sr; agents?: unknown[]; features?: string[]; size?: { width: number; height: number }; more?: Parameters<typeof followRuns>[1] } = {}): Promise<ManagedBridge> =>
    followRuns(page, {
        features: o.features ?? FEATURES, accepts: acceptsOf(o.agents ?? TWO),
        work: { gate: null, minutes: 0, confirm: 'ask', secondReader: { mode: 'off', first: CLAUDE, from: 'computer', ...o.sr } },
        ...(o.size ? { size: o.size } : {}), ...o.more,
    });
const group = (page: Page) => page.locator('#research-second');
const mode = (page: Page, m: string) => page.locator(`#research-second-mode-${m}`);
/** The radio itself is only for the keyboard: a click is on its row. */
const pickMode = (page: Page, m: string) => page.locator('.research-second__opt', { has: mode(page, m) }).click();
const agentSel = (page: Page) => page.locator('#research-second-agent');
const note = (page: Page) => group(page).locator('.research-tree-choice__note');
const writes = (b: ManagedBridge) => b.writes.filter(w => w.path === 'settings/second-reader').map(w => w.body);
const refusal = (page: Page) => group(page).locator('[role="alert"]');
async function open(page: Page): Promise<void> {
    await page.evaluate(() => window.Strom.UI.showResearchTreeSettings(window.Strom.TreeManager.getActiveTreeId()!));
    await expect(page.locator('#research-tree-settings-modal dl.research-tree-agent').first()).toBeVisible();
}

test.describe('Second reader of images: the setting (spec 193 §1–§3)', () => {
    test('an older research: no group, nothing written', async ({ page }) => {
        const b = await follow(page, { features: RUN_FEATURES });
        await open(page);
        await expect(group(page)).toHaveCount(0);
        await expect(page.locator('#research-second-host')).toBeHidden();
        expect(writes(b)).toEqual([]);
    });

    test('the first turning on waits for an agent, then each change is written at once; off by the keyboard', async ({ page }) => {
        const b = await follow(page, { sr: { verify: 'mode' } });
        await open(page);
        await expect(mode(page, 'off')).toBeChecked();
        await pickMode(page, 'smart');
        await expect(group(page).locator('.research-second__wait')).toBeVisible();
        expect(writes(b)).toEqual([]);

        await agentSel(page).selectOption('codex');
        await expect.poll(() => writes(b)).toEqual([{ mode: 'smart', agent: 'codex', for: 'all' }]);
        await expect(page.locator('#research-second-model')).toHaveValue('one');
        await expect(mode(page, 'smart')).toBeChecked();
        await expect(group(page).locator('.research-second__wait')).toHaveCount(0);

        await page.locator('#research-second-effort').selectOption('low');
        await expect.poll(() => writes(b).at(-1)).toEqual({ agent: 'codex', effort: 'low', for: 'all' });
        await expect(page.locator('#research-second-verify')).toBeEnabled();
        await page.locator('#research-second-verify').check();
        await expect.poll(() => writes(b).at(-1)).toEqual({ verify: 'always', for: 'all' });
        await expect(page.locator('#research-second-verify')).toBeChecked();
        await page.locator('#research-second-scope').check();
        await expect.poll(() => writes(b).at(-1)).toEqual({ mode: 'smart', for: 'tree' });
        await expect(page.locator('#research-second-scope')).toBeChecked();
        await expect(group(page).locator('[aria-busy="true"]')).toHaveCount(0);

        await mode(page, 'smart').focus();
        await page.keyboard.press('ArrowUp');
        await expect.poll(() => writes(b).at(-1)).toEqual({ mode: 'off', for: 'tree' });
        await expect(mode(page, 'off')).toBeChecked();
        await expect(mode(page, 'off')).toBeFocused();
        expect(writes(b)).toHaveLength(5);
    });

    test('a write on its way is shown and locked; a busy research: the value back, Try again', async ({ page }) => {
        const b = await follow(page, { sr: { mode: 'smart', reader: CODEX } });
        await open(page);
        let release = (): void => {};
        const held = new Promise<void>(r => { release = r; });
        await page.route('**/settings/second-reader*', async route => {
            if (route.request().method() === 'POST') await held;
            await route.fallback();
        });
        b.replies.push({ status: 503, body: { error: 'research.busy' } });
        await pickMode(page, 'always');
        await expect(mode(page, 'always')).toBeChecked();
        await expect(mode(page, 'off')).toHaveAttribute('aria-disabled', 'true');
        release();
        await expect(refusal(page)).toBeVisible({ timeout: 15_000 });
        await expect(mode(page, 'smart')).toBeChecked();
        await group(page).getByRole('button', { name: 'Try again' }).click();
        await expect.poll(() => writes(b).at(-1)).toEqual({ mode: 'always', for: 'all' });
        await expect(mode(page, 'always')).toBeChecked();
        await expect(refusal(page)).toHaveCount(0);
    });

    test('an agent that cannot start is refused: back to the one before, the sentence under it', async ({ page }) => {
        const b = await follow(page, { sr: { mode: 'always', reader: CODEX } });
        await open(page);
        b.replies.push({ status: 409, body: { error: 'settings.second.ready', why: 'auth' } });
        await agentSel(page).selectOption('claude');
        await expect(refusal(page)).toHaveText('Claude Code cannot be chosen now: sign-in expired.');
        await expect(agentSel(page)).toHaveValue('codex');
    });

    for (const [why, text] of [
        ['limit', /^Codex cannot read now: limit reached.*The research goes on without the extra check for now\.$/],
        ['auth', /^Codex cannot read now: sign-in expired\..*Signing in is possible in the research\./],
        ['missing', /^Codex is not on this computer\./],
    ] as const) test(`the reader cannot read now: ${why}`, async ({ page }) => {
        await follow(page, { sr: { mode: 'smart', reader: CODEX, held: { why } }, agents: [TWO[0], agent('codex', 'Codex', { ready: false, why })] });
        await open(page);
        await expect(note(page)).toHaveText(text);
        await expect(agentSel(page)).toHaveValue('codex');
        await expect(mode(page, 'smart')).toBeChecked();
    });

    test('one agent alone is written with the mode; it says another would find more', async ({ page }) => {
        const b = await follow(page, { agents: [TWO[0]] });
        await open(page);
        await pickMode(page, 'always');
        await expect.poll(() => writes(b)).toEqual([{ mode: 'always', agent: 'claude', for: 'all' }]);
        await expect(note(page)).toHaveText('Only Claude Code is on this computer. Another agent would find more mistakes.');
        await expect(agentSel(page)).toHaveCount(0);
    });

    test('the bridge gone: the group rests with its last values', async ({ page }) => {
        const b = await follow(page, { sr: { mode: 'smart', reader: CODEX }, more: { fastReconnect: true } });
        // As the dialog's other rows: the state when it opens (a bridge gone says none).
        b.down = true;
        await page.evaluate(() => window.Strom.UI.pollResearchBridge());
        await open(page);
        await expect(agentSel(page)).toBeDisabled();
        await expect(agentSel(page)).toHaveValue('codex');
        await expect(mode(page, 'smart')).toBeChecked();
        await expect(mode(page, 'off')).toBeDisabled();
    });
});

const PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
/** The runs' tree with a source of `n` excerpts (each with its id) that Vojtěch's birth cites. */
const gedWith = (n: number): string => RUNS_GED
    .replace('2 DATE 1852', '2 DATE 1852\n2 SOUR @S0001@')
    .replace('0 TRLR', ['0 @S0001@ SOUR', '1 TITL Matrika narozených Dolní Lhota', '1 REFN S0001', '1 TEXT Vojtěch, syn Bedřicha', '1 _STROM_READ research',
        ...Array.from({ length: n }, (_, i) => ['1 OBJE', '2 FORM png', '2 _STROM_KIND excerpt', `2 _STROM_CLIP C${String(i + 1).padStart(4, '0')}`, `2 FILE ${PX}`]).flat(),
        '0 TRLR'].join('\n'));
const FIRST = { id: 'A1', at: '2026-12-20', kind: 'first', agent: 'claude', name: 'Claude Code', model: 'one', modelName: 'Claude Code One', effort: 'high' };
const BLIND = { id: 'A2', at: '2026-12-21T10:00:00Z', kind: 'blind', agent: 'codex', name: 'Codex', model: 'one', effort: 'high' };
const image = (n: number, readings: unknown[], more: Record<string, unknown> = {}) =>
    ({ media: `M${String(n).padStart(4, '0')}`, label: `image ${n}`, clips: [`C${String(n).padStart(4, '0')}`], readings, ...more });

async function view(page: Page): Promise<void> {
    await page.evaluate(() => {
        const s = Object.values(window.Strom.DataManager.getData().sources).find((s: any) => s.refn === 'S0001') as any;
        window.Strom.UI.showSourceViewer(s.id, null);
    });
    await expect(page.locator('#source-viewer-modal')).toBeVisible();
}
const who = (page: Page) => page.locator('#source-viewer-read-who');
const under = (page: Page) => page.locator('#source-viewer-body .viewer-excerpt-who');

test.describe('Who read the image (spec 193 §4, §5)', () => {
    test('a source of one image: the sentence and its details; an older research is not asked', async ({ page }) => {
        const more = { ged: gedWith(1), readers: { S0001: { images: [image(1, [FIRST, BLIND], { second: { state: 'agrees' } })] } } };
        const b = await follow(page, { more });
        await view(page);
        await expect(who(page).locator('p.viewer-read-who')).toContainText('Claude Code');
        await expect(who(page).locator('p.viewer-read-who')).toContainText('Codex');
        await expect(under(page)).toHaveCount(0);
        await who(page).locator('summary').click();
        await expect(who(page).locator('li')).toHaveCount(2);
        await expect(who(page).locator('li').first()).toContainText('20 Dec 2026');
        expect(b.readersAsked).toEqual(['S0001']);
        // Only in the page: neither the tree nor anything stored knows it.
        const kept = await page.evaluate(() => JSON.stringify(window.Strom.DataManager.getData()) + JSON.stringify({ ...localStorage }));
        expect(kept).not.toContain('"readings"');
        expect(kept).not.toContain('Claude Code One');
    });

    test('an archive says nothing of agents: only that the image was read and when', async ({ page }) => {
        const [first, blind] = [{ at: '2026-12-20', kind: 'first' }, { at: '2026-12-21', kind: 'blind' }];
        const b = await follow(page, { more: { ged: gedWith(2), readers: {
            S0001: { images: [image(1, [first, blind]), image(2, [first])] }, M0001: { images: [image(1, [first])] },
        } } });
        b.accepts = { mode: 'archive', sync: { auto: 'mirror' } };
        await page.evaluate(() => window.Strom.UI.pollResearchBridge());
        await expect.poll(() => page.evaluate(() => window.Strom.UI.isFollowingActiveResearch())).toBe(false);
        await view(page);
        await expect(under(page)).toHaveText(['Image 1 · Read on 20 Dec 2026, independently on 21 Dec 2026', 'Image 2 · Read on 20 Dec 2026']);
        await who(page).locator('summary').click();
        await expect(who(page).locator('li')).toHaveText(['Image 1 · read on 20 Dec 2026, independently on 21 Dec 2026', 'Image 2 · read on 20 Dec 2026']);
        await page.evaluate(() => {
            const dl = document.createElement('dl');
            dl.className = 'mv-fields';
            dl.dataset.readers = 'M0001';
            document.body.append(dl);
            (window.Strom.UI as unknown as { drawMaterialReaders(dl: HTMLElement, media: string): void }).drawMaterialReaders(dl, 'M0001');
        });
        await expect(page.locator('dl.mv-fields dd[data-read-who]')).toHaveText('20 Dec 2026');
        await expect(page.locator('dl.mv-fields dt')).toHaveText('Read');
    });

    test('an older research is not asked who read it', async ({ page }) => {
        const b = await follow(page, { features: RUN_FEATURES, more: { ged: gedWith(1), readers: { S0001: { images: [image(1, [FIRST])] } } } });
        await view(page);
        await expect(page.locator('#source-viewer-body')).toContainText('Vojtěch, syn Bedřicha');
        await expect(who(page)).toHaveCount(0);
        expect(b.readersAsked).toEqual([]);
    });

    test('24 images: the count, a line under each read excerpt, an image leads to its excerpt; nobody read one', async ({ page }) => {
        const images = Array.from({ length: 24 }, (_, i) => image(i + 1, i === 23 ? [] : i % 4 ? [FIRST] : [FIRST, BLIND],
            i % 4 || i === 23 ? {} : { second: { state: i ? 'differs' : 'agrees' } }));
        await follow(page, { more: { ged: gedWith(24), readers: { S0001: { images, more: true } } } });
        await view(page);
        await expect(who(page).locator('p.viewer-read-who')).toHaveText('24 images, 6 also read independently');
        await expect(under(page)).toHaveCount(23);
        await expect(under(page).first()).toContainText('Image 1 · ');
        await who(page).locator('summary').click();
        await expect(who(page).locator('li')).toHaveCount(25);
        await expect(who(page).locator('li').nth(23).locator('button')).toHaveCount(0);
        await who(page).locator('li').nth(19).locator('button').click();
        await expect(page.locator('#viewer-who-M0020')).toBeFocused();
        await expect(page.locator('#viewer-who-M0020')).toBeInViewport();
    });

    test('two images; read meanwhile: the bridge\'s event asks again and the open viewer says it', async ({ page }) => {
        const b = await follow(page, { more: { ged: gedWith(2), fastReconnect: true, readers: { S0001: { images: [image(1, [FIRST]), image(2, [])] } } } });
        await view(page);
        await expect(under(page)).toHaveCount(1);
        await who(page).locator('summary').click();
        b.readers!.S0001 = { images: [image(1, [FIRST]), image(2, [FIRST, BLIND], { second: { state: 'differs' } })] };
        b.events = [`event: read\ndata: ${JSON.stringify({ media: ['M0002'], sources: ['S0001'] })}\n\n`];
        await expect(under(page)).toHaveCount(2, { timeout: 20_000 });
        await expect(who(page).locator('details')).toHaveAttribute('open', '');
        await expect(who(page).locator('p.viewer-read-who')).toHaveText('2 images, 1 also read independently');
    });

    test('the research does not know who: nothing is drawn', async ({ page }) => {
        const b = await follow(page, { more: { ged: gedWith(1), readers: {} } });
        await view(page);
        await expect.poll(() => b.readersAsked).toEqual(['S0001']);
        await expect(who(page).locator('*')).toHaveCount(0);
    });

    // The materials' own files are I…; the field is for an image of the research (M…), drawn here into a panel's fields.
    test('the materials\' field "Read by" of an image of the research, before what follows', async ({ page }) => {
        const b = await follow(page, { more: { readers: { M0001: { images: [image(1, [FIRST, BLIND], { second: { state: 'agrees' } })] } } } });
        await page.evaluate(() => {
            const dl = document.createElement('dl');
            dl.className = 'mv-fields';
            dl.dataset.readers = 'M0001';
            dl.innerHTML = '<dt>Received</dt><dd>today</dd><dt data-readers-before>Tasks</dt><dd>none</dd>';
            document.body.append(dl);
            (window.Strom.UI as unknown as { drawMaterialReaders(dl: HTMLElement, media: string): void }).drawMaterialReaders(dl, 'M0001');
        });
        const dl = page.locator('dl.mv-fields');
        await expect(dl.locator('dd[data-read-who]')).toContainText('Claude Code');
        await expect(dl.locator('dd[data-read-who]')).toContainText('Codex');
        await expect(dl.locator('dt')).toHaveText(['Received', 'Read by', 'Tasks']);
        expect(b.readersAsked).toEqual(['M0001']);
    });
});

test.describe('Second reader of images: a paired phone (spec 193 §6)', () => {
    test.use({ hasTouch: true, isMobile: true });
    test.beforeEach(startScene);
    test.afterEach(stopScene);

    for (const [name, size] of [['upright', { width: 390, height: 780 }], ['held sideways', { width: 844, height: 390 }]] as const) {
        test(`${name}: turning on is the computer's, said beforehand; turning off alone is sent`, async ({ page }) => {
            const own = gw.onTunnel;
            const sr: Sr = { mode: 'smart', verify: 'mode', reader: CODEX, first: CLAUDE, from: 'computer' };
            gw.onTunnel = async (req, device) => {
                if (req.p === 'settings/second-reader') {
                    scene.writes.push(req);
                    sr.mode = 'off';
                    return { s: 200, body: { ok: true, secondReader: sr } };
                }
                const said = await own(req, device);
                if (req.p !== 'status' || !said) return said;
                const body = said.body as { features: string[]; accepts: object };
                return { ...said, body: { ...body, features: [...body.features, ...FEATURES], accepts: { ...body.accepts, ...acceptsOf(TWO) },
                    work: { gate: null, minutes: 0, confirm: 'ask', secondReader: sr } } };
            };
            await paired(page, { ...size, dark: name !== 'upright' });
            await open(page);
            const said = group(page).locator('.research-second__device');
            await expect(said).toBeVisible();
            const on = await said.textContent();
            await expect(mode(page, 'smart')).toBeChecked();
            await expect(mode(page, 'smart')).toBeDisabled();
            await expect(mode(page, 'always')).toBeDisabled();
            await expect(page.locator('#research-second-verify')).toBeDisabled();
            await expect(group(page).locator('select')).toHaveCount(0);
            await expect(group(page)).toContainText('Codex');
            for (const row of await group(page).locator('.research-second__opt').all()) {
                expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
            }
            expect(await group(page).evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);

            await pickMode(page, 'off');
            await expect.poll(writtenByDevice).toEqual(['settings/second-reader {"mode":"off"}']);
            await expect(mode(page, 'off')).toBeChecked();
            await expect(said).not.toHaveText(on!);
        });
    }
});
