/**
 * The facts' reliability marks in the family book (spec 167 §3): the switch off leaves no trace, on gives each fact
 * its mark and the sheet "How to read this book" (after the contents, else after the title page) with the key and
 * the table of reliabilityCounts; a protected person has no mark and is not counted. The fictional tree Jilmovi.
 */

import { describe, it, expect } from 'vitest';
import { buildFamilyBook } from '../book.js';
import { defaultBookParts, estimateBook } from '../book-options.js';
import { reliabilityCounts } from '../reliability.js';
import { getStringsForLang } from '../strings.js';
import type { Person, StromData } from '../types.js';
import { JILMOVI_IDS, JILMOVI_PLAIN_OPTS, JILMOVI_RESEARCH_OPTS, JILMOVI_UNION, jilmoviPlainTree, jilmoviResearchTree } from './helpers/jilmovi-167.js';

const NOW = new Date('2026-12-01T12:00:00Z');
const count = (html: string, needle: string): number => html.split(needle).length - 1;
/** The table's rows: [the pill's step, the count]. */
const tableRows = (html: string): [string, number][] => {
    const table = /<table class="book-proof">([\s\S]*?)<\/table>/.exec(html)?.[1] ?? '';
    return [...table.matchAll(/<tr><td>(?:<span[^>]*data-fact-status="(\w+)"(?: data-dots="(\d)")?[\s\S]*?)?<\/td><td>[^<]*<\/td><td class="r">(\d+)<\/td>/g)]
        .map(m => [m[1] ? (m[1] === 'proven' ? `proven${m[2]}` : m[1]) : 'unmarked', Number(m[3])]);
};

describe('the book with the facts\' marks off', () => {
    it('leaves no trace of them: no pill, no sheet, no entry in the contents', () => {
        for (const reliability of [false, undefined]) {
            const html = buildFamilyBook(jilmoviResearchTree(), { lang: 'cs', privacy: 'full', ...(reliability === false ? { reliability } : {}) },
                { now: NOW, marks: JILMOVI_RESEARCH_OPTS });
            expect(count(html, 'class="fact-status')).toBe(0);
            expect(count(html, 'id="book-howto"')).toBe(0);
            expect(count(html, '#book-howto')).toBe(0);
            expect(count(html, 'class="book-legend')).toBe(0);
            expect(count(html, 'class="book-proof')).toBe(0);
            expect(count(html, 'book-nw"')).toBe(0);
            // The research's conflict stays for researchers only.
            expect(count(html, 'book-dot-half"')).toBe(0);
        }
        const research = buildFamilyBook(jilmoviResearchTree(), { lang: 'cs', privacy: 'full', research: true }, { now: NOW });
        expect(count(research, 'class="fact-status')).toBe(0);
        expect(count(research, 'book-dot-half"')).toBe(1);
        expect(research).not.toContain('doloženo<');
    });
});

