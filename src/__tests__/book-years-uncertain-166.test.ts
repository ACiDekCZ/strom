/**
 * The book writes a year as it is known (spec 166 C19, visual check X2): the
 * title page, the dialog's cover, a lineage's period and its "Where the line
 * lived" axis keep the estimate of the record a span starts or ends with
 * ("~1798–1861"), as the family pages do. All people are invented.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { buildFamilyBook, bookTitlePage } from '../book.js';
import { defaultBookOptions } from '../book-options.js';
import { buildPersonPageBody, preparePersonPageData, PERSON_PAGE_ALL_GROUPS, type PersonPageOptions } from '../person-page.js';
import { joinYearSpans, widenYearSpan, yearSpanOf, yearSpanText } from '../dates.js';
import type { Gender, Partnership, PartnershipId, Person, PersonId, StromData } from '../types.js';

const NOW = new Date(2026, 11, 4, 14, 0, 0);
const ENV = { now: NOW, dateLabel: '4.12.2026' };

function p(id: string, first: string, last: string, gender: Gender, o: Partial<Person> = {}): Person {
    return {
        id: id as PersonId, firstName: first, lastName: last, gender, isPlaceholder: false,
        parentIds: [], childIds: [], partnerships: [], ...o,
    } as Person;
}

/**
 * Brunhart Quastlinger, born about 1798 in Altweil, and Lisandra Fenchelmoor (born 1802–1804, died before
 * 1850), married 1823; three children, the last born about 1829; the son Taddeo and Quirina with two
 * children. Lisandra's father Ansgarius (about 1775) makes the small lineage Fenchelmoor.
 */
