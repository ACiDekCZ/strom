/**
 * A protected book and a saved person page name a protected living person
 * nowhere (spec 151; C1 and C2 of the consistency review of 4 Dec 2026):
 * - C1: the title of a book "Family tree of <person>" of a living person is
 *   written from the protected tree (initials, "Living person"), as the
 *   books of ancestors and descendants already were;
 * - C2: the research's hypothesis texts of a deceased person (title, note)
 *   name the living as the file does, as the saved HTML and the gift do
 *   (protectResearchRefs).
 * Invented data.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bookTitlePage, buildFamilyBookSteps } from '../book.js';
import { defaultBookOptions } from '../book-options.js';
import type { BookSelectionSpec } from '../book-model.js';
import { PERSON_PAGE_ALL_GROUPS, buildPersonPageDocument, preparePersonPageData, protectPersonPageTree, type PersonPageOptions } from '../person-page.js';
import type { PrivacyMode } from '../privacy.js';
import type { PersonId, StromData } from '../types.js';

const NOW = new Date('2026-06-15T12:00:00Z');
const PROTECTED: PrivacyMode[] = ['initials', 'minimal', 'anonymous', 'omit'];

/** Otto † 1980 and Hedda † 1990; their daughter Wilma Ashgrove (living, b. 1950); Otto's research names her. */
function tree(): StromData {
    const base = { isPlaceholder: false, partnerships: [] as string[], parentIds: [] as string[], childIds: [] as string[] };
    return {
        version: 28,
        persons: {
            otto: {
                ...base, id: 'otto', firstName: 'Otto', lastName: 'Brookfield', gender: 'male', birthDate: '1900', deathDate: '1980', partnerships: ['u1'], childIds: ['wil'],
                research: { hypotheses: [{ id: 'H0001', title: 'Otto had a second daughter besides Wilma Ashgrove', note: 'Wilma Ashgrove remembers a sister born 1948.', status: 'open' }] },
            },
            hedda: { ...base, id: 'hedda', firstName: 'Hedda', lastName: 'Brookfield', gender: 'female', birthDate: '1905', deathDate: '1990', partnerships: ['u1'], childIds: ['wil'] },
            wil: { ...base, id: 'wil', firstName: 'Wilma', lastName: 'Ashgrove', gender: 'female', birthDate: '1950', parentIds: ['otto', 'hedda'] },
        },
        partnerships: { u1: { id: 'u1', person1Id: 'otto', person2Id: 'hedda', status: 'married', childIds: ['wil'] } },
    } as unknown as StromData;
}

function book(selection: BookSelectionSpec, privacy: PrivacyMode, research = false): string {
    const opts = { ...defaultBookOptions('en'), selection, privacy, ...(research ? { research: true, detail: 'all' as const, notes: true } : {}) };
    const steps = buildFamilyBookSteps(tree(), opts, { now: NOW, dateLabel: 'x', treeName: 'Tree' });
    for (;;) {
        const r = steps.next();
        if (r.done) return r.value;
    }
}

function personPage(id: string, privacy: PrivacyMode): string {
    const data = tree();
    const opts = {
        personId: id as PersonId, lang: 'en', mode: 'file', links: 'plain', groups: { ...PERSON_PAGE_ALL_GROUPS }, privacy, now: NOW, open: new Set<string>(),
        research: true, toggles: { history: true, childEvents: true, kidPlaces: true },
    } as unknown as PersonPageOptions;
    const page = preparePersonPageData(data, opts, { protected: protectPersonPageTree(data, privacy, NOW) });
    return buildPersonPageDocument(page, opts);
}

/** Her given name nowhere; her surname only where the mode keeps it ("Hide given names" writes it on her card too). */
function expectHypothesisProtected(html: string, privacy: PrivacyMode): void {
    const words = html.replace(/<[^>]+>/g, ' ');
    expect(words).toMatch(/second daughter besides \S/);
    expect(words).not.toContain('Wilma');
    if (privacy !== 'minimal') expect(words).not.toContain('Ashgrove');
}

describe('a protected book and person page name no living person (spec 151, C1, C2)', () => {
    beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
    afterAll(() => { vi.useRealTimers(); });

    const gift: BookSelectionSpec = { kind: 'gift', personId: 'wil' as PersonId, depth: 'all' };

    for (const privacy of PROTECTED.filter(m => m !== 'omit')) {
        it(`C1: "Family tree of" a living person (${privacy}): the title and the book without her given name`, () => {
            const { title } = bookTitlePage(tree(), { ...defaultBookOptions('en'), selection: gift, privacy }, { now: NOW });
            expect(title).toMatch(/^Family tree of /);
            expect(title).not.toContain('Wilma');
            if (privacy !== 'minimal') expect(title).not.toContain('Ashgrove');
            expect(book(gift, privacy)).not.toContain('Wilma');
        });
    }

    it('C1: at Full data the title names her', () => {
        expect(bookTitlePage(tree(), { ...defaultBookOptions('en'), selection: gift, privacy: 'full' }, { now: NOW }).title).toBe('Family tree of Wilma Ashgrove');
    });

    for (const privacy of PROTECTED) {
        it(`C2: the book with the research (${privacy}): Otto's hypothesis without her name`, () => {
            expectHypothesisProtected(book({ kind: 'tree' }, privacy, true), privacy);
        });

        it(`C2: Otto's saved page (${privacy}): the hypothesis without her name`, () => {
            expectHypothesisProtected(personPage('otto', privacy), privacy);
        });
    }

    it('C2: at Full data the hypothesis is as written', () => {
        expect(personPage('otto', 'full')).toContain('besides Wilma Ashgrove');
        expect(book({ kind: 'tree' }, 'full', true)).toContain('besides Wilma Ashgrove');
    });
});
