/**
 * "Leave out the living" in the text outputs (spec 151 P2, story 4): the
 * family book, the linked pages, a house page and a person page are told
 * from the tree without the living — no name, no "Living person" in any
 * language, no chapter of a couple of the living, no "is the son of", no
 * count of them — while the deceased stay whole. Who is living is judged on
 * the whole tree, never again on the tree without them. Over a small
 * fictional family and the app's demo tree.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildFamilyBookSteps, bookTitlePage } from '../book.js';
import type { BookSelectionSpec } from '../book-model.js';
import { defaultBookOptions } from '../book-options.js';
import { buildPageSet } from '../family-pages.js';
import { buildPageSetHtml } from '../family-pages-html.js';
import {
    PERSON_PAGE_ALL_GROUPS, buildPersonPageDocument, preparePersonPageData, protectPersonPageTree, type PersonPageOptions,
} from '../person-page.js';
import { buildHousePageDocument } from '../house-page.js';
import { collectHouses } from '../houses.js';
import { omitLivingForText, protectedPersonIds, type PrivacyMode } from '../privacy.js';
import { getDemoTree } from '../demo-tree.js';
import { getStringsForLang } from '../strings.js';
import type { Language } from '../strings.js';
import type { Partnership, PartnershipId, Person, PersonId, StromData } from '../types.js';
import { HOUSE_ID, HOUSE_NOW, LIVING_NAME, houseResearch, houseTree } from './helpers/house-book-fixture.js';

const NOW = new Date('2026-06-15T12:00:00Z');
const YEAR = 2026;
const LANGS: Language[] = ['en', 'cs', 'de', 'pl'];
/** "Living person" in every language: none of them in an output under "Leave out the living". */
const LIVING_WORDS = LANGS.map(l => getStringsForLang(l).privacy.livingPerson);

function person(id: string, firstName: string, lastName: string, over: Partial<Person> = {}): Person {
    return { id: id as PersonId, firstName, lastName, gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...over };
}

/**
 * A fictional family:
 * - u1 Bartholomew Quillfeather 1880–1950 × Melisande Brannigan 1885–1960 (deceased); son Ambrose
 * - u2 Ezekiel Thistlewood × Wendeline Fitzwarren, no dates of their own: dated only by their daughter
 *   Quenburga (1925, living) — deceased on the whole tree, "living" on a tree without her
 * - u3 Ambrose 1910–1990 × Quenburga (living): Thorvaldo 1955 (living), Peregrine 1956–1957
 * - u4 Thorvaldo × Henrietta Marchbanks 1957 (both living): Florizel 1985 (living) — a family of the living only
 * Bartholomew's burial names Thorvaldo as a witness.
 */
function family(): StromData {
    const P: Record<string, Person> = {
        bart: person('bart', 'Bartholomew', 'Quillfeather', { birthDate: '1880', deathDate: '1950',
            events: [{ id: 'ev1', type: 'burial', date: '1950', place: 'Harrowgate', participants: [{ personId: 'cor' as PersonId, name: 'Thorvaldo Quillfeather', role: 'witness' }] }] as Person['events'] }),
        leo: person('leo', 'Melisande', 'Brannigan', { gender: 'female', birthDate: '1885', deathDate: '1960' }),
        ezek: person('ezek', 'Ezekiel', 'Thistlewood'),
        wend: person('wend', 'Wendeline', 'Fitzwarren', { gender: 'female' }),
        amb: person('amb', 'Ambrose', 'Quillfeather', { birthDate: '1910', deathDate: '1990' }),
        wil: person('wil', 'Quenburga', 'Thistlewood', { gender: 'female', birthDate: '1925' }),
        cor: person('cor', 'Thorvaldo', 'Quillfeather', { birthDate: '1955' }),
        per: person('per', 'Peregrine', 'Quillfeather', { birthDate: '1956', deathDate: '1957' }),
        hen: person('hen', 'Henrietta', 'Marchbanks', { gender: 'female', birthDate: '1957' }),
        ign: person('ign', 'Florizel', 'Quillfeather', { birthDate: '1985' }),
    };
    const U: Record<string, Partnership> = {};
    const couple = (id: string, a: string, b: string, kids: string[], over: Partial<Partnership> = {}): void => {
        U[id] = { id: id as PartnershipId, person1Id: a as PersonId, person2Id: b as PersonId, childIds: kids as PersonId[], status: 'married', ...over };
        P[a].partnerships.push(id as PartnershipId);
        P[b].partnerships.push(id as PartnershipId);
        for (const k of kids) {
            P[k].parentIds.push(a as PersonId, b as PersonId);
            P[a].childIds.push(k as PersonId);
            P[b].childIds.push(k as PersonId);
        }
    };
    couple('u1', 'bart', 'leo', ['amb'], { startDate: '1908' });
    couple('u2', 'ezek', 'wend', ['wil']);
    couple('u3', 'amb', 'wil', ['cor', 'per'], { startDate: '1953' });
    couple('u4', 'cor', 'hen', ['ign'], { startDate: '1982' });
    return { version: 28, persons: P as StromData['persons'], partnerships: U as StromData['partnerships'] } as StromData;
}

