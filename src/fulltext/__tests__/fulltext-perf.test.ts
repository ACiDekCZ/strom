/**
 * The search of the tree on a big tree (spec 165 §4): 20 000 people. The
 * index is built once a revision (in batches in the app, here at once), the
 * search of a query runs at every character typed. Budgets normalized by
 * perf-budget (src/__tests__/helpers/perf-budget.ts), never fixed times.
 */

import { describe, it, expect } from 'vitest';
import { syntheticTree } from '../../__tests__/helpers/synthetic-tree.js';
import { budgetReport, measureAgainstBudget } from '../../__tests__/helpers/perf-budget.js';
import { setLanguage } from '../../strings.js';
import { buildFtIndex } from '../fulltext-index.js';
import { searchFt } from '../fulltext-search.js';
import { parseQuery } from '../fulltext-query.js';
import type { StromData } from '../../types.js';

/** Building the index of 20 000 people: about 140 ms on the reference machine (normalized, Dec 2026). */
const BUILD_BUDGET_MS = 800;
/** Four queries over every type of that index: about 17 ms on the reference machine (normalized, Dec 2026). */
const SEARCH_BUDGET_MS = 150;
/** Calibration rounds: about as long as the measured work (5.5 ms a round on the reference machine). */
const CALIBRATION_ROUNDS = 32;
const CALIBRATION_REFERENCE_MS = 176;

/** The synthetic tree with notes, occupations and a story for every tenth person, as a researched tree has. */
function bigTree(): StromData {
    const data = syntheticTree({ persons: 20_000 }).data;
    let i = 0;
    for (const p of Object.values(data.persons)) {
        i++;
        if (i % 3 === 0) p.notes = `Zapsáno v matrice farnosti, svazek ${i % 97}, folio ${i % 211}. Otec byl sedlák, matka z vedlejší vsi.`;
        if (i % 4 === 0) p.events = [{ id: `o${i}`, type: 'occupation', note: i % 8 ? 'Sedlák' : 'Mlynář' }];
        if (i % 10 === 0) p.story = { text: `Příběh rodu číslo ${i}: přišli z hor, koupili statek a žili na něm tři generace.` };
    }
    return data;
}

describe('search of the tree: 20 000 people', () => {
    setLanguage('cs');
    const data = bigTree();

    it('builds the index within the budget', () => {
        const run = (): number => buildFtIndex(data, 1).count;
        expect(run()).toBeGreaterThan(20_000);
        const m = measureAgainstBudget(run, {
            budgetMs: BUILD_BUDGET_MS, calibrationRounds: CALIBRATION_ROUNDS, referenceMs: CALIBRATION_REFERENCE_MS,
            minPairs: 2, maxPairs: 5, maxWallMs: 30_000,
        });
        console.log(budgetReport('fulltext index of 20 000 people', m, BUILD_BUDGET_MS));
        if (m.judged) expect(m.ms).toBeLessThan(BUILD_BUDGET_MS);
    }, 600_000);

    it('searches every type within the budget', () => {
        const index = buildFtIndex(data, 1);
        const queries = ['mlynar', 'sedlak "vedlejsi vsi"', 'P120', 'zapsano svazek 12'].map(parseQuery);
        const run = (): number => queries.reduce((n, q) => n + searchFt(index, q).reduce((k, g) => k + g.hits.length, 0), 0);
        expect(run()).toBeGreaterThan(1000);
        const m = measureAgainstBudget(run, {
            budgetMs: SEARCH_BUDGET_MS, calibrationRounds: CALIBRATION_ROUNDS, referenceMs: CALIBRATION_REFERENCE_MS,
            minPairs: 2, maxPairs: 5, maxWallMs: 20_000,
        });
        console.log(budgetReport('fulltext search of 20 000 people, 4 queries', m, SEARCH_BUDGET_MS));
        if (m.judged) expect(m.ms).toBeLessThan(SEARCH_BUDGET_MS);
    }, 600_000);
});
