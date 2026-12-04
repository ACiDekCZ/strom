/**
 * Every chosen person has a place in the book (spec 166 C29, visual check A1):
 * a book of a list (or any choice of chosen people) tells the families of two
 * chosen partners as chapters; a chosen person no chapter tells, neither as
 * one of the couple nor as a child, stands among "Other people" after the
 * chapters (in the contents, the side contents and the index). The title
 * page, the estimate and the dialog count the chosen people alike. The
 * linked pages give every chosen person shown a page of their own. Invented
 * data.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildFamilyBook } from '../book.js';
import { defaultBookOptions, estimateBook } from '../book-options.js';
import { buildBookModel, type BookSelectionSpec } from '../book-model.js';
import { buildPageSet } from '../family-pages.js';
import { buildLineages } from '../lineage.js';
import { selectionPersonIds } from '../view-selection.js';
import type { PrivacyMode } from '../privacy.js';
import type { PersonId, StromData } from '../types.js';

const NOW = new Date('2026-06-15T12:00:00Z');

/**
 * Quillon Ferrowind (1820–1890) ⚭ Brisella Wexmoor (1825–1900), their daughter Pelloria (1850–1930);
 * Quillon's brother Halvric (1823–1901) ⚭ Saffiel Dunmere (not on the list); Zorvan Ferrowind (1940–2015) ⚭
 * Merrowyn Tallis (living, b. 1945), their son Thandor (living, b. 1970) ⚭ Isolde Brakken (not on the list), their
 * daughter Velquira (living, b. 2005). The list "Emigrants": Quillon, Brisella, Halvric, Merrowyn, Thandor, Velquira.
 */
function tree(): StromData {
    const base = { isPlaceholder: false, partnerships: [] as string[], parentIds: [] as string[], childIds: [] as string[] };
    return {
        version: 28,
        persons: {
            pq: { ...base, id: 'pq', firstName: 'Corvanth', lastName: 'Ferrowind', gender: 'male', birthDate: '1790', deathDate: '1860', partnerships: ['u0'], childIds: ['qu', 'ha'] },
            qu: { ...base, id: 'qu', firstName: 'Quillon', lastName: 'Ferrowind', gender: 'male', birthDate: '1820', deathDate: '1890', partnerships: ['u1'], parentIds: ['pq'], childIds: ['pe'] },
            br: { ...base, id: 'br', firstName: 'Brisella', lastName: 'Wexmoor', gender: 'female', birthDate: '1825', deathDate: '1900', partnerships: ['u1'], childIds: ['pe'] },
            pe: { ...base, id: 'pe', firstName: 'Pelloria', lastName: 'Ferrowind', gender: 'female', birthDate: '1850', deathDate: '1930', parentIds: ['qu', 'br'] },
            ha: { ...base, id: 'ha', firstName: 'Halvric', lastName: 'Ferrowind', gender: 'male', birthDate: '1823', deathDate: '1901', partnerships: ['u2'], parentIds: ['pq'] },
            sa: { ...base, id: 'sa', firstName: 'Saffiel', lastName: 'Dunmere', gender: 'female', birthDate: '1830', deathDate: '1899', partnerships: ['u2'] },
            zo: { ...base, id: 'zo', firstName: 'Zorvan', lastName: 'Ferrowind', gender: 'male', birthDate: '1940', deathDate: '2015', partnerships: ['u3'], childIds: ['th'] },
            me: { ...base, id: 'me', firstName: 'Merrowyn', lastName: 'Tallis', gender: 'female', birthDate: '1945', partnerships: ['u3'], childIds: ['th'] },
            th: { ...base, id: 'th', firstName: 'Thandor', lastName: 'Ferrowind', gender: 'male', birthDate: '1970', partnerships: ['u4'], parentIds: ['zo', 'me'], childIds: ['ny'] },
            is: { ...base, id: 'is', firstName: 'Isolde', lastName: 'Brakken', gender: 'female', birthDate: '1972', partnerships: ['u4'], childIds: ['ny'] },
            ny: { ...base, id: 'ny', firstName: 'Velquira', lastName: 'Ferrowind', gender: 'female', birthDate: '2005', parentIds: ['th', 'is'] },
        },
        partnerships: {
            u0: { id: 'u0', person1Id: 'pq', person2Id: '', status: 'married', childIds: ['qu', 'ha'] },
            u1: { id: 'u1', person1Id: 'qu', person2Id: 'br', status: 'married', startDate: '1849', childIds: ['pe'] },
            u2: { id: 'u2', person1Id: 'ha', person2Id: 'sa', status: 'married', startDate: '1855', childIds: [] },
            u3: { id: 'u3', person1Id: 'zo', person2Id: 'me', status: 'married', startDate: '1968', childIds: ['th'] },
            u4: { id: 'u4', person1Id: 'th', person2Id: 'is', status: 'married', startDate: '2001', childIds: ['ny'] },
        },
        personLists: [
            { id: 'pl_em', name: 'Emigrants', dynamic: false, personIds: ['qu', 'br', 'ha', 'me', 'th', 'ny'], sort: 'manual', updated: '2026-01-01T00:00:00Z' },
        ],
    } as unknown as StromData;
}

