/**
 * One mark per fact in every place (spec 167 §1): outputFactMark gives the step (and `cited` /
 * `none` in a tree without the origin that has sources), the person dialog shows the same step,
 * and factMarkHtml / outputLegendHtml draw it for the outputs. The fictional tree Jilmovi.
 */

import { afterEach, describe, it, expect } from 'vitest';
import {
    FactMark, factMarkKey, outputFactMark, partnershipFactMarks, personFactMarks, personOriginSummary,
} from '../reliability.js';
import { factCitationIds, factsOf } from '../import-origin.js';
import { factMarkHtml, glyphsHtml, outputLegendHtml, reliabilityLabel, reliabilityTitle } from '../ui/fact-status.js';
import { getStringsForLang, setLanguage, strings } from '../strings.js';
import type { Partnership, Person } from '../types.js';
import {
    JILMOVI_IDS, JILMOVI_PLAIN_OPTS, JILMOVI_RESEARCH_OPTS, JILMOVI_UNION, jilmoviPlainTree, jilmoviResearchTree,
} from './helpers/jilmovi-167.js';

const step = (m: FactMark | null): string | null => (m ? factMarkKey(m) : null);

afterEach(() => setLanguage('en'));

describe('outputFactMark in a tree that knows the origin (Jilmovi of the research)', () => {
    const data = jilmoviResearchTree();
    const josef = data.persons[JILMOVI_IDS.josef];
    const bozena = data.persons[JILMOVI_IDS.bozena];
    const union = data.partnerships[JILMOVI_UNION];

    it('gives each fact its step', () => {
        expect(step(outputFactMark(data, josef, 'birth', JILMOVI_RESEARCH_OPTS))).toBe('proven2');
        expect(step(outputFactMark(data, josef, 'death', JILMOVI_RESEARCH_OPTS))).toBe('import');
        expect(step(outputFactMark(data, josef, 'name', JILMOVI_RESEARCH_OPTS))).toBe('import');
        expect(step(outputFactMark(data, josef, 'event:e_josef_burial', JILMOVI_RESEARCH_OPTS))).toBe('import');
        expect(step(outputFactMark(data, union, 'marriage', JILMOVI_RESEARCH_OPTS))).toBe('human');
        expect(step(outputFactMark(data, bozena, 'birth', JILMOVI_RESEARCH_OPTS))).toBe('probable');
    });

    it('a fact without a step has no mark, cited or not', () => {
        expect(outputFactMark(data, bozena, 'death', JILMOVI_RESEARCH_OPTS)).toBeNull();
        expect(outputFactMark(data, josef, 'sex', JILMOVI_RESEARCH_OPTS)).toBeNull();
        const cited = { ...bozena, deathSourceIds: ['S1'] } as Person;
        expect(outputFactMark(data, cited, 'death', JILMOVI_RESEARCH_OPTS)).toBeNull();
    });

    it('personFactMarks: the facts with a mark, in the order of factsOf', () => {
        expect(personFactMarks(data, josef, JILMOVI_RESEARCH_OPTS).map(f => `${f.fact}:${factMarkKey(f.mark)}`))
            .toEqual(['name:import', 'birth:proven2', 'death:import', 'event:e_josef_burial:import']);
        expect(personFactMarks(data, bozena, JILMOVI_RESEARCH_OPTS).map(f => f.fact)).toEqual(['name', 'birth']);
        expect(partnershipFactMarks(data, union, JILMOVI_RESEARCH_OPTS).map(f => `${f.fact}:${f.mark.step}`)).toEqual(['marriage:human']);
    });
});

