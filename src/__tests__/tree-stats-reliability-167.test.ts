/**
 * The statistics' topic "How the facts are backed" (spec 167 §6): the group Tree at the end, the rows
 * are reliabilityCounts' (counts, people, order of the marks' table), the Fact choice's numbers, the
 * sort, the CSV's words and the protection of the living in the file. The fictional tree Jilmovi.
 */

import { describe, it, expect } from 'vitest';
import { buildLineages } from '../lineage.js';
import { FACT_MARK_KEYS, reliabilityCounts, type ReliabilityFactKind } from '../reliability.js';
import {
    DEFAULT_STATS_OPTIONS, STATS_GROUPS, STATS_TOPICS, defaultSort, isValueTopic, reliabilityFactCounts, scopePersonIds, sortRows,
    statsContext, statsCsv, statsTable, type StatsContext, type StatsRow,
} from '../tree-stats.js';
import { statsExport } from '../tree-stats-privacy.js';
import { buildFamilyBook } from '../book.js';
import { protectedPersonIds } from '../privacy.js';
import { factMarkLegendText, factMarkWords } from '../ui/fact-status.js';
import type { Person, PersonId, StromData } from '../types.js';
import {
    JILMOVI_IDS, JILMOVI_PLAIN_OPTS, JILMOVI_RESEARCH_OPTS, JILMOVI_UNION, jilmoviPlainTree, jilmoviResearchTree,
} from './helpers/jilmovi-167.js';

const { matej, josef, bozena, vaclav } = JILMOVI_IDS;
const ALL: PersonId[] = [matej, josef, bozena, vaclav];
const KINDS: ReliabilityFactKind[] = ['all', 'name', 'birth', 'death', 'marriage'];

const ctxOf = (data: StromData, marks = JILMOVI_RESEARCH_OPTS): StatsContext => statsContext(data, {
    lang: 'cs', marks,
    labels: {
        ageGroup: (a, b) => `${a}–${b}`, ageTop: a => `${a}+`, decade: a => `${a}`, month: m => String(m), children: n => String(n),
        childrenTop: '10+', noDistrict: '-', noCountry: '-',
        factMark: key => (key === 'unmarked' ? 'bez značky' : factMarkLegendText(key, 'cs')),
    },
});

const reliability = (data: StromData, ids: readonly PersonId[], fact: ReliabilityFactKind, ctx = ctxOf(data)) =>
    statsTable(data, ids, 'reliability', { ...DEFAULT_STATS_OPTIONS, fact }, ctx);

describe('the topic in the statistics', () => {
    it('the group Tree comes last with the one topic', () => {
        expect(STATS_GROUPS.map(g => g.id)).toEqual(['names', 'places', 'life', 'time', 'tree']);
        expect(STATS_GROUPS[STATS_GROUPS.length - 1].topics).toEqual(['reliability']);
        expect(STATS_TOPICS[STATS_TOPICS.length - 1]).toBe('reliability');
        expect(DEFAULT_STATS_OPTIONS.fact).toBe('all');
    });

    it('sorted by count first, by level on request, never A–Z', () => {
        expect(defaultSort('reliability', DEFAULT_STATS_OPTIONS)).toBe('count');
        expect(isValueTopic('reliability')).toBe(true);
    });
});

