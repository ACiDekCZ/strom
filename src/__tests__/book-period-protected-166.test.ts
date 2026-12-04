/**
 * A protected output takes its periods from what it shows (spec 166, visual check B1, B2, B4):
 * the lineage's overview, a small lineage's line and the title page all follow the rule of a
 * line's period: a protected living person's records and a union with one say nothing, so the
 * period ends with the last unprotected record. A name in initials ends its sentence with one dot.
 * Invented data.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildFamilyBook, bookTitlePage } from '../book.js';
import { defaultBookOptions } from '../book-options.js';
import type { BookSelectionSpec } from '../book-model.js';
import type { PrivacyMode } from '../privacy.js';
import type { StromData } from '../types.js';

const NOW = new Date('2026-06-15T12:00:00Z');

/**
 * The Kelvorn line: Aldwic (1798–1870) ⚭ 1822 Ennara, Bastien (1825–1890), Thorvane (1860–1930),
 * Gavric (1920–2015); Gavric's children Drevan (living, b. 1950, census 2021) ⚭ 1975 Corisande
 * (living, b. 1952) and Elowyth (living, b. 1946) ⚭ 1988 Jorund Pellwick (living, b. 1944): his
 * small lineage "Pellwick" of one person.
 */
function tree(): StromData {
    const base = { isPlaceholder: false, partnerships: [] as string[], parentIds: [] as string[], childIds: [] as string[] };
    return {
        version: 28,
        persons: {
            al: { ...base, id: 'al', firstName: 'Aldwic', lastName: 'Kelvorn', gender: 'male', birthDate: '1798', deathDate: '1870', partnerships: ['u1'], childIds: ['ba'] },
            en: { ...base, id: 'en', firstName: 'Ennara', lastName: 'Kelvorn', gender: 'female', birthDate: '1800', deathDate: '1868', partnerships: ['u1'], childIds: ['ba'] },
            ba: { ...base, id: 'ba', firstName: 'Bastien', lastName: 'Kelvorn', gender: 'male', birthDate: '1825', deathDate: '1890', partnerships: ['u2'], parentIds: ['al', 'en'], childIds: ['ce'] },
            ce: { ...base, id: 'ce', firstName: 'Thorvane', lastName: 'Kelvorn', gender: 'male', birthDate: '1860', deathDate: '1930', partnerships: ['u3'], parentIds: ['ba'], childIds: ['ga'] },
            ga: { ...base, id: 'ga', firstName: 'Gavric', lastName: 'Kelvorn', gender: 'male', birthDate: '1920', deathDate: '2015', partnerships: ['u4'], parentIds: ['ce'], childIds: ['dr', 'el'] },
            dr: {
                ...base, id: 'dr', firstName: 'Drevan', lastName: 'Kelvorn', gender: 'male', birthDate: '1950', partnerships: ['u5'], parentIds: ['ga'],
                events: [{ id: 'e1', type: 'census', date: '2021' }],
            },
            co: { ...base, id: 'co', firstName: 'Corisande', lastName: 'Kelvorn', gender: 'female', birthDate: '1952', partnerships: ['u5'] },
            el: { ...base, id: 'el', firstName: 'Elowyth', lastName: 'Kelvorn', gender: 'female', birthDate: '1946', partnerships: ['u6'], parentIds: ['ga'] },
            jo: { ...base, id: 'jo', firstName: 'Jorund', lastName: 'Pellwick', gender: 'male', birthDate: '1944', partnerships: ['u6'] },
        },
        partnerships: {
            u1: { id: 'u1', person1Id: 'al', person2Id: 'en', status: 'married', startDate: '1822', childIds: ['ba'] },
            u2: { id: 'u2', person1Id: 'ba', person2Id: '', status: 'married', childIds: ['ce'] },
            u3: { id: 'u3', person1Id: 'ce', person2Id: '', status: 'married', childIds: ['ga'] },
            u4: { id: 'u4', person1Id: 'ga', person2Id: '', status: 'married', childIds: ['dr', 'el'] },
            u5: { id: 'u5', person1Id: 'dr', person2Id: 'co', status: 'married', startDate: '1975', childIds: [] },
            u6: { id: 'u6', person1Id: 'jo', person2Id: 'el', status: 'partners', startDate: '1988', childIds: [] },
        },
        personLists: [
            { id: 'pl_k', name: 'Kelvorn line', dynamic: false, personIds: ['al', 'ba', 'dr'], sort: 'manual', updated: '2026-01-01T00:00:00Z' },
        ],
    } as unknown as StromData;
}

function book(privacy: PrivacyMode, selection: BookSelectionSpec = { kind: 'tree' }): string {
    return buildFamilyBook(tree(), { ...defaultBookOptions('en'), selection, privacy }, { now: NOW, dateLabel: 'x', treeName: 'Tree' });
}

/** The text of the sheet with `id` (up to the next sheet). */
function sheet(html: string, sid: string): string {
    const at = html.indexOf(`id="${sid}"`);
    if (at < 0) return '';
    const end = html.indexOf('class="book-sheet', at);
    return html.slice(at, end < 0 ? undefined : end);
}

describe('a protected output takes its periods from what it shows (spec 166 B1, B2, B4)', () => {
    beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
    afterAll(() => { vi.useRealTimers(); });

    it('B1: the lineage\'s period ends with the last unprotected record', () => {
        const rod = (privacy: PrivacyMode): string => sheet(book(privacy), 'rod-1');
        // Full data: the living's census counts.
        expect(rod('full')).toContain('1798–2021');
        for (const privacy of ['initials', 'minimal', 'anonymous'] as const) {
            const text = rod(privacy);
            expect(text).toContain('1798–2015');
            for (const y of ['2021', '1988', '1975', '1950']) expect(text).not.toContain(`–${y}`);
        }
    });

    it('B2: a small lineage of protected living people shows no years, its oldest person one dot', () => {
        const full = sheet(book('full'), 'book-small-rods');
        expect(full).toContain('1944–1988');
        const shown = sheet(book('initials'), 'book-small-rods');
        expect(shown).toContain('Oldest: J. P.');
        expect(shown).not.toContain('J. P..');
        expect(shown).not.toMatch(/19[48]\d/);
    });

    it('B4: the title page\'s period follows the same rule for every choice', () => {
        const list: BookSelectionSpec = { kind: 'list', listId: 'pl_k' };
        const period = (selection: BookSelectionSpec, privacy: PrivacyMode): string =>
            bookTitlePage(tree(), { ...defaultBookOptions('en'), selection, privacy }, { now: NOW }).period;
        expect(period(list, 'full')).toBe('1798–1950');
        expect(period(list, 'initials')).toBe('1798–1890');
        expect(period({ kind: 'tree' }, 'full')).toBe('1798–2015');
        expect(period({ kind: 'tree' }, 'initials')).toBe('1798–2015');
        // The book's title page says what its dialog says.
        expect(sheet(book('initials', list), 'book-title-page')).toContain('1798–1890');
        expect(sheet(book('initials', list), 'book-title-page')).not.toContain('1950');
    });
});
