/**
 * The ancestor fan's page of the family book (spec 169 U2 §2, §4, §7): after
 * the contents with its rows in the contents and the side contents, the
 * generations 4–6, the print sizes of every label (≥ 6 pt), no page for a
 * centre without parents, the living protected in all four modes, a sparse
 * fan, a long name and the black-and-white legend's patterns. Invented data.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Partnership, PartnershipId, Person, PersonId, StromData } from '../types.js';
import { setLanguage } from '../strings.js';
import { buildFamilyBook } from '../book.js';
import { effectiveBookParts, type BookOptions } from '../book-options.js';
import { bookFanMmPerUnit, bookFanModel } from '../book-fan.js';
import type { FanStyle } from '../fan-colors.js';

const NOW = new Date('2026-11-20T12:00:00Z');
const id = (s: string) => s as PersonId;
const SURNAMES = ['Brslenák', 'Mochnáč', 'Třtinář', 'Pýrovský', 'Vratičník', 'Pelyňák', 'Hulovec', 'Šťovík'];
const MEN = ['Jaroš', 'Radoslav', 'Kvido', 'Lubor', 'Vendelín', 'Ctibor', 'Dobromil', 'Hostivít'];
const WOMEN = ['Jitřenka', 'Ludmila', 'Bohuslava', 'Radmila', 'Věnceslava', 'Kunhuta', 'Dobroslava', 'Zbyhněva'];

/** The surname key of ancestor `k` (Kekulé): a man takes his son's line, a woman her father's. */
function surnameOf(k: number): string {
    if (k % 2 === 1 && k > 1) return surnameOf(2 * k);
    let m = k;
    while (m > 2 && (m / 2) % 2 === 0) m /= 2;
    return m <= 2 ? 'Kvaskovský' : SURNAMES[(m / 2) % SURNAMES.length];
}

/**
 * Mira Kvaskovská (* 1990, living) and her ancestors up to the 7th generation by Kekulé number: the parents
 * Bořivoj (* 1960) and Hedvika (* 1962) living, everyone older dead. `gens` limits how far the tree goes
 * (a sparse fan); `long` gives the centre a 30-character name.
 */
function tree(o: { gens?: number; long?: boolean } = {}): StromData {
    const gens = o.gens ?? 7;
    const persons: Record<string, Person> = {};
    const partnerships: Record<string, Partnership> = {};
    const has = (k: number): boolean => k < Math.pow(2, gens);
    for (let k = 1; k < Math.pow(2, gens); k++) {
        const g = Math.floor(Math.log2(k));
        const male = k > 1 && k % 2 === 0;
        const birth = 1990 - g * 30 + (male ? 0 : 2);
        const first = k === 1 ? (o.long ? 'Mira Bohumila Věnceslava' : 'Mira') : k === 2 ? 'Bořivoj' : k === 3 ? 'Hedvika'
            : (male ? MEN : WOMEN)[k % 8];
        const last = surnameOf(k);
        persons[`a${k}`] = {
            id: id(`a${k}`), firstName: first, lastName: !male && k > 1 ? last.replace(/ý$/, 'á') : k === 1 ? 'Kvaskovská' : last,
            gender: k === 1 || !male ? 'female' : 'male', isPlaceholder: false, birthDate: String(birth),
            ...(g >= 2 ? { deathDate: String(birth + 70) } : {}),
            parentIds: [has(2 * k) ? id(`a${2 * k}`) : null, has(2 * k + 1) ? id(`a${2 * k + 1}`) : null].filter((x): x is PersonId => !!x),
            childIds: k > 1 ? [id(`a${Math.floor(k / 2)}`)] : [],
            partnerships: [],
        } as Person;
    }
    for (let k = 2; k < Math.pow(2, gens); k += 2) {
        const uid = `u${k}` as PartnershipId;
        partnerships[uid] = { id: uid, person1Id: id(`a${k}`), person2Id: id(`a${k + 1}`), status: 'married', childIds: [id(`a${k / 2}`)] } as Partnership;
        persons[`a${k}`].partnerships = [uid];
        persons[`a${k + 1}`].partnerships = [uid];
    }
    return { version: 28, persons, partnerships, sources: {}, defaultPersonId: id('a1') } as unknown as StromData;
}