describe('the rows are reliabilityCounts\'', () => {
    const data = jilmoviResearchTree();

    for (const scope of [{ name: 'the whole tree', ids: ALL }, { name: 'Josef\'s ancestors', ids: [josef, matej] }]) {
        for (const kind of KINDS) {
            it(`${scope.name}, ${kind}`, () => {
                const counts = reliabilityCounts(data, scope.ids, kind, JILMOVI_RESEARCH_OPTS);
                const t = reliability(data, scope.ids, kind);
                const byLevel = sortRows(t.rows, 'value', 'cs');
                const marked = byLevel.filter(r => r.mark);
                expect(marked.map(r => ({ key: r.mark, count: r.count, personIds: r.ids }))).toEqual(counts.rows);
                expect(marked.map(r => r.label)).toEqual(counts.rows.map(r => factMarkLegendText(r.key, 'cs')));
                expect([t.units, t.known, t.noneCount]).toEqual([counts.facts, counts.facts, 0]);
                expect(t.reliability).toMatchObject({ sourced: counts.sourced, human: counts.human, conflicts: counts.conflicts });
                const unmarked = byLevel.filter(r => !r.mark);
                expect(unmarked.map(r => [r.key, r.count, r.ids, r.muted])).toEqual(
                    counts.unmarked ? [['unmarked', counts.unmarked, counts.unmarkedIds, true]] : []);
                expect(t.rows.reduce((n, r) => n + r.count, 0)).toBe(counts.facts);
            });
        }
    }

    it('the whole tree in the research\'s tree: the levels, "no mark" dimmed and last', () => {
        const t = reliability(data, ALL, 'all');
        expect(sortRows(t.rows, 'count', 'cs').map(r => [r.key, r.count])).toEqual(
            [['import', 9], ['human', 1], ['proven2', 1], ['probable', 1], ['unmarked', 1]]);
        expect(sortRows(t.rows, 'value', 'cs').map(r => r.key)).toEqual(['human', 'proven2', 'probable', 'import', 'unmarked']);
        expect(t.rows.find(r => r.key === 'human')?.ids).toEqual([josef, bozena]);
        expect(t.rows.find(r => r.key === 'unmarked')).toMatchObject({ label: 'bez značky', ids: [bozena] });
        expect(t.reliability).toMatchObject({ sourced: 2, human: 1, conflicts: 1 });
    });

    it('a tree without the origin: cited and none by the citations', () => {
        const plain = jilmoviPlainTree();
        const t = reliability(plain, ALL, 'all', ctxOf(plain, JILMOVI_PLAIN_OPTS));
        expect(sortRows(t.rows, 'value', 'cs').map(r => [r.mark, r.count, r.label])).toEqual([
            ['none', 11, 'bez pramene'], ['cited', 2, 'doloženo prameny'],
        ]);
        // Without the context's options: those of a tree that is not a research's, its sources read from the data.
        const bare = statsTable(plain, ALL, 'reliability', DEFAULT_STATS_OPTIONS, statsContext(plain));
        expect(bare.rows.map(r => [r.key, r.count]).sort()).toEqual([['cited', 2], ['none', 11]]);
    });

    it('the scope\'s people are the Table\'s after a click', () => {
        const scope = scopePersonIds(data, buildLineages(data), { ref: null });
        const t = reliability(data, scope.ids, 'marriage');
        expect(t.rows).toEqual([expect.objectContaining({ key: 'human', count: 1, ids: [josef, bozena].filter(id => scope.ids.includes(id)) })]);
    });

    it('the Fact choice\'s numbers', () => {
        expect(reliabilityFactCounts(data, ALL, ctxOf(data))).toEqual({ all: 13, name: 4, birth: 4, death: 3, marriage: 1 });
        for (const kind of KINDS) expect(reliability(data, ALL, kind).units).toBe(reliabilityFactCounts(data, ALL, ctxOf(data))[kind]);
    });

    it('nobody in the scope: no rows', () => {
        const t = reliability(data, [], 'all');
        expect([t.rows.length, t.units]).toEqual([0, 0]);
    });
});

describe('the CSV', () => {
    const data = jilmoviResearchTree();

    it('a level in the pill\'s word and the key\'s, "no mark" in words, the total of facts', () => {
        expect(factMarkWords('human', 'cs')).toBe('Potvrzeno – potvrdil člověk');
        expect(factMarkWords('proven2', 'en')).toBe('Proven – proven by AI from a record, two readers agree');
        expect(factMarkWords('cited', 'cs')).toBe('Doloženo prameny');
        const t = reliability(data, ALL, 'all');
        const rows = sortRows(t.rows, 'count', 'cs');
        const csv = statsCsv(t, rows, {
            desc: 'Statistiky: Doložení údajů – všechny údaje', head: ['Úroveň', 'Počet', 'Podíl %'], none: 'Neuvedeno', total: 'Celkem',
            label: (r: StatsRow) => (r.mark ? factMarkWords(r.mark, 'cs') : r.label),
        }, 'cs');
        const lines = csv.replace(/^﻿/, '').trim().split('\r\n');
        expect(lines[1]).toBe('Úroveň;Počet;Podíl %');
        expect(lines[2]).toBe('"Z rodokmenu – z rodokmenu, neověřeno";9;69,2');
        expect(lines).toContain('Potvrzeno – potvrdil člověk;1;7,7');
        expect(lines[lines.length - 2]).toBe('bez značky;1;7,7');
        expect(lines[lines.length - 1]).toBe('Celkem;13;');
        expect(csv).not.toContain('Neuvedeno');
    });

    it('a protected living person is not counted in the file; the screen keeps the full data', () => {
        const kid = 'p_jilm_kid' as PersonId;
        const living: StromData = {
            ...data,
            persons: {
                ...data.persons,
                [kid]: {
                    id: kid, firstName: 'Anežka', lastName: 'Kedlubnová', gender: 'female', birthDate: '1990-04-02', parentIds: [], childIds: [],
                    partnerships: [], researchOrigins: { name: { kind: 'import', importId: 'I1' }, birth: { kind: 'import', importId: 'I1' } },
                } as unknown as Person,
            },
        };
        const ids = [...ALL, kid];
        const ctx = ctxOf(living);
        const shown = reliability(living, ids, 'all', ctx);
        expect(shown.units).toBe(15);
        const out = statsExport(living, ids, shown, { ...DEFAULT_STATS_OPTIONS, fact: 'all' }, ctx, 'anonymous', 2026);
        expect(out.living).toBe(1);
        const without = reliabilityCounts(living, ALL, 'all', JILMOVI_RESEARCH_OPTS);
        expect(out.table.units).toBe(without.facts);
        expect(out.table.rows.find(r => r.key === 'import')).toMatchObject({ count: 9, ids: [matej, josef, bozena, vaclav] });
        expect(statsExport(living, ids, shown, { ...DEFAULT_STATS_OPTIONS, fact: 'all' }, ctx, 'full', 2026).table).toBe(shown);
    });

    it('the couple\'s fact names its partners', () => {
        expect(data.partnerships[JILMOVI_UNION].person1Id).toBe(josef);
        expect(FACT_MARK_KEYS.indexOf('human')).toBe(0);
    });
});

