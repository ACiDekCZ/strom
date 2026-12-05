/**
 * How well the tree is backed (spec 167 §6): reliabilityCounts, the one count the person page,
 * the book and the statistics share — the whole tree and "Josef's ancestors", each kind of fact,
 * the rows' people, facts without a mark, a tree without the origin. The fictional tree Jilmovi.
 */

import { describe, it, expect } from 'vitest';
import { FACT_MARK_KEYS, reliabilityCounts } from '../reliability.js';
import type { PersonId } from '../types.js';
import {
    JILMOVI_IDS, JILMOVI_PLAIN_OPTS, JILMOVI_RESEARCH_OPTS, jilmoviPlainTree, jilmoviResearchTree,
} from './helpers/jilmovi-167.js';

const { matej, josef, bozena, vaclav } = JILMOVI_IDS;
const ALL: PersonId[] = [matej, josef, bozena, vaclav];

const rowsOf = (c: ReturnType<typeof reliabilityCounts>) => Object.fromEntries(c.rows.map(r => [r.key, r.count]));

describe('reliabilityCounts in the research\'s tree', () => {
    const data = jilmoviResearchTree();

    it('the whole tree: every fact with a value but the sex, the couple once', () => {
        const c = reliabilityCounts(data, ALL, 'all', JILMOVI_RESEARCH_OPTS);
        expect(c.facts).toBe(13);
        expect(c.sourced).toBe(2);
        expect(c.human).toBe(1);
        expect(c.unmarked).toBe(1);
        expect(c.conflicts).toBe(1);
        expect(c.rows.map(r => r.key)).toEqual(['human', 'proven2', 'probable', 'import']);
        expect(rowsOf(c)).toEqual({ human: 1, proven2: 1, probable: 1, import: 9 });
        expect(c.rows.reduce((n, r) => n + r.count, 0) + c.unmarked).toBe(c.facts);
    });

    it('the rows name their people in the order of the ids', () => {
        const c = reliabilityCounts(data, ALL, 'all', JILMOVI_RESEARCH_OPTS);
        const people = Object.fromEntries(c.rows.map(r => [r.key, r.personIds]));
        expect(people.human).toEqual([josef, bozena]);
        expect(people.proven2).toEqual([josef]);
        expect(people.probable).toEqual([bozena]);
        expect(people.import).toEqual([matej, josef, bozena, vaclav]);
    });

    it('Josef\'s ancestors: the couple counts with its partner among the ids only', () => {
        const c = reliabilityCounts(data, [josef, matej], 'all', JILMOVI_RESEARCH_OPTS);
        expect(c.facts).toBe(8);
        expect(rowsOf(c)).toEqual({ human: 1, proven2: 1, import: 6 });
        expect(c.rows.find(r => r.key === 'human')?.personIds).toEqual([josef]);
        expect(c.rows.find(r => r.key === 'import')?.personIds).toEqual([josef, matej]);
        expect(c.unmarked).toBe(0);
        expect(c.sourced).toBe(2);
        expect(c.conflicts).toBe(1);
    });

    it('each kind of fact', () => {
        const birth = reliabilityCounts(data, ALL, 'birth', JILMOVI_RESEARCH_OPTS);
        expect([birth.facts, birth.sourced, birth.conflicts]).toEqual([4, 1, 1]);
        expect(rowsOf(birth)).toEqual({ proven2: 1, probable: 1, import: 2 });
        const death = reliabilityCounts(data, ALL, 'death', JILMOVI_RESEARCH_OPTS);
        expect([death.facts, death.unmarked, death.conflicts]).toEqual([3, 1, 0]);
        expect(death.unmarkedIds).toEqual([bozena]);
        expect(rowsOf(death)).toEqual({ import: 2 });
        const name = reliabilityCounts(data, ALL, 'name', JILMOVI_RESEARCH_OPTS);
        expect([name.facts, name.sourced]).toEqual([4, 0]);
        expect(rowsOf(name)).toEqual({ import: 4 });
        const marriage = reliabilityCounts(data, ALL, 'marriage', JILMOVI_RESEARCH_OPTS);
        expect([marriage.facts, marriage.sourced, marriage.human]).toEqual([1, 1, 1]);
        expect(marriage.rows).toEqual([{ key: 'human', count: 1, personIds: [josef, bozena] }]);
    });

    it('one person (the person page\'s "N of M")', () => {
        const c = reliabilityCounts(data, [bozena], 'all', JILMOVI_RESEARCH_OPTS);
        expect([c.facts, c.sourced, c.unmarked]).toEqual([4, 1, 1]);
        expect(rowsOf(c)).toEqual({ human: 1, probable: 1, import: 1 });
    });

    it('no one, an unknown id, a repeated id and a placeholder count nothing more', () => {
        expect(reliabilityCounts(data, [], 'all', JILMOVI_RESEARCH_OPTS)).toEqual({ facts: 0, sourced: 0, human: 0, rows: [], unmarked: 0, unmarkedIds: [], conflicts: 0 });
        const once = reliabilityCounts(data, [josef], 'all', JILMOVI_RESEARCH_OPTS);
        expect(reliabilityCounts(data, [josef, josef, 'p_nobody' as PersonId], 'all', JILMOVI_RESEARCH_OPTS)).toEqual(once);
        const placeholder = { ...data, persons: { ...data.persons, [vaclav]: { ...data.persons[vaclav], isPlaceholder: true } } };
        expect(reliabilityCounts(placeholder, [vaclav], 'all', JILMOVI_RESEARCH_OPTS).facts).toBe(0);
    });
});

describe('reliabilityCounts in a tree without the origin', () => {
    const data = jilmoviPlainTree();

    it('`cited` and `none` by the citations', () => {
        const c = reliabilityCounts(data, ALL, 'all', JILMOVI_PLAIN_OPTS);
        expect(c.facts).toBe(13);
        expect(c.sourced).toBe(2);
        expect(c.human).toBe(0);
        expect(c.unmarked).toBe(0);
        expect(c.conflicts).toBe(0);
        expect(c.rows.map(r => r.key)).toEqual(['none', 'cited']);
        expect(rowsOf(c)).toEqual({ none: 11, cited: 2 });
        expect(c.rows.find(r => r.key === 'cited')?.personIds).toEqual([josef, bozena]);
    });

    it('without sources nothing is marked', () => {
        const c = reliabilityCounts(data, ALL, 'all', { ...JILMOVI_PLAIN_OPTS, treeHasSources: false });
        expect([c.facts, c.unmarked, c.rows.length]).toEqual([13, 13, 0]);
    });

    it('the keys follow the table of marks', () => {
        expect(FACT_MARK_KEYS).toEqual(['human', 'proven2', 'proven1', 'probable', 'possible', 'lead', 'import', 'none', 'cited']);
    });
});
