import { test, expect } from '@playwright/test';
import { fakeBridge, fakeCensus, openResearch, poll } from './research-bridge.js';

/**
 * A write outside houses the research could not make (500 with a technical sentence and a path; 507, its disk full):
 * a setting of the research, the history of regions and places, the archives say the app's own words, no path and
 * nothing of unsent edits. A fake bridge with invented data.
 */

const PATH = 'no permission to use: /invented/research/settings.json';
const REFUSALS = [
    { status: 500, code: 'census.failed', said: 'The research could not record it.' },
    { status: 507, code: 'disk.full', said: 'Nothing was written: the disk of the research is full.' },
] as const;

for (const r of REFUSALS) {
    test(`${r.status}: the setting says it in the app's words, the switch as it was`, async ({ page }) => {
        const census = fakeCensus(false, 0);
        census.replies.push({ status: r.status, body: { error: PATH, text: PATH, code: r.code } });
        await openResearch(page);
        await fakeBridge(page, { features: ['census', 'seal.foreign', 'disk.full'], census, links: ['send', 'open', 'live', 'app', 'setup'] });
        await poll(page);
        await page.evaluate(() => window.Strom.UI.showResearchTreeSettings(window.Strom.TreeManager.getActiveTreeId()!));
        await page.locator('#research-census-host label').filter({ has: page.locator('#research-census-on') }).click();
        await expect(page.locator('#research-census-note')).toHaveText(r.said);
        await expect(page.locator('#research-census-on')).not.toBeChecked();
        await expect(page.locator('body')).not.toContainText('/invented/');
        await expect(page.locator('.modal-overlay').filter({ hasText: 'wait unsent' })).toHaveCount(0);
    });

    test(`${r.status}: the history, the archives and the other settings`, async ({ page }) => {
        await openResearch(page);
        await fakeBridge(page);
        await poll(page);
        const said = await page.evaluate(({ status, reason }) => {
            const ui = window.Strom.UI as unknown as Record<string, (r: unknown) => string | { text: string }>;
            // As the bridge's answer is typed: a disk full is held when the research names that refusal, else `full`.
            const as = status === 507 ? [{ code: 'held', held: { kind: 'disk', said: reason } }, { code: 'full' }] : [{ code: 'unknown' }];
            return ['historyDetailRefusedText', 'historyMapRefusedText', 'historyPlaceRefusalNote', 'processingRefusal', 'wholeRefusalText', 'archivesRefusalText',
                'placesRefusalText', 'waitingPlacesRefusalText']
                .flatMap(name => as.map(o => {
                    const t = ui[name]({ ok: false, status, reason: name === 'archivesRefusalText' && status >= 500 ? '' : reason, bridgeCode: '', ...o });
                    return `${name}: ${typeof t === 'string' ? t : t.text}`;
                }));
        }, { status: r.status, reason: PATH });
        expect(said.length).toBeGreaterThanOrEqual(8);
        for (const s of said) {
            // The places have their own sentence of a failure.
            const own = r.status !== 500 ? undefined : s.startsWith('placesRefusalText') ? 'places' : s.startsWith('waitingPlaces') ? 'waiting' : undefined;
            expect(s, s).not.toContain('/invented/');
            if (!own) expect(s.replace(/^\w+: /, ''), s).toBe(r.said);
        }
        // The kinds searched keep their own sentence of a failure.
        expect(await page.evaluate(({ status, reason }) => (window.Strom.UI as unknown as { historyKindsRefusalText(r: unknown): string })
            .historyKindsRefusalText({ ok: false, status, reason, bridgeCode: '', code: 'failed' }), { status: r.status, reason: PATH }))
            .toBe(r.status === 500 ? 'The choice of kinds could not be written. Nothing changed.' : r.said);
    });
}