describe('the window, its CSV and the book count the same facts (finding 2 of the check of 167 U2)', () => {
    /** Božena living (born 1990, married 2015), her son born 2016: both protected under every mode but "Full details". */
    function livingBozena(): StromData {
        const data = jilmoviResearchTree();
        data.persons[bozena] = { ...data.persons[bozena], birthDate: '1990', deathDate: undefined } as Person;
        data.persons[vaclav] = { ...data.persons[vaclav], birthDate: '2016' } as Person;
        data.partnerships[JILMOVI_UNION] = { ...data.partnerships[JILMOVI_UNION], startDate: '2015-06-01' };
        return data;
    }
    const NOW = new Date('2026-12-01T12:00:00Z');
    const protectedCtx = (data: StromData): StatsContext => {
        const prot = new Set(protectedPersonIds(data, 2026));
        return { ...ctxOf(data), protectedIds: () => prot };
    };
    const rowsOf = (t: { rows: StatsRow[] }): [string, number][] => sortRows(t.rows, 'value', 'cs').map(r => [r.key, r.count]);

    it('the window leaves the protected living and their unions out, as its CSV does', () => {
        const data = livingBozena();
        const ctx = protectedCtx(data);
        for (const kind of KINDS) {
            const shown = reliability(data, ALL, kind, ctx);
            const out = statsExport(data, ALL, shown, { ...DEFAULT_STATS_OPTIONS, fact: kind }, ctx, 'initials', 2026);
            expect(out.living).toBe(2);
            expect(shown.reliability).toMatchObject({ people: 2, protectedLeft: 2 });
            expect(out.table.units).toBe(shown.units);
            expect(rowsOf(out.table)).toEqual(rowsOf(shown));
            // Nothing of Božena, Václav or the marriage to her.
            const josefAlone = { ...data.persons[josef], partnerships: [] } as Person;
            const counts = reliabilityCounts({ ...data, persons: { ...data.persons, [josef]: josefAlone } }, [matej, josef], kind, JILMOVI_RESEARCH_OPTS);
            expect(shown.units).toBe(counts.facts);
            expect(shown.rows.flatMap(r => r.ids)).not.toContain(bozena);
        }
        expect(reliabilityFactCounts(data, ALL, ctx).marriage).toBe(0);
    });

    it('the book\'s table has the window\'s numbers for the people it describes', () => {
        const data = livingBozena();
        const html = buildFamilyBook(data, { lang: 'cs', privacy: 'initials', reliability: true }, { now: NOW, marks: JILMOVI_RESEARCH_OPTS });
        const table = /<table class="book-proof">([\s\S]*?)<\/table>/.exec(html)?.[1] ?? '';
        const book = [...table.matchAll(/<tr><td>(?:<span[^>]*data-fact-status="(\w+)"(?: data-dots="(\d)")?[\s\S]*?)?<\/td><td>[^<]*<\/td><td class="r">(\d+)<\/td>/g)]
            .map(m => [m[1] ? (m[1] === 'proven' ? `proven${m[2]}` : m[1]) : 'unmarked', Number(m[3])]);
        // The book describes Josef in full (Božena protected, Matěj and Václav named only).
        const shown = reliability(data, [josef, bozena], 'all', protectedCtx(data));
        expect(book.length).toBeGreaterThan(0);
        expect(book).toEqual(rowsOf(shown));
    });

    it('"Full details" (no protected ids): everybody counted', () => {
        const data = livingBozena();
        const all = reliability(data, ALL, 'all', { ...ctxOf(data), protectedIds: () => new Set() });
        expect(all.reliability).toMatchObject({ people: 4, protectedLeft: 0 });
        expect(all.units).toBe(reliabilityCounts(data, ALL, 'all', JILMOVI_RESEARCH_OPTS).facts);
    });
});