const LIST: BookSelectionSpec = { kind: 'list', listId: 'pl_em' };
const id = (s: string) => s as PersonId;

function book(privacy: PrivacyMode, selection: BookSelectionSpec = LIST): string {
    return buildFamilyBook(tree(), { ...defaultBookOptions('en'), selection, privacy }, { now: NOW, dateLabel: 'x', treeName: 'Tree' });
}

/** The text of the sheet with `id` (up to the next sheet). */
function section(html: string, sid: string): string {
    const at = html.indexOf(`id="${sid}"`);
    if (at < 0) return '';
    const end = html.indexOf('class="book-sheet', at);
    return html.slice(at, end < 0 ? undefined : end);
}

describe('every chosen person has a place in the book (spec 166 C29)', () => {
    beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
    afterAll(() => { vi.useRealTimers(); });

    it('the model: the chosen couple a chapter, everyone else of the list among the other people, by birth', () => {
        const data = tree();
        const model = buildBookModel(data, LIST, buildLineages(data));
        expect(model.chapters.map(c => c.unionId)).toEqual(['u1']);
        expect(model.otherIds).toEqual(['ha', 'me', 'th', 'ny']);
        expect(new Set(model.toldIds)).toEqual(new Set(['qu', 'br', 'ha', 'me', 'th', 'ny']));
        // Each chosen person: one of a couple, a child of a chapter or one of the other people.
        for (const pid of model.toldIds) {
            expect(model.ownChapters.has(pid) || model.birthChapter.has(pid) || model.otherIds.includes(pid)).toBe(true);
        }
        // A choice that is not of chosen people has no other people.
        expect(buildBookModel(data, { kind: 'tree' }).otherIds).toEqual([]);
    });

    it('full data: "Other people" describes them after the chapters, in the contents and the index', () => {
        const html = book('full');
        const others = section(html, 'book-others');
        expect(others).toContain('Other people');
        for (const name of ['Halvric', 'Merrowyn', 'Thandor', 'Velquira']) expect(others).toContain(name);
        // The chapter's couple is not described twice.
        expect(others).not.toContain('Quillon');
        expect(section(html, 'book-toc')).toContain('href="#book-others"');
        expect(html).toMatch(/class="book-side[\s\S]*href="#book-others"/);
        // The index leads to the other people, the chapter's people to the chapter.
        const index = section(html, 'book-index');
        expect(index).toMatch(/Ferrowind Halvric[\s\S]*?href="#book-others"/);
        expect(index).toMatch(/Ferrowind Quillon[\s\S]*?href="#kap-1"/);
    });

    it('one count: the title page, the estimate and the dialog\'s list all count the list\'s six people', () => {
        const data = tree();
        const listed = selectionPersonIds(data, buildLineages(data), { kind: 'list', listId: 'pl_em' })!.size;
        expect(listed).toBe(6);
        for (const privacy of ['full', 'initials'] as const) {
            const html = book(privacy);
            expect(section(html, 'book-title-page')).toContain('6 people');
            expect(estimateBook(data, { ...defaultBookOptions('en'), selection: LIST, privacy }, { now: NOW }).persons).toBe(6);
            expect(estimateBook(data, { ...defaultBookOptions('en'), selection: LIST, privacy }, { now: NOW }).outline).toContain('Other people');
        }
    });

    it('protected living people keep their place under their initials, without their details', () => {
        const others = section(book('initials'), 'book-others');
        expect(others).toContain('Halvric');
        expect(others).toContain('T. F.');
        for (const name of ['Merrowyn', 'Thandor', 'Velquira', 'Tallis']) expect(others).not.toContain(name);
    });

    it('"Leave out the living": the living are gone from the other people and the count', () => {
        const html = book('omit');
        const others = section(html, 'book-others');
        expect(others).toContain('Halvric');
        for (const name of ['Merrowyn', 'Thandor', 'Velquira']) expect(html).not.toContain(name);
        expect(section(html, 'book-title-page')).toContain('3 people');
        expect(estimateBook(tree(), { ...defaultBookOptions('en'), selection: LIST, privacy: 'omit' }, { now: NOW }).persons).toBe(3);
    });

    it('chosen people by hand count as the list does', () => {
        const html = book('full', { kind: 'persons', ids: [id('qu'), id('br'), id('ha')] });
        expect(section(html, 'book-title-page')).toContain('3 people');
        expect(section(html, 'book-others')).toContain('Halvric');
    });

    it('the linked pages of the list: every chosen person shown has a page', () => {
        for (const privacy of ['full', 'initials'] as const) {
            const set = buildPageSet(tree(), LIST, { lang: 'en', now: NOW, privacy });
            const shown = privacy === 'full' ? ['qu', 'br', 'ha', 'me', 'th', 'ny'] : ['qu', 'br', 'ha'];
            for (const pid of shown) expect(set.personSlug.has(id(pid))).toBe(true);
        }
    });
});