const LIVING_NAMES = ['Quenburga', 'Thorvaldo', 'Henrietta', 'Marchbanks', 'Florizel'];
const DECEASED_NAMES = ['Bartholomew', 'Melisande', 'Ezekiel', 'Wendeline', 'Ambrose', 'Peregrine'];

function book(data: StromData, selection: BookSelectionSpec, privacy: PrivacyMode, lang: Language = 'en'): string {
    const steps = buildFamilyBookSteps(data, { lang, privacy, selection }, { now: NOW, dateLabel: 'x', treeName: 'Tree' });
    for (;;) {
        const r = steps.next();
        if (r.done) return r.value;
    }
}

function pages(data: StromData, spec: BookSelectionSpec, privacy: PrivacyMode, lang: Language = 'en'): string {
    return buildPageSetHtml(buildPageSet(data, spec, { lang, privacy, now: NOW }));
}

function personPage(data: StromData, id: string, privacy: PrivacyMode, lang: Language = 'en') {
    const opts = {
        personId: id as PersonId, lang, mode: 'file', links: 'plain', groups: { ...PERSON_PAGE_ALL_GROUPS }, privacy, now: NOW, open: new Set<string>(),
        research: false, toggles: { history: true, childEvents: true, kidPlaces: true },
    } as unknown as PersonPageOptions;
    const page = preparePersonPageData(data, opts, { protected: protectPersonPageTree(data, privacy, NOW) });
    return { page, html: buildPersonPageDocument(page, opts) };
}

/** The visible text of an output (no styles, no scripts, no tags). */
function text(html: string): string {
    return html.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<script[\s\S]*?<\/script>/g, ' ')
        .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
}

function expectNoLiving(html: string, names: readonly string[]): void {
    for (const n of names) expect(html, n).not.toContain(n);
    for (const w of LIVING_WORDS) expect(html, w).not.toContain(w);
}