describe('the book with the facts\' marks on', () => {
    const build = (data: StromData, extra: Record<string, unknown> = {}, lang: 'cs' | 'en' | 'de' | 'pl' = 'cs', opts = JILMOVI_RESEARCH_OPTS): string =>
        buildFamilyBook(data, { lang, privacy: 'full', reliability: true, ...extra }, { now: NOW, marks: opts });

    it('"How to read this book" right after the contents, first in the contents and the side contents', () => {
        const html = build(jilmoviResearchTree());
        const main = html.slice(html.indexOf('<main'));
        expect(main.indexOf('id="book-toc"')).toBeLessThan(main.indexOf('id="book-howto"'));
        expect(main.indexOf('id="book-howto"')).toBeLessThan(main.indexOf('id="rod-1"'));
        expect(/<ol><li class="book-toc-rod"><a href="#book-howto">Jak číst knihu<\/a><\/li>/.test(html)).toBe(true);
        const side = html.slice(0, html.indexOf('<main'));
        expect(side.indexOf('#book-toc')).toBeLessThan(side.indexOf('#book-howto'));
        // The key: the marks the book drew and the conflict's half dot.
        const key = /<dl class="book-legend">([\s\S]*?)<\/dl>/.exec(html)?.[1] ?? '';
        expect([...key.matchAll(/data-fact-status="(\w+)"/g)].map(m => m[1])).toEqual(['human', 'proven', 'probable', 'import']);
        expect(key).toContain('book-dot-half');
        // The references' sentence with the Sources part only.
        expect(html).toContain('Odkazy P1, P2');
        expect(build(jilmoviResearchTree(), { parts: { ...defaultBookParts(), sources: false } })).not.toContain('Odkazy P1, P2');
    });

    it('without the contents the sheet stands after the title page', () => {
        const html = build(jilmoviResearchTree(), { parts: { ...defaultBookParts(), toc: false } });
        const main = html.slice(html.indexOf('<main'));
        expect(main.indexOf('id="book-title-page"')).toBeLessThan(main.indexOf('id="book-howto"'));
        expect(main.indexOf('id="book-howto"')).toBeLessThan(main.indexOf('id="rod-1"'));
        expect(html).not.toContain('id="book-toc"');
    });

    it('the table and the sentence are reliabilityCounts of the people the book describes', () => {
        for (const [tree, opts] of [[jilmoviResearchTree, JILMOVI_RESEARCH_OPTS], [jilmoviPlainTree, JILMOVI_PLAIN_OPTS]] as const) {
            const data = tree();
            const html = build(data, {}, 'cs', opts);
            const counts = reliabilityCounts(data, [JILMOVI_IDS.josef, JILMOVI_IDS.bozena], 'all', opts);
            const expected: [string, number][] = counts.rows.map(r => [r.key, r.count]);
            if (counts.unmarked) expected.push(['unmarked', counts.unmarked]);
            expect(tableRows(html)).toEqual(expected);
            const pct = String(Math.round(counts.sourced * 100 / counts.facts));
            expect(html).toContain(getStringsForLang('cs').book.proofSum(counts.facts, counts.sourced, pct, counts.human));
        }
        expect(build(jilmoviResearchTree())).toContain('Z 8 údajů v knize má pramen 2 (25 %), 1 potvrdil člověk.');
    });

    it('a protected living person: no mark, not in the key nor in the counts; nor the couple\'s marriage', () => {
        const data = jilmoviResearchTree();
        // Božena living (born 1990, married 2015, her son born 2016).
        const bozena = data.persons[JILMOVI_IDS.bozena] as Person;
        data.persons[JILMOVI_IDS.bozena] = { ...bozena, birthDate: '1990', deathDate: undefined } as Person;
        data.persons[JILMOVI_IDS.vaclav] = { ...data.persons[JILMOVI_IDS.vaclav], birthDate: '2016' } as Person;
        data.partnerships[JILMOVI_UNION] = { ...data.partnerships[JILMOVI_UNION], startDate: '2015-06-01' };
        const html = buildFamilyBook(data, { lang: 'cs', privacy: 'initials', reliability: true }, { now: NOW, marks: JILMOVI_RESEARCH_OPTS });
        const wed = /<div class="book-family-line">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? '';
        expect(wed).not.toContain('fact-status');
        const drawn = [...html.matchAll(/data-fact="([^"]+)"/g)].map(m => m[1]);
        expect(drawn.sort()).toEqual(['birth', 'death', 'event:e_josef_burial', 'name']);
        const josef = { ...data.persons[JILMOVI_IDS.josef], partnerships: [] } as Person;
        const counts = reliabilityCounts({ ...data, persons: { ...data.persons, [josef.id]: josef } }, [josef.id], 'all', JILMOVI_RESEARCH_OPTS);
        expect(tableRows(html)).toEqual(counts.rows.map(r => [r.key, r.count]));
        expect(counts.facts).toBe(4);
        const key = /<dl class="book-legend">([\s\S]*?)<\/dl>/.exec(html)?.[1] ?? '';
        expect(key).not.toContain('probable');
        expect(key).not.toContain('human');
    });

    it('every language writes the sheet; the estimate counts its page and lists it first', () => {
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            const B = getStringsForLang(lang).book;
            const html = build(jilmoviResearchTree(), {}, lang);
            expect(html).toContain(`<h2>${B.howto}</h2>`);
            expect(html).toContain(`<th>${B.proofCols.mark}</th>`);
        }
        const data = jilmoviResearchTree();
        const off = estimateBook(data, { ...buildOptions(), reliability: false }, {});
        const on = estimateBook(data, { ...buildOptions(), reliability: true }, {});
        expect(on.outline[0]).toBe(getStringsForLang('cs').book.howto);
        expect(off.outline).not.toContain(getStringsForLang('cs').book.howto);
        expect(on.pages).toBeGreaterThanOrEqual(off.pages);
    });
});

function buildOptions() {
    return { selection: { kind: 'tree' as const }, parts: defaultBookParts(), detail: 'normal' as const, notes: false, research: false, reliability: false, privacy: 'full' as const, lang: 'cs' as const };
}
