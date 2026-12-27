import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { test, expect, Page } from '@playwright/test';
import { fakeBridge, openResearch, pairHere, poll, BRIDGE, FakeBridge, UUID } from './research-bridge.js';
import { handoverFake } from '../src/__tests__/helpers/handover-fake';

/**
 * A task handed over (spec 201 A0), before it has any screen: the app with a research that can do it looks as with one
 * that cannot, and the requests of src/task-handover-bridge.ts — put into the page by the test, no screen calls them
 * yet — read the fake bridge and act through the page's real pairing, never straight.
 */

const samples = (): Record<string, unknown> & { features: string[] } =>
    JSON.parse(readFileSync(new URL('../src/__tests__/fixtures/task-handover.json', import.meta.url), 'utf8'));

async function setup(page: Page, can: boolean): Promise<FakeBridge> {
    const s = samples();
    const b = await fakeBridge(page, {
        features: ['status.parts', 'decide.here', ...(can ? s.features : [])],
        links: ['send', 'open', 'live', 'app', 'setup', 'book'],
        handover: handoverFake(s),
    });
    await openResearch(page);
    await poll(page);
    return b;
}

async function client(page: Page): Promise<void> {
    const out = await build({
        entryPoints: [fileURLToPath(new URL('../src/task-handover-bridge.ts', import.meta.url))],
        bundle: true, format: 'iife', globalName: 'Handover', write: false, logLevel: 'silent',
    });
    await page.evaluate(code => { (0, eval)(`${code};globalThis.Handover = Handover`); }, out.outputFiles[0]!.text);
}

test.describe('A task handed over: the bridge without a screen', () => {
    test.use({ locale: 'en-US', viewport: { width: 1280, height: 900 } });

    test('nothing visible changes and nothing of it is asked for by itself', async ({ page, browser }) => {
        const b = await setup(page, true);
        const other = await browser.newPage({ locale: 'en-US', viewport: { width: 1280, height: 900 } });
        await setup(other, false);
        const look = async (p: Page): Promise<string> => {
            await p.evaluate(() => window.Strom.UI.openResearchOverview());
            await expect(p.locator('#research-overview')).toBeVisible();
            // Drawn again after the first answers of the bridge: the text once it stays.
            let last = '';
            await expect.poll(async () => { const now = await p.locator('#research-overview').innerText(); const same = now === last; last = now; return same && now !== ''; }, { intervals: [300] }).toBe(true);
            return last;
        };
        expect(await look(page)).toBe(await look(other));
        expect(b.handover!.asked).toEqual([]);
        await other.close();
    });

    test('a read answers; an action goes sealed through the pairing only, the same one again is done once', async ({ page }) => {
        const b = await setup(page, true);
        await client(page);
        const run = (fn: string): Promise<unknown> => page.evaluate(code => (0, eval)(`(async () => { const H = globalThis.Handover; return ${code}; })()`), fn);
        const here = JSON.stringify({ mode: 'here', base: BRIDGE, researchId: UUID });
        const accept = `await H.postHandover(${here}, 'accept', '0e2f8c1a-1111-4222-8333-444455556666', { file: ${JSON.stringify((samples().file as { file: string }).file)}, base: 'c81f02d9', take: ['c3e18a5f7d02'] })`;

        expect(await run(`await H.readHandoverPreview('${BRIDGE}', { tasks: ['T0042'], to: 'person', seq: 3 })`)).toMatchObject({ ok: true, value: { seq: 3, can: true, bytes: 11534336 } });
        // Not paired: nothing leaves.
        expect(await run(accept)).toMatchObject({ ok: false, refused: { code: 'unpaired' } });
        expect(b.handover!.asked.map(a => a.route)).toEqual(['GET handover/preview']);

        await pairHere(page);
        expect(await run(accept)).toMatchObject({ ok: true, value: { result: '51aa7c3e-08d2-4f6b-9b17-e4c0a2d85f63', undo: true } });
        expect(await run(accept)).toMatchObject({ ok: true, value: { result: '51aa7c3e-08d2-4f6b-9b17-e4c0a2d85f63' } });
        expect(b.handover!.done.map(d => d.action)).toEqual(['accept']);
        expect(b.handover!.asked.filter(a => a.route.startsWith('POST')).every(a => a.sealed)).toBe(true);
    });
});
