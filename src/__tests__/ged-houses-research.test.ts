/**
 * A house there and back: app → GEDCOM → Strom Research → app (spec 170 U3, K1.1;
 * docs/ZADANI_VYZKUM_dum-house.md). The research's side is a fixture, not a
 * dependency of the suite:
 *
 * - test/house-170-app.ged: the app's file of houseRoundTripTree() (the test checks
 *   the exporter still writes its `_HOUSE` records the same; when it does not, the
 *   research's file below is made again from the new one).
 * - test/house-170-research.ged: the research's file for the app (Strom Research
 *   1.41.0 + spec 170 U2, local main 784474b3), made in an isolated scratch from the
 *   file above: `strom setup --yes`, `strom init Prouzalovi`, `strom intake
 *   house-170-app.ged`, then with STROM_APP_VERSION=3.37.0-beta.2 and
 *   STROM_APP_URL=https://beta.stromapp.info/run/ (a copy whose gate of the new lines
 *   is open) `strom export gedcom --living full --for strom --images-for none`.
 *
 * Everything said about a house comes back: the name (cut onto a CONC line right at an
 * emoji family, a combining mark and CJK), the houses joined, told apart, the location
 * placed by hand and confirmed, the location hidden, the events revealed.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseGedcom, convertToStrom } from '../ged-parser.js';
import { exportToGedcom } from '../ged-exporter.js';
import { keepHouses } from '../houses.js';
import type { HouseUserData, StromData } from '../types.js';
import { HOUSE_ROUNDTRIP_HOUSES, HOUSE_ROUNDTRIP_NAME, houseRoundTripTree } from './helpers/house-roundtrip-tree.js';

const read = (name: string): string => readFileSync(join(process.cwd(), 'test', name), 'utf-8');
const APP = read('house-170-app.ged');
const RESEARCH = read('house-170-research.ged');

const importGed = (ged: string): StromData => convertToStrom(parseGedcom(ged)).data;
/** The `_HOUSE` records of a file, each as its lines. */
const houseLines = (ged: string): string[][] => {
    const out: string[][] = [];
    let rec: string[] | null = null;
    for (const line of ged.split(/\r?\n/)) {
        if (line.startsWith('0 ')) {
            rec = / _HOUSE$/.test(line) ? [line] : null;
            if (rec) out.push(rec);
        } else if (rec) rec.push(line);
    }
    return out;
};

/** Houses told apart as pairs (told apart is mutual: either side may say it). */
const apartPairs = (houses: Record<string, HouseUserData> | undefined): string[] =>
    [...new Set(Object.entries(houses ?? {}).flatMap(([id, e]) => (e.split ?? []).map(o => [id, o].sort().join(' ≠ '))))].sort();
/** Everything said but the houses told apart. */
const withoutApart = (houses: Record<string, HouseUserData> | undefined): Record<string, HouseUserData> =>
    Object.fromEntries(Object.entries(houses ?? {})
        .map(([id, e]) => { const { split: _split, ...rest } = e; return [id, rest] as const; })
        .filter(([, e]) => Object.keys(e).length));

describe('a house there and back through Strom Research (spec 170 U3)', () => {
    it('the app still writes the file the research was given', () => {
        expect(houseLines(exportToGedcom(houseRoundTripTree()).content)).toEqual(houseLines(APP));
        // The name is cut right where the emoji family starts.
        expect(APP).toContain('\n2 CONC 👨‍👩‍👧ạ̈𠮷 na návsi\n');
    });

    it('the research gives back every new line in the shape it confirmed', () => {
        const research = houseLines(RESEARCH).flat();
        for (const line of [
            '1 _NOTSAME belokamen|61', '1 _LOC', '2 LATI N49.5', '2 LONG E15.2', '2 _HOW manual', '1 _HIDE_LOC Y',
            '1 _REVEAL E3', '1 _REVEAL E7', '2 LATI N49.612345', '2 LONG E15.654321', '2 _HOW confirmed',
        ]) expect(research).toContain(line);
    });

    it('the app reads back what it sent: nothing lost, nothing changed', () => {
        const back = importGed(RESEARCH).houses;
        expect(withoutApart(back)).toEqual(withoutApart(HOUSE_ROUNDTRIP_HOUSES));
        expect(back?.['belokamen|16']?.name).toBe(HOUSE_ROUNDTRIP_NAME);
        // Told apart is the same pair; the research says it from both houses.
        expect(apartPairs(back)).toEqual(apartPairs(HOUSE_ROUNDTRIP_HOUSES));
        expect(apartPairs(back)).toEqual(['belokamen|16 ≠ belokamen|61']);
    });

    it('a version from the research opened over the app\'s own keeps everything, and once more changes nothing', () => {
        const fromResearch = importGed(RESEARCH);
        const opened = keepHouses(fromResearch, houseRoundTripTree());
        expect(withoutApart(opened.houses)).toEqual(withoutApart(HOUSE_ROUNDTRIP_HOUSES));
        expect(apartPairs(opened.houses)).toEqual(apartPairs(HOUSE_ROUNDTRIP_HOUSES));
        // The tree opened on another device (no previous state) has the same.
        const fresh = { ...houseRoundTripTree(), houses: fromResearch.houses };
        expect(importGed(exportToGedcom(fresh).content).houses).toEqual(fresh.houses);
        expect(withoutApart(fresh.houses)).toEqual(withoutApart(opened.houses));
        expect(apartPairs(fresh.houses)).toEqual(apartPairs(opened.houses));
        // Its file read again gives the same houses.
        expect(importGed(exportToGedcom(opened).content).houses).toEqual(opened.houses);
    });
});
