/**
 * A person's family and a list of people as the scope of the book and the
 * linked pages (spec 166 O7, C29): the people are the window selection's
 * (the circle of spec 164, the list of spec 084/136); the title is the
 * person's family ("Family of …") or the list's name, naming a protected
 * living person as the output does (livingNames) and never by a living person
 * the output leaves out. Invented data.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bookTitlePage, buildFamilyBookSteps } from '../book.js';
import { autoBookTitle, defaultBookOptions, listOutputTitle } from '../book-options.js';
import { buildBookModel, lineageSpec, type BookSelectionSpec } from '../book-model.js';
import { buildPageSet, pageSetFileName } from '../family-pages.js';
import { buildPageSetHtml } from '../family-pages-html.js';
import { buildLineages, familySet } from '../lineage.js';
import { familySpecOf } from '../view-selection.js';
import type { PrivacyMode } from '../privacy.js';
import type { PersonId, StromData } from '../types.js';

const NOW = new Date('2026-06-15T12:00:00Z');
const PROTECTED: PrivacyMode[] = ['initials', 'minimal', 'anonymous', 'omit'];

/**
 * Quorvald † 1980 ⚭ Ysmerine † 1990; their children Tavrinel Brindlecott (living, b. 1950) and Quorvaldo † 2001;
 * Quorvald's parents Garrick † 1940 ⚭ Maudie † 1950. Two lists: "Letters about Tavrinel Brindlecott" (Quorvald, Ysmerine, Tavrinel)
 * and "Graves to visit" (Garrick, Maudie, Quorvald).
 */
function tree(): StromData {
    const base = { isPlaceholder: false, partnerships: [] as string[], parentIds: [] as string[], childIds: [] as string[] };
    return {
        version: 28,
        persons: {
            gar: { ...base, id: 'gar', firstName: 'Garrick', lastName: 'Brookvale', gender: 'male', birthDate: '1870', deathDate: '1940', partnerships: ['u0'], childIds: ['orr'] },
            mau: { ...base, id: 'mau', firstName: 'Maudie', lastName: 'Brookvale', gender: 'female', birthDate: '1875', deathDate: '1950', partnerships: ['u0'], childIds: ['orr'] },
            orr: { ...base, id: 'orr', firstName: 'Quorvald', lastName: 'Brookvale', gender: 'male', birthDate: '1900', deathDate: '1980', partnerships: ['u1'], parentIds: ['gar', 'mau'], childIds: ['wyn', 'tob'] },
            hes: { ...base, id: 'hes', firstName: 'Ysmerine', lastName: 'Brookvale', gender: 'female', birthDate: '1905', deathDate: '1990', partnerships: ['u1'], childIds: ['wyn', 'tob'] },
            wyn: { ...base, id: 'wyn', firstName: 'Tavrinel', lastName: 'Brindlecott', gender: 'female', birthDate: '1950', parentIds: ['orr', 'hes'] },
            tob: { ...base, id: 'tob', firstName: 'Quorvaldo', lastName: 'Brookvale', gender: 'male', birthDate: '1935', deathDate: '2001', parentIds: ['orr', 'hes'] },
        },
        partnerships: {
            u0: { id: 'u0', person1Id: 'gar', person2Id: 'mau', status: 'married', childIds: ['orr'] },
            u1: { id: 'u1', person1Id: 'orr', person2Id: 'hes', status: 'married', childIds: ['wyn', 'tob'] },
        },
        personLists: [
            { id: 'pl_letters', name: 'Letters about Tavrinel Brindlecott', dynamic: false, personIds: ['orr', 'hes', 'wyn'], sort: 'manual', updated: '2026-01-01T00:00:00Z' },
            { id: 'pl_graves', name: 'Graves to visit', dynamic: false, personIds: ['gar', 'mau', 'orr'], sort: 'manual', updated: '2026-01-01T00:00:00Z' },
        ],
    } as unknown as StromData;
}

const id = (s: string) => s as PersonId;

function book(selection: BookSelectionSpec, privacy: PrivacyMode): string {
    const steps = buildFamilyBookSteps(tree(), { ...defaultBookOptions('en'), selection, privacy }, { now: NOW, dateLabel: 'x', treeName: 'Tree' });
    for (;;) {
        const r = steps.next();
        if (r.done) return r.value;
    }
}