describe('outputFactMark in a tree without the origin', () => {
    const data = jilmoviPlainTree();
    const josef = data.persons[JILMOVI_IDS.josef];
    const bozena = data.persons[JILMOVI_IDS.bozena];
    const union = data.partnerships[JILMOVI_UNION];

    it('with sources: a cited fact is `cited`, one without a citation `none`', () => {
        expect(outputFactMark(data, josef, 'birth', JILMOVI_PLAIN_OPTS)).toEqual({ step: 'cited', fromParts: [], changedParts: [] });
        expect(step(outputFactMark(data, josef, 'death', JILMOVI_PLAIN_OPTS))).toBe('none');
        expect(step(outputFactMark(data, josef, 'name', JILMOVI_PLAIN_OPTS))).toBe('none');
        expect(step(outputFactMark(data, union, 'marriage', JILMOVI_PLAIN_OPTS))).toBe('cited');
    });

    it('a citation of a source the tree no longer has does not count', () => {
        expect(factCitationIds(bozena, 'birth')).toEqual(['S9']);
        expect(step(outputFactMark(data, bozena, 'birth', JILMOVI_PLAIN_OPTS))).toBe('none');
    });

    it('the sex, a fact without a value and a tree without sources have no mark', () => {
        expect(outputFactMark(data, josef, 'sex', JILMOVI_PLAIN_OPTS)).toBeNull();
        expect(outputFactMark(data, { ...josef, deathDate: undefined } as Person, 'death', JILMOVI_PLAIN_OPTS)).toBeNull();
        expect(outputFactMark(data, josef, 'birth', { ...JILMOVI_PLAIN_OPTS, treeHasSources: false })).toBeNull();
    });

    it('an import record makes the tree know the origin: no `cited` / `none` then', () => {
        const withImport = { ...data, imports: [{ id: 'I7', program: 'Family Tree Maker', at: '2026-10-01' }] };
        expect(outputFactMark(withImport, josef, 'birth', JILMOVI_PLAIN_OPTS)).toBeNull();
        expect(outputFactMark(withImport, josef, 'death', JILMOVI_PLAIN_OPTS)).toBeNull();
    });

    it('factCitationIds: the divorce by its own record, else the couple\'s', () => {
        const u = { ...union, endDate: '1920' } as Partnership;
        expect(factCitationIds(u, 'divorce')).toEqual(['S2']);
        expect(factCitationIds({ ...u, divorceSourceIds: ['S1'] } as Partnership, 'divorce')).toEqual(['S1']);
        expect(factCitationIds(josef, 'event:e_josef_burial')).toEqual([]);
        expect(factCitationIds(josef, 'sex')).toBeNull();
    });
});

describe('the same fact, the same step: the person dialog', () => {
    for (const [label, build, opts] of [
        ['research tree', jilmoviResearchTree, JILMOVI_RESEARCH_OPTS],
        ['tree without the origin', jilmoviPlainTree, JILMOVI_PLAIN_OPTS],
    ] as const) {
        it(label, () => {
            const data = build();
            for (const person of Object.values(data.persons)) {
                const dialog = personOriginSummary(data, person, opts).facts.map(f => `${f.fact}:${factMarkKey(f)}`);
                const outputs = factsOf(person).flatMap(fact => {
                    const m = outputFactMark(data, person, fact, opts);
                    return m ? [`${fact}:${factMarkKey(m)}`] : [];
                });
                expect(dialog).toEqual(outputs);
                expect(personFactMarks(data, person, opts).map(f => `${f.fact}:${factMarkKey(f.mark)}`)).toEqual(outputs);
            }
        });
    }

    it('the dialog without treeHasSources keeps the steps only (no `cited` / `none`)', () => {
        const data = jilmoviPlainTree();
        const { treeHasSources: _drop, ...opts } = JILMOVI_PLAIN_OPTS;
        expect(personOriginSummary(data, data.persons[JILMOVI_IDS.josef], opts).facts).toEqual([]);
    });
});

