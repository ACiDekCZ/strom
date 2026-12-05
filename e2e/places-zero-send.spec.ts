import { test, expect } from '@playwright/test';
import { openResearch, researchGed, HEAD } from './research-bridge.js';

/**
 * Zero send (DEV mista-dohledani, D1–D4): the app's own bookkeeping of places —
 * who gave a location (picked from the map, by hand, the map, none from an older
 * build) and what the map did not find — is no change for the research. A tree
 * opened from a research, its places' locations as the research has them, then
 * that bookkeeping added: the research link still says nothing is unsent.
 * Invented places and people (the Brindak family).
 */

function person(id: string, first: string, place: string, map?: [string, string]): string[] {
    return [
        `0 @${id}@ INDI`, `1 NAME ${first} /Brindak/`, '1 SEX M', `1 REFN ${id}`, '2 TYPE strom-research',
        '1 BIRT', '2 DATE 1860', `2 PLAC ${place}`, ...(map ? ['3 MAP', `4 LATI ${map[0]}`, `4 LONG ${map[1]}`] : []),
    ];
}

const GED = researchGed(HEAD, [
    ...person('P0004', 'Zorbin', 'Lhota', ['N49.6', 'E15.4']),
    ...person('P0005', 'Quilla', 'Lhotov', ['N49.57', 'E15.36']),
    ...person('P0006', 'Yarek', 'Jinov', ['N50.3', 'E16.9']),
    ...person('P0007', 'Orvel', 'Lhotka'),
]);

test.describe('places: zero send', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('origins and what the map did not find make no change for the research', async ({ page }) => {
        await openResearch(page, { ged: GED });
        const state = () => page.evaluate(() => {
            const ui = window.Strom.UI as unknown as { currentResearchSyncState(): { kind: string } };
            return ui.currentResearchSyncState().kind;
        });
        const unsent = ['unsent', 'unsentBridgeDown', 'unsentAndNewer', 'autoBridgeDown', 'notTaken'];
        const before = await state();
        expect(unsent).not.toContain(before);
        // The research's places with their coordinates, as read from the research (no origin: D3 "unknown").
        const places = await page.evaluate(() => window.Strom.DataManager.getData().places ?? {});
        expect(Object.keys(places).sort()).toEqual(['jinov', 'lhota', 'lhotov']);

        await page.evaluate(() => {
            const S = window.Strom;
            const p = S.DataManager.getData().places!;
            // The same locations, each with a source the app writes (D1), one left without (an older build).
            S.DataManager.setPlaceGeos(new Map([
                ['lhota', { ...p.lhota, origin: 'pick' as const, at: '2026-12-05' }],
                ['lhotov', { ...p.lhotov, origin: 'hand' as const, at: '2026-12-05', keptAt: 'x' }],
            ]));
            // What the map did not find (D2).
            S.DataManager.markPlacesMissed(['lhotka'], '2026-12-05', new Map([['lhotka', ['Lhotka']]]));
        });
        const data = await page.evaluate(() => {
            const d = window.Strom.DataManager.getData();
            return { lhota: d.places?.lhota?.origin, lhotov: d.places?.lhotov?.origin, jinov: d.places?.jinov?.origin ?? null, missed: Object.keys(d.placesMissed ?? {}) };
        });
        expect(data).toEqual({ lhota: 'pick', lhotov: 'hand', jinov: null, missed: ['lhotka'] });
        expect(await state()).toBe(before);

        // A real change of a location is one: the measure above sees changes.
        await page.evaluate(() => {
            const S = window.Strom;
            const p = S.DataManager.getData().places!;
            S.DataManager.setPlaceGeos(new Map([['jinov', { ...p.jinov, lat: 50.31 }]]));
        });
        expect(unsent).toContain(await state());
    });
});
