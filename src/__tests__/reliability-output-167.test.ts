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
import type { Partnership, PartnershipId, Person, PersonId, StromData } from '../types.js';
import {
    PERSON_PAGE_ALL_GROUPS, PersonPageOptions, buildPersonPageBody, buildPersonPageDocument, glueMark, preparePersonPageData, protectPersonPageTree,
} from '../person-page.js';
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

    it('the mark, its title and the legend say "cited" with the same words in every language (de "Durch Quellen belegt", 1206)', () => {
        for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
            const s = getStringsForLang(lang);
            expect(s.reliability.titleCited.startsWith(`${s.card.evTitle.full}:`)).toBe(true);
            // English reads the card "documented" with the legend's other steps; the rest say the mark's words.
            if (lang !== 'en') expect(s.card.ariaEv.full.toLowerCase()).toBe(s.card.evTitle.full.toLowerCase());
        }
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

describe('the person page draws the outputs\' mark of each fact (spec 167 §2)', () => {
    const NOW = new Date('2026-12-05T12:00:00Z');
    const opts = (o: Partial<PersonPageOptions> = {}): PersonPageOptions => ({
        personId: JILMOVI_IDS.josef, lang: 'cs', mode: 'app', links: 'app', groups: { ...PERSON_PAGE_ALL_GROUPS },
        privacy: 'full', toggles: { history: true, childEvents: true }, research: true, now: NOW, ...o,
    });
    const page = (data: StromData, o: Partial<PersonPageOptions>, mode: 'app' | 'out', on = true): string => {
        const file = mode === 'out';
        const op = opts({
            ...(file ? { mode: 'file', links: 'plain' } : {}), ...o,
            ...(on ? { marks: { options: o.research === false ? JILMOVI_PLAIN_OPTS : JILMOVI_RESEARCH_OPTS, mode, legend: true } } : {}),
        } as Partial<PersonPageOptions>);
        const prep = preparePersonPageData(data, op);
        return file ? buildPersonPageDocument(prep, op) : buildPersonPageBody(prep, op);
    };
    /** Each drawn mark: its step (and dots) and fact, as `fact=step`. */
    const drawn = (html: string): string[] => [...html.matchAll(/data-fact-status="([a-z]+)"(?: data-dots="(\d)")?(?: data-fact="([^"]+)")?/g)]
        .map(m => `${m[3] ?? '?'}=${m[1]}${m[2] ?? ''}`);
    const expected = (data: StromData, opts2: typeof JILMOVI_RESEARCH_OPTS): string[] => {
        const josef = data.persons[JILMOVI_IDS.josef];
        const union = data.partnerships[JILMOVI_UNION];
        const want = (h: Person | Partnership, f: string): string => {
            const m = outputFactMark(data, h, f, opts2)!;
            return `${f}=${m.step}${m.step === 'proven' ? m.dots ?? 1 : ''}`;
        };
        return [
            ...factsOf(josef).filter(f => outputFactMark(data, josef, f, opts2)).map(f => want(josef, f)),
            ...factsOf(union).filter(f => outputFactMark(data, union, f, opts2)).map(f => want(union, f)),
        ].sort();
    };

    it('in the window and in the saved file the same step as outputFactMark, each fact once', () => {
        const data = jilmoviResearchTree();
        const want = expected(data, JILMOVI_RESEARCH_OPTS);
        expect(want).toEqual(['birth=proven2', 'death=import', 'event:e_josef_burial=import', 'marriage=human', 'name=import']);
        for (const mode of ['app', 'out'] as const) {
            const html = page(data, {}, mode);
            expect(drawn(html.slice(0, html.indexOf('id="pp-sec-marks"'))).sort()).toEqual(want);
            expect(html).toContain('<p class="pp-origin">');
            // The key lists the steps the page drew and the open conflict.
            const legend = html.slice(html.indexOf('id="pp-sec-marks"'));
            expect(drawn(legend).map(d => d.split('=')[1]).sort()).toEqual(['human', 'import', 'proven2']);
            expect(legend).toContain('fs-legend-conflict');
        }
        // The window: the marks are buttons with their tip, the wedding's inside its family card a span; the key for print only.
        const app = page(data, {}, 'app');
        expect(app).toMatch(/<button[^>]*data-fact-status="proven"[^>]*data-fact="birth"/);
        expect(app).toContain('id="pp-sec-marks"');
        expect(app).toMatch(/class="pp-sec pp-sec--marks pp-print-only"/);
        // The file: inert spans.
        const out = page(data, {}, 'out');
        expect(out).not.toMatch(/<button[^>]*data-fact-status/);
        expect(out).toContain('fact-status--out');
        expect(out).toMatch(/class="pp-sec pp-sec--marks"/);
    });

    it('a tree without the origin: cited and none, no origin row', () => {
        const data = jilmoviPlainTree();
        const html = page(data, { research: false }, 'out');
        expect(drawn(html.slice(0, html.indexOf('id="pp-sec-marks"'))).sort()).toEqual(expected(data, JILMOVI_PLAIN_OPTS));
        expect(html).not.toContain('class="pp-origin"');
    });

    it('all facts from the family tree: one pill, in the origin row', () => {
        const data = jilmoviResearchTree();
        const matej = data.persons[JILMOVI_IDS.matej];
        // His sex from the family tree too (else it is a fact without a mark, and the row says "mixed").
        matej.researchOrigins = { ...matej.researchOrigins, sex: { kind: 'import', importId: 'I1' } };
        expect(personOriginSummary(data, matej, JILMOVI_RESEARCH_OPTS).allSameStep).toEqual({ step: 'import' });
        const html = page(data, { personId: JILMOVI_IDS.matej }, 'out');
        const row = html.slice(html.indexOf('<p class="pp-origin">'));
        expect(drawn(html.slice(0, html.indexOf('id="pp-sec-marks"')))).toHaveLength(1);
        expect(drawn(row.slice(0, row.indexOf('</p>')))).toHaveLength(1);
        expect(row).toContain('Family Tree Maker');
    });

    it('the setting off: no mark, no origin row, no key', () => {
        for (const mode of ['app', 'out'] as const) {
            const html = page(jilmoviResearchTree(), {}, mode, false);
            expect(html).not.toContain('data-fact-status');
            expect(html).not.toContain('class="pp-origin"');
            expect(html).not.toContain('id="pp-sec-marks"');
        }
    });

    it('a living person the output protects: no mark of hers, nor of the marriage to her (151)', () => {
        const data = jilmoviResearchTree();
        Object.assign(data.persons[JILMOVI_IDS.bozena], { birthDate: '1950', deathDate: undefined, childIds: [] });
        data.partnerships[JILMOVI_UNION].childIds = [];
        // Nothing dates her long ago: a later marriage and husband.
        data.partnerships[JILMOVI_UNION].startDate = '1975-02-02';
        Object.assign(data.persons[JILMOVI_IDS.josef], { birthDate: '1948-05-02', deathDate: '2010-03-11', events: [] });
        data.persons[JILMOVI_IDS.vaclav].parentIds = [JILMOVI_IDS.josef];
        expect(protectPersonPageTree(data, 'initials', NOW, 'cs').living.has(JILMOVI_IDS.bozena)).toBe(true);
        const josef = page(data, { privacy: 'initials' }, 'out');
        expect(drawn(josef)).not.toContain('marriage=human');
        expect(drawn(josef).length).toBeGreaterThan(0);
        const bozena = page(data, { privacy: 'initials', personId: JILMOVI_IDS.bozena }, 'out');
        expect(bozena).not.toContain('data-fact-status');
        expect(bozena).not.toContain('class="pp-origin"');
        // With the full output the marriage has its mark again.
        expect(drawn(page(data, {}, 'out'))).toContain('marriage=human');
    });

    it('glueMark keeps the last word (or link) and the pill together', () => {
        expect(glueMark('14. 3. 1878, <a href="#">Bělokamen čp. 16</a>', '<i>m</i>'))
            .toBe('14. 3. 1878, <span class="pp-nw"><a href="#">Bělokamen čp. 16</a><i>m</i></span>');
        expect(glueMark('⚭ 1903', '<i>m</i>')).toBe('⚭ <span class="pp-nw">1903<i>m</i></span>');
        expect(glueMark('rolník (kolem 1905)', '')).toBe('rolník (kolem 1905)');
        expect(glueMark('<span class="pn-main">Josef Kedlubna</span>', '<i>m</i>'))
            .toBe('<span class="pn-main">Josef <span class="pp-nw">Kedlubna<i>m</i></span></span>');
        // A double surname breaks after its hyphen; its last part keeps the mark.
        expect(glueMark('Božena Kedlubnová-Bramborníková', '<i>m</i>'))
            .toBe('Božena Kedlubnová-<span class="pp-nw">Bramborníková<i>m</i></span>');
    });
});

describe('the book draws the outputs\' mark of each fact (spec 167 §3)', () => {
    const NOW = new Date('2026-12-01T12:00:00Z');
    /** The book's person blocks by the name in their heading. */
    const personBlocks = (html: string): Map<string, string> => {
        const out = new Map<string, string>();
        for (const part of html.split('<section class="book-person"').slice(1)) {
            const name = /<h3>([^<]+)/.exec(part)?.[1]?.trim() ?? '';
            if (name) out.set(name, part.slice(0, part.indexOf('</section>')));
        }
        return out;
    };
    const drawn = (html: string): string[] =>
        [...html.matchAll(/data-fact-status="(\w+)"(?: data-dots="(\d)")? data-fact="([^"]+)"/g)]
            .map(m => `${m[3]}:${m[1] === 'proven' ? `proven${m[2]}` : m[1]}`);

    for (const [label, tree, opts] of [
        ['the research\'s tree', jilmoviResearchTree, JILMOVI_RESEARCH_OPTS],
        ['a tree without the origin', jilmoviPlainTree, JILMOVI_PLAIN_OPTS],
    ] as const) {
        it(`${label}: each person's facts carry outputFactMark's step, the marriage its own`, async () => {
            const { buildFamilyBook } = await import('../book.js');
            const data = tree();
            const html = buildFamilyBook(data, { lang: 'cs', privacy: 'full', reliability: true, detail: 'brief' }, { now: NOW, marks: opts });
            const blocks = personBlocks(html);
            // The book's one family describes the couple; the parent and the child are named only.
            for (const id of [JILMOVI_IDS.josef, JILMOVI_IDS.bozena]) {
                const p = data.persons[id];
                const block = blocks.get(`${p.firstName} ${p.lastName}`);
                expect(block, id).toBeDefined();
                const expected = personFactMarks(data, p, opts).filter(f => f.fact !== 'sex').map(f => `${f.fact}:${factMarkKey(f.mark)}`);
                expect(drawn(block!).sort(), id).toEqual(expected.sort());
            }
            const wed = /<div class="book-family-line">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? '';
            const union = data.partnerships[JILMOVI_UNION];
            expect(drawn(wed)).toEqual(partnershipFactMarks(data, union, opts).map(f => `${f.fact}:${factMarkKey(f.mark)}`));
        });
    }
});

describe('the family pages draw the person pages\' marks and one key (spec 167 §3)', () => {
    const NOW = new Date('2026-12-05T12:00:00Z');
    const drawn = (html: string): string[] =>
        [...html.matchAll(/data-fact-status="(\w+)"(?: data-dots="(\d)")?(?: data-fact="([^"]+)")?/g)]
            .map(m => `${m[3] ?? '?'}=${m[1] === 'proven' ? `proven${m[2]}` : m[1]}`);
    const set = async (data: StromData, reliability: boolean, privacy: 'full' | 'initials' = 'full') => {
        const { buildPageSet } = await import('../family-pages.js');
        return buildPageSet(data, { kind: 'tree' }, { lang: 'cs', now: NOW, privacy, groups: { reliability }, marks: JILMOVI_RESEARCH_OPTS });
    };

    it('each person page of the set: outputFactMark\'s step, the introduction the key, the footer its link', async () => {
        const { pageSetRenderedPages, renderPage } = await import('../family-pages-html.js');
        const data = jilmoviResearchTree();
        const s = await set(data, true);
        const pages = pageSetRenderedPages(s);
        const josefPage = pages.find(p => p.kind === 'person' && p.id === JILMOVI_IDS.josef)!;
        expect(josefPage).toBeDefined();
        const html = renderPage(s, josefPage.slug);
        const josef = data.persons[JILMOVI_IDS.josef];
        const union = data.partnerships[JILMOVI_UNION];
        const want = [
            ...personFactMarks(data, josef, JILMOVI_RESEARCH_OPTS).filter(f => f.fact !== 'sex').map(f => `${f.fact}=${factMarkKey(f.mark)}`),
            ...partnershipFactMarks(data, union, JILMOVI_RESEARCH_OPTS).map(f => `${f.fact}=${factMarkKey(f.mark)}`),
        ].sort();
        expect(drawn(html).sort()).toEqual(want);
        // No key on the person page (the set's one is on the introduction); its footer links there.
        expect(html).not.toContain('id="pp-sec-marks"');
        const intro = renderPage(s, s.introSlug);
        expect(intro).toContain(`id="${s.introSlug}--co-znacky-znamenaji"`);
        expect(intro).toContain(getStringsForLang('cs').familyPages.marksIntro);
        // The window's footer opens the introduction; the file's links to the key itself.
        expect(html).toContain(`<footer class="pp-foot"><button type="button" class="pp-link" data-sp-open="page:${s.introSlug}">Co značky znamenají</button></footer>`);
        const { buildPageSetHtml } = await import('../family-pages-html.js');
        const file = buildPageSetHtml(s);
        expect(file).toContain(`<a class="pp-link" href="#${s.introSlug}--co-znacky-znamenaji">Co značky znamenají</a>`);
        // The key lists only the shapes the set's pages drew.
        const key = /id="[^"]*--co-znacky-znamenaji"[\s\S]*?<\/section>/.exec(file)?.[0] ?? '';
        expect(key).toContain('data-fact-status="import"');
        expect(key).not.toContain('data-fact-status="cited"');
    });

    it('the option off: no mark, no key, no link anywhere in the file', async () => {
        const { buildPageSetHtml } = await import('../family-pages-html.js');
        const html = buildPageSetHtml(await set(jilmoviResearchTree(), false));
        expect(html).not.toContain('data-fact-status');
        expect(html).not.toContain('co-znacky-znamenaji');
        expect(html).not.toContain('class="pp-origin"');
        // On: the same file has them.
        const on = buildPageSetHtml(await set(jilmoviResearchTree(), true));
        expect(on).toContain('data-fact-status');
        expect(on).toContain('co-znacky-znamenaji');
    });

    it('a living person the set protects: no mark of hers, nor of the marriage to her (151)', async () => {
        const { pageSetRenderedPages, renderPage } = await import('../family-pages-html.js');
        const data = jilmoviResearchTree();
        Object.assign(data.persons[JILMOVI_IDS.bozena], { birthDate: '1950', deathDate: undefined, childIds: [] });
        data.partnerships[JILMOVI_UNION].childIds = [];
        data.partnerships[JILMOVI_UNION].startDate = '1975-02-02';
        Object.assign(data.persons[JILMOVI_IDS.josef], { birthDate: '1948-05-02', deathDate: '2010-03-11', events: [] });
        data.persons[JILMOVI_IDS.vaclav].parentIds = [JILMOVI_IDS.josef];
        const s = await set(data, true, 'initials');
        const all = pageSetRenderedPages(s).map(p => renderPage(s, p.slug)).join('\n');
        expect(drawn(all)).not.toContain('marriage=human');
        const josef = pageSetRenderedPages(s).find(p => p.kind === 'person' && p.id === JILMOVI_IDS.josef)!;
        expect(drawn(renderPage(s, josef.slug)).length).toBeGreaterThan(0);
        const bozena = pageSetRenderedPages(s).find(p => p.kind === 'person' && p.id === JILMOVI_IDS.bozena);
        if (bozena) expect(renderPage(s, bozena.slug)).not.toContain('data-fact-status');
    });
});

describe('the saved HTML leaves the reliability out when the choice is off (spec 167 §4)', () => {
    it('applyReliability(false): no origin, status, verification or import; values, citations and sources stay', async () => {
        const { applyReliability, applyContentOptions } = await import('../privacy.js');
        const data = jilmoviResearchTree();
        const josef = data.persons[JILMOVI_IDS.josef];
        josef.confirmed = { death: { at: '2026-11-01' } } as Person['confirmed'];
        josef.importId = 'I1';
        josef.importedValues = { birthDate: { value: '1878-05-02' } } as unknown as Person['importedValues'];
        josef.events![0].status = 'proven';
        josef.nameStatus = 'probable';
        const union = data.partnerships[JILMOVI_UNION];
        Object.assign(union, { startStatus: 'proven', confirmed: { marriage: { at: '2026-11-02' } }, researchVerify: { marriage: { checked: { result: 'proven', readers: 3, date: '2026-11-20' } } } });
        const before = structuredClone(data);
        const out = applyContentOptions(data, { photos: true, attachments: true, notes: true, sources: true, reliability: false });
        // The input is not touched.
        expect(data).toEqual(before);
        expect(out.imports).toBeUndefined();
        for (const h of [...Object.values(out.persons), ...Object.values(out.partnerships)] as unknown as Record<string, unknown>[]) {
            for (const k of ['researchOrigins', 'confirmed', 'researchVerify', 'importId', 'importedValues', 'importedParents',
                'nameStatus', 'marriedNameStatus', 'birthStatus', 'deathStatus', 'startStatus', 'endStatus']) expect(h[k], k).toBeUndefined();
            for (const e of (h.events as { status?: string }[] | undefined) ?? []) expect(e.status).toBeUndefined();
        }
        const j = out.persons[JILMOVI_IDS.josef];
        expect([j.firstName, j.lastName, j.birthDate, j.birthPlace, j.deathDate]).toEqual(['Josef', 'Kedlubna', '1878-05-02', 'Bělokamen čp. 16', '1941-03-11']);
        expect(j.birthSourceIds).toEqual(['S1']);
        expect(j.events![0]).toMatchObject({ id: 'e_josef_burial', date: '1941-03-14', place: 'Lipnovice' });
        expect(j.research?.conflicts).toHaveLength(1);
        expect(out.partnerships[JILMOVI_UNION]).toMatchObject({ startDate: '1903-02-10', startPlace: 'Lipnovice', sourceIds: ['S2'] });
        expect(Object.keys(out.sources ?? {})).toEqual(['S1', 'S2']);
        // No fact keeps a mark, whatever the options say.
        for (const opts of [JILMOVI_RESEARCH_OPTS, { ...JILMOVI_RESEARCH_OPTS, treeHasSources: false }]) {
            for (const p of Object.values(out.persons)) expect(personFactMarks(out, p, opts), p.id).toEqual([]);
            expect(partnershipFactMarks(out, out.partnerships[JILMOVI_UNION], opts)).toEqual([]);
        }
        // On (and not given): the data as they are.
        expect(applyReliability(structuredClone(before), true)).toEqual(before);
        expect(applyContentOptions(before, { photos: true, attachments: true, notes: true, sources: true, reliability: true }).persons[JILMOVI_IDS.josef].researchOrigins)
            .toEqual(before.persons[JILMOVI_IDS.josef].researchOrigins);
    });
});