describe('the scope of a person\'s family and a list of people (spec 166 O7, C29)', () => {
    beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
    afterAll(() => { vi.useRealTimers(); });

    it('O7: a person\'s family takes the circle\'s people of the window selection, as chosen people', () => {
        const data = tree();
        const index = buildLineages(data);
        for (const ring of [1, 2, 'all'] as const) {
            const spec: BookSelectionSpec = { kind: 'family', personId: id('orr'), ring };
            const want = familySet(index, familySpecOf({ kind: 'family', personId: id('orr'), ring }));
            const sel = lineageSpec(spec, index);
            expect(sel.kind).toBe('persons');
            expect(new Set(sel.kind === 'persons' ? sel.personIds : [])).toEqual(want);
            expect(buildBookModel(data, spec, index).personIds).toEqual(want);
        }
        // The first circle: the person, the parents, the partner and the children.
        const first = buildBookModel(data, { kind: 'family', personId: id('orr'), ring: 1 }, index).personIds;
        for (const p of ['orr', 'gar', 'mau', 'hes', 'wyn', 'tob']) expect(first.has(id(p))).toBe(true);
    });

    it('C29: a list takes its people as the list holds them now; a list gone takes no one', () => {
        const data = tree();
        const index = buildLineages(data);
        expect(buildBookModel(data, { kind: 'list', listId: 'pl_graves' }, index).personIds).toEqual(new Set(['gar', 'mau', 'orr']));
        expect(buildBookModel(data, { kind: 'list', listId: 'pl_gone' }, index).personIds.size).toBe(0);
        // The family of two chosen partners is told: Garrick and Maudie's.
        expect(buildBookModel(data, { kind: 'list', listId: 'pl_graves' }, index).chapters.map(c => c.unionId)).toContain('u0');
    });

    it('titles: "Family of …" and the list\'s name; the whole tree\'s wording for a list gone', () => {
        const data = tree();
        expect(autoBookTitle(data, { kind: 'family', personId: id('orr'), ring: 1 }, 'en')).toBe('Family of Quorvald Brookvale');
        expect(autoBookTitle(data, { kind: 'family', personId: id('orr'), ring: 1 }, 'de')).toBe('Familie von Quorvald Brookvale');
        expect(autoBookTitle(data, { kind: 'family', personId: id('orr'), ring: 1 }, 'cs')).toBe('Rodina osoby: Quorvald Brookvale');
        expect(autoBookTitle(data, { kind: 'list', listId: 'pl_graves' }, 'en')).toBe('Graves to visit');
        expect(listOutputTitle(data, 'pl_gone')).toBeNull();
        expect(autoBookTitle(data, { kind: 'list', listId: 'pl_gone' }, 'en')).toBe(autoBookTitle(data, { kind: 'persons', ids: [] }, 'en'));
    });

    for (const privacy of PROTECTED) {
        it(`a list named after a living person (${privacy}): the book's title and text name her as the book does`, () => {
            const spec: BookSelectionSpec = { kind: 'list', listId: 'pl_letters' };
            const { title } = bookTitlePage(tree(), { ...defaultBookOptions('en'), selection: spec, privacy }, { now: NOW });
            expect(title).toMatch(/^Letters about /);
            expect(title).not.toContain('Tavrinel');
            if (privacy !== 'minimal') expect(title).not.toContain('Brindlecott');
            expect(book(spec, privacy)).not.toContain('Tavrinel');
        });

        it(`the family of a living person (${privacy}): the title without her given name; left out, only "Family"`, () => {
            const spec: BookSelectionSpec = { kind: 'family', personId: id('wyn'), ring: 1 };
            const { title } = bookTitlePage(tree(), { ...defaultBookOptions('en'), selection: spec, privacy }, { now: NOW });
            if (privacy === 'omit') expect(title).toBe('Family');
            else expect(title).toMatch(/^Family of /);
            expect(title).not.toContain('Tavrinel');
            if (privacy !== 'minimal') expect(title).not.toContain('Brindlecott');
            expect(book(spec, privacy)).not.toContain('Tavrinel');
        });

        it(`the pages of the list (${privacy}): the introduction's title and the file name without her`, () => {
            const set = buildPageSet(tree(), { kind: 'list', listId: 'pl_letters' }, { lang: 'en', now: NOW, privacy });
            const intro = set.bySlug.get(set.introSlug)!;
            expect(intro.title).toMatch(/^Letters about /);
            expect(intro.title).not.toContain('Tavrinel');
            expect(pageSetFileName(set)).not.toMatch(/Tavrinel/i);
            if (privacy !== 'minimal') expect(pageSetFileName(set)).not.toMatch(/Brindlecott/i);
        });
    }

    it('at Full data the list and the family name her', () => {
        expect(bookTitlePage(tree(), { ...defaultBookOptions('en'), selection: { kind: 'list', listId: 'pl_letters' }, privacy: 'full' }, { now: NOW }).title)
            .toBe('Letters about Tavrinel Brindlecott');
        expect(bookTitlePage(tree(), { ...defaultBookOptions('en'), selection: { kind: 'family', personId: id('wyn'), ring: 1 }, privacy: 'full' }, { now: NOW }).title)
            .toBe('Family of Tavrinel Brindlecott');
        const set = buildPageSet(tree(), { kind: 'list', listId: 'pl_letters' }, { lang: 'en', now: NOW, privacy: 'full' });
        expect(set.bySlug.get(set.introSlug)!.title).toBe('Letters about Tavrinel Brindlecott');
    });
});

describe('the pages of a list with the living under protection (spec 166, Milan 4 Dec 2026)', () => {
    const hub = (privacy: PrivacyMode, listId: string, lang: 'en' | 'de' | 'cs' | 'pl' = 'en') => {
        const set = buildPageSet(tree(), { kind: 'list', listId }, { lang, now: NOW, privacy });
        const html = buildPageSetHtml(set);
        const at = html.indexOf('data-sp-intro');
        return { set, intro: html.slice(at, html.indexOf('</header>', at)) };
    };

    it('Initials: the introduction says the living have no page, and she has none', () => {
        const { set, intro } = hub('initials', 'pl_letters');
        expect(intro).toContain('<p class="sp-sub sp-sel-living">Pages of living people are not included.</p>');
        expect(set.pages.some(p => p.kind === 'person' && p.id === id('wyn'))).toBe(false);
        expect(set.pages.some(p => p.kind === 'person' && p.id === id('orr'))).toBe(true);
        expect(hub('initials', 'pl_letters', 'de').intro).toContain('Seiten lebender Personen sind nicht enthalten.');
        expect(hub('initials', 'pl_letters', 'cs').intro).toContain('Stránky žijících osob nejsou součástí.');
        expect(hub('initials', 'pl_letters', 'pl').intro).toContain('Strony osób żyjących nie są uwzględnione.');
    });

    it('no sentence when the list has nobody living, or at Full data', () => {
        expect(hub('initials', 'pl_graves').intro).not.toContain('sp-sel-living');
        expect(hub('full', 'pl_letters').intro).not.toContain('sp-sel-living');
    });
});