const fanOn = (o: Partial<BookOptions> = {}): Partial<BookOptions> =>
    ({ parts: { ...effectivePartsBase(), fan: true }, fanCenter: id('a1'), ...o });
function effectivePartsBase(): BookOptions['parts'] {
    return { toc: true, tree: false, fan: false, families: true, story: false, chart: false, history: false, sources: false, media: false,
        materials: false, smallRods: true, houses: false, index: true, houseIndex: false };
}
const book = (data: StromData, o: Partial<BookOptions> = {}, style: FanStyle = 'color'): string =>
    buildFamilyBook(data, { lang: 'cs', privacy: 'full', ...o }, { now: NOW, dateLabel: 'sestaveno 20. 11. 2026', fanLook: { style, kekule: false } });
const fanOf = (html: string): string => {
    const a = html.indexOf('id="book-fan"');
    return a < 0 ? '' : html.slice(html.lastIndexOf('<section', a), html.indexOf('</section>', a));
};

beforeAll(() => setLanguage('cs'));
afterAll(() => setLanguage('cs'));

describe('the book\'s ancestor fan page (spec 169 §2)', () => {
    it('stands after the contents, with its rows in the contents and the side contents; off by default', () => {
        const html = book(tree(), fanOn());
        const fan = fanOf(html);
        expect(fan).toContain('class="book-sheet book-fan"');
        expect(fan).toContain('<h2 id="book-fan-h">Vějíř předků – Mira Kvaskovská</h2>');
        expect(html).toMatch(/<li class="book-toc-rod"><a href="#book-fan">Vějíř předků<\/a><\/li>/);
        expect(html.match(/href="#book-fan"/g)!.length).toBeGreaterThanOrEqual(2);
        expect(html.indexOf('id="book-fan"')).toBeGreaterThan(html.indexOf('book-toc'));
        expect(html.indexOf('id="book-fan"')).toBeLessThan(html.indexOf('id="kap-'));
        // The zoom script travels with the page.
        expect(html).toContain('data-fan-zoom-act');
        const off = book(tree());
        expect(off).not.toContain('id="book-fan"');
        expect(off).not.toContain('href="#book-fan"');
    });

    it.each([4, 5, 6])('%i generations: Kekulé numbers up to 2^(g+1)−1, every label at least 6 pt in print', (g) => {
        const data = tree();
        const fan = fanOf(book(data, fanOn({ fanGenerations: g })));
        const nums = [...fan.matchAll(/data-fan-ahnentafel="(\d+)"/g)].map(m => Number(m[1]));
        expect(Math.max(...nums)).toBe(Math.pow(2, g + 1) - 1);
        const mm = bookFanMmPerUnit(bookFanModel(data, id('a1'), g)!);
        const sizes = [...fan.matchAll(/<text[^>]*font-size="([\d.]+)"/g)].map(m => Number(m[1]) * mm / 0.352778);
        expect(sizes.length).toBeGreaterThan(0);
        expect(Math.min(...sizes)).toBeGreaterThanOrEqual(6 - 0.01);
        expect(fan).toContain(`${g} generac`);
    });

    it('an out-of-range number of generations is clamped to 4–6', () => {
        const nums = (g: number): number => Math.max(...[...fanOf(book(tree(), fanOn({ fanGenerations: g })))
            .matchAll(/data-fan-ahnentafel="(\d+)"/g)].map(m => Number(m[1])));
        expect(nums(2)).toBe(31);
        expect(nums(9)).toBe(127);
    });

    it('a centre without known parents: no page, no rows', () => {
        const data = tree();
        const html = book(data, fanOn({ fanCenter: id('a64') }));
        expect(html).not.toContain('id="book-fan"');
        expect(html).not.toContain('href="#book-fan"');
    });

    it('a sparse fan: the known ones counted, the unknown places blank; a long name in the heading', () => {
        const html = book(tree({ gens: 3, long: true }), fanOn());
        const fan = fanOf(html);
        expect(fan).toContain('Vějíř předků – Mira Bohumila Věnceslava Kvaskovská');
        // 5 generations: 6 known (parents and grandparents) of 62 places.
        expect(fan).toContain('6 známých ze 62');
        // As the poster (editable: false): the unknown places are left blank, no "add" sectors.
        expect(fan).not.toContain('fan-empty');
        expect(fan).not.toContain('data-fan-add');
        expect(Math.max(...[...fan.matchAll(/data-fan-ahnentafel="(\d+)"/g)].map(m => Number(m[1])))).toBe(7);
    });

    it('a sector of a person with a chapter links to it; the tap hint goes with the links', () => {
        const fan = fanOf(book(tree(), fanOn()));
        const hrefs = [...fan.matchAll(/<a [^>]*href="(#[^"]+)"/g)].map(m => m[1]);
        expect(hrefs.length).toBeGreaterThan(0);
        for (const h of hrefs) expect(h).toMatch(/^#(kap-\d+|book-others)$/);
        expect(fan).toContain('class="book-fan-tap"');
    });

    it('the black-and-white style: the legend\'s swatches carry the patterns; antique sets the serif legend', () => {
        const mono = fanOf(book(tree(), fanOn(), 'mono'));
        expect(mono).toContain('book-fan-legend');
        expect(mono).toMatch(/book-fan-sw book-fan-sw--pat[^>]*><svg[^>]*><defs><pattern id="bookfan-lp-/);
        const color = fanOf(book(tree(), fanOn(), 'color'));
        expect(color).toMatch(/class="book-fan-sw" aria-hidden="true" style="--sw:/);
        expect(fanOf(book(tree(), fanOn(), 'antique'))).toContain('book-fan--serif');
    });
});

describe('the fan page protects the living (spec 169 §4)', () => {
    const LIVING = ['Mira', 'Bořivoj', 'Hedvika'];
    const YEARS = ['1990', '1960', '1962'];
    it.each(['initials', 'anonymous', 'minimal', 'omit'] as const)('%s: no name or date of the living in the fan', (privacy) => {
        const fan = fanOf(book(tree(), fanOn({ privacy })));
        expect(fan).not.toBe('');
        for (const n of LIVING) expect(fan).not.toContain(n);
        expect(fan).not.toContain('Mira Kvaskovská');
        // Initials keep the year of birth, as the rest of the book ("M. K." / "* 1990"); the other modes no date.
        if (privacy === 'initials') expect(fan).toContain('>M. K.<');
        else for (const y of YEARS) expect(fan).not.toContain(y);
        // The dead ancestors stay, with their names.
        expect(fan).toContain('Kvaskovský');
    });

    it('omit: the living as empty outlines, the heading without a name, no link of theirs', () => {
        const fan = fanOf(book(tree(), fanOn({ privacy: 'omit' })));
        expect(fan).toContain('<h2 id="book-fan-h">Vějíř předků</h2>');
        expect(fan).toContain('fan-sector--off');
        expect(fan).not.toContain('data-fan-person="a2"');
        expect(fan).not.toContain('data-fan-person="a3"');
        expect(fan).toContain('data-fan-person="a4"');
    });

    it('omit with only living ancestors: no page', () => {
        const html = book(tree({ gens: 2 }), fanOn({ privacy: 'omit' }));
        expect(html).not.toContain('id="book-fan"');
        expect(html).not.toContain('href="#book-fan"');
    });
});