export function quastTree(): StromData {
    const people: Person[] = [
        p('brunhart', 'Brunhart', 'Quastlinger', 'male', { birthDate: '~1798', birthPlace: 'Altweil', deathDate: '1861-01-17', deathPlace: 'Altweil',
            partnerships: ['u1' as PartnershipId], childIds: ['taddeo', 'mirabel', 'jorinde'] as PersonId[] }),
        p('lisandra', 'Lisandra', 'Fenchelmoor', 'female', { birthDate: '1802..1804', birthPlace: 'Altweil', deathDate: '<1850', deathPlace: 'Altweil',
            partnerships: ['u1' as PartnershipId], parentIds: ['ansgarius'] as PersonId[], childIds: ['taddeo', 'mirabel', 'jorinde'] as PersonId[] }),
        p('ansgarius', 'Ansgarius', 'Fenchelmoor', 'male', { birthDate: '~1775', deathDate: '1840', childIds: ['lisandra'] as PersonId[] }),
        p('taddeo', 'Taddeo', 'Quastlinger', 'male', { birthDate: '1825-03-14', birthPlace: 'Altweil', deathDate: '1899', deathPlace: 'Neustein',
            parentIds: ['brunhart', 'lisandra'] as PersonId[], partnerships: ['u2' as PartnershipId], childIds: ['bonifaz', 'edeltraut'] as PersonId[] }),
        p('mirabel', 'Mirabel', 'Quastlinger', 'female', { birthDate: '1827', deathDate: '1900', parentIds: ['brunhart', 'lisandra'] as PersonId[] }),
        p('jorinde', 'Jorinde', 'Quastlinger', 'female', { birthDate: '~1829', deathDate: '>1880', parentIds: ['brunhart', 'lisandra'] as PersonId[],
            partnerships: ['u3' as PartnershipId] }),
        p('kasimiro', 'Kasimiro', 'Brunhart', 'male', { birthDate: '1826', deathDate: '1890', partnerships: ['u3' as PartnershipId] }),
        p('quirina', 'Quirina', 'Ludmira', 'female', { birthDate: '1830', deathDate: '1910', partnerships: ['u2' as PartnershipId],
            childIds: ['bonifaz', 'edeltraut'] as PersonId[] }),
        p('bonifaz', 'Bonifaz', 'Quastlinger', 'male', { birthDate: '1851', deathDate: '1920', birthPlace: 'Neustein', parentIds: ['taddeo', 'quirina'] as PersonId[] }),
        p('edeltraut', 'Edeltraut', 'Quastlinger', 'female', { birthDate: '1853', deathDate: '1930', birthPlace: 'Neustein', parentIds: ['taddeo', 'quirina'] as PersonId[] }),
    ];
    const unions: Partnership[] = [
        { id: 'u1' as PartnershipId, person1Id: 'brunhart' as PersonId, person2Id: 'lisandra' as PersonId, status: 'married', startDate: '1823', startPlace: 'Altweil',
            childIds: ['taddeo', 'mirabel', 'jorinde'] as PersonId[] },
        { id: 'u2' as PartnershipId, person1Id: 'taddeo' as PersonId, person2Id: 'quirina' as PersonId, status: 'married', startDate: '1850-06-02', startPlace: 'Altweil',
            childIds: ['bonifaz', 'edeltraut'] as PersonId[] },
        // Jorinde and Kasimiro lived together unmarried.
        { id: 'u3' as PartnershipId, person1Id: 'kasimiro' as PersonId, person2Id: 'jorinde' as PersonId, status: 'partners', startDate: '1852',
            childIds: [] },
    ];
    return {
        persons: Object.fromEntries(people.map(x => [x.id, x])) as StromData['persons'],
        partnerships: Object.fromEntries(unions.map(x => [x.id, x])) as StromData['partnerships'],
    } as StromData;
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('a span of years keeps the estimate of its ends (dates.ts)', () => {
    it('each end as its record says it, an exact date winning a tie', () => {
        expect(yearSpanText(yearSpanOf(['1861', '~1798', '1823'])!)).toBe('~1798–1861');
        expect(yearSpanText(yearSpanOf(['~1798', '1798', '1850'])!)).toBe('1798–1850');
        expect(yearSpanText(yearSpanOf(['1830', '<1850'])!)).toBe('1830–<1850');
        // A range or a period counts by its start: a bound of a span is no span.
        expect(yearSpanText(yearSpanOf(['1802..1804'])!)).toBe('1802');
        expect(yearSpanText(yearSpanOf(['1869..1899', '2004'])!)).toBe('1869–2004');
        expect(yearSpanText(yearSpanOf(['1910/1930', '~1950'])!)).toBe('1910–~1950');
        expect(yearSpanText({ from: 1802, to: 1850, fromLabel: '1802–1804', toLabel: '1850' })).toBe('1802–1804 – 1850');
        expect(yearSpanText(yearSpanOf(['~1805'])!)).toBe('~1805');
        expect(yearSpanOf(['', undefined, 'unknown'])).toBeNull();
        expect(widenYearSpan(null, '1900')).toEqual({ from: 1900, to: 1900, fromLabel: '1900', toLabel: '1900' });
        expect(yearSpanText(joinYearSpans([{ from: 1798, to: 1850, fromLabel: '~1798', toLabel: '1850' }, { from: 1810, to: 1861 }])!)).toBe('~1798–1861');
        expect(yearSpanText({ from: 1798, to: 1861 })).toBe('1798–1861');
    });
});

describe('the book\'s title page, cover and lineage keep the estimates (spec 166 C19, X2 §1)', () => {
    const options = { ...defaultBookOptions('de'), privacy: 'full' as const };

    it('the title page and the dialog\'s cover: "~1798–1930"', () => {
        const data = quastTree();
        expect(bookTitlePage(data, options, { now: NOW }).period).toBe('~1798–1930');
        const html = buildFamilyBook(data, options, ENV);
        expect(html).toContain('<div class="book-title-sub">~1798–1930</div>');
    });

    it('the lineage\'s period and the ends of its "Where the line lived" axis', () => {
        const html = buildFamilyBook(quastTree(), options, ENV);
        expect(html).toContain('~1798–1930 (ältestes und jüngstes belegtes Jahr)');
        const places = html.slice(html.indexOf('class="book-places"'));
        expect(places).toMatch(/<div class="book-place-years"><span>~1798<\/span><span>1899<\/span><\/div>/);
        expect(places).toContain('title="~1798–1861"');
        expect(html).not.toMatch(/<div class="book-place-years"><span>1798</);
    });
});

/** The text of a person's chronology in the book: the segments' titles with their years, the year cells. */
function chronology(html: string, name: string): string {
    const at = html.indexOf(`${name}</`);
    const start = html.indexOf('class="pp-seg', at);
    const end = html.indexOf('</article>', start);
    return html.slice(start, end);
}

describe('the book\'s chronology keeps the estimates (spec 166 C19, X2 §2)', () => {
    const options = { ...defaultBookOptions('de'), privacy: 'full' as const };

    it('a birth about 1798: "vor der Heirat ~1798", the row "um 1798"', () => {
        const html = buildFamilyBook(quastTree(), options, ENV);
        const peter = chronology(html, 'Brunhart Quastlinger');
        expect(peter).toMatch(/<span class="pp-seg-years">~1798<\/span>/);
        expect(peter).toContain('<span class="pp-y"><span class="pp-yr"><small>um</small><b>1798</b></span></span>');
        expect(peter).not.toMatch(/<span class="pp-y">1798<\/span>/);
        expect(peter).toMatch(/<span class="pp-seg-years">1823–1861<\/span>/);
    });

    it('a birth between 1802 and 1804, a death before 1850', () => {
        const html = buildFamilyBook(quastTree(), options, ENV);
        const lisandra = chronology(html, 'Lisandra Fenchelmoor');
        expect(lisandra).toMatch(/<span class="pp-seg-years">1802–1804<\/span>/);
        expect(lisandra).toMatch(/<span class="pp-seg-years">1823–&lt;1850<\/span>/);
        expect(lisandra).toContain('<small>vor</small><b>1850</b>');
    });

    it('a child born about 1829 in the parent\'s rows', () => {
        // Rows 'all': every child's birth has its row; the year cell of Jorinde's says "um 1829".
        const html = buildFamilyBook(quastTree(), { ...options, detail: 'all' }, ENV);
        const peter = chronology(html, 'Brunhart Quastlinger');
        expect(peter).toContain('<span class="pp-y"><span class="pp-yr"><small>um</small><b>1829</b></span></span>');
    });
});

describe('the life chart\'s lines keep the estimate of a death (spec 166 C19, X2 §3)', () => {
    it('"Lisandra · † <1850", a line going on "Jorinde · † >1880 →"', () => {
        const html = buildFamilyBook(quastTree(), { ...defaultBookOptions('de'), privacy: 'full' }, ENV);
        const at = html.indexOf('Brunhart Quastlinger</');
        const chart = html.slice(html.indexOf('pp-ch-', at), html.indexOf('class="pp-seg', at));
        expect(chart).toContain('<span class="pp-ch-lb">Lisandra · † &lt;1850</span>');
        expect(chart).toContain('<span class="pp-ch-lb">Jorinde · † &gt;1880 →</span>');
        expect(chart).not.toContain('† 1850');
    });
});

describe('"Other families" keeps the estimates (spec 166 C19, X2 §4)', () => {
    it('the small lineage\'s period and its oldest person\'s year: "~1775–<1850", "(~1775)"', () => {
        const html = buildFamilyBook(quastTree(), { ...defaultBookOptions('de'), privacy: 'full' }, ENV);
        const small = html.slice(html.indexOf('<p class="book-small-rod"><strong>Fenchelmoor'));
        expect(small).toMatch(/^<p class="book-small-rod"><strong>Fenchelmoor<\/strong> · ~1775–&lt;1850 · /);
        expect(small).toMatch(/Älteste Person: [^]*?Ansgarius Fenchelmoor[^]*? \(~1775\)\./);
    });
});

/** A person's section of the book, from the heading with the name to the section's end. */
function personSection(html: string, name: string): string {
    const start = html.indexOf(`<h3>${name} `);
    return start < 0 ? '' : html.slice(start, html.indexOf('</section>', start));
}

describe('"more children until" in the book\'s chronology (spec 166 D1, C19, X2 §5)', () => {
    it('German says one more child in the singular, the last child\'s year with its estimate', () => {
        const html = buildFamilyBook(quastTree(), { ...defaultBookOptions('de'), privacy: 'full' }, ENV);
        expect(personSection(html, 'Brunhart Quastlinger')).toContain('· 2 weitere Kinder bis ~1829</span>');
        expect(personSection(html, 'Taddeo Quastlinger')).toContain('· 1 weiteres Kind bis 1853</span>');
        expect(html).not.toContain('weitere 1 Kind');
    });

    it('English and Czech the same way', () => {
        const en = buildFamilyBook(quastTree(), { ...defaultBookOptions('en'), privacy: 'full' }, ENV);
        expect(personSection(en, 'Brunhart Quastlinger')).toContain('· 2 more children until ~1829</span>');
        expect(personSection(en, 'Taddeo Quastlinger')).toContain('· 1 more child until 1853</span>');
        const cs = buildFamilyBook(quastTree(), { ...defaultBookOptions('cs'), privacy: 'full' }, ENV);
        expect(personSection(cs, 'Brunhart Quastlinger')).toContain('· dál 2 děti do ~1829</span>');
    });
});

describe('a couple that never married in the person page\'s chronology (spec 166 D2, X2 §6)', () => {
    it('her own row and her father\'s: a relationship began, no wedding', () => {
        const data = quastTree();
        const page = (personId: string): string => {
            const op: PersonPageOptions = {
                personId: personId as PersonId, lang: 'de', mode: 'app', links: 'app', groups: { ...PERSON_PAGE_ALL_GROUPS },
                privacy: 'full', toggles: { history: false, childEvents: true }, research: false, now: ENV.now,
            };
            return buildPersonPageBody(preparePersonPageData(data, op), op).replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ');
        };
        const own = page('jorinde');
        expect(own).toContain('Beginn der Beziehung — Partner Kasimiro Brunhart');
        expect(own).not.toContain('Heirat — Partner');
        const father = page('brunhart');
        expect(father).toContain('Tochter Jorinde Quastlinger ging eine Beziehung ein');
        expect(father).not.toContain('Jorinde Quastlinger hat geheiratet');
        // Her brother's wedding stays a wedding.
        expect(father).toContain('Sohn Taddeo Quastlinger hat geheiratet');
    });
});