/** The opening tag's name and attributes of a mark (no DOM in the unit tests). */
const parse = (html: string) => {
    const open = /^<(\w+)([^>]*)>/.exec(html);
    const attrs: Record<string, string> = {};
    for (const m of (open?.[2] ?? '').matchAll(/([\w-]+)(?:="([^"]*)")?/g)) attrs[m[1]] = m[2] ?? '';
    return {
        tag: open?.[1] ?? '',
        attrs,
        classes: (attrs.class ?? '').split(' '),
        dotsOn: (html.match(/<i class="on"><\/i>/g) ?? []).length,
        text: /<span class="fs-text">([^<]*)<\/span>/.exec(html)?.[1] ?? '',
    };
};

describe('factMarkHtml', () => {
    it('`cited`: two full dots, the card\'s "documented by sources" and its own title', () => {
        const el = parse(factMarkHtml({ step: 'cited', fromParts: [], changedParts: [] }, { fact: 'birth' }));
        expect(el.tag).toBe('button');
        expect(el.attrs['data-fact-status']).toBe('cited');
        expect(el.dotsOn).toBe(2);
        expect(el.text).toBe(strings.card.evTitle.full);
        expect(el.attrs['data-st-title']).toBe(strings.reliability.titleCited);
        expect(reliabilityLabel('cited')).toBe(strings.card.evTitle.full);
        expect(reliabilityTitle({ step: 'cited' })).toBe(strings.reliability.titleCited);
        expect(glyphsHtml({ step: 'cited' })).toBe(glyphsHtml({ step: 'proven', dots: 2 }));
    });

    it('in an output: a span with the whole sentence as its title, its own class, no tip', () => {
        const data = jilmoviResearchTree();
        const mark = outputFactMark(data, data.persons[JILMOVI_IDS.josef], 'birth', JILMOVI_RESEARCH_OPTS);
        const el = parse(factMarkHtml(mark, { out: true, fact: 'birth' }));
        expect(el.tag).toBe('span');
        expect(el.classes).toEqual(expect.arrayContaining(['fact-status', 'fact-status-proven', 'fact-status--out']));
        expect(el.attrs['data-dots']).toBe('2');
        expect(el.attrs.title).toBe(strings.reliability.titleProven2);
        expect(el.attrs['aria-expanded']).toBeUndefined();
        expect(el.attrs['data-st-title']).toBeUndefined();
    });

    it('speaks the output\'s language, whatever the UI says', () => {
        setLanguage('en');
        const cs = getStringsForLang('cs');
        const el = parse(factMarkHtml({ step: 'none', fromParts: [], changedParts: [] }, { out: true, lang: 'cs' }));
        expect(el.text).toBe(cs.reliability.none);
        expect(el.attrs.title).toBe(cs.reliability.titleNone);
        const cited = parse(factMarkHtml({ step: 'cited', fromParts: [], changedParts: [] }, { out: true, lang: 'de' }));
        expect(cited.text).toBe(getStringsForLang('de').card.evTitle.full);
        expect(cited.attrs.title).toBe(getStringsForLang('de').reliability.titleCited);
    });

    it('no mark, no HTML', () => {
        expect(factMarkHtml(null, { out: true })).toBe('');
    });

    it('draws without a document (the book and the pages are made outside the window)', () => {
        expect(typeof (globalThis as { document?: unknown }).document).toBe('undefined');
    });
});

describe('outputLegendHtml', () => {
    const marks = (...keys: string[]) => keys.map(k => (k === 'proven2' ? { step: 'proven' as const, dots: 2 as const }
        : k === 'proven1' ? { step: 'proven' as const, dots: 1 as const } : { step: k as FactMark['step'] }));
    const rowsOf = (html: string) => [...html.matchAll(/data-fact-status="([\w]+)"(?: data-dots="(\d)")?/g)].map(m => (m[2] ? `${m[1]}${m[2]}` : m[1]));

    it('only the shapes the output has, in the order of the table', () => {
        const html = outputLegendHtml(marks('import', 'human', 'proven2', 'import', 'probable'), 'cs', { conflict: false, cls: 'pp-marks pp-marks-items' });
        expect(html.startsWith('<ul class="pp-marks pp-marks-items"><li>')).toBe(true);
        expect(rowsOf(html)).toEqual(['human', 'proven2', 'probable', 'import']);
        const cs = getStringsForLang('cs').reliability.legend;
        for (const word of [cs.human, cs.proven2, cs.research, cs.import]) expect(html).toContain(`<span>${word}</span>`);
        expect(html).toContain('fact-status--out');
    });

    it('proven by its readers; probable, possible and a lead share one row', () => {
        const html = outputLegendHtml(marks('proven1', 'lead', 'possible', 'proven2'), 'en', { conflict: false, cls: 'x' });
        expect(rowsOf(html)).toEqual(['proven2', 'proven1', 'possible']);
        expect(html.match(new RegExp(getStringsForLang('en').reliability.legend.research, 'g'))).toHaveLength(1);
    });

    it('a tree without the origin: `none` and `cited`', () => {
        const html = outputLegendHtml(marks('cited', 'none'), 'de', { conflict: false, cls: 'x' });
        expect(rowsOf(html)).toEqual(['none', 'cited']);
        expect(html).toContain(getStringsForLang('de').reliability.legend.cited);
    });

    it('the conflict is a line of text more; the book\'s form is dt / dd', () => {
        const pl = getStringsForLang('pl').reliability.legend;
        const ul = outputLegendHtml(marks('human'), 'pl', { conflict: true, cls: 'x' });
        expect(ul).toContain(`<li class="fs-legend-conflict"><span>${pl.conflict}</span></li>`);
        const dl = outputLegendHtml(marks('human'), 'pl', { conflict: true, cls: 'book-legend', form: 'dl', conflictMarkHtml: '<b>◐</b>' });
        expect(dl.startsWith('<dl class="book-legend"><dt><span class="fact-status fact-status-human')).toBe(true);
        expect(dl).toContain(`<dd>${pl.human}</dd>`);
        expect(dl).toContain(`<dt><b>◐</b></dt><dd>${pl.conflict}</dd></dl>`);
    });

    it('nothing to say: no legend', () => {
        expect(outputLegendHtml([], 'cs', { conflict: false, cls: 'x' })).toBe('');
    });
});