describe('"Leave out the living" in text outputs (spec 151 P2, story 4)', () => {
    beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
    afterAll(() => { vi.useRealTimers(); });

    it('the living are judged on the whole tree: a parent dated only by a living child stays deceased', () => {
        const data = family();
        const living = new Set(protectedPersonIds(data, YEAR));
        expect([...living].sort()).toEqual(['cor', 'hen', 'ign', 'wil']);
        // Judged again on the tree without them, Ezekiel and Wendeline would count as living.
        const again = protectedPersonIds(omitLivingForText(data, living), YEAR);
        expect(again).toEqual(expect.arrayContaining(['ezek', 'wend']));
        const html = book(data, { kind: 'tree' }, 'omit');
        expect(html).toContain('Ezekiel');
        expect(html).toContain('Wendeline');
    });

    it('the book of the whole tree: no living, no chapter of the living, no witness of them, the deceased whole', () => {
        const data = family();
        const html = book(data, { kind: 'tree' }, 'omit');
        expectNoLiving(html, LIVING_NAMES);
        for (const n of DECEASED_NAMES) expect(html, n).toContain(n);
        // A deceased with a living partner without the partner, no "?" in their place.
        expect(text(html)).not.toMatch(/ and \?|\? and /);
        // The same book under "Hide names" does name them "Living person" (the mode differs).
        expect(book(data, { kind: 'tree' }, 'anonymous')).toContain('Living person');
    });

    it('a book of a living person: the deceased ancestors, a title without the name', () => {
        const data = family();
        const anc = book(data, { kind: 'ancestors', person: 'ign' as PersonId }, 'omit');
        expectNoLiving(anc, LIVING_NAMES);
        for (const n of DECEASED_NAMES) expect(anc, n).toContain(n);
        expect(anc).toContain(`<h1>${getStringsForLang('en').book.titleAncestorsOnly}</h1>`);
        expect(bookTitlePage(data, { ...defaultBookOptions('en'), privacy: 'omit', selection: { kind: 'ancestors', person: 'ign' as PersonId } }, { now: NOW }).title)
            .toBe(getStringsForLang('en').book.titleAncestorsOnly);
        // The first chapter left is generation 1.
        expect(text(anc)).toContain('Chapter 1 · generation 1');
    });

    it('a book with nothing left: a sentence, no index, no count', () => {
        const data = family();
        for (const lang of LANGS) {
            const html = book(data, { kind: 'descendants', person: 'ign' as PersonId }, 'omit', lang);
            expect(html).toContain(escHtml(getStringsForLang(lang).book.omitNothing));
            expect(html).not.toContain('id="book-index"');
            expectNoLiving(html, LIVING_NAMES);
        }
    });

    it('a book of a deceased person\'s ancestors leaves out a living parent', () => {
        const data = family();
        const html = book(data, { kind: 'ancestors', person: 'per' as PersonId }, 'omit');
        expectNoLiving(html, LIVING_NAMES);
        expect(html).toContain('Peregrine');
        expect(html).toContain('Ambrose');
        expect(html).toContain('Bartholomew');
    });

    it('linked pages: no page, list, link or search entry of the living', () => {
        const data = family();
        for (const spec of [{ kind: 'tree' }, { kind: 'ancestors', person: 'ign' }, { kind: 'descendants', person: 'bart' }, { kind: 'gift', personId: 'ign', depth: 'all' }] as BookSelectionSpec[]) {
            const html = pages(data, spec, 'omit');
            expectNoLiving(html, LIVING_NAMES);
            expect(html, spec.kind).toContain('Ambrose');
        }
        const empty = pages(data, { kind: 'descendants', person: 'ign' as PersonId }, 'omit');
        expect(empty).toContain(escHtml(getStringsForLang('en').book.omitNothing));
    });

    it('a person page: a living person\'s has nothing to show, a deceased\'s none of the living', () => {
        const data = family();
        const living = personPage(data, 'ign', 'omit');
        expect(living.page.omitted).toBe(true);
        expect(living.html).toContain(escHtml(getStringsForLang('en').personPage.omitLeft));
        expectNoLiving(living.html, LIVING_NAMES);
        const amb = personPage(data, 'amb', 'omit');
        expect(amb.page.omitted).toBeUndefined();
        expectNoLiving(amb.html, LIVING_NAMES);
        expect(amb.html).toContain('Peregrine');
        expect(amb.html).toContain('Bartholomew');
        // Other modes keep the living person's own page (header only).
        expect(personPage(data, 'ign', 'anonymous').page.omitted).toBeUndefined();
    });

    it('a house page: the living resident neither named nor counted', () => {
        const data = houseTree();
        const house = collectHouses(data).find(h => h.id === HOUSE_ID)!;
        const opts = { lang: 'en' as const, now: HOUSE_NOW };
        const omit = buildHousePageDocument(data, house, houseResearch(), { ...opts, privacyMode: 'omit' });
        const initials = buildHousePageDocument(data, house, houseResearch(), { ...opts, privacyMode: 'initials' });
        expect(omit).not.toContain(LIVING_NAME);
        for (const w of LIVING_WORDS) expect(omit).not.toContain(w);
        const count = (html: string, what: string): number => Number(new RegExp(`(\\d+) ${what}`).exec(text(html))?.[1] ?? NaN);
        expect(count(initials, '(?:people|person)')).toBeGreaterThan(1);
        expect(count(omit, '(?:people|person)')).toBe(count(initials, '(?:people|person)') - 1);
        // Her generation not counted either.
        expect(count(omit, 'generations?')).toBe(count(initials, 'generations?') - 1);
        // The residents' table keeps the deceased.
        expect(omit).toContain('Radegunda');
    });

    it('the demo tree: no living name and no "Living person" in the book and the pages', () => {
        const data = getDemoTree();
        const living = protectedPersonIds(data, YEAR);
        const names = living.map(id => `${data.persons[id].firstName} ${data.persons[id].lastName}`);
        const first = living.map(id => data.persons[id].firstName);
        const young = living.find(id => data.persons[id].parentIds.length > 0)!;
        const specs: BookSelectionSpec[] = [
            { kind: 'tree' }, { kind: 'ancestors', person: young }, { kind: 'descendants', person: young }, { kind: 'gift', personId: young, depth: 'all' },
        ];
        for (const spec of specs) {
            for (const html of [book(data, spec, 'omit', 'cs'), pages(data, spec, 'omit', 'cs')]) {
                expectNoLiving(html, names);
                const words = text(html);
                for (const f of first) expect(words, f).not.toMatch(new RegExp(`\\b${f}\\b`));
                // "… je syn / je dcera z rodiny …" said only of the deceased.
                for (const m of words.matchAll(/(\S+ \S+) je (?:syn|dcera)/g)) expect(names, m[1]).not.toContain(m[1]);
            }
        }
    });
});

function escHtml(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
